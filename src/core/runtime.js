// Runtime evaluation of RPE charts: event tracks, speed integrals, line
// transforms (including parent lines), note state and visibility.

import { eventEasing, eventValueAt, eventProgress } from './easing.js';
import {
  BASE_EVENT_TYPES, EXTENDED_EVENT_TYPES, EVENT_DEFAULTS,
  beatValue, TempoMap, normalizeChart,
} from './model.js';

function clampNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function upperBound(values, target, key) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (key(values[middle]) <= target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function defaultControlFallback(property) {
  return property === 'skew' ? 0 : 1;
}

export class ControlCurve {
  constructor(points, property) {
    this.property = property;
    this.points = [...(points ?? [])]
      .filter(point => point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point[property])))
      .map(point => ({ ...point, x: Number(point.x), [property]: Number(point[property]) }))
      .sort((left, right) => left.x - right.x);
    if (this.points.length > 1 && this.points.every(point => point[property] === this.points[0][property])) {
      this.constant = this.points[0][property];
    }
  }

  value(distance) {
    if (this.points.length <= 1) return defaultControlFallback(this.property);
    if (this.constant !== undefined) return this.constant;
    const index = upperBound(this.points, distance, point => point.x);
    if (index === 0) return this.points[0][this.property];
    if (index >= this.points.length) return this.points.at(-1)[this.property];
    const start = this.points[index - 1];
    const end = this.points[index];
    const amount = eventEasing({ easingType: end.easing ?? 1 }, (distance - start.x) / (end.x - start.x));
    return start[this.property] + (end[this.property] - start[this.property]) * amount;
  }
}

export class EventTrack {
  constructor(events, tempo, factor = 1, fallback = 0) {
    this.fallback = fallback;
    this.tempo = tempo;
    this.factor = factor;
    this.events = (events ?? [])
      .map(event => {
        let start = 0;
        let end = 0;
        try {
          start = tempo.seconds(event.startTime, factor);
          end = tempo.seconds(event.endTime, factor);
        } catch {
          start = 0;
          end = 0;
        }
        return { event, start, end };
      })
      .sort((left, right) => left.start - right.start);
  }

  value(seconds) {
    if (!this.events.length) return this.fallback;
    let index = upperBound(this.events, seconds, entry => entry.start) - 1;
    if (index < 0) index = 0;
    return this.sample(this.events[index], seconds);
  }

  sample(entry, seconds) {
    const event = entry.event;
    if (typeof event.start === 'number' && typeof event.end === 'number' && event.start === event.end) return event.start;
    if (Array.isArray(event.start) && Array.isArray(event.end)
      && event.start.length === event.end.length
      && event.start.every((value, index) => value === event.end[index])) return event.start;
    if (event.trajectory) {
      // Trajectory events store x/y/rotation as one curve. The basic editor
      // still uses their two endpoint values for display.
      return eventValueAt(event, Math.max(0, Math.min(1, eventProgress(entry, seconds))));
    }
    return eventValueAt(event, eventProgress(entry, seconds));
  }
}

const GAUSS = [
  [-0.9602898564975363, 0.10122853629037626],
  [-0.7966664774136267, 0.22238103445337447],
  [-0.525532409916329, 0.3137066458778873],
  [-0.1834346424956498, 0.362683783378362],
  [0.1834346424956498, 0.362683783378362],
  [0.525532409916329, 0.3137066458778873],
  [0.7966664774136267, 0.22238103445337447],
  [0.9602898564975363, 0.10122853629037626],
];

function integrateFunction(fn, start, end) {
  if (!(end > start)) return 0;
  const middle = (start + end) / 2;
  const half = (end - start) / 2;
  let sum = 0;
  for (const [node, weight] of GAUSS) sum += weight * fn(middle + half * node);
  return sum * half;
}

/**
 * Integral of a speed track. The result is converted to RPE's floor distance
 * (units per second × 120), so notes approach the judgement line at the speed
 * authored in the chart.
 */
export class SpeedIntegral {
  constructor(events, tempo, factor = 1, fallback = 0) {
    this.track = new EventTrack(events, tempo, factor, fallback);
    this.fallback = fallback;
    this.constantSpeed = fallback;
    if (!this.track.events.length) {
      this.cuts = [];
      this.cumulative = [];
      return;
    }
    this.constantSpeed = null;
    const cuts = new Set([0]);
    for (const entry of this.track.events) {
      cuts.add(entry.start);
      cuts.add(entry.end);
    }
    this.cuts = [...cuts].sort((a, b) => a - b);
    this.cumulative = new Array(this.cuts.length).fill(0);
    for (let index = 0; index < this.cuts.length - 1; index++) {
      const from = this.cuts[index];
      const to = this.cuts[index + 1];
      this.cumulative[index + 1] = this.cumulative[index] + integrateFunction(time => this.track.value(time), from, to);
    }
  }

  value(seconds) {
    return this.track.value(seconds);
  }

  primitive(seconds) {
    if (this.constantSpeed !== null) return this.constantSpeed * seconds;
    const first = this.cuts[0];
    const last = this.cuts.at(-1);
    if (seconds <= first) return (seconds - first) * this.track.value(first);
    if (seconds >= last) {
      return this.cumulative.at(-1) + (seconds - last) * this.track.value(last);
    }
    const index = Math.max(0, upperBound(this.cuts, seconds, entry => entry) - 1);
    return this.cumulative[index] + integrateFunction(time => this.track.value(time), this.cuts[index], seconds);
  }

  /** Signed distance from time 0 to the queried time. */
  distance(seconds) {
    return (this.primitive(seconds) - this.primitive(0)) * 120;
  }
}

export class LineRuntime {
  constructor(line, tempo) {
    this.line = line;
    this.tempo = tempo;
    this.factor = clampNumber(line.bpmfactor, 1) > 0 ? clampNumber(line.bpmfactor, 1) : 1;
    const layers = Array.isArray(line.eventLayers) ? line.eventLayers : [];
    this.layers = layers;
    this.tracks = Object.fromEntries(BASE_EVENT_TYPES.map(type => [
      type,
      layers.map(layer => new EventTrack(layer?.[type], tempo, this.factor, 0)),
    ]));
    this.activeTracks = Object.fromEntries(Object.entries(this.tracks).map(([type, tracks]) => [
      type, tracks.filter(track => track.events.length > 0),
    ]));
    this.speeds = layers.map(layer => new SpeedIntegral(layer?.speedEvents, tempo, this.factor, 0));

    const defaultColor = (line.Texture && line.Texture !== 'line.png') || line.attachUI ? [255, 255, 255] : [241, 216, 148];
    this.extendedDefaults = {
      scaleXEvents: 1, scaleYEvents: 1, colorEvents: defaultColor,
      textEvents: '', inclineEvents: 0, paintEvents: '', gifEvents: '',
    };
    this.extended = Object.fromEntries(Object.entries(this.extendedDefaults).map(([type, fallback]) => [
      type, new EventTrack(line.extended?.[type], tempo, this.factor, fallback),
    ]));

    const controls = { alpha: 'alphaControl', pos: 'posControl', size: 'sizeControl', skew: 'skewControl', y: 'yControl' };
    this.controls = Object.fromEntries(Object.entries(controls).map(([property, field]) => [
      property, new ControlCurve(line[field], property),
    ]));

    this.notes = (line.notes ?? []).map((note, index) => {
      const start = tempo.seconds(note.startTime, this.factor);
      const end = tempo.seconds(note.endTime, this.factor);
      return {
        note, index, start, end,
        startFloor: this.floor(start) + (Number(note.yOffset) || 0),
        endFloor: this.floor(end) + (Number(note.yOffset) || 0),
        floor: this.floor(start) + (Number(note.yOffset) || 0),
        tail: this.floor(end) + (Number(note.yOffset) || 0),
      };
    });
    this.minNoteSpeed = this.notes.reduce((minimum, entry) => {
      const speed = Math.abs(Number(entry.note.speed ?? 1));
      return speed > 0 ? Math.min(minimum, speed) : minimum;
    }, 4);
    this.minLineSpeed = this.notes.reduce((minimum, entry) => {
      const speed = Math.abs(this.speedAt(entry.start));
      return speed > 0 ? Math.min(minimum, speed) : minimum;
    }, 20);
    this.hasYControl = Array.isArray(line.yControl) && line.yControl.length > 1 && line.yControl.some(point => Number(point.y) !== 1);
    this._floorCache = new Map();
  }

  floor(seconds) {
    let total = 0;
    for (const speed of this.speeds) total += speed.distance(seconds);
    return total;
  }

  speedAt(seconds) {
    let total = 0;
    for (const speed of this.speeds) total += speed.value(seconds);
    return total;
  }

  value(type, seconds) {
    let total = 0;
    for (const track of this.activeTracks[type] ?? []) total += Number(track.value(seconds)) || 0;
    return total;
  }

  state(seconds) {
    const active = this.activeTracks;
    const color = this.extended.colorEvents.value(seconds);
    return {
      x: this.value('moveXEvents', seconds),
      y: this.value('moveYEvents', seconds),
      rotation: this.value('rotateEvents', seconds),
      alpha: this.value('alphaEvents', seconds),
      scaleX: Number(this.extended.scaleXEvents.value(seconds)) || 0,
      scaleY: Number(this.extended.scaleYEvents.value(seconds)) || 0,
      color: Array.isArray(color) ? color : this.extendedDefaults.colorEvents,
      text: String(this.extended.textEvents.value(seconds) ?? ''),
      incline: Number(this.extended.inclineEvents.value(seconds)) || 0,
      floor: this.floor(seconds),
      activeTracks: active,
    };
  }

  _lookaheadSeconds() {
    const lineSpeed = Math.max(0.5, this.minLineSpeed);
    const noteSpeed = Math.max(0.02, this.minNoteSpeed);
    return Math.max(8, Math.min(45, 2600 / (lineSpeed * 120 * noteSpeed)));
  }

  visibleNotes(seconds, state) {
    if (!this.notes.length) return [];
    const lookahead = this._lookaheadSeconds();
    const matches = [];
    for (const entry of this.notes) {
      const note = entry.note;
      if (entry.end < seconds) continue;
      const visibleTime = Number.isFinite(Number(note.visibleTime)) ? Number(note.visibleTime) : 999999;
      if (entry.start - seconds > Math.min(visibleTime, lookahead)) continue;
      if (Number(this.line.isCover ?? 1) === 1 && (Number(note.speed ?? 1) !== 0) && (note.type === 2 ? entry.tail : entry.floor) < state.floor) continue;
      matches.push(entry);
    }
    if (this.hasYControl) return matches;
    return matches;
  }

  noteState(entry, state, seconds, positionScale = { x: 1, y: 1 }) {
    const note = entry.note;
    const isHold = note.type === 2;
    const activeHold = isHold && entry.start <= seconds;
    const offset = Number(note.yOffset) || 0;
    const distance = activeHold ? offset : entry.startFloor - state.floor + offset;
    const speed = Number(note.speed ?? 1);
    const side = Number(note.above ?? 1) === 1 ? 1 : -1;
    const sizeY = isHold ? 1 : this.controls.size.value(distance);
    let horizontal = Number(note.positionX) * (isHold ? 1 : this.controls.pos.value(distance));
    let vertical = distance * speed * side * (isHold ? 1 : this.controls.y.value(distance));
    if (!isHold && Math.abs(state.incline) > 0.01) {
      horizontal -= Math.tan((Number(note.positionX) / 675) * state.incline * Math.PI / 180) * distance * speed * side;
    }
    const parent = Number(this.line.father ?? -1);
    const scale = Number.isInteger(parent) && parent >= 0 ? { x: 1, y: 1 } : positionScale;
    return {
      x: horizontal * scale.x,
      y: vertical * scale.y,
      tail: ((entry.endFloor - state.floor + offset) * speed * side) * scale.y,
      size: Number(note.size ?? 1) * sizeY,
      sizeY,
      alpha: (Number(note.alpha ?? 255) / 255) * this.controls.alpha.value(distance),
      rotation: Number(note.rotation ?? 0),
      skew: isHold ? 0 : Number(note.positionX) * this.controls.skew.value(distance),
      showHead: !activeHold,
      above: side > 0,
      isHold,
    };
  }
}

export class SceneRuntime {
  constructor() {
    this.chart = null;
    this.tempo = null;
    this.lines = [];
    this.order = [];
    this._lineIndex = new Map();
  }

  compile(chart, tempo, { force = false } = {}) {
    if (!force && this.chart === chart && this.tempo === tempo) return;
    const tempoChanged = this.tempo !== tempo;
    const chartChanged = this.chart !== chart;
    if (!force && tempoChanged) this._lineIndex.clear();
    this.chart = chart;
    this.tempo = tempo;
    if (force || chartChanged || tempoChanged) {
      this.lines = (chart.judgeLineList ?? []).map(line => new LineRuntime(line, tempo));
      this._lineIndex = new Map((chart.judgeLineList ?? []).map((line, index) => [line._id, index]));
      this.order = this.lines
        .map((runtime, index) => index)
        .sort((left, right) => Number(this.lines[left].line.zOrder ?? 0) - Number(this.lines[right].line.zOrder ?? 0) || left - right);
    }
  }

  /** Rebuild one line after a local edit while keeping the other runtimes hot. */
  invalidateLine(line, tempo) {
    if (!line || !this.chart) return;
    const index = this._lineIndex.get(line._id) ?? this.chart.judgeLineList.findIndex(entry => entry._id === line._id);
    if (index < 0) return;
    if (tempo && tempo !== this.tempo) {
      this.compile(this.chart, tempo, { force: true });
      return;
    }
    this.lines[index] = new LineRuntime(line, this.tempo);
    this.order = this.lines
      .map((runtime, runtimeIndex) => runtimeIndex)
      .sort((left, right) => Number(this.lines[left].line.zOrder ?? 0) - Number(this.lines[right].line.zOrder ?? 0) || left - right);
  }

  sampler(seconds, positionScale = { x: 1, y: 1 }) {
    const states = [];
    const status = new Uint8Array(this.lines.length);
    const sample = index => {
      if (status[index] === 2) return true;
      if (status[index] === 3) return false;
      status[index] = 3;
      const runtime = this.lines[index];
      if (!runtime) return false;
      const state = runtime.state(seconds);
      state.x *= positionScale.x;
      state.y *= positionScale.y;
      state.lineId = runtime.line._id;
      const local = { ...state };
      const line = runtime.line;
      const parent = Number.isFinite(Number(line.father)) ? Number(line.father) : -1;
      if (Number.isInteger(parent) && parent >= 0 && parent < this.lines.length && parent !== index) {
        if (status[parent] === 3) {
          local.father = -1;
        } else if (!sample(parent)) {
          local.father = -1;
        } else {
          const ancestor = states[parent];
          const angle = -ancestor.rotation * Math.PI / 180;
          const cosine = Math.cos(angle);
          const sine = Math.sin(angle);
          const x = local.x;
          const y = local.y;
          local.x = ancestor.x + x * cosine - y * sine;
          local.y = ancestor.y + x * sine + y * cosine;
          const inherit = line.rotateWithFather === undefined
            ? ((this.chart.META.RPEVersion ?? 0) >= 163 ? ancestor.rotation : 0)
            : (line.rotateWithFather ? ancestor.rotation : 0);
          local.rotation += inherit;
          local.father = parent;
        }
      }
      states[index] = local;
      status[index] = 2;
      return true;
    };
    for (let index = 0; index < this.lines.length; index++) sample(index);
    // Finish unresolved cycles with their local state.
    for (let index = 0; index < this.lines.length; index++) {
      if (!states[index]) {
        const runtime = this.lines[index];
        states[index] = { ...runtime.state(seconds), lineId: runtime.line._id };
        status[index] = 2;
      }
    }
    return index => states[index];
  }

  sample(seconds, positionScale) {
    const get = this.sampler(seconds, positionScale);
    return this.lines.map((runtime, index) => get(index) ?? runtime.state(seconds));
  }
}

/** Re-export a few helpers for tests and UI code. */
export { upperBound };
