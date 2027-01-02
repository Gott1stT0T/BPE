#!/usr/bin/env node
// Captures the README screenshots from a fresh browser profile. Requires the
// local server to be running (npm start) and a local Chrome or Edge install.
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const executablePath = candidates.find(candidate => existsSync(candidate));
if (!executablePath) {
  console.error('No local Chrome or Edge found. Set CHROME_PATH.');
  process.exit(1);
}
const url = process.env.BPE_URL || 'http://127.0.0.1:4173';
mkdirSync('docs', { recursive: true });

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1680, height: 1050 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });

const clearToasts = () => page.evaluate(() => { const root = document.getElementById('toastRoot'); if (root) root.innerHTML = ''; });
const shot = async name => {
  await clearToasts();
  await page.waitForTimeout(160);
  await page.screenshot({ path: resolve('docs', name) });
};

await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.BPE?.app?.ready === true, { timeout: 20000 });
await page.waitForTimeout(5200);
await shot('screenshot.png');

// Graph editor with a mid-range event selected.
await page.evaluate(() => {
  const app = window.BPE.app;
  const line = app.chart.judgeLineList[0];
  const bv = beat => beat[0] + beat[1] / beat[2];
  const event = line.eventLayers[0].moveXEvents.find(entry => bv(entry.startTime) < 12 && bv(entry.endTime) > 12);
  app.setCurrentTime(app.lineTimeAtBeat(line, 12));
  app.selectEvent(event._id, { lineId: line._id, type: 'moveXEvents', layerIndex: 0 });
  app.toggleGraph(true);
});
await page.waitForTimeout(650);
await shot('graph.png');
await page.evaluate(() => window.BPE.app.toggleGraph(false));
await page.waitForTimeout(300);

// Project library.
await page.evaluate(() => window.BPE.app.openLibraryModal());
await page.waitForSelector('.library-card');
await page.waitForTimeout(500);
await shot('library.png');
await page.keyboard.press('Escape');
await page.waitForTimeout(250);

// Preferences.
await page.evaluate(() => window.BPE.app.openPreferencesModal('view'));
await page.waitForSelector('.prefs-layout');
await page.waitForTimeout(450);
await shot('preferences.png');
await page.keyboard.press('Escape');
await page.waitForTimeout(250);

// Playtest mode.
await page.evaluate(() => {
  const app = window.BPE.app;
  app.setCurrentTime(5.4);
  app.setPreviewMode(true);
});
await page.waitForTimeout(550);
await shot('preview.png');

// Note lanes and the selected note's property rows.
await page.evaluate(() => {
  const app = window.BPE.app;
  app.setPreviewMode(false);
  app.setCurrentTime(4);
  const line = app.chart.judgeLineList[0];
  app.selectLine(line._id);
});
await page.waitForTimeout(350);
await page.evaluate(() => {
  const app = window.BPE.app;
  const line = app.chart.judgeLineList[0];
  const visible = new Set(app.viewer.hitAreas.filter(area => area.lineIndex === 0).map(area => area.noteId));
  const rows = app.getTimelineRows().filter(row => row.kind === 'notes' && row.lineId === line._id);
  for (const row of rows) {
    const entry = row.notes.find(entry => visible.has(entry.raw._id));
    if (entry) {
      app.selectNote(entry.raw._id, { lineId: line._id });
      break;
    }
  }
});
await page.waitForTimeout(450);
await shot('note-timeline.png');

// Export confirmation dialog.
await page.evaluate(() => {
  const app = window.BPE.app;
  app.selectLine(app.chart.judgeLineList[0]._id);
});
await page.waitForTimeout(150);
await page.click('[data-action="export"]');
await page.waitForSelector('[data-export-format]');
await page.waitForTimeout(350);
await shot('export.png');
await page.keyboard.press('Escape');
await page.waitForTimeout(250);

// BPM detection result inside chart settings.
await page.evaluate(() => window.BPE.app.openChartSettingsModal());
await page.waitForSelector('#cs-detect-bpm');
await page.click('#cs-detect-bpm');
await page.waitForFunction(() => !document.querySelector('#cs-bpm-detect-result')?.hidden, { timeout: 15000 });
await page.waitForTimeout(250);
await shot('bpm-detect.png');
await page.keyboard.press('Escape');
await page.waitForTimeout(250);

// Import the bundled sample note material pack.
await page.setInputFiles('#fileNoteSkin', resolve('assets/note-packs/bpe-neon-sample.zip'));
await page.waitForFunction(() => window.BPE.app.media.noteSkin?.meta?.name === 'BPE Neon Sample', { timeout: 15000 });
await page.waitForTimeout(600);
await page.evaluate(() => {
  const app = window.BPE.app;
  app.setCurrentTime(4);
  app.selectLine(app.chart.judgeLineList[0]._id);
});
await page.waitForTimeout(500);
await shot('note-skin.png');

// Pin ("勾定") state in the line inspector.
await page.locator('[data-field="line-pin"]').check();
await page.waitForTimeout(450);
await shot('pin.png');

// Focused judge-line timeline with the pinned audio row in spectrum mode.
await page.evaluate(() => {
  const app = window.BPE.app;
  app.setCurrentTime(4);
  app.view.timelinePxPerSecond = 55;
  app.view.timelineScroll = 0;
  app.timeline.scrollContainer.scrollTop = 0;
  app.els.trackListScroll.scrollTop = 0;
  app.selectLine(app.chart.judgeLineList[0]._id, { focusTimeline: true });
  app.setTimelineAudioMode('spectrum');
  app.updateTimelineHeader();
  app.invalidateTimeline();
});
await page.waitForTimeout(550);
await shot('timeline-focus-spectrum.png');

// In-progress mouse marquee on the note row of that focused timeline.
const marqueeGesture = await page.evaluate(() => {
  const app = window.BPE.app;
  const timeline = app.timeline;
  const rowIndex = timeline.rows.findIndex(row => row.kind === 'notes' && row.notes.length >= 3);
  if (rowIndex < 0) return null;
  const row = timeline.rows[rowIndex];
  for (let x0 = 8; x0 < timeline.width - 90; x0 += 4) {
    if (timeline.hitNote(row, x0)) continue;
    const rect = timeline.canvas.getBoundingClientRect();
    const y = rowIndex * 28 + 14;
    return {
      startX: rect.left + x0, startY: rect.top + y - 8,
      endX: rect.left + Math.min(timeline.width - 8, x0 + 210), endY: rect.top + y + 8,
    };
  }
  return null;
});
if (marqueeGesture) {
  await page.mouse.move(marqueeGesture.startX, marqueeGesture.startY);
  await page.mouse.down();
  await page.mouse.move(marqueeGesture.endX, marqueeGesture.endY, { steps: 8 });
  await page.waitForTimeout(220);
  await shot('timeline-marquee.png');
  await page.mouse.up();
  await page.waitForTimeout(250);
}

console.log(JSON.stringify({
  captured: [
    'screenshot.png', 'graph.png', 'library.png', 'preferences.png', 'preview.png',
    'note-timeline.png', 'export.png', 'bpm-detect.png', 'note-skin.png', 'pin.png',
    'timeline-focus-spectrum.png', 'timeline-marquee.png',
  ],
  errors,
}, null, 2));
await browser.close();
if (errors.length) process.exitCode = 2;
