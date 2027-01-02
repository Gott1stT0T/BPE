import test from 'node:test';
import assert from 'node:assert/strict';
import { TimelineView } from '../src/app/timeline.js';
import { createEvent, createNote, TempoMap } from '../src/core/model.js';

function fixture() {
  const noop = () => {};
  const canvas = { style: {}, getBoundingClientRect: () => ({ width: 500, left: 0, top: 0 }) };
  const e = createEvent(0, 10, 0, 8);
  const app = {
    tempo: new TempoMap(), view: { timelineScroll: 0, timelinePxPerSecond: 50 },
    selection: { kind: 'events', eventIds: new Set([e._id]) },
    selectedEvents: () => [{ event: e, line: {} }],
    getTimelineRows: () => [{ kind: 'property', events: [{ event: e, startSeconds: 0, endSeconds: 4 }] }],
    snapTime: t => Math.round(t * 4) / 4, invalidateTimeline: noop, invalidateAll: noop,
  };
  return Object.assign(Object.create(TimelineView.prototype), {
    app, canvas, ruler: { ...canvas }, scrollbar: {}, rulerCtx: { setTransform: noop },
    ctx: { setTransform: noop, fillRect: noop, clearRect: noop },
    drawTrackBackground: noop, drawGrid: noop, drawRows: noop,
    drawWorkAreaInTracks: noop, drawPlayheadTracks: noop, drawRuler: noop, updateScrollbar: noop,
  });
}

test('one row computation per timeline draw', t => {
  globalThis.document = { documentElement: {} };
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.getComputedStyle;
  });
  const view = fixture();
  const rows = t.mock.method(view.app, 'getTimelineRows');
  view.draw();
  assert.equal(rows.mock.callCount(), 1);
  assert.equal(view.canvas.height, 28);
});

test('Alt-drag snaps the right edge and commits only on release', () => {
  const view = fixture();
  view.layout = () => { view.rows = view.app.getTimelineRows(); };
  const changes = [];
  view.app.changeEventTime = ratio => changes.push(ratio);
  const pointer = { button: 0, altKey: true, clientX: 200, clientY: 8 };
  for (const cancel of [true, false]) {
    view._pointerDown(pointer, 'tracks');
    view._pointerMove({ ...pointer, clientX: 103 });
    assert.equal(view.drag.scale, .5);
    assert.deepEqual(changes, []);
    view._pointerUp(pointer, cancel);
  }
  assert.deepEqual(changes, [.5]);
});

function marqueeFixture(rows) {
  const calls = { notes: [], events: [], clears: 0, focus: [] };
  const app = {
    tempo: new TempoMap(), view: { timelineScroll: 0, timelinePxPerSecond: 50 }, duration: 30,
    selection: { noteIds: new Set() },
    ensureInteractionReady() {},
    selectNotes(ids, options) { calls.notes.push({ ids: [...ids], ...options }); },
    selectTimelineEvents(ids, options) { calls.events.push({ ids: [...ids], ...options }); },
    clearSelection() { calls.clears += 1; },
    focusTrack(...args) { calls.focus.push(args); },
    invalidateTimeline() {}, invalidateAll() {},
  };
  const canvas = {
    style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: rows.length * 28 }),
    setPointerCapture() {}, focus() {},
  };
  const view = Object.assign(Object.create(TimelineView.prototype), {
    app, canvas, ruler: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    ctx: { setTransform() {}, fillRect() {}, clearRect() {} }, rows: [], marquee: null, drag: null,
    width: 500, layout() {},
  });
  view.rows = rows;
  return { view, calls };
}

const marqueePointer = (x, y, extra = {}) => ({
  button: 0, pointerId: 1, clientX: x, clientY: y,
  shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...extra,
});

test('timeline marquee selects notes and ignores rows below the starting type', () => {
  const first = createNote(1, 4, 0);
  const second = createNote(1, 8, 0);
  const event = createEvent(0, 10, 0, 8);
  const rows = [
    { kind: 'line' },
    { kind: 'notes', notes: [
      { raw: first, startSeconds: 1, endSeconds: 1 },
      { raw: second, startSeconds: 2, endSeconds: 2 },
    ] },
    { kind: 'property', events: [{ event, startSeconds: 0.5, endSeconds: 3 }] },
  ];
  const { view, calls } = marqueeFixture(rows);
  view._pointerDown(marqueePointer(20, 42), 'tracks');
  assert.equal(view.drag.type, 'marquee');
  view._pointerMove(marqueePointer(110, 100));
  assert.equal(view.drag.moved, true);
  assert.deepEqual(view.marquee, {
    x0: 20, y0: 42, x1: 110, y1: 100, kind: 'notes', additive: false, pointerId: 1,
  });
  view._pointerUp(marqueePointer(110, 100), false);
  assert.equal(view.marquee, null);
  assert.equal(view.drag, null);
  assert.equal(calls.notes.length, 1);
  assert.deepEqual(calls.notes[0], { ids: [first._id, second._id], additive: false });
  assert.equal(calls.events.length, 0);
  assert.equal(calls.clears, 0);
});

test('empty timeline clicks keep clear and focus-track behaviour on release', () => {
  const note = createNote(1, 4, 0);
  const event = createEvent(0, 10, 0, 8);
  const rows = [
    { kind: 'notes', notes: [{ raw: note, startSeconds: 1, endSeconds: 1 }] },
    { kind: 'property', lineId: 'line-1', type: 'moveXEvents', layerIndex: 0,
      events: [{ event, startSeconds: 1, endSeconds: 2 }] },
  ];
  const { view, calls } = marqueeFixture(rows);
  view._pointerDown(marqueePointer(20, 14), 'tracks');
  view._pointerUp(marqueePointer(20, 14), false);
  assert.equal(calls.clears, 1);
  assert.equal(calls.notes.length, 0);
  view._pointerDown(marqueePointer(20, 42), 'tracks');
  view._pointerUp(marqueePointer(20, 42), false);
  assert.deepEqual(calls.focus, [['line-1', 'moveXEvents', 0]]);
  // A cancelled press must not trigger either click action.
  view._pointerDown(marqueePointer(20, 14), 'tracks');
  view._pointerUp(marqueePointer(20, 14), true);
  assert.equal(calls.clears, 1);
});

test('Ctrl-drag marquee starts over events and filters by row overlap', () => {
  const first = createEvent(0, 10, 0, 8);
  const second = createEvent(4, 6, 8, 4);
  const rows = [
    { kind: 'property', lineId: 'line-1', type: 'moveXEvents', layerIndex: 0, events: [
      { event: first, startSeconds: 0, endSeconds: 2 },
      { event: second, startSeconds: 2, endSeconds: 4 },
    ] },
    { kind: 'notes', notes: [] },
  ];
  const { view, calls } = marqueeFixture(rows);
  view._pointerDown(marqueePointer(20, 14, { ctrlKey: true }), 'tracks');
  assert.equal(view.drag.type, 'marquee');
  assert.equal(view.drag.clickAction, 'none');
  view._pointerMove(marqueePointer(150, 16));
  view._pointerUp(marqueePointer(150, 16), false);
  assert.equal(calls.events.length, 1);
  assert.deepEqual(calls.events[0], { ids: [first._id, second._id], additive: false });
  assert.equal(calls.notes.length, 0);
  // Shift + Ctrl marks the event selection as additive.
  view._pointerDown(marqueePointer(103, 14, { ctrlKey: true, shiftKey: true }), 'tracks');
  view._pointerMove(marqueePointer(150, 16));
  view._pointerUp(marqueePointer(150, 16), false);
  assert.deepEqual(calls.events[1].ids, [second._id]);
  assert.equal(calls.events[1].additive, true);
});
