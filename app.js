// Tally — habits, goals, to-dos and agenda. No build step: plain ES module.
const cfg = window.TALLY_CONFIG || {};
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- dates (all local, as YYYY-MM-DD strings) ----------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => iso(new Date());
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const dow = (s) => (parse(s).getDay() + 6) % 7; // Monday = 0
const diffDays = (a, b) => Math.round((parse(a) - parse(b)) / 864e5);
const monday = (s) => addDays(s, -dow(s));
const fmt = (s, o) => parse(s).toLocaleDateString('en-GB', o);
const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const COLORS = ['#c8553d', '#e07b39', '#d49b2a', '#8c8c3a', '#5b7a4a', '#3fa58a', '#2f7f86', '#4a90c9', '#3d5a80', '#8266c4', '#7d4a6d', '#c2547f', '#8a6a52', '#5c6670'];

// ---------- store ----------
// Every record is one item: { id, kind, data, deleted, updated_at, dirty }.
// Items sync one by one (newest edit wins), so phone and laptop don't overwrite each other.
let items = {};
try { items = JSON.parse(localStorage.getItem('tally.items') || '{}'); } catch { items = {}; }
const persist = () => localStorage.setItem('tally.items', JSON.stringify(items));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const all = (kind) => Object.values(items).filter((i) => i.kind === kind && !i.deleted);
function put(kind, id, data, deleted = false) {
  items[id] = { id, kind, data, deleted, updated_at: new Date().toISOString(), dirty: true };
  persist(); render(); queueSync();
}

// ---------- habits ----------
// Lists are A–Z by default; "My order" uses a number kept on each item, changed with the arrows.
const SORTS = { habit: ['az', 'own'], todo: ['az', 'due', 'own'], goal: ['az', 'own'], book: ['az', 'author', 'rating', 'recent'] };
const SORT_LABEL = { az: 'A–Z', own: 'My order', due: 'By date', recent: 'Newest first', author: 'By author', rating: 'By rating' };
const sortMode = (k) => { const m = items.prefs?.data.sort?.[k]; return SORTS[k].includes(m) ? m : 'az'; };
const byName = (f) => (a, b) => f(a).localeCompare(f(b), undefined, { sensitivity: 'base', numeric: true }) || a.id.localeCompare(b.id);
const ordered = (k, list, f) => list.sort(sortMode(k) === 'own' ? (a, b) => (a.data.order ?? 1e9) - (b.data.order ?? 1e9) || byName(f)(a, b) : byName(f));
const mv = (k, id) => (sortMode(k) !== 'own' ? '' : `<div class="mv"><button data-a="move" data-k="${k}" data-id="${id}" data-n="-1" aria-label="Move up">▲</button><button data-a="move" data-k="${k}" data-id="${id}" data-n="1" aria-label="Move down">▼</button></div>`);
function move(k, id, n) {
  const list = k === 'habit' ? habits() : k === 'todo' ? openTodos() : goals();
  const i = list.findIndex((x) => x.id === id), j = i + n;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  const stamp = new Date().toISOString();
  list.forEach((x, o) => { if (x.data.order !== o) items[x.id] = { ...x, data: { ...x.data, order: o }, updated_at: stamp, dirty: true }; });
  persist(); render(); queueSync();
}
// Things that fold open and shut (goals, programs). Remembered on this device only.
let openIds = [];
try { openIds = JSON.parse(localStorage.getItem('tally.open') || '[]'); } catch { openIds = []; }
const isOpen = (id) => openIds.includes(id);
function fold(id) { openIds = isOpen(id) ? openIds.filter((i) => i !== id) : [...openIds, id]; localStorage.setItem('tally.open', JSON.stringify(openIds)); render(); }

const habits = () => ordered('habit', all('habit'), (h) => h.data.name);
const checkId = (h, d) => `check:${h}:${d}`;
const isDone = (h, d) => { const c = items[checkId(h, d)]; return !!c && !c.deleted; };
const isWeekly = (h) => h.data.mode === 'week';
const planned = (h, d) => isWeekly(h) || h.data.days.includes(dow(d));
const weekCount = (h, d) => { const m = monday(d); let n = 0; for (let i = 0; i < 7; i++) if (isDone(h.id, addDays(m, i))) n++; return n; };
const label = (h) => (isWeekly(h) ? `${h.data.times}× a week` : schedule(h.data.days));
const unit = () => 'day';
// Does this habit count toward today's ring? A times-per-week habit only does once it's done today
// or once the remaining days are all needed to still reach the target.
function dueToday(h, t) {
  if (!isWeekly(h)) return scheduled(h, t);
  if (isDone(h.id, t)) return true;
  const need = h.data.times - weekCount(h, t);
  return need > 0 && need >= 7 - dow(t);
}
function dayRate(d) {
  let total = 0, done = 0;
  for (const h of habits()) { const on = isDone(h.id, d); if (isWeekly(h) ? on : scheduled(h, d)) { total++; if (on) done++; } }
  return { total, done, pct: total ? Math.round((done / total) * 100) : null };
}
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
function schedule(days) {
  const d = [...new Set(days)].sort(), key = d.join('');
  if (d.length === 7) return 'Daily';
  if (key === '01234') return 'Weekdays';
  if (key === '56') return 'Weekends';
  if (d.length === 1) return 'Every ' + DAY_NAMES[d[0]];
  return d.map((i) => DAY_NAMES[i].slice(0, 3)).join(', ');
}
const scheduled = (h, d) => !isWeekly(h) && planned(h, d) && d >= h.data.created;
function toggleCheck(hid, d) {
  const h = items[hid]; if (!h) return;
  const done = isDone(hid, d);
  if (!done && d < h.data.created) items[hid] = { ...h, data: { ...h.data, created: d }, updated_at: new Date().toISOString(), dirty: true };
  put('check', checkId(hid, d), { habit: hid, date: d }, done);
}
function streak(h) {
  if (isWeekly(h)) { // days done, counted across this week and every week before it that reached the target
    let w = monday(today()), k = weekCount(h, w);
    for (let i = 0; i < 520; i++) { w = addDays(w, -7); const c = weekCount(h, w); if (addDays(w, 6) >= h.data.created && c >= h.data.times) k += c; else break; }
    return k;
  }
  let d = today(), n = 0;
  if (!isDone(h.id, d)) d = addDays(d, -1); // today doesn't break a streak until it's over
  for (let i = 0; i < 2000 && d >= h.data.created; i++, d = addDays(d, -1)) {
    if (!planned(h, d)) continue;
    if (isDone(h.id, d)) n++; else break;
  }
  return n;
}
function longest(h) {
  let run = 0, best = 0;
  if (isWeekly(h)) {
    for (let w = monday(h.data.created), cur = monday(today()); w <= cur; w = addDays(w, 7)) {
      const c = weekCount(h, w);
      if (w < cur && c < h.data.times) run = 0; else best = Math.max(best, (run += c)); // a missed day never resets it, only a missed week
    }
    return best;
  }
  for (let d = h.data.created, t = today(); d <= t; d = addDays(d, 1)) {
    if (!planned(h, d)) continue;
    if (isDone(h.id, d)) best = Math.max(best, ++run); else if (d < t) run = 0;
  }
  return best;
}
const totalDone = (h) => all('check').filter((c) => c.id.startsWith(`check:${h.id}:`)).length;
function rate(from, to, only) {
  let total = 0, done = 0;
  for (const h of only ? [only] : habits()) {
    if (isWeekly(h)) { // target is spread evenly over the days in range
      const a = from > h.data.created ? from : h.data.created; if (a > to) continue;
      const tot = (h.data.times * (diffDays(to, a) + 1)) / 7;
      let c = 0; for (let d = a; d <= to; d = addDays(d, 1)) if (isDone(h.id, d)) c++;
      total += tot; done += Math.min(c, tot); continue;
    }
    for (let d = from; d <= to; d = addDays(d, 1))
      if (scheduled(h, d)) { total++; if (isDone(h.id, d)) done++; }
  }
  return { total, done, pct: total ? Math.round((done / total) * 100) : null };
}

// ---------- training programs ----------
// A program is a habit with a list of exercises: it gets the same schedule, ticks, streaks and reminders.
// What was ticked and noted on one day is kept in its own item: sess:<habit>:<date>.
const programs = () => habits().filter((h) => h.data.program);
const sessId = (h, d) => `sess:${h}:${d}`;
const sess = (h, d) => { const s = items[sessId(h, d)]; return s && !s.deleted ? s.data : { habit: h, date: d, done: [], note: '' }; };
const exLine = (x) => [x.sets && x.reps ? `${x.sets} × ${x.reps}` : x.sets ? `${x.sets} sets` : x.reps ? `${x.reps} reps` : '', x.time].filter(Boolean).join(' · ');
function toggleEx(hid, xid) {
  const t = today(), s = sess(hid, t), done = s.done.includes(xid) ? s.done.filter((i) => i !== xid) : [...s.done, xid];
  put('sess', sessId(hid, t), { ...s, done });
  const ex = items[hid].data.exercises || [];
  if (ex.every((x) => done.includes(x.id)) && !isDone(hid, t)) toggleCheck(hid, t); // last exercise ticked: the program is done for today
}

// ---------- water ----------
// One item per day (water:<date>) holding the millilitres drunk; goal and glass size live in the synced preferences.
const waterPrefs = () => ({ goal: 2000, glass: 250, ...(items.prefs?.data.water || {}) });
const waterOn = (d) => { const w = items['water:' + d]; return w && !w.deleted ? w.data.ml : 0; };
const addWater = (n) => { const t = today(); put('water', 'water:' + t, { date: t, ml: Math.max(0, waterOn(t) + n) }); };
const litres = (ml) => (ml / 1000).toLocaleString('en-GB', { maximumFractionDigits: 2 }) + ' l';

// ---------- books ----------
const SHELVES = { reading: 'Reading now', read: 'Read', want: 'Want to read' };
const books = (st) => { const l = all('book').filter((b) => b.data.status === st), when = (b) => b.data.finished || b.data.added || '';
  const title = byName((x) => x.data.title), m = sortMode('book');
  if (m === 'author') return l.sort((a, b) => !a.data.author - !b.data.author || (a.data.author || '').localeCompare(b.data.author || '', undefined, { sensitivity: 'base' }) || title(a, b)); // books without an author come last
  if (m === 'rating') return l.sort((a, b) => (b.data.rating || 0) - (a.data.rating || 0) || title(a, b));
  return m === 'recent' ? l.sort((a, b) => when(b).localeCompare(when(a)) || byName((x) => x.data.title)(a, b)) : ordered('book', l, (b) => b.data.title); };
// Every author gets a colour of their own (as far as the palette goes); a book without an author gets one from its title.
const authorKey = (b) => (b.data.author || '').trim().toLowerCase();
function bookColor(b) {
  const k = authorKey(b); if (!k) return spine(b.data.title);
  const list = [...new Set(all('book').map(authorKey).filter(Boolean))].sort();
  return COLORS[(list.indexOf(k) * 5) % COLORS.length];
}
const spine = (s) => COLORS[[...s].reduce((n, c) => (Math.imul(n ^ c.charCodeAt(0), 16777619)) >>> 0, 2166136261) % COLORS.length];
const bookHtml = (b) => `<button class="book" data-a="edit" data-kind="book" data-id="${b.id}" aria-label="${esc(b.data.title)}" style="--c:${bookColor(b)}">
  <span class="stand"><span class="cv"><em>${esc(b.data.title)}</em>${/^https:\/\//.test(b.data.cover || '') ? `<img src="${esc(b.data.cover)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span></span>
  <span class="cap"><b>${esc(b.data.title)}</b>${b.data.author ? `<u>${esc(b.data.author)}</u>` : ''}${b.data.rating ? `<i>${'★'.repeat(b.data.rating)}</i>` : ''}</span></button>`;
async function lookupBook() {
  const box = $('#book-results'), q = [form.elements.title.value, form.elements.author.value].join(' ').trim();
  if (!q) { box.textContent = 'Type a title first.'; return; }
  box.textContent = 'Searching…';
  try {
    const r = await fetch('https://openlibrary.org/search.json?limit=6&fields=title,author_name,cover_i,first_publish_year&q=' + encodeURIComponent(q)).then((x) => x.json());
    box.innerHTML = r.docs.length ? r.docs.map((d) => { const c = d.cover_i ? `https://covers.openlibrary.org/b/id/${Number(d.cover_i)}-M.jpg` : '', au = (d.author_name || []).slice(0, 2).join(', ');
      return `<button type="button" class="bres" data-a="bookpick" data-t="${esc(d.title)}" data-au="${esc(au)}" data-c="${c}">${c ? `<img src="${c}" alt="" loading="lazy">` : '<i></i>'}<span><b>${esc(d.title)}</b><small>${esc([au, d.first_publish_year].filter(Boolean).join(' · '))}</small></span></button>`; }).join('')
      : 'Nothing found. You can still save the book without a cover.';
  } catch { box.textContent = 'Could not search right now. You can still save the book without a cover.'; }
}
// The synopsis is looked up in English: Google Books first (best coverage), Open Library as a second try.
async function findSynopsis(title, author) {
  const text = (h) => (new DOMParser().parseFromString(String(h || ''), 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 3000);
  try {
    const q = `intitle:${title}` + (author ? ` inauthor:${author.split(',')[0]}` : '');
    const r = await fetch('https://www.googleapis.com/books/v1/volumes?maxResults=8&langRestrict=en&printType=books&fields=items(volumeInfo(description,language))&q=' + encodeURIComponent(q)).then((x) => (x.ok ? x.json() : {}));
    const v = (r.items || []).map((i) => i.volumeInfo || {}).find((i) => (i.description || '').length > 80 && (!i.language || i.language === 'en'));
    if (v) return text(v.description);
  } catch { /* try the next source */ }
  try {
    const r = await fetch('https://openlibrary.org/search.json?limit=1&fields=key&q=' + encodeURIComponent(`${title} ${author}`.trim())).then((x) => x.json());
    const key = r.docs?.[0]?.key;
    if (/^\/works\/\w+$/.test(key || '')) { const w = await fetch(`https://openlibrary.org${key}.json`).then((x) => x.json()); return text(typeof w.description === 'string' ? w.description : w.description?.value); }
  } catch { /* nothing found */ }
  return '';
}
async function fillSynopsis(id) {
  const b = items[id]; if (!b || b.deleted || b.data.synopsis || !navigator.onLine) return;
  const s = await findSynopsis(b.data.title, b.data.author || ''), cur = items[id];
  if (!cur || cur.deleted || cur.data.synopsis) return;
  put('book', id, { ...cur.data, synopsis: s, synTried: true }); // synTried: don't look the same book up again on every start
  if (dlg.open && editing?.id === id && form.elements.synopsis && !form.elements.synopsis.value) form.elements.synopsis.value = s;
}
async function fillCover(id) {
  const b = items[id]; if (!b || b.deleted || b.data.cover || b.data.coverTried || !navigator.onLine) return;
  let cover = '';
  try {
    const r = await fetch('https://openlibrary.org/search.json?limit=5&fields=cover_i&title=' + encodeURIComponent(b.data.title) + (b.data.author ? '&author=' + encodeURIComponent(b.data.author) : '')).then((x) => x.json());
    const c = (r.docs || []).find((d) => d.cover_i); if (c) cover = `https://covers.openlibrary.org/b/id/${Number(c.cover_i)}-M.jpg`;
  } catch { return; } // no connection: try again next time
  const cur = items[id]; if (!cur || cur.deleted || cur.data.cover) return;
  put('book', id, { ...cur.data, cover, coverTried: true });
}
// Covers and synopses are fetched one book at a time, calmly, so a long list doesn't flood the two services.
let filling = false;
async function fillAllSynopses() {
  if (filling) return; filling = true;
  try { for (const b of all('book')) { const d = b.data, todo = (!d.cover && !d.coverTried) || (!d.synopsis && !d.synTried); if (!todo) continue;
    await fillCover(b.id); if (!d.synopsis && !d.synTried) await fillSynopsis(b.id); await new Promise((r) => setTimeout(r, 400)); } } finally { filling = false; }
}
// A pasted list: one book per line, "Title; Author". Books that are already on the shelf are left out.
let bulkRows = [];
function readBookList() {
  const have = new Set(all('book').map((b) => b.data.title.trim().toLowerCase())), seen = new Set();
  bulkRows = form.elements.list.value.split('\n').map((l) => { const [t, ...a] = l.split(';'); return { title: (t || '').trim().slice(0, 160), author: a.join(';').trim().slice(0, 120) }; }).filter((r) => r.title)
    .map((r) => { const k = r.title.toLowerCase(), dup = have.has(k) || seen.has(k); seen.add(k); return { ...r, dup }; });
  const shelf = (n, v) => `<select name="${n}" aria-label="Shelf">${Object.entries(SHELVES).map(([k, s]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${s}</option>`).join('')}</select>`;
  const n = bulkRows.filter((r) => !r.dup).length;
  $('#bulk-rows').innerHTML = !bulkRows.length ? '<p class="hint">No books found in the list.</p>' : `<p class="hint">${n} to add${bulkRows.length - n ? `, ${bulkRows.length - n} already on your shelf` : ''}. Choose the shelf and rating for each.</p>
    <div class="bulkall"><span>All books:</span>${shelf('all', 'want').replace('<select', '<select data-bulk="all"')}</div>` + bulkRows.map((r, i) => `<div class="bulkrow ${r.dup ? 'dup' : ''}"><span><b>${esc(r.title)}</b><small>${esc(r.author)}</small></span>${r.dup ? '<em>already there</em>' : shelf('st' + i, 'want') +
      `<select name="rt${i}" aria-label="Rating"><option value="0">–</option>${[1, 2, 3, 4, 5].map((x) => `<option value="${x}">${x} ★</option>`).join('')}</select>`}</div>`).join('');
  $('#bulk-save').disabled = !n; $('#bulk-save').textContent = n ? `Add ${n} books` : 'Add';
}
document.addEventListener('change', (e) => { if (e.target.dataset?.bulk === 'all') form.querySelectorAll('select[name^=st]').forEach((s) => { s.value = e.target.value; }); });
function renderBooks(t) {
  const n = all('book').length, year = t.slice(0, 4), thisYear = all('book').filter((b) => b.data.status === 'read' && (b.data.finished || '').startsWith(year)).length;
  if (!n) { $('#books-body').innerHTML = `<p class="empty">Your shelf is empty. Add a book you are reading, have read or want to read.</p>`; return; }
  $('#books-body').innerHTML = Object.entries(SHELVES).map(([st, name]) => { const l = books(st); return !l.length ? '' :
    `<div class="label">${name} · ${l.length}${st === 'read' ? ` · ${thisYear} in ${year}` : ''}</div><div class="shelf">${l.map(bookHtml).join('')}</div>`; }).join('');
}

// ---------- goals / todos ----------
const goals = () => (sortMode('goal') === 'own' ? ordered('goal', all('goal'), (g) => g.data.title)
  : all('goal').sort((a, b) => (goalPct(a) >= 100) - (goalPct(b) >= 100) || byName((g) => g.data.title)(a, b)));
const goalPct = (g) => {
  const m = g.data.milestones || [];
  return m.length ? Math.round((m.filter((x) => x.done).length / m.length) * 100) : g.data.percent || 0;
};
function dueText(due) {
  if (!due) return { t: '', late: false };
  const n = diffDays(due, today());
  if (n === 0) return { t: 'today', late: false };
  if (n === 1) return { t: 'tomorrow', late: false };
  if (n === -1) return { t: 'yesterday', late: true };
  if (n < 0) return { t: `${-n} days late`, late: true };
  if (n < 7) return { t: fmt(due, { weekday: 'short' }), late: false };
  return { t: fmt(due, { day: 'numeric', month: 'short' }), late: false };
}
const REPEATS = { daily: 'daily', weekdays: 'on weekdays', weekly: 'weekly', biweekly: 'every 2 weeks', monthly: 'monthly' };
function nextDue(due, rep) {
  const month = (s) => { const d = parse(s), day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + 1); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return iso(d); };
  const step = (s) => rep === 'daily' ? addDays(s, 1) : rep === 'weekdays' ? addDays(s, dow(s) === 4 ? 3 : dow(s) === 5 ? 2 : 1)
    : rep === 'biweekly' ? addDays(s, 14) : rep === 'monthly' ? month(s) : addDays(s, 7);
  const t = today(); let n = step(due || t);
  for (let i = 0; n <= t && i < 2000; i++) n = step(n); // skip past dates so a late task doesn't come back already overdue
  return n;
}
function toggleTodo(id) {
  const t = items[id], d = t.data, done = !d.done;
  if (REPEATS[d.repeat]) { // ticking a repeating task off creates the next one; un-ticking takes it back
    const next = nextDue(d.due, d.repeat), root = d.root || id, nid = `${root}@${next}`, stamp = new Date().toISOString();
    if (!done) { if (items[nid] && !items[nid].data.done) items[nid] = { ...items[nid], deleted: true, updated_at: stamp, dirty: true }; }
    else if (!items[nid] || items[nid].deleted) items[nid] = { id: nid, kind: 'todo', deleted: false, updated_at: new Date().toISOString(), dirty: true,
      data: { title: d.title, due: next, priority: !!d.priority, repeat: d.repeat, root, done: false, doneAt: '' } };
  }
  put('todo', id, { ...d, done, doneAt: done ? today() : '' });
}
const openTodos = () => { const l = all('todo').filter((t) => !t.data.done); return sortMode('todo') !== 'due' ? ordered('todo', l, (t) => t.data.title) : l.sort((a, b) =>
  (a.data.due || '9999').localeCompare(b.data.due || '9999') || (b.data.priority ? 1 : 0) - (a.data.priority ? 1 : 0) || a.updated_at.localeCompare(b.updated_at)); };
const todoRow = (t, extra = '') => {
  const d = dueText(t.data.due);
  return `<div class="row ${t.data.done ? 'done' : ''}">
    <button class="tick ${t.data.done ? 'on' : ''}" data-a="todo" data-id="${t.id}" aria-label="${t.data.done ? 'Mark not done' : 'Mark done'}"></button>
    <button class="txt" data-a="edit" data-kind="todo" data-id="${t.id}">${t.data.priority ? '<span class="flag">!</span>' : ''}${esc(t.data.title)}${REPEATS[t.data.repeat] && !t.data.done ? ` <span class="rep">↻ ${REPEATS[t.data.repeat]}</span>` : ''}</button>
    ${d.t && !t.data.done ? `<span class="due ${d.late ? 'late' : ''}">${d.t}</span>` : ''}${extra}</div>`;
};

// ---------- render ----------
let weekOffset = 0;
function render() {
  const t = today();
  document.body.classList.toggle('week', weekOpen() && !!cal);
  $('#weekday').textContent = fmt(t, { weekday: 'long' });
  $('#date').textContent = fmt(t, { day: 'numeric', month: 'long' });
  document.querySelectorAll('.sortbtn').forEach((b) => { b.textContent = '⇅ ' + SORT_LABEL[sortMode(b.dataset.k)]; b.title = 'Change the order of this list'; });
  // Each part is drawn on its own, so one part that fails can never blank the others.
  const part = (name, fn) => { try { fn(); } catch (err) { console.error(name, err); const el = $(`#${name}-body`); if (el) el.innerHTML = `<p class="empty">This part could not be shown: ${esc(err?.message || err)}</p>`; } };
  part('today', () => renderToday(t)); part('habits', () => renderHabits(t)); part('todos', renderTodos); part('goals', renderGoals);
  part('books', () => renderBooks(t)); part('stats', () => renderStats(t)); part('chrome', renderChrome);
  if (!document.activeElement?.dataset?.sess) part('train', () => renderTrain(t)); // don't redraw under a note that is being typed
  part('copies', syncCopies);
}

function renderTrain(t) {
  const ps = programs();
  if (!ps.length) { $('#train-body').innerHTML = `<p class="empty">No programs yet. Add one per injury or workout, list its exercises, and tick it off like a habit.</p>`; return; }
  $('#train-body').innerHTML = ps.map((h) => {
    const ex = h.data.exercises || [], s = sess(h.id, t), open = isOpen(h.id), st = streak(h), n = ex.filter((x) => s.done.includes(x.id)).length;
    const log = all('sess').filter((x) => x.data.habit === h.id && x.data.note && x.data.date < t).sort((a, b) => b.data.date.localeCompare(a.data.date)).slice(0, 10);
    return `<div class="goal prog">
      <div class="goal-top">
        <button class="tick ${isDone(h.id, t) ? 'on' : ''}" style="--c:${esc(h.data.color)}" data-a="check" data-h="${h.id}" data-d="${t}" aria-label="Mark ${esc(h.data.name)} done today"></button>
        <button class="fold" data-a="fold" data-id="${h.id}" aria-expanded="${open}"><i>${open ? '▾' : '▸'}</i><h3>${esc(h.data.name)}</h3></button>
        ${ex.length ? `<span>${n}/${ex.length} today</span>` : ''}
        <button class="edit" data-a="edit" data-kind="program" data-id="${h.id}" aria-label="Edit program ${esc(h.data.name)}">✎ Edit</button></div>
      <p class="psub">${isWeekly(h) ? `${label(h)} · ${weekCount(h, t)}/${h.data.times} this week` : label(h)} · ${st ? `<em>${st} day streak</em>` : 'no streak yet'}</p>
      ${!open ? '' : `${h.data.notes ? `<p class="pnote">${esc(h.data.notes)}</p>` : ''}
        ${ex.length ? ex.map((x) => `<div class="row ${s.done.includes(x.id) ? 'done' : ''}">
          <button class="tick ${s.done.includes(x.id) ? 'on' : ''}" style="--c:${esc(h.data.color)}" data-a="ex" data-h="${h.id}" data-x="${esc(x.id)}" aria-label="Toggle ${esc(x.name)}"></button>
          <span class="txt"><b>${esc(x.name)}</b>${exLine(x) ? `<small>${esc(exLine(x))}</small>` : ''}${x.note ? `<small>${esc(x.note)}</small>` : ''}</span></div>`).join('') : `<p class="empty">No exercises yet. Add them with Edit.</p>`}
        <label class="field daynote"><span>Note for today</span><input data-sess="${h.id}" value="${esc(s.note)}" maxlength="300" placeholder="How did it feel? Pain, weight used, changes…"></label>
        ${log.length ? `<details><summary>Earlier notes (${log.length})</summary>${log.map((l) => `<p class="lognote"><time>${fmt(l.data.date, { day: 'numeric', month: 'short' })}</time>${esc(l.data.note)}</p>`).join('')}</details>` : ''}`}
    </div>`;
  }).join('');
}

function renderToday(t) {
  const hs = habits().filter((h) => dueToday(h, t));
  const list = hs.concat(habits().filter((h) => isWeekly(h) && !hs.includes(h) && weekCount(h, t) < h.data.times));
  const done = hs.filter((h) => isDone(h.id, t)).length;
  const C = 2 * Math.PI * 40, frac = hs.length ? done / hs.length : 0;
  const todos = openTodos(), dueNow = todos.filter((x) => x.data.due && x.data.due <= t);
  const msg = !hs.length ? 'No habits planned today' : done === hs.length ? 'All habits done.' : `${hs.length - done} habit${hs.length - done > 1 ? 's' : ''} to go`;
  $('#today-body').innerHTML = `
    <div class="hero">
      <svg class="ring" viewBox="0 0 100 100" role="img" aria-label="${done} of ${hs.length} habits done today">
        <circle class="bg" cx="50" cy="50" r="40"/><circle class="fg" cx="50" cy="50" r="40" transform="rotate(-90 50 50)"
          stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}"/>
        <text x="50" y="58" text-anchor="middle">${done}/${hs.length}</text></svg>
      <div><p class="big">${msg}</p>
        <p class="sub">${dueNow.length ? `${dueNow.length} task${dueNow.length > 1 ? 's' : ''} due` : 'Nothing due'} · ${todos.length} open</p></div>
    </div>
    <div class="water"><div class="water-top"><span class="label">Water</span><b>${litres(waterOn(t))}</b><span>of ${litres(waterPrefs().goal)}</span>
        <button class="edit" data-a="edit" data-kind="water" aria-label="Water settings">✎</button></div>
      <div class="bar"><i style="width:${Math.min(100, (waterOn(t) / waterPrefs().goal) * 100)}%;--c:${waterOn(t) >= waterPrefs().goal ? 'var(--ok)' : '#4a90c9'}"></i></div>
      <div class="water-btns"><button data-a="water" data-n="${waterPrefs().glass}">+ glass <small>${waterPrefs().glass} ml</small></button><button data-a="water" data-n="500">+ 500 ml</button>
        <button data-a="water" data-n="${-waterPrefs().glass}" aria-label="Take one glass off" ${waterOn(t) ? '' : 'disabled'}>−</button></div></div>
    <div class="mobile-only">
      ${list.length ? `<div class="label">Today's habits</div>` + list.map((h) => `<div class="row">
        <button class="tick ${isDone(h.id, t) ? 'on' : ''}" style="--c:${esc(h.data.color)}" data-a="check" data-h="${h.id}" data-d="${t}" aria-label="Toggle ${esc(h.data.name)}"></button>
        <span class="txt">${esc(h.data.name)}</span><span class="due">${isWeekly(h) ? `${weekCount(h, t)}/${h.data.times} this week` : streak(h) ? streak(h) + ' day streak' : ''}</span></div>`).join('') : ''}
      ${dueNow.length ? `<div class="label">Due</div>` + dueNow.map((x) => todoRow(x)).join('') : ''}
    </div>
    <div class="label agenda-head"><span>Agenda</span>${user ? `<button data-a="edit" data-kind="event">+ Event</button>` : ''}${cal ? `<button data-a="agenda" aria-expanded="${weekOpen()}">${weekOpen() ? 'Just today ▴' : 'Show 7 days ▾'}</button>` : ''}</div>${agendaHtml(t)}`;
}

function renderHabits(t) {
  const start = addDays(monday(t), weekOffset * 7), days = [...Array(7)].map((_, i) => addDays(start, i));
  $('#week-label').textContent = weekOffset === 0 ? 'This week' : `${fmt(days[0], { day: 'numeric', month: 'short' })} – ${fmt(days[6], { day: 'numeric', month: 'short' })}`;
  const hs = habits();
  if (!hs.length) { $('#habits-body').innerHTML = `<p class="empty">No habits yet. Add one and tick it off each day you do it.</p>`; return; }
  $('#habits-body').innerHTML = `<div class="grid"><span></span>${days.map((d, i) => `<span class="dh ${d === t ? 'now' : ''}">${DAYS[i]}<b>${parse(d).getDate()}</b></span>`).join('')}
    ${hs.map((h) => { const s = streak(h); return `
      <div class="hwrap"><button class="hname" data-a="edit" data-kind="habit" data-id="${h.id}"><b>${esc(h.data.name)}</b>
        <small>${isWeekly(h) ? `${weekCount(h, days[0])}/${h.data.times} ${weekOffset === 0 ? 'this week' : 'that week'}` : label(h)} · ${s ? `<em>${s} ${unit(h)} streak</em>` : 'no streak yet'}</small></button>${mv('habit', h.id)}</div>
      ${days.map((d) => planned(h, d)
        ? `<button class="cell ${isDone(h.id, d) ? 'on' : ''}" style="--c:${esc(h.data.color)}" data-a="check" data-h="${h.id}" data-d="${d}" ${d > t ? 'disabled' : ''}
            aria-pressed="${isDone(h.id, d)}" aria-label="${esc(h.data.name)}, ${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}"></button>`
        : `<button class="cell off" disabled aria-hidden="true" tabindex="-1"></button>`).join('')}`; }).join('')}</div>`;
}

function renderTodos() {
  const open = openTodos();
  const done = all('todo').filter((x) => x.data.done).sort((a, b) => (b.data.doneAt || '').localeCompare(a.data.doneAt || '') || b.updated_at.localeCompare(a.updated_at));
  $('#todos-body').innerHTML = (open.length ? open.map((x) => todoRow(x, mv('todo', x.id))).join('') : `<p class="empty">Nothing open. Add a task above.</p>`) +
    (done.length ? `<details><summary>Done (${done.length})</summary>${done.slice(0, 30).map((x) => todoRow(x)).join('')}</details>` : '');
}

function renderGoals() {
  const gs = goals();
  if (!gs.length) { $('#goals-body').innerHTML = `<p class="empty">No goals yet. Add one with a deadline and a few milestones.</p>`; return; }
  $('#goals-body').innerHTML = gs.map((g) => {
    const p = goalPct(g), d = dueText(g.data.due), ms = g.data.milestones || [], open = isOpen(g.id);
    return `<div class="goal ${p >= 100 ? 'done' : ''}">
      <div class="goal-top"><button class="fold" data-a="fold" data-id="${g.id}" aria-expanded="${open}"><i>${open ? '▾' : '▸'}</i><h3>${esc(g.data.title)}</h3></button>
        <span>${ms.length ? `${ms.filter((m) => m.done).length}/${ms.length}` : p + '%'}</span>
        ${d.t ? `<span class="${d.late && p < 100 ? 'late' : ''}">${p >= 100 ? 'done' : d.t}</span>` : ''}${mv('goal', g.id)}
        <button class="edit" data-a="edit" data-kind="goal" data-id="${g.id}" aria-label="Edit goal ${esc(g.data.title)}">✎ Edit</button></div>
      <div class="bar"><i style="width:${p}%;${p >= 100 ? '--c:var(--ok)' : ''}"></i></div>
      ${!open ? '' : ms.length ? ms.map((m) => `<div class="row ${m.done ? 'done' : ''}">
          <button class="tick ${m.done ? 'on' : ''}" data-a="ms" data-id="${g.id}" data-m="${m.id}" aria-label="Toggle milestone"></button><span class="txt">${esc(m.text)}</span></div>`).join('')
        : `<label class="goal-pct"><input type="range" min="0" max="100" step="5" value="${p}" data-goal="${g.id}" aria-label="Progress"><span>${p}%</span></label>`}
    </div>`;
  }).join('');
}

function renderStats(t) {
  const hs = habits(), w = rate(addDays(t, -6), t), m = rate(addDays(t, -29), t);
  const best = hs.reduce((n, h) => Math.max(n, streak(h)), 0);
  const first = addDays(monday(t), -15 * 7);
  let heat = '';
  for (let d = first; d <= addDays(monday(t), 6); d = addDays(d, 1)) {
    if (d > t) { heat += '<i class="none"></i>'; continue; }
    const r = dayRate(d), l = !r.total || !r.done ? 0 : r.pct < 50 ? 1 : r.pct < 100 ? 2 : 3;
    heat += `<i data-l="${l}" title="${fmt(d, { day: 'numeric', month: 'short' })}: ${r.done}/${r.total}"></i>`;
  }
  const weeks = [...Array(8)].map((_, i) => addDays(monday(t), -(7 - i) * 7));
  const perWeek = weeks.map((ws) => all('todo').filter((x) => x.data.done && x.data.doneAt >= ws && x.data.doneAt <= addDays(ws, 6)).length);
  const max = Math.max(1, ...perWeek);
  const pc = (r) => (r.pct === null ? '–' : r.pct + '%');
  const wdays = [...Array(7)].map((_, i) => addDays(t, i - 6)), wmax = Math.max(waterPrefs().goal, ...wdays.map(waterOn));
  $('#stats-body').innerHTML = `<div class="stats">
    <div class="nums">
      <div class="stat"><b>${pc(w)}</b><span>habits, last 7 days</span></div>
      <div class="stat"><b>${pc(m)}</b><span>habits, last 30 days</span></div>
      <div class="stat"><b>${best}</b><span>longest current streak</span></div>
      <div class="stat"><b>${perWeek[7]}</b><span>tasks done this week</span></div>
      <div class="stat"><b>${litres(Math.round(wdays.reduce((n, d) => n + waterOn(d), 0) / 7))}</b><span>water a day, last 7 days</span></div>
      <div class="stat"><b>${all('book').filter((b) => b.data.status === 'read' && (b.data.finished || '').startsWith(t.slice(0, 4))).length}</b><span>books read this year</span></div>
    </div>
    <div><div class="label">Last 16 weeks</div><div class="heat">${heat}</div></div>
    <div><div class="label">Tasks done per week</div><div class="cols">${perWeek.map((n, i) => `<div>${n || ''}<i style="height:${(n / max) * 70}%"></i>${fmt(weeks[i], { day: 'numeric', month: 'numeric' })}</div>`).join('')}</div></div>
    <div><div class="label">Water, last 7 days</div><div class="cols">${wdays.map((d) => `<div>${waterOn(d) ? (waterOn(d) / 1000).toFixed(1) : ''}<i style="height:${(waterOn(d) / wmax) * 70}%;background:${waterOn(d) >= waterPrefs().goal ? 'var(--ok)' : '#4a90c9'}"></i>${fmt(d, { weekday: 'short' })}</div>`).join('')}</div></div>
    <div class="per"><div class="label">Per habit</div>${hs.length ? `<div class="ptable">
      <div class="prow phead"><span>Habit</span><span>Last 30 days</span><span>Streak now</span><span>Longest</span><span>Times done</span></div>
      ${hs.map((h) => { const r = rate(addDays(t, -29), t, h), days = (n) => `${n} ${unit(h)}${n === 1 ? '' : 's'}`; return `<div class="prow">
        <span class="pname"><i style="background:${esc(h.data.color)}"></i><span>${esc(h.data.name)}<small>${label(h)}</small></span></span>
        <span class="pbar"><div class="bar"><i style="width:${r.pct || 0}%;--c:${esc(h.data.color)}"></i></div><em>${pc(r)}</em></span>
        <span data-l="Streak now">${days(streak(h))}</span><span data-l="Longest">${days(longest(h))}</span><span data-l="Times done">${totalDone(h)}</span></div>`; }).join('')}</div>` : '<p class="empty">No habits yet.</p>'}</div>
  </div>`;
}

// ---------- dialogs ----------
const dlg = $('#dlg'), form = $('#dlg-form');
let editing = null;
// Time of day as two lists (hours 00–23, minutes), so it is 24-hour on every device; a phone's own time picker follows the phone's language.
const two = (n) => String(n).padStart(2, '0');
function timePick(name, value, label, optional) {
  const [h, m] = /^\d\d:\d\d$/.test(value || '') ? value.split(':') : ['', '00'];
  const mins = [...new Set([...Array(12)].map((_, i) => two(i * 5)).concat(m))].sort();
  return `<div class="field"><span>${label}</span><div class="timepick">
    <select name="${name}_h" aria-label="${label}, hour">${optional ? `<option value="">Off</option>` : ''}${[...Array(24)].map((_, i) => `<option ${two(i) === h ? 'selected' : ''}>${two(i)}</option>`).join('')}</select><b>:</b>
    <select name="${name}_m" aria-label="${label}, minutes">${mins.map((x) => `<option ${x === m ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>`;
}
// A date as three lists in the order day-month-year, for the same reason. The chosen date is kept as YYYY-MM-DD in a hidden field.
function datePick(name, value, optional) {
  const [y, m, d] = /^\d{4}-\d\d-\d\d$/.test(value || '') ? value.split('-') : ['', '', ''], Y = new Date().getFullYear();
  const years = [...new Set([...Array(8)].map((_, i) => String(Y - 1 + i)).concat(y || []))].sort();
  const opts = (list, sel) => (optional ? '<option value="">–</option>' : '') + list.map((x) => `<option ${x === sel ? 'selected' : ''}>${x}</option>`).join('');
  return `<span class="datepick"><select data-p="d" aria-label="Day">${opts([...Array(31)].map((_, i) => two(i + 1)), d)}</select><b>-</b><select data-p="m" aria-label="Month">${opts([...Array(12)].map((_, i) => two(i + 1)), m)}</select><b>-</b><select data-p="y" aria-label="Year">${opts(years, y)}</select><input type="hidden" name="${name}" value="${y ? esc(value) : ''}"></span>`;
}
function setDate(pick, v) {
  const [y, m, d] = v ? v.split('-') : ['', '', ''], sel = (p) => pick.querySelector(`[data-p=${p}]`);
  if (y && ![...sel('y').options].some((o) => o.value === y)) sel('y').add(new Option(y));
  sel('d').value = d; sel('m').value = m; sel('y').value = y; pick.querySelector('input').value = v;
}
document.addEventListener('change', (e) => {
  const pick = e.target.closest?.('.datepick'); if (!pick || !e.target.dataset.p) return;
  if (!e.target.value) return setDate(pick, ''); // choosing "–" clears the whole date
  const get = (p) => pick.querySelector(`[data-p=${p}]`).value, t = today().split('-'), y = get('y') || t[0], m = get('m') || t[1]; // parts not chosen yet start at today
  setDate(pick, `${y}-${m}-${two(Math.min(Number(get('d') || t[2]), new Date(Number(y), Number(m), 0).getDate()))}`); // 31 February becomes the last day of February
});
const timeOf = (f, name) => (f.get(name + '_h') ? `${f.get(name + '_h')}:${f.get(name + '_m') || '00'}` : '');
const exRow = (x = {}) => `<div class="exrow" data-x="${esc(x.id || uid())}">
  <input class="xname" placeholder="Exercise" maxlength="80" value="${esc(x.name)}" aria-label="Exercise name"><button type="button" data-a="exdel" aria-label="Remove exercise">✕</button>
  <input class="xsets" placeholder="Sets" maxlength="12" value="${esc(x.sets)}" aria-label="Sets"><input class="xreps" placeholder="Reps" maxlength="20" value="${esc(x.reps)}" aria-label="Reps">
  <input class="xtime" placeholder="Time" maxlength="20" value="${esc(x.time)}" aria-label="Time"><button type="button" data-a="exup" aria-label="Move exercise up">▲</button>
  <input class="xnote" placeholder="Note: weight, band, tempo…" maxlength="200" value="${esc(x.note)}" aria-label="Note"></div>`;
function openDialog(kind, id) {
  const it = id ? items[id] : null, d = it?.data || {};
  if (kind === 'habit' && d.program) kind = 'program';
  editing = { kind, id };
  const often = `<div class="field"><span>How often</span><div class="picks seg"><label><input type="radio" name="mode" value="days" ${d.mode === 'week' ? '' : 'checked'}><span>On set days</span></label>
      <label><input type="radio" name="mode" value="week" ${d.mode === 'week' ? 'checked' : ''}><span>Times per week</span></label></div>
      <div class="picks" id="pick-days">${DAYS.map((l, i) => `<label><input type="checkbox" name="days" value="${i}" ${!d.days || d.days.includes(i) ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div><div class="picks" id="pick-times">${[1, 2, 3, 4, 5, 6, 7].map((n) => `<label><input type="radio" name="times" value="${n}" ${(d.times || 3) === n ? 'checked' : ''}><span>${n}×</span></label>`).join('')}</div>
      <p class="sched" id="sched"></p></div>`;
  const colour = `<div class="field"><span>Colour</span><div class="picks colors">${COLORS.map((c, i) => `<label><input type="radio" name="color" value="${c}" ${(d.color || COLORS[habits().length % COLORS.length]) === c ? 'checked' : ''} aria-label="Colour ${i + 1}"><span style="--c:${c}"></span></label>`).join('')}</div></div>`;
  const actions = `<div class="actions">${it ? `<button type="button" class="btn danger" data-a="delete">Delete</button>` : ''}<span class="sp"></span>
    <button type="button" class="btn ghost" data-a="close">Cancel</button><button class="btn">Save</button></div>`;
  if (kind === 'reminders') {
    const r = items.settings?.data || {};
    form.innerHTML = `<h3>Reminders</h3>
    <label class="check"><input type="checkbox" name="enabled" ${r.enabled ? 'checked' : ''}> Send me reminders</label>
    ${timePick('morning', r.morning ?? '08:00', 'Morning overview', true)}${timePick('evening', r.evening ?? '20:30', 'Evening check', true)}
    <p class="hint">Morning: today's habits and tasks. Evening: what's still open and which streaks are at risk. Nothing is sent when everything is done. Set a time to Off to skip it.</p>
    <div class="field"><span>This device</span><p class="hint" id="push-status">Checking…</p>
      <div class="daterow"><button type="button" class="btn ghost" data-a="pushon">Turn on notifications here</button><button type="button" class="btn ghost" data-a="pushtest">Send a test</button></div></div>
    <div class="actions"><span class="sp"></span><button type="button" class="btn ghost" data-a="close">Cancel</button><button class="btn">Save</button></div>`;
    pushStatus();
  }
  if (kind === 'habit') form.innerHTML = `<h3>${it ? 'Edit habit' : 'New habit'}</h3>
    <label class="field"><span>Name</span><input name="name" required maxlength="60" value="${esc(d.name)}" placeholder="e.g. Read 20 minutes"></label>
    ${often}${colour}${actions}`;
  if (kind === 'program') form.innerHTML = `<h3>${it ? 'Edit program' : 'New program'}</h3>
    <label class="field"><span>Name</span><input name="name" required maxlength="60" value="${esc(d.name)}" placeholder="e.g. Knee rehab"></label>
    <label class="field"><span>Notes (optional)</span><textarea name="notes" maxlength="2000" placeholder="What it is for, advice from your physio, what to avoid…">${esc(d.notes)}</textarea></label>
    ${often}
    <div class="field"><span>Exercises</span><div id="ex-list">${(d.exercises || []).map(exRow).join('')}</div><button type="button" class="btn ghost" data-a="exadd">+ Exercise</button></div>
    ${colour}${actions}`;
  const plain = `<div class="actions"><span class="sp"></span><button type="button" class="btn ghost" data-a="close">Cancel</button><button class="btn">Save</button></div>`;
  if (kind === 'water') form.innerHTML = `<h3>Water</h3>
    <label class="field"><span>Drunk today (ml)</span><input name="ml" type="number" min="0" max="20000" step="50" value="${waterOn(today())}"></label>
    <label class="field"><span>Daily goal (ml)</span><input name="goal" type="number" min="250" max="10000" step="50" value="${waterPrefs().goal}"></label>
    <label class="field"><span>Size of your glass or bottle (ml)</span><input name="glass" type="number" min="50" max="2000" step="10" value="${waterPrefs().glass}"></label>${plain}`;
  if (kind === 'books') { bulkRows = []; form.innerHTML = `<h3>Add a list of books</h3>
    <label class="field"><span>One book per line: Title; Author</span><textarea name="list" placeholder="Dune; Frank Herbert">${esc(id || '')}</textarea></label>
    <button type="button" class="btn ghost" data-a="bulkread">Read the list</button><div id="bulk-rows"></div>
    <div class="actions"><span class="sp"></span><button type="button" class="btn ghost" data-a="close">Cancel</button><button class="btn" id="bulk-save" disabled>Add</button></div>`;
    editing = { kind, id: null }; if (id) readBookList(); }
  if (kind === 'book') form.innerHTML = `<h3>${it ? 'Edit book' : 'New book'}</h3>${it ? '' : '<p class="hint"><button type="button" class="link" data-a="edit" data-kind="books">Add a whole list at once instead</button></p>'}
    <label class="field"><span>Title</span><input name="title" required maxlength="160" value="${esc(d.title)}"></label>
    <label class="field"><span>Author (optional)</span><input name="author" maxlength="120" value="${esc(d.author)}"></label>
    <div class="field"><button type="button" class="btn ghost" data-a="booklook">Find the cover</button><div id="book-results"></div></div>
    <label class="field"><span>Shelf</span><select name="status">${Object.entries(SHELVES).map(([k, v]) => `<option value="${k}" ${(d.status || 'reading') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="field"><span>Rating</span><select name="rating"><option value="0">No rating</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${d.rating === n ? 'selected' : ''}>${'★'.repeat(n)}</option>`).join('')}</select></label>
    <div class="field"><span>Synopsis</span><textarea name="synopsis" maxlength="3000" placeholder="Looked up automatically when you save. You can also type or change it.">${esc(d.synopsis)}</textarea>
      <button type="button" class="btn ghost" data-a="booksyn">Look up the synopsis</button> <span id="syn-status" class="hint"></span></div>
    <label class="field"><span>Notes (optional)</span><textarea name="notes" maxlength="4000">${esc(d.notes)}</textarea></label>
    <label class="field"><span>Cover image link (filled in by Find the cover)</span><input name="cover" type="url" maxlength="400" value="${esc(d.cover)}" placeholder="https://…"></label>${actions}`;
  if (kind === 'event') { const now = new Date(), hh = (n) => String(n % 24).padStart(2, '0') + ':00', s = eventSeed || {}; eventSeed = null;
    form.innerHTML = `<h3>New calendar event</h3>
    <label class="field"><span>Title</span><input name="title" required maxlength="200" value="${esc(s.title)}"></label>
    <div class="field"><span>Date</span>${datePick('date', s.date || today())}</div>
    <label class="check"><input type="checkbox" name="allday"> All day</label>
    <div class="daterow" id="ev-times">${timePick('start', hh(now.getHours() + 1), 'From')}${timePick('end', hh(now.getHours() + 2), 'Until')}</div>
    <p class="hint" id="ev-status">Goes into your main Google Calendar.</p>
    <div class="actions"><span class="sp"></span><button type="button" class="btn ghost" data-a="close">Cancel</button><button class="btn">Add to calendar</button></div>`; }
  if (kind === 'todo') form.innerHTML = `<h3>Edit task</h3>
    <label class="field"><span>Task</span><input name="title" required maxlength="200" value="${esc(d.title)}"></label>
    <div class="field"><span>Due date (optional)</span><div class="daterow">${datePick('due', d.due, true)}<button type="button" class="btn ghost" data-a="cleardate">No date</button></div></div>
    <label class="field"><span>Repeat</span><select name="repeat"><option value="">Doesn't repeat</option>${Object.entries(REPEATS).map(([k, v]) => `<option value="${k}" ${d.repeat === k ? 'selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('')}</select></label>
    <label class="check"><input type="checkbox" name="priority" ${d.priority ? 'checked' : ''}> Important</label>
    ${user ? `<p><button type="button" class="btn ghost" data-a="toevent">Put in Google Calendar…</button></p>` : ''}${actions}`;
  if (kind === 'goal') form.innerHTML = `<h3>${it ? 'Edit goal' : 'New goal'}</h3>
    <label class="field"><span>Goal</span><input name="title" required maxlength="120" value="${esc(d.title)}" placeholder="e.g. Run 10 km"></label>
    <div class="field"><span>Target date (optional)</span><div class="daterow">${datePick('due', d.due, true)}<button type="button" class="btn ghost" data-a="cleardate">No date</button></div></div>
    <label class="field"><span>Milestones, one per line (optional)</span><textarea name="ms" placeholder="Leave empty to set progress with a slider">${esc((d.milestones || []).map((m) => m.text).join('\n'))}</textarea></label>${actions}`;
  showSched();
  if (!dlg.open) dlg.showModal();
}
function showSched() {
  const el = $('#sched'); if (!el) return;
  const week = form.elements.mode.value === 'week';
  $('#pick-days').hidden = week; $('#pick-times').hidden = !week;
  const days = [...form.querySelectorAll('[name=days]:checked')].map((i) => Number(i.value));
  el.textContent = week ? `${form.elements.times.value}× a week, on whichever days you like` : days.length ? schedule(days) : 'Pick at least one day';
}
form.addEventListener('change', () => { showSched(); if ($('#ev-times')) $('#ev-times').hidden = form.elements.allday.checked; });
form.addEventListener('submit', (e) => {
  const f = new FormData(form), { kind, id } = editing, old = id ? items[id].data : {};
  if (kind === 'event') { e.preventDefault(); createEvent(); return; } // stays open until Google has answered
  if (kind === 'reminders') {
    put('settings', 'settings', { enabled: !!f.get('enabled'), morning: timeOf(f, 'morning'), evening: timeOf(f, 'evening'), tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
  } else if (kind === 'water') {
    const num = (k, lo, hi, def) => Math.min(hi, Math.max(lo, Math.round(Number(f.get(k))) || def)), p = items.prefs?.data || {};
    items.prefs = { id: 'prefs', kind: 'prefs', deleted: false, dirty: true, updated_at: new Date().toISOString(), data: { ...p, water: { goal: num('goal', 250, 10000, 2000), glass: num('glass', 50, 2000, 250) } } };
    put('water', 'water:' + today(), { date: today(), ml: Math.min(20000, Math.max(0, Math.round(Number(f.get('ml'))) || 0)) });
  } else if (kind === 'books') {
    bulkRows.forEach((r, i) => { if (r.dup || !f.get('st' + i)) return; const status = SHELVES[f.get('st' + i)] ? f.get('st' + i) : 'want';
      put('book', 'book:' + uid(), { title: r.title, author: r.author, status, finished: '', rating: Number(f.get('rt' + i)) || 0, synopsis: '', notes: '', cover: '', added: today() }); });
    fillAllSynopses();
  } else if (kind === 'book') {
    const status = SHELVES[f.get('status')] ? f.get('status') : 'reading', cover = f.get('cover').trim();
    const bid = id || 'book:' + uid();
    put('book', bid, { ...old, title: f.get('title').trim(), author: f.get('author').trim(), status, finished: status === 'read' ? old.finished || today() : '', // kept unseen, for the yearly count and "Newest first"
     
      rating: Number(f.get('rating')) || 0, synopsis: f.get('synopsis').trim(), notes: f.get('notes').trim(), cover: /^https:\/\//.test(cover) ? cover : '', added: old.added || today() });
    fillSynopsis(bid);
  } else if (kind === 'habit') {
    const days = f.getAll('days').map(Number);
    put('habit', id || 'habit:' + uid(), { ...old, name: f.get('name').trim(), days: days.length ? days : [0, 1, 2, 3, 4, 5, 6], color: f.get('color') || COLORS[0],
      mode: f.get('mode') === 'week' ? 'week' : 'days', times: Number(f.get('times')) || 3, created: old.created || today() });
  } else if (kind === 'program') {
    const days = f.getAll('days').map(Number), v = (r, c) => r.querySelector(c).value.trim();
    const exercises = [...form.querySelectorAll('.exrow')].map((r) => ({ id: r.dataset.x, name: v(r, '.xname'), sets: v(r, '.xsets'), reps: v(r, '.xreps'), time: v(r, '.xtime'), note: v(r, '.xnote') })).filter((x) => x.name);
    const pid = id || 'habit:' + uid();
    put('habit', pid, { ...old, program: true, name: f.get('name').trim(), notes: f.get('notes').trim(), exercises, days: days.length ? days : [0, 1, 2, 3, 4, 5, 6],
      color: f.get('color') || COLORS[0], mode: f.get('mode') === 'week' ? 'week' : 'days', times: Number(f.get('times')) || 3, created: old.created || today() });
    if (!id) fold(pid); // a new program starts unfolded
  } else if (kind === 'todo') {
    put('todo', id, { ...old, title: f.get('title').trim(), due: f.get('due') || '', priority: !!f.get('priority'), repeat: f.get('repeat') || '' });
  } else if (kind === 'goal') {
    const prev = old.milestones || [];
    const milestones = f.get('ms').split('\n').map((s) => s.trim()).filter(Boolean).map((text) => prev.find((m) => m.text === text) || { id: uid(), text, done: false });
    put('goal', id || 'goal:' + uid(), { ...old, title: f.get('title').trim(), due: f.get('due') || '', percent: old.percent || 0, milestones });
  }
});

// ---------- events ----------
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]'); if (!el) return;
  const a = el.dataset.a, id = el.dataset.id;
  if (a === 'tab') setTab(el.dataset.t);
  else if (a === 'sort') { const k = el.dataset.k, p = items.prefs?.data || {}; put('prefs', 'prefs', { ...p, sort: { ...p.sort, [k]: SORTS[k][(SORTS[k].indexOf(sortMode(k)) + 1) % SORTS[k].length] } }); }
  else if (a === 'move') move(el.dataset.k, id, Number(el.dataset.n));
  else if (a === 'fold') fold(id);
  else if (a === 'water') addWater(Number(el.dataset.n));
  else if (a === 'evdel') deleteEvent(el.dataset.cal, id);
  else if (a === 'toevent') { eventSeed = { title: form.elements.title.value.trim(), date: form.elements.due.value }; openDialog('event'); }
  else if (a === 'booklook') lookupBook();
  else if (a === 'bulkread') readBookList();
  else if (a === 'booksyn') { const st = $('#syn-status'), ti = form.elements.title.value.trim(); if (!ti) { st.textContent = 'Type a title first.'; return; } st.textContent = 'Searching…';
    findSynopsis(ti, form.elements.author.value.trim()).then((s) => { if (!$('#syn-status')) return; if (s) form.elements.synopsis.value = s; $('#syn-status').textContent = s ? 'Found.' : 'No synopsis found for this title.'; }); }
  else if (a === 'bookpick') { form.elements.title.value = el.dataset.t; if (el.dataset.au) form.elements.author.value = el.dataset.au; form.elements.cover.value = el.dataset.c; $('#book-results').innerHTML = el.dataset.c ? 'Cover added.' : 'This edition has no cover; a plain one is used.'; }
  else if (a === 'ex') toggleEx(el.dataset.h, el.dataset.x);
  else if (a === 'exadd') { $('#ex-list').insertAdjacentHTML('beforeend', exRow()); $('#ex-list').lastElementChild.querySelector('.xname').focus(); }
  else if (a === 'exdel') el.closest('.exrow').remove();
  else if (a === 'exup') { const r = el.closest('.exrow'); if (r.previousElementSibling) r.parentNode.insertBefore(r, r.previousElementSibling); }
  else if (a === 'week') { weekOffset = Math.min(0, weekOffset + Number(el.dataset.n)); render(); }
  else if (a === 'check') toggleCheck(el.dataset.h, el.dataset.d);
  else if (a === 'edit') openDialog(el.dataset.kind, id);
  else if (a === 'close') dlg.close();
  else if (a === 'delete') { if (confirm('Delete this for good?')) { const it = items[editing.id]; dlg.close(); put(it.kind, it.id, it.data, true); } }
  else if (a === 'todo') toggleTodo(id);
  else if (a === 'ms') { const g = items[id]; put('goal', id, { ...g.data, milestones: g.data.milestones.map((m) => (m.id === el.dataset.m ? { ...m, done: !m.done } : m)) }); }
  else if (a === 'agenda') { localStorage.setItem('tally.week', weekOpen() ? '0' : '1'); render(); }
  else if (a === 'duetoggle') { const p = $('#quick-due'); p.hidden = !p.hidden; setDate(p.firstElementChild, p.hidden ? '' : today()); el.textContent = p.hidden ? '+ date' : 'no date'; }
  else if (a === 'cleardate') setDate(form.querySelector('.datepick'), '');
  else if (a === 'pushon') enablePush();
  else if (a === 'pushtest') testPush();
  else if (a === 'signin') signIn();
  else if (a === 'signout') signOut();
  else if (a === 'sync') sync();
});
document.addEventListener('input', (e) => { if (e.target.dataset.goal) e.target.nextElementSibling.textContent = e.target.value + '%'; });
document.addEventListener('change', (e) => {
  const g = items[e.target.dataset.goal]; if (g) put('goal', g.id, { ...g.data, percent: Number(e.target.value) });
  const h = e.target.dataset.sess; if (h) { e.target.blur(); put('sess', sessId(h, today()), { ...sess(h, today()), note: e.target.value.trim() }); }
});
// Phone: the sections sit side by side in one row that scrolls sideways and snaps per section, so a swipe
// follows the finger like turning a page. The tab bar scrolls to a section and follows whichever one is in view.
const TABS = ['today', 'habits', 'train', 'todos', 'goals', 'books', 'stats'];
const pager = $('main'), phone = matchMedia('(max-width: 760px)');
// To go round in a circle there is a copy of the last section before the first one and a copy of the first after
// the last. Swiping onto a copy shows the same content; once the swipe has come to rest the row jumps, unseen, to the real one.
const COPIES = { 'copy-stats': 'stats', 'copy-today': 'today' };
pager.insertAdjacentHTML('afterbegin', '<section class="panel copy" id="copy-stats" inert aria-hidden="true"></section>');
pager.insertAdjacentHTML('beforeend', '<section class="panel copy" id="copy-today" inert aria-hidden="true"></section>');
const PAGES = ['copy-stats', ...TABS, 'copy-today'];
function syncCopies() {
  if (!phone.matches) return;
  for (const [c, t] of Object.entries(COPIES)) { const el = document.getElementById(c); el.innerHTML = document.getElementById(t).innerHTML; el.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id')); }
}
const pageLeft = (t) => document.getElementById(t).offsetLeft - pager.offsetLeft - 12;
const nearest = () => PAGES.reduce((best, x) => (Math.abs(pageLeft(x) - pager.scrollLeft) < Math.abs(pageLeft(best) - pager.scrollLeft) ? x : best));
function setTab(t) { // a tapped tab jumps straight there; swiping is the browser's own sideways scrolling
  if (!TABS.includes(t)) t = 'today';
  document.body.dataset.tab = t; localStorage.setItem('tally.tab', t);
  if (phone.matches) pager.scrollTo({ left: pageLeft(t), behavior: 'instant' });
}
let rest = null;
function settled() {
  const p = nearest(), real = COPIES[p];
  if (!phone.matches || !real || Math.abs(pageLeft(p) - pager.scrollLeft) > 3) return;
  document.getElementById(real).scrollTop = 0; pager.scrollTo({ left: pageLeft(real), behavior: 'instant' });
}
pager.addEventListener('scroll', () => {
  if (!phone.matches) return;
  const p = nearest(), t = COPIES[p] || p;
  if (t !== document.body.dataset.tab) { document.body.dataset.tab = t; localStorage.setItem('tally.tab', t); }
  clearTimeout(rest); rest = setTimeout(settled, 120);
}, { passive: true });
pager.addEventListener('scrollend', settled);
addEventListener('resize', () => setTab(document.body.dataset.tab));
$('#todo-add').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(e.target), title = f.get('title').trim(); if (!title) return;
  put('todo', 'todo:' + uid(), { title, due: f.get('due') || '', priority: false, done: false, doneAt: '' });
  e.target.reset(); $('#quick-due').hidden = true; setDate($('#quick-due').firstElementChild, ''); e.target.querySelector('.datebtn').textContent = '+ date'; e.target.elements.title.focus();
});

// ---------- sync (Supabase) ----------
let sb = null, user = null, status = 'local', busy = false, timer = null;
const configured = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
function renderChrome() {
  const s = !configured ? `<span class="chip">This device only</span>`
    : !user ? (status === 'offline' ? `<span class="chip err">Offline</span>` : `<button class="chip" data-a="signin">Sign in to sync</button>`)
    : status === 'syncing' ? `<span class="chip busy">Syncing…</span>`
    : status === 'error' ? `<button class="chip err" data-a="sync">Sync failed, retry</button>`
    : `<span class="chip ok">Synced</span>`;
  const bell = user && cfg.remindFunction ? `<button class="bell ${items.settings?.data.enabled ? 'on' : ''}" data-a="edit" data-kind="reminders" aria-label="Reminders">🔔</button>` : '';
  if ($('#sync').innerHTML !== bell + s) $('#sync').innerHTML = bell + s;
  $('#foot').innerHTML = user ? `Signed in as ${esc(user.email)} · <button data-a="signout">Sign out</button>`
    : configured ? '' : `Saved in this browser only. Follow the README to turn on sync and the calendar.`;
}
async function initSync() {
  if (!configured || sb) return;
  try {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  } catch { status = 'offline'; renderChrome(); return; }
  status = 'ready';
  sb.auth.onAuthStateChange((_ev, session) => {
    user = session?.user || null;
    if (session?.provider_token) localStorage.setItem('tally.gtoken', session.provider_token);
    setTimeout(() => { render(); if (user) { sync(); loadCalendar(); } }, 0);
  });
}
const signIn = () => sb?.auth.signInWithOAuth({ provider: 'google', options: {
  scopes: 'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events', redirectTo: location.origin + location.pathname } });
async function signOut() { await sb?.auth.signOut(); localStorage.removeItem('tally.gtoken'); localStorage.removeItem('tally.cal'); cal = null; render(); }
function queueSync() { clearTimeout(timer); timer = setTimeout(sync, 800); }
async function sync() {
  if (!sb || !user || busy) return;
  busy = true; status = 'syncing'; renderChrome();
  try {
    const key = 'tally.since:' + user.id, since = localStorage.getItem(key) || '1970-01-01T00:00:00Z';
    let newest = since, changed = false;
    for (let from = 0; ; from += 1000) { // pull what changed elsewhere
      const { data, error } = await sb.from('items').select('id,kind,data,deleted,updated_at,server_ts').gt('server_ts', since).order('server_ts').range(from, from + 999);
      if (error) throw error;
      for (const r of data) {
        const l = items[r.id], rt = Date.parse(r.updated_at), lt = l ? Date.parse(l.updated_at) : -1;
        if (rt > lt || (rt === lt && l.dirty)) { items[r.id] = { id: r.id, kind: r.kind, data: r.data, deleted: r.deleted, updated_at: l && rt === lt ? l.updated_at : r.updated_at, dirty: false }; changed = true; }
        if (Date.parse(r.server_ts) > Date.parse(newest)) newest = r.server_ts;
      }
      if (data.length < 1000) break;
    }
    const dirty = Object.values(items).filter((i) => i.dirty); // push what changed here
    for (let i = 0; i < dirty.length; i += 500) {
      const batch = dirty.slice(i, i + 500);
      const { error } = await sb.from('items').upsert(batch.map(({ id, kind, data, deleted, updated_at }) => ({ user_id: user.id, id, kind, data, deleted, updated_at })), { onConflict: 'user_id,id' });
      if (error) throw error;
      for (const b of batch) if (items[b.id]?.updated_at === b.updated_at) items[b.id].dirty = false;
    }
    localStorage.setItem(key, newest); persist(); status = 'ready';
    if (changed) render();
  } catch (err) { console.warn('sync failed', err); status = navigator.onLine ? 'error' : 'ready'; }
  busy = false; renderChrome();
  if (status === 'ready' && Object.values(items).some((i) => i.dirty) && navigator.onLine) queueSync();
}

// ---------- reminders (web push) ----------
// The server sends reminders; each phone or laptop that should show them registers itself here.
const remindUrl = () => `${cfg.supabaseUrl}/functions/v1/${cfg.remindFunction}`;
const say = (t) => { const el = $('#push-status'); if (el) el.textContent = t; };
const swReady = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('The app is not fully installed in this browser yet. Close it, open it again and retry.')), 6000))]);
async function pushStatus() {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return say('This browser cannot show notifications.');
    if (Notification.permission === 'denied') return say('Notifications are blocked for Tally. Allow them in this device\'s settings for the app.');
    const sub = await (await swReady()).pushManager.getSubscription();
    say(sub && items['push:' + sub.toJSON().keys.auth] && !items['push:' + sub.toJSON().keys.auth].deleted ? 'Notifications are on for this device.' : 'Notifications are not on for this device yet.');
  } catch (err) { say(err.message); }
}
async function enablePush() {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) throw new Error('This browser cannot show notifications.');
    say('Asking for permission…');
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed. Allow them in this device\'s settings for the app.');
    const reg = await swReady();
    const { publicKey } = await fetch(remindUrl()).then((r) => r.json());
    const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    const j = sub.toJSON();
    put('push', 'push:' + j.keys.auth, { sub: j, device: /Android|iPhone|iPad/.test(navigator.userAgent) ? 'phone' : 'computer', at: today() });
    say('Notifications are on for this device.');
  } catch (err) { say(err.message || String(err)); }
}
async function testPush() {
  try {
    say('Sending…');
    await sync();
    const { data } = await sb.auth.getSession();
    const r = await fetch(remindUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token }, body: '{"test":true}' }).then((x) => x.json());
    say(r.error ? 'Test failed: ' + r.error : r.sent ? `Test sent to ${r.sent} device${r.sent > 1 ? 's' : ''}. It should appear within a few seconds.` : 'No device has notifications turned on yet.');
  } catch (err) { say('Test failed: ' + (err.message || err)); }
}

// ---------- Google Calendar (read-only agenda) ----------
let cal = null, calState = '';
const weekOpen = () => localStorage.getItem('tally.week') === '1';
try { cal = JSON.parse(localStorage.getItem('tally.cal') || 'null'); } catch { cal = null; }
async function loadCalendar() {
  const tok = localStorage.getItem('tally.gtoken'); if (!tok || !navigator.onLine) return;
  const get = async (url) => { const r = await fetch(url, { headers: { Authorization: 'Bearer ' + tok } }); if (!r.ok) throw r.status; return r.json(); };
  const api = 'https://www.googleapis.com/calendar/v3/';
  try {
    const t0 = parse(today()), t1 = parse(addDays(today(), 7));
    const cals = (await get(api + 'users/me/calendarList?minAccessRole=reader')).items.filter((c) => c.selected);
    const lists = await Promise.all(cals.map(async (c) => {
      const q = new URLSearchParams({ timeMin: t0.toISOString(), timeMax: t1.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '100' });
      const r = await get(`${api}calendars/${encodeURIComponent(c.id)}/events?${q}`);
      return r.items.filter((e) => e.status !== 'cancelled' && e.start).map((e) => ({ title: e.summary || '(busy)', allDay: !!e.start.date,
        start: e.start.date || e.start.dateTime, end: e.end?.date || e.end?.dateTime || '', color: c.backgroundColor || '', link: e.htmlLink || '',
        id: e.id, cal: c.id, mine: c.accessRole === 'owner' || c.accessRole === 'writer' }));
    }));
    cal = { at: Date.now(), events: lists.flat() }; calState = '';
    localStorage.setItem('tally.cal', JSON.stringify(cal));
  } catch (err) {
    if (err === 401 || err === 403) { calState = 'expired'; localStorage.removeItem('tally.gtoken'); } else console.warn('calendar failed', err);
  }
  render();
}
// Adds one event to the main calendar. Needs the "edit events" permission, which is asked for at sign-in.
let eventSeed = null;
async function createEvent() {
  const f = new FormData(form), st = $('#ev-status'), btn = form.querySelector('.actions .btn:last-child'), tok = localStorage.getItem('tally.gtoken');
  const again = () => { st.innerHTML = `Google has to give Tally permission to add events. <button type="button" class="btn ghost" data-a="signin">Reconnect Google Calendar</button> On Google's screen, tick the box that lets Tally change events. Then add the event again.`; };
  if (!tok) return again();
  const date = f.get('date'), tz = Intl.DateTimeFormat().resolvedOptions().timeZone, body = { summary: f.get('title').trim() };
  if (f.get('allday')) { body.start = { date }; body.end = { date: addDays(date, 1) }; }
  else {
    const s = new Date(`${date}T${timeOf(f, 'start') || '09:00'}`); let e = timeOf(f, 'end') ? new Date(`${date}T${timeOf(f, 'end')}`) : new Date(s.getTime() + 36e5);
    if (e <= s) e = new Date(e.getTime() + 864e5); // an end before the start means it runs past midnight
    body.start = { dateTime: s.toISOString(), timeZone: tz }; body.end = { dateTime: e.toISOString(), timeZone: tz };
  }
  btn.disabled = true; st.textContent = 'Adding…';
  try {
    const r = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.ok) { dlg.close(); loadCalendar(); }
    else if (r.status === 401 || r.status === 403) again();
    else st.textContent = `Google did not accept the event (error ${r.status}). Nothing was added.`;
  } catch { st.textContent = 'No connection. Nothing was added.'; }
  btn.disabled = false;
}
async function deleteEvent(calId, id) {
  const ev = cal?.events.find((e) => e.id === id && e.cal === calId), tok = localStorage.getItem('tally.gtoken'); if (!ev) return;
  if (!confirm(`Delete "${ev.title}" from your Google Calendar?${/_\d{8}/.test(id) ? '\n\nIt repeats: only this one occurrence is deleted.' : ''}`)) return;
  const again = () => { if (confirm('Google has to give Tally permission to change your calendar. Reconnect now? On Google\'s screen, tick the box that lets Tally change events.')) signIn(); };
  if (!tok) return again();
  try {
    const r = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Authorization: 'Bearer ' + tok } });
    if (r.ok || r.status === 410) { cal.events = cal.events.filter((e) => e !== ev); localStorage.setItem('tally.cal', JSON.stringify(cal)); render(); }
    else if (r.status === 401 || r.status === 403) again();
    else alert(`Google did not delete the event (error ${r.status}). Nothing was changed.`);
  } catch { alert('No connection. Nothing was deleted.'); }
}
function agendaHtml(t) {
  if (!configured) return `<p class="empty">Your Google Calendar shows up here once sync is set up (see the README).</p>`;
  const reconnect = `<p class="empty">${cal ? 'Showing the last loaded agenda. ' : ''}<button class="btn ghost" data-a="signin">${user ? 'Reconnect Google Calendar' : 'Sign in with Google'}</button></p>`;
  if (!cal) return localStorage.getItem('tally.gtoken') ? `<p class="empty">Loading your agenda…</p>` : reconnect;
  let out = '';
  for (let i = 0; i < (weekOpen() ? 7 : 1); i++) {
    const d = addDays(t, i);
    const evs = cal.events.filter((e) => e.allDay ? e.start <= d && d < (e.end || addDays(e.start, 1))
      : iso(new Date(e.start)) === d || (i === 0 && iso(new Date(e.start)) < d && e.end && new Date(e.end) > parse(d)))
      .sort((a, b) => (b.allDay - a.allDay) || a.start.localeCompare(b.start));
    out += `<div class="day"><div class="day-h">${i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : fmt(d, { weekday: 'short', day: 'numeric', month: 'short' })}</div>` +
      (evs.length ? evs.map((e) => `<div class="ev">
        <time>${e.allDay ? 'all day' : new Date(e.start).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</time>
        <a ${/^https:\/\//.test(e.link) ? `href="${esc(e.link)}" target="_blank" rel="noopener"` : ''}><span style="--c:${esc(e.color)}">${esc(e.title)}</span></a>
        ${e.id && e.mine ? `<button class="evx" data-a="evdel" data-id="${esc(e.id)}" data-cal="${esc(e.cal)}" aria-label="Delete ${esc(e.title)} from Google Calendar">✕</button>` : ''}</div>`).join('') : `<p class="empty">Nothing scheduled.</p>`) + '</div>';
  }
  return `<div class="agenda">${out}</div>` + (calState === 'expired' || !localStorage.getItem('tally.gtoken') ? reconnect : '');
}

// ---------- start ----------
document.body.dataset.tab = localStorage.getItem('tally.tab') || 'today';
$('#quick-due').innerHTML = datePick('due', '', true);
render();
setTab(document.body.dataset.tab);
fillAllSynopses();
// A link ending in #books=<list> opens the list screen with that list filled in (nothing is added until you press Add).
if (location.hash.startsWith('#books=')) { let l = ''; try { l = decodeURIComponent(location.hash.slice(7)); } catch { /* broken link */ } history.replaceState(null, '', location.pathname); if (l) { setTab('books'); openDialog('books', l); } }
initSync();
checkVersion();
// An installed app can stay open in the background for days. Whenever it comes back into view, check whether
// a newer version was published and, if so, reload (not while a dialog is open or something is being typed).
let version = null;
async function checkVersion() {
  try {
    const r = await fetch('app.js', { method: 'HEAD', cache: 'no-store' }), v = r.ok && (r.headers.get('etag') || r.headers.get('last-modified'));
    if (!v) return;
    if (version && v !== version && !dlg.open && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')
      && Date.now() - Number(sessionStorage.getItem('tally.reloaded') || 0) > 5 * 60e3) { sessionStorage.setItem('tally.reloaded', Date.now()); location.reload(); } // at most once per 5 minutes
    else if (!version) version = v;
  } catch { /* offline */ }
}
const refresh = () => { if (document.visibilityState !== 'visible') return; checkVersion(); render(); initSync(); sync(); if (!cal || Date.now() - cal.at > 5 * 60e3) loadCalendar(); };
document.addEventListener('visibilitychange', refresh);
addEventListener('online', refresh);
setInterval(refresh, 60e3);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
