// Value-graph editor for the selected event. It edits the same event fields
// used by the runtime, so dragging a handle is immediately visible in the
// composition and timeline.

import { EVENT_COLORS, EVENT_LABELS, beatValue, fromNumber, formatBeatShort } from '../core/model.js';
import { eventValueAt, EASING_NAMES, bezierFromStandard } from '../core/easing.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function readTokens() {
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  return {
    panel: read('--panel', '#1b1f2e'),
    surface: read('--surface', '#202537'),
    field: read('--field', '#141824'),
    border: read('--border', '#2c3247'),
    grid: read('--graph-grid', 'rgba(138,160,210,.12)'),
    text: read('--text', '#c3c7d3'),
    bright: read('--text-bright', '#f4f1ea'),
    dim: read('--text-dim', '#9aa2bb'),
    accent: read('--accent', '#2fd2b8'),
    accentSoft: read('--accent-dim', '#1b4a4f'),
    playhead: read('--playhead', '#ff8a3d'),
    keyframe: read('--keyframe', '#e4ded2'),
    muted: read('--muted', '#858da7'),
  };
}

function labelValue(value) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1000) return value.toFixed(0);
  if (abs >= 100) return value.toFixed(1);
  if (abs >= 10) return value.toFixed(1).replace(/\.0$/, '');
  return value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function niceTickCount(range) {
  if (range <= 0.5) return 4;
  return 4;
}

export class GraphEditor {
  constructor(canvas, app) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.app = app;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.geometry = null;
    this.drag = null;
    this.hover = null;
    this.lastDraw = 0;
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
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }

  selected() {
    return this.app.selectedEvent();
  }

  _bind() {
    this.canvas.addEventListener('pointerdown', event => this._pointerDown(event));
    this.canvas.addEventListener('pointermove', event => this._pointerMove(event));
    this.canvas.addEventListener('pointerup', event => this._pointerUp(event, false));
    this.canvas.addEventListener('pointercancel', event => this._pointerUp(event, true));
    this.canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      if (!this.drag) this.app.invalidateGraph();
      if (!this.drag) this.canvas.style.cursor = 'default';
    });
  }

  _point(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  _pointerDown(event) {
    if (event.button !== 0) return;
    this.resize();
    this.canvas.focus?.({ preventScroll: true });
    const ref = this.selected();
    const geometry = this.geometry;
    if (!ref || !geometry || geometry.error) return;
    const point = this._point(event);
    const hit = this._hitTest(point);
    if (!hit) {
      this.drag = {
        type: 'seek', pointerId: event.pointerId, geometry,
      };
      this.canvas.setPointerCapture?.(event.pointerId);
      return;
    }
    const before = this.app.beginChartDrag();
    if (hit.type === 'handle') {
      const eventRef = ref.event;
      if (!eventRef.bezier) {
        eventRef.bezier = 1;
        eventRef.bezierPoints = [...geometry.provisionalPoints];
        // A standard curve becomes an editable Bézier at its current shape.
      }
    }
    this.drag = {
      type: hit.type,
      part: hit.part,
      pointerId: event.pointerId,
      before,
      geometry,
      lineId: ref.line._id,
      eventRef: ref.event,
      moved: false,
    };
    this.canvas.setPointerCapture?.(event.pointerId);
    this.canvas.style.cursor = hit.type === 'handle' ? 'grabbing' : 'move';
  }

  _pointerMove(event) {
    if (this.drag) {
      const drag = this.drag;
      const point = this._point(event);
      if (drag.type === 'seek') return;
      const geometry = drag.geometry;
      const eventRef = drag.eventRef;
      const beat = clamp(geometry.xToBeat(point.x), geometry.startBeat, geometry.endBeat);
      const value = geometry.yToValue(point.y);
      drag.moved = true;
      if (drag.type === 'endpoint') {
        if (geometry.arrayValues) return;
        if (drag.part === 'start') {
          const endBeat = geometry.endBeat;
          const nextBeat = Math.min(beat, endBeat - 0.001);
          eventRef.startTime = fromNumber(nextBeat);
          eventRef.start = value;
        } else {
          const startBeat = geometry.startBeat;
          const nextBeat = Math.max(beat, startBeat + 0.001);
          eventRef.endTime = fromNumber(nextBeat);
          eventRef.end = value;
        }
      } else {
        if (geometry.arrayValues) return;
        const x1 = clamp((beat - geometry.startBeat) / geometry.duration, 0, 1);
        const signedSpan = (geometry.endValue - geometry.startValue) || 1;
        const y1 = clamp((value - geometry.startValue) / signedSpan, -1.2, 2.2);
        if (drag.part === 0) {
          eventRef.bezierPoints[0] = x1;
          eventRef.bezierPoints[1] = y1;
        } else {
          eventRef.bezierPoints[2] = x1;
          eventRef.bezierPoints[3] = y1;
        }
        eventRef.bezier = 1;
      }
      this.app.liveChartChange(drag.lineId);
      this.app.invalidateAll();
      return;
    }
    this.resize();
    const geometry = this.geometry;
    if (!geometry || geometry.error) return;
    const hit = this._hitTest(this._point(event), true);
    const changed = Boolean(hit) !== Boolean(this.hover)
      || (hit && this.hover && (hit.type !== this.hover.type || hit.part !== this.hover.part));
    this.hover = hit;
    this.canvas.style.cursor = hit ? (hit.type === 'handle' ? 'grab' : 'move') : 'crosshair';
    if (changed) this.app.invalidateGraph();
  }

  _pointerUp(event, cancelled) {
    const drag = this.drag;
    this.drag = null;
    this.canvas.style.cursor = 'default';
    if (!drag) return;
    if (drag.type === 'seek') {
      if (!cancelled) {
        const point = this._point(event);
        const beat = this.geometry ? this.geometry.xToBeat(point.x) : null;
        if (beat !== null) {
          // Seeking in the value graph is intentionally mapped to global
          // chart time only when the user clicks the plot background.
          const ref = this.selected();
          if (ref) {
            const localBeat = clamp(beat, this.geometry.startBeat, this.geometry.endBeat);
            const factor = Number(ref.line.bpmfactor ?? 1) || 1;
            this.app.setCurrentTime(this.app.tempo.seconds(localBeat, factor));
          }
        }
      }
      return;
    }
    if (drag.moved && !cancelled) {
      this.app.commitChartDrag('编辑动画曲线', drag.before, drag.lineId);
    } else {
      this.app.cancelChartDrag(drag.before, drag.lineId);
    }
  }

  _hitTest(point, hover = false) {
    const geometry = this.geometry;
    if (!geometry || geometry.error) return null;
    const tolerance = hover ? 9 : 11;
    const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    if (geometry.showHandles) {
      for (const [index, control] of geometry.controlPoints.entries()) {
        if (distance(point, control) <= tolerance) return { type: 'handle', part: index };
      }
    }
    if (distance(point, geometry.startPoint) <= tolerance) return { type: 'endpoint', part: 'start' };
    if (distance(point, geometry.endPoint) <= tolerance) return { type: 'endpoint', part: 'end' };
    return null;
  }

  draw() {
    this.resize();
    const ctx = this.ctx;
    const app = this.app;
    const width = this.width;
    const height = this.height;
    if (width <= 0 || height <= 0) return;
    const tokens = readTokens();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = tokens.panel;
    ctx.fillRect(0, 0, width, height);

    const ref = this.selected();
    const left = 62;
    const right = 24;
    const top = 38;
    const bottom = 30;
    const plotWidth = Math.max(10, width - left - right);
    const plotHeight = Math.max(10, height - top - bottom);
    const plot = { left, top, width: plotWidth, height: plotHeight, right: left + plotWidth, bottom: top + plotHeight };

    if (!ref) {
      this.geometry = null;
      this.drawEmpty(ctx, width, height, tokens, '在时间轴或检查器中选择一个关键帧 / 事件，即可编辑数值曲线。');
      return;
    }
    const event = ref.event;
    const { line } = ref;
    const startBeat = beatValue(event.startTime);
    const endBeat = beatValue(event.endTime);
    const startValue = event.start;
    const endValue = event.end;
    const arrayValues = Array.isArray(startValue) || typeof startValue === 'string';
    const invalid = !Number.isFinite(startValue) || !Number.isFinite(endValue) || !(endBeat > startBeat);
    if (arrayValues || invalid) {
      this.geometry = { error: true };
      this.drawEmpty(ctx, width, height, tokens, arrayValues ? '颜色、文本与复杂类型事件不适合用数值图表编辑。' : '这个事件缺少可编辑的数值或时间区间。');
      return;
    }

    // Value range includes overshoot from elastic/back curves.
    let low = Math.min(startValue, endValue);
    let high = Math.max(startValue, endValue);
    for (let index = 0; index <= 64; index++) {
      const value = eventValueAt(event, index / 64);
      if (Number.isFinite(value)) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    }
    const rawSpan = high - low;
    const padding = rawSpan > 1e-8 ? rawSpan * 0.16 : Math.max(1, Math.abs(startValue) * 0.12 + 1);
    low -= padding;
    high += padding;
    const valueSpan = high - low;
    const duration = endBeat - startBeat;
    const leftPad = 0;
    const rightPad = 0;
    const xForBeat = beat => plot.left + ((beat - startBeat) / duration) * plot.width;
    const yForValue = value => plot.top + ((high - value) / valueSpan) * plot.height;
    const xToBeat = x => startBeat + ((x - plot.left) / plot.width) * duration;
    const yToValue = y => high - ((y - plot.top) / plot.height) * valueSpan;

    ctx.save();
    ctx.fillStyle = tokens.field;
    roundedRect(ctx, plot.left, plot.top, plot.width, plot.height, 6);
    ctx.fill();
    ctx.strokeStyle = tokens.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Horizontal value grid.
    ctx.font = '10px "Cascadia Mono", Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    const valueTicks = niceTickCount(valueSpan);
    for (let index = 0; index <= valueTicks; index++) {
      const ratio = index / valueTicks;
      const value = high - valueSpan * ratio;
      const y = plot.top + plot.height * ratio;
      ctx.strokeStyle = tokens.grid;
      ctx.beginPath();
      ctx.moveTo(plot.left, y + 0.5);
      ctx.lineTo(plot.right, y + 0.5);
      ctx.stroke();
      ctx.fillStyle = tokens.dim;
      ctx.fillText(labelValue(value), plot.left - 10, y);
    }

    // Vertical beat grid.
    const beatTicks = 8;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let index = 0; index <= beatTicks; index++) {
      const ratio = index / beatTicks;
      const beat = startBeat + duration * ratio;
      const x = plot.left + plot.width * ratio;
      ctx.strokeStyle = tokens.grid;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, plot.top);
      ctx.lineTo(x + 0.5, plot.bottom);
      ctx.stroke();
      ctx.fillStyle = tokens.dim;
      ctx.fillText(formatBeatShort(beat), x, plot.bottom + 8);
    }

    // Current-time indicator.
    const factor = Number(line.bpmfactor ?? 1) || 1;
    let currentLocalBeat = null;
    try {
      currentLocalBeat = app.tempo.beat(app.currentTime / factor);
    } catch { currentLocalBeat = null; }
    if (currentLocalBeat !== null && currentLocalBeat >= startBeat && currentLocalBeat <= endBeat) {
      const x = xForBeat(currentLocalBeat);
      ctx.strokeStyle = tokens.playhead;
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, plot.top);
      ctx.lineTo(x + 0.5, plot.bottom);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Curve path.
    const color = EVENT_COLORS[ref.type] ?? '#7f8cff';
    const points = [];
    const sampleCount = Math.max(48, Math.round(plot.width / 4));
    for (let index = 0; index <= sampleCount; index++) {
      const progress = index / sampleCount;
      const value = eventValueAt(event, progress);
      points.push({ x: xForBeat(startBeat + duration * progress), y: yForValue(value), progress, value });
    }
    const curvePath = new Path2D();
    points.forEach((point, index) => {
      if (index === 0) curvePath.moveTo(point.x, point.y);
      else curvePath.lineTo(point.x, point.y);
    });
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    points.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    ctx.stroke();
    ctx.restore();

    // Filled area under the curve, clipped to the plot.
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.left, plot.top, plot.width, plot.height);
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
    ctx.lineTo(points.at(-1).x, plot.bottom);
    ctx.lineTo(points[0].x, plot.bottom);
    ctx.closePath();
    const fill = ctx.createLinearGradient(0, plot.top, 0, plot.bottom);
    fill.addColorStop(0, colorWithAlpha(color, 0.18));
    fill.addColorStop(1, colorWithAlpha(color, 0));
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();

    // Bézier handles (or ghost handles for standard curves).
    const provisionalPoints = event.bezier ? event.bezierPoints : bezierFromStandard(event.easingType ?? 1);
    const showHandles = Math.abs(endValue - startValue) > 1e-8;
    const controlPoints = showHandles ? [0, 1].map((index) => ({
      x: xForBeat(startBeat + duration * clamp(provisionalPoints[index * 2], 0, 1)),
      y: yForValue(startValue + (endValue - startValue) * provisionalPoints[index * 2 + 1]),
    })) : [];
    const startPoint = { x: xForBeat(startBeat), y: yForValue(startValue) };
    const endPoint = { x: xForBeat(endBeat), y: yForValue(endValue) };
    if (showHandles) {
      ctx.save();
      ctx.strokeStyle = event.bezier ? colorWithAlpha(color, 0.7) : colorWithAlpha(tokens.keyframe, 0.32);
      ctx.lineWidth = 1;
      ctx.setLineDash(event.bezier ? [] : [3, 4]);
      for (const [index, control] of controlPoints.entries()) {
        const anchor = index === 0 ? startPoint : endPoint;
        ctx.beginPath();
        ctx.moveTo(anchor.x, anchor.y);
        ctx.lineTo(control.x, control.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      for (const control of controlPoints) {
        ctx.fillStyle = event.bezier ? tokens.panel : 'rgba(18,24,38,.65)';
        ctx.strokeStyle = event.bezier ? color : colorWithAlpha(tokens.keyframe, 0.6);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(control.x, control.y, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Endpoint keyframes.
    this.drawDiamond(ctx, startPoint.x, startPoint.y, 5.2, tokens.keyframe, true);
    this.drawDiamond(ctx, endPoint.x, endPoint.y, 5.2, tokens.accent, true);

    // Header labels.
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '600 11px Inter, "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = tokens.bright;
    ctx.fillText(`${EVENT_LABELS[ref.type] ?? ref.type} · 图表编辑器`, 16, 12);
    ctx.font = '10px "Cascadia Mono", Consolas, monospace';
    ctx.fillStyle = tokens.dim;
    const easingLabel = event.bezier ? 'Bézier' : EASING_NAMES[(event.easingType ?? 1) - 1] ?? 'Linear';
    ctx.textAlign = 'right';
    ctx.fillText(`${formatBeatShort(startBeat)} → ${formatBeatShort(endBeat)} 拍   ${easingLabel}`, width - 18, 13);
    ctx.textAlign = 'left';
    ctx.fillStyle = tokens.dim;
    ctx.fillText('拖动端点改值与时间 · 拖动控制点改曲线', 62, height - 21);
    if (showHandles && !event.bezier) {
      ctx.textAlign = 'right';
      ctx.fillStyle = colorWithAlpha(tokens.dim, 0.9);
      ctx.fillText('控制点为预览，拖动后转为 Bézier', width - 24, height - 21);
    }

    // Hover tooltip.
    if (this.hover) {
      const point = this.hover.type === 'handle'
        ? controlPoints[this.hover.part]
        : this.hover.part === 'start' ? startPoint : endPoint;
      if (point) {
        ctx.save();
        const text = this.hover.type === 'handle' ? '曲线控制点' : this.hover.part === 'start' ? '开始关键帧' : '结束关键帧';
        ctx.font = '10px Inter, "Segoe UI", "Microsoft YaHei", sans-serif';
        const textWidth = ctx.measureText(text).width + 14;
        const bx = Math.min(width - textWidth - 6, point.x + 12);
        const by = Math.max(4, point.y - 28);
        ctx.fillStyle = 'rgba(8,13,25,.92)';
        roundedRect(ctx, bx, by, textWidth, 20, 5);
        ctx.fill();
        ctx.strokeStyle = tokens.border;
        ctx.stroke();
        ctx.fillStyle = tokens.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx + 7, by + 10.5);
        ctx.restore();
      }
    }

    this.geometry = {
      error: false,
      plot,
      startBeat,
      endBeat,
      startValue,
      endValue,
      valueSpan: Math.abs(endValue - startValue) || 1,
      duration,
      arrayValues,
      xForBeat,
      yForValue,
      xToBeat,
      yToValue,
      startPoint,
      endPoint,
      controlPoints,
      provisionalPoints,
      showHandles,
    };
    void app;
    void tokens;
  }

  drawDiamond(ctx, x, y, size, fill, selected = false) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = fill;
    ctx.strokeStyle = selected ? '#ffffff' : 'rgba(0,0,0,.5)';
    ctx.lineWidth = selected ? 1.4 : 1;
    roundedRect(ctx, -size / 2, -size / 2, size, size, 1.2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  drawEmpty(ctx, width, height, tokens, message) {
    ctx.fillStyle = tokens.panel;
    ctx.fillRect(0, 0, width, height);
    ctx.font = '500 12px Inter, "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = tokens.dim;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(message, width / 2, height / 2);
  }
}

function colorWithAlpha(color, alpha) {
  if (typeof color === 'string' && color.startsWith('#')) {
    const hex = color.slice(1);
    const value = hex.length === 3 ? hex.split('').map(part => part + part).join('') : hex;
    const r = parseInt(value.slice(0, 2), 16);
    const g = parseInt(value.slice(2, 4), 16);
    const b = parseInt(value.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  return color;
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, Math.abs(width) / 2, Math.abs(height) / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}
