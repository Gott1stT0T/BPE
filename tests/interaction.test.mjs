import test from 'node:test';
import assert from 'node:assert/strict';
import { TimelineView } from '../src/app/timeline.js';
import { Viewer } from '../src/app/viewer.js';
import { createNote, TempoMap, beatValue } from '../src/core/model.js';

const noop = () => {};
function timeline() {
  return Object.assign(Object.create(TimelineView.prototype), {
    width: 500, scrollContainer: { scrollTop: 0, clientHeight: 300 },
    ruler: { getBoundingClientRect: () => ({ left: 300 }) },
    app: {
      view: { timelineScroll: 3, timelinePxPerSecond: 50 }, duration: 30,
      selection: { noteIds: new Set() }, invalidateTimeline: noop, saveViewSoon: noop,
    },
  });
}
const wheel = { preventDefault: noop, deltaX: 0, deltaY: 100, clientX: 500 };

test('wheel scrolls rows, Alt pans in seconds and Ctrl preserves pointer time', () => {
  const t = timeline();
  t._wheel(wheel);
  assert.equal(t.scrollContainer.scrollTop, 100);
  assert.equal(t.app.view.timelineScroll, 3);
  t._wheel({ ...wheel, altKey: true });
  assert.equal(t.app.view.timelineScroll, 5);
  t._wheel({ ...wheel, altKey: true, deltaY: -100 });
  assert.equal(t.app.view.timelineScroll, 3);
  const anchor = t.timeAtX(200);
  t._wheel({ ...wheel, ctrlKey: true, deltaY: -100 });
  assert.ok(t.app.view.timelinePxPerSecond > 50);
  assert.ok(Math.abs(t.timeAtX(200) - anchor) < 1e-9);
  t._wheel({ ...wheel, altKey: true, deltaY: -5000 });
  assert.equal(t.app.view.timelineScroll, 0);
});

test('continuous follow, manual override, loop and end clamp', () => {
  const t = timeline();
  for (const time of [8, 8.01, 8.02, 9]) {
    t.followPlayback(time);
    assert.equal(t.px(time), 200);
  }
  t._wheel({ ...wheel, altKey: true });
  t.followPlayback(12);
  assert.equal(t.app.view.timelineScroll, 7);
  t.manualScrollUntil = 0;
  t.followPlayback(29);
  t.clampScroll();
  assert.equal(t.app.view.timelineScroll, 20);
  t.followPlayback(0);
  assert.equal(t.app.view.timelineScroll, 0);
});

test('timeline distinguishes Hold body, tail and coincident tap', () => {
  const t = timeline();
  const hold = createNote(2, 8, 0, 10);
  const tap = createNote(1, 10, 0);
  const row = { notes: [
    { raw: hold, startSeconds: 4, endSeconds: 5 },
    { raw: tap, startSeconds: 5, endSeconds: 5 },
  ] };
  assert.equal(t.hitNote(row, 75).part, 'body');
  assert.equal(t.hitNote(row, 99).part, 'end');
  assert.equal(t.hitNote(row, 102).note, tap);
  t.app.selection.noteIds.add(hold._id);
  assert.equal(t.hitNote(row, 100).part, 'end');
});

function viewer(note, rotation = 0) {
  const line = { _id: 'line', notes: [note] };
  const v = Object.create(Viewer.prototype);
  const area = { centerX: 170, centerY: 140, localX: 200, localY: 100,
    width: 160, height: 13, scale: .5, angle: 0, rotation,
    isHold: note.type === 2, tail: 200, noteId: note._id, lineId: line._id, lineIndex: 0, note };
  return Object.assign(v, {
    hitAreas: [area], lineStates: [], pointer: {},
    canvas: { classList: { add: noop, remove: noop } },
    getLayout: () => ({ left: 0, top: 0, stageWidth: 500, stageHeight: 300, positionScale: { x: 1, y: 1 } }),
    screenToLogical: (x,y) => ({x,y}),
    app: {
      chart: { judgeLineList: [line] }, currentTime: 0, tempo: new TempoMap(),
      scene: { lines: [{ floor: seconds => seconds * 100 }] },
      tool: 'hold', selection: { noteIds: new Set() },
      selectNote(id) { this.selection.noteIds.add(id); },
      findNote: () => ({ line, note, lineIndex: 0 }),
      lineBeatAtTime: (_, seconds) => seconds * 2, findBeatForFloor: (_, floor) => floor / 50,
      snapLocalBeat: (_, beat) => beat, snapDivision: () => .25,
      beginChartDrag: noop, liveChartChange: noop, invalidateViewer: noop, commitChartDrag: noop,
    },
  });
}

test('off-center notes are picked at the rendered position without jumping to the pointer', () => {
  const note = createNote(1, 2, 200);
  const v = viewer(note);
  assert.equal(v.pickAt(170,140).note, note);
  assert.equal(v.pickAt(270,90), null);
  v._pointerDown({ button: 0, clientX: 180, clientY: 140 });
  v._pointerMove({ clientX: 190, clientY: 140 });
  assert.equal(note.positionX, 220);
  assert.equal(beatValue(note.startTime), 2);
});

test('rotated Hold tail moves independently from head and position', () => {
  const note = createNote(2, 2, 200, 4);
  const v = viewer(note, 90);
  assert.equal(v.pickAt(195,140).part, 'body');
  assert.equal(v.pickAt(220,140).part, 'tail');
  v._pointerDown({ button: 0, clientX: 220, clientY: 140 });
  v._pointerMove({ clientX: 245, clientY: 140 });
  assert.equal(beatValue(note.endTime), 5);
  assert.equal(beatValue(note.startTime), 2);
  assert.equal(note.positionX, 200);
});

test('middle-button dragging pans the viewer only in Select mode', () => {
  const note = createNote(1, 2, 200);
  const v = viewer(note);
  v.app.tool = 'select';
  v.app.view = { viewerPanX: 10, viewerPanY: 20 };
  v.app.saveViewSoon = noop;
  let prevented = false;
  const middle = {
    button: 1, pointerId: 7, clientX: 100, clientY: 120,
    preventDefault() { prevented = true; },
  };
  v._pointerDown(middle);
  assert.equal(prevented, true);
  assert.equal(v.drag.type, 'pan');
  assert.equal(v.drag.panX, 10);
  v._pointerMove({ clientX: 140, clientY: 150 });
  assert.equal(v.app.view.viewerPanX, 50);
  assert.equal(v.app.view.viewerPanY, 50);
  assert.equal(v.drag.moved, true);
  v._pointerUp({});
  assert.equal(v.drag, null);
  assert.equal(v.app.tool, 'select');

  const placing = viewer(createNote(1, 2, 200));
  placing.app.tool = 'hold';
  placing.app.view = { viewerPanX: 0, viewerPanY: 0 };
  placing._pointerDown({ ...middle, pointerId: 8 });
  assert.equal(placing.drag ?? null, null);
  assert.equal(placing.app.view.viewerPanX, 0);
});
