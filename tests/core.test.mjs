import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createChart, createLine, createNote, createEvent, normalizeChart, serializeChart,
  cleanForExport, overwriteEventRange, getEventTrack, beatValue, fromNumber, chartEndSeconds, chartStats,
  TempoMap,
} from '../src/core/model.js';
import {
  easing, bezier, eventEasing, eventValueAt, bezierFromStandard, EASING_NAMES, EASING_MAX,
} from '../src/core/easing.js';
import { EventTrack, SpeedIntegral, LineRuntime, SceneRuntime } from '../src/core/runtime.js';
import { diagnoseChart, diagnosticSummary } from '../src/core/diagnostics.js';
import { writeZip, readZip, inspectZip, crc32 } from '../src/core/zip.js';
import { deflateRawSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { createDemoChart } from '../src/demo/demo-chart.js';
import { parseNoteSkinArchive, parseNoteSkinInfo } from '../src/core/note-skin.js';
import { detectBpmFromSamples } from '../src/core/bpm-detect.js';
import { fft } from '../src/core/fft.js';
import { computeSpectrogram } from '../src/core/spectrum.js';

const close = (actual, expected, epsilon = 1e-6) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} !≈ ${expected}`);

test('tempo map handles BPM changes and line factors', () => {
  const tempo = new TempoMap([
    { bpm: 120, startTime: [0, 0, 1] },
    { bpm: 240, startTime: [4, 0, 1] },
  ]);
  close(tempo.seconds(4), 2);
  close(tempo.seconds(8), 3);
  close(tempo.seconds(8, 2), 6);
  close(tempo.beat(3), 8);
  close(tempo.beat(6, 2), 8);
  assert.equal(tempo.bpmAtBeat(5), 240);
});

test('easing type order matches RPE and endpoints are stable', () => {
  assert.equal(EASING_NAMES.length, 29);
  assert.equal(EASING_MAX, 29);
  for (let type = 1; type <= 29; type++) {
    close(easing(0, type), 0, 1e-5);
    close(easing(1, type), 1, 1e-5);
    assert.ok(Number.isFinite(easing(0.5, type)));
  }
  close(easing(0.5, 4), 0.75); // Quad Out
  close(easing(0.25, 4), 1 - 0.75 ** 2);
  close(bezier(0.5, [0.42, 0, 0.58, 1]), 0.5, 1e-3);
  const points = bezierFromStandard(4);
  assert.equal(points.length, 4);
  close(eventEasing({ easingType: 4 }, 0.5), 0.75);
});

test('event values interpolate numbers and arrays', () => {
  const event = createEvent(100, 200, 0, 4, 1);
  close(eventValueAt(event, 0.25), 125);
  close(eventValueAt({ ...event, bezier: 1, bezierPoints: [0.42, 0, 0.58, 1] }, 0.5), 150, 0.2);
  const colorEvent = { ...event, start: [0, 0, 0], end: [255, 100, 50] };
  assert.deepEqual(eventValueAt(colorEvent, 0.5), [127.5, 50, 25]);
});

test('event tracks hold the last event through gaps and clamp outside', () => {
  const tempo = new TempoMap([{ bpm: 120, startTime: [0, 0, 1] }]);
  const track = new EventTrack([
    createEvent(0, 100, 0, 2),
    createEvent(100, 200, 4, 6),
  ], tempo);
  close(track.value(0), 0);
  close(track.value(1), 100);
  close(track.value(1.5), 100);
  close(track.value(2), 100);
  close(track.value(2.5), 150);
  close(track.value(3.5), 200);
  close(track.value(Infinity), 200);
});

test('a constant speed baseline produces RPE floor distance', () => {
  const speed = new SpeedIntegral([createEvent(10, 10, 0, 64)], new TempoMap([{ bpm: 120, startTime: [0, 0, 1] }]));
  close(speed.distance(0), 0);
  close(speed.distance(1), 1200, 1e-4);
  close(speed.distance(2), 2400, 1e-4);
  close(speed.distance(-1), -1200, 1e-4);
});

test('line runtime samples transforms, alpha and note positions', () => {
  const tempo = new TempoMap([{ bpm: 120, startTime: [0, 0, 1] }]);
  const line = createLine();
  line.eventLayers[0].moveXEvents = [createEvent(0, 100, 0, 4)];
  line.eventLayers[0].moveYEvents = [createEvent(0, 50, 0, 4)];
  line.eventLayers[0].rotateEvents = [createEvent(0, 90, 0, 4)];
  line.eventLayers[0].speedEvents = [createEvent(10, 10, 0, 64)];
  line.notes = [createNote(1, 2, 0), createNote(1, 2, 200), createNote(1, 2, 0, 2, { above: 2 })];
  const runtime = new LineRuntime(line, tempo);
  const atOne = runtime.state(1);
  close(atOne.x, 50);
  close(atOne.y, 25);
  close(atOne.rotation, 45);
  close(atOne.floor, 1200);

  const state = runtime.state(0.5);
  const entry = runtime.notes[0];
  const note = runtime.noteState(entry, state, 0.5);
  close(note.y, 600);
  close(note.x, 0);
  const below = runtime.noteState(runtime.notes[2], state, 0.5);
  close(below.y, -600);
});

test('scene runtime applies parent rotations and leaves cycles visible', () => {
  const tempo = new TempoMap([{ bpm: 120, startTime: [0, 0, 1] }]);
  const chart = createChart();
  chart.judgeLineList[0].eventLayers[0].rotateEvents = [createEvent(90, 90, 0, 1)];
  const child = createLine('child');
  child.father = 0;
  child.rotateWithFather = true;
  child.eventLayers[0].moveXEvents = [createEvent(100, 100, 0, 1)];
  chart.judgeLineList.push(child);
  const scene = new SceneRuntime();
  scene.compile(chart, tempo);
  const states = scene.sample(0.25);
  close(states[0].rotation, 90);
  close(states[1].rotation, 90);
  close(states[1].x, Math.cos(-Math.PI / 2) * 100, 1e-6);
  close(states[1].y, Math.sin(-Math.PI / 2) * 100, 1e-6);

  const cyclic = structuredClone(chart);
  cyclic.judgeLineList[0].father = 1;
  const cyclicScene = new SceneRuntime();
  cyclicScene.compile(cyclic, tempo);
  assert.equal(cyclicScene.sample(0.25).length, 2);
});

test('overwriteEventRange splits, replaces and keeps the chain continuous', () => {
  const line = createLine();
  line.eventLayers[0].moveXEvents = [createEvent(0, 40, 0, 4, 1)];
  const created = overwriteEventRange(line, 0, 'moveXEvents', 1, 2, 10, 20, { easingType: 4 });
  assert.equal(created.start, 10);
  const events = getEventTrack(line, 'moveXEvents');
  assert.equal(events.length, 3);
  assert.deepEqual(events.map(event => [beatValue(event.startTime), beatValue(event.endTime), event.start, event.end]), [
    [0, 1, 0, 10],
    [1, 2, 10, 20],
    [2, 4, 20, 40],
  ]);
  assert.equal(events[1], created);
  assert.equal(new Set(events.map(event => event._id)).size, 3);
});

test('normalizeChart preserves unknown fields, assigns ids and export strips them', () => {
  const raw = {
    META: { RPEVersion: 170, name: 'Round trip', custom: 'kept' },
    BPMList: [{ bpm: 150, startTime: [0, 0, 1] }],
    judgeLineGroup: ['Default'],
    judgeLineList: [{
      Name: 'Line', Texture: 'custom.png', notes: [{ type: 1, startTime: [1, 1, 2], endTime: [1, 1, 2], positionX: 12, above: 2 }],
      eventLayers: [{ moveXEvents: [{ startTime: [0, 0, 1], endTime: [1, 0, 1], start: 0, end: 10 }] }],
      extended: { customExtended: true },
      customLineField: 42,
    }],
    customChartField: { a: 1 },
  };
  const chart = normalizeChart(raw);
  assert.equal(chart.judgeLineList[0].customLineField, 42);
  assert.equal(chart.customChartField.a, 1);
  assert.ok(chart.judgeLineList[0]._id);
  assert.ok(chart.judgeLineList[0].notes[0]._id);
  assert.equal(chart.judgeLineList[0].notes[0].above, 2);
  const text = serializeChart(chart);
  const exported = JSON.parse(text);
  assert.equal(exported.judgeLineList[0]._id, undefined);
  assert.equal(exported.judgeLineList[0].customLineField, 42);
  assert.equal(exported.META.custom, 'kept');
  assert.equal(exported.judgeLineList[0].numOfNotes, 1);
  assert.equal(chart.judgeLineList[0]._id.startsWith('ln_'), true);
});

test('official v3 charts convert to an editable RPE chart', () => {
  const official = {
    formatVersion: 3,
    offset: 0.25,
    judgeLineList: [{
      bpm: 120,
      speedEvents: [{ startTime: 0, endTime: 32, start: 1, end: 1 }],
      judgeLineDisappearEvents: [{ startTime: 0, endTime: 32, start: 1, end: 1 }],
      judgeLineMoveEvents: [{ startTime: 0, endTime: 32, start: 0.5, end: 0.5, start2: 0.5, end2: 0.5 }],
      judgeLineRotateEvents: [{ startTime: 0, endTime: 32, start: 0, end: 0 }],
      notesAbove: [{ type: 1, time: 32, positionX: 0, speed: 1 }],
      notesBelow: [{ type: 3, time: 32, holdTime: 64, positionX: 2, speed: 1 }],
    }],
  };
  const chart = normalizeChart(official);
  assert.equal(chart.META.offset, 250);
  assert.equal(chart.judgeLineList[0].notes.length, 2);
  assert.equal(chart.judgeLineList[0].notes[0].positionX, 0);
  assert.equal(chart.judgeLineList[0].notes[1].above, 2);
  assert.equal(chart.judgeLineList[0].notes[1].type, 2);
  assert.equal(beatValue(chart.judgeLineList[0].notes[1].endTime), 3);
});

test('diagnostics find missing baselines and hold overlaps', () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers[0].alphaEvents = [];
  chart.judgeLineList[0].notes = [createNote(2, 4, 0, 6), createNote(2, 5, 0, 9)];
  const issues = diagnoseChart(chart);
  const codes = new Set(issues.map(issue => issue.code));
  assert.ok(codes.has('missingBaseline'));
  assert.ok(codes.has('holdOverlap'));
  const summary = diagnosticSummary(issues);
  assert.ok(summary.total >= 2);
});

test('zip round trips files and validates paths', async () => {
  const files = new Map([
    ['chart.json', new TextEncoder().encode('{"hello":"world"}')],
    ['assets/cover.txt', new Uint8Array([1, 2, 3, 4])],
  ]);
  const blob = writeZip(files);
  const buffer = await blob.arrayBuffer();
  const inspected = inspectZip(buffer);
  assert.equal(inspected.count, 2);
  const read = await readZip(buffer);
  assert.equal(new TextDecoder().decode(read.get('chart.json')), '{"hello":"world"}');
  assert.deepEqual([...read.get('assets/cover.txt')], [1, 2, 3, 4]);
  assert.throws(() => writeZip(new Map([['../evil', new Uint8Array([1])]])), /不安全/);
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

function deflatedZip(name, text) {
  const nameBytes = Buffer.from(name, 'utf8');
  const content = Buffer.from(text, 'utf8');
  const compressed = deflateRawSync(content);
  const checksum = crc32(content);
  const local = Buffer.alloc(30 + nameBytes.length + compressed.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x800, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  nameBytes.copy(local, 30);
  compressed.copy(local, 30 + nameBytes.length);
  const central = Buffer.alloc(46 + nameBytes.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x800, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(content.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE(0, 42);
  nameBytes.copy(central, 46);
  const trailer = Buffer.alloc(22);
  trailer.writeUInt32LE(0x06054b50, 0);
  trailer.writeUInt16LE(1, 8);
  trailer.writeUInt16LE(1, 10);
  trailer.writeUInt32LE(central.length, 12);
  trailer.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, central, trailer]);
}

test('deflated zip entries are decoded and verified', async () => {
  const buffer = deflatedZip('nested/chart.json', '{"hello":"compressed"}');
  const entries = await readZip(buffer);
  assert.equal(new TextDecoder().decode(entries.get('nested/chart.json')), '{"hello":"compressed"}');
});

test('the demo chart is valid and has a clean diagnostic report', () => {
  const chart = normalizeChart(createDemoChart());
  const stats = chartStats(chart);
  assert.ok(stats.lines >= 3);
  assert.ok(stats.notes >= 200);
  assert.ok(stats.holds > 10);
  assert.equal(diagnoseChart(chart).length, 0);
});

test('note rotation defaults and survives normalization and export', () => {
  const note = createNote(1, 2, 20);
  assert.equal(note.rotation, 0);
  note.rotation = 27.5;
  const chart = createChart('Rotation');
  const line = createLine('L');
  line.notes.push(note);
  chart.judgeLineList.push(line);
  const normalized = normalizeChart(chart);
  assert.equal(normalized.judgeLineList[1].notes[0].rotation, 27.5);
  const exported = cleanForExport(normalized);
  assert.equal(exported.judgeLineList[1].notes[0].rotation, 27.5);
});

test('private timeline flags never leak into exported charts', () => {
  const chart = createChart('Flags');
  const line = createLine('L');
  line._pinned = true;
  const event = createEvent(1, 2, 0, 4);
  event._blockStart = true;
  line.eventLayers[0].moveXEvents.push(event);
  chart.judgeLineList.push(line);
  const exported = cleanForExport(normalizeChart(chart));
  assert.equal(exported.judgeLineList[1]._pinned, undefined);
  assert.equal(exported.judgeLineList[1].eventLayers[0].moveXEvents[0]._blockStart, undefined);
});

test('Phira note pack metadata and required images are parsed', () => {
  const meta = parseNoteSkinInfo('name: "Demo Pack"\nauthor: BPE\nholdAtlas: [48, 32]\nhitFx: [5, 6]\nhideParticles: true\n');
  assert.equal(meta.name, 'Demo Pack');
  assert.equal(meta.author, 'BPE');
  assert.deepEqual(meta.holdAtlas, [48, 32]);
  assert.deepEqual(meta.hitFx, [5, 6]);
  assert.equal(meta.hideParticles, true);
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const files = new Map([
    ['click.png', bytes], ['drag.png', bytes], ['flick.png', bytes], ['hold.png', bytes],
    ['info.yml', new TextEncoder().encode('name: Map Pack\nholdAtlas: [80, 80]\n')],
  ]);
  const parsed = parseNoteSkinArchive(files, 'map-pack.zip');
  assert.equal(parsed.meta.name, 'Map Pack');
  assert.deepEqual(parsed.meta.holdAtlas, [80, 80]);
  assert.deepEqual(parsed.images.clickMh, parsed.images.click);
  assert.ok(parsed.images.hold.bytes.length > 0);
  assert.throws(() => parseNoteSkinArchive(new Map([['click.png', bytes]]), 'bad.zip'), /缺少必要图片/);
});

test('the bundled sample note pack imports through the real ZIP reader', async () => {
  const buffer = readFileSync('assets/note-packs/bpe-neon-sample.zip');
  const files = await readZip(buffer);
  const parsed = parseNoteSkinArchive(files, 'bpe-neon-sample.zip');
  assert.equal(parsed.meta.name, 'BPE Neon Sample');
  assert.deepEqual(parsed.meta.holdAtlas, [80, 80]);
  assert.deepEqual(parsed.meta.hitFx, [4, 4]);
  assert.ok(parsed.images.click && parsed.images.clickMh && parsed.images.hitFx);
});

test('BPM detection finds synthetic click tracks', () => {
  const sampleRate = 44100;
  const seconds = 10;
  const samples = new Float32Array(sampleRate * seconds);
  for (let time = 0; time < seconds; time += 0.5) {
    const start = Math.floor(time * sampleRate);
    const length = Math.floor(sampleRate * 0.045);
    for (let index = 0; index < length && start + index < samples.length; index += 1) {
      const x = index / sampleRate;
      samples[start + index] += Math.sin(2 * Math.PI * (110 + 180 * Math.exp(-x * 40)) * x) * Math.exp(-x * 85) * 0.9;
      samples[start + index] += Math.sin(index * 0.73) * Math.exp(-x * 250) * 0.2;
    }
  }
  const result = detectBpmFromSamples(samples, sampleRate);
  assert.ok(Math.abs(result.bpm - 120) <= 0.5, `detected ${result.bpm}`);
  assert.ok(result.confidence > 0.5);
});

test('chart end uses the slowest line factor', () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 8, 0)];
  const tempo = new TempoMap(chart.BPMList);
  close(chartEndSeconds(chart, tempo), 4);
  chart.judgeLineList[0].bpmfactor = 2;
  close(chartEndSeconds(chart, tempo), 8);
});

test('serializing a chart twice does not accumulate private fields', () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 1, 0)];
  const first = serializeChart(chart);
  const second = serializeChart(normalizeChart(JSON.parse(first)));
  assert.equal(second, first);
  assert.equal(cleanForExport(chart).judgeLineList[0].notes[0]._id, undefined);
});

test('shared FFT resolves a known frequency bin', () => {
  const size = 64;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const bin = 7;
  for (let index = 0; index < size; index += 1) re[index] = Math.cos(2 * Math.PI * bin * index / size);
  fft(re, im);
  let peak = 0;
  for (let index = 1; index < size / 2; index += 1) {
    if (Math.hypot(re[index], im[index]) > Math.hypot(re[peak], im[peak])) peak = index;
  }
  assert.equal(peak, bin);
  close(Math.hypot(re[peak], im[peak]) / size, 0.5, 1e-9);
});

test('spectrogram maps a pure tone to the expected logarithmic band', () => {
  const sampleRate = 16000;
  const samples = new Float32Array(sampleRate);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = Math.sin(2 * Math.PI * 1000 * index / sampleRate);
  }
  const buffer = {
    sampleRate, length: samples.length, numberOfChannels: 1,
    getChannelData: () => samples,
  };
  const spectrum = computeSpectrogram(buffer, { columns: 64, bands: 32, fftSize: 1024 });
  assert.equal(spectrum.columns, 64);
  assert.equal(spectrum.bands, 32);
  assert.equal(spectrum.data.length, 64 * 32);
  assert.equal(spectrum.minHz, 30);
  assert.equal(spectrum.maxHz, 8000);
  const averages = [];
  for (let band = 0; band < spectrum.bands; band += 1) {
    let sum = 0;
    for (let column = 0; column < spectrum.columns; column += 1) {
      sum += spectrum.data[column * spectrum.bands + band];
    }
    averages.push(sum / spectrum.columns);
  }
  const peak = averages.indexOf(Math.max(...averages));
  assert.ok(peak >= 19 && peak <= 20, `tone peaked at band ${peak}`);
  assert.ok(spectrum.bandEdges[peak] <= 1000 && spectrum.bandEdges[peak + 1] >= 1000);
  assert.ok(averages[peak] > 200);
  assert.ok(averages[0] < 80);
});

test('spectrogram keeps silence at zero intensity', () => {
  const buffer = {
    sampleRate: 8000, length: 8000, numberOfChannels: 1,
    getChannelData: () => new Float32Array(8000),
  };
  const spectrum = computeSpectrogram(buffer, { columns: 64, bands: 16, fftSize: 512 });
  assert.equal(spectrum.data.length, 64 * 16);
  assert.ok(spectrum.data.every(value => value === 0));
});
