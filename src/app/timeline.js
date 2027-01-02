import { timeBounds } from '../core/keyframe-time.js';
// Horizontal timeline: ruler, work area, audio waveform, layer rows,
// keyframes/events and note markers. It handles selection, dragging and
// snap-to-beat gestures, mirroring the timeline conventions of the reference
// workspace while keeping RPE's beat/event model underneath.

import {
  EVENT_COLORS, EVENT_LABELS, NOTE_COLORS, LABEL_COLORS, NOTE_LABELS,
  beatValue, fromNumber, formatBeatShort,
} from '../core/model.js';

const ROW_HEIGHT = 28;
const RULER_HEIGHT = 30;
const AUDIO_TRACK_HEIGHT = 64;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function readTokens() {
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  return {
    panel: read('--panel', '#1b1f2e'),
    surface: read('--surface', '#202537'),
    field: read('--field', '#141824'),
    row: read('--row', '#262c40'),
    rowAlt: read('--row-alt', '#1e2436'),
    border: read('--border', '#2c3247'),
    grid: read('--timeline-grid', 'rgba(143,163,212,.10)'),
    text: read('--text', '#c3c7d3'),
    bright: read('--text-bright', '#f4f1ea'),
    dim: read('--text-dim', '#9aa2bb'),
    accent: read('--accent', '#2fd2b8'),
    accentDim: read('--accent-dim', '#1b4a4f'),
    playhead: read('--playhead', '#ff8a3d'),
    keyframe: read('--keyframe', '#e4ded2'),
    workArea: read('--work-area', '#3b4563'),
    success: read('--success', '#4cc38a'),
  };
}

function rgba(hex, alpha = 1) {
  if (typeof hex !== 'string' || !hex.startsWith('#')) return hex;
  const value = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex;
  if (value.length < 7) return hex;
  return `rgba(${parseInt(value.slice(1, 3), 16)},${parseInt(value.slice(3, 5), 16)},${parseInt(value.slice(5, 7), 16)},${alpha})`;
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, Math.abs(width) / 2, Math.abs(height) / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function formatTime(seconds) {
  const value = Math.max(0, seconds);
  const minutes = Math.floor(value / 60);
  const sec = Math.floor(value % 60);
  const fractions = Math.floor((value % 1) * 100);
  return `${minutes}:${String(sec).padStart(2, '0')}.${String(fractions).padStart(2, '0')}`;
}

function formatShortTime(seconds) {
  const value = Math.max(0, seconds);
  return `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;
}

function formatValue(value) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1000) return value.toFixed(0);
  if (abs >= 100) return value.toFixed(0);
  if (abs >= 10) return value.toFixed(1).replace(/\.0$/, '');
  return value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function diamond(ctx, x, y, radius, fill, stroke = 'rgba(0,0,0,.45)') {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1;
  ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
  ctx.strokeRect(-radius + 0.5, -radius + 0.5, radius * 2 - 1, radius * 2 - 1);
  ctx.restore();
}

function spectrumColor(strength) {
  const stops = [
    [0, [7, 15, 38]],
    [0.28, [20, 58, 125]],
    [0.55, [25, 147, 187]],
    [0.78, [238, 180, 81]],
    [1, [255, 246, 222]],
  ];
  const value = clamp(strength, 0, 1);
  for (let index = 1; index < stops.length; index += 1) {
    const [end, color] = stops[index];
    const [start, previous] = stops[index - 1];
    if (value > end) continue;
    const t = (value - start) / (end - start);
    return [
      Math.round(previous[0] + (color[0] - previous[0]) * t),
      Math.round(previous[1] + (color[1] - previous[1]) * t),
      Math.round(previous[2] + (color[2] - previous[2]) * t),
    ];
  }
  return stops[stops.length - 1][1];
}

export class TimelineView {
  constructor({ canvas, ruler, audioCanvas = null, scrollContainer, scrollbar, thumb, app }) {
    this.canvas = canvas;
    this.ruler = ruler;
    this.audioCanvas = audioCanvas;
    this.ctx = canvas.getContext('2d');
    this.rulerCtx = ruler.getContext('2d');
    this.audioCtx = audioCanvas?.getContext('2d') ?? null;
    this.scrollContainer = scrollContainer;
    this.scrollbar = scrollbar;
    this.thumb = thumb;
    this.app = app;
    this.dpr = 1;
    this.width = 1;
    this.height = 1;
    this.audioHeight = AUDIO_TRACK_HEIGHT;
    this.rows = [];
    this.drag = null;
    this.marquee = null;
    this._spectrumCache = null;
    this.hoverEventId = null;
    this.manualScrollUntil = 0;
    this.lastDraw = 0;
    this._bind();
  }

  _bind() {
    this.canvas.addEventListener('pointerdown', event => this._pointerDown(event, 'tracks'));
    this.ruler.addEventListener('pointerdown', event => this._pointerDown(event, 'ruler'));
    this.canvas.addEventListener('pointermove', event => this._pointerMove(event));
    this.ruler.addEventListener('pointermove', event => this._pointerMove(event));
    this.canvas.addEventListener('pointerup', event => this._pointerUp(event, false));
    this.ruler.addEventListener('pointerup', event => this._pointerUp(event, false));
    this.canvas.addEventListener('pointercancel', event => this._pointerUp(event, true));
    this.ruler.addEventListener('pointercancel', event => this._pointerUp(event, true));
    this.canvas.addEventListener('dblclick', event => this._doubleClick(event));
    this.app.els.timelinePanel.addEventListener('wheel', event => this._wheel(event), { passive: false });
    this.canvas.addEventListener('pointermove', event => this._hoverMove(event));
    this.scrollbar.addEventListener('pointerdown', event => this._scrollDown(event));
    this.scrollbar.addEventListener('pointermove', event => this._scrollMove(event));
    this.scrollbar.addEventListener('pointerup', event => this._scrollUp(event, false));
    this.scrollbar.addEventListener('pointercancel', event => this._scrollUp(event, true));
  }

  get visibleSeconds() {
    return this.width / this.app.view.timelinePxPerSecond;
  }

  get totalSeconds() {
    return Math.max(1, this.app.duration ?? 1);
  }

  /** Keep the displayed playhead inside the viewport while playing. */
  followPlayback(time) {
    // Use playback time directly so scrolling stays in sync at any playback rate.
    const visible = this.visibleSeconds;
    const view = this.app.view;
    if (this.drag || performance.now() < this.manualScrollUntil) return;
    if (time < view.timelineScroll || time > view.timelineScroll + visible * 0.4) {
      view.timelineScroll = Math.max(0, time - visible * 0.4);
    }
  }

  clampScroll() {
    const view = this.app.view;
    const max = Math.max(0, this.totalSeconds - this.visibleSeconds);
    const before = view.timelineScroll;
    view.timelineScroll = clamp(view.timelineScroll, 0, max);
    return before !== view.timelineScroll;
  }

  layout() {
    const rect = this.canvas.getBoundingClientRect();
    const rulerRect = this.ruler.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || rulerRect.width || 1));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.rows = this.app.getTimelineRows();
    const height = Math.max(1, this.rows.length * ROW_HEIGHT);
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      this.canvas.style.height = `${height}px`;
    }
    if (this.ruler.width !== Math.round(width * dpr) || this.ruler.height !== Math.round(RULER_HEIGHT * dpr)) {
      this.ruler.width = Math.round(width * dpr);
      this.ruler.height = Math.round(RULER_HEIGHT * dpr);
    }
    if (this.audioCanvas && this.audioCtx) {
      const audioRect = this.audioCanvas.getBoundingClientRect();
      const audioHeight = Math.max(1, Math.round(audioRect.height || AUDIO_TRACK_HEIGHT));
      this.audioHeight = audioHeight;
      if (this.audioCanvas.width !== Math.round(width * dpr) || this.audioCanvas.height !== Math.round(audioHeight * dpr)) {
        this.audioCanvas.width = Math.round(width * dpr);
        this.audioCanvas.height = Math.round(audioHeight * dpr);
      }
      this.audioCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.rulerCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // The horizontal scrollbar may be measured before the browser has laid it
    // out; the CSS makes it fill the track area after the first frame.
    this.scrollbarWidth = this.scrollbar.clientWidth || width;
  }

  px(time) {
    return (time - this.app.view.timelineScroll) * this.app.view.timelinePxPerSecond;
  }

  timeAtX(x) {
    return this.app.view.timelineScroll + x / this.app.view.timelinePxPerSecond;
  }

  rowAtY(y) {
    const index = Math.floor(y / ROW_HEIGHT);
    return this.rows[index] ?? null;
  }

  _eventPoint(event, target) {
    const rect = target.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top, rect };
  }

  _startMarquee(event, point, row, clickAction) {
    this.marquee = {
      x0: point.x, y0: point.y, x1: point.x, y1: point.y,
      kind: row.kind, additive: event.shiftKey, pointerId: event.pointerId,
    };
    this.drag = {
      type: 'marquee', pointerId: event.pointerId,
      startX: event.clientX, startY: event.clientY, moved: false,
      clickAction, row,
    };
  }

  _pointerDown(event, area) {
    if (event.button !== 0) return;
    this.app.ensureInteractionReady?.();
    this.layout();
    const target = area === 'ruler' ? this.ruler : this.canvas;
    target.focus?.({ preventScroll: true });
    target.setPointerCapture?.(event.pointerId);
    const point = this._eventPoint(event, target);
    if (area === 'ruler') {
      const time = this.timeAtX(point.x);
      if (point.y <= 7) {
        const work = this.app.workArea;
        const startX = this.px(work.start);
        const endX = this.px(work.end);
        let type = null;
        if (Math.abs(point.x - startX) <= 6) type = 'work-start';
        else if (Math.abs(point.x - endX) <= 6) type = 'work-end';
        else if (point.x > startX && point.x < endX) type = 'work-move';
        if (type) {
          this.drag = {
            type, pointerId: event.pointerId, startX: event.clientX,
            initialStart: work.start, initialEnd: work.end, moved: false,
          };
          return;
        }
      }
      this.drag = { type: 'seek', pointerId: event.pointerId };
      this.app.setCurrentTime(this.app.snapTime(time), { origin: 'timeline' });
      return;
    }
    const row = this.rowAtY(point.y);
    if (!row) return;
    const time = this.timeAtX(point.x);
    if (row.kind === 'line') {
      this.app.selectLine(row.lineId, { focusTimeline: true });
      return;
    }
    if (row.kind === 'notes') {
      const hit = this.hitNote(row, point.x);
      // Ctrl/Cmd starts a marquee even over an existing note, so a dense
      // lane never prevents selecting a time range. A plain press on empty
      // space keeps the old click-to-clear behaviour once released.
      if (event.ctrlKey || event.metaKey) {
        this._startMarquee(event, point, row, 'none');
        return;
      }
      if (!hit) {
        this._startMarquee(event, point, row, 'clear-notes');
        return;
      }
      this.app.selectNote(hit.note._id, { toggle: event.shiftKey, lineId: row.lineId });
      if (row.line._locked || !this.app.selection.noteIds.has(hit.note._id)) return;
      if (this.app.playing) this.app.pause();
      const before = this.app.beginChartDrag();
      this.drag = {
        type: hit.part === 'end' ? 'note-end' : 'note-move', pointerId: event.pointerId,
        before, lineId: row.lineId, line: row.line, note: hit.note, part: hit.part,
        pointerBeat: this.app.lineBeatAtTime(row.line, time),
        originalStart: beatValue(hit.note.startTime), originalEnd: beatValue(hit.note.endTime),
        startX: event.clientX, moved: false,
      };
      return;
    }
    if (row.kind === 'noteProperty') {
      this.app.selectNote(row.note.raw._id, { lineId: row.lineId });
      if (row.line._locked) return;
      const before = this.app.beginChartDrag();
      this.drag = {
        type: 'note-value', pointerId: event.pointerId, before, noteId: row.note.raw._id,
        lineId: row.lineId, field: row.field, startX: event.clientX,
        valueStart: Number(row.note.raw[row.field.property] ?? 0), moved: false,
      };
      return;
    }
    if (row.kind === 'property') {
      if (event.altKey && this.app.selection.kind === 'events') {
        const refs = this.app.selectedEvents();
        if (refs.length) {
          try {
            const { first, last } = timeBounds(refs, this.app.tempo);
            if (Math.abs(point.x - this.px(last)) <= 6 && row.events.some(entry =>
              this.app.selection.eventIds.has(entry.event._id) && Math.abs(entry.endSeconds - last) < 1e-7)) {
              this.drag = { type: 'scale', first, last, startX: event.clientX, pointerId: event.pointerId };
              return;
            }
          } catch (error) { this.app.toast(error.message, 'warn'); return; }
        }
      }
      const hit = this.hitEvent(row, point.x);
      if (event.ctrlKey || event.metaKey) {
        this._startMarquee(event, point, row, 'none');
        return;
      }
      if (!hit) {
        this._startMarquee(event, point, row, 'focus-track');
        return;
      }
      this.app.selectEvent(hit.event._id, {
        toggle: event.shiftKey, lineId: row.lineId, type: row.type, layerIndex: row.layerIndex,
      });
      if (row.line._locked) return;
      const before = this.app.beginChartDrag();
      this.drag = {
        type: hit.part === 'start' ? 'event-start' : hit.part === 'end' ? 'event-end' : 'event-move',
        pointerId: event.pointerId, before, lineId: row.lineId, line: row.line,
        event: hit.event, pointerBeat: this.app.lineBeatAtTime(row.line, time),
        originalStart: beatValue(hit.event.startTime), originalEnd: beatValue(hit.event.endTime),
        startX: event.clientX, moved: false, typeName: row.type, layerIndex: row.layerIndex,
      };
      return;
    }
  }

  _pointerMove(event) {
    if (!this.drag) return;
    const drag = this.drag;
    if (drag.type === 'seek') {
      const target = event.currentTarget ?? this.canvas;
      const point = this._eventPoint(event, target);
      this.app.setCurrentTime(this.app.snapTime(this.timeAtX(point.x)), { origin: 'timeline' });
      return;
    }
    if (drag.type?.startsWith('work-')) {
      this._moveWorkArea(event, drag);
      return;
    }
    if (drag.type === 'marquee') {
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 3) return;
      drag.moved = true;
      const point = this._eventPoint(event, this.canvas);
      if (this.marquee) {
        this.marquee.x1 = point.x;
        this.marquee.y1 = point.y;
      }
      this.app.invalidateTimeline();
      return;
    }
    if (Math.abs(event.clientX - drag.startX) < 1 && !drag.moved) return;
    drag.moved = true;
    const target = this.canvas;
    const point = this._eventPoint(event, target);
    const time = this.timeAtX(point.x);
    if (drag.type === 'scale') {
      drag.end = this.app.snapTime(time);
      drag.scale = (drag.end - drag.first) / (drag.last - drag.first);
      this.app.invalidateTimeline();
      return;
    }
    if (drag.type === 'note-move' || drag.type === 'note-end') {
      const line = drag.line;
      const pointerBeat = this.app.lineBeatAtTime(line, time);
      const delta = pointerBeat - drag.pointerBeat;
      if (drag.type === 'note-end') {
        const end = this.app.snapLocalBeat(line, drag.originalEnd + delta);
        drag.note.endTime = fromNumber(Math.max(drag.originalStart + 1 / 19200, end));
      } else {
        const start = this.app.snapLocalBeat(line, drag.originalStart + delta);
        const duration = drag.originalEnd - drag.originalStart;
        drag.note.startTime = fromNumber(start);
        drag.note.endTime = fromNumber(start + duration);
      }
      this.app.liveChartChange(drag.lineId);
      this.app.invalidateAll();
      return;
    }
    if (drag.type.startsWith('event-')) {
      const line = drag.line;
      const pointerBeat = this.app.lineBeatAtTime(line, time);
      const delta = pointerBeat - drag.pointerBeat;
      if (drag.type === 'event-start') {
        const start = this.app.snapLocalBeat(line, drag.originalStart + delta);
        if (start < drag.originalEnd - 1e-4) drag.event.startTime = fromNumber(start);
      } else if (drag.type === 'event-end') {
        const end = this.app.snapLocalBeat(line, drag.originalEnd + delta);
        if (end > drag.originalStart + 1e-4) drag.event.endTime = fromNumber(end);
      } else {
        const start = this.app.snapLocalBeat(line, drag.originalStart + delta);
        const duration = drag.originalEnd - drag.originalStart;
        drag.event.startTime = fromNumber(start);
        drag.event.endTime = fromNumber(start + duration);
      }
      this.app.liveChartChange(drag.lineId);
      this.app.invalidateAll();
      return;
    }
    if (drag.type === 'note-value') {
      const delta = event.clientX - drag.startX;
      if (!drag.moved && Math.abs(delta) < 2) return;
      drag.moved = true;
      const field = drag.field;
      let next = drag.valueStart + delta * field.sensitivity * (event.shiftKey ? 4 : 1);
      if (field.integer) next = Math.round(next);
      else next = Math.round(next * 100) / 100;
      if (field.min !== undefined) next = Math.max(field.min, next);
      if (field.max !== undefined) next = Math.min(field.max, next);
      const found = this.app.findNote(drag.noteId);
      if (!found) return;
      found.note[field.property] = next;
      this.app.liveChartChange(drag.lineId);
      this.app.invalidateAll();
    }
  }

  _pointerUp(event, cancelled) {
    const drag = this.drag;
    this.drag = null;
    if (!drag) return;
    if (drag.type === 'marquee') {
      const marquee = this.marquee;
      this.marquee = null;
      if (!drag.moved) {
        if (!cancelled && drag.clickAction === 'clear-notes') {
          this.app.clearSelection({ keepActiveLine: true });
        } else if (!cancelled && drag.clickAction === 'focus-track') {
          this.app.focusTrack(drag.row.lineId, drag.row.type, drag.row.layerIndex);
        }
        this.app.invalidateTimeline();
        return;
      }
      if (!cancelled && marquee) {
        const x0 = Math.min(marquee.x0, marquee.x1);
        const y0 = Math.min(marquee.y0, marquee.y1);
        const x1 = Math.max(marquee.x0, marquee.x1);
        const y1 = Math.max(marquee.y0, marquee.y1);
        const ids = this.marqueeIds(marquee.kind, x0, y0, x1, y1);
        if (marquee.kind === 'notes') {
          if (!(marquee.additive && !ids.length)) this.app.selectNotes(ids, { additive: marquee.additive });
        } else if (marquee.kind === 'property') {
          this.app.selectTimelineEvents(ids, { additive: marquee.additive });
        }
      }
      this.app.invalidateTimeline();
      return;
    }
    if (drag.type === 'seek' || drag.type?.startsWith('work-')) {
      this.app.saveViewSoon();
      this.app.invalidateTimeline();
      return;
    }
    if (drag.type === 'scale') {
      if (drag.moved && !cancelled) this.app.changeEventTime(drag.scale);
      this.app.invalidateTimeline();
      return;
    }
    if (drag.moved && !cancelled) {
      this.app.sortLineTracks?.(drag.line);
      const label = drag.type === 'note-value'
        ? `调整音符${drag.field.label}`
        : drag.type === 'note-end' ? '调整 Hold 时长'
        : drag.type.startsWith('note') ? '移动音符时间' : '调整关键帧';
      this.app.commitChartDrag(label, drag.before, drag.lineId);
    } else {
      this.app.cancelChartDrag(drag.before, drag.lineId);
    }
    this.app.invalidateAll();
  }

  _doubleClick(event) {
    this.layout();
    const point = this._eventPoint(event, this.canvas);
    const row = this.rowAtY(point.y);
    if (!row) return;
    if (row.kind === 'property') {
      const hit = this.hitEvent(row, point.x);
      if (hit) return;
      const line = row.line;
      const beat = this.app.snapLocalBeat(line, this.app.lineBeatAtTime(line, this.timeAtX(point.x)));
      this.app.addEventAt(row.lineId, row.type, row.layerIndex, beat, 1);
    } else if (row.kind === 'notes') {
      const beat = this.app.snapLocalBeat(row.line, this.app.lineBeatAtTime(row.line, this.timeAtX(point.x)));
      this.app.addNoteAt(row.lineId, 1, beat, 0);
    }
  }

  _hoverMove(event) {
    if (this.drag) return;
    this.layout();
    const point = this._eventPoint(event, this.canvas);
    const row = this.rowAtY(point.y);
    let next = null;
    if (row?.kind === 'property') {
      const hit = this.hitEvent(row, point.x);
      if (hit) next = hit.event._id;
    }
    if (next !== this.hoverEventId) {
      this.hoverEventId = next;
      this.app.invalidateTimeline();
    }
    if (row?.kind === 'notes') {
      const hit = this.hitNote(row, point.x);
      this.canvas.style.cursor = hit?.part === 'end' ? 'ew-resize' : hit ? 'grab' : '';
    } else if (row?.kind === 'noteProperty') this.canvas.style.cursor = 'ew-resize';
    else if (this.hoverEventId) this.canvas.style.cursor = 'pointer';
    else this.canvas.style.cursor = '';
  }

  _wheel(event) {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? ROW_HEIGHT : event.deltaMode === 2 ? this.scrollContainer.clientHeight : 1;
    const delta = (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY) * unit;
    if (!delta) return;
    if (event.ctrlKey || event.metaKey) {
      const x = clamp(event.clientX - this.ruler.getBoundingClientRect().left, 0, this.width);
      this.manualScrollUntil = performance.now() + 1200;
      this.zoomAtPoint(x, delta);
    } else if (event.altKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      this.manualScrollUntil = performance.now() + 1200;
      this.app.view.timelineScroll += delta / this.app.view.timelinePxPerSecond;
      this.clampScroll();
      this.app.invalidateTimeline();
      this.app.saveViewSoon();
    } else {
      this.scrollContainer.scrollTop += event.deltaY * unit;
    }
  }

  zoomAtPoint(anchorX, wheelDelta) {
    const view = this.app.view;
    const time = this.timeAtX(anchorX);
    const factor = Math.exp(-wheelDelta * 0.0018);
    const next = clamp(view.timelinePxPerSecond * factor, 8, 500);
    view.timelinePxPerSecond = next;
    view.timelineScroll = Math.max(0, time - anchorX / next);
    this.clampScroll();
    this.app.invalidateTimeline();
    this.app.saveViewSoon();
    this.app.updateTimelineHeader?.();
  }

  _moveWorkArea(event, drag) {
    const app = this.app;
    const startX = app.view.timelineScroll * app.view.timelinePxPerSecond;
    void startX;
    const rect = this.ruler.getBoundingClientRect();
    const delta = (event.clientX - drag.startX) / app.view.timelinePxPerSecond;
    if (drag.type === 'work-start') {
      const value = app.snapTime(drag.initialStart + delta);
      app.workArea.start = clamp(value, 0, app.workArea.end - 0.05);
    } else if (drag.type === 'work-end') {
      const value = app.snapTime(drag.initialEnd + delta);
      app.workArea.end = clamp(value, app.workArea.start + 0.05, app.duration);
    } else if (drag.type === 'work-move') {
      const length = drag.initialEnd - drag.initialStart;
      let start = app.snapTime(drag.initialStart + delta);
      start = clamp(start, 0, Math.max(0, app.duration - length));
      app.workArea.start = start;
      app.workArea.end = start + length;
    }
    this.app.invalidateTimeline();
    this.app.invalidateTimelineHeader?.();
    void rect;
  }

  hitEvent(row, x) {
    let best = null;
    for (const entry of row.events) {
      const startX = this.px(entry.startSeconds);
      const endX = this.px(entry.endSeconds);
      const tolerance = 6;
      if (Math.abs(x - startX) <= tolerance) {
        const part = endX - startX < 12 ? 'end' : 'start';
        if (!best || Math.abs(x - startX) < best.distance) best = { event: entry.event, part, distance: Math.abs(x - startX) };
      }
      if (Math.abs(x - endX) <= tolerance) {
        if (!best || Math.abs(x - endX) < best.distance) best = { event: entry.event, part: 'end', distance: Math.abs(x - endX) };
      }
    }
    if (best) return best;
    for (const entry of row.events) {
      const startX = this.px(entry.startSeconds);
      const endX = this.px(entry.endSeconds);
      if (x >= Math.min(startX, endX) - 2 && x <= Math.max(startX, endX) + 2) return { event: entry.event, part: 'body' };
    }
    return null;
  }

  hitNote(row, x) {
    let best = null;
    for (const note of row.notes ?? []) {
      const startX = this.px(note.startSeconds);
      const endX = this.px(note.endSeconds);
      const startDistance = Math.abs(x - startX);
      const endDistance = note.raw.type === 2 ? Math.abs(x - endX) : Infinity;
      const tail = endDistance <= startDistance;
      const distance = Math.min(startDistance, endDistance);
      // At a shared endpoint the selected note wins. Otherwise let the
      // right half grab the new head and the left half grab the old tail.
      const tied = distance === best?.distance;
      const selected = this.app.selection.noteIds;
      const prefer = tied && (selected.has(note.raw._id) !== selected.has(best.note._id)
        ? selected.has(note.raw._id) : !tail && x > startX);
      if (distance <= 6 && (!best || distance < best.distance || prefer)) {
        best = { note: note.raw, part: tail ? 'end' : 'start', distance };
      }
    }
    if (best) return best;
    // A wider hit area for the bar body.
    for (const note of row.notes ?? []) {
      const startX = this.px(note.startSeconds);
      const endX = this.px(note.endSeconds);
      if (x >= Math.min(startX, endX) - 2 && x <= Math.max(startX, endX) + 2) return { note: note.raw, part: 'body' };
    }
    return null;
  }

  marqueeIds(kind, x0, y0, x1, y1) {
    const ids = new Set();
    for (const [rowIndex, row] of this.rows.entries()) {
      const top = rowIndex * ROW_HEIGHT;
      const bottom = top + ROW_HEIGHT;
      if (y1 < top || y0 > bottom) continue;
      if (kind === 'notes' && row.kind === 'notes') {
        for (const note of row.notes ?? []) {
          const left = this.px(Math.min(note.startSeconds, note.endSeconds));
          const right = this.px(Math.max(note.startSeconds, note.endSeconds));
          if (right + 3 >= x0 && left - 3 <= x1) ids.add(note.raw._id);
        }
      } else if (kind === 'property' && row.kind === 'property') {
        for (const entry of row.events ?? []) {
          const left = this.px(Math.min(entry.startSeconds, entry.endSeconds));
          const right = this.px(Math.max(entry.startSeconds, entry.endSeconds));
          if (right + 2 >= x0 && left - 2 <= x1) ids.add(entry.event._id);
        }
      }
    }
    return [...ids];
  }

  _scrollDown(event) {
    if (event.button !== 0) return;
    this.layout();
    this.scrollbar.setPointerCapture?.(event.pointerId);
    const rect = this.scrollbar.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const max = Math.max(0, this.totalSeconds - this.visibleSeconds);
    if (event.target === this.thumb) {
      this.drag = {
        type: 'hscroll', pointerId: event.pointerId, startX: event.clientX,
        startScroll: this.app.view.timelineScroll, max,
      };
      return;
    }
    const visibleRatio = this.visibleSeconds / this.totalSeconds;
    const thumbWidth = Math.max(24, this.scrollbarWidth * Math.min(1, visibleRatio));
    const travel = Math.max(1, this.scrollbarWidth - thumbWidth);
    const desiredLeft = clamp(x - thumbWidth / 2, 0, travel);
    this.app.view.timelineScroll = (desiredLeft / travel) * max;
    this.app.invalidateTimeline();
    this.app.saveViewSoon();
    this.drag = {
      type: 'hscroll', pointerId: event.pointerId, startX: event.clientX,
      startScroll: this.app.view.timelineScroll, max,
    };
  }

  _scrollMove(event) {
    if (this.drag?.type !== 'hscroll') return;
    const drag = this.drag;
    const delta = (event.clientX - drag.startX) / Math.max(1, this.scrollbarWidth) * this.totalSeconds;
    this.app.view.timelineScroll = clamp(drag.startScroll + delta, 0, drag.max);
    this.app.invalidateTimeline();
  }

  _scrollUp(event, cancelled) {
    if (this.drag?.type === 'hscroll') {
      this.drag = null;
      if (!cancelled) this.app.saveViewSoon();
    }
  }

  draw() {
    this.layout();
    if (this.app.playing) this.followPlayback(this.app.currentTime);
    this.clampScroll();
    const ctx = this.ctx;
    const tokens = readTokens();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = tokens.panel;
    ctx.fillRect(0, 0, this.width, this.height);

    this.drawTrackBackground(ctx, tokens);
    this.drawGrid(ctx, tokens);
    this.drawRows(ctx, tokens);
    this.drawWorkAreaInTracks(ctx, tokens);
    this.drawPlayheadTracks(ctx, tokens);
    if (this.drag?.type === 'scale' && this.drag.moved) {
      const { first, end, scale } = this.drag;
      const x = this.px(end);
      ctx.save();
      ctx.fillStyle = rgba(tokens.accent, .12);
      ctx.fillRect(this.px(first), 0, x - this.px(first), this.height);
      ctx.fillStyle = tokens.accent;
      ctx.fillRect(x, 0, 2, this.height);
      ctx.font = 'bold 12px monospace';
      ctx.fillText(scale > 0 ? (scale * 100).toFixed(1) + '%' : '×', Math.max(4, Math.min(x + 5, this.width - 72)), this.app.els.trackScroll.scrollTop + 16);
      ctx.restore();
    }
    this.drawMarquee(ctx, tokens);
    this.drawRuler(tokens);
    this.drawAudioTrack(tokens);
    this.updateScrollbar();
  }

  drawTrackBackground(ctx, tokens) {
    for (const [index, row] of this.rows.entries()) {
      ctx.fillStyle = row.kind === 'line' ? tokens.surface : index % 2 ? tokens.rowAlt : tokens.panel;
      ctx.fillRect(0, index * ROW_HEIGHT, this.width, ROW_HEIGHT);
      ctx.strokeStyle = rgba(tokens.border, 0.45);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, index * ROW_HEIGHT + 0.5);
      ctx.lineTo(this.width, index * ROW_HEIGHT + 0.5);
      ctx.stroke();
    }
  }

  drawGrid(ctx, tokens) {
    const app = this.app;
    const view = app.view;
    const start = view.timelineScroll;
    const end = start + this.visibleSeconds;
    ctx.save();
    ctx.lineWidth = 1;
    // Beat grid from the tempo map.
    const tempo = app.tempo;
    const avgBpm = tempo.bpmAtSeconds((start + end) / 2);
    const beatPixels = (60 / avgBpm) * view.timelinePxPerSecond;
    const step = beatPixels >= 9 ? 1 : beatPixels >= 4.5 ? 2 : 4;
    let beat = Math.ceil(tempo.beat(start) / step) * step;
    const lastBeat = tempo.beat(end) + 1;
    while (beat <= lastBeat) {
      const time = tempo.seconds(beat);
      const x = (time - start) * view.timelinePxPerSecond;
      if (x >= -1 && x <= this.width + 1) {
        const bar = Math.abs(beat - Math.round(beat / 4) * 4) < 1e-6;
        ctx.strokeStyle = bar ? rgba(tokens.text, 0.16) : rgba(tokens.text, 0.075);
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, this.height);
        ctx.stroke();
      }
      beat += step;
    }
    // Second grid.
    const timeStep = view.timelinePxPerSecond >= 90 ? 1 : view.timelinePxPerSecond >= 40 ? 2 : view.timelinePxPerSecond >= 18 ? 4 : 8;
    const firstSecond = Math.ceil(start / timeStep) * timeStep;
    for (let time = firstSecond; time <= end; time += timeStep) {
      const x = (time - start) * view.timelinePxPerSecond;
      if (x < 0 || x > this.width) continue;
      ctx.strokeStyle = rgba(tokens.text, 0.045);
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, this.height);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawMarquee(ctx, tokens) {
    const marquee = this.marquee;
    if (!marquee) return;
    const left = Math.min(marquee.x0, marquee.x1);
    const top = Math.min(marquee.y0, marquee.y1);
    const width = Math.max(1, Math.abs(marquee.x1 - marquee.x0));
    const height = Math.max(1, Math.abs(marquee.y1 - marquee.y0));
    ctx.save();
    ctx.fillStyle = rgba(tokens.accent, 0.13);
    ctx.fillRect(left, top, width, height);
    ctx.strokeStyle = rgba(tokens.accent, 0.95);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(left + 0.5, top + 0.5, width, height);
    ctx.restore();
  }

  drawAudioTrack(tokens = readTokens()) {
    if (!this.audioCtx || !this.audioCanvas) return;
    const app = this.app;
    const ctx = this.audioCtx;
    const width = this.width;
    const height = this.audioHeight;
    const view = app.view;
    const duration = Number(app.media.audioDuration) || 0;
    const peaks = app.media.audioPeaks;
    const spectrum = app.media.audioSpectrum;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = tokens.panel;
    ctx.fillRect(0, 0, width, height);
    this.drawAudioGrid(ctx, tokens, width, height);
    this.drawAudioWorkArea(ctx, tokens, width, height);
    if (!app.media.audioBuffer || !(duration > 0)) {
      ctx.font = '10px Inter, "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = rgba(tokens.dim, 0.72);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('未导入音乐  ·  文件 → 导入音乐', 12, height / 2);
      this.drawAudioPlayhead(ctx, tokens, width, height);
      return;
    }
    const mode = view.timelineAudioMode === 'spectrum' ? 'spectrum' : 'waveform';
    if (mode === 'spectrum' && spectrum?.data?.length) {
      const cache = this.ensureSpectrumCache(spectrum);
      if (cache) {
        const start = Math.max(0, view.timelineScroll);
        const end = Math.min(spectrum.duration ?? duration, view.timelineScroll + this.visibleSeconds);
        if (end > start) {
          const sourceX = (start / (spectrum.duration || duration)) * spectrum.columns;
          const sourceWidth = ((end - start) / (spectrum.duration || duration)) * spectrum.columns;
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.globalAlpha = 0.95;
          ctx.drawImage(
            cache, sourceX, 0, Math.max(0.01, sourceWidth), spectrum.bands,
            this.px(start), 0, (end - start) * view.timelinePxPerSecond, height,
          );
          ctx.restore();
        }
      }
    } else if (peaks?.length) {
      this.drawAudioWaveform(ctx, peaks, duration, tokens, width, height);
    } else {
      ctx.font = '10px Inter, "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = rgba(tokens.dim, 0.72);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(mode === 'spectrum' ? '频谱不可用' : '音轨不可用', 12, height / 2);
    }
    this.drawAudioPlayhead(ctx, tokens, width, height);
  }

  drawAudioGrid(ctx, tokens, width, height) {
    const app = this.app;
    const view = app.view;
    const start = view.timelineScroll;
    const end = start + width / view.timelinePxPerSecond;
    const timeStep = view.timelinePxPerSecond >= 90 ? 1 : view.timelinePxPerSecond >= 40 ? 2 : view.timelinePxPerSecond >= 18 ? 4 : 8;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(tokens.text, 0.055);
    for (let time = Math.ceil(start / timeStep) * timeStep; time <= end; time += timeStep) {
      const x = Math.round((time - start) * view.timelinePxPerSecond) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    ctx.strokeStyle = rgba(tokens.border, 0.75);
    ctx.beginPath();
    ctx.moveTo(0, Math.round(height / 2) + 0.5);
    ctx.lineTo(width, Math.round(height / 2) + 0.5);
    ctx.stroke();
    ctx.restore();
  }

  drawAudioWorkArea(ctx, tokens, width, height) {
    const app = this.app;
    const startX = this.px(app.workArea.start);
    const endX = this.px(app.workArea.end);
    const left = Math.max(0, startX);
    const right = Math.min(width, endX);
    if (right <= left) return;
    ctx.save();
    ctx.fillStyle = rgba(tokens.accent, 0.045);
    ctx.fillRect(left, 0, right - left, height);
    ctx.strokeStyle = rgba(tokens.accent, 0.4);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(startX) + 0.5, 0);
    ctx.lineTo(Math.round(startX) + 0.5, height);
    ctx.moveTo(Math.round(endX) - 0.5, 0);
    ctx.lineTo(Math.round(endX) - 0.5, height);
    ctx.stroke();
    ctx.restore();
  }

  drawAudioWaveform(ctx, peaks, duration, tokens, width, height) {
    const view = this.app.view;
    const peaksPerSecond = peaks.length / duration;
    const centerY = height / 2;
    const step = 2;
    ctx.save();
    ctx.fillStyle = rgba(tokens.accent, 0.78);
    for (let x = 0; x < width; x += step) {
      const time = view.timelineScroll + x / view.timelinePxPerSecond;
      if (time < 0 || time > duration) continue;
      const index = Math.floor(time * peaksPerSecond);
      if (index < 0 || index >= peaks.length) continue;
      const barHeight = Math.max(1, peaks[index] * height * 0.78);
      ctx.fillRect(x, centerY - barHeight / 2, step - 0.5, barHeight);
    }
    ctx.restore();
  }

  ensureSpectrumCache(spectrum) {
    if (this._spectrumCache
      && this._spectrumCache.source === spectrum.data
      && this._spectrumCache.columns === spectrum.columns
      && this._spectrumCache.bands === spectrum.bands) return this._spectrumCache.canvas;
    const { columns, bands, data } = spectrum;
    if (!(columns > 0) || !(bands > 0) || typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = columns;
    canvas.height = bands;
    const cacheCtx = canvas.getContext('2d');
    if (!cacheCtx) return null;
    const image = cacheCtx.createImageData(columns, bands);
    const pixels = image.data;
    for (let column = 0; column < columns; column += 1) {
      for (let band = 0; band < bands; band += 1) {
        const value = data[column * bands + band];
        if (!value) continue;
        const strength = value / 255;
        const [red, green, blue] = spectrumColor(strength);
        const row = bands - 1 - band;
        const offset = (row * columns + column) * 4;
        pixels[offset] = red;
        pixels[offset + 1] = green;
        pixels[offset + 2] = blue;
        pixels[offset + 3] = Math.min(255, Math.round(255 * Math.pow(strength, 0.55)));
      }
    }
    cacheCtx.putImageData(image, 0, 0);
    this._spectrumCache = { source: data, columns, bands, canvas };
    return canvas;
  }

  drawAudioPlayhead(ctx, tokens, width, height) {
    const x = this.px(this.app.currentTime);
    if (x < -1 || x > width + 1) return;
    ctx.save();
    ctx.strokeStyle = tokens.playhead;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, height);
    ctx.stroke();
    ctx.fillStyle = tokens.playhead;
    ctx.beginPath();
    ctx.moveTo(x - 4, 0);
    ctx.lineTo(x + 4, 0);
    ctx.lineTo(x, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawRows(ctx, tokens) {
    const app = this.app;
    for (const [rowIndex, row] of this.rows.entries()) {
      const y = rowIndex * ROW_HEIGHT;
      if (row.kind === 'line') {
        this.drawLineRow(ctx, row, y, tokens);
      } else if (row.kind === 'notes') {
        this.drawNoteRow(ctx, row, y, tokens);
      } else if (row.kind === 'noteProperty') {
        this.drawNotePropertyRow(ctx, row, y, tokens);
      } else if (row.kind === 'property') {
        this.drawPropertyRow(ctx, row, y, tokens);
      }
    }
    void app;
  }

  drawLineRow(ctx, row, y, tokens) {
    const app = this.app;
    const color = LABEL_COLORS[row.line._label] ?? '#5b8def';
    const startX = this.px(0);
    const endX = this.px(this.totalSeconds);
    const left = Math.max(-2, startX);
    const right = Math.min(this.width + 2, endX);
    if (right - left < 2) return;
    ctx.save();
    ctx.globalAlpha = row.line._locked ? 0.4 : 0.86;
    roundedRect(ctx, left, y + 6, right - left, 16, 5);
    ctx.fillStyle = rgba(color, 0.22);
    ctx.fill();
    ctx.strokeStyle = rgba(color, 0.34);
    ctx.lineWidth = 1;
    ctx.stroke();
    // A thin colour line at the top edge echoes AE's label-coloured layer bar.
    ctx.fillStyle = rgba(color, 0.8);
    ctx.fillRect(left, y + 5.5, right - left, 1.5);
    if (!row.expanded) {
      for (const entry of row.summaryEvents ?? []) {
        const x = this.px(entry.startSeconds);
        if (x < -4 || x > this.width + 4) continue;
        const c = EVENT_COLORS[entry.type] ?? '#8fa3d9';
        ctx.fillStyle = rgba(c, 0.7);
        ctx.fillRect(x - 1, y + 10, 2, 8);
        const x2 = this.px(entry.endSeconds);
        if (x2 > -4 && x2 < this.width + 4) ctx.fillRect(x2 - 1, y + 10, 2, 8);
      }
    }
    ctx.restore();
    void app;
  }

  drawNoteRow(ctx, row, y, tokens) {
    const app = this.app;
    for (const note of row.notes) {
      const startX = this.px(note.startSeconds);
      const endX = this.px(note.endSeconds);
      if (Math.max(startX, endX) < -24 || Math.min(startX, endX) > this.width + 24) continue;
      const color = NOTE_COLORS[note.raw.type] ?? '#8acbff';
      const selected = app.selection.kind === 'notes' && app.selection.noteIds.has(note.raw._id);
      const yCenter = y + ROW_HEIGHT / 2;
      const alpha = note.raw.isFake ? 0.38 : 0.9;
      ctx.save();
      ctx.globalAlpha = alpha;
      if (note.raw.type === 2) {
        const left = Math.min(startX, endX);
        const width = Math.max(4, Math.abs(endX - startX));
        roundedRect(ctx, left, yCenter - 3, width, 6, 3);
        ctx.fillStyle = rgba(color, selected ? 0.8 : 0.3);
        ctx.fill();
        ctx.strokeStyle = rgba(color, selected ? 1 : 0.65);
        ctx.lineWidth = selected ? 1.4 : 1;
        ctx.stroke();
        diamond(ctx, startX, yCenter, 4, selected ? '#ffffff' : color);
        ctx.fillStyle = selected ? '#ffffff' : color;
        ctx.fillRect(endX - 2, yCenter - 6, 4, 12);
      } else {
        diamond(ctx, startX, yCenter, selected ? 5 : 4.2, selected ? '#ffffff' : color);
      }
      ctx.restore();
    }
  }

  drawNotePropertyRow(ctx, row, y, tokens) {
    const app = this.app;
    const note = row.note.raw;
    const field = row.field;
    const value = Number(note[field.property] ?? 0);
    const color = NOTE_COLORS[note.type] ?? '#8acbff';
    const startX = this.px(row.note.startSeconds);
    const endX = this.px(row.note.endSeconds);
    const yCenter = y + ROW_HEIGHT / 2;
    ctx.save();
    ctx.fillStyle = rgba(color, 0.035);
    ctx.fillRect(0, y + 1, this.width, ROW_HEIGHT - 2);
    if (Number(note.type) === 2) {
      const left = Math.min(startX, endX);
      const width = Math.max(3, Math.abs(endX - startX));
      if (Math.max(startX, endX) >= -24 && Math.min(startX, endX) <= this.width + 24) {
        roundedRect(ctx, left, yCenter - 3, width, 6, 3);
        ctx.fillStyle = rgba(color, 0.16);
        ctx.fill();
        ctx.strokeStyle = rgba(color, 0.35);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    if (startX >= -12 && startX <= this.width + 12) {
      diamond(ctx, startX, yCenter, 3.4, rgba(color, row.line._locked ? 0.35 : 0.78));
    }
    if (Math.min(startX, endX) <= this.width + 12 && Math.max(startX, endX) >= -12) {
      const text = `${field.label}  ${formatValue(value)}`;
      const textX = clamp(startX + 9, 8, Math.max(8, this.width - 110));
      ctx.font = '10px "Cascadia Mono", Consolas, monospace';
      ctx.fillStyle = app.previewMode ? rgba(tokens.dim, 0.7) : rgba(tokens.bright, 0.86);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, textX, yCenter + 0.5);
    }
    ctx.restore();
  }

  drawPropertyRow(ctx, row, y, tokens) {
    const app = this.app;
    const selectedSet = app.selection.kind === 'events' ? app.selection.eventIds : null;
    const color = EVENT_COLORS[row.type] ?? '#8fa3d9';
    const active = app.activeLineId === row.lineId && app.activeProperty === row.type;
    // A very quiet lane background for the active property.
    if (active) {
      ctx.fillStyle = rgba(color, 0.05);
      ctx.fillRect(0, y + 1, this.width, ROW_HEIGHT - 2);
    }
    // Keep contiguous RPE events together as one visual block. A block break
    // is stored on the following event by the explicit "切分" command.
    const groups = [];
    let current = null;
    for (const entry of row.events) {
      if (!current || entry.event._blockStart || entry.startSeconds > current.end + 1e-6) {
        current = { events: [entry], start: Math.min(entry.startSeconds, entry.endSeconds), end: Math.max(entry.startSeconds, entry.endSeconds) };
        groups.push(current);
      } else {
        current.events.push(entry);
        current.end = Math.max(current.end, entry.startSeconds, entry.endSeconds);
      }
    }
    const top = y + 7;
    const height = 14;
    for (const [groupIndex, group] of groups.entries()) {
      const groupX1 = this.px(group.start);
      const groupX2 = this.px(group.end);
      if (Math.max(groupX1, groupX2) < -24 || Math.min(groupX1, groupX2) > this.width + 24) continue;
      const selected = selectedSet ? group.events.some(entry => selectedSet.has(entry.event._id)) : false;
      const hovered = group.events.some(entry => this.hoverEventId === entry.event._id);
      const gap = 2;
      const left = Math.min(groupX1, groupX2) + (groupIndex > 0 ? gap : 0);
      const right = Math.max(groupX1, groupX2) - (groupIndex < groups.length - 1 ? gap : 0);
      const width = Math.max(3, right - left);
      ctx.save();
      roundedRect(ctx, left, top, width, height, 4);
      ctx.fillStyle = rgba(color, selected ? 0.42 : hovered ? 0.32 : 0.22);
      ctx.fill();
      ctx.strokeStyle = selected ? 'rgba(255,255,255,.82)' : rgba(color, selected ? 0.9 : 0.48);
      ctx.lineWidth = selected ? 1.2 : 1;
      ctx.stroke();
      // Faint per-segment curves make the enclosed keyframes legible without
      // visually dividing the block into separate cells.
      for (const entry of group.events) {
        const event = entry.event;
        if (!(width >= 22) || event.start === event.end
          || !Number.isFinite(Number(event.start)) || !Number.isFinite(Number(event.end))) continue;
        const x1 = Math.min(this.px(entry.startSeconds), this.px(entry.endSeconds));
        const x2 = Math.max(this.px(entry.startSeconds), this.px(entry.endSeconds));
        const segmentWidth = Math.max(1, x2 - x1);
        const steps = Math.max(4, Math.min(40, Math.floor(segmentWidth / 4)));
        ctx.beginPath();
        for (let index = 0; index <= steps; index++) {
          const progress = index / steps;
          const eased = eventEasing(event, progress);
          const px = x1 + segmentWidth * progress;
          const py = top + height - 3 - clamp(eased, -0.1, 1.1) * (height - 6);
          if (index === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = rgba(color, selectedSet?.has(event._id) ? 0.95 : 0.62);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      if (this.hoverEventId && group.events.some(entry => entry.event._id === this.hoverEventId)) {
        const hoveredEntry = group.events.find(entry => entry.event._id === this.hoverEventId);
        if (hoveredEntry) {
          const hx1 = Math.min(this.px(hoveredEntry.startSeconds), this.px(hoveredEntry.endSeconds));
          const hx2 = Math.max(this.px(hoveredEntry.startSeconds), this.px(hoveredEntry.endSeconds));
          ctx.fillStyle = 'rgba(255,255,255,.07)';
          ctx.fillRect(hx1, top, Math.max(1, hx2 - hx1), height);
        }
      }
      const keyframes = new Map();
      for (const entry of group.events) {
        const event = entry.event;
        for (const [seconds, selectedKey] of [[entry.startSeconds, selectedSet?.has(event._id)], [entry.endSeconds, selectedSet?.has(event._id)]]) {
          const x = Math.round(this.px(seconds) * 2) / 2;
          const existing = keyframes.get(x);
          keyframes.set(x, { selected: Boolean(selectedKey) || Boolean(existing?.selected) });
        }
      }
      for (const [x, keyframe] of keyframes) {
        diamond(ctx, x, y + ROW_HEIGHT / 2, keyframe.selected ? 4.4 : 3.6, keyframe.selected ? tokens.accent : tokens.keyframe);
      }
      if (selected) {
        const selectedEntries = group.events.filter(entry => selectedSet?.has(entry.event._id));
        if (selectedEntries.length === 1 && width > 70) {
          const event = selectedEntries[0].event;
          ctx.font = '10px "Cascadia Mono", Consolas, monospace';
          ctx.fillStyle = 'rgba(255,255,255,.92)';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${formatValue(event.start)} → ${formatValue(event.end)}`, left + 8, top + height / 2);
        } else if (width > 80) {
          ctx.font = '10px Inter, "Segoe UI", "Microsoft YaHei", sans-serif';
          ctx.fillStyle = 'rgba(255,255,255,.78)';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${group.events.length} 个关键帧`, left + 8, top + height / 2);
        }
      }
      ctx.restore();
    }
    if (!row.events.length) {
      ctx.save();
      ctx.font = '10px Inter, "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = rgba(tokens.dim, 0.55);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('双击空白处添加关键帧', 10, y + ROW_HEIGHT / 2);
      ctx.restore();
    }
  }

  drawWorkAreaInTracks(ctx, tokens) {
    const app = this.app;
    const startX = this.px(app.workArea.start);
    const endX = this.px(app.workArea.end);
    if (endX < 0 || startX > this.width) return;
    const left = Math.max(0, startX);
    const right = Math.min(this.width, endX);
    ctx.save();
    ctx.fillStyle = rgba(tokens.accent, 0.025);
    ctx.fillRect(left, 0, right - left, this.height);
    ctx.strokeStyle = rgba(tokens.accent, 0.2);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left + 0.5, 0);
    ctx.lineTo(left + 0.5, this.height);
    ctx.moveTo(right - 0.5, 0);
    ctx.lineTo(right - 0.5, this.height);
    ctx.stroke();
    ctx.restore();
  }

  drawPlayheadTracks(ctx, tokens) {
    const x = this.px(this.app.currentTime);
    if (x < -1 || x > this.width + 1) return;
    ctx.save();
    ctx.strokeStyle = tokens.playhead;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, this.height);
    ctx.stroke();
    ctx.restore();
  }

  drawRuler(tokens) {
    const app = this.app;
    const ctx = this.rulerCtx;
    const width = this.width;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, width, RULER_HEIGHT);
    ctx.fillStyle = tokens.surface;
    ctx.fillRect(0, 0, width, RULER_HEIGHT);
    ctx.strokeStyle = rgba(tokens.border, 0.8);
    ctx.beginPath();
    ctx.moveTo(0, RULER_HEIGHT - 0.5);
    ctx.lineTo(width, RULER_HEIGHT - 0.5);
    ctx.stroke();

    // Work area strip.
    const startX = this.px(app.workArea.start);
    const endX = this.px(app.workArea.end);
    const barLeft = Math.max(-1, startX);
    const barRight = Math.min(width + 1, endX);
    if (barRight > barLeft) {
      ctx.fillStyle = rgba(tokens.workArea, 0.9);
      ctx.fillRect(barLeft, 0, barRight - barLeft, 5);
      ctx.fillStyle = rgba(tokens.accent, 0.85);
      for (const x of [startX, endX]) if (x >= 0 && x <= width) ctx.fillRect(x - 1.5, 0, 3, 7);
    }

    // Ticks and labels.
    const view = app.view;
    const start = view.timelineScroll;
    const end = start + this.visibleSeconds;
    const timeStep = view.timelinePxPerSecond >= 90 ? 1 : view.timelinePxPerSecond >= 40 ? 2 : view.timelinePxPerSecond >= 18 ? 4 : 8;
    const firstSecond = Math.ceil(start / timeStep) * timeStep;
    ctx.font = '10px "Cascadia Mono", Consolas, monospace';
    ctx.textBaseline = 'top';
    for (let time = firstSecond; time <= end; time += timeStep) {
      const x = (time - start) * view.timelinePxPerSecond;
      if (x < -1 || x > width + 1) continue;
      ctx.strokeStyle = rgba(tokens.text, 0.35);
      ctx.beginPath();
      ctx.moveTo(x + 0.5, RULER_HEIGHT - 9);
      ctx.lineTo(x + 0.5, RULER_HEIGHT - 1);
      ctx.stroke();
      ctx.fillStyle = tokens.dim;
      ctx.textAlign = 'left';
      ctx.fillText(formatShortTime(time), x + 4, 9);
    }
    // Bar/beat ticks.
    const tempo = app.tempo;
    const avgBpm = tempo.bpmAtSeconds((start + end) / 2);
    const beatPixels = (60 / avgBpm) * view.timelinePxPerSecond;
    const beatStep = beatPixels >= 22 ? 1 : beatPixels >= 11 ? 2 : beatPixels >= 5.5 ? 4 : 8;
    let beat = Math.ceil(tempo.beat(start) / beatStep) * beatStep;
    const lastBeat = tempo.beat(end) + 1;
    while (beat <= lastBeat) {
      const time = tempo.seconds(beat);
      const x = (time - start) * view.timelinePxPerSecond;
      if (x >= -1 && x <= width + 1) {
        ctx.strokeStyle = rgba(tokens.text, 0.35);
        ctx.beginPath();
        ctx.moveTo(x + 0.5, RULER_HEIGHT - 7);
        ctx.lineTo(x + 0.5, RULER_HEIGHT - 1);
        ctx.stroke();
      }
      beat += beatStep;
    }
    // Playhead flag.
    const playX = this.px(app.currentTime);
    if (playX >= -10 && playX <= width + 10) {
      ctx.fillStyle = tokens.playhead;
      ctx.beginPath();
      ctx.moveTo(playX - 6, 8);
      ctx.lineTo(playX + 6, 8);
      ctx.lineTo(playX, 17);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = tokens.playhead;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(playX + 0.5, 16);
      ctx.lineTo(playX + 0.5, RULER_HEIGHT);
      ctx.stroke();
    }
  }

  updateScrollbar() {
    const visible = this.visibleSeconds;
    const total = this.totalSeconds;
    const ratio = Math.min(1, visible / total);
    const trackWidth = this.scrollbarWidth || this.scrollbar.clientWidth || 1;
    const thumbWidth = Math.max(24, trackWidth * ratio);
    const travel = Math.max(1, trackWidth - thumbWidth);
    const maxScroll = Math.max(0, total - visible);
    const progress = maxScroll > 0 ? this.app.view.timelineScroll / maxScroll : 0;
    this.thumb.style.width = `${thumbWidth}px`;
    this.thumb.style.transform = `translateX(${clamp(progress, 0, 1) * travel}px)`;
  }
}

function eventEasing(event, progress) {
  if (event.bezier) {
    return bezierValue(progress, event.bezierPoints);
  }
  const type = Number(event.easingType ?? 1);
  const curve = STANDARD_EASINGS[type - 2] ?? (value => value);
  return curve(clamp(progress, 0, 1));
}

// Small local easing evaluation for the mini curve strokes. It intentionally
// mirrors the runtime's most-used curves; the full function lives in
// core/easing.js.
function bezierValue(progress, points) {
  if (!Array.isArray(points) || points.length !== 4) return progress;
  const [x1, y1, x2, y2] = points;
  const p = clamp(progress, 0, 1);
  let low = 0;
  let high = 1;
  const xAt = t => 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t ** 2 * x2 + t ** 3;
  const yAt = t => 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t ** 2 * y2 + t ** 3;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (xAt(mid) < p) low = mid;
    else high = mid;
  }
  return yAt((low + high) / 2);
}

const STANDARD_EASINGS = [
  t => Math.sin(t * Math.PI / 2),
  t => 1 - Math.cos(t * Math.PI / 2),
  t => 1 - (1 - t) ** 2,
  t => t ** 2,
  t => (1 - Math.cos(Math.PI * t)) / 2,
  t => (t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2),
  t => 1 - (1 - t) ** 3,
  t => t ** 3,
  t => 1 - (1 - t) ** 4,
  t => t ** 4,
  t => (t < 0.5 ? 4 * t ** 3 : 1 - ((-2 * t + 2) ** 3) / 2),
  t => (t < 0.5 ? 8 * t ** 4 : 1 - ((-2 * t + 2) ** 4) / 2),
  t => 1 - (1 - t) ** 5,
  t => t ** 5,
  t => (t === 1 ? 1 : 1 - 2 ** (-10 * t)),
  t => (t === 0 ? 0 : 2 ** (10 * t - 10)),
  t => Math.sqrt(1 - (t - 1) ** 2),
  t => 1 - Math.sqrt(Math.abs(1 - t ** 2)),
  t => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
  t => 2.70158 * t ** 3 - 1.70158 * t ** 2,
  t => (t < 0.5 ? (1 - Math.sqrt(1 - (2 * t) ** 2)) / 2 : (Math.sqrt(1 - (-2 * t + 2) ** 2) + 1) / 2),
  t => (t < 0.5
    ? ((2 * t) ** 2 * (3.5949095 * 2 * t - 2.5949095)) / 2
    : (((2 * t - 2) ** 2 * (3.5949095 * (2 * t - 2) + 2.5949095)) + 2) / 2),
  t => (t === 0 || t === 1 ? t : 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI / 3)) + 1),
  t => (t === 0 || t === 1 ? t : -(2 ** (10 * t - 10)) * Math.sin((t * 10 - 10.75) * (2 * Math.PI / 3))),
  t => {
    if (t < 1 / 2.75) return 7.5625 * t * t;
    if (t < 2 / 2.75) return 7.5625 * (t - 1.5 / 2.75) ** 2 + 0.75;
    if (t < 2.5 / 2.75) return 7.5625 * (t - 2.25 / 2.75) ** 2 + 0.9375;
    return 7.5625 * (t - 2.625 / 2.75) ** 2 + 0.984375;
  },
  t => 1 - (t < 1 / 2.75 ? 7.5625 * (1 - t) * (1 - t) : t < 2 / 2.75 ? 7.5625 * (1 - t - 1.5 / 2.75) ** 2 + 0.75 : t < 2.5 / 2.75 ? 7.5625 * (1 - t - 2.25 / 2.75) ** 2 + 0.9375 : 7.5625 * (1 - t - 2.625 / 2.75) ** 2 + 0.984375),
  t => (t < 0.5 ? (1 - bounceOut(1 - 2 * t)) / 2 : (1 + bounceOut(2 * t - 1)) / 2),
  t => (t === 0 || t === 1 ? t : t < 0.5
    ? -(2 ** (20 * t - 10) * Math.sin((20 * t - 11.125) * (2 * Math.PI / 4.5))) / 2
    : (2 ** (-20 * t + 10) * Math.sin((20 * t - 11.125) * (2 * Math.PI / 4.5))) / 2 + 1),
];

function bounceOut(t) {
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) return 7.5625 * (t - 1.5 / 2.75) ** 2 + 0.75;
  if (t < 2.5 / 2.75) return 7.5625 * (t - 2.25 / 2.75) ** 2 + 0.9375;
  return 7.5625 * (t - 2.625 / 2.75) ** 2 + 0.984375;
}

void NOTE_LABELS;
void EVENT_LABELS;
void formatBeatShort;
