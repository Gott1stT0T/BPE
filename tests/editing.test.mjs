import test from 'node:test';
import assert from 'node:assert/strict';
import { createEvent, TempoMap, beatValue } from '../src/core/model.js';
import { eventValueAt } from '../src/core/easing.js';
import { calculate } from '../src/core/expressions.js';
import { transformTime } from '../src/core/keyframe-time.js';

test('arithmetic, precedence and relative edits', () => {
  assert.equal(calculate('1350/4'), 337.5);
  assert.equal(calculate('+= 3 * (2 + 4)', 5), 23);
  assert.equal(calculate('-= -2.5', 7), 9.5);
  assert.equal(calculate('*= .5 + 1', 4), 6);
  assert.equal(calculate('/=2', 6), 3);
  assert.equal(calculate('1e-3 + 1'), 1.001);
});

test('reject malformed, unbounded and executable inputs', () => {
  for (const s of ['', '1/0', '1e999', '4 +', 'alert(1)', '(1+2', '2 3', '1'.repeat(129)]) {
    assert.throws(() => calculate(s));
  }
});

const line = (events, bpmfactor = 1) => ({ bpmfactor, eventLayers: [{ moveXEvents: events }] });
const ids = (...events) => new Set(events.map(e => e._id));
const tempo = new TempoMap();
test('mirror all easing types, cropped windows and custom Bézier', () => {
  for (let type = 1; type <= 30; type++) {
    const e = createEvent(5, 21, 1, 3, type);
    e.easingLeft = 0.12;
    e.easingRight = 0.83;
    if (type === 30) Object.assign(e, { bezier: 1, bezierPoints: [0.2,-0.2,0.6,1.3] });
    const track = [e];
    transformTime({ judgeLineList: [line(track)] }, ids(e), tempo, 1, true);
    for (let j = 0; j <= 40; j++) {
      const err = Math.abs(eventValueAt(track[0], j/40) - eventValueAt(e, 1-j/40));
      assert.ok(err < 0.0001, 'curve ' + type + ' error ' + err);
    }
  }
});

test('scale across tempo changes and line factors around one common start', () => {
  const map = new TempoMap([{ bpm: 120, startTime: [0,0,1] }, { bpm: 60, startTime: [4,0,1] }]);
  const a = createEvent(0,1,2,6), b = createEvent(0,1,2,4);
  const x = [a], y = [b];
  transformTime({ judgeLineList: [line(x),line(y,2)] }, ids(a,b), map, .5);
  assert.equal(map.seconds(x[0].startTime), 1);
  assert.equal(map.seconds(x[0].endTime), 2.5);
  assert.equal(map.seconds(y[0].startTime,2), 1.5);
  assert.equal(map.seconds(y[0].endTime,2), 2.5);
});

test('reverse extended tracks twice, keeping gaps, ids and cuts', () => {
  const a = createEvent(1,2,0,1), b = createEvent(2,3,1,3), c = createEvent(3,4,4,6);
  b._blockStart = true;
  const track = [a,b,c];
  const chart = { judgeLineList: [{ extended: { scaleXEvents: track } }] };
  const before = structuredClone(chart);
  transformTime(chart, ids(a,b,c), tempo, 1, true);
  assert.deepEqual(track.map(e=>beatValue(e.startTime)), [0,3,5]);
  assert.equal(track[2]._blockStart, true);
  transformTime(chart, ids(a,b,c), tempo, 1, true);
  assert.deepEqual(chart,before);
});

test('reject collisions, locks and collapsed events without partial changes', () => {
  const a = createEvent(1,2,0,2), b = createEvent(1,2,0,2), other = createEvent(2,3,3,6);
  const chart = { judgeLineList: [line([a]),line([b,other])] };
  const before = structuredClone(chart);
  for (const scale of [0,-1,Infinity,1e-10,2]) {
    assert.throws(()=>transformTime(chart,ids(a,b),tempo,scale));
    assert.deepEqual(chart,before);
  }
  chart.judgeLineList[1]._locked = true;
  assert.throws(()=>transformTime(chart,ids(a,b),tempo,.5), /锁定/);
});
