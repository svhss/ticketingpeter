// ticketingpeter — termelési hibajegyek (demo)
// Zero-dependency Node server: static pages, JSON API, photo storage, CSV export.
//
//   PORT      listen port            (default 3000)
//   HOST      listen address         (default 0.0.0.0)
//   DATA_DIR  tickets + photos dir   (default ./data next to this file)

import http from 'node:http';
import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, STATUSES, PRIORITIES } from './store.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');

const MAX_PHOTOS = 10;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 60 * 1024 * 1024;
const MAX_JSON_BYTES = 256 * 1024;

const STATUS_LABEL = { uj: 'Új', folyamatban: 'Folyamatban', megoldva: 'Megoldva', lezarva: 'Lezárva' };
const PRIORITY_LABEL = { alacsony: 'Alacsony', normal: 'Normál', surgos: 'Sürgős' };
const AUTHORS = ['admin', 'bejelento'];

const PAGES = {
  '/': 'index.html',
  '/feltoltes': 'feltoltes.html',
  '/admin': 'admin.html',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
};

const SECURITY_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const store = new Store(DATA_DIR);

// ---------------------------------------------------------------- helpers

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(payload);
}

function readBody(req, limit) {
  const declared = Number(req.headers['content-length']);
  if (declared > limit) return Promise.reject(new HttpError(413, 'Túl nagy feltöltés.'));
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        // Stop reading; the 413 goes out with Connection: close, which drops the socket.
        req.removeAllListeners('data');
        req.pause();
        reject(new HttpError(413, 'Túl nagy feltöltés.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req, MAX_JSON_BYTES);
  try {
    return JSON.parse(buf.toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'Hibás JSON.');
  }
}

function text(value, max, field, { required = false } = {}) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (required && !v) throw new HttpError(400, `Hiányzó mező: ${field}.`);
  if (v.length > max) throw new HttpError(400, `Túl hosszú mező: ${field} (max ${max} karakter).`);
  return v;
}

// Identify the image by its first bytes, never by the client's filename/MIME.
function imageExt(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    if (['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) return 'heic';
  }
  return null;
}

function nowIso() {
  return new Date().toISOString();
}

function ticketOr404(id) {
  const t = store.get(Number(id));
  if (!t) throw new HttpError(404, 'Nincs ilyen hibajegy.');
  return t;
}

// ---------------------------------------------------------------- API

async function createTicket(req, res) {
  const type = req.headers['content-type'] || '';
  if (!type.startsWith('multipart/form-data')) throw new HttpError(415, 'multipart/form-data szükséges.');
  const body = await readBody(req, MAX_UPLOAD_BYTES);

  let form;
  try {
    form = await new Request('http://local/', { method: 'POST', headers: { 'content-type': type }, body }).formData();
  } catch {
    throw new HttpError(400, 'Hibás feltöltés.');
  }

  const title = text(form.get('title'), 200, 'Rövid leírás', { required: true });
  const description = text(form.get('description'), 5000, 'Részletek');
  const line = text(form.get('line'), 100, 'Gépsor / gép', { required: true });
  const reporter = text(form.get('reporter'), 100, 'Név') || 'Ismeretlen';
  const priority = PRIORITIES.includes(form.get('priority')) ? form.get('priority') : 'normal';

  const files = form.getAll('photos').filter((f) => f && typeof f === 'object' && typeof f.arrayBuffer === 'function' && f.size > 0);
  if (files.length === 0) throw new HttpError(400, 'Legalább egy fotó szükséges.');
  if (files.length > MAX_PHOTOS) throw new HttpError(400, `Legfeljebb ${MAX_PHOTOS} fotó tölthető fel.`);

  const photos = [];
  for (const file of files) {
    if (file.size > MAX_PHOTO_BYTES) throw new HttpError(413, `Egy fotó legfeljebb ${MAX_PHOTO_BYTES / 1024 / 1024} MB lehet.`);
    const buf = Buffer.from(await file.arrayBuffer());
    const ext = imageExt(buf);
    if (!ext) throw new HttpError(400, `Nem kép: ${file.name || 'ismeretlen fájl'} (JPEG, PNG, WEBP vagy HEIC).`);
    photos.push({ buf, ext });
  }

  const id = store.nextId();
  const dir = store.photoDir(id);
  const names = photos.map((p, i) => `${i + 1}.${p.ext}`);
  try {
    await fs.mkdir(dir, { recursive: true });
    await Promise.all(photos.map((p, i) => fs.writeFile(path.join(dir, names[i]), p.buf)));
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true });
    throw err;
  }

  const at = nowIso();
  const ticket = {
    id, createdAt: at, updatedAt: at, reporter, line, title, description,
    priority, status: 'uj', photos: names, comments: [],
  };
  store.tickets.push(ticket);
  await store.saveTickets();
  console.log(`ticket #${id} created by ${reporter} (${names.length} photo)`);
  send(res, 201, ticket);
}

async function updateTicket(req, res, id) {
  const t = ticketOr404(id);
  const body = await readJson(req);
  const events = [];

  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) throw new HttpError(400, 'Ismeretlen állapot.');
    if (body.status !== t.status) events.push(`Állapot: ${STATUS_LABEL[t.status]} → ${STATUS_LABEL[body.status]}`);
    t.status = body.status;
  }
  if (body.priority !== undefined) {
    if (!PRIORITIES.includes(body.priority)) throw new HttpError(400, 'Ismeretlen prioritás.');
    if (body.priority !== t.priority) events.push(`Prioritás: ${PRIORITY_LABEL[t.priority]} → ${PRIORITY_LABEL[body.priority]}`);
    t.priority = body.priority;
  }
  if (body.line !== undefined) {
    const line = text(body.line, 100, 'Gépsor / gép', { required: true });
    if (line !== t.line) events.push(`Gépsor: ${t.line} → ${line}`);
    t.line = line;
  }

  if (events.length) {
    const at = nowIso();
    for (const e of events) t.comments.push({ at, author: 'rendszer', name: 'Rendszer', text: e });
    t.updatedAt = at;
    await store.saveTickets();
  }
  send(res, 200, t);
}

async function addComment(req, res, id) {
  const t = ticketOr404(id);
  const body = await readJson(req);
  const author = AUTHORS.includes(body.author) ? body.author : 'bejelento';
  const name = text(body.name, 100, 'Név') || (author === 'admin' ? 'Admin' : t.reporter);
  const msg = text(body.text, 2000, 'Megjegyzés', { required: true });
  const at = nowIso();
  t.comments.push({ at, author, name, text: msg });
  t.updatedAt = at;
  await store.saveTickets();
  send(res, 201, t);
}

async function deleteTicket(res, id) {
  const t = ticketOr404(id);
  store.tickets = store.tickets.filter((x) => x !== t);
  await store.saveTickets();
  await fs.rm(store.photoDir(t.id), { recursive: true, force: true });
  console.log(`ticket #${t.id} deleted`);
  send(res, 200, { ok: true });
}

async function putLines(req, res) {
  const body = await readJson(req);
  if (!Array.isArray(body)) throw new HttpError(400, 'Lista szükséges.');
  const seen = new Set();
  const lines = [];
  for (const raw of body) {
    const v = text(raw, 100, 'Gépsor / gép');
    if (v && !seen.has(v.toLowerCase())) {
      seen.add(v.toLowerCase());
      lines.push(v);
    }
  }
  if (lines.length === 0) throw new HttpError(400, 'Legalább egy gépsor kell.');
  if (lines.length > 200) throw new HttpError(400, 'Legfeljebb 200 gépsor.');
  store.lines = lines;
  await store.saveLines();
  send(res, 200, store.lines);
}

// ---------------------------------------------------------------- CSV

const budapest = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

function csvCell(value) {
  let v = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`; // keep Excel from evaluating it as a formula
  return `"${v.replace(/"/g, '""')}"`;
}

function exportCsv(res) {
  const header = ['Azonosító', 'Létrehozva', 'Módosítva', 'Bejelentő', 'Gépsor / gép', 'Rövid leírás', 'Részletek',
    'Prioritás', 'Állapot', 'Fotók', 'Megjegyzések száma', 'Utolsó megjegyzés'];
  const rows = [...store.tickets].sort((a, b) => a.id - b.id).map((t) => {
    const last = [...t.comments].reverse().find((c) => c.author !== 'rendszer');
    return [
      `#${String(t.id).padStart(4, '0')}`,
      budapest.format(new Date(t.createdAt)),
      budapest.format(new Date(t.updatedAt)),
      t.reporter, t.line, t.title, t.description,
      PRIORITY_LABEL[t.priority], STATUS_LABEL[t.status],
      t.photos.length,
      t.comments.filter((c) => c.author !== 'rendszer').length,
      last ? `${last.name}: ${last.text}` : '',
    ];
  });
  const csv = '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
  const stamp = budapest.format(new Date()).slice(0, 10);
  send(res, 200, csv, 'text/csv; charset=utf-8', {
    'Content-Disposition': `attachment; filename="hibajegyek_${stamp}.csv"`,
  });
}

// ---------------------------------------------------------------- files

async function sendFile(res, file, cache) {
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    throw new HttpError(404, 'Nem található.');
  }
  if (!stat.isFile()) throw new HttpError(404, 'Nem található.');
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': cache,
  });
  createReadStream(file).pipe(res);
}

// ---------------------------------------------------------------- router

async function route(req, res) {
  const url = new URL(req.url, 'http://local');
  const p = url.pathname;
  const m = req.method;
  let match;

  if (p === '/healthz') return send(res, 200, 'ok', 'text/plain; charset=utf-8');

  if (p === '/api/tickets' && m === 'GET') {
    return send(res, 200, [...store.tickets].sort((a, b) => b.id - a.id));
  }
  if (p === '/api/tickets' && m === 'POST') return createTicket(req, res);
  if ((match = p.match(/^\/api\/tickets\/(\d+)$/))) {
    if (m === 'GET') return send(res, 200, ticketOr404(match[1]));
    if (m === 'PATCH') return updateTicket(req, res, match[1]);
    if (m === 'DELETE') return deleteTicket(res, match[1]);
  }
  if ((match = p.match(/^\/api\/tickets\/(\d+)\/comments$/)) && m === 'POST') return addComment(req, res, match[1]);
  if (p === '/api/lines' && m === 'GET') return send(res, 200, store.lines);
  if (p === '/api/lines' && m === 'PUT') return putLines(req, res);
  if (p === '/api/export.csv' && m === 'GET') return exportCsv(res);
  if (p.startsWith('/api/')) throw new HttpError(404, 'Ismeretlen végpont.');

  if (m !== 'GET' && m !== 'HEAD') throw new HttpError(405, 'Nem engedélyezett.');

  // Strict pattern: digits only, so no path can escape the uploads folder.
  if ((match = p.match(/^\/uploads\/(\d+)\/(\d+\.(?:jpg|png|webp|heic))$/))) {
    return sendFile(res, path.join(store.photoDir(Number(match[1])), match[2]), 'private, max-age=86400');
  }
  if (PAGES[p]) return sendFile(res, path.join(PUBLIC_DIR, PAGES[p]), 'no-cache');
  if ((match = p.match(/^\/([a-z0-9_-]+\.(?:css|js|svg|ico|png))$/i))) {
    return sendFile(res, path.join(PUBLIC_DIR, match[1]), 'no-cache');
  }
  throw new HttpError(404, 'Nem található.');
}

const server = http.createServer(async (req, res) => {
  try {
    await route(req, res);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    if (res.headersSent) return res.destroy();
    const message = status === 500 ? 'Szerverhiba.' : err.message;
    const extra = status === 413 ? { Connection: 'close' } : {};
    if (req.url.startsWith('/api/')) send(res, status, { error: message }, undefined, extra);
    else send(res, status, message, 'text/plain; charset=utf-8', extra);
  }
});

await store.init();
server.listen(PORT, HOST, () => {
  console.log(`ticketingpeter listening on http://${HOST}:${PORT}  (data: ${store.dataDir})`);
});
