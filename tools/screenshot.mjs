#!/usr/bin/env node
import { chromium } from 'playwright-core';
import { mkdirSync, existsSync } from 'node:fs';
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
const url = process.env.BPE_URL ?? 'http://127.0.0.1:4173';
const width = Number(process.env.BPE_SHOT_WIDTH ?? 1680);
const height = Number(process.env.BPE_SHOT_HEIGHT ?? 1050);
const output = resolve(process.env.BPE_SHOT_PATH ?? 'docs/screenshot.png');
mkdirSync(resolve(output, '..'), { recursive: true });

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
page.on('console', message => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.BPE?.app?.ready === true, { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(5200);
await page.screenshot({ path: output });
const summary = await page.evaluate(() => {
  const app = window.BPE?.app;
  return {
    ready: Boolean(app?.ready),
    project: app?.chart?.META?.name,
    lines: app?.chart?.judgeLineList?.length,
    notes: app?.chart?.judgeLineList?.reduce((sum, line) => sum + (line.notes?.length ?? 0), 0),
    duration: app?.duration,
    currentTime: app?.currentTime,
    audio: app?.media?.audioDuration,
    selected: app?.selectionLabel?.(),
    diagnostics: app?.diagnostics?.length,
    bodyText: document.body.innerText.slice(0, 200),
  };
});
console.log(JSON.stringify({ output, summary, errors }, null, 2));
await browser.close();
if (errors.length) process.exitCode = 2;
