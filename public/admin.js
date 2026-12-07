import { api, el, ticketNo, relTime, fmtDate, STATUS, PRIORITY, statusBadge, priorityBadge, commentList, photoGrid, photoUrl, toast } from './common.js';

const $ = (id) => document.getElementById(id);

let tickets = [];
let lines = [];
let editLines = [];
let selectedId = null;
let shownVersion = null; // updatedAt of the ticket currently in the detail panel
const filter = { status: '', line: '', prio: '', q: '' };

// ---------------------------------------------------------------- data

async function load() {
  [tickets, lines] = await Promise.all([api('/api/tickets'), api('/api/lines')]);
  render();
}

function render() {
  renderCounters();
  renderLineFilter();
  renderList();
  renderDetail();
}

// ---------------------------------------------------------------- counters + filters

function renderCounters() {
  const count = (s) => tickets.filter((t) => t.status === s).length;
  const items = [['', 'Összes', tickets.length], ...Object.entries(STATUS).map(([k, v]) => [k, v, count(k)])];
  $('counters').replaceChildren(...items.map(([key, label, n]) =>
    el('button', {
      type: 'button',
      class: `counter ${key ? `status-${key}` : 'all'} ${filter.status === key ? 'active' : ''}`,
      onclick: () => { filter.status = key; renderCounters(); renderList(); },
    }, el('span', { class: 'counter-n' }, n), el('span', { class: 'counter-l' }, label))));
}

function renderLineFilter() {
  const used = new Set([...lines, ...tickets.map((t) => t.line)]);
  const sel = $('lineFilter');
  sel.replaceChildren(el('option', { value: '' }, 'Minden gépsor'), ...[...used].map((l) => el('option', { value: l }, l)));
  sel.value = used.has(filter.line) ? filter.line : '';
}

function visible() {
  const q = filter.q.toLowerCase().replace(/^#0*/, '');
  return tickets.filter((t) =>
    (!filter.status || t.status === filter.status) &&
    (!filter.line || t.line === filter.line) &&
    (!filter.prio || t.priority === filter.prio) &&
    (!q || [String(t.id), t.title, t.description, t.reporter, t.line].some((v) => v.toLowerCase().includes(q))));
}

$('search').addEventListener('input', (e) => { filter.q = e.target.value.trim(); renderList(); });
$('lineFilter').addEventListener('change', (e) => { filter.line = e.target.value; renderList(); });
$('prioFilter').addEventListener('change', (e) => { filter.prio = e.target.value; renderList(); });

// ---------------------------------------------------------------- list

function renderList() {
  const rows = visible();
  $('list').replaceChildren(...(rows.length ? rows.map((t) => {
    const userComments = t.comments.filter((c) => c.author !== 'rendszer').length;
    return el('button', {
      type: 'button',
      class: `row ${t.id === selectedId ? 'selected' : ''} ${t.priority === 'surgos' ? 'urgent' : ''}`,
      onclick: () => select(t.id),
    },
      el('img', { class: 'row-thumb', src: photoUrl(t, t.photos[0]), alt: '', loading: 'lazy' }),
      el('div', { class: 'row-main' },
        el('div', { class: 'row-top' },
          el('span', { class: 'ticket-no' }, ticketNo(t.id)),
          statusBadge(t.status),
          t.priority !== 'normal' && priorityBadge(t.priority)),
        el('div', { class: 'row-title' }, t.title),
        el('div', { class: 'row-meta muted' },
          `${t.line} · ${t.reporter} · ${relTime(t.createdAt)} · ${t.photos.length} fotó`,
          userComments ? ` · ${userComments} megj.` : '')));
  }) : [el('p', { class: 'empty' }, tickets.length ? 'Nincs a szűrésnek megfelelő hibajegy.' : 'Még nincs bejelentés.')]));
}

// ---------------------------------------------------------------- detail

function select(id) {
  selectedId = id;
  shownVersion = null;
  history.replaceState(null, '', id ? `#${id}` : location.pathname);
  renderList();
  renderDetail();
  if (id && window.matchMedia('(max-width: 900px)').matches) window.scrollTo({ top: 0 });
}

async function patch(t, body) {
  try {
    const updated = await api(`/api/tickets/${t.id}`, { method: 'PATCH', json: body });
    Object.assign(t, updated);
    shownVersion = null;
    render();
  } catch (err) { toast(err.message, 'err'); }
}

function selectField(label, value, options, onchange) {
  return el('label', { class: 'field compact' },
    el('span', { class: 'label' }, label),
    el('select', { onchange: (e) => onchange(e.target.value) },
      options.map(([v, text]) => el('option', { value: v, selected: v === value }, text))));
}

function renderDetail() {
  const box = $('detail');
  const t = tickets.find((x) => x.id === selectedId);
  $('split').classList.toggle('has-detail', !!t);
  if (!t) {
    box.replaceChildren(el('p', { class: 'empty' }, selectedId ? 'Ez a hibajegy már nem létezik.' : 'Válassz egy hibajegyet a listából.'));
    shownVersion = null;
    return;
  }
  if (shownVersion === t.updatedAt) return;
  shownVersion = t.updatedAt;

  const lineOptions = [...new Set([...lines, t.line])].map((l) => [l, l]);
  const reply = el('textarea', { rows: 3, maxlength: 2000, placeholder: 'Válasz a bejelentőnek…' });
  const sendReply = async () => {
    const text = reply.value.trim();
    if (!text) return reply.focus();
    try {
      Object.assign(t, await api(`/api/tickets/${t.id}/comments`, { method: 'POST', json: { author: 'admin', name: 'Admin', text } }));
      shownVersion = null;
      render();
    } catch (err) { toast(err.message, 'err'); }
  };
  const remove = async () => {
    if (!confirm(`Biztosan törlöd: ${ticketNo(t.id)} – ${t.title}?\nA fotók is törlődnek, nem visszavonható.`)) return;
    try {
      await api(`/api/tickets/${t.id}`, { method: 'DELETE' });
      tickets = tickets.filter((x) => x !== t);
      select(null);
      render();
      toast(`${ticketNo(t.id)} törölve.`);
    } catch (err) { toast(err.message, 'err'); }
  };

  box.replaceChildren(
    el('div', { class: 'detail-head' },
      el('button', { type: 'button', class: 'btn btn-ghost btn-small back', onclick: () => select(null) }, '‹ Lista'),
      el('span', { class: 'ticket-no' }, ticketNo(t.id)),
      statusBadge(t.status),
      priorityBadge(t.priority)),
    el('h2', { class: 'detail-title' }, t.title),
    el('dl', { class: 'meta' },
      el('dt', {}, 'Bejelentő'), el('dd', {}, t.reporter),
      el('dt', {}, 'Bejelentve'), el('dd', {}, fmtDate(t.createdAt)),
      el('dt', {}, 'Módosítva'), el('dd', {}, fmtDate(t.updatedAt))),
    el('div', { class: 'controls' },
      selectField('Állapot', t.status, Object.entries(STATUS), (v) => patch(t, { status: v })),
      selectField('Prioritás', t.priority, Object.entries(PRIORITY), (v) => patch(t, { priority: v })),
      selectField('Gépsor / gép', t.line, lineOptions, (v) => patch(t, { line: v }))),
    t.description ? el('p', { class: 'desc' }, t.description) : el('p', { class: 'muted small' }, 'Nincs részletes leírás.'),
    photoGrid(t),
    el('h3', {}, 'Megjegyzések'),
    commentList(t.comments),
    el('div', { class: 'reply' }, reply, el('button', { type: 'button', class: 'btn btn-primary', onclick: sendReply }, 'Válasz küldése')),
    el('div', { class: 'danger-zone' }, el('button', { type: 'button', class: 'btn btn-danger btn-small', onclick: remove }, 'Hibajegy törlése')));
}

// ---------------------------------------------------------------- lines admin

function renderLines() {
  $('linesList').replaceChildren(...editLines.map((l, i) =>
    el('div', { class: 'line-row' },
      el('input', { type: 'text', value: l, maxlength: 100, oninput: (e) => { editLines[i] = e.target.value; dirty(); } }),
      el('button', { type: 'button', class: 'icon-btn', title: 'Feljebb', disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
      el('button', { type: 'button', class: 'icon-btn', title: 'Lejjebb', disabled: i === editLines.length - 1, onclick: () => move(i, 1) }, '↓'),
      el('button', { type: 'button', class: 'icon-btn danger', title: 'Törlés', onclick: () => { editLines.splice(i, 1); dirty(); renderLines(); } }, '×'))));
}

function move(i, d) {
  [editLines[i], editLines[i + d]] = [editLines[i + d], editLines[i]];
  dirty();
  renderLines();
}

function dirty(on = true) { $('linesDirty').hidden = !on; }

$('linesAdmin').addEventListener('toggle', (e) => {
  if (e.target.open) { editLines = [...lines]; dirty(false); renderLines(); }
});
$('addLine').addEventListener('click', () => {
  const v = $('newLine').value.trim();
  if (!v) return $('newLine').focus();
  editLines.push(v);
  $('newLine').value = '';
  dirty();
  renderLines();
});
$('newLine').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('addLine').click(); } });
$('saveLines').addEventListener('click', async () => {
  try {
    lines = await api('/api/lines', { method: 'PUT', json: editLines });
    editLines = [...lines];
    dirty(false);
    renderLines();
    renderLineFilter();
    shownVersion = null;
    renderDetail();
    toast('Gépsorok mentve.');
  } catch (err) { toast(err.message, 'err'); }
});

// ---------------------------------------------------------------- init

async function init() {
  const fromHash = Number(location.hash.slice(1));
  if (fromHash) selectedId = fromHash;
  try {
    await load();
  } catch (err) {
    $('list').replaceChildren(el('p', { class: 'error' }, err.message));
    return;
  }
  // Poll for new tickets; leave the detail panel alone while the admin is typing in it.
  setInterval(async () => {
    if (document.hidden) return;
    const typing = $('detail').contains(document.activeElement) || ($('detail').querySelector('textarea')?.value.trim());
    try {
      const before = tickets.length;
      tickets = await api('/api/tickets');
      renderCounters();
      renderList();
      if (!typing) renderDetail();
      if (tickets.length > before) toast(`${tickets.length - before} új bejelentés.`);
    } catch { /* keep the old data on a network blip */ }
  }, 20000);
}

init();
