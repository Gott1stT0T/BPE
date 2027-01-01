#!/usr/bin/env node
// Optional browser smoke test. Start the app first (npm start), then run:
//   npm run smoke
// It uses an installed Chrome or Edge; set CHROME_PATH if it is not found.
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';

const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
].filter(Boolean);
const executablePath = candidates.find(candidate => existsSync(candidate));
if (!executablePath) {
  console.error('No local Chrome or Edge found. Set CHROME_PATH to a Chromium executable.');
  process.exit(1);
}

const checks = [];
const check = (name, condition, detail = '') => {
  checks.push({ name, ok: Boolean(condition), detail });
  if (!condition) console.error(`✖ ${name}${detail ? ` — ${detail}` : ''}`);
};
const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1680, height: 1050 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
await page.goto(process.env.BPE_URL || 'http://127.0.0.1:4173', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.BPE?.app?.ready === true, { timeout: 20000 });
await page.waitForTimeout(2800);

const initial = await page.evaluate(() => {
  const app = window.BPE.app;
  return {
    name: app.chart.META.name,
    lines: app.chart.judgeLineList.length,
    notes: app.chart.judgeLineList.reduce((sum, line) => sum + line.notes.length, 0),
    timelineReady: app.timeline.rows.length > 0,
    canvasReady: app.viewer.hitAreas.length > 0,
  };
});
check('demo chart loaded', initial.name === 'Starlight Circuit', JSON.stringify(initial));
check('demo chart structure', initial.lines === 3 && initial.notes === 224, `${initial.lines} lines / ${initial.notes} notes`);
check('timeline and canvas are rendered', initial.timelineReady && initial.canvasReady);

// Project library and preferences open and close cleanly.
await page.click('#btnLibrary');
await page.waitForSelector('.library-card');
check('project library opens', (await page.locator('.library-card').count()) >= 1);
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.click('#btnPrefs');
await page.waitForSelector('.prefs-layout');
await page.click('[data-prefs-close]');
await page.waitForTimeout(150);
check('preferences open and close', await page.evaluate(() => !window.BPE.app.modal));

// Playback clock advances, then pauses.
await page.keyboard.press('Space');
await page.waitForTimeout(650);
const playingState = await page.evaluate(() => ({ playing: window.BPE.app.playing, time: window.BPE.app.currentTime }));
await page.keyboard.press('Space');
await page.waitForTimeout(150);
const pausedState = await page.evaluate(() => ({ playing: window.BPE.app.playing, time: window.BPE.app.currentTime }));
check('playback advances', playingState.playing && pausedState.time > 4.15, JSON.stringify({ playingState, pausedState }));
check('pause stops the clock', !pausedState.playing);

// Place a Tap using the RPE shortcut and click the stage.
await page.evaluate(() => { window.BPE.app.setCurrentTime(4); window.BPE.app.selectLine(window.BPE.app.chart.judgeLineList[0]._id); });
const beforeNotes = await page.evaluate(() => window.BPE.app.chart.judgeLineList[0].notes.length);
await page.keyboard.press('q');
await page.keyboard.press('Escape');
await page.keyboard.press('q');
const stage = await page.evaluate(() => {
  const app = window.BPE.app;
  const layout = app.viewer.getLayout();
  const rect = app.viewer.canvas.getBoundingClientRect();
  return { x: rect.left + layout.originX, y: rect.top + layout.originY - 90 * layout.scale };
});
await page.mouse.click(stage.x, stage.y);
await page.waitForTimeout(250);
const afterPlace = await page.evaluate(() => ({
  tool: window.BPE.app.tool,
  notes: window.BPE.app.chart.judgeLineList[0].notes.length,
  selection: window.BPE.app.selection.kind,
  history: window.BPE.app.history.undo.length,
}));
check('Q places a Tap', afterPlace.notes === beforeNotes + 1 && afterPlace.selection === 'notes', JSON.stringify(afterPlace));
await page.keyboard.press('Control+z');
await page.waitForTimeout(220);
const afterUndo = await page.evaluate(() => window.BPE.app.chart.judgeLineList[0].notes.length);
check('undo restores the previous note count', afterUndo === beforeNotes, `${afterUndo} vs ${beforeNotes}`);

// Graph editor opens for a selected event.
await page.evaluate(() => {
  const app = window.BPE.app;
  const line = app.chart.judgeLineList[0];
  const event = line.eventLayers[0].moveXEvents.find(entry => entry.start !== entry.end);
  app.selectEvent(event._id, { lineId: line._id, type: 'moveXEvents', layerIndex: 0 });
});
await page.click('#btnGraphToggle');
await page.waitForTimeout(350);
const graph = await page.evaluate(() => ({ open: window.BPE.app.graphOpen, hidden: document.getElementById('graphEditor').hidden, height: window.BPE.app.prefs.timelineHeight }));
check('graph editor opens', graph.open && !graph.hidden, JSON.stringify(graph));
await page.click('#btnGraphToggle');
await page.waitForTimeout(250);

// Save and reload.
await page.evaluate(() => window.BPE.app.saveCurrent({ auto: false, media: true }));
await page.waitForTimeout(600);
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => window.BPE?.app?.ready === true, { timeout: 20000 });
await page.waitForTimeout(900);
const reloaded = await page.evaluate(() => ({
  name: window.BPE.app.chart.META.name,
  notes: window.BPE.app.chart.judgeLineList.reduce((sum, line) => sum + line.notes.length, 0),
  audio: window.BPE.app.media.audioDuration,
}));
check('project saves and reopens', reloaded.name === 'Starlight Circuit' && reloaded.notes === initial.notes && reloaded.audio > 0, JSON.stringify(reloaded));
check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));

const failed = checks.filter(entry => !entry.ok);
console.log(JSON.stringify({ passed: checks.length - failed.length, failed: failed.length, checks, errors }, null, 2));
await browser.close();
if (failed.length || errors.length) process.exitCode = 1;
