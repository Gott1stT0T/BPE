// Canvas composition viewer. It draws the chart exactly as the runtime
// evaluates it and owns pointer interactions: picking, note dragging, marquee
// selection, note placement, pan and zoom.

import { NOTE_COLORS, NOTE_LABELS, beatValue, fromNumber } from '../core/model.js';

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (a, b, t) => a + (b - a) * t;
const noteTypeColor = type => NOTE_COLORS[type] ?? '#8acbff';

function toRgb(value, fallback = [241, 216, 148]) {
  if (Array.isArray(value) && value.length >= 3) {
    return value.slice(0, 3).map(entry => clamp(Math.round(Number(entry) || 0), 0, 255));
  }
  if (typeof value === 'string' && value.startsWith('#')) {
    const hex = value.slice(1);
    if (hex.length === 3) return hex.split('').map(part => parseInt(part + part, 16));
    if (hex.length >= 6) return [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16));
  }
  return fallback;
}

function rgba(value, alpha = 1, fallback) {
  const [r, g, b] = toRgb(value, fallback);
  return `rgba(${r},${g},${b},${clamp(alpha, 0, 1)})`;
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(Math.abs(radius), Math.abs(width) / 2, Math.abs(height) / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function drawCover(ctx, image, x, y, width, height) {
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  if (!iw || !ih) return;
  const scale = Math.max(width / iw, height / ih);
  const sw = width / scale;
  const sh = height / scale;
  const sx = (iw - sw) / 2;
  const sy = (ih - sh) / 2;
  ctx.drawImage(image, sx, sy, sw, sh, x, y, width, height);
}

function hashNumber(text) {
  let value = 2166136261;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

export class Viewer {
  constructor(canvas, app) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.app = app;
    this.dpr = 1;
    this.width = 0;
    this.height = 0;
    this.viewport = null;
    this.states = [];
    this.hitAreas = [];
    this.lineStates = [];
    this.stage = { left: 0, top: 0, width: 0, height: 0, scale: 1, logicalWidth: 1350, logicalHeight: 900 };
    this.pointer = { x: 0, y: 0, inside: false };
    this.drag = null;
    this.marquee = null;
    this.hoverNoteId = null;
    this.exportRender = false;
    this.lastTick = performance.now();
    this.frameTime = 0;
    this.age = 0;
    this._bind();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (width === this.width && height === this.height && dpr === this.dpr) return false;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }

  getLayout() {
    if (!this.width || !this.height) this.resize();
    const ratio = this.app.prefs.viewerAspect || 1.5;
    const logicalWidth = Math.min(1350, 900 * ratio);
    const logicalHeight = Math.min(900, 1350 / ratio);
    const view = this.app.view;
    const baseScale = Math.min(this.width / logicalWidth, this.height / logicalHeight);
    const scale = baseScale * (view.viewerZoom || 1);
    const stageWidth = logicalWidth * scale;
    const stageHeight = logicalHeight * scale;
    const left = (this.width - stageWidth) / 2 + (view.viewerPanX || 0);
    const top = (this.height - stageHeight) / 2 + (view.viewerPanY || 0);
    return {
      width: this.width,
      height: this.height,
      ratio,
      logicalWidth,
      logicalHeight,
      baseScale,
      scale,
      stageWidth,
      stageHeight,
      left,
      top,
      originX: left + stageWidth / 2,
      originY: top + stageHeight / 2,
      positionScale: { x: Math.min(1, ratio / 1.5), y: Math.min(1, 1.5 / ratio) },
    };
  }

  screenToLogical(clientX, clientY) {
    const layout = this.getLayout();
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    return { x, y, logicalX: (x - layout.left) / layout.scale, logicalY: (y - layout.top) / layout.scale, layout, rect };
  }

  /** Convert a screen point into the selected line's local logical space. */
  lineLocalAt(clientX, clientY, lineIndex, layout = this.getLayout()) {
    const states = this.app.scene.sample(this.app.currentTime, layout.positionScale);
    const state = states[lineIndex];
    if (!state) return null;
    const point = this.screenToLogical(clientX, clientY);
    const centerX = layout.originX + state.x * layout.scale;
    const centerY = layout.originY - state.y * layout.scale;
    const dx = (point.x - centerX) / layout.scale;
    const dy = (point.y - centerY) / layout.scale;
    const angle = state.rotation * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return {
      h: dx * cos + dy * sin,
      v: dx * sin - dy * cos,
      state,
      centerX,
      centerY,
      angle,
      layout,
    };
  }

  /** Convert a note-local point to canvas CSS pixels. */
  localToScreen(lineCenterX, lineCenterY, angle, localX, localV, scale) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return {
      x: lineCenterX + (localX * cos + localV * sin) * scale,
      y: lineCenterY + (localX * sin - localV * cos) * scale,
    };
  }

  _bind() {
    this.canvas.addEventListener('pointerdown', event => this._pointerDown(event));
    this.canvas.addEventListener('pointermove', event => this._pointerMove(event));
    this.canvas.addEventListener('pointerup', event => this._pointerUp(event));
    this.canvas.addEventListener('pointercancel', event => this._pointerUp(event, true));
    this.canvas.addEventListener('pointerleave', () => {
      this.pointer.inside = false;
      if (!this.drag) this.hoverNoteId = null;
    });
    this.canvas.addEventListener('pointerenter', event => {
      this.pointer.inside = true;
      this.pointer.x = event.clientX;
      this.pointer.y = event.clientY;
    });
    this.canvas.addEventListener('wheel', event => this._wheel(event), { passive: false });
    this.canvas.addEventListener('dblclick', event => this._doubleClick(event));
    // Keep the browser's middle-button autoscroll from hijacking canvas pan.
    for (const type of ['mousedown', 'auxclick']) {
      this.canvas.addEventListener(type, event => {
        if (event.button === 1) event.preventDefault();
      });
    }
  }

  _pointerDown(event) {
    const app = this.app;
    if (app.previewMode) return;
    if (event.button === 1) {
      if (app.tool !== 'select') return;
      event.preventDefault();
      this.canvas.focus?.({ preventScroll: true });
      this.canvas.setPointerCapture?.(event.pointerId);
      this.drag = {
        type: 'pan', pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
        panX: app.view.viewerPanX, panY: app.view.viewerPanY, moved: false,
      };
      this.canvas.classList.add('is-dragging');
      return;
    }
    if (event.button !== 0) return;
    this.canvas.focus?.({ preventScroll: true });
    this.canvas.setPointerCapture?.(event.pointerId);
    const tool = app.tool;
    if (tool === 'hand') {
      this.drag = {
        type: 'pan', pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
        panX: app.view.viewerPanX, panY: app.view.viewerPanY, moved: false,
      };
      this.canvas.classList.add('is-dragging');
      return;
    }
    if (tool === 'zoom') {
      const factor = event.altKey ? 0.8 : 1.25;
      this.zoomAt(event.clientX, event.clientY, factor);
      return;
    }
    const hit = this.pickAt(event.clientX, event.clientY);
    if (hit?.type !== 'note' && ['tap', 'hold', 'flick', 'drag'].includes(tool)) {
      const type = { tap: 1, hold: 2, flick: 3, drag: 4 }[tool];
      app.placeNoteFromViewer(event.clientX, event.clientY, type);
      return;
    }

    if (hit?.type === 'note') {
      app.selectNote(hit.noteId, { toggle: event.shiftKey, lineId: hit.lineId });
      const line = app.chart.judgeLineList[hit.lineIndex];
      if (line._locked || !app.selection.noteIds.has(hit.noteId)) return;
      if (app.playing) app.pause();
      const { note } = hit;
      const scale = Number(line.father ?? -1) >= 0 ? { x: 1, y: 1 } : this.getLayout().positionScale;
      const runtime = app.scene.lines[hit.lineIndex];
      const anchor = hit.part === 'tail' ? note.endTime : note.startTime;
      const before = app.beginChartDrag();
      this.drag = {
        type: 'note', pointerId: event.pointerId, noteId: hit.noteId, lineId: hit.lineId,
        lineIndex: hit.lineIndex, before, moved: false, startX: event.clientX, startY: event.clientY,
        startPositionX: note.positionX, startAbove: note.above, scale,
        part: hit.part, angle: hit.angle, layoutScale: hit.scale,
        startFloor: runtime.floor(app.tempo.seconds(anchor, line.bpmfactor ?? 1)),
        originalBeat: beatValue(note.startTime),
        startBeat: app.lineBeatAtTime(app.chart.judgeLineList[hit.lineIndex], app.currentTime),
        startDuration: Math.max(0, beatValue(hit.note.endTime) - beatValue(hit.note.startTime)),
      };
      this.canvas.classList.add('is-dragging');
      return;
    }
    if (hit?.type === 'line') {
      app.selectLine(hit.lineId, { preserveNotes: event.shiftKey, focusTimeline: true });
      const line = app.chart.judgeLineList[hit.lineIndex];
      if (!line || line._locked) {
        this.drag = null;
        return;
      }
      const before = app.beginChartDrag();
      this.drag = {
        type: 'line', pointerId: event.pointerId, lineId: hit.lineId, lineIndex: hit.lineIndex,
        before, moved: false, startX: event.clientX, startY: event.clientY,
        lastLocalX: 0, lastLocalY: 0, pinned: Boolean(line._pinned),
      };
      this.canvas.classList.add('is-dragging');
      return;
    }
    // Empty space: marquee selection of notes.
    const layout = this.getLayout();
    const point = this.screenToLogical(event.clientX, event.clientY);
    this.marquee = { x0: point.x, y0: point.y, x1: point.x, y1: point.y, pointerId: event.pointerId, additive: event.shiftKey };
    this.drag = { type: 'marquee', pointerId: event.pointerId, moved: false };
    if (!event.shiftKey) app.clearSelection({ keepActiveLine: true });
  }

  _pointerMove(event) {
    this.pointer.x = event.clientX;
    this.pointer.y = event.clientY;
    this.pointer.inside = true;
    const drag = this.drag;
    if (!drag) {
      if (this.app.previewMode || ['hand', 'zoom'].includes(this.app.tool)) return;
      const hit = this.pickAt(event.clientX, event.clientY);
      this.canvas.style.cursor = hit?.part === 'tail' ? 'ns-resize' : hit?.type === 'note' ? 'grab'
        : this.app.tool === 'select' ? 'default' : 'crosshair';
      return;
    }
    if (drag.type === 'pan') {
      this.app.view.viewerPanX = drag.panX + (event.clientX - drag.startX);
      this.app.view.viewerPanY = drag.panY + (event.clientY - drag.startY);
      drag.moved = true;
      this.app.invalidateViewer();
      this.app.saveViewSoon();
      return;
    }
    if (drag.type === 'marquee' && this.marquee) {
      const point = this.screenToLogical(event.clientX, event.clientY);
      this.marquee.x1 = point.x;
      this.marquee.y1 = point.y;
      drag.moved = true;
      this.app.invalidateViewer();
      return;
    }
    if (drag.type === 'note') {
      const deltaX = event.clientX - drag.startX;
      const deltaY = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(deltaX, deltaY) < 3) return;
      drag.moved = true;
      const ref = this.app.findNote(drag.noteId);
      if (!ref) return;
      // Measure from the grabbed point, not the head. Tail movement follows
      // the rotated Hold axis; moving the body follows the judge line.
      const { line, note } = ref;
      const cos = Math.cos(drag.angle), sin = Math.sin(drag.angle);
      const dx = (deltaX * cos + deltaY * sin) / drag.layoutScale / drag.scale.x;
      const dy = (deltaX * sin - deltaY * cos) / drag.layoutScale / drag.scale.y;
      const speed = Number(note.speed ?? 1);
      const side = drag.startAbove === 2 ? -1 : 1;
      const floor = this.app.scene.lines[ref.lineIndex].floor(this.app.currentTime);
      const distance = (drag.startFloor - floor) * side + (speed ? dy / speed : 0);
      const tail = drag.part === 'tail';
      if (!tail) note.positionX = clamp(drag.startPositionX + dx, -2000, 2000);
      if (speed && (tail || Math.abs(dy * drag.layoutScale * drag.scale.y) > 2)) {
        const target = floor + (tail ? distance * side : Math.abs(distance));
        const beat = this.app.snapLocalBeat(line, this.app.findBeatForFloor(ref.lineIndex, target, this.app.currentTime));
        if (tail) {
          note.endTime = fromNumber(Math.max(drag.originalBeat + 1 / 19200, drag.startBeat, beat));
        } else {
          const start = Math.max(drag.startBeat, beat);
          note.startTime = fromNumber(start);
          note.endTime = fromNumber(start + (note.type === 2 ? drag.startDuration : 0));
          note.above = distance >= 0 ? 1 : 2;
        }
      } else if (!tail) {
        note.startTime = fromNumber(drag.originalBeat);
        note.endTime = fromNumber(drag.originalBeat + drag.startDuration);
        note.above = drag.startAbove;
      }
      this.app.liveChartChange(ref.line._id);
      this.app.invalidateViewer();
      return;
    }
    if (drag.type === 'line') {
      const deltaX = event.clientX - drag.startX;
      const deltaY = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(deltaX, deltaY) < 3) return;
      drag.moved = true;
      const line = this.app.chart.judgeLineList[drag.lineIndex];
      if (!line) return;
      const layout = this.getLayout();
      const positionScale = layout.positionScale;
      const unitsX = deltaX / layout.scale / positionScale.x;
      const unitsY = -deltaY / layout.scale / positionScale.y;
      const parentIndex = Number(line.father ?? -1);
      let parentRotation = 0;
      if (Number.isInteger(parentIndex) && parentIndex >= 0) {
        const parentState = this.states?.[parentIndex];
        parentRotation = Number(parentState?.rotation) || 0;
      }
      const theta = parentRotation * Math.PI / 180;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const localX = unitsX * cos - unitsY * sin;
      const localY = unitsX * sin + unitsY * cos;
      this.app.adjustLineDragAxis(drag.lineId, 'moveXEvents', localX - drag.lastLocalX);
      this.app.adjustLineDragAxis(drag.lineId, 'moveYEvents', localY - drag.lastLocalY);
      drag.lastLocalX = localX;
      drag.lastLocalY = localY;
      this.app.liveChartChange(line._id);
      this.app.invalidateViewer();
    }
  }

  _pointerUp(event, cancelled = false) {
    const drag = this.drag;
    if (!drag) return;
    this.canvas.classList.remove('is-dragging');
    this.drag = null;
    if (drag.type === 'pan') {
      this.app.invalidateViewer();
      return;
    }
    if (drag.type === 'marquee' && this.marquee) {
      const marquee = this.marquee;
      this.marquee = null;
      if (!drag.moved) {
        this.app.clearSelection({ keepActiveLine: true });
        this.app.invalidateViewer();
        return;
      }
      const x0 = Math.min(marquee.x0, marquee.x1);
      const y0 = Math.min(marquee.y0, marquee.y1);
      const x1 = Math.max(marquee.x0, marquee.x1);
      const y1 = Math.max(marquee.y0, marquee.y1);
      const ids = this.noteIdsInRectangle(x0, y0, x1, y1);
      this.app.selectNotes(ids, { additive: marquee.additive });
      this.app.invalidateViewer();
      return;
    }
    if (drag.type === 'note') {
      this.canvas.classList.remove('is-dragging');
      if (drag.moved && !cancelled) {
        this.app.commitChartDrag(drag.part === 'tail' ? '调整 Hold 时长' : '移动音符', drag.before, drag.lineId);
      } else if (drag.moved) {
        this.app.cancelChartDrag(drag.before, drag.lineId);
      }
      this.app.invalidateViewer();
    } else if (drag.type === 'line') {
      this.canvas.classList.remove('is-dragging');
      if (drag.moved && !cancelled) this.app.commitChartDrag('移动判定线', drag.before, drag.lineId);
      else this.app.cancelChartDrag(drag.before, drag.lineId);
      this.app.invalidateViewer();
    }
  }

  _doubleClick(event) {
    if (this.app.previewMode) return;
    const hit = this.pickAt(event.clientX, event.clientY);
    if (hit?.type === 'line') {
      this.app.focusLineTimeline(hit.lineId);
    } else if (hit?.type === 'note') {
      this.app.selectNote(hit.noteId, { lineId: hit.lineId });
    }
  }

  _wheel(event) {
    if (event.ctrlKey || event.metaKey || this.app.tool === 'zoom') {
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * 0.0015);
      this.zoomAt(event.clientX, event.clientY, factor);
      return;
    }
    // Trackpad users expect the composition to zoom with a regular wheel as
    // in the reference workspace. Alt/Option swaps that for horizontal pan.
    if (event.shiftKey) {
      event.preventDefault();
      this.app.view.viewerPanX -= event.deltaY;
      this.app.invalidateViewer();
      this.app.saveViewSoon();
      return;
    }
    if (event.altKey) {
      event.preventDefault();
      this.app.view.viewerPanX -= event.deltaX;
      this.app.view.viewerPanY -= event.deltaY;
      this.app.invalidateViewer();
      this.app.saveViewSoon();
      return;
    }
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * 0.0012);
    this.zoomAt(event.clientX, event.clientY, factor);
  }

  zoomAt(clientX, clientY, factor) {
    const app = this.app;
    const layout = this.getLayout();
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const oldScale = layout.scale;
    const centerX = this.width / 2 + (app.view.viewerPanX || 0);
    const centerY = this.height / 2 + (app.view.viewerPanY || 0);
    const worldX = (px - centerX) / oldScale;
    const worldY = (py - centerY) / oldScale;
    const nextZoom = clamp((app.view.viewerZoom || 1) * factor, 0.25, 8);
    app.view.viewerZoom = nextZoom;
    // Get the scale for the new zoom from final layout math.
    const view = app.view;
    const logicalWidth = layout.logicalWidth;
    const logicalHeight = layout.logicalHeight;
    const baseScale = Math.min(this.width / logicalWidth, this.height / logicalHeight);
    const newScale = baseScale * nextZoom;
    view.viewerPanX = px - this.width / 2 - worldX * newScale;
    view.viewerPanY = py - this.height / 2 - worldY * newScale;
    app.invalidateViewer();
    app.saveViewSoon();
    app.updateViewerFooter?.();
  }

  noteIdsInRectangle(x0, y0, x1, y1) {
    const ids = [];
    for (const area of this.hitAreas) {
      if (area.centerX >= x0 && area.centerX <= x1 && area.centerY >= y0 && area.centerY <= y1) ids.push(area.noteId);
    }
    return ids;
  }

  pickAt(clientX, clientY) {
    const layout = this.getLayout();
    const point = this.screenToLogical(clientX, clientY);
    if (point.x < layout.left || point.x > layout.left + layout.stageWidth || point.y < layout.top || point.y > layout.top + layout.stageHeight) return null;
    let best = null;
    for (let index = this.hitAreas.length - 1; index >= 0; index--) {
      const area = this.hitAreas[index];
      const dx = point.x - area.centerX;
      const dy = point.y - area.centerY;
      const angle = area.angle + (area.rotation || 0) * Math.PI / 180;
      const x = dx * Math.cos(angle) + dy * Math.sin(angle);
      const y = dx * Math.sin(angle) - dy * Math.cos(angle);
      // centerX/Y is already the rendered head in canvas CSS pixels.
      const tail = area.isHold ? (area.tail - area.localY) * area.scale : 0;
      const padding = Math.max(6, area.height * area.scale / 2 + 3);
      if (Math.abs(x) > Math.max(6, area.width * area.scale / 2) + 4) continue;
      const gap = Math.max(0, Math.min(0, tail) - y, y - Math.max(0, tail));
      if (gap > padding) continue;
      const resize = area.isHold && Math.abs(y - tail) <= 7 &&
        (Math.abs(y - tail) < Math.abs(y) || Math.abs(tail) < 1);
      const score = resize ? -1 : gap + Math.abs(x) * .01 + Math.min(Math.abs(y), 6);
      if (best && best.score <= score) continue;
      best = {
        type: 'note', noteId: area.noteId, lineId: area.lineId, lineIndex: area.lineIndex,
        note: area.note, noteRef: area.noteRef, score, scale: area.scale,
        part: resize ? 'tail' : 'body', angle: resize ? angle : area.angle,
      };
    }
    if (best) return best;
    for (const line of [...this.lineStates].reverse()) {
      if (line.hidden) continue;
      const centerX = layout.originX + line.x * layout.scale;
      const centerY = layout.originY - line.y * layout.scale;
      const dx = (point.x - centerX) / layout.scale;
      const dy = (point.y - centerY) / layout.scale;
      const angle = line.rotation * Math.PI / 180;
      const h = dx * Math.cos(angle) + dy * Math.sin(angle);
      const v = dx * Math.sin(angle) - dy * Math.cos(angle);
      if (Math.abs(v) <= 14 / layout.scale && Math.abs(h) <= 2050) {
        return { type: 'line', lineId: line.lineId, lineIndex: line.lineIndex };
      }
    }
    return null;
  }

  /** Begin timeline-like placement from a click in the composition. */
  visibleNoteCount() {
    let count = 0;
    for (const area of this.hitAreas) if (!area.note.isFake) count++;
    return count;
  }

  draw() {
    const ctx = this.ctx;
    const now = performance.now();
    const dt = Math.min(100, now - this.lastTick);
    this.lastTick = now;
    this.age += dt;
    this.resize();
    const layout = this.getLayout();
    const width = this.width;
    const height = this.height;
    if (width <= 0 || height <= 0) return;
    const app = this.app;
    const time = app.currentTime;
    const chart = app.chart;
    const tempo = app.tempo;
    const positionScale = layout.positionScale;
    const states = app.scene.sample(time, positionScale);
    const order = app.scene.order;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#080b13';
    ctx.fillRect(0, 0, width, height);

    // Stage background.
    ctx.save();
    roundedRect(ctx, layout.left, layout.top, layout.stageWidth, layout.stageHeight, 6);
    ctx.clip();
    this.drawBackground(ctx, layout, time);
    if (app.prefs.showGrid && !this.exportRender) this.drawGrid(ctx, layout);
    ctx.restore();

    // Scene.
    ctx.save();
    roundedRect(ctx, layout.left, layout.top, layout.stageWidth, layout.stageHeight, 6);
    ctx.clip();
    this.hitAreas = [];
    this.lineStates = [];
    this.noteHighlightCache = this.computeSimultaneous(chart, tempo);
    const lineMap = new Map(chart.judgeLineList.map((line, index) => [line._id, index]));
    for (const index of order) {
      const line = chart.judgeLineList[index];
      const state = states[index];
      if (!line || !state) continue;
      const selected = app.selection.kind === 'line' && app.selection.lineId === line._id;
      const isHidden = line._visible === false;
      this.lineStates.push({ lineId: line._id, lineIndex: index, x: state.x, y: state.y, rotation: state.rotation, hidden: isHidden });
      if (isHidden && !app.previewMode) continue;
      if (isHidden) continue;
      if (state.alpha > 0 || selected) {
        this.drawJudgeLine(ctx, layout, line, state, selected, index);
      }
      this.drawLineNotes(ctx, layout, line, state, index, time, tempo, positionScale, lineMap, selected);
    }
    if (!this.exportRender) this.drawHitEffects(ctx, layout, chart, states, time, tempo, positionScale);
    if (!this.exportRender) this.drawGameUi(ctx, layout, time);
    if (!app.previewMode && !this.exportRender) this.drawEditorOverlay(ctx, layout, states, lineMap);
    this.drawMarquee(ctx);
    ctx.restore();

    // Stage frame.
    if (!this.exportRender) {
      ctx.save();
      roundedRect(ctx, layout.left + 0.5, layout.top + 0.5, layout.stageWidth - 1, layout.stageHeight - 1, 6);
      ctx.strokeStyle = app.previewMode ? 'rgba(47,210,184,.35)' : 'rgba(160,176,220,.20)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    if (!this.exportRender) this.drawModeInfo(ctx, layout);
    this.viewport = layout;
    this.states = states;
    this.lastDrawAt = now;
  }

  drawBackground(ctx, layout, time) {
    const app = this.app;
    const image = app.media.backgroundImage;
    if (image && app.prefs.showBackground) {
      drawCover(ctx, image, layout.left, layout.top, layout.stageWidth, layout.stageHeight);
      ctx.fillStyle = 'rgba(4,8,19,.58)';
      ctx.fillRect(layout.left, layout.top, layout.stageWidth, layout.stageHeight);
    } else {
      const gradient = ctx.createLinearGradient(layout.left, layout.top, layout.left + layout.stageWidth, layout.top + layout.stageHeight);
      gradient.addColorStop(0, '#0a0f20');
      gradient.addColorStop(0.55, '#111a38');
      gradient.addColorStop(1, '#22132f');
      ctx.fillStyle = gradient;
      ctx.fillRect(layout.left, layout.top, layout.stageWidth, layout.stageHeight);
    }
    // Soft studio glow.
    const glow = ctx.createRadialGradient(
      layout.left + layout.stageWidth * 0.5, layout.top + layout.stageHeight * 0.52, 10,
      layout.left + layout.stageWidth * 0.5, layout.top + layout.stageHeight * 0.52, layout.stageWidth * 0.65,
    );
    glow.addColorStop(0, 'rgba(47,210,184,.08)');
    glow.addColorStop(0.55, 'rgba(69,100,255,.04)');
    glow.addColorStop(1, 'rgba(0,0,0,.25)');
    ctx.fillStyle = glow;
    ctx.fillRect(layout.left, layout.top, layout.stageWidth, layout.stageHeight);

    // Vignette.
    const vignette = ctx.createLinearGradient(0, layout.top, 0, layout.top + layout.stageHeight);
    vignette.addColorStop(0, 'rgba(3,6,14,.42)');
    vignette.addColorStop(0.22, 'rgba(3,6,14,0)');
    vignette.addColorStop(0.78, 'rgba(3,6,14,0)');
    vignette.addColorStop(1, 'rgba(3,6,14,.54)');
    ctx.fillStyle = vignette;
    ctx.fillRect(layout.left, layout.top, layout.stageWidth, layout.stageHeight);

    if (!image && app.prefs.showBackground) {
      // Tiny star field gives the empty stage some depth.
      ctx.save();
      for (let index = 0; index < 46; index++) {
        const seed = Math.sin(index * 127.1 + 311.7) * 43758.5453;
        const fract = seed - Math.floor(seed);
        const second = Math.sin(index * 269.5 + 183.3) * 43758.5453;
        const fract2 = second - Math.floor(second);
        const x = layout.left + fract * layout.stageWidth;
        const y = layout.top + fract2 * layout.stageHeight;
        const alpha = 0.12 + 0.22 * ((index * 37) % 11) / 11;
        ctx.fillStyle = `rgba(190,220,255,${alpha})`;
        ctx.beginPath();
        ctx.arc(x, y, index % 7 === 0 ? 1.5 : 0.8, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawGrid(ctx, layout) {
    ctx.save();
    ctx.strokeStyle = 'rgba(143,180,255,.09)';
    ctx.lineWidth = 1;
    const step = 150;
    for (let x = -675; x <= 675; x += step) {
      const px = layout.originX + x * layout.positionScale.x * layout.scale;
      ctx.beginPath();
      ctx.moveTo(px, layout.top);
      ctx.lineTo(px, layout.top + layout.stageHeight);
      ctx.stroke();
    }
    for (let y = -450; y <= 450; y += step) {
      const py = layout.originY - y * layout.positionScale.y * layout.scale;
      ctx.beginPath();
      ctx.moveTo(layout.left, py);
      ctx.lineTo(layout.left + layout.stageWidth, py);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(143,180,255,.16)';
    ctx.beginPath();
    ctx.moveTo(layout.originX, layout.top);
    ctx.lineTo(layout.originX, layout.top + layout.stageHeight);
    ctx.moveTo(layout.left, layout.originY);
    ctx.lineTo(layout.left + layout.stageWidth, layout.originY);
    ctx.stroke();
    ctx.restore();
  }

  drawJudgeLine(ctx, layout, line, state, selected, index) {
    const scale = layout.scale;
    const centerX = layout.originX + state.x * scale;
    const centerY = layout.originY - state.y * scale;
    const color = toRgb(state.color, [241, 216, 148]);
    const alpha = clamp(state.alpha / 255, 0, 1);
    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(state.rotation * Math.PI / 180);
    ctx.scale(state.scaleX || 0, state.scaleY || 0);
    ctx.globalAlpha = clamp(selected && alpha <= 0 ? 0.35 : alpha, 0, 1);
    const lineColor = selected ? '#76f5e5' : rgba(color, 1);
    ctx.strokeStyle = lineColor;
    ctx.lineCap = 'round';
    ctx.shadowColor = selected ? 'rgba(47,210,184,.9)' : rgba(color, 0.8);
    ctx.shadowBlur = (selected ? 15 : 8) * Math.max(0.5, Math.min(2, scale));
    ctx.lineWidth = (selected ? 6.4 : 5.2);
    ctx.beginPath();
    ctx.moveTo(-2000 * scale, 0);
    ctx.lineTo(2000 * scale, 0);
    ctx.stroke();
    // Bright inner core.
    ctx.shadowBlur = 0;
    ctx.globalAlpha *= 0.78;
    ctx.strokeStyle = selected ? '#d9fffa' : 'rgba(255,250,236,.86)';
    ctx.lineWidth = selected ? 2.1 : 1.3;
    ctx.beginPath();
    ctx.moveTo(-1980 * scale, 0);
    ctx.lineTo(1980 * scale, 0);
    ctx.stroke();
    ctx.restore();
  }

  drawLineNotes(ctx, layout, line, state, lineIndex, time, tempo, positionScale, lineMap, lineSelected) {
    if (!line.notes?.length) return;
    const runtime = this.app.scene.lines[lineIndex];
    if (!runtime) return;
    const entries = runtime.visibleNotes(time, state);
    if (!entries.length) return;
    const scale = layout.scale;
    const centerX = layout.originX + state.x * scale;
    const centerY = layout.originY - state.y * scale;
    const angle = state.rotation * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(angle);
    for (const entry of entries) {
      const note = entry.note;
      const pos = runtime.noteState(entry, state, time, positionScale);
      if (pos.alpha <= 0.005 || Math.abs(pos.size) < 0.001) continue;
      const selected = this.app.selection.kind === 'notes' && this.app.selection.noteIds.has(note._id);
      const multiHit = Boolean(this.noteHighlightCache?.has(note._id));
      const highlight = !selected && multiHit;
      const type = Number(note.type);
      const skinImages = this.app.media.noteSkin?.images;
      const skinKey = type === 1 ? 'click' : type === 4 ? 'drag' : type === 3 ? 'flick' : type === 2 ? 'hold' : null;
      let skinImage = skinKey ? skinImages?.[skinKey] : null;
      if (multiHit && skinKey && skinImages?.[`${skinKey}Mh`]) skinImage = skinImages[`${skinKey}Mh`];
      const width = Math.max(8, 160 * pos.size * scale);
      let height = Math.max(3, 13 * pos.sizeY * scale);
      let hitHeight = 13 * pos.sizeY;
      if (skinImage && type !== 2) {
        const aspect = (skinImage.naturalHeight || 1) / Math.max(1, skinImage.naturalWidth || 1);
        height = width * aspect;
        hitHeight = 160 * pos.size * aspect;
      }
      const localX = pos.x * scale;
      const localY = -pos.y * scale;
      const tailY = -pos.tail * scale;
      const fake = Boolean(note.isFake);
      const alpha = clamp(pos.alpha, 0, 1) * (fake ? (this.app.previewMode ? 0 : 0.42) : 1);
      if (fake && this.app.previewMode) continue;
      if (Math.abs(pos.x) > 2400 || Math.abs(pos.y) > 4200) continue;
      const color = Array.isArray(note.tint) ? note.tint : noteTypeColor(type);
      const noteLabel = NOTE_LABELS[type] ?? 'Note';
      ctx.save();
      ctx.globalAlpha = alpha;
      if (skinImage && type !== 2) {
        this.drawSkinNote(ctx, note, skinImage, color, localX, localY, width, height, selected, highlight, pos, fake);
      } else if (type === 2) {
        this.drawHoldNote(ctx, note, color, localX, localY, tailY, width, height, scale, selected, highlight, pos, fake);
        if (selected && !this.app.previewMode && !this.exportRender) {
          ctx.save();
          ctx.translate(localX, localY);
          ctx.rotate(pos.rotation * Math.PI / 180);
          const grip = clamp(width * .6, 10, 32);
          ctx.fillStyle = '#10151d';
          ctx.fillRect(-grip / 2 - 1, tailY - localY - 3, grip + 2, 6);
          ctx.fillStyle = '#fff';
          ctx.fillRect(-grip / 2, tailY - localY - 2, grip, 4);
          ctx.restore();
        }
      } else {
        this.drawTapNote(ctx, note, color, localX, localY, width, height, scale, selected, highlight, pos, fake, noteLabel);
      }
      ctx.restore();

      // Register hit target for picking and marquee selection.
      const centerHit = this.localToScreen(centerX, centerY, angle, pos.x, pos.y, scale);
      this.hitAreas.push({
        noteId: note._id, lineId: line._id, lineIndex, note, noteRef: { lineIndex, noteIndex: entry.index },
        centerX: centerHit.x, centerY: centerHit.y, angle, scale,
        localX: pos.x, localY: pos.y, tail: pos.tail,
        width: 160 * pos.size, height: hitHeight,
        rotation: (pos.rotation || 0) * (type === 3 && !pos.above ? -1 : 1), isHold: type === 2, isFake: fake,
      });
    }
    ctx.restore();
  }

  drawTapNote(ctx, note, color, x, y, width, height, scale, selected, highlight, pos, fake, label) {
    const type = Number(note.type);
    const accent = rgba(color, 1);
    const edgeColor = selected ? '#ffffff' : highlight ? '#e8fffb' : rgba(lerpRgb(color, [255, 255, 255], 0.58), 1);
    ctx.save();
    ctx.translate(x, y);
    if (type === 3 && pos.above === false) ctx.scale(1, -1);
    ctx.rotate(Number(note.rotation ?? 0) * Math.PI / 180);
    if (selected || highlight) {
      ctx.shadowColor = selected ? 'rgba(255,255,255,.95)' : 'rgba(47,210,184,.9)';
      ctx.shadowBlur = (selected ? 22 : 16) * Math.max(0.5, Math.min(1.6, scale));
    } else {
      ctx.shadowColor = accent;
      ctx.shadowBlur = 10 * Math.max(0.5, Math.min(1.4, scale));
    }
    const gradient = ctx.createLinearGradient(-width / 2, 0, width / 2, 0);
    gradient.addColorStop(0, rgba(color, type === 4 ? 0.35 : 0.24, toRgb(color)));
    gradient.addColorStop(0.16, accent);
    gradient.addColorStop(0.5, 'rgba(255,255,255,.96)');
    gradient.addColorStop(0.84, accent);
    gradient.addColorStop(1, rgba(color, type === 4 ? 0.35 : 0.24, toRgb(color)));
    ctx.fillStyle = gradient;
    const noteHeight = type === 4 ? Math.max(2.4, height * 0.72) : type === 3 ? height * 0.92 : height;
    if (type === 4) {
      // Drag: a slender lozenge.
      roundedRect(ctx, -width / 2, -noteHeight / 2, width, noteHeight, noteHeight / 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = rgba(color, 0.8);
      ctx.lineWidth = Math.max(1, 1.2 * scale);
      ctx.stroke();
    } else if (type === 3) {
      // Flick: a bright bar with arrow caps.
      roundedRect(ctx, -width / 2, -noteHeight / 2, width, noteHeight, noteHeight * 0.38);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,255,255,.92)';
      for (const direction of [-1, 1]) {
        const cx = direction * (width / 2 - noteHeight * 1.25);
        ctx.beginPath();
        ctx.moveTo(cx, -noteHeight * 0.55);
        ctx.lineTo(cx + direction * noteHeight * 0.9, -noteHeight * 1.5);
        ctx.lineTo(cx + direction * noteHeight * 0.35, -noteHeight * 0.2);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      roundedRect(ctx, -width / 2, -noteHeight / 2, width, noteHeight, noteHeight * 0.42);
      ctx.fill();
    }
    // Inner highlight line.
    ctx.shadowBlur = 0;
    ctx.globalAlpha *= 0.88;
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    roundedRect(ctx, -width * 0.29, -Math.max(0.7, noteHeight * 0.11), width * 0.58, Math.max(1.4, noteHeight * 0.22), noteHeight * 0.11);
    ctx.fill();
    if (selected) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.2, 1.6 * scale);
      roundedRect(ctx, -width / 2 - 3, -noteHeight / 2 - 3, width + 6, noteHeight + 6, noteHeight * 0.5);
      ctx.stroke();
    }
    if (fake) {
      ctx.globalAlpha = 0.9;
      ctx.setLineDash([4 * scale, 4 * scale]);
      ctx.strokeStyle = rgba(color, 0.9);
      ctx.lineWidth = Math.max(1, scale);
      roundedRect(ctx, -width / 2 - 2, -noteHeight / 2 - 2, width + 4, noteHeight + 4, noteHeight * 0.4);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    void label;
    ctx.restore();
  }

  drawSkinNote(ctx, note, image, color, x, y, width, height, selected, highlight, pos, fake) {
    const type = Number(note.type);
    ctx.save();
    ctx.translate(x, y);
    if (type === 3 && pos.above === false) ctx.scale(1, -1);
    ctx.rotate(Number(note.rotation ?? 0) * Math.PI / 180);
    if (selected || highlight) {
      ctx.shadowColor = selected ? 'rgba(255,255,255,.95)' : 'rgba(47,210,184,.9)';
      ctx.shadowBlur = selected ? 22 : 16;
    }
    ctx.drawImage(image, -width / 2, -height / 2, width, height);
    ctx.shadowBlur = 0;
    if (selected) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.2, 1.6);
      roundedRect(ctx, -width / 2 - 3, -height / 2 - 3, width + 6, height + 6, 6);
      ctx.stroke();
    }
    if (fake) {
      ctx.globalAlpha = 0.9;
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = rgba(color, 0.9);
      ctx.lineWidth = 1;
      roundedRect(ctx, -width / 2 - 2, -height / 2 - 2, width + 4, height + 4, 5);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  drawHoldNote(ctx, note, color, x, headY, tailY, width, height, scale, selected, highlight, pos, fake) {
    const skin = this.app.media.noteSkin;
    const holdImage = (this.noteHighlightCache?.has(note._id) ? skin?.images?.holdMh : null) ?? skin?.images?.hold ?? null;
    const accent = rgba(color, 1);
    const top = Math.min(headY, tailY);
    const bottom = Math.max(headY, tailY);
    const bodyHeight = Math.max(0, bottom - top - height * 0.25);
    ctx.save();
    ctx.translate(x, 0);
    const rotation = Number(note.rotation ?? 0) * Math.PI / 180;
    if (rotation) {
      ctx.translate(0, headY);
      ctx.rotate(rotation);
      ctx.translate(0, -headY);
    }
    if (holdImage) {
      this.drawHoldSkinNote(ctx, note, holdImage, headY, tailY, width, scale, selected, highlight, pos, fake);
      ctx.restore();
      return;
    }
    if (bodyHeight > 0) {
      const bodyGradient = ctx.createLinearGradient(-width / 2, 0, width / 2, 0);
      bodyGradient.addColorStop(0, rgba(color, 0.05));
      bodyGradient.addColorStop(0.16, rgba(color, 0.58));
      bodyGradient.addColorStop(0.5, rgba(lerpRgb(color, [255, 255, 255], 0.75), 0.72));
      bodyGradient.addColorStop(0.84, rgba(color, 0.58));
      bodyGradient.addColorStop(1, rgba(color, 0.05));
      ctx.fillStyle = bodyGradient;
      ctx.shadowColor = accent;
      ctx.shadowBlur = 7 * Math.max(0.5, Math.min(1.4, scale));
      ctx.fillRect(-width / 2, top + height * 0.15, width, bodyHeight);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = rgba(lerpRgb(color, [255, 255, 255], 0.45), 0.72);
      ctx.lineWidth = Math.max(0.8, scale);
      ctx.beginPath();
      ctx.moveTo(-width / 2 + 1, top + height * 0.3);
      ctx.lineTo(-width / 2 + 1, top + height * 0.3 + bodyHeight);
      ctx.moveTo(width / 2 - 1, top + height * 0.3);
      ctx.lineTo(width / 2 - 1, top + height * 0.3 + bodyHeight);
      ctx.stroke();
      const cap = (y, flip) => {
        ctx.save();
        ctx.translate(0, y);
        if (flip) ctx.scale(1, -1);
        ctx.shadowColor = selected ? 'rgba(255,255,255,.95)' : accent;
        ctx.shadowBlur = (selected ? 18 : 9) * Math.max(0.5, Math.min(1.4, scale));
        const gradient = ctx.createLinearGradient(-width / 2, 0, width / 2, 0);
        gradient.addColorStop(0, rgba(color, 0.35));
        gradient.addColorStop(0.18, accent);
        gradient.addColorStop(0.5, 'rgba(255,255,255,.97)');
        gradient.addColorStop(0.82, accent);
        gradient.addColorStop(1, rgba(color, 0.35));
        ctx.fillStyle = gradient;
        roundedRect(ctx, -width / 2, -height / 2, width, height, height * 0.4);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255,255,255,.9)';
        roundedRect(ctx, -width * 0.28, -Math.max(0.7, height * 0.12), width * 0.56, Math.max(1.4, height * 0.24), height * 0.12);
        ctx.fill();
        ctx.restore();
      };
      if (pos.showHead) cap(headY, pos.above === false);
      cap(tailY, pos.above === false);
    } else {
      ctx.translate(0, headY);
      ctx.shadowColor = accent;
      ctx.shadowBlur = 9 * Math.max(0.5, Math.min(1.2, scale));
      ctx.fillStyle = accent;
      roundedRect(ctx, -width / 2, -height / 2, width, height, height / 2);
      ctx.fill();
    }
    if (selected) {
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(255,255,255,.96)';
      ctx.lineWidth = Math.max(1.1, 1.4 * scale);
      ctx.setLineDash([5 * scale, 4 * scale]);
      ctx.strokeRect(-width / 2 - 3, top - height / 2 - 3, width + 6, bottom - top + height + 6);
      ctx.setLineDash([]);
    }
    if (fake) {
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = rgba(color, 0.9);
      ctx.lineWidth = Math.max(1, scale);
      ctx.setLineDash([4 * scale, 4 * scale]);
      ctx.strokeRect(-width / 2 - 2, top - height / 2 - 2, width + 4, bottom - top + height + 4);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  drawHoldSkinNote(ctx, note, image, headY, tailY, width, scale, selected, highlight, pos, fake) {
    const skin = this.app.media.noteSkin;
    if (!skin || !image) return;
    const usingMh = Boolean(this.noteHighlightCache?.has(note._id) && skin.images?.holdMh && image === skin.images.holdMh);
    const atlas = usingMh ? skin.meta.holdAtlasMH : skin.meta.holdAtlas;
    const imageWidth = Math.max(1, image.naturalWidth || 1);
    const imageHeight = Math.max(1, image.naturalHeight || 1);
    const ratio = width / imageWidth;
    const tailSource = clamp(Number(atlas?.[0]) || 0, 0, imageHeight);
    const headSource = clamp(Number(atlas?.[1]) || 0, 0, imageHeight - tailSource);
    const bodySource = Math.max(0, imageHeight - tailSource - headSource);
    const tailHeight = tailSource * ratio;
    const headHeight = headSource * ratio;
    const above = pos.above !== false;
    const near = headY;
    const far = tailY;
    let tailTop;
    let headTop;
    let bodyTop;
    let bodyBottom;
    if (above) {
      tailTop = far;
      headTop = near - headHeight;
      bodyTop = far + tailHeight;
      bodyBottom = near - headHeight;
    } else {
      tailTop = far - tailHeight;
      headTop = near;
      bodyTop = near + headHeight;
      bodyBottom = far - tailHeight;
    }
    const totalTop = Math.min(headY, tailY);
    const totalHeight = Math.abs(tailY - headY);
    const drawPiece = (sourceY, sourceHeight, destTop, destHeight, flipVertical) => {
      if (!(sourceHeight > 0) || !(destHeight > 0)) return;
      ctx.save();
      ctx.translate(0, destTop + destHeight / 2);
      if (flipVertical) ctx.scale(1, -1);
      ctx.drawImage(image, 0, sourceY, imageWidth, sourceHeight, -width / 2, -destHeight / 2, width, destHeight);
      ctx.restore();
    };
    ctx.save();
    if (selected || highlight) {
      ctx.shadowColor = selected ? 'rgba(255,255,255,.95)' : 'rgba(47,210,184,.85)';
      ctx.shadowBlur = selected ? 20 : 14;
    } else {
      ctx.shadowColor = 'rgba(47,210,184,.45)';
      ctx.shadowBlur = 8;
    }
    if (bodySource > 0 && bodyBottom > bodyTop) {
      if (skin.meta.holdRepeat) {
        const tileHeight = Math.max(1, bodySource * ratio);
        ctx.save();
        ctx.beginPath();
        ctx.rect(-width / 2, bodyTop, width, bodyBottom - bodyTop);
        ctx.clip();
        for (let y = bodyTop; y < bodyBottom; y += tileHeight) {
          drawPiece(tailSource, bodySource, y, tileHeight, !above);
        }
        ctx.restore();
      } else {
        drawPiece(tailSource, bodySource, bodyTop, bodyBottom - bodyTop, !above);
      }
    }
    drawPiece(0, tailSource, tailTop, tailHeight, !above);
    if (pos.showHead || skin.meta.holdKeepHead) {
      drawPiece(imageHeight - headSource, headSource, headTop, headHeight, !above);
    }
    ctx.shadowBlur = 0;
    if (selected) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(255,255,255,.95)';
      ctx.lineWidth = Math.max(1.1, 1.4 * scale);
      ctx.setLineDash([5 * scale, 4 * scale]);
      roundedRect(ctx, -width / 2 - 3, totalTop - 3, width + 6, totalHeight + 6, 6);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (fake) {
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = 'rgba(220,230,250,.85)';
      ctx.lineWidth = Math.max(1, scale);
      ctx.setLineDash([4 * scale, 4 * scale]);
      roundedRect(ctx, -width / 2 - 2, totalTop - 2, width + 4, totalHeight + 4, 5);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
    void note;
  }

  computeSimultaneous(chart, tempo) {
    const times = new Map();
    for (const line of chart.judgeLineList ?? []) {
      const factor = Number(line.bpmfactor ?? 1) || 1;
      for (const note of line.notes ?? []) {
        try {
          const seconds = tempo.seconds(note.startTime, factor) + Number(chart.META.offset ?? 0) / 1000;
          const key = Math.round(seconds * 100000);
          const list = times.get(key) ?? [];
          list.push(note._id);
          times.set(key, list);
        } catch { /* ignore malformed */ }
      }
    }
    const result = new Set();
    for (const list of times.values()) if (list.length > 1) for (const id of list) result.add(id);
    return result;
  }

  drawHitEffects(ctx, layout, chart, states, time, tempo, positionScale) {
    if (!this.app.prefs.showHitEffects) return;
    const scale = layout.scale;
    const skin = this.app.media.noteSkin;
    const fxImage = skin?.images?.hitFx ?? null;
    const fxMeta = fxImage && Array.isArray(skin.meta?.hitFx) ? skin.meta : null;
    const windowSeconds = fxMeta ? Math.max(0.05, Number(fxMeta.hitFxDuration) || 0.5) : 0.48;
    const fxColumns = fxMeta ? fxMeta.hitFx[0] : 0;
    const fxRows = fxMeta ? fxMeta.hitFx[1] : 0;
    const fxFrames = fxColumns * fxRows;
    const hits = [];
    for (const [lineIndex, line] of (chart.judgeLineList ?? []).entries()) {
      const runtime = this.app.scene.lines[lineIndex];
      if (!runtime || line._visible === false) continue;
      for (const entry of runtime.notes) {
        const note = entry.note;
        if (note.isFake) continue;
        const times = note.type === 2 ? [entry.start, entry.end] : [entry.start];
        for (const hitTime of times) {
          const age = time - hitTime;
          if (age < 0 || age > windowSeconds) continue;
          hits.push({ runtime, entry, lineIndex, age, hitTime });
        }
      }
    }
    if (!hits.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const hit of hits) {
      if (hit.lineIndex < 0 || hit.lineIndex >= this.app.scene.lines.length) continue;
      const state = this.app.scene.sampler(hit.hitTime, positionScale)(hit.lineIndex);
      if (!state) continue;
      const pos = hit.runtime.noteState(hit.entry, state, hit.hitTime, positionScale);
      const centerX = layout.originX + state.x * scale;
      const centerY = layout.originY - state.y * scale;
      const angle = state.rotation * Math.PI / 180;
      const point = this.localToScreen(centerX, centerY, angle, pos.x, pos.y, scale);
      const progress = hit.age / windowSeconds;
      const alpha = (1 - progress) ** 1.4;
      const color = Array.isArray(hit.entry.note.tintHitEffects)
        ? hit.entry.note.tintHitEffects
        : noteTypeColor(hit.entry.note.type);
      const radius = (16 + 86 * (1 - (1 - progress) ** 2)) * Math.max(0.6, Math.min(1.35, scale));
      if (fxMeta && fxFrames > 0) {
        const frame = Math.min(fxFrames - 1, Math.floor(progress * fxFrames));
        const column = frame % fxColumns;
        const row = Math.floor(frame / fxColumns);
        const sourceWidth = fxImage.naturalWidth / fxColumns;
        const sourceHeight = fxImage.naturalHeight / fxRows;
        const effectWidth = 190 * Math.max(0.6, Math.min(1.35, scale)) * (Number(fxMeta.hitFxScale) || 1);
        const effectHeight = effectWidth * sourceHeight / Math.max(1, sourceWidth);
        const rotation = fxMeta.hitFxRotate ? angle + (Number(pos.rotation) || 0) * Math.PI / 180 : 0;
        ctx.save();
        ctx.globalAlpha = Math.min(1, alpha * 1.15);
        ctx.translate(point.x, point.y);
        if (rotation) ctx.rotate(rotation);
        ctx.drawImage(
          fxImage,
          column * sourceWidth, row * sourceHeight, sourceWidth, sourceHeight,
          -effectWidth / 2, -effectHeight / 2, effectWidth, effectHeight,
        );
        ctx.restore();
      } else {
        ctx.globalAlpha = alpha * 0.65;
        ctx.strokeStyle = rgba(color, 1);
        ctx.lineWidth = Math.max(1.5, 4.2 * (1 - progress) * Math.max(0.6, Math.min(1.4, scale)));
        ctx.beginPath();
        ctx.arc(point.x, point.y, radius, 0, TAU);
        ctx.stroke();
      }
      // Simple square particles.
      if (!fxMeta || !fxMeta.hideParticles) {
        const seed = hashNumber(hit.entry.note._id ?? 'note');
        for (let index = 0; index < 7; index++) {
          const angleParticle = (seed % 360) * Math.PI / 180 + index * TAU / 7;
          const speed = 26 + ((seed >>> (index + 3)) % 40);
          const distance = speed * progress * Math.max(0.65, Math.min(1.4, scale));
          ctx.globalAlpha = alpha * 0.75;
          ctx.fillStyle = rgba(color, 1);
          const size = Math.max(1.2, 4.2 * (1 - progress) * scale);
          ctx.fillRect(point.x + Math.cos(angleParticle) * distance - size / 2, point.y + Math.sin(angleParticle) * distance - size / 2, size, size);
        }
      }
    }
    ctx.restore();
    void chart; void states; void tempo; void scale;
    void layout;
  }

  drawGameUi(ctx, layout, time) {
    const app = this.app;
    const show = app.previewMode || app.prefs.showGameUI;
    if (!show) return;
    const scale = Math.max(0.75, Math.min(1.25, layout.scale));
    const total = app.chart.judgeLineList.reduce((count, line) => count + (line.notes ?? []).filter(note => !note.isFake).length, 0);
    let complete = 0;
    const offset = Number(app.chart.META.offset ?? 0) / 1000;
    for (const line of app.chart.judgeLineList) {
      const factor = Number(line.bpmfactor ?? 1) || 1;
      for (const note of line.notes ?? []) {
        if (note.isFake) continue;
        try {
          const hitTime = app.tempo.seconds(note.startTime, factor) + offset;
          if (hitTime <= time + 0.001) complete++;
        } catch { /* ignore */ }
      }
    }
    const percent = total ? complete / total : 0;
    const score = Math.round(percent * 1000000).toString().padStart(7, '0');
    ctx.save();
    ctx.globalAlpha = 0.96;
    ctx.textBaseline = 'top';
    ctx.font = `600 ${11 * scale}px Inter, "Segoe UI", "Microsoft YaHei", sans-serif`;
    ctx.fillStyle = 'rgba(195,207,232,.72)';
    ctx.fillText('SCORE', layout.left + 22, layout.top + 20);
    ctx.font = `600 ${18 * scale}px "Cascadia Mono", Consolas, monospace`;
    ctx.fillStyle = '#f4f1ea';
    ctx.fillText(score, layout.left + 22, layout.top + 34);
    ctx.textAlign = 'right';
    ctx.font = `600 ${11 * scale}px Inter, "Segoe UI", "Microsoft YaHei", sans-serif`;
    ctx.fillStyle = 'rgba(195,207,232,.72)';
    ctx.fillText('COMBO', layout.left + layout.stageWidth - 22, layout.top + 20);
    ctx.font = `600 ${24 * scale}px "Cascadia Mono", Consolas, monospace`;
    ctx.fillStyle = '#2fd2b8';
    ctx.fillText(String(complete).padStart(3, '0'), layout.left + layout.stageWidth - 22, layout.top + 32);
    // Progress bar.
    const barWidth = layout.stageWidth - 44;
    const barY = layout.top + layout.stageHeight - 22;
    ctx.fillStyle = 'rgba(255,255,255,.12)';
    roundedRect(ctx, layout.left + 22, barY, barWidth, 3, 1.5);
    ctx.fill();
    ctx.fillStyle = '#2fd2b8';
    roundedRect(ctx, layout.left + 22, barY, barWidth * clamp(percent, 0, 1), 3, 1.5);
    ctx.fill();
    ctx.restore();
  }

  drawEditorOverlay(ctx, layout, states, lineMap) {
    const app = this.app;
    if (app.prefs.showLineNumbers) {
      ctx.save();
      for (const [lineIndex, line] of app.chart.judgeLineList.entries()) {
        if (line._visible === false) continue;
        const state = states[lineIndex];
        if (!state) continue;
        const selected = app.selection.kind === 'line' && app.selection.lineId === line._id;
        const x = layout.originX + state.x * layout.scale;
        const y = layout.originY - state.y * layout.scale;
        const text = String(lineIndex);
        const label = line.Name || `Line ${lineIndex}`;
        const fontSize = selected ? 11 : 10;
        ctx.font = `600 ${fontSize}px Inter, "Segoe UI", "Microsoft YaHei", sans-serif`;
        const width = ctx.measureText(text).width + 14;
        const height = 18;
        ctx.globalAlpha = selected ? 0.98 : 0.72;
        ctx.fillStyle = selected ? 'rgba(10,20,34,.92)' : 'rgba(10,15,28,.78)';
        roundedRect(ctx, x - width / 2, y - 36, width, height, 6);
        ctx.fill();
        if (selected) {
          ctx.strokeStyle = 'rgba(47,210,184,.85)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.fillStyle = selected ? '#e9fffb' : '#d2d8e7';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x, y - 36 + height / 2 + 0.5);
        if (selected) {
          ctx.font = '500 10px Inter, "Segoe UI", "Microsoft YaHei", sans-serif';
          ctx.textAlign = 'left';
          ctx.fillStyle = 'rgba(205,215,235,.9)';
          ctx.fillText(label, x + width / 2 + 7, y - 36 + height / 2 + 0.5);
        }
      }
      ctx.restore();
    }
    // Selection count pill in the corner.
    const noteCount = app.selection.kind === 'notes' ? app.selection.noteIds.size : 0;
    const eventCount = app.selection.kind === 'events' ? app.selection.eventIds.size : 0;
    let hint = '';
    if (app.tool === 'tap' || app.tool === 'hold' || app.tool === 'flick' || app.tool === 'drag') {
      hint = app.tool === 'tap' ? 'Tap 放置：点击判定线或上方空白，Esc / V 返回选择'
        : app.tool === 'hold' ? 'Hold 放置：点击后默认长度为 1 拍'
          : app.tool === 'flick' ? 'Flick 放置：点击上方为向上，点击下方为向下'
            : 'Drag 放置：点击放置，Esc / V 返回选择';
    } else if (noteCount) hint = `已选择 ${noteCount} 个音符`;
    else if (eventCount) hint = `已选择 ${eventCount} 个关键帧`;
    else if (app.selection.kind === 'line') hint = '拖动判定线改位置 · 拖动音符改 X/时间 · 勾定可保持全段数值';
    if (hint) {
      ctx.save();
      ctx.font = '500 11px Inter, "Segoe UI", "Microsoft YaHei", sans-serif';
      const textWidth = ctx.measureText(hint).width;
      ctx.fillStyle = 'rgba(7,12,24,.72)';
      roundedRect(ctx, layout.left + 18, layout.top + layout.stageHeight - 42, textWidth + 20, 24, 7);
      ctx.fill();
      ctx.fillStyle = 'rgba(220,229,246,.9)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(hint, layout.left + 28, layout.top + layout.stageHeight - 30);
      ctx.restore();
    }
    void lineMap;
  }

  drawMarquee(ctx) {
    if (!this.marquee) return;
    const x0 = Math.min(this.marquee.x0, this.marquee.x1);
    const y0 = Math.min(this.marquee.y0, this.marquee.y1);
    const x1 = Math.max(this.marquee.x0, this.marquee.x1);
    const y1 = Math.max(this.marquee.y0, this.marquee.y1);
    ctx.save();
    ctx.fillStyle = 'rgba(47,210,184,.08)';
    ctx.strokeStyle = 'rgba(47,210,184,.8)';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
    ctx.restore();
  }

  drawModeInfo(ctx, layout) {
    const app = this.app;
    if (!app.previewMode) return;
    ctx.save();
    ctx.font = '600 11px Inter, "Segoe UI", "Microsoft YaHei", sans-serif';
    const text = '试玩模式  ·  Esc 返回编辑';
    const width = ctx.measureText(text).width + 32;
    ctx.fillStyle = 'rgba(7,12,24,.74)';
    roundedRect(ctx, layout.left + layout.stageWidth / 2 - width / 2, layout.top + 18, width, 26, 13);
    ctx.fill();
    ctx.strokeStyle = 'rgba(47,210,184,.35)';
    ctx.stroke();
    ctx.fillStyle = '#bcefe8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, layout.left + layout.stageWidth / 2, layout.top + 31);
    ctx.restore();
  }
}

function lerpRgb(left, right, amount) {
  const a = toRgb(left);
  const b = toRgb(right);
  return [0, 1, 2].map(index => Math.round(a[index] + (b[index] - a[index]) * amount));
}

void beatValue; void TAU; void NOTE_LABELS; void NOTE_COLORS;
