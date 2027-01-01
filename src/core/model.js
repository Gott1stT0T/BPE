// Chart model in Re:PhiEdit's JSON shape. The editor keeps a few private,
// session-friendly fields (prefixed with "_") that are removed on export.

import { EASING_MAX } from './easing.js';
import { eventEasing, eventValueAt } from './easing.js';
import { beatValue, fromNumber, parseBeat, formatBeat, formatBeatShort, TempoMap } from './tempo.js';

export { beatValue, fromNumber, parseBeat, formatBeat, formatBeatShort, TempoMap };

export const BASE_EVENT_TYPES = ['moveXEvents', 'moveYEvents', 'rotateEvents', 'alphaEvents', 'speedEvents'];
export const EXTENDED_EVENT_TYPES = ['scaleXEvents', 'scaleYEvents', 'colorEvents', 'paintEvents', 'textEvents', 'inclineEvents', 'gifEvents'];
export const TIMELINE_EVENT_TYPES = [...BASE_EVENT_TYPES, 'scaleXEvents', 'scaleYEvents'];

export const EVENT_LABELS = {
  moveXEvents: '位置 X',
  moveYEvents: '位置 Y',
  rotateEvents: '旋转',
  alphaEvents: '不透明度',
  speedEvents: '流速',
  scaleXEvents: '缩放 X',
  scaleYEvents: '缩放 Y',
  colorEvents: '颜色',
  textEvents: '文本',
  inclineEvents: '倾斜',
  gifEvents: 'GIF',
  paintEvents: '上色',
};

export const EVENT_DEFAULTS = {
  moveXEvents: 0,
  moveYEvents: 0,
  rotateEvents: 0,
  alphaEvents: 255,
  speedEvents: 10,
  scaleXEvents: 1,
  scaleYEvents: 1,
  inclineEvents: 0,
};

export const EVENT_COLORS = {
  moveXEvents: '#5b8def',
  moveYEvents: '#8fd8d2',
  rotateEvents: '#f2a7c3',
  alphaEvents: '#aaa6f2',
  speedEvents: '#e9c84a',
  scaleXEvents: '#f4bb8f',
  scaleYEvents: '#a3d9a8',
  colorEvents: '#e35bc0',
  textEvents: '#c4ad88',
  inclineEvents: '#44b366',
  gifEvents: '#e5534b',
  paintEvents: '#9b5de5',
};

export const NOTE_LABELS = { 1: 'Tap', 2: 'Hold', 3: 'Flick', 4: 'Drag' };
export const NOTE_COLORS = { 1: '#54d7ff', 2: '#49e3d2', 3: '#ff637c', 4: '#ffd15c' };
export const NOTE_SHORT = { 1: 'Tap', 2: 'Hold', 3: 'Flick', 4: 'Drag' };
export const NOTE_TOOLS = { 1: 'tap', 2: 'hold', 3: 'flick', 4: 'drag' };
export const TOOL_NOTE_TYPES = { tap: 1, hold: 2, flick: 3, drag: 4 };

export const LABEL_COLORS = {
  red: '#e5534b', yellow: '#e9c84a', aqua: '#8fd8d2', pink: '#f2a7c3',
  lavender: '#aaa6f2', peach: '#f4bb8f', sea_foam: '#a3d9a8', blue: '#5b8def',
  green: '#44b366', purple: '#9b5de5', orange: '#ff8a3d', brown: '#a6693d',
  fuchsia: '#e35bc0', cyan: '#2fd2b8', sandstone: '#c4ad88', dark_green: '#2e7048',
};
export const LABEL_NAMES = Object.keys(LABEL_COLORS);

let fallbackCounter = 0;

export function uid(prefix = 'id') {
  const cryptoObject = globalThis.crypto;
  if (cryptoObject?.randomUUID) return `${prefix}_${cryptoObject.randomUUID().replaceAll('-', '').slice(0, 16)}`;
  fallbackCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${fallbackCounter.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function clone(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function numeric(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function beatArray(value, fallback = 0) {
  try {
    return fromNumber(beatValue(value));
  } catch {
    return fromNumber(fallback);
  }
}

function defaultLayer() {
  const layer = {};
  layer.moveXEvents = [createEvent(0, 0, 0, 1)];
  layer.moveYEvents = [createEvent(0, 0, 0, 1)];
  layer.rotateEvents = [createEvent(0, 0, 0, 1)];
  layer.alphaEvents = [createEvent(255, 255, 0, 1)];
  layer.speedEvents = [createEvent(10, 10, 0, 1)];
  return layer;
}

export function createEvent(start = 0, end = start, startBeat = 0, endBeat = startBeat + 1, easingType = 1) {
  return {
    startTime: fromNumber(startBeat),
    endTime: fromNumber(endBeat),
    start,
    end,
    easingType: Math.max(1, Math.min(EASING_MAX, Math.round(numeric(easingType, 1)))),
    easingLeft: 0,
    easingRight: 1,
    bezier: 0,
    bezierPoints: [0, 0, 1, 1],
    linkgroup: 0,
    _id: uid('ev'),
  };
}

export function createLine(name = '判定线', label) {
  return {
    Name: name,
    Group: 0,
    Texture: 'line.png',
    bpmfactor: 1,
    father: -1,
    rotateWithFather: true,
    isCover: 1,
    zOrder: 0,
    anchor: [0.5, 0.5],
    isGif: false,
    eventLayers: [defaultLayer()],
    extended: {},
    notes: [],
    numOfNotes: 0,
    _id: uid('ln'),
    _visible: true,
    _locked: false,
    _pinned: false,
    _label: label ?? 'red',
  };
}

export function createNote(type = 1, beat = 0, positionX = 0, endBeat = beat, options = {}) {
  type = Number(type);
  if (!NOTE_LABELS[type]) throw new Error('未知音符类型');
  return {
    type,
    startTime: fromNumber(beat),
    endTime: fromNumber(type === 2 ? endBeat : beat),
    positionX: numeric(positionX, 0),
    above: 1,
    isFake: 0,
    speed: 1,
    size: 1,
    yOffset: 0,
    visibleTime: 999999,
    alpha: 255,
    rotation: 0,
    _id: uid('nt'),
    ...options,
  };
}

export function createChart(name = '未命名谱面') {
  const chart = {
    META: {
      RPEVersion: 170,
      name,
      composer: '',
      charter: '',
      illustration: '',
      level: '',
      song: '',
      background: '',
      offset: 0,
    },
    BPMList: [{ bpm: 120, startTime: [0, 0, 1] }],
    judgeLineGroup: ['Default'],
    judgeLineList: [createLine('Line 1')],
    blockAreaList: [],
  };
  return chart;
}

function normalizeEvent(raw, type, lineIndex, typeName) {
  const event = raw && typeof raw === 'object' ? clone(raw) : {};
  const startBeat = beatArray(event.startTime ?? 0, 0);
  event.startTime = startBeat;
  event.endTime = beatArray(event.endTime ?? startBeat, beatValue(startBeat));

  const defaultStart = EVENT_DEFAULTS[typeName] ?? 0;
  if (typeName === 'colorEvents') {
    event.start = Array.isArray(event.start) ? event.start.map(value => numeric(value, 255)) : [241, 216, 148];
    event.end = Array.isArray(event.end) ? event.end.map(value => numeric(value, 255)) : [...event.start];
  } else if (typeName === 'textEvents') {
    event.start = String(event.start ?? '');
    event.end = String(event.end ?? '');
  } else {
    event.start = numeric(event.start, defaultStart);
    event.end = numeric(event.end, event.start);
  }

  event.easingType = Math.max(1, Math.min(EASING_MAX, Math.round(numeric(event.easingType, 1))));
  event.easingLeft = numeric(event.easingLeft, 0);
  event.easingRight = numeric(event.easingRight, 1);
  event.bezier = event.bezier ? 1 : 0;
  if (!Array.isArray(event.bezierPoints) || event.bezierPoints.length !== 4 || !event.bezierPoints.every(Number.isFinite)) {
    event.bezierPoints = [0, 0, 1, 1];
  } else {
    event.bezierPoints = event.bezierPoints.map(Number);
  }
  event.linkgroup ??= 0;
  if (!event._id) event._id = uid('ev');
  void type;
  void lineIndex;
  return event;
}

function normalizeLayer(raw, lineIndex) {
  const layer = raw && typeof raw === 'object' ? clone(raw) : {};
  for (const type of BASE_EVENT_TYPES) {
    if (Array.isArray(layer[type])) layer[type] = layer[type].map(event => normalizeEvent(event, type, lineIndex, type));
  }
  return layer;
}

function normalizeNote(raw, lineIndex, noteIndex) {
  const note = raw && typeof raw === 'object' ? clone(raw) : {};
  const type = Number(note.type);
  if (!NOTE_LABELS[type]) throw new Error(`judgeLineList[${lineIndex}].notes[${noteIndex}] 的类型无效`);
  note.type = type;
  note.startTime = beatArray(note.startTime ?? 0, 0);
  note.endTime = type === 2 ? beatArray(note.endTime ?? note.startTime, beatValue(note.startTime)) : beatArray(note.startTime, beatValue(note.startTime));
  note.positionX = numeric(note.positionX, 0);
  note.above = note.above === undefined ? 1 : numeric(note.above, 1);
  note.isFake = note.isFake ? 1 : 0;
  note.speed = numeric(note.speed, 1);
  note.size = numeric(note.size, 1);
  note.yOffset = numeric(note.yOffset, 0);
  note.visibleTime = numeric(note.visibleTime, 999999);
  note.alpha = numeric(note.alpha, 255);
  note.rotation = numeric(note.rotation, 0);
  if (!note._id) note._id = uid('nt');
  return note;
}

function normalizeMETA(raw, fallbackName) {
  const meta = raw && typeof raw === 'object' && !Array.isArray(raw) ? clone(raw) : {};
  meta.RPEVersion = numeric(meta.RPEVersion, 170);
  meta.name = meta.name === undefined || meta.name === null || meta.name === '' ? fallbackName : String(meta.name);
  for (const key of ['composer', 'charter', 'illustration', 'level', 'song', 'background']) {
    if (meta[key] === undefined || meta[key] === null) meta[key] = '';
    else meta[key] = String(meta[key]);
  }
  meta.offset = numeric(meta.offset, 0);
  if (!meta.illustration && meta.background) meta.illustration = meta.background;
  if (!meta.background && meta.illustration) meta.background = meta.illustration;
  return meta;
}

function normalizeBPMList(raw) {
  const input = Array.isArray(raw) && raw.length ? raw : [{ bpm: 120, startTime: [0, 0, 1] }];
  const points = input.map((entry, index) => ({
    ...(entry && typeof entry === 'object' ? entry : {}),
    startTime: beatArray(entry?.startTime ?? 0, 0),
    bpm: numeric(entry?.bpm, 120) > 0 ? numeric(entry?.bpm, 120) : 120,
  }));
  points.sort((a, b) => beatValue(a.startTime) - beatValue(b.startTime));
  // Keep the first BPM point at or before zero. Charts normally start at 0.
  if (beatValue(points[0].startTime) > 0) points.unshift({ bpm: points[0].bpm, startTime: [0, 0, 1] });
  return points;
}

/**
 * Normalise any accepted chart shape into an editable BPE chart. Unknown
 * fields are preserved so RPE features outside the editor survive round trips.
 */
export function normalizeChart(raw, { name } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('文件不是有效的谱面 JSON');
  if (raw.formatVersion === 3 && Array.isArray(raw.judgeLineList)) return normalizeChart(convertOfficialV3(raw, name));
  if (!raw.META || typeof raw.META !== 'object' || !Array.isArray(raw.judgeLineList)) {
    throw new Error('缺少 META 或 judgeLineList，不是可识别的 RPE / Phigros 谱面');
  }

  const chart = clone(raw);
  chart.META = normalizeMETA(chart.META, name ?? '未命名谱面');
  chart.BPMList = normalizeBPMList(chart.BPMList);
  chart.judgeLineGroup = Array.isArray(chart.judgeLineGroup) && chart.judgeLineGroup.length
    ? chart.judgeLineGroup.map(value => String(value ?? ''))
    : ['Default'];
  chart.blockAreaList = Array.isArray(chart.blockAreaList) ? chart.blockAreaList : (chart.blockAreaList ?? []);

  chart.judgeLineList = chart.judgeLineList.map((rawLine, lineIndex) => {
    const line = rawLine && typeof rawLine === 'object' ? clone(rawLine) : {};
    line.Name = line.Name === undefined || line.Name === null ? `Line ${lineIndex + 1}` : String(line.Name);
    line.Group = numeric(line.Group, 0);
    line.Texture = line.Texture === undefined || line.Texture === null ? 'line.png' : String(line.Texture);
    line.bpmfactor = numeric(line.bpmfactor, 1) > 0 ? numeric(line.bpmfactor, 1) : 1;
    line.father = Number.isInteger(Number(line.father)) && Number(line.father) >= 0 ? Number(line.father) : -1;
    line.rotateWithFather = line.rotateWithFather === undefined ? true : Boolean(line.rotateWithFather);
    line.isCover = numeric(line.isCover, 1);
    line.zOrder = numeric(line.zOrder, 0);
    line.anchor = Array.isArray(line.anchor) && line.anchor.length === 2 && line.anchor.every(Number.isFinite)
      ? line.anchor.map(Number)
      : [0.5, 0.5];
    line.isGif = Boolean(line.isGif);
    line.extended = line.extended && typeof line.extended === 'object' && !Array.isArray(line.extended) ? clone(line.extended) : {};
    for (const type of EXTENDED_EVENT_TYPES) {
      if (Array.isArray(line.extended[type])) {
        line.extended[type] = line.extended[type].map(event => normalizeEvent(event, type, lineIndex, type));
      }
    }
    if (!Array.isArray(line.eventLayers) || line.eventLayers.length === 0) {
      line.eventLayers = [defaultLayer()];
    } else {
      line.eventLayers = line.eventLayers.map(layer => normalizeLayer(layer, lineIndex));
    }
    if (!Array.isArray(line.notes)) line.notes = [];
    line.notes = line.notes.map((note, noteIndex) => normalizeNote(note, lineIndex, noteIndex));
    line.numOfNotes = line.notes.length;
    line._id ||= uid('ln');
    line._visible = line._visible === undefined ? true : Boolean(line._visible);
    line._locked = Boolean(line._locked);
    line._label = LABEL_COLORS[line._label] ? line._label : LABEL_NAMES[lineIndex % LABEL_NAMES.length];
    return line;
  });

  // Remove invalid parent links rather than emitting a cyclic runtime later.
  for (const [index, line] of chart.judgeLineList.entries()) {
    if (line.father >= chart.judgeLineList.length || line.father === index) line.father = -1;
  }
  return chart;
}

/** Convert a Phigros v3 format chart to a basic RPE chart. */
export function convertOfficialV3(raw, name) {
  const chart = createChart(name ?? raw.META?.name ?? '导入的 Phigros 谱面');
  const baseBpm = numeric(raw.judgeLineList?.[0]?.bpm, 120) || 120;
  chart.BPMList = [{ bpm: baseBpm, startTime: [0, 0, 1] }];
  chart.META.offset = numeric(raw.offset, 0) * 1000;
  chart.META.composer = raw.META?.composer ?? raw.composer ?? '';
  chart.META.charter = raw.META?.charter ?? raw.charter ?? '';
  chart.META.name = raw.META?.name ?? raw.name ?? chart.META.name;
  chart.META.level = raw.META?.level ?? raw.level ?? '';
  chart.judgeLineList = (raw.judgeLineList ?? []).map((source, index) => {
    const line = createLine(`Line ${index + 1}`);
    const factor = baseBpm / (numeric(source.bpm, baseBpm) || baseBpm);
    line.bpmfactor = factor;
    const layer = {};
    const ticks = ticks => Math.max(-100, Math.floor(numeric(ticks, 0) + 0.1)) / 32;
    const toEvents = (sourceName, target, valueOf, endOf = valueOf) => {
      layer[target] = (source[sourceName] ?? []).map(event => createEvent(
        valueOf(event.start, event),
        endOf(event.end, event),
        ticks(event.startTime),
        ticks(event.endTime),
      ));
    };
    toEvents('speedEvents', 'speedEvents', value => numeric(value, 0) * 4.5);
    layer.alphaEvents = (source.judgeLineDisappearEvents ?? []).map(event => createEvent(
      numeric(event.start, 1) * 255, numeric(event.end, 1) * 255, ticks(event.startTime), ticks(event.endTime),
    ));
    layer.moveXEvents = (source.judgeLineMoveEvents ?? []).map(event => createEvent(
      -675 + numeric(event.start, 0.5) * 1350, -675 + numeric(event.end, 0.5) * 1350, ticks(event.startTime), ticks(event.endTime),
    ));
    layer.moveYEvents = (source.judgeLineMoveEvents ?? []).map(event => createEvent(
      -450 + numeric(event.start2, 0.5) * 900, -450 + numeric(event.end2, 0.5) * 900, ticks(event.startTime), ticks(event.endTime),
    ));
    layer.rotateEvents = (source.judgeLineRotateEvents ?? []).map(event => createEvent(
      -numeric(event.start, 0), -numeric(event.end, 0), ticks(event.startTime), ticks(event.endTime),
    ));
    line.eventLayers = [layer];
    const noteType = { 1: 1, 2: 4, 3: 2, 4: 3 };
    for (const [collection, above] of [['notesAbove', 1], ['notesBelow', 2]]) {
      for (const sourceNote of source[collection] ?? []) {
        const type = noteType[sourceNote.type];
        if (!type) continue;
        const note = createNote(type, ticks(sourceNote.time), numeric(sourceNote.positionX, 0) * 75,
          ticks(numeric(sourceNote.time, 0) + numeric(sourceNote.holdTime, 0)));
        note.above = above;
        note.speed = type === 2 ? 1 : numeric(sourceNote.speed, 1);
        line.notes.push(note);
      }
    }
    line.numOfNotes = line.notes.length;
    return line;
  });
  return chart;
}

export function parseChartJson(text) {
  let raw;
  try {
    raw = JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('JSON 解析失败，请检查文件内容');
  }
  const official = raw?.formatVersion === 3 && Array.isArray(raw.judgeLineList) && !raw.META;
  const chart = normalizeChart(raw);
  return { chart, format: official ? 'phigros-v3' : 'rpe' };
}

export function createLayer() {
  return {};
}

export function defaultEventLayer() {
  return defaultLayer();
}

export function ensureEventTrack(line, layerIndex, type) {
  while (line.eventLayers.length <= layerIndex) line.eventLayers.push({});
  const layer = line.eventLayers[layerIndex];
  if (!Array.isArray(layer[type])) layer[type] = [];
  return layer[type];
}

export function getEventTrack(line, type, layerIndex = 0) {
  if (type === 'scaleXEvents' || type === 'scaleYEvents') {
    return Array.isArray(line.extended?.[type]) ? line.extended[type] : [];
  }
  return line.eventLayers?.[layerIndex]?.[type] ?? [];
}

export function ensureExtendedTrack(line, type) {
  if (!line.extended || typeof line.extended !== 'object') line.extended = {};
  if (!Array.isArray(line.extended[type])) line.extended[type] = [];
  return line.extended[type];
}

export function sortEvents(events) {
  return events.sort((a, b) => beatValue(a.startTime) - beatValue(b.startTime));
}

/** Strip editor-private fields (leading underscores) before an RPE export. */
export function cleanForExport(chart) {
  const strip = value => {
    if (Array.isArray(value)) return value.map(strip);
    if (value && typeof value === 'object') {
      if (ArrayBuffer.isView(value)) return value;
      const result = {};
      for (const [key, entry] of Object.entries(value)) {
        if (key.startsWith('_')) continue;
        result[key] = strip(entry);
      }
      return result;
    }
    return value;
  };
  const clean = strip(chart);
  for (const line of clean.judgeLineList ?? []) {
    line.numOfNotes = Array.isArray(line.notes) ? line.notes.length : 0;
    if (!line.Texture) line.Texture = 'line.png';
    if (!line.extended) line.extended = {};
  }
  if (!clean.META?.RPEVersion) {
    if (!clean.META) clean.META = {};
    clean.META.RPEVersion = 170;
  }
  return clean;
}

export function serializeChart(chart, { pretty = true } = {}) {
  const clean = cleanForExport(chart);
  return `${JSON.stringify(clean, null, pretty ? 2 : 0)}${pretty ? '\n' : ''}`;
}

export function cloneChart(chart) {
  return clone(chart);
}

export function chartEndSeconds(chart, tempo = new TempoMap(chart.BPMList)) {
  let end = 0;
  for (const line of chart.judgeLineList ?? []) {
    const factor = numeric(line.bpmfactor, 1) || 1;
    for (const note of line.notes ?? []) {
      try {
        end = Math.max(end, tempo.seconds(note.startTime, factor));
        end = Math.max(end, tempo.seconds(note.endTime, factor));
      } catch { /* malformed imported entry */ }
    }
    for (const layer of [...(line.eventLayers ?? []), line.extended ?? {}]) {
      if (!layer || typeof layer !== 'object') continue;
      for (const type of [...BASE_EVENT_TYPES, ...EXTENDED_EVENT_TYPES]) {
        for (const event of layer[type] ?? []) {
          try {
            end = Math.max(end, tempo.seconds(event.startTime, factor));
            end = Math.max(end, tempo.seconds(event.endTime, factor));
          } catch { /* ignore malformed imported entries */ }
        }
      }
    }
  }
  return end;
}

export function chartStats(chart) {
  let notes = 0;
  let holds = 0;
  let fake = 0;
  let events = 0;
  for (const line of chart.judgeLineList ?? []) {
    notes += line.notes?.length ?? 0;
    holds += (line.notes ?? []).filter(note => Number(note.type) === 2).length;
    fake += (line.notes ?? []).filter(note => note.isFake).length;
    for (const layer of [...(line.eventLayers ?? []), line.extended ?? {}]) {
      if (!layer || typeof layer !== 'object') continue;
      for (const type of [...BASE_EVENT_TYPES, ...EXTENDED_EVENT_TYPES]) events += layer[type]?.length ?? 0;
    }
  }
  return { lines: chart.judgeLineList?.length ?? 0, notes, holds, fake, events };
}

export function collectNotes(chart) {
  const list = [];
  for (const [lineIndex, line] of (chart.judgeLineList ?? []).entries()) {
    for (const [noteIndex, note] of (line.notes ?? []).entries()) list.push({ lineIndex, noteIndex, line, note });
  }
  return list;
}

export function collectEvents(chart) {
  const list = [];
  for (const [lineIndex, line] of (chart.judgeLineList ?? []).entries()) {
    for (const [layerIndex, layer] of (line.eventLayers ?? []).entries()) {
      for (const type of BASE_EVENT_TYPES) for (const [eventIndex, event] of (layer?.[type] ?? []).entries()) {
        list.push({ lineIndex, layerIndex, type, eventIndex, line, event });
      }
    }
    for (const type of EXTENDED_EVENT_TYPES) for (const [eventIndex, event] of (line.extended?.[type] ?? []).entries()) {
      list.push({ lineIndex, layerIndex: -1, type, eventIndex, line, event });
    }
  }
  return list;
}

export function eventTimeRange(event, tempo, factor = 1) {
  return [tempo.seconds(event.startTime, factor), tempo.seconds(event.endTime, factor)];
}

export function splitEvent(event, cutBeat, { keepId = true } = {}) {
  const start = beatValue(event.startTime);
  const end = beatValue(event.endTime);
  if (!(cutBeat > start && cutBeat < end)) return null;
  const progress = (cutBeat - start) / (end - start);
  const cutValue = eventValueAt(event, progress);
  const left = {
    ...clone(event),
    endTime: fromNumber(cutBeat),
    end: cutValue,
    _id: keepId ? event._id ?? uid('ev') : uid('ev'),
  };
  const right = {
    ...clone(event),
    startTime: fromNumber(cutBeat),
    start: cutValue,
    _id: uid('ev'),
  };
  delete left.customEasing;
  delete right.customEasing;
  if (left.trajectory || right.trajectory) {
    delete left.trajectory;
    delete right.trajectory;
  }
  return [left, right];
}

/**
 * Insert an event and overwrite the given beat range in one track. Surrounding
 * events are trimmed/split so the result stays a continuous RPE event chain.
 * Advanced custom curves are preserved outside the edited range only.
 */
export function overwriteEventRange(line, layerIndex, type, startBeat, endBeat, startValue, endValue, options = {}) {
  if (endBeat < startBeat) [startBeat, endBeat] = [endBeat, startBeat];
  const events = type === 'scaleXEvents' || type === 'scaleYEvents'
    ? ensureExtendedTrack(line, type)
    : ensureEventTrack(line, layerIndex, type);
  const start = Math.max(-1e7, Number(startBeat));
  const end = Math.max(start, Number(endBeat));
  const next = [];
  for (const event of events) {
    const eventStart = beatValue(event.startTime);
    const eventEnd = beatValue(event.endTime);
    if (eventEnd <= start || eventStart >= end) {
      next.push(event);
      continue;
    }
    if (eventStart < start && eventEnd > start) {
      const [left] = splitEvent(event, start);
      if (left) next.push(left);
    }
    if (eventStart < end && eventEnd > end) {
      const [, right] = splitEvent(event, end);
      if (right) next.push(right);
    }
  }
  const created = createEvent(startValue, endValue, start, end, options.easingType ?? 1);
  if (options.bezier) {
    created.bezier = 1;
    created.easingType = options.easingType ?? 1;
    created.bezierPoints = Array.isArray(options.bezierPoints) ? options.bezierPoints.map(Number) : [0.33, 0, 0.67, 1];
  }
  if (options.easingLeft !== undefined) created.easingLeft = options.easingLeft;
  if (options.easingRight !== undefined) created.easingRight = options.easingRight;
  if (options.linkgroup !== undefined) created.linkgroup = options.linkgroup;
  next.push(created);
  next.sort((a, b) => beatValue(a.startTime) - beatValue(b.startTime));
  if (type === 'scaleXEvents' || type === 'scaleYEvents') line.extended[type] = next;
  else {
    while (line.eventLayers.length <= layerIndex) line.eventLayers.push({});
    line.eventLayers[layerIndex][type] = next;
  }
  return created;
}

export function adjustFatherAfterDelete(chart, removedIndex) {
  for (const line of chart.judgeLineList) {
    if (line.father === removedIndex) line.father = -1;
    else if (line.father > removedIndex) line.father -= 1;
  }
  return chart;
}

export function descendantsOf(chart, lineIndex) {
  const result = new Set();
  const stack = [lineIndex];
  while (stack.length) {
    const current = stack.pop();
    for (const [index, line] of chart.judgeLineList.entries()) {
      if (line.father === current && !result.has(index)) {
        result.add(index);
        stack.push(index);
      }
    }
  }
  return result;
}

export function lineTimeToLocalBeat(line, seconds, tempo) {
  const factor = numeric(line?.bpmfactor, 1) || 1;
  return tempo.beat(seconds / factor);
}

export function lineLocalBeatToTime(line, beat, tempo) {
  const factor = numeric(line?.bpmfactor, 1) || 1;
  return tempo.seconds(beat, factor);
}

export function eventValueAtBeat(event, beat, tempo, factor = 1) {
  const start = beatValue(event.startTime);
  const end = beatValue(event.endTime);
  if (end <= start) return event.end;
  const progress = Math.max(0, Math.min(1, (beat - start) / (end - start)));
  return eventValueAt(event, progress);
}

export function evaluateTrackAtBeat(line, type, layerIndex, beat, tempo, fallback) {
  const events = getEventTrack(line, type, layerIndex);
  if (!events.length) return fallback;
  let current = events[0];
  for (const event of events) {
    if (beatValue(event.startTime) <= beat) current = event;
    else break;
  }
  return eventValueAtBeat(current, beat, tempo, line.bpmfactor ?? 1);
}

export function nearestEventForBeat(events, beat) {
  let current = events[0] ?? null;
  for (const event of events) {
    if (beatValue(event.startTime) <= beat) current = event;
    else break;
  }
  return current;
}

export function eventHash(line, layerIndex, type, event) {
  return `${line._id}:${layerIndex}:${type}:${event._id}`;
}

export function noteHash(line, note) {
  return `${line._id}:${note._id}`;
}

export function eventName(type) {
  return EVENT_LABELS[type] ?? type;
}

export function defaultEventValue(type) {
  return EVENT_DEFAULTS[type] ?? 0;
}

export function stripInternalFieldsForComparison(value) {
  return cleanForExport(value);
}

// A few convenience helpers used by the workspace.
export function findLineIndexById(chart, lineId) {
  return (chart.judgeLineList ?? []).findIndex(line => line._id === lineId);
}

export function findEventById(chart, eventId) {
  for (const [lineIndex, line] of (chart.judgeLineList ?? []).entries()) {
    for (const [layerIndex, layer] of (line.eventLayers ?? []).entries()) {
      for (const type of BASE_EVENT_TYPES) {
        const event = (layer?.[type] ?? []).find(item => item._id === eventId);
        if (event) return { lineIndex, line, layerIndex, type, event };
      }
    }
    for (const type of EXTENDED_EVENT_TYPES) {
      const event = (line.extended?.[type] ?? []).find(item => item._id === eventId);
      if (event) return { lineIndex, line, layerIndex: -1, type, event };
    }
  }
  return null;
}

export function findNoteById(chart, noteId) {
  for (const [lineIndex, line] of (chart.judgeLineList ?? []).entries()) {
    const noteIndex = (line.notes ?? []).findIndex(note => note._id === noteId);
    if (noteIndex >= 0) return { lineIndex, line, noteIndex, note: line.notes[noteIndex] };
  }
  return null;
}

export function deleteNoteById(chart, noteId) {
  const found = findNoteById(chart, noteId);
  if (!found) return false;
  found.line.notes.splice(found.noteIndex, 1);
  found.line.numOfNotes = found.line.notes.length;
  return true;
}

export function duplicateNote(note, offsetBeat = 0, overrides = {}) {
  const start = beatValue(note.startTime) + offsetBeat;
  const end = beatValue(note.endTime) + offsetBeat;
  return {
    ...clone(note),
    startTime: fromNumber(start),
    endTime: fromNumber(end),
    _id: uid('nt'),
    ...overrides,
  };
}

export function duplicateEvent(event, offsetBeat = 0) {
  const start = beatValue(event.startTime) + offsetBeat;
  const end = beatValue(event.endTime) + offsetBeat;
  return {
    ...clone(event),
    startTime: fromNumber(start),
    endTime: fromNumber(end),
    _id: uid('ev'),
  };
}

export function normalizeLayerInsertion(chart, line) {
  if (!Array.isArray(line.eventLayers) || line.eventLayers.length === 0) line.eventLayers = [createLayer()];
  for (const type of EXTENDED_EVENT_TYPES) {
    if (line.extended?.[type] && !Array.isArray(line.extended[type])) line.extended[type] = [];
  }
  return chart;
}

export function isBaseEventType(type) {
  return BASE_EVENT_TYPES.includes(type);
}

export function eventTrackPath(layerIndex, type) {
  return layerIndex < 0 ? `extended/${type}` : `eventLayers/${layerIndex}/${type}`;
}

export function ensureChartIDs(chart) {
  // Kept for callers that merge externally-created charts.
  if (!chart.META) chart.META = normalizeMETA({}, '未命名谱面');
  chart.judgeLineList ??= [];
  for (const line of chart.judgeLineList) {
    line._id ||= uid('ln');
    for (const note of line.notes ?? []) note._id ||= uid('nt');
    for (const layer of [...(line.eventLayers ?? []), line.extended ?? {}]) {
      for (const type of [...BASE_EVENT_TYPES, ...EXTENDED_EVENT_TYPES]) for (const event of layer?.[type] ?? []) event._id ||= uid('ev');
    }
  }
  return chart;
}

export function eventEasingMatches(event) {
  return eventEasing(event, 0.5);
}
