// Original demo chart used on first launch. It is deliberately designed to
// exercise all five base event tracks, three judge lines, parent transforms,
// holds, drags, flicks and Tap placement.

import { createChart, createEvent, createNote } from '../core/model.js';

export const DEMO_TITLE = 'Starlight Circuit';
export const DEMO_AUDIO_FILE = 'starlight-circuit.wav';
export const DEMO_COVER_FILE = 'cover.svg';
export const DEMO_DURATION = 32;
export const DEMO_INITIAL_TIME = 4;

/** Build a continuous chain of events from [beat, value, easing?] points. */
export function makeChain(points, defaultEasing = 6) {
  const events = [];
  for (let index = 0; index < points.length - 1; index++) {
    const [startBeat, startValue, easing] = points[index];
    const [endBeat, endValue] = points[index + 1];
    events.push(createEvent(startValue, endValue, startBeat, endBeat, easing ?? defaultEasing));
  }
  return events;
}

function addTap(line, beat, x, options = {}) {
  line.notes.push(createNote(1, beat, x, beat, options));
}
function addDrag(line, beat, x, options = {}) {
  line.notes.push(createNote(4, beat, x, beat, options));
}
function addFlick(line, beat, x, options = {}) {
  line.notes.push(createNote(3, beat, x, beat, options));
}
function addHold(line, beat, x, endBeat, options = {}) {
  line.notes.push(createNote(2, beat, x, endBeat, options));
}

export function createDemoChart() {
  const chart = createChart(DEMO_TITLE);
  chart.META.composer = 'BPE Synth';
  chart.META.charter = 'BPE Demo';
  chart.META.illustration = DEMO_COVER_FILE;
  chart.META.level = 'IN Lv.13';
  chart.META.song = DEMO_AUDIO_FILE;
  chart.META.background = DEMO_COVER_FILE;
  chart.META.offset = 0;
  chart.judgeLineGroup = ['Main', 'Aria', 'Bass'];

  const main = chart.judgeLineList[0];
  main.Name = '星轨 · Main';
  main.Group = 0;
  main.zOrder = 2;
  main._label = 'red';
  main.bpmfactor = 1;
  main.eventLayers[0].moveXEvents = makeChain([
    [0, 0], [8, 0, 6], [16, -140, 6], [24, 130, 6], [32, 0, 6],
    [40, 150, 6], [48, -150, 6], [56, 80, 6], [64, 0, 3],
  ]);
  main.eventLayers[0].moveYEvents = makeChain([
    [0, 0], [8, 0, 6], [16, 70, 6], [24, -40, 6], [32, 50, 6],
    [40, 0, 6], [48, 80, 6], [56, 0, 6], [64, 0, 3],
  ]);
  main.eventLayers[0].rotateEvents = makeChain([
    [0, -5], [8, 5, 6], [16, -4, 6], [24, 5, 6], [32, -3, 6],
    [40, 4, 6], [48, -4, 6], [56, 3, 6], [64, 0, 3],
  ]);
  main.eventLayers[0].alphaEvents = makeChain([
    [0, 255], [10, 255, 6], [16, 195, 6], [20, 255, 6],
    [30, 255, 6], [36, 210, 6], [40, 255, 6], [54, 255, 6], [60, 220, 6], [64, 255, 3],
  ]);
  main.eventLayers[0].speedEvents = makeChain([
    [0, 6], [16, 6, 6], [24, 7.2, 6], [32, 6, 6],
    [40, 6, 6], [48, 6.6, 6], [56, 6, 6], [64, 6, 3],
  ]);

  // Intro + first verse.
  addTap(main, 4, -280);
  addTap(main, 4.5, -80);
  addTap(main, 5, 140);
  addTap(main, 5.5, 320);
  addDrag(main, 6, -200);
  addTap(main, 6.5, 0);
  addFlick(main, 7, 200);
  addTap(main, 7.5, 350);

  addTap(main, 8, -400);
  addDrag(main, 8.5, -200);
  addTap(main, 9, 0);
  addDrag(main, 9.5, 200);
  addTap(main, 10, 400);
  addFlick(main, 10.5, 200);
  addTap(main, 11, -100);
  addTap(main, 11.5, -300);
  addDrag(main, 11.75, 0);

  addHold(main, 12, -250, 14);
  addTap(main, 12.5, 150);
  addTap(main, 13, -50);
  addTap(main, 13.5, 250);
  addFlick(main, 14, 350);
  addDrag(main, 14.5, -150);
  addFlick(main, 15, 100);
  addTap(main, 15.5, -350);

  addTap(main, 16, -400);
  addTap(main, 16.25, -200);
  addTap(main, 16.5, 0);
  addTap(main, 16.75, 200);
  addTap(main, 17, 400);
  addHold(main, 17.5, -150, 19.5);
  addTap(main, 18, 100);
  addTap(main, 18.5, 300);
  addFlick(main, 19, -300);
  addTap(main, 19.5, 0);

  addDrag(main, 20, -350);
  addDrag(main, 20.5, 0);
  addDrag(main, 21, 350);
  addTap(main, 21.5, -200);
  addTap(main, 22, 200);
  addFlick(main, 22.5, -400);
  addFlick(main, 22.75, 400);
  addHold(main, 23, 0, 25);

  addTap(main, 24, -300);
  addTap(main, 24.5, -100);
  addTap(main, 25, 100);
  addTap(main, 25.5, 300);
  addTap(main, 26, -350);
  addFlick(main, 26.5, 0);
  addTap(main, 27, 350);
  addDrag(main, 27.5, -150);

  addHold(main, 28, -220, 30);
  addTap(main, 28.5, 180);
  addTap(main, 29, 380);
  addFlick(main, 29.5, -380);
  addTap(main, 30, 0);
  addTap(main, 30.5, 250);
  addDrag(main, 31, -200);
  addTap(main, 31.5, 100);

  // Dense middle section.
  for (let index = 0; index < 8; index++) {
    const x = [-400, -200, 0, 200, 400, 200, 0, -200][index];
    addTap(main, 32 + index * 0.25, x);
  }
  addHold(main, 34, 300, 36);
  addTap(main, 34.5, -300);
  addTap(main, 35, 0);
  addTap(main, 35.5, 300);
  addFlick(main, 35.75, -100);

  addHold(main, 36, -250, 38);
  addTap(main, 36.5, 400);
  addTap(main, 37, 0);
  addFlick(main, 37.5, -350);
  addDrag(main, 38, -150);
  addDrag(main, 38.5, 150);
  addTap(main, 39, 350);
  addTap(main, 39.5, -400);

  addTap(main, 40, -300);
  addFlick(main, 40.5, 300);
  addHold(main, 41, 0, 43);
  addTap(main, 41.5, -400);
  addTap(main, 42, 400);
  addTap(main, 42.5, -200);
  addTap(main, 43, 200);
  addFlick(main, 43.5, 400);

  addDrag(main, 44, -400);
  addDrag(main, 44.25, -200);
  addDrag(main, 44.5, 0);
  addDrag(main, 44.75, 200);
  addDrag(main, 45, 400);
  addTap(main, 45.5, -250);
  addTap(main, 46, 250);
  addFlick(main, 46.5, 0);
  addTap(main, 47, -350);
  addTap(main, 47.5, 350);

  for (let index = 0; index < 8; index++) {
    addTap(main, 48 + index * 0.25, index % 2 ? 350 : -350);
  }
  addHold(main, 50, -150, 52);
  addTap(main, 50.5, 200);
  addTap(main, 51, -50);
  addFlick(main, 51.5, 350);

  addHold(main, 52, 250, 54);
  addDrag(main, 52.5, -250);
  addTap(main, 53, 0);
  addTap(main, 53.5, -400);
  addFlick(main, 54, 400);
  addTap(main, 54.5, -150);
  addTap(main, 55, 150);
  addDrag(main, 55.5, 400);

  addHold(main, 56, 0, 59);
  addTap(main, 56.5, -350);
  addTap(main, 57, 350);
  addTap(main, 57.5, -250);
  addTap(main, 58, 250);
  addFlick(main, 59.5, -200);
  addTap(main, 60, -250);
  addTap(main, 60.5, 250);
  addTap(main, 61, 0);
  addFlick(main, 61.5, 300);
  addTap(main, 62, -300);
  addTap(main, 62.5, 300);
  addTap(main, 63, 0);

  // Upper accent line.
  const aria = createChart().judgeLineList[0];
  aria.Name = '高音 · Aria';
  aria.Group = 1;
  aria.zOrder = 1;
  aria._label = 'cyan';
  aria.father = -1;
  aria.eventLayers[0].moveXEvents = makeChain([
    [0, 70], [8, 70, 6], [16, -80, 6], [24, 60, 6], [32, 0, 6],
    [40, -70, 6], [48, 70, 6], [56, 0, 6], [64, 0, 3],
  ]);
  aria.eventLayers[0].moveYEvents = makeChain([
    [0, 250], [8, 250, 6], [16, 300, 6], [24, 250, 6], [32, 320, 6],
    [40, 250, 6], [48, 310, 6], [56, 250, 6], [64, 250, 3],
  ]);
  aria.eventLayers[0].rotateEvents = makeChain([
    [0, -8], [8, 8, 6], [16, -5, 6], [24, 7, 6], [32, -6, 6],
    [40, 6, 6], [48, -6, 6], [56, 5, 6], [64, 0, 3],
  ]);
  aria.eventLayers[0].alphaEvents = makeChain([
    [0, 150], [8, 190, 6], [16, 220, 6], [28, 160, 6], [36, 220, 6], [48, 180, 6], [60, 210, 6], [64, 150, 3],
  ]);
  aria.eventLayers[0].speedEvents = [createEvent(6, 6, 0, 64)];

  addTap(aria, 8, 200);
  addTap(aria, 9, -100);
  addHold(aria, 10, 260, 12);
  addTap(aria, 11, -260);
  addFlick(aria, 13, 0);
  addTap(aria, 14, 220);
  addTap(aria, 15, -220);

  addHold(aria, 16, 0, 18);
  addTap(aria, 16.5, 280);
  addTap(aria, 17.5, -280);
  addFlick(aria, 19, -250);
  addDrag(aria, 20, 250);
  addTap(aria, 21, 160);
  addTap(aria, 22, -160);
  addTap(aria, 23, 0);

  addHold(aria, 24, 200, 26);
  addTap(aria, 24.75, -250);
  addFlick(aria, 26.5, -150);
  addTap(aria, 27, 150);
  addDrag(aria, 27.5, 280);
  addTap(aria, 29, -280);
  addHold(aria, 30, 0, 32);
  addTap(aria, 31, 200);

  addTap(aria, 32, 280);
  addTap(aria, 33, -220);
  addFlick(aria, 34, 0);
  addTap(aria, 35, 260);
  addTap(aria, 36, -260);
  addHold(aria, 37, 150, 39);
  addTap(aria, 38, -150);
  addFlick(aria, 40, 260);
  addTap(aria, 41, -260);
  addTap(aria, 42, 0);
  addHold(aria, 43, -150, 45);
  addTap(aria, 44, 220);
  addDrag(aria, 46, -220);
  addFlick(aria, 47, 100);
  addTap(aria, 48, 280);
  addTap(aria, 49, -280);
  addHold(aria, 50, 0, 52);
  addTap(aria, 51, 250);
  addFlick(aria, 53, -200);
  addTap(aria, 54, 200);
  addTap(aria, 55, -200);
  addTap(aria, 56, 260);
  addTap(aria, 57, -260);
  addHold(aria, 58, 0, 60);
  addTap(aria, 61, 220);
  addFlick(aria, 62, -220);

  // Lower bass line, parented to the main line to demonstrate hierarchy.
  const bass = createChart().judgeLineList[0];
  bass.Name = '低音 · Bass';
  bass.Group = 2;
  bass.zOrder = 0;
  bass._label = 'lavender';
  bass.father = 0;
  bass.rotateWithFather = true;
  bass.eventLayers[0].moveXEvents = makeChain([[0, -80], [16, -80, 6], [32, 80, 6], [48, -40, 6], [64, 0, 3]]);
  bass.eventLayers[0].moveYEvents = makeChain([[0, -260], [16, -280, 6], [32, -250, 6], [48, -280, 6], [64, -260, 3]]);
  bass.eventLayers[0].rotateEvents = makeChain([[0, 6], [16, -6, 6], [32, 5, 6], [48, -4, 6], [64, 0, 3]]);
  bass.eventLayers[0].alphaEvents = makeChain([
    [0, 150], [12, 150, 6], [18, 220, 6], [30, 160, 6], [38, 220, 6], [50, 160, 6], [60, 200, 6], [64, 150, 3],
  ]);
  bass.eventLayers[0].speedEvents = [createEvent(6, 6, 0, 64)];

  addTap(bass, 12, -200);
  addDrag(bass, 13, 0);
  addTap(bass, 14, 200);
  addHold(bass, 16, -250, 18);
  addTap(bass, 17, 250);
  addFlick(bass, 19, 0);
  addTap(bass, 20, -200);
  addDrag(bass, 21, 200);
  addHold(bass, 22, -250, 24);
  addTap(bass, 23, 250);
  addTap(bass, 24, 0);
  addFlick(bass, 25, -200);
  addTap(bass, 26, 200);
  addDrag(bass, 27, -200);
  addHold(bass, 28, 250, 30);
  addTap(bass, 29, -250);
  addTap(bass, 31, 200);
  addFlick(bass, 32, -200);
  addTap(bass, 33, 200);
  addDrag(bass, 34, 0);
  addHold(bass, 35, -250, 37);
  addTap(bass, 36, 250);
  addTap(bass, 38, 0);
  addFlick(bass, 39, -200);
  addTap(bass, 40, 200);
  addHold(bass, 41, 0, 43);
  addDrag(bass, 42, -250);
  addTap(bass, 44, 250);
  addTap(bass, 45, -200);
  addFlick(bass, 46, 200);
  addHold(bass, 47, -250, 49);
  addTap(bass, 48, 250);
  addDrag(bass, 50, 0);
  addTap(bass, 51, -200);
  addHold(bass, 52, 250, 54);
  addTap(bass, 53, -250);
  addFlick(bass, 55, 0);
  addTap(bass, 56, -200);
  addTap(bass, 57, 200);
  addDrag(bass, 58, 0);
  addHold(bass, 59, -250, 61);
  addTap(bass, 60, 250);
  addFlick(bass, 62, -200);
  addTap(bass, 63, 200);

  chart.judgeLineList.push(aria, bass);
  for (const line of chart.judgeLineList) line.numOfNotes = line.notes.length;
  return chart;
}
