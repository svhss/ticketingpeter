// Shared helpers for both pages. Every piece of user text goes in via
// textContent (el() below), never innerHTML.

export const STATUS = { uj: 'Új', folyamatban: 'Folyamatban', megoldva: 'Megoldva', lezarva: 'Lezárva' };
export const PRIORITY = { alacsony: 'Alacsony', normal: 'Normál', surgos: 'Sürgős' };

export async function api(path, { method = 'GET', json } = {}) {
  const opts = { method, headers: {} };
  if (json !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(json);
  }
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Hiba (${res.status})`);
  return data;
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && typeof v !== 'string') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export const ticketNo = (id) => `#${String(id).padStart(4, '0')}`;

const dateFmt = new Intl.DateTimeFormat('hu-HU', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
export const fmtDate = (iso) => dateFmt.format(new Date(iso));

export function relTime(iso) {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'most';
  if (s < 3600) return `${Math.floor(s / 60)} perce`;
  if (s < 86400) return `${Math.floor(s / 3600)} órája`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} napja`;
  return fmtDate(iso).slice(0, 13);
}

export const photoUrl = (t, name) => `/uploads/${t.id}/${name}`;

export const statusBadge = (s) => el('span', { class: `badge status-${s}` }, STATUS[s] || s);
export const priorityBadge = (p) => el('span', { class: `badge prio-${p}` }, PRIORITY[p] || p);

export function commentList(comments) {
  if (!comments.length) return el('p', { class: 'muted small' }, 'Még nincs megjegyzés.');
  return el('ul', { class: 'thread' }, comments.map((c) =>
    el('li', { class: `msg msg-${c.author}` },
      c.author === 'rendszer'
        ? el('span', { class: 'sys' }, `${c.text} · ${fmtDate(c.at)}`)
        : [
          el('div', { class: 'msg-head' },
            el('strong', {}, c.name),
            c.author === 'admin' && c.name !== 'Admin' && el('span', { class: 'muted' }, ' · admin'),
            el('span', { class: 'muted msg-time' }, fmtDate(c.at))),
          el('div', { class: 'msg-body' }, c.text),
        ])));
}

export function photoGrid(t) {
  const urls = t.photos.map((p) => photoUrl(t, p));
  return el('div', { class: 'photos' }, urls.map((u, i) =>
    el('button', { type: 'button', class: 'photo', title: 'Nagyítás', onclick: () => openLightbox(urls, i) },
      el('img', { src: u, alt: `Fotó ${i + 1}`, loading: 'lazy' }))));
}

// ---------------------------------------------------------------- lightbox

let lb;
export function openLightbox(urls, index) {
  if (!lb) {
    const img = el('img', { alt: '' });
    const counter = el('div', { class: 'lb-count' });
    const original = el('a', { class: 'lb-open', target: '_blank', rel: 'noopener' }, 'Eredeti méret');
    const show = (i) => {
      lb.index = (i + lb.urls.length) % lb.urls.length;
      img.src = lb.urls[lb.index];
      original.href = lb.urls[lb.index];
      counter.textContent = `${lb.index + 1} / ${lb.urls.length}`;
      lb.root.classList.toggle('single', lb.urls.length < 2);
    };
    const close = () => { lb.root.hidden = true; document.body.classList.remove('noscroll'); };
    const root = el('div', { class: 'lightbox', hidden: true, onclick: (e) => { if (e.target === root || e.target === img) close(); } },
      el('button', { type: 'button', class: 'lb-btn lb-prev', 'aria-label': 'Előző', onclick: () => show(lb.index - 1) }, '‹'),
      img,
      el('button', { type: 'button', class: 'lb-btn lb-next', 'aria-label': 'Következő', onclick: () => show(lb.index + 1) }, '›'),
      el('button', { type: 'button', class: 'lb-btn lb-close', 'aria-label': 'Bezárás', onclick: close }, '×'),
      original,
      counter);
    document.addEventListener('keydown', (e) => {
      if (lb.root.hidden) return;
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowLeft') show(lb.index - 1);
      if (e.key === 'ArrowRight') show(lb.index + 1);
    });
    document.body.append(root);
    lb = { root, show, urls: [], index: 0 };
  }
  lb.urls = urls;
  lb.root.hidden = false;
  document.body.classList.add('noscroll');
  lb.show(index);
}

export function toast(message, kind = 'ok') {
  const t = el('div', { class: `toast toast-${kind}`, role: 'status' }, message);
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 3500);
}
