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

console.log(JSON.stringify({ captured: ['screenshot.png', 'graph.png', 'library.png', 'preferences.png', 'preview.png'], errors }, null, 2));
await browser.close();
if (errors.length) process.exitCode = 2;
