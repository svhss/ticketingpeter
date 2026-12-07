import { api, el, ticketNo, relTime, fmtDate, statusBadge, priorityBadge, commentList, photoGrid, photoUrl, toast } from './common.js';

const MAX_PHOTOS = 10;
const MAX_EDGE = 1920; // px, longest side after downscaling
const $ = (id) => document.getElementById(id);

const store = {
  get name() { return localStorage.getItem('tp_name') || 'Péter'; },
  set name(v) { localStorage.setItem('tp_name', v); },
  get line() { return localStorage.getItem('tp_line') || ''; },
  set line(v) { localStorage.setItem('tp_line', v); },
  get mine() { try { return JSON.parse(localStorage.getItem('tp_mine')) || []; } catch { return []; } },
  set mine(v) { localStorage.setItem('tp_mine', JSON.stringify(v)); },
};

let photos = []; // [{ file, url }]
let tickets = [];
const openIds = new Set();

// ---------------------------------------------------------------- photos

// Downscale in the browser so a phone upload is ~0.5 MB instead of ~5 MB.
// createImageBitmap applies the EXIF orientation; anything that fails keeps the original.
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.type === 'image/jpeg' && file.size < 1.5 * 1024 * 1024) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    if (!blob) return file;
    const base = (file.name || 'foto').replace(/\.[^.]+$/, '');
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

async function addFiles(fileList) {
  const files = [...fileList].filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
  const room = MAX_PHOTOS - photos.length;
  if (files.length > room) toast(`Legfeljebb ${MAX_PHOTOS} fotó – ${files.length - room} kimaradt.`, 'warn');
  const hint = $('photoHint');
  hint.textContent = 'Fotók feldolgozása…';
  for (const f of files.slice(0, Math.max(0, room))) {
    const file = await shrink(f);
    photos.push({ file, url: URL.createObjectURL(file) });
    renderThumbs();
  }
  hint.textContent = `${photos.length} / ${MAX_PHOTOS} fotó kiválasztva.`;
}

function renderThumbs() {
  $('thumbs').replaceChildren(...photos.map((p, i) =>
    el('div', { class: 'thumb' },
      el('img', { src: p.url, alt: `Fotó ${i + 1}` }),
      el('button', {
        type: 'button', class: 'thumb-x', 'aria-label': 'Fotó törlése',
        onclick: () => {
          URL.revokeObjectURL(p.url);
          photos.splice(i, 1);
          renderThumbs();
          $('photoHint').textContent = `${photos.length} / ${MAX_PHOTOS} fotó kiválasztva.`;
        },
      }, '×'))));
}

for (const id of ['camera', 'gallery']) {
  $(id).addEventListener('change', async (e) => {
    await addFiles(e.target.files);
    e.target.value = '';
  });
}

// ---------------------------------------------------------------- submit

function showError(msg) {
  const box = $('error');
  box.textContent = msg || '';
  box.hidden = !msg;
}

function upload(form) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const bar = $('progress');
    xhr.open('POST', '/api/tickets');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) bar.firstElementChild.style.width = `${Math.round((e.loaded / e.total) * 100)}%`;
    };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(data.error || `Hiba (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Nincs kapcsolat a szerverrel.'));
    bar.hidden = false;
    bar.firstElementChild.style.width = '0%';
    xhr.send(form);
  });
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('');
  const title = $('title').value.trim();
  const line = $('line').value;
  if (!photos.length) return showError('Készíts vagy válassz legalább egy fotót.');
  if (!line) return showError('Válaszd ki a gépsort / gépet.');
  if (!title) { $('title').focus(); return showError('Add meg a rövid leírást.'); }

  const fd = new FormData();
  fd.append('title', title);
  fd.append('description', $('description').value.trim());
  fd.append('line', line);
  fd.append('priority', document.querySelector('input[name=priority]:checked').value);
  fd.append('reporter', $('reporter').value.trim());
  for (const p of photos) fd.append('photos', p.file, p.file.name);

  const btn = $('submit');
  btn.disabled = true;
  btn.textContent = 'Küldés…';
  try {
    const t = await upload(fd);
    store.name = $('reporter').value.trim() || store.name;
    store.line = line;
    store.mine = [...new Set([...store.mine, t.id])];
    photos.forEach((p) => URL.revokeObjectURL(p.url));
    photos = [];
    renderThumbs();
    $('title').value = '';
    $('description').value = '';
    document.querySelector('input[name=priority][value=normal]').checked = true;
    $('photoHint').textContent = 'Legfeljebb 10 fotó. A képek feltöltés előtt automatikusan kisebbek lesznek.';
    toast(`${ticketNo(t.id)} elküldve. Köszönjük!`);
    openIds.add(t.id);
    await loadTickets();
    document.querySelector('.list-section').scrollIntoView({ behavior: 'smooth' });
  } catch (err) {
    showError(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Bejelentés küldése';
    $('progress').hidden = true;
  }
});

// ---------------------------------------------------------------- list

function ticketCard(t) {
  const reply = el('textarea', { rows: 2, maxlength: 2000, placeholder: 'Válasz / kiegészítés…' });
  const send = async () => {
    const text = reply.value.trim();
    if (!text) return;
    try {
      await api(`/api/tickets/${t.id}/comments`, { method: 'POST', json: { author: 'bejelento', name: $('reporter').value.trim() || store.name, text } });
      await loadTickets();
    } catch (err) { toast(err.message, 'err'); }
  };
  const lastAdmin = [...t.comments].reverse().find((c) => c.author === 'admin');

  const details = el('details', { class: 'ticket', open: openIds.has(t.id), ontoggle: (e) => {
    if (e.target.open) openIds.add(t.id); else openIds.delete(t.id);
  } },
    el('summary', {},
      el('img', { class: 'ticket-thumb', src: photoUrl(t, t.photos[0]), alt: '', loading: 'lazy' }),
      el('div', { class: 'ticket-main' },
        el('div', { class: 'ticket-top' },
          el('span', { class: 'ticket-no' }, ticketNo(t.id)),
          statusBadge(t.status),
          t.priority !== 'normal' && priorityBadge(t.priority)),
        el('div', { class: 'ticket-title' }, t.title),
        el('div', { class: 'ticket-meta muted' }, `${t.line} · ${t.reporter} · ${relTime(t.createdAt)}`),
        lastAdmin && el('div', { class: 'ticket-reply' }, el('b', {}, 'Admin: '), lastAdmin.text))),
    el('div', { class: 'ticket-body' },
      el('p', { class: 'muted small' }, `Bejelentve: ${fmtDate(t.createdAt)}`),
      t.description && el('p', { class: 'desc' }, t.description),
      photoGrid(t),
      el('h3', {}, 'Megjegyzések'),
      commentList(t.comments),
      el('div', { class: 'reply' }, reply, el('button', { type: 'button', class: 'btn', onclick: send }, 'Küldés'))));
  return details;
}

function renderList() {
  const mine = new Set(store.mine);
  const only = $('onlyMine').checked;
  const shown = only ? tickets.filter((t) => mine.has(t.id)) : tickets;
  $('list').replaceChildren(...(shown.length
    ? shown.map(ticketCard)
    : [el('p', { class: 'empty' }, only ? 'Erről a készülékről még nem volt bejelentés.' : 'Még nincs bejelentés.')]));
}

async function loadTickets() {
  try {
    tickets = await api('/api/tickets');
    renderList();
  } catch (err) {
    $('list').replaceChildren(el('p', { class: 'error' }, err.message));
  }
}

$('onlyMine').addEventListener('change', () => {
  localStorage.setItem('tp_onlyMine', $('onlyMine').checked ? '1' : '0');
  renderList();
});

// ---------------------------------------------------------------- init

async function init() {
  $('reporter').value = store.name;
  $('onlyMine').checked = localStorage.getItem('tp_onlyMine') === '1';
  try {
    const lines = await api('/api/lines');
    $('line').replaceChildren(
      el('option', { value: '' }, '– válassz –'),
      ...lines.map((l) => el('option', { value: l }, l)));
    if (lines.includes(store.line)) $('line').value = store.line;
  } catch (err) {
    showError(err.message);
  }
  await loadTickets();
  // Pick up admin replies without a manual reload, but never while typing a reply.
  setInterval(() => {
    if (document.hidden) return;
    if (document.activeElement?.closest('.ticket')) return;
    if ([...document.querySelectorAll('.ticket textarea')].some((t) => t.value.trim())) return;
    loadTickets();
  }, 30000);
}

init();
