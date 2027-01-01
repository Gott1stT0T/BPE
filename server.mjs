#!/usr/bin/env node
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';

const root = resolve(import.meta.dirname);
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const requestedPort = Number(process.env.PORT ?? args.find(value => /^\d+$/.test(value)) ?? 4173);
const host = process.env.HOST ?? '127.0.0.1';

const MIME = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.zip': 'application/zip',
  '.yml': 'text/plain; charset=utf-8',
  '.yaml': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.toml': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
}));

function safePath(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const relative = normalize(decoded).replace(/^([/\\])+/, '');
  const absolute = resolve(root, relative);
  if (absolute !== root && !absolute.startsWith(root + sep)) return null;
  return absolute;
}

function parseRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return null;
  const [, startText, endText] = match;
  if (!startText && !endText) return null;
  let start;
  let end;
  if (!startText) {
    const suffix = Number(endText);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startText);
    end = endText ? Number(endText) : size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || end < start) return null;
  end = Math.min(end, size - 1);
  return { start, end };
}

const server = createServer(async (request, response) => {
  try {
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Method Not Allowed');
      return;
    }
    const url = new URL(request.url, `http://${request.headers.host ?? host}`);
    if (url.pathname === '/health') {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ ok: true, app: 'better-phigros-editor', version: '0.1.0' }));
      return;
    }
    let target = safePath(url.pathname);
    if (!target) {
      response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Bad path');
      return;
    }
    let stat = existsSync(target) ? statSync(target) : null;
    if (stat?.isDirectory()) {
      target = join(target, 'index.html');
      stat = existsSync(target) ? statSync(target) : null;
    }
    if (!stat) {
      // Do not fall back for asset requests: a missing script should fail loudly.
      if (extname(url.pathname)) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Not found');
      } else {
        target = join(root, 'index.html');
        stat = statSync(target);
      }
    }
    const size = stat.size;
    const type = MIME.get(extname(target).toLowerCase()) ?? 'application/octet-stream';
    const range = parseRange(request.headers.range, size);
    if (range) {
      response.writeHead(206, {
        'Content-Type': type,
        'Content-Length': range.end - range.start + 1,
        'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
      });
      if (request.method === 'HEAD') response.end();
      else createReadStream(target, { start: range.start, end: range.end }).pipe(response);
      return;
    }
    response.writeHead(200, {
      'Content-Type': type,
      'Content-Length': size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(target).pipe(response);
  } catch (error) {
    console.error('[bpe] server error:', error);
    if (!response.headersSent) response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Internal server error');
  }
});

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (error) {
    console.warn('[bpe] could not open a browser automatically:', error.message);
  }
}

async function listen(port, attempts = 10) {
  for (let offset = 0; offset < attempts; offset++) {
    const candidate = port + offset;
    const ok = await new Promise(resolve => {
      const onError = error => {
        server.off('listening', onListening);
        if (error.code === 'EADDRINUSE') resolve(false);
        else {
          console.error('[bpe] failed to listen:', error);
          process.exitCode = 1;
          resolve(false);
        }
      };
      const onListening = () => {
        server.off('error', onError);
        resolve(true);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(candidate, host);
    });
    if (ok) return candidate;
  }
  throw new Error('no free port found');
}

const port = await listen(Number.isFinite(requestedPort) ? requestedPort : 4173);
const url = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`;
console.log(`\n  BPE — Better Phigros Editor`);
console.log(`  ${url}\n`);
console.log('  按 Ctrl+C 停止服务。\n');
if (flag('--open')) openBrowser(url);

process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
