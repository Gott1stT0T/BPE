import { collectEvents, eventTimeRange } from './model.js';
import { beatValue, fromNumber } from './tempo.js';

const mirror = new Map();
for (const out of [2, 4, 8, 10, 14, 16, 18, 20, 24, 26]) {
  mirror.set(out, out + 1);
  mirror.set(out + 1, out);
}

function reverseCurve(event) {
  [event.start, event.end] = [event.end, event.start];
  event.easingType = mirror.get(event.easingType) ?? event.easingType;
  const { easingLeft = 0, easingRight = 1 } = event;
  event.easingLeft = 1 - easingRight;
  event.easingRight = 1 - easingLeft;
  if (event.bezier) {
    const [x1, y1, x2, y2] = event.bezierPoints ?? [0, 0, 1, 1];
    event.bezierPoints = [1 - x2, 1 - y2, 1 - x1, 1 - y1];
  }
}

export function timeBounds(refs, tempo) {
  let first = Infinity, last = -Infinity;
  for (const { event, line } of refs) {
    if (line._locked) throw Error('选区包含已锁定的判定线。');
    const [a, b] = eventTimeRange(event, tempo, line.bpmfactor ?? 1);
    first = Math.min(first, a);
    last = Math.max(last, b);
  }
  if (!(last > first)) throw Error('请选择有时长的关键帧。');
  return { first, last };
}

// Plan changes per track before writing anything, even for multi-line selections.
export function transformTime(chart, ids, tempo, scale, reverse = false) {
  if (!(scale > 0 && Number.isFinite(scale))) throw Error('缩放比例必须为正数。');
  const refs = collectEvents(chart).filter(ref => ids.has(ref.event._id));
  if (refs.length !== ids.size) throw Error('选区已变化，请重新选择。');
  const { first, last } = timeBounds(refs, tempo);
  const tracks = new Map();
  for (const { line, type, layerIndex, event } of refs) {
    const track = (layerIndex < 0 ? line.extended : line.eventLayers[layerIndex])[type];
    if (!tracks.has(track)) tracks.set(track, new Map());
    const factor = line.bpmfactor ?? 1;
    const [a, b] = eventTimeRange(event, tempo, factor);
    const convert = offset => {
      const beat = tempo.beat(first + offset * scale, factor);
      if (!Number.isSafeInteger(Math.round(beat * 19200))) throw Error('时间超出范围。');
      return fromNumber(beat);
    };
    const next = { ...event, startTime: convert(reverse ? last - b : a - first),
      endTime: convert(reverse ? last - a : b - first) };
    if (beatValue(next.endTime) <= beatValue(next.startTime)) throw Error('缩放后关键帧过短。');
    if (reverse) reverseCurve(next);
    tracks.get(track).set(event, next);
  }
  const plans = [];
  for (const [track, changes] of tracks) {
    const ordered = [...track].sort((a, b) => beatValue(a.startTime) - beatValue(b.startTime));
    // A cut belongs to a boundary, not to the segment being flipped.
    if (reverse) {
      const selected = ordered.filter(e => changes.has(e));
      for (const [i, event] of selected.entries()) {
        const next = changes.get(event);
        delete next._blockStart;
        const marker = selected[(i + 1) % selected.length]._blockStart;
        if (marker) next._blockStart = true;
      }
    }
    const result = ordered.map(e => changes.get(e) ?? e)
      .sort((a, b) => beatValue(a.startTime) - beatValue(b.startTime));
    let allEnd = -Infinity, selectedEnd = -Infinity;
    for (const e of result) {
      const selected = ids.has(e._id);
      if (beatValue(e.startTime) + 1e-9 < (selected ? allEnd : selectedEnd)) {
        throw Error('变换后同轨事件会重叠，请缩小比例或调整选区。');
      }
      allEnd = Math.max(allEnd, beatValue(e.endTime));
      if (selected) selectedEnd = beatValue(e.endTime);
    }
    plans.push([track, result]);
  }
  for (const [track, result] of plans) result.forEach((e, i) => { track[i] = e; });
}
