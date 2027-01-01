import test from 'node:test';
import assert from 'node:assert/strict';
import { TimelineView } from '../src/app/timeline.js';
import { createEvent, TempoMap } from '../src/core/model.js';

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
    drawTrackBackground: noop, drawGrid: noop, drawWaveform: noop, drawRows: noop,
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
