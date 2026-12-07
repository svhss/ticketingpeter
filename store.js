// JSON-file storage for tickets and the line/machine list.
// Single process only: every write goes through one promise queue and lands
// atomically (write .tmp, then rename), so a crash never leaves half a file.

import { promises as fs } from 'node:fs';
import path from 'node:path';

export const STATUSES = ['uj', 'folyamatban', 'megoldva', 'lezarva'];
export const PRIORITIES = ['alacsony', 'normal', 'surgos'];
const DEFAULT_LINES = ['Gépsor 1', 'Gépsor 2', 'Gépsor 3', 'Egyéb'];

export class Store {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.uploadsDir = path.join(this.dataDir, 'uploads');
    this.ticketsFile = path.join(this.dataDir, 'tickets.json');
    this.linesFile = path.join(this.dataDir, 'lines.json');
    this.tickets = [];
    this.lines = [];
    this.queue = Promise.resolve();
  }

  async init() {
    await fs.mkdir(this.uploadsDir, { recursive: true });
    const saved = await readJson(this.ticketsFile, {});
    this.tickets = Array.isArray(saved.tickets) ? saved.tickets : [];
    // lastId survives deletes, so a ticket number is never handed out twice.
    this.lastId = Math.max(Number(saved.lastId) || 0, ...this.tickets.map((t) => t.id), 0);
    this.lines = await readJson(this.linesFile, null);
    if (!Array.isArray(this.lines)) {
      this.lines = [...DEFAULT_LINES];
      await this.saveLines();
    }
  }

  nextId() {
    this.lastId += 1;
    return this.lastId;
  }

  get(id) {
    return this.tickets.find((t) => t.id === id) || null;
  }

  photoDir(id) {
    return path.join(this.uploadsDir, String(id));
  }

  saveTickets() {
    return this.enqueue(() => writeJson(this.ticketsFile, { lastId: this.lastId, tickets: this.tickets }));
  }

  saveLines() {
    return this.enqueue(() => writeJson(this.linesFile, this.lines));
  }

  enqueue(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw new Error(`Cannot read ${file}: ${err.message}`);
  }
}

async function writeJson(file, value) {
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
  await fs.rename(tmp, file);
}
