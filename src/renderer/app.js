/*
 * syncto — Folder comparison and synchronization
 * Copyright (C) 2026 Just Edit (Arnaud Augst)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

'use strict';

const API = window.syncto;
const $  = id => document.getElementById(id);
const ROWH = 26;

const state = {
  job    : null,
  // scope: { p, rel, label } — set by clicking a folder in the overview, so
  // the grid shows that folder and everything under it, and nothing else.
  view   : { showEqual: false, showExcluded: false, search: '', onlyCategory: '', onlyOperation: '', scope: null },
  total  : 0,
  stats  : null,
  rows   : new Map(),        // absolute row index -> row object
  busy   : null,             // 'compare' | 'sync' | null
  paused : false,
  jobPath: '',
  recent : [],               // zone 1 — last used jobs
  dirty  : false,
  speeds : [],
  version: '',
  pairInfo: null,
  missingPaths: [],
  auto   : { nextAt: 0, tick: null },   // auto-sync scheduler
  selIdx : null,                        // selected grid row (node idx)
  selPair: null,                        // pair whose heading is selected in the grid
  // Folders unfolded in the overview, as `${pairIndex}:${rel}`. Kept in the
  // window, not in the job: it is a way of looking at one comparison, and a
  // new comparison starts folded.
  ovOpen : new Set(),
  // How zone 2 is ordered, and what is selected in it. Also window-only: the
  // job file describes two folders, not a way of looking at them.
  ovSort : { key: 'bytes', dir: 'desc' },
  ovSel  : new Set(),      // keys of the selected rows
  ovAnchor: null,          // where a Shift range starts
  ovOrder: [],             // the keys in the order they are drawn
  ovByKey: new Map(),      // key -> the row the engine sent
};

// A job always carries a pairs array; old shapes are migrated on sight.
function ensurePairs(j) {
  if (!Array.isArray(j.pairs) || !j.pairs.length) {
    j.pairs = [{ left: j.left || '', right: j.right || '' }];
  }
  j.pairs = j.pairs.map(p => {
    const out = { left: p.left || '', right: p.right || '' };
    if (p.was && typeof p.was.left === 'string' && typeof p.was.right === 'string') {
      out.was = { left: p.was.left, right: p.was.right };
    }
    return out;
  });
  delete j.left; delete j.right;
  return j;
}

// (0.8.6) Changes one folder of a pair, remembering the paths the pair had
// before. The synchronization history is filed under the two paths, so without
// this a renamed drive or a folder picked again in the relink window started
// from nothing — in 2 WAYS, a file deleted on one side came back from the
// other. The engine reads the history under `was` when the new paths have
// none, and only if both folders hold it.
//
// Kept from the FIRST edit until a run has written the history under the new
// paths: two edits in a row (a wrong folder, then the right one) still point
// back at the paths that have a history. A swap is not an edit — see swapPair.
function setPairPath(pair, side, value) {
  if (!pair || pair[side] === value) return;
  if (!pair.was && pair.left.trim() && pair.right.trim()) {
    pair.was = { left: pair.left, right: pair.right };
  }
  pair[side] = value;
  // Back where it was: nothing to carry over.
  if (pair.was && pair.was.left === pair.left && pair.was.right === pair.right) delete pair.was;
}

// Source and destination trade places, and so do the former paths: the
// history of (A → B) is never read as the history of (B → A).
function swapPair(p) {
  if (!p) return;
  const t = p.left; p.left = p.right; p.right = t;
  if (p.was) p.was = { left: p.was.right, right: p.was.left };
}

// (0.8.6) After a run: the pairs whose history now lives under their current
// paths no longer need their former ones.
function dropCarriedPaths(res) {
  if (!res || !Array.isArray(res.dbSaved) || !res.dbSaved.length) return;
  let changed = false;
  for (const p of state.job.pairs || []) {
    if (!p.was) continue;
    if (res.dbSaved.some(d => d.left === p.left && d.right === p.right)) { delete p.was; changed = true; }
  }
  if (changed) persist();
}

// Lucide "server". Same glyph in the two main fields and in every pair row.
const ICON_SERVER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="8" x="2" y="2" rx="2"/><rect width="20" height="8" x="2" y="14" rx="2"/><path d="M6 6h.01"/><path d="M6 18h.01"/></svg>';

// Pairs 2..N as stacked SOURCE/DESTINATION rows under the main fields —
// the FreeFileSync layout: every pair visible and editable at once.
// Every pair, drawn the same way — pair 1 included. It used to live in its own
// markup up in the header, with the only swap button and free-space readouts
// nobody asked for, so no column lined up with the pairs below it.
//
// Pair 1's two inputs still carry the ids the rest of the window knows them by
// (left-path / right-path, left-server / right-server), so drag-and-drop, the
// keyboard shortcuts and the server dialog keep working unchanged.
const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>';
const ICON_SWAP  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></svg>';

// (0.9.1) A folder field holding a server address: SFTP, or one of the three
// FTP forms (ftp:// plain, ftpes:// explicit TLS, ftps:// implicit TLS).
const SERVER_ADDRESS = /^\s*(?:sftp|ftpes|ftps|ftp):\/\//i;
function isServerAddress(v) { return SERVER_ADDRESS.test(String(v == null ? '' : v)); }

// Lights (or unlights) the server button that belongs to one folder field.
function lightServerButton(input) {
  const field = input.closest('.pr-field');
  const btn = field && field.querySelector('.srv-btn');
  if (btn) btn.classList.toggle('on', isServerAddress(input.value));
}

function renderPairRows() {
  const j = ensurePairs(state.job);
  const only = j.pairs.length === 1;
  $('pairrows').innerHTML = j.pairs.map((p, i) => {
    const id = n => i === 0 ? ` id="${n}"` : '';
    const on = v => isServerAddress(v) ? ' on' : '';
    return `<div class="prow" data-i="${i}">
      <button class="pr-rm" data-tip="${only ? 'A job needs at least one pair' : 'Remove this pair'}"
              aria-label="Remove pair ${i + 1}"${only ? ' disabled' : ''}>${ICON_TRASH}</button>
      <span class="pr-num" data-tip="Folder pair ${i + 1}">${i + 1}</span>
      <div class="pr-field">
        <input class="pr-left" data-cut=""${id('left-path')} value="${esc(p.left)}" placeholder="Source folder" spellcheck="false">
        <button class="br-btn pr-browse-l">Browse</button>
        <button class="srv-btn pr-server-l${on(p.left)}"${id('left-server')} data-tip="Connect to a server (SFTP, FTP, FTPS)" aria-label="Connect to a server">${ICON_SERVER}</button>
      </div>
      <button class="pr-swap" data-tip="Swap this pair's source and destination" aria-label="Swap pair ${i + 1}">${ICON_SWAP}</button>
      <div class="pr-field">
        <input class="pr-right" data-cut=""${id('right-path')} value="${esc(p.right)}" placeholder="Destination folder" spellcheck="false">
        <button class="br-btn pr-browse-r">Browse</button>
        <button class="srv-btn pr-server-r${on(p.right)}"${id('right-server')} data-tip="Connect to a server (SFTP, FTP, FTPS)" aria-label="Connect to a server">${ICON_SERVER}</button>
      </div>
    </div>`;
  }).join('');
  // The rows were just rebuilt, so the red went with them.
  markMissingPaths(state.missingPaths);
}

// Marks the rows whose folder is not there. This is what stays on screen after
// the dialog has been closed — a warning you dismissed is a warning you no
// longer have, and the path is where the problem actually is.
function markMissingPaths(list) {
  document.querySelectorAll('#pairrows .prow input').forEach(i => {
    i.classList.remove('gone');
    i.removeAttribute('data-tip');
  });
  for (const e of list || []) {
    const row = document.querySelector(`#pairrows .prow[data-i="${e.pairIndex}"]`);
    if (!row) continue;
    const inp = row.querySelector(e.side === 'left' ? '.pr-left' : '.pr-right');
    if (!inp) continue;
    inp.classList.add('gone');
    inp.dataset.tip = 'This folder is not there: Browse to point this row somewhere else';
  }
}

// ── Formatting ─────────────────────────────────────────────────────────────
// (0.8.8) Counts: thousands separated as everywhere else, and shortened
// ("123k", "1.2M") where a column is narrow (the Overview cut 123456 to 12345).
function fmtCount(n, full) {
  const v = Number(n) || 0;
  if (full || v < 100000) return v.toLocaleString('en-US');
  if (v < 1e6) return Math.round(v / 1000) + 'k';
  return (v / 1e6).toFixed(v < 1e7 ? 1 : 0).replace(/\.0$/, '') + 'M';
}

// (0.9.0) A call to the engine that fails as a call (a job that cannot be sent,
// a crash on the other side) used to leave the window "busy" for good:
// COMPARE greyed out until restart. It reads as an ordinary failure instead.
async function ipc(promise) {
  try { return await promise; }
  catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
}

// (0.9.0) "A → B" with each side isolated: an Arabic or Hebrew folder name
// turned the whole label right to left, destination first.
function bidiLabel(s) {
  return String(s == null ? '' : s).split(' → ').map(x => '\u2068' + x + '\u2069').join(' → ');
}

function fmtBytes(b) {
  const n = Number(b) || 0;
  if (n === 0) return '0 B';
  if (n < 1024) return n + ' B';
  const u = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let i = -1, v = n;
  do { v /= 1024; i++; } while (v >= 1024 && i < u.length - 1);
  return v.toFixed(v < 10 ? 2 : v < 100 ? 1 : 0) + ' ' + u[i];
}
function fmtSpeed(bps) { return bps > 0 ? fmtBytes(bps) + '/s' : '—'; }
function fmtEta(sec) {
  if (sec == null || !isFinite(sec) || sec < 0) return '—';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m) return `${m}m ${String(r).padStart(2, '0')}s`;
  return `${r}s`;
}
function fmtDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
// Escapes for BOTH text content and attribute values — esc() output lands in
// value="…" and data-path="…" attributes, so an unescaped quote in a file or
// folder name would break out of the attribute and corrupt the path it carries.
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ── Action column: Lucide arrows, colour-coded ─────────────────────────────
//   green  = added   orange = updated   red = deleted   blue = renamed (moved)
const SVG_ARR_R = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>';
const SVG_ARR_L = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>';
const SVG_X     = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
const SVG_WARN  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';

// Per operation: arrow markup + extra class on the action cell + row tint +
// which side's name gets coloured with which class.
const OP_VIEW = {
  createRight   : { arr: SVG_ARR_R, cls: 'arr-add', row: 'rowadd', nameL: 'nm-add' },
  createLeft    : { arr: SVG_ARR_L, cls: 'arr-add', row: 'rowadd', nameR: 'nm-add' },
  overwriteRight: { arr: SVG_ARR_R, cls: 'arr-upd', row: 'rowupd', nameR: 'nm-upd' },
  overwriteLeft : { arr: SVG_ARR_L, cls: 'arr-upd', row: 'rowupd', nameL: 'nm-upd' },
  deleteRight   : { arr: SVG_X, cls: 'arr-del a-del-right', row: 'rowdel', nameR: 'nm-del' },
  deleteLeft    : { arr: SVG_X, cls: 'arr-del a-del-left',  row: 'rowdel', nameL: 'nm-del' },
  moveRightTo   : { arr: SVG_ARR_R, cls: 'arr-mov', row: 'rowmov', nameL: 'nm-mov', nameR: 'nm-mov' },
  moveRightFrom : { arr: SVG_ARR_R, cls: 'arr-mov dimmed', row: 'rowmov', nameL: 'nm-mov', nameR: 'nm-mov' },
  moveLeftTo    : { arr: SVG_ARR_L, cls: 'arr-mov', row: 'rowmov', nameL: 'nm-mov', nameR: 'nm-mov' },
  moveLeftFrom  : { arr: SVG_ARR_L, cls: 'arr-mov dimmed', row: 'rowmov', nameL: 'nm-mov', nameR: 'nm-mov' },
  conflict      : { arr: SVG_WARN, cls: 'arr-cfl', row: 'rowcfl' },
  none          : { arr: '<span class="eq">=</span>', cls: '', row: '' },
  doNothing     : { arr: '<span class="eq">–</span>', cls: '', row: '' },
};

const CAT_LABEL = {
  // (0.9.0) Source and destination, as everywhere else in the window.
  equal: 'identical', leftOnly: 'source only', rightOnly: 'destination only',
  leftNewer: 'source newer', rightNewer: 'destination newer', different: 'different',
  timeInvalid: 'invalid date', conflict: 'conflict',
};

// ── Job binding ────────────────────────────────────────────────────────────
function renderFilterBtn() {
  const j = state.job;
  const active = (j.compare.includeFilter || '*').trim() !== '*' ||
                 (j.compare.excludeFilter || '').trim() !== '';
  $('btn-filter').classList.toggle('on', active);
}

function renderJobTitle() {
  renderJobActions();
  const el = $('job-title');
  if (state.jobPath) el.textContent = state.job.name || 'Untitled';
  else el.innerHTML = '<span class="unsaved">Untitled, not saved yet</span>';
}

function jobToUi() {
  const j = ensurePairs(state.job);
  renderJobTitle();
  renderPairRows();

  setSeg('seg-cmp', j.compare.compareVariant);
  setVariantBtn(j.sync.variant);
  // (0.9.5) A job saved in COMPARE mode opens in it, on its top folder.
  // (0.9.6) Only when the comparison on screen is no longer the job's: this
  // also runs when Filter or Settings opens, and emptied both panels there
  // while the comparison was still good (Manuel López).
  if (!state.comparedPairs) { cmpClear(); cmp.p = 0; cmp.cat = ''; }
  if (isCompareOnly()) { renderCompare(); renderStats(); }

  $('st-moves').checked  = j.compare.detectMoves !== false;
  $('st-moves-name').checked = j.compare.detectMovesByName === true;
  $('st-finder').checked = j.compare.skipFinderFiles !== false;
  $('st-office').checked = j.compare.skipOfficeTemp !== false;
  $('st-include').value  = j.compare.includeFilter;
  $('st-exclude').value  = j.compare.excludeFilter;
  renderFilterBtn();

  // Versioning is no longer exposed: a job that carried it falls back to trash.
  $('st-lanes').value = String(Math.min(10, Math.max(1, j.sync.transferLanes || 4)));
  $('readback-switch').checked = j.sync.readBack !== false;
  $('st-deletion').value  = j.sync.deletion === 'versioning' ? 'recycler' : j.sync.deletion;

  $('st-cksum').checked    = !!j.sync.writeChecksumList;
  $('st-lock').checked     = j.sync.lockFolders !== false;
  $('st-failsafe').checked = j.sync.failSafe !== false;
  $('st-times').checked    = j.sync.preserveTimes !== false;
  $('st-fixdates').checked = !!j.sync.fixDatesOnly;
  $('st-perms').checked    = !!j.sync.copyPermissions;
  $('st-safenames').value  = ['destination', 'both'].includes(j.sync.safeNames) ? j.sync.safeNames : 'off';
  $('st-retry').value      = j.sync.retryCount;
  $('st-retry-delay').value= Math.round((j.sync.retryDelayMs || 5000) / 1000);
  $('st-ignore').checked   = !!j.sync.ignoreErrors;
  renderAfterBtn();

  for (const sel of document.querySelectorAll('select.cust')) {
    sel.value = j.sync.custom[sel.dataset.k] || 'none';
  }
  $('custom-section').style.display = j.sync.variant === 'custom' ? '' : 'none';

  const auto = j.autoSync || { enabled: false, minutes: 30 };
  $('auto-min').value = auto.minutes;
  if (auto.enabled && !state.auto.tick) autoStart();
  if (!auto.enabled && state.auto.tick) autoStop();
  renderAutoBtn();
}

function uiToJob() {
  const j = ensurePairs(state.job);

  for (const row of document.querySelectorAll('#pairrows .prow')) {
    const i = Number(row.dataset.i);
    if (!j.pairs[i]) continue;
    setPairPath(j.pairs[i], 'left',  row.querySelector('.pr-left').value.trim());
    setPairPath(j.pairs[i], 'right', row.querySelector('.pr-right').value.trim());
  }

  // Time tolerance (2 s), DST shifts, symlink policy and the size filter keep
  // their engine defaults — deliberately not exposed in the settings.
  j.compare.detectMoves   = $('st-moves').checked;
  j.compare.detectMovesByName = $('st-moves-name').checked;
  j.compare.skipFinderFiles = $('st-finder').checked;
  j.compare.skipOfficeTemp = $('st-office').checked;
  j.compare.includeFilter = $('st-include').value || '*';
  j.compare.excludeFilter = $('st-exclude').value || '';

  j.sync.transferLanes = Number($('st-lanes').value) || 1;
  j.sync.readBack      = $('readback-switch').checked;
  j.sync.deletion = $('st-deletion').value;
  // No trash on that disk: the file is deleted anyway, and the confirmation
  // says so before the run (0.8.3 — no longer a setting).
  j.sync.permanentFallback = true;

  j.sync.writeChecksumList = $('st-cksum').checked;
  j.sync.lockFolders       = $('st-lock').checked;
  j.sync.failSafe          = $('st-failsafe').checked;
  j.sync.preserveTimes     = $('st-times').checked;
  j.sync.fixDatesOnly      = $('st-fixdates').checked;
  j.sync.copyPermissions   = $('st-perms').checked;
  j.sync.safeNames         = $('st-safenames').value;
  j.sync.retryCount        = Math.max(0, parseInt($('st-retry').value, 10) || 0);
  j.sync.retryDelayMs      = Math.max(1, parseInt($('st-retry-delay').value, 10) || 5) * 1000;
  j.sync.ignoreErrors      = $('st-ignore').checked;
  // afterSync is set by the title-bar menu, straight into the job.

  for (const sel of document.querySelectorAll('select.cust')) j.sync.custom[sel.dataset.k] = sel.value;

  if (!j.autoSync) j.autoSync = { enabled: false, minutes: 30 };
  j.autoSync.minutes = Math.min(1440, Math.max(1, parseInt($('auto-min').value, 10) || 30));
  renderFilterBtn();
  return j;
}

function setSeg(id, value) {
  for (const b of $(id).querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === value);
}

// ── Mode buttons (ingesto design) ──────────────────────────────────────────
function setVariantBtn(v) {
  // (0.9.5) COMPARE takes the place of the chosen mode, which is kept for
  // when a synchronization mode is chosen again.
  const cmpOn = isCompareOnly();
  for (const b of document.querySelectorAll('#syncmodes .mbtn[data-v]')) b.classList.toggle('on', !cmpOn && b.dataset.v === v);
  const cb = $('var-compare'); if (cb) cb.classList.toggle('on', cmpOn);
  document.body.classList.toggle('cmpmode', cmpOn);
  $('auto-switch').disabled = cmpOn;
  $('custom-section').style.display = !cmpOn && v === 'custom' ? '' : 'none';
}

// ── Grid ───────────────────────────────────────────────────────────────────
let fetchSeq = 0;

// ── The empty grid ─────────────────────────────────────────────────────────
// Four different situations end with no rows on screen, and they used to share
// one sentence that hedged between them. The important one is the ordinary
// state of a backup that is kept up to date — every pair already in sync —
// which is a RESULT and now says so, with the figures, instead of reading like
// a filter problem. It used to be unreachable in a multi-pair job anyway: each
// pair left a heading behind, so the grid was never empty and five
// synchronized pairs looked like five rows of work.
const ICO_EMPTY_FOLDER =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'
  + '<path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v.5"/>'
  + '<path d="M12 10v4h4"/><path d="m12 14 1.535-1.605a5 5 0 0 1 8 1.5"/><path d="M22 22v-4h-4"/>'
  + '<path d="m22 18-1.535 1.605a5 5 0 0 1-8-1.5"/></svg>';
const ICO_IN_SYNC =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
  + '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>';
const ICO_FILTER =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'
  + '<path d="M3 4h18l-7 8v6l-4 2v-8Z"/></svg>';

function renderEmptyState(res) {
  const box = $('gridempty'), s = state.stats;
  const set = (cls, ico, title, sub, act) => {
    box.className = cls;
    $('ge-ico').innerHTML = ico;
    $('ge-title').textContent = title || '';
    $('ge-sub').innerHTML = sub;
    const b = $('ge-act');
    // '' would fall back to the stylesheet, which hides it — the rule is on
    // #ge-act itself, not on a parent.
    b.style.display = act ? 'inline-block' : 'none';
    if (act) { b.textContent = act.label; b.dataset.act = act.key; }
  };
  const n = v => fmtCount(v, true);

  // (0) A run emptied the list: everything landed, the run is not over yet
  // (a read-back or the clean-up may still be going).
  if (state.busy === 'sync') {
    set('', ICO_EMPTY_FOLDER, 'Everything is on its way', 'The list is empty: the run finishes below.');
    return;
  }

  // (0.9.7) Compared, then the folders or the settings changed.
  if (state.planStale) {
    set('', ICO_EMPTY_FOLDER, 'Compare again', 'The folders, the mode or a setting changed since the last comparison.');
    return;
  }

  // (1) Nothing has been compared yet.
  if (!s) {
    set('', ICO_EMPTY_FOLDER, '', 'Pick two folders, then press <b>Compare</b>.');
    return;
  }

  const pairs = (res && res.pairs) || 1;
  const scoped = !!(state.view.scope);
  const filtered = !!(state.view.onlyOperation || state.view.onlyCategory ||
                      (state.view.search || '').trim() || scoped);
  const todo = s.filesToProcess + (s.conflicts || 0);

  // (2) There IS work, and the view is hiding all of it. Say which view.
  if (todo > 0 && filtered) {
    set('', ICO_FILTER, '',
      `${n(todo)} item${todo > 1 ? 's' : ''} need attention, but none of them match what this view shows.`,
      { label: 'Show everything', key: 'clear' });
    return;
  }

  // (3) The comparison found nothing at all — both sides empty, or the hard
  //     filter removed everything before the comparison even ran.
  if (!s.rows) {
    set('', ICO_EMPTY_FOLDER, '',
      scoped ? 'That folder is empty.'
             : 'Nothing was compared. The folders are empty, or the filter excludes everything in them.');
    return;
  }

  // (4) The one that matters: everything is already identical.
  // (0.9.0) Unless names are still to change for Windows: that is work.
  const ren = (s.renameLeft || 0) + (s.renameRight || 0);
  if (ren) {
    set('', ICO_FILTER, '',
      `${n(ren)} name${ren > 1 ? 's' : ''} to change for Windows, nothing to copy or delete.`,
      { label: 'Show everything', key: 'clear' });
    return;
  }
  const bits = [];
  if (pairs > 1) bits.push(`${pairs} pairs`);
  bits.push(`${n(s.rows)} item${s.rows > 1 ? 's' : ''} compared`);
  if (s.excluded) bits.push(`${n(s.excluded)} excluded by the filter`);
  set('ok', ICO_IN_SYNC,
    pairs > 1 ? 'All pairs are in sync' : 'Everything is in sync',
    `${bits.join(' · ')}<br>Nothing to copy, nothing to delete.`,
    { label: 'Show the identical files', key: 'equal' });
}

// Everything, again: no folder scope, no chip, no search. One function,
// because the button in the middle of an empty grid and the empty space in the
// overview are the same request asked from two places.
function viewIsNarrowed() {
  return !!(state.view.scope || state.view.onlyOperation || state.view.onlyCategory ||
            (state.view.search || '').trim());
}

async function showEverything() {
  state.view.onlyOperation = '';
  state.view.onlyCategory  = '';
  state.view.search = '';
  state.view.scope = null;
  const sf = $('search'); if (sf) sf.value = '';
  clearOvSel();
  renderScopeBar();
  renderStats();
  await refreshGrid(true);
  await refreshOverview();
}

// Excluding the folder the grid is looking at empties the grid: the rows are
// still there, they just stopped being work. The window used to sit on that
// emptiness until you found the "Show everything" button. If a scope has
// nothing left to show, it has done its job — it goes.
async function dropScopeIfEmpty() {
  if (!state.view.scope) return false;
  const res = await API.getRows(0, 1, state.view);
  if (res && res.total > 0) return false;
  state.view.scope = null;
  renderScopeBar();
  renderStats();
  await refreshGrid(true);
  return true;
}

$('ge-act').addEventListener('click', async () => {
  const k = $('ge-act').dataset.act;
  if (k === 'clear') {
    await showEverything();
    return;
  } else if (k === 'equal') {
    state.view.showEqual = true;
    const sw = $('chk-equal'); if (sw) sw.checked = true;
    persist();
  }
  renderStats();
  await refreshGrid(true);
  await refreshOverview();
});

async function refreshGrid(resetScroll) {
  const scroll = $('gridscroll');
  if (resetScroll) scroll.scrollTop = 0;
  const res = state.planStale && !state.busy ? { total: 0, rows: [], pairs: 1, pairsShown: 0 } : await API.getRows(0, 1, state.view);
  state.total = res.total;
  $('gridspacer').style.height = (state.total * ROWH) + 'px';
  $('gridscroll').style.display = state.total ? '' : 'none';
  $('gridempty').style.display  = state.total ? 'none' : '';
  // How many pairs actually put something on screen. Pairs that are entirely
  // in sync no longer leave a heading behind, so without this line they would
  // simply vanish and leave the reader counting.
  state.pairInfo = { pairs: res.pairs || 1, shown: res.pairsShown || 0 };
  if (!state.total) renderEmptyState(res);
  renderStats();
  state.rows.clear();
  await renderWindow();
  // (0.9.5) The COMPARE view follows every new comparison and every change of view.
  if (isCompareOnly()) await cmpLoad();
}

async function renderWindow() {
  if (state.planStale && !state.busy) return;
  const scroll = $('gridscroll');
  const first  = Math.max(0, Math.floor(scroll.scrollTop / ROWH) - 6);
  const count  = Math.ceil(scroll.clientHeight / ROWH) + 14;
  const seq = ++fetchSeq;
  const res = await API.getRows(first, count, state.view);
  if (seq !== fetchSeq) return;
  state.total = res.total;
  $('gridspacer').style.height = (state.total * ROWH) + 'px';

  const body = $('gridbody');
  body.style.transform = `translateY(${first * ROWH}px)`;
  body.innerHTML = res.rows.map((r, i) => rowHtml(r, first + i)).join('');
  // Only what is on screen (plus the margin above and below). This map used
  // to keep every row ever fetched: scrolling the length of a 400 000-row
  // comparison held all of them until the next comparison cleared it.
  state.rows.clear();
  res.rows.forEach((r, i) => state.rows.set(first + i, r));
}

const ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>';
// Lucide "chevron-right", rotated by CSS when the folder is open.
const ICON_CHEV   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';
const ICON_FILE   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>';

// One pane cell: the item as it exists on that side, or blank when it does not
// exist there — the row alignment against the other pane says the rest.
function paneCell(r, side, nameCls, indent) {
  const s = side === 'left' ? r.l : r.r;
  if (!s) return `<div class="c-path${side === 'right' ? ' pane-r' : ''}"></div>`;
  const icon = r.type === 'folder' ? ICON_FOLDER : ICON_FILE;
  const dir = r.rel.includes('/') ? r.rel.slice(0, r.rel.lastIndexOf('/') + 1) : '';
  return `<div class="c-path${side === 'right' ? ' pane-r' : ''}" style="padding-left:${8 + indent}px">
    <span class="ic">${icon}</span>
    <span class="nm${nameCls ? ' ' + nameCls : ''}" data-cut=""><span class="dim">${esc(dir)}</span>${esc(r.name)}</span>
  </div>`;
}

const GH_ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>';

function rowHtml(r, absIndex) {
  if (r.hdr) {
    // A pair's heading takes the gestures of a row: its box, a click to select
    // it (then Space), a right-click; they act on everything in the pair.
    return `<div class="grow grow-hdr${r.active === false ? ' off' : ''}${state.selPair === r.pair - 1 ? ' sel' : ''}" data-pair="${r.pair - 1}" data-tip="Pair ${r.pair}/${r.pairs}: ${esc(bidiLabel(r.left + ' → ' + r.right))}. Click to select the pair, then Space or right-click.">
      <div class="c-chk"><input type="checkbox" ${r.active === false ? '' : 'checked'} data-act="toggle"></div>
      <span class="gh-num">PAIR ${r.pair}</span>
      <span class="gh-path">${esc(r.left)}</span>
      <span class="gh-arrow">${GH_ARROW}</span>
      <span class="gh-path">${esc(r.right)}</span>
      <span class="gh-todo">${r.todo ? fmtCount(r.todo, true) + ' to process' : 'in sync'}</span>
    </div>`;
  }
  const indent = Math.min(r.depth, 8) * 11;
  const v = OP_VIEW[r.op] || OP_VIEW.doNothing;
  let tipText = r.catMsg || CAT_LABEL[r.cat] || r.cat;
  if (r.mv) {
    tipText = r.op.endsWith('From')
      ? `detected move: will be renamed to ${r.mv}, nothing re-copied`
      : `detected move: will be renamed from ${r.mv}, nothing re-copied`;
  }
  // (0.9.0) A name this run changes for Windows: said on the row, in blue
  // like every rename.
  let nameL = v.nameL, nameR = v.nameR;
  if (r.fx) {
    const was = [r.fx.l && `source "${r.fx.l}"`, r.fx.r && `destination "${r.fx.r}"`].filter(Boolean).join(', ');
    tipText = `${r.op === 'none' ? '' : tipText + ' · '}renamed for Windows: ${was} → "${r.name}"`;
    if (r.fx.l) nameL = 'nm-mov';
    if (r.fx.r) nameR = 'nm-mov';
  }
  return `<div class="grow${r.active ? '' : ' off'}${v.row ? ' ' + v.row : ''}${r.idx === state.selIdx ? ' sel' : ''}" data-i="${absIndex}" data-idx="${r.idx}" data-tip="${esc(tipText)}">
    <div class="c-chk"><input type="checkbox" ${r.active ? 'checked' : ''} data-act="toggle"></div>
    ${paneCell(r, 'left', nameL, indent)}
    <div class="num">${r.l && r.type !== 'folder' ? fmtBytes(r.l.size) : ''}</div>
    <div class="dt">${r.l ? fmtDate(r.l.mtime) : ''}</div>
    <div class="c-act ${v.cls}" data-act="cycle">${v.arr}</div>
    ${paneCell(r, 'right', nameR, indent)}
    <div class="num">${r.r && r.type !== 'folder' ? fmtBytes(r.r.size) : ''}</div>
    <div class="dt">${r.r ? fmtDate(r.r.mtime) : ''}</div>
    ${runCells(r.rs)}
  </div>`;
}

// (1.2.0) During a run: the fill behind the row (how far its file has got,
// in the colour of the pass) and the STATE cell. Nothing before the run.
const RUN_STATE = {
  copy: p => 'COPY ' + p + '%', copied: () => 'copied', verify: p => 'VERIFY ' + p + '%',
  verified: () => '✓ verified', done: () => 'done', del: () => 'deleted', err: () => 'failed',
};
function runCells(rs) {
  if (!rs || !RUN_STATE[rs.p]) return '<div class="c-st"></div>';
  const f = Math.max(0, Math.min(1, Number(rs.f) || 0));
  return `<div class="rfill ph-${rs.p}" style="transform:scaleX(${f.toFixed(3)})"></div>` +
    `<div class="c-st st-${rs.p}">${RUN_STATE[rs.p](Math.round(f * 100))}</div>`;
}

// A pair's heading in the grid: its box includes or excludes the whole pair,
// a click selects it (Space then acts on it), as for any row.
async function clickPairHead(e, p) {
  if (state.busy) return;
  if (state.ovSel.size) { clearOvSel(); refreshOverview(); }
  if (e.target.closest('[data-act="toggle"]')) {
    const items = await API.pairItems(p);
    if (!items.idx.length) return;
    state.stats = await API.setActive(items.idx, !items.active);
    afterEdit();
    await refreshOverview();
    return;
  }
  state.selPair = state.selPair === p ? null : p;
  state.selIdx = null;
  await renderWindow();
}

// Right-click on a pair's heading (grid or overview): the menu for the pair.
async function openPairCtx(x, y, p, batch) {
  const items = await API.pairItems(p);
  const pair = completePairs()[p] || {};
  openCtx(x, y, { pairHead: true, left: pair.left, right: pair.right, active: items.active, batch: batch || items.idx });
}

// Clicking the action cell walks through the three sensible directions.
const DIR_CYCLE = { right: 'left', left: 'none', none: 'right', conflict: 'right' };

$('gridbody').addEventListener('click', async e => {
  const head = e.target.closest('.grow-hdr[data-pair]');
  if (head) { await clickPairHead(e, Number(head.dataset.pair)); return; }
  const row = e.target.closest('.grow');
  if (!row || row.dataset.idx == null) return;
  state.selPair = null;
  // Working in the grid ends the batch: a highlighted selection in zone 2 that
  // Space would still act on, while you are looking elsewhere, is a trap.
  if (state.ovSel.size) { clearOvSel(); refreshOverview(); }
  const idx = Number(row.dataset.idx);
  const hit = e.target.closest('[data-act]');
  const act = hit ? hit.dataset.act : '';
  if (act === 'toggle') {
    const on = hit.querySelector('input') ? hit.querySelector('input').checked : e.target.checked;
    state.stats = await API.setActive([idx], on);
    afterEdit();
  } else if (act === 'cycle') {
    const r = state.rows.get(Number(row.dataset.i));
    const next = DIR_CYCLE[r ? r.dir : 'none'] || 'right';
    state.stats = await API.setDirection([idx], next);
    afterEdit();
  } else {
    // Plain click: select the row (Space then toggles its exclusion).
    state.selIdx = state.selIdx === idx ? null : idx;
    await renderWindow();
  }
});

// ── Context menu — right-click on a row, FreeFileSync style ────────────────
function closeCtx() {
  const m = document.getElementById('ctx-menu');
  if (m) m.remove();
}

// A submenu opens where its parent line is, which is fine until the parent is
// near the bottom of the screen: three-line entries run off the edge and the
// last suggestion — "this one only", the safest of them — is the one you cannot
// read. Measured and pulled back when it opens, and flipped to the other side
// when there is no room on the right.
function placeSub(sub) {
  sub.style.top = '-6px';
  sub.style.left = ''; sub.style.right = ''; sub.style.marginLeft = ''; sub.style.marginRight = '';
  // A hidden element has no size: show it to measure, then hand it back to the
  // stylesheet, which keeps it open while the parent is hovered.
  sub.style.display = 'block';
  const r = sub.getBoundingClientRect();
  let top = -6;
  const over = r.bottom - (window.innerHeight - 8);
  if (over > 0) top -= over;
  if (r.top + (top + 6) < 8) top = 8 - r.top - 6;
  sub.style.top = top + 'px';
  if (r.right > window.innerWidth - 8) {
    sub.style.left = 'auto'; sub.style.right = '100%';
    sub.style.marginLeft = '0'; sub.style.marginRight = '2px';
  }
  sub.style.display = '';
}

// The filter suggestions for one item, most specific last — same spirit as
// FreeFileSync's submenu: by extension, by name anywhere, by exact path.
// The three shapes a pattern can take, and — the part that was missing — what
// each one does said in words. A leading slash anchors the pattern to the top
// of the pair; without it, the name matches at any depth. Nothing on screen
// said so, so "KADAZ/" and "/260628/KADAZ/" read as the same line twice.
function filterVariants(r) {
  const out = [];
  if (r.type !== 'folder') {
    const dot = r.name.lastIndexOf('.');
    if (dot > 0) {
      const ext = r.name.slice(dot);
      out.push({ p: '*' + ext, lbl: `All ${ext} files`, sub: 'anywhere in this job' });
    }
    out.push({ p: r.name, lbl: 'Every file with this name', sub: 'anywhere in this job' });
    out.push({ p: '/' + r.rel, lbl: 'This file only', sub: 'at this exact path' });
  } else {
    out.push({ p: r.name + '/', lbl: 'Every folder with this name', sub: 'anywhere in this job, with its contents' });
    out.push({ p: '/' + r.rel + '/', lbl: 'This folder only', sub: 'at this exact path, with its contents' });
  }
  return out;
}

// Filters change only between runs: a run applies the plan it started with,
// and saying "excluded" while it copies those files would be untrue.
async function addFilterPattern(kind, pattern) {
  if (state.busy) return;
  uiToJob();
  const j = state.job;
  if (kind === 'exclude') {
    j.compare.excludeFilter = j.compare.excludeFilter.trim()
      ? j.compare.excludeFilter.trim() + '\n' + pattern
      : pattern;
  } else {
    // Include: a lone '*' means "everything", so the first real pattern
    // replaces it — after that, patterns accumulate.
    const cur = j.compare.includeFilter.trim();
    j.compare.includeFilter = (!cur || cur === '*') ? pattern : cur + '\n' + pattern;
  }
  jobToUi();
  renderFilterBtn();
  persist();
  await compareAfterFilter();   // re-apply the filter right away, like FFS
  filterNote(kind === 'exclude' ? 'Excluded from now on' : 'Kept from now on', kind, pattern, 'add');
}

// The patterns of one filter field, one per entry (lines and "|" both separate them).
function filterPatterns(kind) {
  const raw = kind === 'exclude' ? state.job.compare.excludeFilter : state.job.compare.includeFilter;
  return String(raw || '').split(/[|\n\r]+/).map(s => s.trim()).filter(s => s && !(kind === 'include' && s === '*'));
}

// Takes one pattern out of a filter field and compares again. A colleague of
// Noar's added one by right-click and found no way to take it back.
async function removeFilterPattern(kind, pattern) {
  if (state.busy) return;
  uiToJob();
  const key = kind === 'exclude' ? 'excludeFilter' : 'includeFilter';
  const left = withoutPattern(state.job.compare[key], pattern);
  state.job.compare[key] = left || (kind === 'exclude' ? '' : '*');
  jobToUi();
  renderFilterBtn();
  persist();
  await compareAfterFilter();
  filterNote(kind === 'exclude' ? 'No longer excluded' : 'No longer in the include filter', kind, pattern, 'remove');
}

// A filter's text without one of its patterns, the others left as they were
// written (on one line with "|", or one per line).
function withoutPattern(raw, pattern) {
  const parts = String(raw || '').split(/([|\n\r]+)/);   // pattern, separator, pattern...
  let out = '', sep = null;
  for (let i = 0; i < parts.length; i += 2) {
    const text = parts[i].trim();
    // The separator before a removed pattern goes to the next one kept.
    if (sep === null) sep = i ? parts[i - 1] : '';
    if (!text || text === pattern) continue;
    out += (out ? sep : '') + text;
    sep = null;
  }
  return out;
}

// What a right-click did to the filter, said in the status bar with the way back.
function filterNote(text, kind, pattern, did) {
  const note = $('status-note');
  if (!note) return;
  note.innerHTML = `${esc(text)}: <code>${esc(pattern)}</code>. ` +
    `<button class="note-act" data-act="${did === 'add' ? 'undo-add' : 'undo-remove'}" data-kind="${kind}" data-p="${esc(pattern)}">Undo</button> ` +
    `<button class="note-act" data-act="edit-filter">Edit filter</button>`;
}

async function toggleExcludeTemp(idx) {
  if (state.busy) return;
  state.stats = await API.toggleActive(Array.isArray(idx) ? idx : [idx]);
  afterEdit();
  await dropScopeIfEmpty();
  await refreshOverview();
}

const CTX_REVEAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><path d="m9 13 3 3 3-3"/></svg>';
const CTX_OK = '<svg class="ok" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>';
const CTX_KO = '<svg class="ko skip" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>';
const CTX_SQ = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>';
const CTX_SQ_CHK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>';

// "Reveal in Finder" on a Mac, "Show in Explorer" on Windows — the name people
// already know from their own file manager.
const REVEAL_VERB = API.platform === 'darwin' ? 'Reveal in Finder'
                  : API.platform === 'win32'  ? 'Show in Explorer'
                  : 'Open containing folder';

async function revealNode(idx, side) {
  const res = await API.revealNode(idx, side);
  if (res && !res.ok) $('status-note').textContent = res.error;
  else if (res && res.note) $('status-note').textContent = res.note;
}

// The patterns already in the filters, each one removable from the menu. A
// row the exclude filter hides is not in the comparison at all, so there is
// no row to right-click on: the way back is offered from any row.
function removeMenu() {
  const list = (kind, k) => filterPatterns(kind).map(p =>
    `<div class="ctx-it pat-it" data-k="${k}" data-p="${esc(p)}"><span class="lbl"><code>${esc(p)}</code></span></div>`).join('');
  const ex = list('exclude', 'unexclude'), inc = list('include', 'uninclude');
  if (!ex && !inc) return '';
  const off = state.busy ? ' off' : '';
  return `<div class="ctx-sep"></div>` +
    (ex ? `<div class="ctx-it${off}">${CTX_SQ}<span class="lbl">Remove from the exclude filter</span><span class="sub-arrow">▶</span><div class="ctx-sub"><div class="ctx-head">Stop excluding…</div>${ex}</div></div>` : '') +
    (inc ? `<div class="ctx-it${off}">${CTX_SQ}<span class="lbl">Remove from the include filter</span><span class="sub-arrow">▶</span><div class="ctx-sub"><div class="ctx-head">Stop keeping only…</div>${inc}</div></div>` : '');
}

// `r.pairHead`: the heading of a folder pair in the overview. Its menu acts on
// the whole pair; it has no Keep / Skip entries, since a filter pattern names
// items inside the pairs, never a pair itself.
function openCtx(x, y, r) {
  closeCtx();
  const variants = r.pairHead ? [] : filterVariants(r);
  // The pattern is still shown — it is what lands in the filter, and people
  // check it — but underneath the sentence, not instead of it.
  const sub = kind => variants.map(v =>
    `<div class="ctx-it pat-it" data-k="${kind}" data-p="${esc(v.p)}">
       <span class="lbl"><b>${esc(v.lbl)}</b><i>${esc(v.sub)}</i><code>${esc(v.p)}</code></span>
     </div>`).join('');

  // A row is two places on disk, not one, so there are two entries. A side the
  // item is not on is greyed rather than hidden: a menu whose shape changes
  // from row to row is harder to use than one where the missing half is
  // visible and inert. `undefined` means "we were not told" (the overview
  // builds a lighter row) — offer it and let the main process answer.
  const off = v => v === null ? ' off' : '';
  // A pair's two folders: a server folder cannot be shown in the file manager.
  if (r.pairHead) { r.l = r.left && !isServerAddress(r.left) ? r.left : null; r.r = r.right && !isServerAddress(r.right) ? r.right : null; }
  const reveal =
    `<div class="ctx-it${off(r.l)}" data-k="rv-left">${CTX_REVEAL}<span class="lbl">${REVEAL_VERB}: source</span></div>` +
    `<div class="ctx-it${off(r.r)}" data-k="rv-right">${CTX_REVEAL}<span class="lbl">${REVEAL_VERB}: destination</span></div>` +
    `<div class="ctx-sep"></div>`;

  const m = document.createElement('div');
  m.id = 'ctx-menu';
  m.className = 'ctx';
  // Greyed during a run (see addFilterPattern).
  const busy = state.busy ? ' off' : '';
  m.innerHTML = reveal +
    `<div class="ctx-it${busy}" data-k="temp">${r.active ? CTX_SQ : CTX_SQ_CHK}<span class="lbl">Exclude temporarily</span><span class="key">Space</span></div>` +
    (r.pairHead ? '' :
    `<div class="ctx-sep"></div>` +
    `<div class="ctx-it${busy}">${CTX_OK}<span class="lbl">Keep: add to the include filter</span><span class="sub-arrow">▶</span><div class="ctx-sub"><div class="ctx-head">Keep, from now on…</div>${sub('include')}</div></div>` +
    `<div class="ctx-it${busy}">${CTX_KO}<span class="lbl">Skip: add to the exclude filter</span><span class="sub-arrow">▶</span><div class="ctx-sub"><div class="ctx-head">Skip, from now on…</div>${sub('exclude')}</div></div>`) +
    removeMenu();
  document.body.appendChild(m);

  // Keep it on screen.
  const rct = m.getBoundingClientRect();
  m.style.left = Math.min(x, window.innerWidth - rct.width - 8) + 'px';
  m.style.top  = Math.min(y, window.innerHeight - rct.height - 8) + 'px';
  for (const sub of m.querySelectorAll('.ctx-sub')) {
    sub.parentElement.addEventListener('mouseenter', () => { if (!sub.parentElement.classList.contains('off')) placeSub(sub); });
  }

  m.addEventListener('click', async e => {
    const it = e.target.closest('.ctx-it[data-k]');
    if (!it) return;
    e.stopPropagation();
    closeCtx();
    if (it.classList.contains('off') || (it.closest('.ctx-it.off'))) return;
    if (r.pairHead && /^rv-/.test(it.dataset.k)) await API.revealPath(it.dataset.k === 'rv-left' ? r.l : r.r);
    else if (it.dataset.k === 'rv-left')  await revealNode(r.idx, 'left');
    else if (it.dataset.k === 'rv-right') await revealNode(r.idx, 'right');
    else if (it.dataset.k === 'temp')     await toggleExcludeTemp(r.batch && (r.batch.length > 1 || r.idx == null) ? r.batch : r.idx);
    else if (it.dataset.k === 'unexclude') await removeFilterPattern('exclude', it.dataset.p);
    else if (it.dataset.k === 'uninclude') await removeFilterPattern('include', it.dataset.p);
    else await addFilterPattern(it.dataset.k, it.dataset.p);
  });
}

$('gridbody').addEventListener('contextmenu', async e => {
  e.preventDefault();
  const head = e.target.closest('.grow-hdr[data-pair]');
  if (head) {
    const p = Number(head.dataset.pair);
    state.selPair = p; state.selIdx = null;
    await renderWindow();
    await openPairCtx(e.clientX, e.clientY, p);
    return;
  }
  const row = e.target.closest('.grow');
  if (!row || row.dataset.idx == null) return;
  state.selPair = null;
  const idx = Number(row.dataset.idx);
  state.selIdx = idx;
  await renderWindow();
  const r = state.rows.get(Number(row.dataset.i));
  if (r) openCtx(e.clientX, e.clientY, r);
});

// Right-click on a folder field — the SOURCE and DESTINATION boxes, and the
// extra pairs below them. Same reflex as the grid: "show me that folder".
function openPathCtx(x, y, folder) {
  closeCtx();
  if (!folder) return;
  const remote = isServerAddress(folder);
  const m = document.createElement('div');
  m.id = 'ctx-menu';
  m.className = 'ctx';
  m.innerHTML =
    `<div class="ctx-it${remote ? ' off' : ''}" data-k="rv">${CTX_REVEAL}<span class="lbl">${REVEAL_VERB}</span></div>`;
  document.body.appendChild(m);
  const rct = m.getBoundingClientRect();
  m.style.left = Math.min(x, window.innerWidth - rct.width - 8) + 'px';
  m.style.top  = Math.min(y, window.innerHeight - rct.height - 8) + 'px';
  m.addEventListener('click', async e => {
    const it = e.target.closest('.ctx-it[data-k]');
    if (!it || it.classList.contains('off')) return;
    e.stopPropagation();
    closeCtx();
    await API.revealPath(folder);
  });
}

document.addEventListener('contextmenu', e => {
  const f = e.target.closest('#left-path, #right-path, .pr-left, .pr-right');
  if (!f) return;
  e.preventDefault();
  openPathCtx(e.clientX, e.clientY, (f.value || '').trim());
});

document.addEventListener('mousedown', e => { if (!e.target.closest('.ctx')) closeCtx(); });
window.addEventListener('blur', closeCtx);
document.addEventListener('scroll', closeCtx, true);

// Space = exclude/include what is selected, like FFS. A selection made in the
// overview wins, because it is the one you can see highlighted.
document.addEventListener('keydown', async e => {
  if (e.key !== ' ') return;
  if (state.busy) return;   // (0.8.8) the run follows the plan it started with
  const picked = state.ovSel.size ? [...state.ovSel].map(k => state.ovByKey.get(k))
                                      .filter(g => g && g.idx >= 0).map(g => g.idx) : [];
  if (!picked.length && state.selIdx == null && state.selPair == null) return;
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT')) return;
  if (document.querySelector('.ov.open')) return;
  e.preventDefault();
  // A pair selected in the grid: everything in it, at once.
  if (!picked.length && state.selPair != null) {
    const items = await API.pairItems(state.selPair);
    if (items.idx.length) { state.stats = await API.setActive(items.idx, !items.active); afterEdit(); await refreshOverview(); }
    return;
  }
  await toggleExcludeTemp(picked.length ? picked : state.selIdx);
});

async function afterEdit() {
  renderStats();
  await renderWindow();
  renderAutoUi();
}

// One fetch per frame, not one per scroll event. A trackpad fling fires this
// sixty to a hundred and twenty times a second, and every fetch made the main
// process walk the whole tree; the answers that arrived out of order were then
// thrown away by the sequence guard — work done twice over to be discarded.
let scrollFrame = 0;
$('gridscroll').addEventListener('scroll', () => {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; renderWindow(); });
});
window.addEventListener('resize', () => { renderWindow(); });
// (1.2.0) During a run the list follows the files in progress. A person who
// scrolls it (wheel, scroll bar, keyboard) takes it back for the rest of the run.
for (const ev of ['wheel', 'mousedown', 'keydown']) {
  $('gridscroll').addEventListener(ev, () => { if (state.busy === 'sync') state.followRun = false; }, { passive: true });
}
// The error badge of the run strip: the first failed row, in view.
$('pb-err').addEventListener('click', () => {
  if (state.runFailed == null || state.runFailed < 0) return;
  state.followRun = false;
  const sc = $('gridscroll');
  sc.scrollTop = Math.max(0, state.runFailed * ROWH - 2 * ROWH);
});

// ── Status chips ───────────────────────────────────────────────────────────
// (1.2.2) The next step breathes, like INSERT YOUR CARD in ingesto: COMPARE
// when nothing (or nothing current) is compared, SYNCHRONIZE when the
// comparison found work, nothing when all is in sync or something is running.
function renderNextStep() {
  const sync = $('btn-sync'), cmpb = $('btn-compare');
  const next = state.busy ? ''
    : (!sync.disabled && state.stats && (state.stats.filesToProcess > 0 || isAutoOn())) ? 'sync'
    : (!state.stats || state.planStale) && !cmpb.disabled ? 'compare' : '';
  cmpb.classList.toggle('next', next === 'compare');
  sync.classList.toggle('next', next === 'sync');
}
// Whatever enables or disables a button (a comparison, a run, an edit) also
// moves the breathing: one place decides, whoever changed the button.
{
  const mo = new MutationObserver(() => renderNextStep());
  for (const id of ['btn-compare', 'btn-sync']) mo.observe($(id), { attributes: true, attributeFilter: ['disabled'] });
}

function renderStats() {
  renderNextStep();
  const s = state.stats;
  const box = $('stat-chips');
  if (!s) { box.innerHTML = ''; $('status-empty').style.display = ''; return; }
  $('status-empty').style.display = 'none';

  const chip = (cls, label, value, key, kind) =>
    `<span class="stat ${cls}${isActiveFilter(key, kind) ? ' on' : ''}" data-key="${key}" data-kind="${kind}">${label} <b>${fmtCount(value, true)}</b></span>`;

  // (0.9.5) COMPARE mode: what differs, not what a run would do.
  if (isCompareOnly()) {
    const t = cmp.data && cmp.data.totals;
    if (!t) { box.innerHTML = ''; $('status-note').textContent = CMP_NOTE; return; }
    const cparts = [];
    for (const [cls, key] of [['y', 'onlyL'], ['y', 'onlyR'], ['g', 'newL'], ['g', 'newR'], ['g', 'diff'], ['', 'same']]) {
      if (t[key] || key === 'same' || cmp.cat === key) cparts.push(chip(cls, CMP_LABEL[key], t[key] || 0, key, 'cmp'));
    }
    box.innerHTML = cparts.join('');
    $('status-note').textContent = CMP_NOTE;
    return;
  }

  const parts = [];
  if (s.createRight) parts.push(chip('g', 'create →', s.createRight, 'createRight', 'op'));
  if (s.createLeft)  parts.push(chip('g', '← create', s.createLeft,  'createLeft',  'op'));
  if (s.updateRight) parts.push(chip('o', 'update →', s.updateRight, 'overwriteRight', 'op'));
  if (s.updateLeft)  parts.push(chip('o', '← update', s.updateLeft,  'overwriteLeft',  'op'));
  if (s.deleteRight) parts.push(chip('r', 'delete →', s.deleteRight, 'deleteRight', 'op'));
  if (s.deleteLeft)  parts.push(chip('r', '← delete', s.deleteLeft,  'deleteLeft',  'op'));
  if (s.moveRight)   parts.push(chip('b', 'move →',   s.moveRight,   'moveRightTo', 'op'));
  if (s.moveLeft)    parts.push(chip('b', '← move',   s.moveLeft,    'moveLeftTo',  'op'));
  // (0.9.0) Names to change for Windows: work like any other, and counted in
  // "items to process", but no chip said so.
  { const ren = (s.renameLeft || 0) + (s.renameRight || 0);
    if (ren) parts.push(chip('b', 'Windows names', ren, 'rename', 'op')); }
  // (0.8.8) Orange: a conflict is a decision to make, and red is kept for
  // what will be deleted.
  if (s.conflicts)   parts.push(chip('o', 'conflicts', s.conflicts,  'conflict',    'op'));
  parts.push(chip('', 'identical', s.equal, 'none', 'op'));
  // It looked like every other chip — pointer, hover — and did nothing at
  // all. Clicking it now shows the excluded rows, which is what a person is
  // asking for by clicking a count of them.
  if (s.excluded)    parts.push(chip('', 'excluded', s.excluded, 'excluded', 'view'));
  box.innerHTML = parts.join('');

  const data = fmtBytes(s.bytesTotal);
  const bits = [
    `${fmtCount(s.filesToProcess, true)} item${s.filesToProcess === 1 ? '' : 's'} to process`,
    `${data} to copy`,
    `${fmtCount(s.rows, true)} compared`,
  ];
  // Said in words rather than as empty rows in the grid.
  const pi = state.pairInfo;
  // Not when the list is empty: the panel in the middle of the window already
  // says it in full, and repeating it in the strip reads like a second, weaker
  // answer to the same question.
  if (state.total && pi && pi.pairs > 1 && pi.shown < pi.pairs) {
    const quiet = pi.pairs - pi.shown;
    bits.push(`${quiet} of ${pi.pairs} pairs already in sync`);
  }
  $('status-note').textContent = bits.join(' · ');
}

function isActiveFilter(key, kind) {
  return (kind === 'cmp' && cmp.cat === key) ||
         (kind === 'op' && state.view.onlyOperation === key) ||
         (kind === 'cat' && state.view.onlyCategory === key) ||
         (kind === 'view' && key === 'excluded' && !!state.view.showExcluded);
}

$('stat-chips').addEventListener('click', async e => {
  const chip = e.target.closest('.stat');
  if (!chip || !chip.dataset.key) return;
  const key = chip.dataset.key;
  // (0.9.5) A category of the COMPARE view: shown alone, in both panels.
  if (chip.dataset.kind === 'cmp') {
    cmp.cat = cmp.cat === key ? '' : key;
    await cmpLoad(true);
    return;
  }
  // The excluded count is a view switch, not an operation filter: it turns
  // the excluded rows on, and it lights up while they are showing.
  if (chip.dataset.kind === 'view' && key === 'excluded') {
    state.view.showExcluded = !state.view.showExcluded;
    const box = $('chk-excluded');
    if (box) box.checked = state.view.showExcluded;
  }
  if (chip.dataset.kind === 'op') {
    state.view.onlyOperation = state.view.onlyOperation === key ? '' : key;
    // Deliberately NOT touching state.view.showEqual here. Filtering on the
    // "identical" chip already tells the engine to include those rows; forcing
    // the switch on instead left it ticked, saved it to the preferences on the
    // next write, and it came back ticked at every launch afterwards.
  }
  renderStats();
  await refreshGrid(true);
});

// ── Compare ────────────────────────────────────────────────────────────────
function completePairs() {
  return state.job.pairs.filter(p => p.left.trim() && p.right.trim());
}

// Anything that changes WHICH folders are on screen invalidates the plan held
// in the engine. Without this, swapping the sides or loading another job left
// SYNCHRONIZE armed on the previous comparison: the dialog showed the new
// folders, the engine replayed the old plan, and a mirror went the wrong way.
function invalidateComparison(reason) {
  state.comparedPairs = null;
  // (0.9.7) The grid went on showing the old plan under the new mode (red
  // deletions of a MIRROR under UPDATE): it shows nothing until compared again.
  state.planStale = true;
  state.comparedPlan = null;
  state.stats = null;
  state.selIdx = null;
  // The scope names a folder of a tree that is about to be replaced.
  state.view.scope = null;
  renderScopeBar();
  // (0.9.5) And the COMPARE view showed the folders of the last comparison.
  cmpClear(); cmp.p = 0;
  if (isCompareOnly()) renderCompare();
  const note = $('status-note');
  if (note) note.textContent = reason || 'Folders changed: compare again.';
  renderNextStep();
  if (!state.busy) setBusyUi(false);
  refreshGrid(true).catch(() => {});
  refreshOverview().catch(() => {});
}

function pairsKey(pairs) {
  return (pairs || []).map(p => `${p.left} ${p.right}`).join('');
}

// (0.9.0) What a plan depends on besides the folders, the same list as the
// engine's planKeyOf (session.js): mode, comparison, filters, move detection,
// date repair, Windows-safe names. Changing any of them after a comparison
// kept SYNCHRONIZE armed on the old plan: compare in MIRROR, click UPDATE, and
// the confirmation said UPDATE over a MIRROR plan with its deletions.
function stableJson(v) {
  if (Array.isArray(v)) return '[' + v.map(stableJson).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined)
      .map(k => JSON.stringify(k) + ':' + stableJson(v[k])).join(',') + '}';
  }
  return JSON.stringify(v === undefined ? null : v);
}
function planKeyOf(job) {
  const s = (job && job.sync) || {};
  const custom = s.variant === 'custom';
  return stableJson({
    compare: (job && job.compare) || {},
    variant: s.variant || 'mirror',
    custom: custom ? (s.custom || null) : null,
    customChange: custom ? (s.customChange || null) : null,
    fixDatesOnly: !!s.fixDatesOnly,
    safeNames: s.safeNames === 'destination' || s.safeNames === 'both' ? s.safeNames : 'off',
  });
}
// True when it dropped the comparison.
function invalidateIfPlanChanged() {
  if (!state.comparedPlan) return false;
  if (planKeyOf(state.job) === state.comparedPlan) return false;
  invalidateComparison(isCompareOnly() ? 'Settings changed: compare again.' : 'Settings changed: compare again before synchronizing.');
  return true;
}

// (0.9.0) What must not change while a comparison or a run is going: the
// modes, the folders, the comparison method, the filter, auto-sync, and the
// settings that shape the plan. It used to be blocked for the mouse only
// (pointer-events), so Tab + Enter still swapped a pair or changed the mode
// in the middle of a run. `inert` takes the keyboard away too.
const PLAN_REGIONS = ['syncmodes', 'pairwrap', 'pair-add-row', 'seg-cmp', 'btn-filter'];
const PLAN_INPUTS  = ['st-moves', 'st-moves-name', 'st-finder', 'st-office', 'st-include', 'st-exclude', 'st-fixdates', 'st-safenames'];
function lockPlan(on, run) {
  for (const id of PLAN_REGIONS) { const el = $(id); if (el) el.inert = !!on; }
  for (const el of document.querySelectorAll('.autorow')) el.inert = !!on;
  const sb = $('sidebar'); if (sb) sb.inert = !!run;
  for (const id of PLAN_INPUTS) { const el = $(id); if (el) el.disabled = !!on; }
  for (const el of document.querySelectorAll('select.cust')) el.disabled = !!on;
}

// Called from onPathChanged, which every path edit, browse, swap, pair add or
// remove, and job load funnels through.
function invalidateIfPairsChanged() {
  if (!state.comparedPairs) return;
  if (pairsKey(completePairs()) === state.comparedPairs) return;
  invalidateComparison(isCompareOnly() ? 'The folders changed: compare again.' : 'The folders changed: compare again before synchronizing.');
}

async function doCompare() {
  if (state.busy) return;
  uiToJob();
  if (!completePairs().length) { alert('Set both folders of at least one pair first.'); return; }

  state.selIdx = null;      // the old selection indexes a tree about to vanish
  state.selPair = null;
  state.view.scope = null;  // and so does the scope
  state.ovOpen.clear();     // and so do the folders unfolded in the overview
  clearOvSel();             // and the selection made inside it
  renderScopeBar();
  state.busy = 'compare';
  state.speeds = [];
  startCompareUi('COMPARING');

  // (0.9.0) Taken BEFORE the comparison: what was compared is what was on
  // screen when COMPARE was pressed. Taken after, an edit made meanwhile was
  // armed as if it had been compared.
  const comparedPairs = pairsKey(completePairs());
  const comparedPlan  = planKeyOf(state.job);
  const res = await ipc(API.compare(state.job));

  state.busy = null;
  setBusyUi(false);
  $('btn-pause').style.display = '';

  if (!res.ok && res.offline) {
    // A drive that is not mounted: said in so many words, and the folders
    // that live on it turn red in the pair rows.
    invalidateComparison('Volume not mounted: connect it and compare again.');
    showError(res.offline.length > 1 ? 'Volumes not mounted' : 'Volume not mounted', res.error);
    offerRelinkForJob(true);
    return;
  }
  if (!res.ok) { invalidateComparison('Comparison failed: compare again.'); showError('Comparison failed', res.error); return; }

  // Aborted halfway: the tree covers only the part that was scanned. Showing
  // it is fine, arming SYNCHRONIZE on it is not — the engine refuses anyway,
  // and it used to report "completed successfully" over a partial copy.
  if (res.cancelled) {
    state.stats = null;
    // (0.9.7) Not a comparison to trust: the COMPARE panels showed the part
    // scanned as if it were everything ("nothing only here").
    state.comparedPairs = null;
    state.comparedPlan = null;
    state.planStale = false;   // the partial list stays in the grid, said as such
    cmpClear();
    if (isCompareOnly()) renderCompare();
    await refreshGrid(true);
    await refreshOverview();
    renderStats();
    setBusyUi(false);
    $('status-note').textContent = isCompareOnly() ? 'Comparison stopped before the end: compare again to see the two sides.'
      : 'Comparison stopped before the end: the list below is partial. Compare again to synchronize.';
    return;
  }

  state.stats = res.stats;
  state.comparedPairs = comparedPairs;
  state.planStale = false;
  state.comparedPlan  = comparedPlan;
  state.view.onlyOperation = '';
  state.view.onlyCategory  = '';
  renderStats();
  await refreshGrid(true);
  await refreshOverview();
  renderAutoUi();

  const notes = [];
  if (res.movesFound) notes.push(`${res.movesFound} move${res.movesFound > 1 ? 's' : ''} detected: will rename, not re-copy`);
  if (res.dbNote) notes.push(res.dbNote);
  if (res.errors && res.errors.length) notes.push(`${res.errors.length} folder(s) could not be read`);
  if (notes.length) $('status-note').textContent += ' · ' + notes.join(' · ');
  showUnreadable(res.errors);

  // A folder the job names that is not there: the rows are already red, and the
  // run will refuse. Checked again here because a drive can be reorganised
  // between opening a job and comparing it.
  await offerRelinkForJob(true);

  // Lock files nobody cleared. The comparison found them for free — it lists
  // the root of every base folder anyway.
  noteStaleLocks(res.staleLocks || []);
}

// (1.1.5) After a change of filter. A filter that only narrows the one the
// comparison on screen was made with (an exclusion added, Finder or Office
// files turned on...) is applied to it by the engine, without reading the
// folders again: on an FTP server that took minutes. Anything else, or no
// comparison to start from, compares again.
async function compareAfterFilter() {
  if (state.busy) return;
  uiToJob();
  if (!state.stats || !state.comparedPairs) return doCompare();
  const comparedPairs = pairsKey(completePairs());
  const comparedPlan  = planKeyOf(state.job);
  // Locked while the engine works, like a comparison: nothing may be
  // synchronized from the plan being replaced.
  state.busy = 'compare';
  lockPlan(true);
  $('btn-compare').disabled = true;
  $('btn-sync').disabled = true;
  let res = null;
  try { res = await API.refilter(state.job); } catch (_) { res = null; }
  if (!res || !res.ok || !res.refiltered) { state.busy = null; setBusyUi(false); return doCompare(); }
  try {
    // The row numbers changed: what pointed at the old ones goes.
    state.selIdx = null;
    state.view.scope = null;
    state.ovOpen.clear();
    clearOvSel();
    renderScopeBar();
    cmpClear();
    state.stats = res.stats;
    state.comparedPairs = comparedPairs;
    state.planStale = false;
    state.comparedPlan  = comparedPlan;
    state.view.onlyOperation = '';
    state.view.onlyCategory  = '';
    renderStats();
    await refreshGrid(true);
    await refreshOverview();
  } finally {
    state.busy = null;
    setBusyUi(false);
  }
  renderAutoUi();
}

// ── A folder the job names that is not there ───────────────────────────────
// Raised when a saved job is OPENED, which is the moment a stale path can still
// be fixed for the price of one dialog — before a comparison plans a full copy
// against it and before a run refuses. Raised again after a comparison, because
// a drive can be reorganised between the two.
//
// Every entry is a decision. Where the engine can name the folder that carries
// this pair's database under a new name it says so, and one click takes it;
// otherwise Browse opens where the folder used to be. Nothing is ever applied
// on its own — repointing a mirror at a folder nobody confirmed is how the
// wrong folder gets emptied.
let relinkEntries = [];
// Paths the user has already waved away in this session. Without this, every
// comparison against a drive that is simply not connected reopens the dialog.
const relinkDismissed = new Set();

function relinkKey(e) { return `${e.pairIndex} ${e.side} ${e.path}`; }

async function offerRelinkForJob(quiet) {
  try {
    uiToJob();
    showRelink(await API.checkJobPaths(state.job), quiet);
  } catch (_) { /* checking folders must never stop a job from opening */ }
}

// Same check, without the dialog: run while the user edits a path, so the red
// appears the moment a folder stops resolving and clears the moment it does.
let pathCheckTimer = null;
function recheckPathsSoon() {
  clearTimeout(pathCheckTimer);
  pathCheckTimer = setTimeout(async () => {
    try {
      uiToJob();
      const list = await API.checkJobPaths(state.job);
      state.missingPaths = list;
      markMissingPaths(list);
      renderMissingBadge(list.filter(e => !relinkDismissed.has(relinkKey(e))).length);
    } catch (_) {}
  }, 500);
}

function showRelink(list, quiet) {
  // The red on the rows shows EVERY missing folder, including the ones already
  // waved away. Dismissing only silences the dialog.
  state.missingPaths = list || [];
  markMissingPaths(state.missingPaths);
  const fresh = (list || []).filter(e => !relinkDismissed.has(relinkKey(e)));
  relinkEntries = fresh.map(e => Object.assign({}, e, { chosen: null }));
  renderMissingBadge(relinkEntries.length);
  // At launch the window only marks it. A NAS that is not mounted yet is the
  // normal state of a morning, and a dialog in the face at every start is how
  // a warning stops being read.
  if (!relinkEntries.length || quiet) return;

  const n = relinkEntries.length;
  const named = state.job && state.job.name ? `"${state.job.name}"` : 'this job';
  $('rl-title').textContent = n > 1
    ? `${n} folders this job uses are missing`
    : 'A folder this job uses is missing';
  $('rl-sub').innerHTML =
    `${esc(named)} points at ${n > 1 ? 'folders that are' : 'a folder that is'} not there. ` +
    `Point ${n > 1 ? 'them' : 'it'} at the right place now, or open the job as it is and fix it later: ` +
    `comparing against a missing folder plans a copy of everything into it.`;
  renderRelinkList();
  $('ov-relink').classList.add('open');
}

function renderRelinkList() {
  $('rl-list').innerHTML = relinkEntries.map((e, i) => {
    const where = e.side === 'left' ? 'Source' : 'Destination';
    const tag = [e.label, where].filter(Boolean).join(' · ');
    if (e.chosen) {
      return `<div class="rl-row done" data-i="${i}">
        <div class="rl-hd"><span class="rl-tag">${esc(tag)}</span><span class="rl-state">will be used</span></div>
        <div class="rl-path ok">${esc(e.chosen)}</div>
        <div class="rl-acts"><button class="rl-btn" data-a="undo">Undo</button>
        <button class="rl-btn" data-a="browse">Choose another…</button></div>
      </div>`;
    }
    const hist = e.hadHistory
      ? `<div class="rl-note">Synchronized ${e.lastRun ? 'on ' + esc(new Date(e.lastRun).toLocaleDateString()) : 'before'}` +
        `${e.items ? `, holding ${fmtCount(e.items, true)} items` : ''}.</div>`
      : '';
    return `<div class="rl-row" data-i="${i}">
      <div class="rl-hd"><span class="rl-tag">${esc(tag)}</span><span class="rl-state">${e.offline ? esc(e.offline) + ' not mounted' : 'missing'}</span></div>
      <div class="rl-path gone">${esc(e.path)}</div>
      ${hist}
      <div class="rl-acts"><button class="rl-btn" data-a="browse">Browse…</button></div>
    </div>`;
  }).join('');
  $('rl-apply').disabled = !relinkEntries.some(e => e.chosen);
}

$('rl-list').addEventListener('click', async e => {
  const btn = e.target.closest('.rl-btn[data-a]');
  if (!btn) return;
  const row = btn.closest('.rl-row');
  const item = relinkEntries[Number(row.dataset.i)];
  if (!item) return;
  if (btn.dataset.a === 'undo') item.chosen = null;
  if (btn.dataset.a === 'browse') {
    const side = item.side === 'left' ? 'Source folder' : 'Destination folder';
    // Opens where the folder used to be: in the renamed case the parent is
    // still there, with the folder under its new name sitting in it.
    const p = await API.browseFolder(`${side}: ${item.label || 'pair'}`, item.path);
    if (!p) return;
    item.chosen = p;
  }
  renderRelinkList();
});

// Writes the confirmed paths into the job — those rows, those sides, nothing
// else — and drops any comparison that was made against the old ones.
async function applyRelink() {
  const done = relinkEntries.filter(e => e.chosen);
  $('ov-relink').classList.remove('open');
  if (!done.length) return;
  uiToJob();
  const pairs = ensurePairs(state.job).pairs;
  for (const e of done) {
    if (!pairs[e.pairIndex]) continue;
    setPairPath(pairs[e.pairIndex], e.side === 'left' ? 'left' : 'right', e.chosen);
  }
  jobToUi();
  persist();
  invalidateComparison('Folders changed: compare again.');
  renderMissingBadge(relinkEntries.length - done.length);
  relinkEntries = [];
  recheckPathsSoon();
  $('status-note').textContent = done.length > 1
    ? `${done.length} folders repointed. Compare again.`
    : `${done[0].side === 'left' ? 'Source' : 'Destination'} of pair ${done[0].pair} now points at ${done[0].chosen}.`;
}

function dismissRelink() {
  for (const e of relinkEntries) relinkDismissed.add(relinkKey(e));
  $('ov-relink').classList.remove('open');
  renderMissingBadge(relinkEntries.length);
  relinkEntries = [];
}

// Waved away, or found at startup: the dialog is gone but the problem is not.
// A line in the status strip keeps it one click away instead of silent.
function renderMissingBadge(n) {
  const el = $('missing-badge');
  if (!el) return;
  el.style.display = n > 0 ? '' : 'none';
  // A drive that is not mounted is named: "NAS_EDIT not mounted" says what to
  // do, "2 folders missing" makes you go and find out.
  const vols = [...new Set((state.missingPaths || []).filter(e => e.offline).map(e => e.offline))];
  const allOffline = (state.missingPaths || []).length && (state.missingPaths || []).every(e => e.offline);
  el.textContent = n <= 0 ? ''
    : allOffline ? `${vols.join(', ')} not mounted`
    : `${n} folder${n > 1 ? 's' : ''} missing: fix`;
}

// ── Lock files a previous run left behind ──────────────────────────────────
// syncto locks each folder it writes to and clears the lock when it finishes.
// A run that never finished — a crash, a cable pulled, a NAS that went to
// sleep — leaves the file there. The next run clears it by itself, but only if
// there IS a next run on that folder, so one can sit on a share for months.
//
// The comparison already lists the root of every base folder, so noticing one
// costs nothing. Removing one does not: it is the single thing standing between
// two machines writing the same files, so it is never done on the way past.
let staleLocks = [];

function renderLockBadge() {
  const el = $('lock-badge');
  if (!el) return;
  const n = staleLocks.length;
  el.style.display = n > 0 ? '' : 'none';
  el.disabled = false;
  el.textContent = n > 0
    ? `${n} leftover lock${n > 1 ? 's' : ''}: clear`
    : '';
}

function noteStaleLocks(list) {
  staleLocks = list || [];
  renderLockBadge();
}

async function clearStaleLocksNow() {
  if (!staleLocks.length) return;
  const el = $('lock-badge');
  el.disabled = true;
  el.textContent = 'Checking…';
  // Checking can take a full minute per lock: the file is watched for life
  // signs before anything is removed, exactly as a waiting run would.
  // (0.9.0) The countdown the engine sends is shown (it was never listened to).
  const off = API.onLockProgress(st => {
    if (st && st.takingOver) el.textContent = 'Removing…';
    else if (st && st.secondsLeft != null) el.textContent = `Checking… ${st.secondsLeft} s`;
  });
  const res = await ipc(API.clearLocks(state.job, staleLocks));
  if (typeof off === 'function') off();
  if (!res || !res.ok) {
    renderLockBadge();
    showError('Could not clear the lock files', (res && res.error) || 'Unknown error');
    return;
  }
  const by = k => res.results.filter(r => r.status === k).length;
  const removed = by('removed'), alive = by('alive'), failed = by('failed');
  staleLocks = staleLocks.filter((_, i) =>
    res.results[i] && res.results[i].status === 'failed');
  renderLockBadge();
  const bits = [];
  if (removed) bits.push(`${removed} leftover lock${removed > 1 ? 's' : ''} removed`);
  if (alive)   bits.push(`${alive} still in use: left alone`);
  if (failed)  bits.push(`${failed} could not be removed`);
  $('status-note').textContent = bits.join(' · ') || 'Nothing to clear.';
}

// ── Synchronize ────────────────────────────────────────────────────────────
// Anything that would make the run refuse is checked here, while the settings
// are still one click away. A NAS with no working recycle bin used to be
// discovered file by file, mid-run, after the run had already given up.
async function checkBeforeSync() {
  let res;
  try { res = await API.preflight(state.job); }
  catch (_) { return true; }          // the engine refuses again if need be
  if (!res.ok || !res.warnings.length) return true;
  const tag = w => w.label ? '[' + esc(w.label) + '] ' : '';

  // A disk with no trash does not stop the run: the files there are deleted
  // for good, and this is where the person learns it — before, not after.
  const notices = res.warnings.filter(w => w.notice);
  if (notices.length) {
    // (0.8.8) The line above said "moved to the trash" for every removal; on
    // the folders below there is none. Said once, without contradiction.
    if (state.cfTrashLine >= 0 && notices.some(w => w.noTrash)) {
      const line = $('cf-warn-body').children[state.cfTrashLine];
      if (line) line.textContent = line.textContent.replace(/will be moved to the trash\.$/,
        'will be moved to the trash, except in the folders below, which have none.');
    }
    $('cf-warn').style.display = '';
    $('cf-warn-body').insertAdjacentHTML('beforeend', notices
      .map(w => `<div class="err-item">${tag(w)}${esc(w.message)}</div>`).join(''));
  }
  const blocking = res.warnings.filter(w => !w.notice);
  if (!blocking.length) return true;

  $('cf-block').style.display = '';
  $('cf-block-body').innerHTML = blocking
    .map(w => `<div class="err-item">${w.label ? '[' + esc(w.label) + '] ' : ''}${esc(w.message)}</div>`)
    .join('');
  $('cf-ok').disabled = true;
  $('btn-cf-settings').style.display = '';
  return false;
}

// The names the buttons show. At module scope because two windows say them:
// the confirmation, and the auto-sync card — which used to print the internal
// key ("twoWay") because the map was local to the other one.
// (0.8.8) Spelt as on the buttons.
const VARIANT_LABEL = { twoWay: '2 WAYS', mirror: 'MIRROR', update: 'UPDATE', custom: 'CUSTOM' };

// What the run will really do about proof. The read-back can be turned off
// for the job, so promising "verified copy" regardless is a promise the
// summary then takes back two hours later.
function verificationPhrase() {
  return state.job.sync.readBack === false ? 'copied, NOT read back' : 'verified copy (xxHash64)';
}

function askConfirm() {
  // (0.9.5) A job in COMPARE mode never synchronizes (the engine refuses too).
  if (isCompareOnly()) return;
  uiToJob();
  // (0.9.0) Last line of defence in the window (the engine checks too).
  if (invalidateIfPlanChanged()) return;
  const s = state.stats;
  if (!s) return;
  const j = state.job;
  const CMP_LBL = { timeSize: 'time & size', content: 'content', size: 'size' };

  const np = completePairs().length;
  $('cf-sub').textContent =
    `${np} pair${np > 1 ? 's' : ''} · ${VARIANT_LABEL[j.sync.variant] || j.sync.variant} · compared by ${CMP_LBL[j.compare.compareVariant]} · ${verificationPhrase()}`;
  const cfCells = [
    ['Create', s.createLeft + s.createRight],
    ['Update', s.updateLeft + s.updateRight],
    ['Remove', s.deleteLeft + s.deleteRight],
    ['Data', fmtBytes(s.bytesTotal)],
    ['Conflicts', s.conflicts],
    ['Excluded', s.excluded],
  ];
  if (s.moveLeft + s.moveRight) cfCells.splice(3, 0, ['Move (rename)', s.moveLeft + s.moveRight]);
  const renames = (s.renameLeft || 0) + (s.renameRight || 0);
  if (renames) cfCells.splice(3, 0, ['Windows names', renames]);
  $('cf-grid').innerHTML = cfCells
    .map(([l, v]) => `<div class="srow"><div class="sr-lbl">${l}</div><div class="sr-val">${typeof v === 'number' ? fmtCount(v, true) : v}</div></div>`).join('');

  const warns = [];
  const removals = s.deleteLeft + s.deleteRight;
  if (removals) {
    const how = j.sync.deletion === 'permanent' ? 'deleted permanently'
              : j.sync.deletion === 'versioning' ? 'moved to the revision folder'
              : 'moved to the trash';
    warns.push(`${removals} item${removals > 1 ? 's' : ''} will be ${how}.`);
    state.cfTrashLine = j.sync.deletion === 'recycler' ? warns.length - 1 : -1;
  }
  // (0.8.9) Renaming the source's own files is the one change a project file
  // (Premiere, Resolve, After Effects) notices: its media go offline.
  if (s.renameLeft) {
    const ex = (s.renameList || []).filter(x => x.side === 'left').slice(0, 3).map(x => `"${x.from}"`).join(', ');
    warns.push(`${s.renameLeft} item${s.renameLeft > 1 ? 's' : ''} in the SOURCE will be renamed for Windows (${ex}${s.renameLeft > 3 ? ', …' : ''}). ` +
      'Projects that use them (Premiere, Resolve, After Effects…) will lose their links.');
  }
  if (s.renameRight) warns.push(`${s.renameRight} item${s.renameRight > 1 ? 's' : ''} in the destination will be renamed for Windows.`);
  if (s.conflicts) warns.push(`${s.conflicts} conflict${s.conflicts > 1 ? 's' : ''} will be skipped: resolve them by clicking their action cell.`);
  const changed = s.createLeft + s.createRight + s.updateLeft + s.updateRight + removals;
  if (changed >= 10 && changed > 0.5 * s.rows && (removals || s.updateLeft + s.updateRight)) {
    warns.push('More than half of the compared items are about to change. Check that both folders are the ones you meant.');
  }
  $('cf-warn').style.display = warns.length ? '' : 'none';
  if (!removals) state.cfTrashLine = -1;
  $('cf-warn-body').innerHTML = warns.map(w => `<div class="err-item">${esc(w)}</div>`).join('');

  // Reset from a previous pass before the check runs again.
  $('cf-block').style.display = 'none';
  $('btn-cf-settings').style.display = 'none';
  // Disabled until the preflight answers. It runs a real probe against the
  // destination — slow on a NAS or over SFTP — and the button used to be live
  // for that whole round trip, so a quick click started a run the check was
  // about to refuse.
  $('cf-ok').disabled = true;
  $('ov-confirm').classList.add('open');
  checkBeforeSync().then(okToRun => { if (okToRun) $('cf-ok').disabled = false; });
}

async function doSync() {
  $('ov-confirm').classList.remove('open');
  if (state.busy) return;
  uiToJob();
  state.busy = 'sync';
  state.checkSkipped = false;
  startRunUi('Synchronizing…');

  const res = await ipc(API.sync(state.job));

  state.busy = null;
  setBusyUi(false);
  if (!res.ok) {
    // The phone still has to ring. A run that FAILED is the one the person
    // away from the screen most needs to hear about, and this path used to
    // return before the notification was ever sent.
    notifyRunFailed(res.error);
    showError('Synchronization failed', res.error);
    return;
  }
  dropCarriedPaths(res);
  showSummary(res);
  setRecheck('busy', 'Comparing both folders again to confirm the result…');
  await doCompareQuiet();
  // Last, so the countdown is drawn over the summary. (1.1.0) Not after a run
  // started from Companion: nobody here asked for this machine to sleep.
  if (state.remoteRun) { API.ntfyRun(res, state.job.name).catch(() => {}); return; }
  await afterRun(res);
}

// Re-compare after a run so the grid reflects reality without a full re-render
// of the user's intent. Silent: no dialogs. Guarded: it must never race a run
// the user just started, and the previous selection indexes a tree that no
// longer exists.
// The line on the summary card that says the folders are being compared again.
function setRecheck(stateName, text) {
  const box = $('sum-recheck');
  if (!box) return;
  if (!stateName) { box.style.display = 'none'; return; }
  box.style.display = '';
  box.className = 'sum-recheck ' + stateName;
  $('sum-recheck-txt').textContent = text;
}

async function doCompareQuiet() {
  if (state.busy) return;
  // It never claimed the busy flag, so COMPARE and SYNCHRONIZE were live while
  // it ran. A second compare would then close the filesystem pool underneath
  // this one and reassign its sessions — phantom I/O errors, or two trees
  // mixed into one. The buttons stay disabled until it is done.
  state.busy = 'compare';
  $('btn-compare').disabled = true;
  $('btn-sync').disabled = true;
  // Nothing here can be paused, so the button must not sit there offering to.
  $('btn-pause').style.display = 'none';
  state.selIdx = null;
  // It used to run with nothing on screen at all: a few seconds — minutes on a
  // big tree — of a window that answers to nothing, right after a run, which
  // reads as a crash. It is a comparison, so it says so, in the strip.
  startCompareUi('COMPARING');
  $('pb-ring').classList.add('spin');
  $('pb-pct').textContent = '';
  let res;
  const comparedPairs = pairsKey(completePairs());
  const comparedPlan  = planKeyOf(state.job);
  try {
    res = await ipc(API.compare(state.job));
  } finally {
    state.busy = null;
    $('pb-ring').classList.remove('spin');
    $('btn-pause').style.display = '';
    setBusyUi(false);
  }
  // (0.9.0) Stopped with STOP is not a failure, and is not said as one.
  if (res && res.cancelled) {
    invalidateComparison('The check after the run was stopped: compare again to synchronize.');
    setRecheck(null);
    return;
  }
  if (!res || !res.ok) {
    invalidateComparison(isCompareOnly() ? 'Compare again.' : 'Compare again to synchronize.');
    setRecheck('ko', 'The folders could not be compared again: press Compare when you are ready.');
    return;
  }
  state.stats = res.stats;
  state.comparedPairs = comparedPairs;
  state.planStale = false;
  state.comparedPlan  = comparedPlan;
  renderStats();
  await refreshGrid(true);
  await refreshOverview();
  renderAutoUi();
  const left = res.stats.filesToProcess + (res.stats.conflicts || 0);
  setRecheck(left ? 'ko' : 'ok', left
    ? `Compared again: ${left} item${left > 1 ? 's' : ''} still need attention.`
    : 'Compared again: both folders now match.');
}

// ── Progress panel ─────────────────────────────────────────────────────────
const RING_LEN = 169.6;       // inner ring, r = 27

// (0.8.7) The title names the pass going on: copying, then reading back.
function runTitle(pass, paused, retrying) {
  if (paused) return 'PAUSED';
  // (1.1.4) Waiting to try a file again: said, or the run looks frozen.
  if (retrying) return 'RETRYING';
  // (0.8.8) Waiting for another machine's lock: one word, in capitals like
  // every other title; who and how long go on the line below.
  if (pass === 'lock') return 'WAITING';
  // (0.9.5) A copy from the COMPARE panels says what it is.
  return pass === 'verify' ? 'VERIFYING' : pass === 'cleanup' ? 'FINISHING' : state.runKind === 'copy' ? 'COPYING' : 'SYNCHRONIZING';
}

// (0.8.8) Everything a run's strip starts with, for a manual run AND for
// auto-sync: the auto-sync path forgot the labels (its tiles read "Items
// scanned", "Scan rate"), the Removed tile and the spinning ring of the
// comparison before it.
function startRunUi(title) {
  state.paused = false;
  state.speeds = [];
  state.runPass = 'copy';
  state.runRetry = false;
  state.lastWillVerify = undefined;
  setBusyUi(true, title, true);
  $('pb-title').textContent = runTitle('copy', false);
  $('pb-ring').classList.remove('spin');
  setStatLabels('Files', 'Left to copy', 'Speed', 'Total ETA');
  // The list follows the files in progress until the user scrolls it.
  state.followRun = true;
}

// (0.8.8) Same for a comparison: the one after a run and auto-sync's
// comparison started at the previous comparison's 99 %.
function startCompareUi(title) {
  setBusyUi(true, title);
  $('btn-pause').style.display = 'none';
  resetCompareProgress();
}

function setBusyUi(on, title, steps) {
  $('bottombar').classList.toggle('open', on);
  // A RUN — the thing with passes — keeps the strip at the bottom like a
  // comparison, with its passes and direction of travel added. The list above
  // stays in view and empties as the files land.
  $('bottombar').classList.toggle('run', !!(on && steps));
  // A comparison wears the same strip as a run — big ring, big title, an
  // outline that breathes — in the blue of the COMPARE button.
  $('bottombar').classList.toggle('live', !!on);
  $('bottombar').classList.toggle('cmp', !!(on && !steps));
  document.getElementById('app').classList.toggle('running', !!(on && steps));
  // Only a synchronization has passes. A comparison is one sweep, and drawing
  // a "Verify" step beside it would promise something that is not happening.
  $('pb-steps').style.display = (on && steps) ? '' : 'none';
  if (on && steps) renderSteps('copy');
  lockPlan(!!on, !!(on && steps));
  $('btn-compare').disabled = on;
  // (1.2.2) The three actions stay on screen during a run: all disabled.
  $('btn-verify').disabled = on;
  $('btn-sync').disabled = on || isCompareOnly() || (isAutoOn() ? false : (!state.stats || state.stats.filesToProcess === 0));
  $('btn-abort').style.display = on ? '' : 'none';
  if (!on) { $('btn-skipcheck').style.display = 'none'; $('bottombar').classList.remove('retrying'); }
  if (on) {
    $('pb-pct').textContent = '0%';
    $('pb-ring').setAttribute('stroke-dashoffset', RING_LEN);
    $('s-files').textContent = '—'; $('s-size').textContent = '—';
    $('s-spd').textContent = '—'; $('s-eta').textContent = '—';
    renderErrBadge(0);
    $('pb-file').textContent = '';
    renderPairTile({ pair: 1, pairs: completePairs().length || 1 });
    if (title) $('pb-title').textContent = title;
    state.paused = false;
    const bar = $('bottombar');
    bar.classList.remove('paused');
    const cmp = !steps;
    bar.style.setProperty('--pb-color',  cmp ? 'var(--cmp)' : 'var(--green)');
    bar.style.setProperty('--pb-color2', cmp ? 'var(--cmp)' : 'var(--green)');
    bar.style.setProperty('--pb-glow',   cmp ? 'var(--cmp-g)' : 'var(--green-g)');
    $('pb-title').style.color = '';
    const lbl = $('btn-pause-lbl'), ico = $('btn-pause-ico');
    if (lbl) lbl.textContent = 'PAUSE';
    if (ico) ico.innerHTML = '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>';
    $('btn-pause').classList.remove('go');
    drawSpark([]);
  }
}

// ── Comparison progress ────────────────────────────────────────────────────
// Walking a tree has no total you can know in advance — you find out how big it
// is by finishing. The old code dealt with that by filling the ring over every
// 500 items scanned and starting again, which on a large multi-pair job fills,
// empties and refills for minutes on end. That is not "unknown", it is a
// progress bar that lies, and it tells you less than nothing.
//
// Two honest answers instead:
//
//   • The database remembers how many items these folders held last time. For
//     a backup that runs regularly that is a good estimate, so show a real
//     percentage and call it approximate. Capped at 99 % — the run is not over
//     until it says it is.
//   • No database yet (first comparison of this pair): no percentage at all.
//     The ring spins, and the count of items scanned goes in the middle where
//     the percentage would be. A number that only ever grows.
//
// Across pairs the figures are running totals, and the ring's own progress is
// (finished pairs + fraction of the current one) / pairs. Nothing goes
// backwards, at a pair boundary or anywhere else.
let cmpMaxFrac = 0;

// The four tiles are the same boxes in both phases, so they have to say what
// they are actually showing. During a copy: files done, data left, speed, ETA.
// During a comparison there IS no data left and no ETA — there is a count of
// what has been looked at, how long it has been going, and how fast. Leaving
// the copy labels up made people read "ETA 4s" as four seconds to the end.
function setStatLabels(files, size, spd, eta) {
  const put = (id, t) => { const e = $(id); if (e) e.textContent = t; };
  put('s-files-lbl', files); put('s-size-lbl', size);
  put('s-spd-lbl', spd);     put('s-eta-lbl', eta);
}

function resetCompareProgress() {
  cmpMaxFrac = 0;
  $('pb-ring').classList.remove('spin');
  setStatLabels('Items scanned', 'Data read', 'Scan rate', 'Elapsed');
}

API.onCompareProgress(p => {
  const pairs = Math.max(1, p.pairs || 1);
  const done  = p.pairIndex || 0;
  renderPairTile(p);
  $('pb-file').textContent = p.current || '';

  const scanned = p.scannedTotal != null ? p.scannedTotal : (p.scanned || 0);
  $('s-files').textContent = fmtCount(scanned, true);
  const bytes = p.bytesTotal != null ? p.bytesTotal : (p.bytes || 0);
  $('s-size').textContent = bytes ? fmtBytes(bytes) + ' read' : '—';

  // Elapsed time, and how fast the scan is going. Neither needs a total to be
  // true, and together they answer "is this thing moving?".
  const ms = p.elapsedMs || 0;
  $('s-eta').textContent = ms >= 1000 ? fmtEta(Math.round(ms / 1000)) : '—';
  // Computed from milliseconds, not from whole seconds: a scan that reaches
  // 22 000 items in the first second showed a blank rate, which is the moment
  // someone is most likely to be wondering whether anything is happening.
  $('s-spd').textContent = ms >= 400
    ? fmtCount(Math.round(scanned / (ms / 1000)), true) + ' items/s'
    : '—';

  const ring = $('pb-ring');
  if (p.expected > 0) {
    ring.classList.remove('spin');
    const inPair = Math.min((p.scanned || 0) / p.expected, 0.99);
    const frac = Math.min((done + inPair) / pairs, 0.99);
    cmpMaxFrac = Math.max(cmpMaxFrac, frac);      // never let it fall back
    ring.setAttribute('stroke-dashoffset', RING_LEN * (1 - cmpMaxFrac));
    $('pb-pct').textContent = Math.round(cmpMaxFrac * 100) + '%';
  } else {
    // Honest about not knowing: a spinning arc, and the real count in the
    // middle instead of a percentage that would be made up.
    ring.classList.add('spin');
    ring.setAttribute('stroke-dashoffset', RING_LEN * 0.75);
    $('pb-pct').textContent = scanned >= 1000
      ? (scanned / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
      : String(scanned);
  }
});

// The last segment of a path — a folder field can hold a whole URL, and what
// identifies a side on screen is its folder, not its address.
function tailName(p) {
  const s = String(p || '').replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return (i >= 0 ? s.slice(i + 1) : s) || s || '—';
}

// (1.2.0) The first tile: the pair going on, and which way the files go.
// `way` is the side being written to (or read back from): in a two-way run
// the arrow turns round between two files, which no counter can tell you.
function renderPairTile(p) {
  const pairs = (state.job && state.job.pairs) || [];
  const n = p.pairs || pairs.length || 1;
  const pair = pairs[(p.pair || 1) - 1] || pairs[0] || {};
  $('s-pair-lbl').textContent = n > 1 ? `Pair ${p.pair || 1}/${n}` : 'Folders';
  $('pf-left-name').textContent  = tailName(pair.left);
  $('pf-right-name').textContent = tailName(pair.right);
  $('s-pair').dataset.tip = (pair.left || '') + ' → ' + (pair.right || '');
  const way = p.pass === 'cleanup' ? '' : p.way;
  $('pf-arrow').textContent = way === 'left' ? '←' : '→';
  $('s-pair').className = 'sval' + (way === 'right' ? ' to-right' : way === 'left' ? ' to-left' : '');
}

// (1.2.0) Errors so far, beside the title: only when there is one. A click
// shows the first failed row in the list (and stops following the work).
function renderErrBadge(n) {
  const b = $('pb-err');
  b.style.display = n ? '' : 'none';
  b.textContent = n ? `${fmtCount(n, true)} ERROR${n > 1 ? 'S' : ''}` : '';
}

// (1.2.0) The list keeps every row during a run, each filled as its file
// goes; the window asks for it again a couple of times a second, and scrolls
// to the first file in progress when it is out of view.
function followRow(i) {
  const sc = $('gridscroll');
  const top = i * ROWH;
  if (top < sc.scrollTop || top + ROWH > sc.scrollTop + sc.clientHeight) {
    sc.scrollTop = Math.max(0, top - 2 * ROWH);
  }
}
let runGridAt = 0, runGridBusy = false, runOvAt = 0;
async function refreshRunGrid() {
  const t = Date.now();
  if (runGridBusy || t - runGridAt < 400) return;
  runGridAt = t; runGridBusy = true;
  try {
    const res = await API.getRows(0, 1, Object.assign({}, state.view, { live: true }));
    state.total = res.total;
    state.runFailed = res.failed;
    $('gridspacer').style.height = (state.total * ROWH) + 'px';
    $('gridscroll').style.display = state.total ? '' : 'none';
    $('gridempty').style.display  = state.total ? 'none' : '';
    if (!state.total) renderEmptyState(res);
    if (state.followRun && res.live >= 0) followRow(res.live);
    state.rows.clear();
    await renderWindow();
    // The overview on the left empties with the list: once a second is
    // plenty for a panel of folders.
    if (t - runOvAt >= 1000) { runOvAt = t; await refreshOverview(); }
  } catch (_) { /* a missed refresh is caught up by the next one */ }
  finally { runGridBusy = false; }
}

API.onSyncProgress(p => {
  // (0.9.5) The grid is not on screen in COMPARE mode: nothing to empty.
  if (state.busy === 'sync' && !isCompareOnly()) refreshRunGrid();
  // Waiting on another machine's lock: no throughput to show, just who and how long.
  if (p.phase === 'lock') {
    renderPairTile(Object.assign({}, p, { way: '' }));
    state.runPass = 'lock';
    $('pb-title').textContent = runTitle('lock', state.paused);
    $('pb-file').textContent  = p.current || '';
    $('pb-pct').textContent   = '…';
    renderSteps(null, state.lastWillVerify);   // no step is running yet
    return;
  }
  // (0.8.8) A status line with no figures (the end of a run, while the locks
  // are released): it updates the line and the title, nothing else. Read as a
  // full event it dropped the strip to 0 %, "undefined / undefined", errors 0,
  // and brought back a ticked "Verify" step on a run with no read-back.
  if (p.bytesTotal == null && p.itemsTotal == null && p.filesTotal == null) {
    if (p.current) $('pb-file').textContent = p.current;
    if (p.pass) {
      state.runPass = p.pass;
      $('pb-title').textContent = runTitle(p.pass, state.paused);
      renderSteps(p.pass, state.lastWillVerify);
    }
    return;
  }
  if (p.willVerify != null) state.lastWillVerify = p.willVerify;
  // The whole run (copy and read-back together): outer ring and top bar.
  // (0.8.8) No bytes to move (deletions, folders, moves only): every operation
  // counts, so a run that only deletes no longer sits at 0 %.
  const pct = p.bytesTotal > 0 ? Math.min(100, (p.bytesDone / p.bytesTotal) * 100)
            : p.itemsTotal > 0 ? (p.itemsDone / p.itemsTotal) * 100
            : p.filesTotal > 0 ? (p.filesDone / p.filesTotal) * 100 : 0;
  // The big figure and the main (inner) ring: the whole synchronization, every
  // pair, copy and read-back together, so it never goes back to 0 between
  // pairs. The thin outer ring and the line under the figure: the pass going
  // on (copy, then read-back) in the pair going on. A pass with no bytes to
  // move (deletions only) follows the whole run.
  const passPct = p.pass === 'cleanup' ? 100          // nothing left to move
    : p.passBytesTotal > 0
    ? Math.min(100, Math.max(0, (p.passBytesDone || 0) / p.passBytesTotal) * 100) : pct;
  $('pb-pct').textContent = Math.round(pct) + '%';
  $('pb-ring').setAttribute('stroke-dashoffset', RING_LEN * (1 - pct / 100));
  // (1.2.0) The files in progress are on the list, filling: no file line.
  $('pb-file').textContent = '';

  // The verification pass gets its own identity, like ingesto: blue everywhere
  // — title, ring, top bar and the step chips — so a read-back is never
  // mistaken for a stall. The colour variables live on #bottombar because the
  // top fill bar is a sibling of .pb-inner and would not inherit them otherwise.
  const verifying = p.pass === 'verify';
  // SKIP CHECK exists during the read-back only, and once it was clicked the
  // read-back is ending: it is not offered again in this run.
  $('btn-skipcheck').style.display = verifying && state.busy === 'sync' && !state.checkSkipped ? '' : 'none';
  const bar = $('bottombar');
  const tint = p.retry ? 'var(--orange)' : verifying ? 'var(--blue)' : 'var(--green)';
  bar.style.setProperty('--pb-color',  tint);
  bar.style.setProperty('--pb-color2', tint);
  bar.style.setProperty('--pb-glow',   verifying ? 'rgba(77,144,240,.45)' : 'var(--green-g)');
  renderSteps(p.pass, state.lastWillVerify, Math.round(passPct));   // willVerify remembered: not every event carries it (0.8.8)
  renderPairTile(p);
  $('s-files').innerHTML   = `${fmtCount(p.filesDone, true)}<span class="stot"> / ${fmtCount(p.filesTotal, true)}</span>`;
  // The bytes of the pass that is running, not of the whole run: the ring
  // counts the copy and the read-back together, so this tile used to read
  // twice the size of the folder the overview had just listed.
  $('s-size').textContent  = fmtBytes(Math.max(0, (p.passBytesTotal || 0) - (p.passBytesDone || 0)));
  $('s-size-lbl').textContent = verifying ? 'Left to verify' : 'Left to copy';
  $('s-spd').textContent   = fmtSpeed(p.bytesPerSec);
  $('s-eta').textContent   = fmtEta(p.etaSec);
  renderErrBadge(p.errors || 0);
  const title = $('pb-title');
  // After the verification pass only folder deletions and pruning remain —
  // nothing is being copied, so the title must not claim it is.
  // (0.8.7) The title names the pass: SYNCHRONIZING while copying, VERIFYING
  // while reading back (in blue), FINISHING for the tail. Noar's choice; until
  // 0.8.6 it said SYNCHRONIZING for the whole run.
  state.runPass = p.pass;
  // (0.8.8) The button is the authority on PAUSED: an event sent just before
  // the engine saw the click arrives with paused:false and used to switch the
  // strip back to running while the button said RESUME.
  const paused = !!(p.paused || state.paused);
  state.runRetry = !!p.retry;
  title.textContent = runTitle(p.pass, paused, state.runRetry);
  bar.classList.toggle('paused', paused);
  // A retry waits several seconds with nothing moving: the strip says which
  // file, which attempt and how long, or the run looks frozen.
  bar.classList.toggle('retrying', !!(p.retry && !paused));
  if (p.retry) {
    // The attempt first: a long path is cut at the end of the line.
    const secs = p.retry.until ? Math.max(0, Math.ceil((p.retry.until - Date.now()) / 1000)) : p.retry.seconds;
    $('pb-file').textContent = `Attempt ${p.retry.attempt + 1} of ${p.retry.max + 1} in ${secs} s: ${p.retry.label}`;
  }
  // The colour comes from --pb-color on the strip (green, blue while reading
  // back, grey when paused) — not from an inline style that would outlast it.
  title.style.color = '';

  // Sampled about twice a second. Pushed per event it held the last quarter
  // of a second at a high file rate — a line of noise rather than a trend —
  // and redrew two SVG shapes each time.
  const nowMs = Date.now();
  if (nowMs - (state.lastSpeedAt || 0) >= 500) {
    state.lastSpeedAt = nowMs;
    state.speeds.push(p.bytesPerSec || 0);
    if (state.speeds.length > 70) state.speeds.shift();
    drawSpark(state.speeds);
  }
});

// ── The passes of a run, drawn as steps ────────────────────────────────────
// Announced before they happen. A verification pass that only appears once it
// starts looks like the copy has stalled — which is exactly what people
// reported. Shown from the moment SYNCHRONIZE is pressed, with the pass that
// is running lit in its own colour.
//
// The list depends on the copy level, because it is not the same run: only
// SECURE reads everything back. Claiming a verification step at a level that
// does not perform one would be worse than showing none.
const ICO_STEP_OK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';

// Always the same three: syncto has one copy mode, and every run reads back
// what it wrote. Announcing the verification before it starts is the point —
// a pass that appears out of nowhere looks like the copy has stalled.
const RUN_STEPS = [
  { key: 'copy',    cls: 'copy',   label: 'Copy' },
  { key: 'verify',  cls: 'verify', label: 'Verify' },
  { key: 'cleanup', cls: 'tail',   label: 'Finish' },
];

// pass: 'copy' | 'verify' | 'cleanup' | null (nothing running yet)
// verifying: false when the read-back is off for this run — the step is then
// dropped rather than drawn and never reached.
// Built once per run, then only the classes change. Rewriting the innerHTML
// on every progress event meant parsing HTML and recalculating style several
// times a second, for three chips that do not move.
let stepsShape = '';
// pct: how far the pass going on has got, shown in its chip (1.2.0).
function renderSteps(pass, verifying, pct) {
  const box = $('pb-steps');
  if (!box) return;
  const steps = verifying === false ? RUN_STEPS.filter(s => s.key !== 'verify') : RUN_STEPS;
  const shape = steps.map(s => s.key).join(',');
  if (shape !== stepsShape) {
    stepsShape = shape;
    box.innerHTML = steps.map((s, i) =>
      (i ? '<span class="pb-step-sep"></span>' : '') +
      `<span class="pb-step ${s.cls}" data-step="${s.key}"><span class="mark"></span>${esc(s.label)}<span class="pct"></span></span>`
    ).join('');
  }
  const at = steps.findIndex(s => s.key === pass);
  steps.forEach((s, i) => {
    const el = box.querySelector(`[data-step="${s.key}"]`);
    if (!el) return;
    const state_ = at < 0 ? '' : i < at ? 'done' : i === at ? 'on' : '';
    el.querySelector('.pct').textContent = state_ === 'on' && s.key !== 'cleanup' && pct != null ? pct + '%' : '';
    if (el.dataset.state === state_) return;
    el.dataset.state = state_;
    el.classList.toggle('done', state_ === 'done');
    el.classList.toggle('on',   state_ === 'on');
    el.querySelector('.mark').innerHTML = state_ === 'done' ? ICO_STEP_OK : '<span class="dot"></span>';
  });
}

function drawSpark(values) {
  const svg = $('pb-spark');
  if (!values.length) { svg.innerHTML = ''; return; }
  const max = Math.max(...values, 1);
  const n = values.length;
  const pts = values.map((v, i) => {
    const x = n === 1 ? 100 : (i / (n - 1)) * 100;
    const y = 28 - (v / max) * 26;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  svg.innerHTML =
    `<polygon class="spark-area" points="0,28 ${pts.join(' ')} 100,28"/>` +
    `<polyline class="spark-line" points="${pts.join(' ')}"/>`;
}

// ── Summary ────────────────────────────────────────────────────────────────
const ICO_OK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
const ICO_ERR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8v5"/><path d="M12 17h.01"/><circle cx="12" cy="12" r="9"/></svg>';
const ICO_CANCEL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>';

// The one line people look for after a two-hour backup: what was actually
// checked. Written per level, because the three levels do genuinely different
// amounts of work and claiming otherwise would be the same fault as a
// verification that reads the RAM cache.
function renderVerifyLine(res) {
  const box = $('sum-verify');
  const copied = (res.counters && res.counters.files) || 0;
  const verified = res.verified || 0;
  const byServer = Math.min(verified, res.serverChecked || 0);

  if (!copied && !verified) { box.style.display = 'none'; return; }
  box.style.display = '';

  const ICO_SHIELD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></svg>';
  const ICO_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  const ICO_WARN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';

  const verifyFailures = (res.errors || []).filter(e => /checksum mismatch/i.test(e.message || '')).length;
  let kind, ico, head, sub;

  const unread = res.notReadBack || 0;
  if (verifyFailures) {
    kind = 'bad'; ico = ICO_X;
    head = `${verifyFailures} file${verifyFailures > 1 ? 's' : ''} failed verification`;
    sub = 'They were read back and did not match what was written. They are listed below, left '
        + 'out of the checksum list, and will be looked at again on the next run.';
  } else if (res.checkSkipped && unread) {
    // (1.1.2) SKIP CHECK during the read-back: part of the run has its proof,
    // the rest does not, and both numbers are said.
    kind = 'warn'; ico = ICO_WARN;
    head = `${verified ? `${verified} file${verified > 1 ? 's' : ''} verified, ` : ''}${unread} not read back`;
    sub = 'The check was skipped during the run. '
        + (verified === 1 ? 'The file read back matched. ' : verified ? `The ${verified} files read back matched. ` : '')
        + `The other ${unread} ${unread > 1 ? 'were' : 'was'} copied and checked for size only: `
        + 'the next comparison will look at them again.';
  } else if (verified && byServer) {
    // (0.9.4) A server that computes checksums is asked, not read back: the
    // line said "read back (xxHash64)" for files no one read back.
    const back = verified - byServer;
    kind = 'good'; ico = ICO_SHIELD;
    head = `${verified} file${verified > 1 ? 's' : ''} verified`;
    sub = (back ? `${back} read back from their final location and compared with the xxHash64 fingerprint taken while writing; ` : '')
        + `${byServer} checked by the server itself: it computed the checksum of what it holds, `
        + 'compared with the one taken while writing. Not one differed.';
  } else if (verified) {
    kind = 'good'; ico = ICO_SHIELD;
    head = `${verified} file${verified > 1 ? 's' : ''} read back and verified`;
    sub = 'Every file was copied, then read from its final location and compared with the '
        + 'xxHash64 fingerprint taken while writing. Not one differed.';
  } else if (copied && !res.checkSkipped) {
    // Files were copied and nothing read them back: the read-back is off for
    // this job. This line is the one people trust after a long backup, so it
    // has to say plainly that there is no proof this time.
    kind = 'warn'; ico = ICO_WARN;
    head = `${copied} file${copied > 1 ? 's' : ''} copied, not read back`;
    sub = 'Reading files back is turned off for this job, so these copies were checked for their '
        + 'size only, like any ordinary transfer. Turn it back on for a run you need proof of.';
  } else {
    kind = 'good'; ico = ICO_SHIELD;
    head = 'Nothing needed copying';
    sub = 'Both sides already matched, so there was nothing to verify.';
  }

  box.className = 'sum-verify ' + kind;
  $('sum-verify-ico').innerHTML = ico;
  $('sum-verify-h').textContent = head;
  $('sum-verify-sub').textContent = sub;
}

function showSummary(res) {
  // A line left over from the previous run would describe the wrong one.
  setRecheck(null);
  const failed = res.errors.length;
  const stopped = !!(res.stopped || res.lockLost);
  const kind = res.cancelled ? 'cancel' : (failed || stopped) ? 'err' : 'ok';
  $('sum-ico').className = 'sum-ico ' + kind;
  $('sum-ico').innerHTML = kind === 'ok' ? ICO_OK : kind === 'err' ? ICO_ERR : ICO_CANCEL;
  $('sum-h1').textContent = res.cancelled ? 'Cancelled'
    : res.lockLost ? 'Stopped: another machine took the folder'
    : res.stopReason === 'rename' ? 'Stopped: a name could not be changed for Windows'
    : stopped ? 'Stopped at the first error'
    : failed ? `Completed with ${failed} error${failed > 1 ? 's' : ''}` : 'Completed successfully';
  $('sum-h2').textContent = `${state.job.name} · ${fmtEta(res.durationMs / 1000)}`;

  const cells = [
    ['Files copied', res.counters.files],
    ['Data copied', fmtBytes(res.counters.bytes)],
    ['Folders created', res.counters.folders],
    ['Items removed', res.counters.deleted],
    ['Errors', res.errors.length],
    ['Average speed', res.durationMs > 0 ? fmtSpeed(res.counters.bytes / (res.durationMs / 1000)) : '—'],
  ];
  // "Files copied" is now the number that really landed, so the ones that
  // failed need a line of their own instead of hiding inside it.
  if (res.counters.failed) cells.splice(1, 0, ['Files not copied', res.counters.failed]);
  if (res.counters.dated) cells.splice(1, 0, ['Dates corrected', res.counters.dated]);
  if (res.counters.moved) cells.splice(2, 0, ['Files moved', res.counters.moved]);
  if (res.counters.renamed) cells.splice(2, 0, ['Renamed for Windows', fmtCount(res.counters.renamed, true)]);
  if (res.verified) cells.splice(2, 0, ['Files verified', res.verified]);
  $('sum-grid').innerHTML = cells
    .map(([l, v]) => `<div class="srow"><div class="sr-lbl">${l}</div><div class="sr-val">${typeof v === 'number' ? fmtCount(v, true) : v}</div></div>`).join('');

  renderVerifyLine(res);

  // (0.9.0) A list cut short says so: 60 rename notes hid the one saying why
  // the run stopped, and nothing showed there was more.
  const more = (n, shown) => n > shown
    ? `<div class="err-item more">…and ${fmtCount(n - shown, true)} more: Copy gives the whole list.</div>` : '';
  $('sum-errors').style.display = failed ? '' : 'none';
  $('sum-errors-body').innerHTML = res.errors.slice(0, 60)
    .map(e => `<div class="err-item">${esc(e.rel)}: ${esc(e.message)}</div>`).join('') + more(res.errors.length, 60);
  setCopyBlock('sum-errors-body', res.errors.map(e => `${e.rel}: ${e.message}`),
    copyHeader(`${res.errors.length} error${res.errors.length > 1 ? 's' : ''}`));

  // (0.9.0) Why a run stopped comes first.
  const isStop = n => /^(\[[^\]]*\] )?Stopped/.test(n);
  const notes = res.notes.filter(isStop).concat(res.notes.filter(n => !isStop(n)));
  $('sum-notes').style.display = notes.length ? '' : 'none';
  $('sum-notes-body').innerHTML = notes.slice(0, 40)
    .map(n => `<div class="err-item">${esc(n)}</div>`).join('') + more(notes.length, 40);
  setCopyBlock('sum-notes-body', notes, copyHeader(`${notes.length} notes`));

  const files = (res.checksumFiles || []).slice();
  $('sum-files').innerHTML = files
    .map(f => `<span class="file-link" data-path="${esc(f)}">${esc(f)}</span>`).join('');

  $('sum-report').style.display = res.reportReady ? '' : 'none';
  $('sum-report').disabled = false;
  $('ov-summary').classList.add('open');
}

// The report of this run, as a PDF where the person chooses. Once saved, its
// path joins the files listed on the card (a click shows it).
async function exportReport() {
  const btn = $('sum-report');
  btn.disabled = true;
  const res = await API.reportExport().catch(err => ({ ok: false, error: err.message || String(err) }));
  btn.disabled = false;
  if (res && res.ok) {
    $('sum-files').insertAdjacentHTML('beforeend', `<span class="file-link" data-path="${esc(res.path)}">${esc(res.path)}</span>`);
  } else if (res && !res.canceled) {
    // Said on the card, which is in front of the status bar.
    $('sum-notes').style.display = '';
    $('sum-notes-body').insertAdjacentHTML('afterbegin', `<div class="err-item">The report could not be saved: ${esc(res.error)}</div>`);
  }
}

$('sum-files').addEventListener('click', e => {
  const el = e.target.closest('.file-link');
  if (el) API.revealPath(el.dataset.path);
});

// ── Copyable error / note blocks ───────────────────────────────────────────
// The panels show at most 60 lines; what gets copied is the WHOLE list. A log
// you cannot select is a log you cannot send to anyone, and these boxes are
// exactly the ones people need to forward.
const ICON_COPY  = '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="14" height="14" rx="2"/>'
  + '<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>';
const copyBuf = Object.create(null);

// `lines` is the full list, not the truncated one that is on screen.
function setCopyBlock(bodyId, lines, header) {
  const body = (header ? [header, ''] : []).concat(lines);
  copyBuf[bodyId] = body.join('\n');
  const btn = document.querySelector(`.err-copy[data-copy="${bodyId}"]`);
  if (btn) { btn.classList.remove('done'); btn.innerHTML = ICON_COPY + '<span>Copy</span>'; }
}

function copyHeader(what) {
  const v = state.version ? ' ' + state.version : '';
  const name = (state.job && state.job.name) ? ' · ' + state.job.name : '';
  return `syncto${v}${name} · ${what} · ${new Date().toLocaleString()}`;
}

document.addEventListener('click', async e => {
  const btn = e.target.closest('.err-copy');
  if (!btn) return;
  const text = copyBuf[btn.dataset.copy];
  if (!text) return;
  const ok = await API.copyText(text);
  btn.innerHTML = (ok ? ICON_CHECK : ICON_COPY) + `<span>${ok ? 'Copied' : 'Failed'}</span>`;
  btn.classList.toggle('done', !!ok);
  clearTimeout(btn._t);
  btn._t = setTimeout(() => {
    btn.classList.remove('done');
    btn.innerHTML = ICON_COPY + '<span>Copy</span>';
  }, 1600);
});

// (0.8.8) Leaves the Filter window without applying: the patterns go back to
// what the job holds, and nothing is compared.
function cancelFilter() {
  $('st-include').value = state.job.compare.includeFilter || '*';
  $('st-exclude').value = state.job.compare.excludeFilter || '';
  $('st-finder').checked = state.job.compare.skipFinderFiles !== false;
  $('st-office').checked = state.job.compare.skipOfficeTemp !== false;
  $('ov-filter').classList.remove('open');
}

// Folders the comparison could not read, said at once on a card: a line in
// the status bar went unseen, and the run was refused only at SYNCHRONIZE.
// What happens next depends on the mode (see unreadableProblem in the engine).
function showUnreadable(errors) {
  const bad = (errors || []).filter(e => e.fatal);
  if (!bad.length || state.remoteRun) return;
  const n = bad.length;
  const next = isCompareOnly() ? 'What they hold is not in the comparison.'
    : state.job.sync.variant === 'update'
    ? 'UPDATE never removes anything: SYNCHRONIZE goes ahead without them, and nothing in them is copied.'
    : 'SYNCHRONIZE is refused until they can be read: a folder that cannot be read looks empty, and the run could delete healthy files.';
  const lines = bad.map(e => `${e.path}: ${e.message}`);
  showError(`${fmtCount(n, true)} folder${n > 1 ? 's' : ''} could not be read`, lines[0]);
  $('sum-h2').textContent = next;
  $('sum-errors-body').innerHTML = lines.slice(0, 60).map(l => `<div class="err-item">${esc(l)}</div>`).join('') +
    (n > 60 ? `<div class="err-item more">…and ${fmtCount(n - 60, true)} more: Copy gives the whole list.</div>` : '');
  setCopyBlock('sum-errors-body', lines, copyHeader(`${n} folder${n > 1 ? 's' : ''} could not be read`));
}

function showError(title, msg) {
  // Not left over from the last successful run: a green "150 files verified"
  // shield under a red error card certifies something unrelated.
  { const v = $('sum-verify'); if (v) v.style.display = 'none'; }
  // (0.8.8) Nor the previous run's "Compared again: both folders now match."
  setRecheck(null);
  $('sum-ico').className = 'sum-ico err';
  $('sum-ico').innerHTML = ICO_ERR;
  $('sum-h1').textContent = title;
  $('sum-h2').textContent = '';
  $('sum-grid').innerHTML = '';
  $('sum-errors').style.display = '';
  $('sum-errors-body').innerHTML = `<div class="err-item">${esc(msg)}</div>`;
  setCopyBlock('sum-errors-body', [msg], copyHeader(title));
  $('sum-notes').style.display = 'none';
  $('sum-files').innerHTML = '';
  $('sum-report').style.display = 'none';
  $('ov-summary').classList.add('open');
}

// ── Verify ─────────────────────────────────────────────────────────────────
const VF_LEN = 395.8;

// The menu entry stays clickable while a verification runs; without this the
// second click reset the panel of the run still in progress.
let vfBusy = false;

async function doVerify() {
  if (vfBusy) { $('ov-verify').classList.add('open'); return; }
  const folder = await API.browseFolder('Choose a folder to check');
  if (!folder) return;
  vfBusy = true;
  $('vf-title').textContent = 'Checking integrity…';
  $('vf-pct').textContent = '0%';
  $('vf-ring').setAttribute('stroke-dashoffset', VF_LEN);
  $('vf-ring').style.stroke = '';   // (0.8.8) not the previous result's colour
  $('vf-line').textContent = folder;
  $('vf-grid').innerHTML = '';
  $('vf-bad').style.display = 'none';
  $('ov-verify').classList.add('open');

  let res;
  try { res = await API.verifyFolder(folder); }
  finally { vfBusy = false; }
  if (!res.ok) {
    $('vf-title').textContent = 'Cannot check';
    $('vf-line').textContent = res.error;
    return;
  }
  const clean = res.mismatched === 0 && res.missing === 0;
  $('vf-title').textContent = clean ? 'Everything matches' : 'Problems found';
  $('vf-pct').textContent = '100%';
  $('vf-ring').setAttribute('stroke-dashoffset', 0);
  $('vf-ring').style.stroke = clean ? 'var(--green)' : 'var(--red)';
  $('vf-line').textContent = `${res.total} files · ${res.algo || 'xxh64'}`;
  $('vf-grid').innerHTML = [
    ['Intact', res.verified], ['Mismatched', res.mismatched], ['Missing', res.missing],
  ].map(([l, v]) => `<div class="srow"><div class="sr-lbl">${l}</div><div class="sr-val">${fmtCount(v, true)}</div></div>`).join('');

  const bad = res.results.filter(r => r.status !== 'ok');
  $('vf-bad').style.display = bad.length ? '' : 'none';
  $('vf-bad-body').innerHTML = bad.slice(0, 60)
    .map(r => `<div class="err-item">${esc(r.rel)}: ${esc(r.status)}</div>`).join('');
  setCopyBlock('vf-bad-body', bad.map(r => `${r.rel}: ${r.status}`),
    copyHeader(`verify · ${bad.length} problem${bad.length > 1 ? 's' : ''}`));
}

API.onVerifyProgress(p => {
  const pct = p.total ? (p.done / p.total) * 100 : 0;
  $('vf-pct').textContent = Math.round(pct) + '%';
  $('vf-ring').setAttribute('stroke-dashoffset', VF_LEN * (1 - pct / 100));
  $('vf-line').textContent = p.current || '';
});

// ── Wiring ─────────────────────────────────────────────────────────────────
function bind() {
  $('btn-compare').addEventListener('click', doCompare);
  // While auto-sync is armed the big button is the red indicator; clicking it
  // disarms. Otherwise it starts a manual synchronization (with confirmation).
  $('btn-sync').addEventListener('click', () => {
    if (isAutoOn()) {
      state.job.autoSync.enabled = false;
      autoStop();
      persist();
      return;
    }
    if (state.stats) askConfirm();
  });
  $('btn-verify').addEventListener('click', doVerify);
  $('btn-settings').addEventListener('click', () => {
    jobToUi();
    settingsTab('job');
    // (1.1.5) The button says what it does: the job's file is written when it
    // has one; an untitled job has none yet, so its settings are applied.
    $('set-close').textContent = state.jobPath ? 'Save & close' : 'Apply & close';
    $('ov-settings').classList.add('open');
  });
  $('set-close').addEventListener('click', () => closeSettings(true));
  for (const t of document.querySelectorAll('#ov-settings .st-tab')) t.addEventListener('click', () => settingsTab(t.dataset.tab));
  // (0.8.9) The renames are planned by the comparison: a plan made with the
  // other setting must not be run. (0.9.0) Same for every setting that shapes
  // the plan (move detection, date repair, filters, custom directions).
  $('ov-settings').addEventListener('change', e => {
    const t = e.target;
    if (!t || !(PLAN_INPUTS.includes(t.id) || t.matches('select.cust'))) return;
    if (state.busy) return;   // locked anyway; the run follows its own plan
    uiToJob();
    if (t.id === 'st-safenames' && state.stats && planKeyOf(state.job) !== state.comparedPlan) {
      invalidateComparison('Windows-safe names changed: compare again.');
    } else invalidateIfPlanChanged();
  });

  // Per-job filter modal: closing applies and re-compares if a result is shown.
  $('btn-filter').addEventListener('click', () => { jobToUi(); $('ov-filter').classList.add('open'); });
  // (0.8.8) Escape leaves without applying: it used to press Apply, so there
  // was no way out of an edit, and a comparison started on the way.
  $('ov-filter').addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    cancelFilter();
  }, true);
  // (0.9.6) Escape already left without applying; now a button says so.
  $('filter-cancel').addEventListener('click', cancelFilter);
  // The way back after a right-click changed the filter.
  $('status-note').addEventListener('click', async e => {
    const btn = e.target.closest('.note-act');
    if (!btn || state.busy) return;
    if (btn.dataset.act === 'edit-filter') { $('btn-filter').click(); return; }
    if (btn.dataset.act === 'undo-add') await removeFilterPattern(btn.dataset.kind, btn.dataset.p);
    else if (btn.dataset.act === 'undo-remove') await addFilterPattern(btn.dataset.kind, btn.dataset.p);
  });
  // What the Filter window decides: when it changes, the comparison is redone.
  const filterKey = () => { const c = state.job.compare; return JSON.stringify([c.includeFilter, c.excludeFilter, c.skipFinderFiles !== false, c.skipOfficeTemp !== false]); };
  $('filter-close').addEventListener('click', async () => {
    const before = filterKey();
    uiToJob();
    $('ov-filter').classList.remove('open');
    renderFilterBtn();
    persist();
    if (state.stats && filterKey() !== before) await compareAfterFilter();
  });

  $('scope-clear').addEventListener('click', async () => {
    state.view.scope = null;
    renderScopeBar();
    await refreshGrid(true);
    await refreshOverview();
  });

  $('rl-apply').addEventListener('click', applyRelink);
  $('rl-ignore').addEventListener('click', dismissRelink);
  $('missing-badge').addEventListener('click', () => offerRelinkForJob(false));
  $('lock-badge').addEventListener('click', clearStaleLocksNow);
  $('cf-cancel').addEventListener('click', () => $('ov-confirm').classList.remove('open'));
  $('btn-cf-settings').addEventListener('click', () => {
    $('ov-confirm').classList.remove('open');
    $('btn-settings').click();
  });
  $('cf-ok').addEventListener('click', doSync);
  $('sum-close').addEventListener('click', () => $('ov-summary').classList.remove('open'));
  $('sum-report').addEventListener('click', exportReport);
  $('vf-close').addEventListener('click', () => { API.verifyCancel(); $('ov-verify').classList.remove('open'); });

  $('btn-skipcheck').addEventListener('click', async () => {
    if (state.busy !== 'sync') return;
    state.checkSkipped = true;
    $('btn-skipcheck').style.display = 'none';
    await API.syncSkipCheck();
  });
  $('btn-abort').addEventListener('click', async () => {
    if (state.busy === 'compare') await API.compareCancel();
    if (state.busy === 'sync')    await API.syncCancel();
  });
  // Lucide "pause" / "play" glyphs swapped in place.
  const PAUSE_PATHS = '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>';
  const PLAY_PATHS  = '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>';
  $('btn-pause').addEventListener('click', async () => {
    if (state.busy !== 'sync') return;
    state.paused = !state.paused;
    $('btn-pause-lbl').textContent = state.paused ? 'RESUME' : 'PAUSE';
    $('btn-pause-ico').innerHTML   = state.paused ? PLAY_PATHS : PAUSE_PATHS;
    $('btn-pause').classList.toggle('go', state.paused);
    // Said at once: a paused engine sends no progress, so waiting for it to
    // say "paused" would leave the strip beating over a run that is stopped.
    $('bottombar').classList.toggle('paused', state.paused);
    $('pb-title').textContent = runTitle(state.runPass, state.paused, state.runRetry);
    $('pb-title').style.color = '';     // the strip's colour rules take it from here
    if (state.paused) await API.syncPause(); else await API.syncResume();
  });




  // One click swaps SOURCE and DESTINATION for EVERY pair of the job.

  // Pair rows: edit in place, browse per field, remove, add.
  $('pairrows').addEventListener('change', e => {
    if (!e.target.matches('.pr-left, .pr-right')) return;
    // The server button doubles as that field's status light. Updated in place
    // rather than by redrawing the rows, because redrawing while someone is
    // tabbing between fields takes the focus away from them.
    lightServerButton(e.target);
    // onPathChanged, not just persist: editing a pair changes WHICH folders
    // the job covers, and the plan in memory belongs to the old set.
    onPathChanged();
  });
  $('pairrows').addEventListener('click', async e => {
    const row = e.target.closest('.prow');
    if (!row) return;
    const i = Number(row.dataset.i);
    if (e.target.closest('.pr-rm')) {
      // The last remaining pair's button is disabled, so this cannot empty a
      // job down to nothing.
      if (state.job.pairs.length <= 1) return;
      uiToJob();
      state.job.pairs.splice(i, 1);
      jobToUi();
      onPathChanged();
      return;
    }
    if (e.target.closest('.pr-swap')) {
      uiToJob();
      swapPair(state.job.pairs[i]);
      jobToUi();
      onPathChanged();
      return;
    }
    const bl = e.target.closest('.pr-browse-l'), br = e.target.closest('.pr-browse-r');
    if (bl || br) {
      const p = await API.browseFolder(bl ? 'Source folder' : 'Destination folder');
      if (!p) return;
      const input = row.querySelector(bl ? '.pr-left' : '.pr-right');
      input.value = p;
      // (0.9.4) As if typed: the server button goes out when a server address
      // is replaced by a local folder, and a comparison of the old folders
      // stops offering SYNCHRONIZE.
      lightServerButton(input);
      uiToJob();
      persist();
      onPathChanged();
    }
  });
  $('ps-add').addEventListener('click', () => {
    uiToJob();
    state.job.pairs.push({ left: '', right: '' });
    // jobToUi so the ✕ on pair 1 reappears: with only renderPairRows it stayed
    // hidden, and pair 1 could not be removed until the job was reloaded.
    jobToUi();
    persist();
    const last = document.querySelector('#pairrows .prow:last-child .pr-left');
    if (last) last.focus();
  });

  $('seg-cmp').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (state.busy) return;
    state.job.compare.compareVariant = b.dataset.v;
    setSeg('seg-cmp', b.dataset.v);
    invalidateIfPlanChanged();
    persist();
  });

  $('syncmodes').addEventListener('click', e => {
    const b = e.target.closest('.mbtn');
    // (0.9.0) VERIFY sits in this row but is not a mode (no data-v): clicking
    // it set the mode to undefined, which the engine and the saved job read
    // as MIRROR. An UPDATE or 2 WAYS job silently became one that deletes.
    // (0.9.5) COMPARE: the view changes, the comparison stays.
    if (b && b.id === 'var-compare' && !state.busy) {
      if (isCompareOnly()) return;
      state.job.compareOnly = true;
      setVariantBtn(state.job.sync.variant);
      applyCompareMode();
      persist();
      return;
    }
    if (!b || !b.dataset.v || state.busy) return;
    const wasCompare = isCompareOnly();
    state.job.compareOnly = false;
    state.job.sync.variant = b.dataset.v;
    setVariantBtn(b.dataset.v);
    if (wasCompare) applyCompareMode();
    invalidateIfPlanChanged();
    persist();
  });


  $('chk-equal').addEventListener('change', async e => {
    state.view.showEqual = e.target.checked;
    await refreshGrid(true);
    await refreshOverview();     // zone 2 follows the same switch now
    persist();
  });
  $('chk-excluded').addEventListener('change', async e => { state.view.showExcluded = e.target.checked; await refreshGrid(true); });
  // (0.9.5) Show excluded also applies to the COMPARE view (refreshGrid reloads it).

  let searchTimer = null;
  $('search').addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      state.view.search = e.target.value;
      // (0.9.5) In COMPARE mode the field filters the names in the two panels.
      cmp.search = e.target.value;
      // (0.9.7) Only the panels: the hidden grid was worked out again at every
      // key (up to 0.1 s on a large NAS). It catches up when it comes back.
      if (isCompareOnly()) { await cmpLoad(true); return; }
      await refreshGrid(true);
    }, 180);
  });

  installDropZones();

  API.onMenu(async m => {
    // (0.8.8) During a run the menu and its shortcuts are inert, except Save:
    // ⌘T swapped the pair on screen while the copy went the other way, ⌘N and
    // ⌘O replaced the job under the running run, F9 opened the confirmation.
    if (state.busy && m.action !== 'job-save' && m.action !== 'job-save-as') return;
    // (0.9.7) Nor while a dialog waits for an answer: Cmd+R under the copy
    // dialog compared again, and the copy then went to other files.
    if (document.querySelector('.ov.open') && m.action !== 'job-save' && m.action !== 'job-save-as') return;
    switch (m.action) {
      case 'compare': if (!$('btn-compare').disabled) doCompare(); break;
      case 'sync': if (state.stats && !$('btn-sync').disabled) askConfirm(); break;
      case 'swap': swapAllPairs(); break;
      // (0.9.7) Not in COMPARE mode: it changed the plan kept for later, unseen.
      case 'invert': if (isCompareOnly()) break; state.stats = await API.invertAll(); afterEdit(); break;
      case 'verify': doVerify(); break;
      case 'job-new': newJob(); break;
      case 'job-open': openJob(); break;
      case 'job-save': saveJobFile(false); break;
      case 'job-save-as': saveJobFile(true); break;
      case 'job-close': closeJob(); break;
      default: break;
    }
  });

  // Zone 1 — job actions + recent list
  $('job-new').addEventListener('click', newJob);
  $('job-open-btn').addEventListener('click', openJob);
  $('job-save-btn').addEventListener('click', () => saveJobFile(false));
  $('job-saveas-btn').addEventListener('click', () => saveJobFile(true));
  $('job-close-btn').addEventListener('click', () => closeJob());
  $('recent-list').addEventListener('click', e => {
    const it = e.target.closest('.recent-item');
    if (it) openRecent(it.dataset.path);
  });

  // Auto-sync: the switch asks for confirmation before arming; disarming is
  // immediate (stopping an automatism should never need a dialog).
  // (1.1.5) Read back, from the toolbar: kept with the job at once. It changes
  // no comparison (only what the run does after copying).
  $('readback-switch').addEventListener('change', () => { uiToJob(); persist(); });
  $('auto-switch').addEventListener('change', e => {
    uiToJob();
    if (e.target.checked) {
      e.target.checked = false;              // not armed until confirmed
      const n = state.job.autoSync.minutes || 30;
      const np = completePairs().length;
      $('auto-cf-sub').textContent =
        `Every ${n} minute${n > 1 ? 's' : ''}: ${VARIANT_LABEL[state.job.sync.variant] || state.job.sync.variant} ` +
        `synchronization of ${np} pair${np > 1 ? 's' : ''} · ${verificationPhrase()}.`;
      $('ov-auto').classList.add('open');
    } else {
      state.job.autoSync.enabled = false;
      autoStop();
      persist();
    }
  });
  $('auto-cf-cancel').addEventListener('click', () => {
    $('ov-auto').classList.remove('open');
    renderAutoUi();
  });
  $('auto-cf-ok').addEventListener('click', () => {
    $('ov-auto').classList.remove('open');
    state.job.autoSync.enabled = true;
    autoStart();
    persist();
  });
  $('auto-min').addEventListener('change', () => {
    uiToJob();
    if (isAutoOn()) autoSchedule();
    renderAutoUi();
    persist();
  });

  $('win-min').addEventListener('click', () => API.winMinimize());
  $('win-max').addEventListener('click', () => API.winMaximize());
  $('win-close').addEventListener('click', () => API.winClose());

  document.addEventListener('keydown', e => {
    // The one floating surface a keyboard could open and not close.
    if (e.key === 'Escape') closeCtx();
    if (e.key === 'Escape') {
      // Escape goes through each modal's own close button: several of them do
      // real work on close (settings persist, the filter modal re-compares,
      // the verify modal cancels the run) — just hiding them would skip that.
      const ESC_CLOSE = {
        // (1.1.5) Escape applies the settings and leaves, without writing the file.
        'ov-settings': () => closeSettings(false),
        // (0.8.8) Filter: Escape leaves WITHOUT applying, wherever the focus is.
        'ov-filter'  : cancelFilter,
        'ov-confirm' : 'cf-cancel',   'ov-summary': 'sum-close',
        'ov-relink'  : 'rl-ignore',   'ov-cmpcopy': 'cc-cancel',
        'ov-verify'  : 'vf-close',    'ov-auto'   : 'auto-cf-cancel',
        'update-ov'  : 'upd-later',
        // Closing this one drops the SSH connection — hiding the window and
        // leaving the session open would hold a slot on the server for nothing.
        'ov-server'  : 'srv-cancel',
        // Escape is the safe direction here: it calls off the shutdown.
        'ov-after'   : 'after-cancel',
      };
      for (const ov of document.querySelectorAll('.ov.open')) {
        if (typeof ESC_CLOSE[ov.id] === 'function') { ESC_CLOSE[ov.id](); continue; }
        const btn = ESC_CLOSE[ov.id] && document.getElementById(ESC_CLOSE[ov.id]);
        if (btn) btn.click(); else ov.classList.remove('open');
      }
    }
  });

  bindServerDialog();
  bindAfterAndNtfy();
  bindCompare();
  bindRemote();
  installTooltips();
}

// A pair changed. Nothing here reads the disk any more: the free-space line
// under each field was the only reason to, and a folder pair is a source and a
// destination — the disk figures belonged to the machine, not to the job, and
// they were what stopped every pair from lining up.
async function onPathChanged() {
  uiToJob();
  invalidateIfPairsChanged();
  persist();
  // Debounced: the red follows what is typed, without a stat per keystroke.
  recheckPathsSoon();
}

// ⌘T — swaps every pair at once. Each row also has its own swap button, which
// swaps that row only.
function swapAllPairs() {
  if (state.busy) return;   // (0.8.8)
  uiToJob();
  for (const p of state.job.pairs) swapPair(p);
  jobToUi();
  onPathChanged();
}

// The choices made in the Settings window and with the Read back switch,
// which a new job (NEW, or what CLOSE leaves) takes from the job that was open.
// The folders, the mode and the filters stay the new job's own.
const JOB_SETTINGS = {
  compare: ['detectMoves', 'detectMovesByName'],
  sync: ['readBack', 'writeChecksumList', 'lockFolders', 'failSafe', 'preserveTimes', 'fixDatesOnly',
    'copyPermissions', 'safeNames', 'retryCount', 'retryDelayMs', 'ignoreErrors', 'transferLanes', 'deletion'],
};
function carrySettings(from, to) {
  for (const part of Object.keys(JOB_SETTINGS)) {
    if (!from || !from[part] || !to[part]) continue;
    for (const k of JOB_SETTINGS[part]) if (from[part][k] !== undefined) to[part][k] = from[part][k];
  }
  return to;
}

async function newJob() {
  if (state.busy) return;   // (0.8.8) not under a running run
  autoStop();
  relinkEntries = []; state.missingPaths = []; renderMissingBadge(0);
  noteStaleLocks([]);
  uiToJob();
  state.job = carrySettings(state.job, await API.jobNew());
  state.jobPath = '';
  cmp.view = 'all'; cmp.cat = '';   // (0.9.7)
  jobToUi();
  renderRecent();
  state.stats = null; state.total = 0; state.comparedPairs = null;
  renderStats();
  await refreshGrid(true);
  await refreshOverview();
}

// Puts a job just opened from its file on screen (Open, the JOBS list,
// Companion): unfiltered, in the JOBS list, its folders checked.
function showOpenedJob(res) {
  state.job = res.job;
  state.jobPath = res.path;
  cmp.view = 'all'; cmp.cat = '';
  if (res.recent) state.recent = res.recent;
  jobToUi();
  renderRecent();
  onPathChanged();
}

async function openJob() {
  if (state.busy) return;   // (0.8.8)
  const res = await API.jobOpen();
  if (!res) return;
  showOpenedJob(res);
  // Opening a saved job is the moment to find out that one of the folders it
  // names is not there any more — while it costs one dialog, rather than after
  // a comparison has planned a full copy into it.
  await offerRelinkForJob();
}

async function saveJobFile(as) {
  uiToJob();
  const res = await API.jobSave(state.job, as);
  if (res) {
    state.jobPath = res.path;
    if (res.name) state.job.name = res.name;   // the file name is the job name
    if (res.recent) state.recent = res.recent;
    renderJobTitle();
    renderRecent();
  }
  return res;
}

// (1.1.5) The Settings window: its two tabs, and how it closes. `save`
// writes the job's .syncto file when it has one (Save & close).
function settingsTab(tab) {
  for (const t of document.querySelectorAll('#ov-settings .st-tab')) {
    const on = t.dataset.tab === tab;
    t.classList.toggle('on', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  for (const p of document.querySelectorAll('#ov-settings .st-pane')) p.style.display = p.dataset.pane === tab ? '' : 'none';
}
async function closeSettings(save) {
  uiToJob();
  $('ov-settings').classList.remove('open');
  persist();
  if (save && state.jobPath && !(await saveJobFile(false))) {
    $('status-note').textContent = `The settings apply, but the job file could not be saved: ${state.jobPath}`;
  }
}

let persistTimer = null;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    uiToJob();
    API.savePrefs({ job: state.job, ui: { showEqual: state.view.showEqual } });
  }, 400);
}

// ── Closing a job ──────────────────────────────────────────────────────────
// "Close" means: take this job out of the JOBS list, and — if it is the one
// currently open — go back to an untitled job. It never deletes the file. The
// status strip says so afterwards, with the path, because a job disappearing
// from a list is exactly the moment someone wonders whether they just lost it.
async function closeJob(p) {
  if (state.busy && (!p || p === state.jobPath)) return;   // (0.8.8) not the running job
  const target = p || state.jobPath;
  if (!target) return;
  const name = (state.recent.find(r => r.path === target) || {}).name ||
               (state.jobPath === target ? state.job.name : '') || 'That job';
  const res = await API.jobClose(target);
  if (res && res.recent) state.recent = res.recent;

  if (res && res.closedCurrent) {
    autoStop();
    uiToJob();
    state.job = carrySettings(state.job, await API.jobNew());
    state.jobPath = '';
    jobToUi();
    state.stats = null; state.total = 0; state.comparedPairs = null;
    renderStats();
    await refreshGrid(true);
    await refreshOverview();
    // The preferences hold a copy of the open job; without this the blank one
    // is only written on the next edit, and a crash in between reopens the job
    // that was just closed.
    persist();
  }
  renderRecent();
  renderJobActions();
  $('status-note').textContent = `${name} closed: the file is still on disk: ${target}`;
}

// CLOSE is only meaningful while a job file is open. NEW is what clears an
// untitled one, and saying so in the tooltip is cheaper than a dialog.
function renderJobActions() {
  const b = $('job-close-btn');
  if (!b) return;
  b.disabled = !state.jobPath;
  b.dataset.tip = state.jobPath
    ? 'Close this job: the file stays on disk'
    : 'Nothing to close: no job file is open';
}

const CTX_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>';
const CTX_CLOSE = '<svg class="ko" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

function openJobCtx(x, y, jobPath) {
  closeCtx();
  if (!jobPath) return;
  const m = document.createElement('div');
  m.id = 'ctx-menu';
  m.className = 'ctx';
  m.innerHTML =
    `<div class="ctx-it" data-k="open">${CTX_OPEN}<span class="lbl">Open</span></div>` +
    `<div class="ctx-it" data-k="rv">${CTX_REVEAL}<span class="lbl">${REVEAL_VERB}</span></div>` +
    `<div class="ctx-sep"></div>` +
    `<div class="ctx-it" data-k="close">${CTX_CLOSE}<span class="lbl">Close</span></div>`;
  document.body.appendChild(m);
  const rct = m.getBoundingClientRect();
  m.style.left = Math.min(x, window.innerWidth - rct.width - 8) + 'px';
  m.style.top  = Math.min(y, window.innerHeight - rct.height - 8) + 'px';
  m.addEventListener('click', async e => {
    const it = e.target.closest('.ctx-it[data-k]');
    if (!it || it.classList.contains('off')) return;
    e.stopPropagation();
    closeCtx();
    if (it.dataset.k === 'open')  return openRecent(jobPath);
    if (it.dataset.k === 'rv')    return API.revealPath(jobPath);
    if (it.dataset.k === 'close') return closeJob(jobPath);
  });
}

document.addEventListener('contextmenu', e => {
  const it = e.target.closest('.recent-item');
  if (!it) return;
  e.preventDefault();
  e.stopPropagation();
  openJobCtx(e.clientX, e.clientY, it.dataset.path);
});

// ── Zone 1 — recent jobs ───────────────────────────────────────────────────
const ICON_JOB = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10v4h4"/><path d="m12 14 1.535-1.605a5 5 0 0 1 8 1.5"/><path d="M22 22v-4h-4"/><path d="m22 18-1.535 1.605a5 5 0 0 1-8-1.5"/><path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v.5"/></svg>';

function renderRecent() {
  const box = $('recent-list');
  if (!state.recent.length) {
    box.innerHTML = '<div class="recent-empty">No recent jobs yet: save one and it will appear here.</div>';
    return;
  }
  box.innerHTML = state.recent.map(r =>
    `<div class="recent-item${r.path === state.jobPath ? ' cur' : ''}" data-path="${esc(r.path)}" data-tip="${esc(r.path)}">
      ${ICON_JOB}<span class="recent-name">${esc(r.name)}</span>
    </div>`).join('');
}

async function openRecent(p) {
  if (state.busy) return;   // (0.8.8)
  const res = await API.jobOpenPath(p);
  if (!res) return;
  if (res.recent) state.recent = res.recent;
  if (res.error === 'gone') { renderRecent(); return; }   // really vanished — list refreshed
  if (res.error) {
    // Damaged file, unmounted share, no permission: the entry is KEPT, because
    // dropping it silently is how you lose track of where a job lived.
    renderRecent();
    showError('Could not open that job', `${res.path}\n\n${res.message}`);
    return;
  }
  showOpenedJob(res);
  await offerRelinkForJob();
}

// ── Zone 2 — overview of the compared folders ──────────────────────────────
async function refreshOverview() {
  const box = $('ov-list');
  if (!state.stats) {
    box.innerHTML = '<div class="ov-empty">Run a comparison to see the folder breakdown.</div>';
    return;
  }
  // The engine only expands a level it is told is open, so a folded panel
  // costs exactly what it did before.
  const open = [...state.ovOpen].map(k => {
    const i = k.indexOf(':');
    return { p: Number(k.slice(0, i)), rel: k.slice(i + 1) };
  });
  // (0.9.7) In COMPARE mode it lists what differs, not the plan kept for later.
  const ov = await API.getOverview(Object.assign({}, state.view, { cmp: isCompareOnly() }), open, state.ovSort);
  if (!ov || !ov.rows.length) {
    const nothing = state.stats.rows > 0;
    const ren = (state.stats.renameLeft || 0) + (state.stats.renameRight || 0);
    box.innerHTML = ren
      ? `<div class="ov-empty">${fmtCount(ren, true)} name${ren > 1 ? 's' : ''} to change for Windows, nothing to copy.</div>`
      : nothing && isCompareOnly()
      ? '<div class="ov-empty">Nothing differs: both sides are equal.</div>'
      : nothing
      ? '<div class="ov-empty">Nothing to do: both sides already match.<br>Tick “Show identical” to list the folders anyway.</div>'
      : '<div class="ov-empty">Both folders are empty.</div>';
    return;
  }
  // Every row here is a TOP-LEVEL entry of its pair. With several pairs those
  // lists used to be merged and sorted by size together, so a root folder of
  // pair 2 landed between two root folders of pair 1 with nothing on screen
  // saying so — which reads as an arbitrary mix of roots and sub-folders.
  // Each pair now gets its own heading.
  const multi = ov.pairs > 1;
  // Drawn order and a lookup by key: a Shift range is "everything between
  // these two ON SCREEN", which only the drawn order knows.
  state.ovOrder = ov.rows.map(g => g.pairIdx + ':' + g.rel);
  state.ovByKey = new Map(ov.rows.map(g => [g.pairIdx + ':' + g.rel, g]));
  for (const k of [...state.ovSel]) if (!state.ovByKey.has(k)) state.ovSel.delete(k);
  // Said only when there is something to go back from, so it is never noise.
  const back = viewIsNarrowed()
    ? '<div class="ov-reset">Click the empty space below to <b>show everything</b> again.</div>'
    : '';
  box.classList.toggle('can-reset', viewIsNarrowed());
  // A pair's heading is selected when all its top-level rows are.
  const pairDone = new Map();
  for (const g of ov.rows) if (g.depth === 0) {
    const k = g.pairIdx + ':' + g.rel;
    pairDone.set(g.pairIdx, (pairDone.get(g.pairIdx) !== false) && state.ovSel.has(k));
  }
  const items = ov.rows.map(g => {
    const head = (multi && g.first)
      ? `<div class="ov-pairhead${pairDone.get(g.pairIdx) ? ' picked' : ''}${state.view.scope && state.view.scope.p === g.pairIdx && !state.view.scope.rel ? ' scoped' : ''}" data-pair="${g.pairIdx}" data-label="${esc(g.pairLabel)}" data-tip="Click: select the whole pair (then Space, or right-click) · double-click: show this pair alone"><span class="n">${g.pair}</span>${esc(bidiLabel(g.pairLabel))}</div>`
      : '';
    const scoped = state.view.scope && state.view.scope.p === g.pairIdx &&
                   state.view.scope.rel === g.rel;
    // The arrow is a real target of its own: it unfolds without moving the
    // grid. An empty slot keeps every name on the same left edge.
    const twist = g.kids
      ? `<span class="ov-twist${g.open ? ' open' : ''}">${ICON_CHEV}</span>`
      : '<span class="ov-twist none"></span>';
    const key = g.pairIdx + ':' + g.rel;
    return head + `
    <div class="ov-row${g.idx === state.selIdx ? ' sel' : ''}${g.active ? '' : ' off'}${scoped ? ' scoped' : ''}${state.ovSel.has(key) ? ' picked' : ''}"
         data-idx="${g.idx}" data-name="${esc(g.name)}" data-rel="${esc(g.rel)}" data-type="${g.type}"
         data-pair="${g.pairIdx}" data-active="${g.active ? 1 : 0}" data-kids="${g.kids ? 1 : 0}"
         data-tip="${g.pairLabel ? '[' + esc(bidiLabel(g.pairLabel)) + '] ' : ''}${esc(g.rel)}: ${fmtCount(g.items, true)} item${g.items === 1 ? '' : 's'}, ${esc(fmtBytes(g.bytes))}.${g.kids ? ' Click to select · double-click to open it and show it in the grid.' : ' Click to select · double-click to show it in the grid.'}">
      <div class="ov-chk"><input type="checkbox" ${g.active ? 'checked' : ''} data-act="toggle"></div>
      <div class="ov-pct"><div class="bar" style="width:${g.pct}%"></div><div class="lbl">${g.pct}%</div></div>
      <div class="ov-name" style="padding-left:${g.depth * 11}px">${twist}${g.type === 'folder' ? ICON_FOLDER : ICON_FILE}<span>${esc(g.name)}</span></div>
      <div class="ov-items" data-tip="${g.items.toLocaleString('en-US')} items">${fmtCount(g.items)}</div>
      <div class="ov-bytes">${esc(fmtBytes(g.bytes))}</div>
    </div>`;
  // The hint sits at the END of the list, next to the empty space it is
  // talking about, not above the rows where it would push them down.
  });
  // (0.9.4) A few thousand folders at the top of a job made this one
  // innerHTML of several megabytes, rebuilt every second during a run: the
  // window froze for about a second each time. Past OV_VIRTUAL_MIN rows only
  // what can be seen is in the page (as in the grid), between two spacers.
  state.ovItems = items;
  state.ovHeads = ov.rows.map(g => !!(multi && g.first));
  state.ovBack = back;
  if (items.length < OV_VIRTUAL_MIN) {
    state.ovVirtual = null;
    box.innerHTML = items.join('') + back;
    return;
  }
  ovLayout();
  drawOvWindow();
}

// (0.9.4) The overview, drawn by window when it is long (see refreshOverview).
const OV_VIRTUAL_MIN = 600;
const OV_OVERSCAN = 30;
// Row and heading heights, measured from the page once (the theme sets them).
function ovMeasure() {
  if (state.ovRowH) return;
  const box = $('ov-list');
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;left:0;right:0;top:0';
  probe.innerHTML = '<div class="ov-row"><div class="ov-chk"></div><div class="ov-pct"><div class="lbl">0%</div></div><div class="ov-name"><span>x</span></div><div class="ov-items">0</div><div class="ov-bytes">0</div></div>' +
                    '<div class="ov-pairhead"><span class="n">1</span>x</div>';
  box.appendChild(probe);
  const row = probe.children[0], head = probe.children[1];
  const cs = getComputedStyle(head);
  state.ovRowH = row.getBoundingClientRect().height || 26;
  state.ovHeadH = head.getBoundingClientRect().height + parseFloat(cs.marginTop || 0) + parseFloat(cs.marginBottom || 0);
  probe.remove();
}
// Where each row starts, heading included, in list coordinates.
function ovLayout() {
  ovMeasure();
  const n = state.ovItems.length;
  const top = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) top[i + 1] = top[i] + (state.ovHeads[i] ? state.ovHeadH : 0) + state.ovRowH;
  state.ovVirtual = { top };
}
function drawOvWindow() {
  const v = state.ovVirtual;
  if (!v) return;
  const box = $('ov-list');
  const n = state.ovItems.length;
  const y0 = box.scrollTop, y1 = y0 + box.clientHeight;
  let a = 0, b = n;
  // Binary search for the first row ending below the top of the view.
  let lo = 0, hi = n;
  while (lo < hi) { const m = (lo + hi) >> 1; if (v.top[m + 1] <= y0) lo = m + 1; else hi = m; }
  a = Math.max(0, lo - OV_OVERSCAN);
  lo = a; hi = n;
  while (lo < hi) { const m = (lo + hi) >> 1; if (v.top[m] < y1) lo = m + 1; else hi = m; }
  b = Math.min(n, lo + OV_OVERSCAN);
  if (v.a === a && v.b === b && v.drawn === state.ovItems) return;
  v.a = a; v.b = b; v.drawn = state.ovItems;
  // The first heading drawn keeps its top margin inside the spacer's height.
  box.innerHTML = `<div class="ov-spacer" style="height:${v.top[a]}px"></div>` +
    state.ovItems.slice(a, b).join('') +
    `<div class="ov-spacer" style="height:${v.top[n] - v.top[b]}px"></div>` + state.ovBack;
}
// The keys a lasso covers, from the layout rather than the rows in the page.
function ovKeysBetween(yTop, yBot) {
  const v = state.ovVirtual;
  const out = [];
  if (!v) return out;
  for (let i = 0; i < state.ovOrder.length; i++) {
    const rowTop = v.top[i + 1] - state.ovRowH;
    if (v.top[i + 1] > yTop && rowTop < yBot) out.push(state.ovOrder[i]);
    else if (rowTop >= yBot) break;
  }
  return out;
}

// What a gesture on ONE row applies to: the whole selection when that row is
// part of it, the row alone otherwise. Rows with no node of their own (never
// seen in practice) are dropped rather than sent to the engine as -1.
function ovIndicesFor(key) {
  const keys = state.ovSel.has(key) && state.ovSel.size > 1 ? [...state.ovSel] : [key];
  return keys.map(k => state.ovByKey.get(k))
             .filter(g => g && g.idx >= 0)
             .map(g => g.idx);
}

// The keys of a pair's top-level rows: what its heading stands for.
function ovPairKeys(pairIdx) {
  return state.ovOrder.filter(k => {
    const g = state.ovByKey.get(k);
    return g && g.pairIdx === pairIdx && g.depth === 0;
  });
}

function clearOvSel() {
  state.ovSel.clear();
  state.ovAnchor = null;
}

// Clicking a column title orders the panel by it, at every level of the tree.
// First click on a name reads A→Z; first click on a number puts the biggest
// first, which is what a size column is usually asked for.
function renderOvHead() {
  const s = state.ovSort;
  for (const cell of document.querySelectorAll('#ov-head [data-sort]')) {
    const on = cell.dataset.sort === s.key;
    cell.classList.toggle('on', on);
    cell.dataset.dir = on ? s.dir : '';
  }
}

$('ov-head').addEventListener('click', async e => {
  const cell = e.target.closest('[data-sort]');
  if (!cell) return;
  const k = cell.dataset.sort;
  const s = state.ovSort;
  state.ovSort = s.key === k
    ? { key: k, dir: s.dir === 'asc' ? 'desc' : 'asc' }
    : { key: k, dir: k === 'name' ? 'asc' : 'desc' };
  renderOvHead();
  await refreshOverview();
});

// The bar above the grid that says what it is currently showing, and how to
// get back to everything.
function renderScopeBar() {
  const bar = $('scope-bar');
  const sc = state.view.scope;
  // A whole pair (double-click on its heading) shows by its name alone.
  if (!sc || (!sc.rel && !sc.label)) { bar.style.display = 'none'; return; }
  bar.style.display = '';
  $('scope-name').textContent = sc.rel;
  $('scope-pair').textContent = bidiLabel(sc.label || '');
  $('scope-pair').style.display = sc.label ? '' : 'none';
}

async function setScope(pairIdx, rel, label) {
  // (0.9.5) In COMPARE mode the overview shows that folder in the two panels
  // (0.9.6: opened in the tree, selected, on screen).
  if (isCompareOnly()) { await cmpReveal(pairIdx, rel); return; }
  const sc = state.view.scope;
  const same = sc && sc.p === pairIdx && sc.rel === rel;
  state.view.scope = same ? null : { p: pairIdx, rel, label };
  renderScopeBar();
  await refreshGrid(true);
  await refreshOverview();
}

// Selection + right-click in the overview: same behaviour as the grid.
// Clicking a folder in the overview shows THAT folder in the grid — the
// panel is a navigator, not just a legend. Clicking it again shows everything.
//
// It also unfolds, so one click answers "what is in there?" in both places at
// once: the folder opens in the panel and the grid narrows to it. The arrow
// alone unfolds WITHOUT touching the grid, for reading down a tree while the
// grid stays where it is.
// (0.9.4) A long overview draws the rows that come into view.
{
  let pending = false;
  $('ov-list').addEventListener('scroll', () => {
    if (!state.ovVirtual || pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; drawOvWindow(); });
  }, { passive: true });
  window.addEventListener('resize', () => { if (state.ovVirtual) { state.ovVirtual.a = -1; drawOvWindow(); } });
}
$('ov-list').addEventListener('click', async e => {
  if (lassoJustEnded) { lassoJustEnded = false; return; }   // the release of a lasso
  // A pair's heading selects everything in that pair (Cmd/Ctrl adds it to
  // the selection), for Space and the right-click menu to act on.
  const head = e.target.closest('.ov-pairhead[data-pair]');
  if (head) {
    // Double-click: this pair alone, as a double-click on a folder shows that folder.
    if (e.detail >= 2) { await openOvPair(Number(head.dataset.pair), head.dataset.label || ''); return; }
    const keys = ovPairKeys(Number(head.dataset.pair));
    if (!keys.length) return;
    state.ovSel = new Set((e.metaKey || e.ctrlKey ? [...state.ovSel] : []).concat(keys));
    state.ovAnchor = keys[keys.length - 1];
    await refreshOverview();
    return;
  }
  const it = e.target.closest('.ov-row');
  // Nothing under the pointer: the empty part of the panel is the way back to
  // the whole run.
  if (!it) {
    if (viewIsNarrowed()) await showEverything();
    return;
  }
  const key = it.dataset.pair + ':' + it.dataset.rel;
  const kids = it.dataset.kids === '1';

  // The tick box. Inside a selection it applies to the WHOLE selection — that
  // is the batch this panel was missing: ten camera folders out of a run used
  // to be ten trips through the grid.
  const box = e.target.closest('[data-act="toggle"]');
  if (box) {
    const on = !!box.checked;
    const idxs = ovIndicesFor(key);
    if (!idxs.length) return;
    state.stats = await API.setActive(idxs, on);
    afterEdit();
    await dropScopeIfEmpty();
    await refreshOverview();
    return;
  }

  // Shift extends from the last row clicked, Cmd/Ctrl adds or removes one.
  // Neither moves the grid: picking a batch is not the same gesture as asking
  // to look at a folder.
  if (e.shiftKey && state.ovAnchor && state.ovByKey.has(state.ovAnchor)) {
    const a = state.ovOrder.indexOf(state.ovAnchor);
    const b = state.ovOrder.indexOf(key);
    if (a >= 0 && b >= 0) {
      state.ovSel = new Set(state.ovOrder.slice(Math.min(a, b), Math.max(a, b) + 1));
      await refreshOverview();
    }
    return;
  }
  if (e.metaKey || e.ctrlKey) {
    if (state.ovSel.has(key)) state.ovSel.delete(key); else state.ovSel.add(key);
    state.ovAnchor = key;
    await refreshOverview();
    return;
  }

  if (e.target.closest('.ov-twist')) {
    if (!kids) return;
    if (state.ovOpen.has(key)) state.ovOpen.delete(key); else state.ovOpen.add(key);
    await refreshOverview();
    return;
  }

  if (e.detail >= 2) { await openOvRow(it); return; }

  // A plain click only SELECTS (0.8.5). Unfolding and narrowing the grid to
  // the folder is the double-click below: a click that also opened the folder
  // pushed every row under it down the panel, and picking three folders in a
  // row meant chasing them.
  state.ovSel = new Set([key]);
  state.ovAnchor = key;
  await refreshOverview();
});

// Double-click on a pair's heading: the grid shows that pair alone (again:
// everything); in COMPARE mode, the panels show that pair.
async function openOvPair(pairIdx, label) {
  if (isCompareOnly()) { cmp.p = pairIdx; await cmpLoad(false); return; }
  await setScope(pairIdx, '', label);
  await renderWindow();
}

// Double-click: open the folder in the panel and show it in the grid. Read
// from the click's own count rather than a 'dblclick' listener: the first
// click redraws the panel, so the two clicks do not land on the same element
// and the browser would not always call it a double-click.
async function openOvRow(it) {
  const key = it.dataset.pair + ':' + it.dataset.rel;
  const kids = it.dataset.kids === '1';
  const idx = Number(it.dataset.idx);
  if (idx >= 0) state.selIdx = idx;
  state.ovSel = new Set([key]);
  state.ovAnchor = key;
  const pairIdx = Number(it.dataset.pair);
  const label = it.dataset.tip.startsWith('[') ? it.dataset.tip.slice(1, it.dataset.tip.indexOf(']')) : '';
  // `scoped` is what setScope is about to toggle off, so the folder folds on
  // the same click that puts the grid back to everything.
  if (kids) {
    if (it.classList.contains('scoped')) state.ovOpen.delete(key);
    else state.ovOpen.add(key);
  }
  await setScope(Number.isNaN(pairIdx) ? 0 : pairIdx, it.dataset.rel, label);
  await renderWindow();
}

// ── Lasso: drag across the panel to select several rows at once (0.8.5) ──
// From anywhere in the list — a row or the empty space below — except the
// tick box and the arrow. Cmd/Ctrl adds to what is already selected. A press
// that does not move is an ordinary click; one that moves more than a few
// pixels becomes a lasso, and the click that follows the release is ignored.
let lasso = null;
let lassoJustEnded = false;
function lassoApply(finalPass) {
  const list = $('ov-list');
  const lr = list.getBoundingClientRect();
  const top = Math.min(lasso.y0, lasso.y1) - list.scrollTop + lr.top;
  const bot = Math.max(lasso.y0, lasso.y1) - list.scrollTop + lr.top;
  const hit = new Set(lasso.add ? lasso.before : []);
  // (0.9.4) A long overview has only some of its rows in the page: the rows
  // a lasso covers are read from the layout.
  if (state.ovVirtual) {
    for (const k of ovKeysBetween(Math.min(lasso.y0, lasso.y1), Math.max(lasso.y0, lasso.y1))) hit.add(k);
    if (!finalPass) for (const row of list.querySelectorAll('.ov-row')) row.classList.toggle('picked', hit.has(row.dataset.pair + ':' + row.dataset.rel));
    return hit;
  }
  for (const row of list.querySelectorAll('.ov-row')) {
    const r = row.getBoundingClientRect();
    const key = row.dataset.pair + ':' + row.dataset.rel;
    if (r.bottom > top && r.top < bot) hit.add(key);
    if (!finalPass) row.classList.toggle('picked', hit.has(key));
  }
  return hit;
}
function lassoDraw() {
  const list = $('ov-list');
  const x = Math.min(lasso.x0, lasso.x1), y = Math.min(lasso.y0, lasso.y1);
  lasso.el.style.cssText = `left:${x}px;top:${y}px;width:${Math.abs(lasso.x1 - lasso.x0)}px;height:${Math.abs(lasso.y1 - lasso.y0)}px`;
  if (!lasso.el.parentNode) list.appendChild(lasso.el);
}
$('ov-list').addEventListener('mousedown', e => {
  if (e.button !== 0 || e.shiftKey) return;
  if (e.target.closest('[data-act="toggle"]') || e.target.closest('.ov-twist')) return;
  const list = $('ov-list');
  const lr = list.getBoundingClientRect();
  // Not on the scrollbar.
  if (e.clientX > lr.left + list.clientWidth) return;
  const x = e.clientX - lr.left + list.scrollLeft, y = e.clientY - lr.top + list.scrollTop;
  lasso = { x0: x, y0: y, x1: x, y1: y, moved: false, add: e.metaKey || e.ctrlKey,
            before: new Set(state.ovSel), el: document.createElement('div') };
  lasso.el.className = 'ov-lasso';
  const move = ev => {
    if (!lasso) return;
    const r = list.getBoundingClientRect();
    // Near the top or bottom edge, the list scrolls so a long run can be taken.
    if (ev.clientY < r.top + 18) list.scrollTop -= 12;
    else if (ev.clientY > r.bottom - 18) list.scrollTop += 12;
    lasso.x1 = Math.max(0, Math.min(list.clientWidth, ev.clientX - r.left)) + list.scrollLeft;
    lasso.y1 = Math.max(0, ev.clientY - r.top + list.scrollTop);
    if (!lasso.moved && Math.abs(lasso.y1 - lasso.y0) + Math.abs(lasso.x1 - lasso.x0) < 5) return;
    lasso.moved = true;
    document.body.classList.add('lassoing');
    lassoDraw();
    lassoApply(false);
  };
  const up = async () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    document.body.classList.remove('lassoing');
    const l = lasso; lasso = null;
    if (!l || !l.moved) return;
    lasso = l; const hit = lassoApply(true); lasso = null;
    l.el.remove();
    lassoJustEnded = true;
    setTimeout(() => { lassoJustEnded = false; }, 0);
    state.ovSel = hit;
    if (hit.size) state.ovAnchor = [...hit][hit.size - 1];
    await refreshOverview();
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
});

$('ov-list').addEventListener('contextmenu', async e => {
  const head = e.target.closest('.ov-pairhead[data-pair]');
  if (head) {
    e.preventDefault();
    const p = Number(head.dataset.pair);
    const keys = ovPairKeys(p);
    if (!keys.length) return;
    if (!keys.every(k => state.ovSel.has(k))) { state.ovSel = new Set(keys); state.ovAnchor = keys[keys.length - 1]; }
    await refreshOverview();
    const rows = keys.map(k => state.ovByKey.get(k)).filter(g => g && g.idx >= 0);
    const pair = completePairs()[p] || {};
    openCtx(e.clientX, e.clientY, {
      pairHead: true, left: pair.left, right: pair.right,
      active: rows.some(g => g.active),
      batch: ovIndicesFor(keys[0]),
    });
    return;
  }
  const it = e.target.closest('.ov-row');
  if (!it) return;
  e.preventDefault();
  const idx = Number(it.dataset.idx);
  if (idx < 0) return;
  state.selIdx = idx;
  await refreshOverview();
  await renderWindow();
  const key = it.dataset.pair + ':' + it.dataset.rel;
  if (!state.ovSel.has(key)) { state.ovSel = new Set([key]); state.ovAnchor = key; }
  await refreshOverview();
  openCtx(e.clientX, e.clientY, {
    // rel is the path from the root of the pair — inside an unfolded folder
    // the name alone would build an exclusion pattern for the wrong level.
    idx, rel: it.dataset.rel, name: it.dataset.name,
    type: it.dataset.type, active: it.dataset.active === '1',
    // Right-clicking inside a selection excludes the whole selection.
    batch: ovIndicesFor(key),
  });
});

// ── Auto-sync — compare + synchronize every N minutes ──────────────────────
// Armed only after an explicit confirmation. While armed the whole window is
// framed in red and the big SYNCHRONIZE button turns into a red AUTO-SYNC ON
// indicator (clicking it disarms). Runs are fully unattended: no dialogs, the
// summary only pops up on errors.
function isAutoOn() {
  return !!(state.job && state.job.autoSync && state.job.autoSync.enabled);
}

const SYNC_BTN_HTML = $('btn-sync') ? $('btn-sync').innerHTML : '';

function renderAutoUi() {
  const on = isAutoOn();
  const left = Math.max(0, state.auto.nextAt - Date.now());
  const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
  const count = `${m}:${String(s).padStart(2, '0')}`;

  $('auto-switch').checked = on;
  // Armed, the runs were promised with read-back as it was then: disarm to change it.
  $('readback-switch').disabled = on;
  $('auto-count').textContent = on ? (state.busy ? 'running' : count) : '';
  document.body.classList.toggle('autosync', on);

  const btn = $('btn-sync');
  btn.classList.toggle('auto', on);
  if (on) {
    btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10v4h4"/><path d="m12 14 1.535-1.605a5 5 0 0 1 8 1.5"/><path d="M22 22v-4h-4"/><path d="m22 18-1.535 1.605a5 5 0 0 1-8-1.5"/><path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v.5"/></svg>` +
      `AUTO-SYNC ON: ${state.busy ? 'running' : count}`;
    btn.setAttribute('data-tip', 'Auto-sync is armed: syncto runs by itself. Click to disarm.');
    if (!state.busy) btn.disabled = false;
  } else {
    btn.innerHTML = SYNC_BTN_HTML;
    btn.removeAttribute('data-tip');
    if (isCompareOnly()) btn.dataset.tip = CMP_SYNC_TIP;
    btn.disabled = !!state.busy || isCompareOnly() || !state.stats || state.stats.filesToProcess === 0;
  }
}
// Legacy name used by jobToUi and the tick loop.
function renderAutoBtn() { renderAutoUi(); }

function autoSchedule() {
  state.auto.nextAt = Date.now() + (state.job.autoSync.minutes || 30) * 60000;
}

function autoStart() {
  autoSchedule();
  if (state.auto.tick) clearInterval(state.auto.tick);
  state.auto.tick = setInterval(async () => {
    renderAutoBtn();
    const j = state.job;
    if (!j || !j.autoSync || !j.autoSync.enabled) return;
    if (Date.now() < state.auto.nextAt) return;
    if (state.busy) { state.auto.nextAt = Date.now() + 30000; return; }   // busy: try again shortly
    await autoRun();
    autoSchedule();
  }, 1000);
  renderAutoBtn();
}

function autoStop() {
  if (state.auto.tick) clearInterval(state.auto.tick);
  state.auto.tick = null;
  state.auto.nextAt = 0;
  $('footer-auto').textContent = '';
  renderAutoBtn();
}

async function autoRun() {
  uiToJob();
  if (!completePairs().length) return;
  // (0.9.5) Never in COMPARE mode: auto-sync synchronizes.
  if (isCompareOnly()) { state.job.autoSync.enabled = false; autoStop(); renderAutoUi(); return; }
  state.selIdx = null;
  const stamp = () => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  state.busy = 'compare';
  startCompareUi('AUTO-SYNC · COMPARING');
  const comparedPairs = pairsKey(completePairs());
  const comparedPlan  = planKeyOf(state.job);
  const cmp = await ipc(API.compare(state.job));
  $('btn-pause').style.display = '';
  if (!cmp.ok) {
    state.busy = null; setBusyUi(false);
    $('footer-auto').textContent = `auto-sync ${stamp()}: comparison failed: ${cmp.error}`;
    return;
  }
  // (0.9.0) STOP during auto-sync's comparison: this cycle ends there. It
  // used to go on to a synchronization the engine refused, then report a
  // failure and send a "run failed" notification for a stop asked for.
  if (cmp.cancelled) {
    state.busy = null; setBusyUi(false);
    state.stats = null;
    renderStats(); await refreshGrid(true); await refreshOverview();
    $('footer-auto').textContent = `auto-sync ${stamp()}: comparison cancelled: nothing synchronized`;
    return;
  }
  state.stats = cmp.stats;
  state.comparedPairs = comparedPairs;
  state.planStale = false;
  state.comparedPlan  = comparedPlan;
  renderStats(); await refreshGrid(true); await refreshOverview();

  // Unattended run + unreadable folder = the one combination that must never
  // proceed: an unreadable side looks empty, and nobody is watching. The
  // engine refuses too (fatal errors block sync); this spares the attempt.
  if (cmp.errors && cmp.errors.length) {
    state.busy = null; setBusyUi(false);
    $('footer-auto').textContent =
      `auto-sync ${stamp()}: ${cmp.errors.length} folder error(s) during comparison: synchronization skipped`;
    return;
  }

  if (cmp.stats.filesToProcess === 0) {
    state.busy = null; setBusyUi(false);
    $('footer-auto').textContent = `auto-sync ${stamp()}: already in sync`;
    return;
  }

  state.busy = 'sync';
  state.checkSkipped = false;
  startRunUi('Auto-sync: synchronizing…');
  const res = await ipc(API.sync(state.job));
  state.busy = null;
  setBusyUi(false);
  if (!res.ok) {
    $('footer-auto').textContent = `auto-sync ${stamp()}: failed: ${res.error}`;
    // A run that failed is the one a person away from the screen most needs
    // to hear about — and auto-sync is unattended by definition. The manual
    // path has sent this since 0.4.0; this one returned before it.
    notifyRunFailed(res.error);
    return;
  }
  dropCarriedPaths(res);
  const c = res.counters;
  const bits = [];
  if (c.files)  bits.push(`${c.files} copied`);
  if (c.moved)  bits.push(`${c.moved} moved`);
  if (c.renamed) bits.push(`${c.renamed} renamed for Windows`);
  if (c.deleted)bits.push(`${c.deleted} removed`);
  $('footer-auto').textContent =
    `auto-sync ${stamp()}: ${bits.length ? bits.join(', ') : 'done'}${res.errors.length ? `: ${res.errors.length} ERROR(S)` : ''}`;
  if (res.errors.length) showSummary(res);   // errors deserve a face
  await doCompareQuiet();
  await afterRun(res);
}

// ── Resizable panels ───────────────────────────────────────────────────────
// Three grips: sidebar width, Jobs/Overview split, and the source/destination
// pane ratio in the grid (drag the arrow column header). All persisted.
function installSplitters(ui) {
  const sidebar = $('sidebar');
  const jobs    = $('sb-jobs');
  const wrap    = $('gridwrap');

  if (ui.sidebarW) sidebar.style.width = ui.sidebarW + 'px';
  if (ui.jobsH)    jobs.style.height   = ui.jobsH + 'px';
  if (ui.paneL) {
    wrap.style.setProperty('--fL', ui.paneL + 'fr');
    wrap.style.setProperty('--fR', (1 - ui.paneL) + 'fr');
  }

  const drag = (el, axis, onMove, onEnd) => {
    el.addEventListener('mousedown', e => {
      e.preventDefault();
      el.classList.add('drag');
      document.body.classList.add(axis === 'x' ? 'dragging-col' : 'dragging-row');
      const move = ev => onMove(ev);
      const up = () => {
        el.classList.remove('drag');
        document.body.classList.remove('dragging-col', 'dragging-row');
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        onEnd();
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  };

  drag($('split-sb'), 'x',
    ev => { sidebar.style.width = Math.min(480, Math.max(180, ev.clientX)) + 'px'; },
    () => API.savePrefs({ ui: { sidebarW: parseInt(sidebar.style.width, 10) } }));

  drag($('split-jobs'), 'y',
    ev => {
      const top = sidebar.getBoundingClientRect().top;
      jobs.style.height = Math.min(sidebar.clientHeight - 140, Math.max(120, ev.clientY - top)) + 'px';
    },
    () => API.savePrefs({ ui: { jobsH: parseInt(jobs.style.height, 10) } }));

  // Grid pane ratio: drag the ⇄ header cell sideways.
  const gripe = document.querySelector('#gridhead .c-act');
  gripe.style.cursor = 'col-resize';
  gripe.setAttribute('data-tip', 'Drag sideways to resize the two panes');
  drag(gripe, 'x',
    ev => {
      const r = wrap.getBoundingClientRect();
      const ratio = Math.min(.75, Math.max(.25, (ev.clientX - r.left) / r.width));
      wrap.style.setProperty('--fL', ratio + 'fr');
      wrap.style.setProperty('--fR', (1 - ratio) + 'fr');
      wrap.dataset.ratio = ratio.toFixed(3);
    },
    () => API.savePrefs({ ui: { paneL: Number(wrap.dataset.ratio) || 0.5 } }));

  // Size and Date columns, each side. The date needs room for "2026-08-13
  // 15:40" in full — a truncated date is exactly what you are reading when a
  // comparison says two copies differ.
  const COL_DEFAULT = { szL: 76, dtL: 136, szR: 76, dtR: 136 };
  const cols = Object.assign({}, COL_DEFAULT, ui.cols || {});
  const setCol = (k, w) => { cols[k] = w; wrap.style.setProperty('--' + k, w + 'px'); };
  for (const k of Object.keys(cols)) setCol(k, cols[k]);
  for (const cell of document.querySelectorAll('#gridhead > div[data-col]')) {
    const k = cell.dataset.col;
    const grip = document.createElement('span');
    grip.className = 'col-grip';
    grip.setAttribute('data-tip', 'Drag to resize · double-click to reset');
    cell.appendChild(grip);
    let startX = 0, startW = 0;
    grip.addEventListener('mousedown', e => { startX = e.clientX; startW = cols[k]; });
    drag(grip, 'x',
      ev => setCol(k, Math.round(Math.min(360, Math.max(48, startW + (startX - ev.clientX))))),
      () => API.savePrefs({ ui: { cols } }));
    grip.addEventListener('dblclick', () => { setCol(k, COL_DEFAULT[k]); API.savePrefs({ ui: { cols } }); });
  }
}

// ── Drop zones — drag a volume or folder anywhere in the window ────────────
// As soon as something draggable from the Finder/Explorer enters the window,
// two big halves appear: left = source, right = destination. Dropping a file
// instead of a folder assigns its parent folder.
function installDropZones() {
  const ov = $('drop-ov');
  let depth = 0;

  const close = () => { depth = 0; ov.classList.remove('open');
    $('drop-src').classList.remove('over'); $('drop-dst').classList.remove('over'); };

  window.addEventListener('dragenter', e => {
    const types = e.dataTransfer ? Array.from(e.dataTransfer.types || []) : [];
    if (!types.includes('Files')) return;
    depth++;
    ov.classList.add('open');
  });
  window.addEventListener('dragleave', () => { if (--depth <= 0) close(); });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => { e.preventDefault(); close(); });

  const assign = async (half, inputId, e) => {
    e.preventDefault(); e.stopPropagation();
    const f = e.dataTransfer.files[0];
    close();
    if (!f) return;
    let p = API.getPathForFile(f);
    if (!p) return;
    // A dropped FILE means "use the folder it lives in".
    if (!(await API.folderExists(p))) {
      const cut = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
      if (cut > 0) p = p.slice(0, cut);
    }
    $(inputId).value = p;
    onPathChanged();
  };

  for (const [halfId, inputId] of [['drop-src', 'left-path'], ['drop-dst', 'right-path']]) {
    const half = $(halfId);
    half.addEventListener('dragover', e => { e.preventDefault(); half.classList.add('over'); });
    half.addEventListener('dragleave', () => half.classList.remove('over'));
    half.addEventListener('drop', e => assign(half, inputId, e));
  }
}

// ── Update notice — same behaviour as ingesto ──────────────────────────────
// Small dismissible overlay; dismissing remembers the version so the same one
// never nags twice.
function showUpdateNotice({ version, url }) {
  if (version === state.updateDismissedVersion) return;
  if (document.getElementById('update-ov')) return;
  const ov = document.createElement('div');
  ov.id = 'update-ov';
  ov.className = 'ov open';
  ov.innerHTML =
    `<div class="mcard sm">` +
    `<div class="m-h1" style="display:flex;align-items:center;gap:9px">` +
    `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="var(--green)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>` +
    `New version available</div>` +
    `<div class="m-sub">syncto v${esc(version)} is available. You're on v${esc(state.version || '')}.</div>` +
    `<div class="m-btns">` +
    `<button class="m-btn" id="upd-later">Later</button>` +
    `<button class="m-btn primary" id="upd-go">Download</button></div>` +
    `</div>`;
  document.body.appendChild(ov);
  const dismiss = () => {
    state.updateDismissedVersion = version;
    API.savePrefs({ updateDismissedVersion: version });
    ov.remove();
  };
  ov.querySelector('#upd-later').onclick = dismiss;
  ov.querySelector('#upd-go').onclick = () => { API.openExternal(url); dismiss(); };
  ov.onclick = e => { if (e.target === ov) dismiss(); };
}

// A run that failed before producing a result still has to reach the phone.
function notifyRunFailed(message) {
  API.ntfyRun({
    counters: {}, errors: [{ rel: '', message: String(message || 'The run failed.') }],
    durationMs: 0,
  }, state.job.name).catch(() => {});
}

// ── After the run ──────────────────────────────────────────────────────────
// A machine that shuts itself down takes the summary with it, so the action
// only fires on a run with nothing to read: no errors, not cancelled, lock
// never lost. And even then, thirty seconds with a Cancel button in the way.
const AFTER_SECONDS = 30;
const afterState = { timer: null, left: 0, action: 'none' };

function runWasClean(res) {
  return !res.cancelled && !res.stopped && !res.lockLost &&
         !(res.errors && res.errors.length) &&
         !(res.counters && res.counters.errors);
}

function stopCountdown() {
  if (afterState.timer) { clearInterval(afterState.timer); afterState.timer = null; }
  $('ov-after').classList.remove('open');
}

async function fireAfterAction() {
  stopCountdown();
  const res = await API.afterSync(afterState.action, afterState.clean === true);
  if (res && !res.ok && res.error) showError('The machine did not respond', res.error);
}

function startAfterCountdown(action) {
  // Title, line under it, and the button that does it at once (it says what happens).
  const WHAT = {
    quit    : ['syncto will quit',       'The synchronization finished with no errors.', 'Quit now'],
    sleep   : ['This machine will sleep', 'The synchronization finished with no errors.', 'Sleep now'],
    shutdown: ['This machine will shut down', 'The synchronization finished with no errors.', 'Shut down now'],
  };
  const w = WHAT[action];
  if (!w) return;
  afterState.action = action;
  afterState.clean = true;      // only ever reached from a clean run
  afterState.left = AFTER_SECONDS;
  $('after-what').textContent = w[0];
  $('after-sub').textContent  = w[1];
  $('after-now').textContent  = w[2];
  $('after-count').textContent = String(afterState.left);
  $('ov-after').classList.add('open');
  afterState.timer = setInterval(() => {
    afterState.left--;
    $('after-count').textContent = String(Math.max(0, afterState.left));
    if (afterState.left <= 0) fireAfterAction();
  }, 1000);
}

// ── When it finishes: the title-bar menu ───────────────────────────────────
// Read from the job at the END of the run, so a change made while the files
// are being copied is the one that counts.
const AFTER_UI = {
  none    : ['Do nothing',  '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>'],
  quit    : ['Quit syncto', '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>'],
  sleep   : ['Sleep',       '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'],
  shutdown: ['Shut down',   '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>'],
};

function renderAfterBtn() {
  const v = (state.job && state.job.sync && AFTER_UI[state.job.sync.afterSync]) ? state.job.sync.afterSync : 'none';
  const b = $('btn-after');
  b.dataset.v = v;
  b.classList.toggle('set', v !== 'none');
  b.querySelector('svg').innerHTML = AFTER_UI[v][1];
  b.dataset.tip = `When it finishes: ${AFTER_UI[v][0].toLowerCase()}`;
  for (const it of document.querySelectorAll('#after-menu .ctx-it')) {
    it.classList.toggle('on', it.dataset.v === v);
    it.setAttribute('aria-checked', it.dataset.v === v ? 'true' : 'false');
  }
}

function closeAfterMenu() { $('after-menu').classList.remove('open'); }

function bindAfterMenu() {
  $('btn-after').addEventListener('click', e => {
    e.stopPropagation();
    renderAfterBtn();
    $('after-menu').classList.toggle('open');
  });
  $('after-menu').addEventListener('click', e => {
    const it = e.target.closest('.ctx-it[data-v]');
    if (!it) return;
    state.job.sync.afterSync = it.dataset.v;
    renderAfterBtn();
    closeAfterMenu();
    persist();
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('.after-wrap')) closeAfterMenu();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAfterMenu(); });
}

// Called once a run is over, before anything else can grab attention.
async function afterRun(res) {
  // The notification goes out whatever happened — that is the point of being
  // told on a phone. It never blocks and never fails the run, but a failure to
  // SEND is worth a line: someone who relies on it for overnight backups
  // otherwise reads silence as success.
  API.ntfyRun(res, state.job.name).then(r => {
    if (r && !r.ok && !r.skipped) {
      $('status-note').textContent = `The phone notification could not be sent: ${r.error}`;
    }
  }).catch(() => {});

  const action = (state.job.sync && state.job.sync.afterSync) || 'none';
  if (action === 'none') return;
  // (0.8.8) Never while auto-sync is armed, whoever started this run: the
  // machine has to stay up for the next cycle, and auto-sync stays on.
  // (Until 0.8.7 the first clean cycle disarmed auto-sync and shut down.)
  if (isAutoOn()) {
    $('status-note').textContent =
      `“${action === 'quit' ? 'Quit syncto' : action === 'sleep' ? 'Sleep' : 'Shut down'}” was skipped: ` +
      `auto-sync is on.`;
    return;
  }
  if (!runWasClean(res)) {
    $('status-note').textContent =
      `“${action === 'quit' ? 'Quit syncto' : action === 'sleep' ? 'Sleep' : 'Shut down'}” was skipped: ` +
      `the run did not finish cleanly.`;
    return;
  }
  startAfterCountdown(action);
}

// ntfy settings live in the preferences, not in the job: a phone belongs to a
// person and a machine, not to a folder pair shared inside a .syncto file.
async function loadNtfyUi() {
  const n = await API.ntfyGet();
  $('st-ntfy-en').checked      = n.enabled;
  $('st-ntfy-server').value    = n.server;
  $('st-ntfy-topic').value     = n.topic;
  renderNtfyBtn();
}

// (0.9.2) The title-bar bell reads the same two fields as the settings, so the
// two can never disagree: on = ntfy enabled in Settings.
const NTFY_ICON_ON  = '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>';
const NTFY_ICON_OFF = '<path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5"/><path d="M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="m2 2 20 20"/>';
function renderNtfyBtn() {
  // (0.9.4) On means: switched on AND somewhere to send to.
  const on = $('st-ntfy-en').checked && !!$('st-ntfy-topic').value.trim();
  const b = $('btn-ntfy');
  b.classList.toggle('on', on);
  b.classList.toggle('off', !on);
  b.querySelector('svg').innerHTML = on ? NTFY_ICON_ON : NTFY_ICON_OFF;
  b.dataset.tip = on ? 'ntfy notifications: on (click to turn off)' : 'ntfy notifications: off (click to turn on)';
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
}

// (0.9.4) Said in Settings, next to the field, not in the status line behind it.
function ntfyAsk() {
  const res = $('st-ntfy-res');
  res.textContent = 'Enter a topic first.'; res.style.color = 'var(--orange)';
  $('st-ntfy-topic').focus();
}

function ntfyPatchFromUi() {
  return {
    enabled: $('st-ntfy-en').checked,
    server : $('st-ntfy-server').value.trim(),
    topic  : $('st-ntfy-topic').value.trim(),
  };
}

function bindAfterAndNtfy() {
  bindAfterMenu();
  $('after-cancel').addEventListener('click', () => {
    stopCountdown();
    $('status-note').textContent = 'Cancelled: the machine was left alone.';
  });
  $('after-now').addEventListener('click', fireAfterAction);

  for (const id of ['st-ntfy-en', 'st-ntfy-server', 'st-ntfy-topic']) {
    $(id).addEventListener('change', () => {
      // (0.9.4) Switched on with no topic: there is nowhere to send anything,
      // and the bell turned green all the same. Same rule as the bell's click.
      if (id === 'st-ntfy-en' && $('st-ntfy-en').checked && !$('st-ntfy-topic').value.trim()) {
        $('st-ntfy-en').checked = false;
        ntfyAsk();
      }
      API.ntfySave(ntfyPatchFromUi());
      renderNtfyBtn();
    });
  }

  // One click turns ntfy on or off. With no topic there is nowhere to send
  // anything: the click opens Settings on the topic field instead.
  $('btn-ntfy').addEventListener('click', async () => {
    const on = $('st-ntfy-en').checked;
    if (!on && !$('st-ntfy-topic').value.trim()) {
      $('btn-settings').click();
      ntfyAsk();
      return;
    }
    $('st-ntfy-en').checked = !on;
    renderNtfyBtn();
    await API.ntfySave(ntfyPatchFromUi());
  });

  $('st-ntfy-test').addEventListener('click', async () => {
    const res = $('st-ntfy-res');
    const topic = $('st-ntfy-topic').value.trim();
    if (!topic) { res.textContent = 'Enter a topic first.'; res.style.color = 'var(--orange)'; return; }
    res.textContent = 'Sending…'; res.style.color = 'var(--text3)';
    await API.ntfySave(ntfyPatchFromUi());
    const r = await API.ntfyTest(ntfyPatchFromUi());
    if (r && r.ok) { res.textContent = '✓ Sent: check your phone.'; res.style.color = 'var(--green)'; }
    else { res.textContent = '✗ ' + ((r && r.error) || 'Failed'); res.style.color = 'var(--red)'; }
  });
}

// ── (0.9.5) COMPARE mode ───────────────────────────────────────────────────
// Asked for by Manuel López (27/10/2026): compare two folders or volumes side
// by side without synchronizing anything. Built like filo's synchronized
// browsing, with its codes (Noar): two panels, both sides moving together;
// yellow = only on this side, green = newer on this side. (0.9.6) After
// Manuel López's second round: a tree, both sides on the same rows, folders
// opened and closed in place (as Beyond Compare), All / Equal / Different.
// The engine answers from the comparison in memory (compareTree): no disk and
// no server is read while browsing.
// `open` holds the folders opened (their paths, per pair); `rows` what the
// engine returned; `sel` is the row the keyboard and Shift-click start from;
// `picked` every row selected (Cmd/Ctrl-click, Shift-click: 0.9.5).
const cmp = { p: 0, view: 'all', cat: '', search: '', data: null, sk: null, count: 0, pos: new Map(), det: new Map(), want: null, sel: null, picked: new Set(), seq: 0 };
const CMP_ROW = 27;
const CMP_SYNC_TIP = 'COMPARE mode never synchronizes. Right-click an item to copy it to the other side, or choose a synchronization mode above.';
const CMP_NOTE = 'Comparison only: nothing is synchronized. Right-click an item to copy it to the other side.';
// (0.9.7) "equal" everywhere: the button says Equal (Manuel López's word).
const CMP_LABEL = {
  onlyL: 'only in source', onlyR: 'only in destination',
  newL: 'newer in source', newR: 'newer in destination',
  diff: 'different', same: 'equal',
};
const CMP_CODES = ['onlyL', 'onlyR', 'newL', 'newR', 'diff', 'same'];   // engine's CMP_CATS order

function isCompareOnly() { return !!(state.job && state.job.compareOnly); }

// The mark a row carries on one side: 'o' only here, 'n' newer here (or same
// date, other size, which FileZilla and filo mark green on both sides).
function cmpMark(it, side) {
  const L = side === 'left';
  if (it.cmp === (L ? 'onlyL' : 'onlyR')) return 'o';
  if (it.cmp === (L ? 'newL' : 'newR') || it.cmp === 'diff') return 'n';
  return '';
}
function cmpInsideText(c) {
  if (!c) return '';
  const bits = [];
  for (const k of ['onlyL', 'onlyR', 'newL', 'newR', 'diff']) if (c[k]) bits.push(`${fmtCount(c[k], true)} ${CMP_LABEL[k]}`);
  return bits.join(', ');
}
function cmpTip(it, side) {
  const m = cmpMark(it, side);
  if (it.type === 'folder') {
    const inside = cmpInsideText(it.inside);
    const head = m === 'o' ? `Only in the ${side === 'left' ? 'source' : 'destination'}.` : '';
    return [head, inside ? `Inside: ${inside}.` : (m ? '' : 'Nothing differs inside.'), 'Double-click to open or close it.'].filter(Boolean).join(' ');
  }
  if (it.cmp === 'onlyL' || it.cmp === 'onlyR') return `Only in the ${it.cmp === 'onlyL' ? 'source' : 'destination'}.`;
  if (it.cmp === 'newL' || it.cmp === 'newR') return `Newer in the ${it.cmp === 'newL' ? 'source' : 'destination'}.`;
  if (it.cmp === 'diff') return 'Different on the two sides (same date, another size, or a file on one side and a folder on the other).';
  return 'Equal on the two sides.';
}

// The mode buttons: the four synchronization modes, or COMPARE.
function applyCompareMode() {
  const on = isCompareOnly();
  document.body.classList.toggle('cmpmode', on);
  const b = $('var-compare'); if (b) b.classList.toggle('on', on);
  if (on && isAutoOn()) { state.job.autoSync.enabled = false; autoStop(); renderAutoUi(); }
  $('auto-switch').disabled = on;
  const sync = $('btn-sync');
  if (on) {
    sync.disabled = true;
    sync.dataset.tip = CMP_SYNC_TIP;
  } else {
    delete sync.dataset.tip;
    sync.disabled = !!state.busy || (isAutoOn() ? false : (!state.stats || state.stats.filesToProcess === 0));
  }
  renderStats();
  refreshOverview().catch(() => {});
  if (on) cmpLoad(); else { cmpClear(); refreshGrid(true).catch(() => {}); }
}

// Nothing on screen: no comparison, or not one that still holds.
function cmpClear() {
  cmp.data = null; cmp.sk = null; cmp.count = 0; cmp.pos = new Map(); cmp.det = new Map();
  cmp.sel = null; cmp.picked.clear();
}

// (0.9.6) The tree, both sides on the same rows. (0.9.7) The engine keeps the
// open folders and the flattened list and sends a skeleton (position, depth,
// a few flags per row); the details of the rows on screen are asked for as
// they are drawn (cmpFetch). `ops` opens or closes folders on the way.
async function cmpLoad(keepSel, ops) {
  if (!isCompareOnly()) return;
  const seq = ++cmp.seq;
  // Only a comparison that ran to the end: a cancelled one, or folders changed
  // since, would show both sides of something that is no longer true.
  if (!state.comparedPairs) { cmpClear(); renderCompare(); renderStats(); return; }
  const res = await ipc(API.compareTree(cmp.p, ops || {}, {
    view: cmp.view, cat: cmp.cat, search: cmp.search, showExcluded: !!state.view.showExcluded,
  }));
  if (seq !== cmp.seq) return;
  if (!res || !res.ok) { cmpClear(); renderCompare(); renderStats(); return null; }
  cmp.data = res;
  cmp.p = res.p;
  cmp.sk = res.skel;
  cmp.count = res.count;
  cmp.pos = new Map();
  for (let k = 0; k < res.count; k++) cmp.pos.set(res.skel.idx[k], k);
  cmp.det = new Map();
  cmp.want = null;
  if (keepSel) {
    for (const i of [...cmp.picked]) if (!cmp.pos.has(i)) cmp.picked.delete(i);
    if (cmp.sel != null && !cmp.pos.has(cmp.sel)) cmp.sel = null;
  } else { cmp.sel = null; cmp.picked.clear(); }
  renderCompare();
  renderStats();
  return res;
}

// What the skeleton says of a row, with its details once they are fetched.
function cmpItem(idx) {
  const k = cmp.pos.get(idx);
  if (k == null || !cmp.sk) return null;
  const b = cmp.sk.bits[k];
  const d = cmp.det.get(k);
  return Object.assign({
    pos: k, idx, depth: cmp.sk.depth[k], type: b & 1 ? 'folder' : 'file', cmp: CMP_CODES[cmp.sk.cmp[k]],
    open: !!(b & 2), kids: !!(b & 4), l: b & 8 ? {} : null, r: b & 16 ? {} : null, active: !!(b & 32),
    sendR: !!(b & 64), sendL: !!(b & 128),
  }, d ? { rel: d.rel, name: d.name, l: d.l, r: d.r, inside: d.inside } : {});
}
function cmpAt(k) { return cmp.sk && k >= 0 && k < cmp.count ? cmpItem(cmp.sk.idx[k]) : null; }

// Opens or closes a folder on both sides; the selection goes to it.
async function cmpToggle(it, force) {
  if (!it || it.type !== 'folder') return;
  const on = force != null ? !!force : !it.open;
  cmp.sel = it.idx;
  cmp.picked = new Set([it.idx]);
  await cmpLoad(true, { toggle: { idx: it.idx, on } });
  drawCmpPanels(true);
}
function cmpOpen(it) { return cmpToggle(it); }

// "Expand differences": every folder present on both sides with something
// different inside. A folder on one side only stays closed (its line says it all).
function cmpExpandDiff() { return cmpLoad(true, { expandDiff: true }); }
function cmpCollapseAll() { return cmpLoad(true, { collapse: true }); }

// The overview: that folder, open, selected and on screen.
async function cmpReveal(p, rel) {
  cmp.p = p;
  let res = await cmpLoad(false, { reveal: rel });
  // (0.9.7) Hidden by the view or a chip: back to everything, and said, rather
  // than a double-click that seems to do nothing.
  if (res && res.at < 0 && (cmp.view !== 'all' || cmp.cat || cmp.search)) {
    cmp.view = 'all'; cmp.cat = '';
    res = await cmpLoad(false, { reveal: rel });
    $('status-note').textContent = 'That folder was hidden by the filter: showing everything.';
  }
  if (!res || res.at < 0) return;
  cmp.sel = res.skel.idx[res.at];
  cmp.picked = new Set([cmp.sel]);
  for (const side of ['left', 'right']) $('cmp-' + side).querySelector('.cmp-list').scrollTop = Math.max(0, res.at * CMP_ROW - CMP_ROW * 2);
  drawCmpPanels();
  cmpFocus();
}

// The keyboard goes back to the panels (after a menu, a dialog, a copy).
function cmpFocus() {
  const box = $('cmp-left').querySelector('.cmp-list');
  if (isCompareOnly() && box && document.activeElement !== box && !document.querySelector('.ov.open')) box.focus({ preventScroll: true });
}

function renderCompare() {
  const d = cmp.data;
  const sel = $('cmp-pair');
  if (d && d.pairs > 1) {
    sel.style.display = '';
    sel.innerHTML = d.labels.map((l, i) => `<option value="${i}"${i === d.p ? ' selected' : ''}>${i + 1}. ${esc(bidiLabel(l))}</option>`).join('');
  } else sel.style.display = 'none';
  // (0.9.7) The pair's name, as a title: hidden until there is one.
  $('cmp-where').textContent = d && d.pairs <= 1 ? bidiLabel((d.labels && d.labels[d.p]) || '') : '';
  $('cmp-where').style.display = d && d.pairs <= 1 ? '' : 'none';
  for (const b of document.querySelectorAll('#cmp-view button')) b.classList.toggle('on', b.dataset.v === cmp.view);
  $('cmp-expand').disabled = !d;
  $('cmp-collapse').disabled = !d;
  const t = d && d.pairTotals;
  for (const side of ['left', 'right']) {
    const panel = $('cmp-' + side);
    const info = d && d[side];
    // Cut from the left when too long (the end of a path is what tells
    // folders apart); the marks keep the slashes where they belong.
    panel.querySelector('.cmp-path').textContent = info ? '‎' + info.path + '‎' : '';
    panel.querySelector('.cmp-path').dataset.tip = info ? info.path : '';
    const empty = panel.querySelector('.cmp-empty');
    let msg = '';
    if (!d) msg = state.stats ? '' : 'Press <b>COMPARE</b> to see the two sides.';
    else if (!cmp.count) msg = (cmp.cat || cmp.view !== 'all' || cmp.search) ? 'Nothing here matches the filter.' : 'Both folders are empty.';
    empty.innerHTML = msg;
    empty.style.display = msg ? 'block' : 'none';
    panel.querySelector('.cmp-spacer').style.height = (cmp.count * CMP_ROW) + 'px';
    // (0.9.7) The pair on screen only; "newer" without "different", which
    // has its own figure (they matched neither the chips nor each other).
    const L = side === 'left';
    const o = t ? (L ? t.onlyL : t.onlyR) : 0, n = t ? (L ? t.newL : t.newR) : 0, df = t ? t.diff : 0;
    const parts = [];
    if (o) parts.push(`<span class="o"><b>${fmtCount(o, true)}</b> only here</span>`);
    if (n) parts.push(`<span class="n"><b>${fmtCount(n, true)}</b> newer here</span>`);
    if (df) parts.push(`<span class="n"><b>${fmtCount(df, true)}</b> different</span>`);
    let foot = !d ? '' : parts.length ? parts.join(' · ') : 'Nothing only here, nothing newer here.';
    if (d && d.truncated) foot += ` · <span>list cut at ${fmtCount(cmp.count, true)} rows: close some folders</span>`;
    panel.querySelector('.cmp-foot').innerHTML = foot;
  }
  drawCmpPanels();
}

const CMP_CH_R = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';
const CMP_CH_D = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
function cmpDiffCount(c) { return c ? c.onlyL + c.onlyR + c.newL + c.newR + c.diff : 0; }

// (0.9.6) One row of one side. Manuel López: the status must be readable at a
// glance, name AND icon. filo's codes stay (Noar): yellow = only on this side,
// green = newer on this side; equal fades to grey; a folder with differences
// inside is blue and says how many. A row the side does not have is left
// blank (hatched), so the two sides stay aligned.
function cmpRowHtml(it, side) {
  const st = side === 'left' ? it.l : it.r;
  const sel = cmp.picked.has(it.idx) ? ' sel' : '';
  if (!st) return `<div class="cmp-row miss${sel}" data-idx="${it.idx}"></div>`;
  // (0.9.7) Details not here yet: an empty row of the right height.
  if (it.name == null) return `<div class="cmp-row ph${sel}" data-idx="${it.idx}"></div>`;
  const folder = it.type === 'folder';
  const m = cmpMark(it, side);
  const cls = m === 'o' ? 'only' : m === 'n' ? 'new'
    : folder ? (cmpDiffersInside(it.inside) ? 'diffin' : 'same')
    : it.cmp === 'same' ? 'same' : 'plain';
  const tw = folder && it.kids ? `<span class="tw">${it.open ? CMP_CH_D : CMP_CH_R}</span>` : '<span class="tw no"></span>';
  const name = cls === 'only' || cls === 'new' ? `<span class="hl">${esc(it.name)}</span>` : esc(it.name);
  const badge = cls === 'diffin' ? `<span class="badge">${fmtCount(cmpDiffCount(it.inside), true)}</span>` : '';
  return `<div class="cmp-row ${cls}${folder ? ' fold' : ''}${sel}${it.active ? '' : ' off'}" data-idx="${it.idx}" data-tip="${esc(cmpTip(it, side))}">` +
    `<span class="nmc" style="padding-left:${it.depth * 18}px">${tw}${folder ? ICON_FOLDER : ICON_FILE}<span class="nm" data-cut="">${name}</span>${badge}</span>` +
    `<span class="sz">${folder ? '' : esc(fmtBytes(st.size))}</span><span class="dt">${folder ? '' : esc(fmtDate(st.mtime))}</span></div>`;
}
function cmpDiffersInside(c) { return !!(c && (c.onlyL || c.onlyR || c.newL || c.newR || c.diff)); }

// The details of rows [a, b), asked for once, then the panels drawn again.
async function cmpFetch(a, b) {
  if (!cmp.data) return;
  const id = cmp.data.id;
  const key = id + ':' + a + ':' + b;
  if (cmp.want === key) return;
  cmp.want = key;
  const res = await ipc(API.compareRows(id, a, b - a));
  if (!cmp.data || cmp.data.id !== id) return;
  if (cmp.want === key) cmp.want = null;
  if (!res || res.stale) { cmpLoad(true); return; }
  for (const r of res.rows || []) cmp.det.set(r.pos, r);
  drawCmpPanels();
}

// Both panels draw the same rows in view, as the grid does: a tree of
// 100 000 rows scrolls like one of thirty.
function drawCmpPanels(reveal) {
  const n = cmp.count;
  const boxes = ['left', 'right'].map(side => $('cmp-' + side).querySelector('.cmp-list'));
  if (reveal && cmp.sel != null) {
    const at = cmp.pos.get(cmp.sel);
    if (at != null) {
      const box = boxes[0];
      const top = at * CMP_ROW;
      let to = box.scrollTop;
      if (top < box.scrollTop) to = top;
      else if (top + CMP_ROW > box.scrollTop + box.clientHeight) to = top + CMP_ROW - box.clientHeight;
      for (const b of boxes) b.scrollTop = to;
    }
  }
  const box = boxes[0];
  const first = Math.max(0, Math.floor(box.scrollTop / CMP_ROW) - 10);
  const last = Math.min(n, first + Math.ceil((box.clientHeight || 600) / CMP_ROW) + 20);
  let missing = -1, missingEnd = -1;
  const items = [];
  for (let k = first; k < last; k++) {
    const it = cmpAt(k);
    if (!cmp.det.has(k)) { if (missing < 0) missing = k; missingEnd = k + 1; }
    items.push(it);
  }
  for (const side of ['left', 'right']) {
    const panel = $('cmp-' + side);
    const body = panel.querySelector('.cmp-body');
    body.style.transform = `translateY(${first * CMP_ROW}px)`;
    body.innerHTML = items.map(it => cmpRowHtml(it, side)).join('');
  }
  // A screen and a half around what is shown, so a scroll finds them ready.
  if (missing >= 0) cmpFetch(Math.max(0, missing - 40), Math.min(n, Math.max(missingEnd, missing) + 80));
}

// Moves the highlight in both panels without redrawing them, and scrolls
// only when the entry is out of view (the scroll then redraws).
// mode '' selects that entry alone, 'toggle' adds or removes it (Cmd/Ctrl),
// 'range' takes every entry from the last one clicked (Shift). (0.9.5)
// (0.9.7) Positions come from a map: a linear search per selected row froze
// the window for 30 s on a right-click after Cmd+A over 150 000 rows.
function cmpSelect(idx, mode) {
  if (mode === 'toggle') {
    if (cmp.picked.has(idx)) cmp.picked.delete(idx); else cmp.picked.add(idx);
    cmp.sel = idx;
  } else if (mode === 'range' && cmp.sel != null) {
    const a = cmp.pos.get(cmp.sel), z = cmp.pos.get(idx);
    if (a != null && z != null) {
      cmp.picked = new Set();
      for (let k = Math.min(a, z); k <= Math.max(a, z); k++) cmp.picked.add(cmp.sk.idx[k]);
    } else { cmp.picked = new Set([idx]); cmp.sel = idx; }
  } else {
    cmp.picked = new Set([idx]);
    cmp.sel = idx;
  }
  cmpPaintSel(idx);
}
// The highlight drawn again on the rows in place; a scroll when `idx` is out of view.
function cmpPaintSel(idx) {
  let off = false;
  const at = cmp.pos.get(idx);
  for (const sd of ['left', 'right']) {
    const panel = $('cmp-' + sd);
    const box = panel.querySelector('.cmp-list');
    for (const r of panel.querySelectorAll('.cmp-row')) r.classList.toggle('sel', cmp.picked.has(Number(r.dataset.idx)));
    if (at != null) {
      const top = at * CMP_ROW;
      if (top < box.scrollTop || top + CMP_ROW > box.scrollTop + box.clientHeight) off = true;
    }
  }
  if (off) drawCmpPanels(true);
}

// What a copy to `to` would carry: the engine says it per row (something on
// the sending side that the other side lacks or holds older). A newer file
// over there is never replaced (Noar's rule): the engine decides the details.
function cmpSendable(it, to) { return !!(to === 'right' ? it.sendR : it.sendL); }

const CTX_TO_R = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>';
const CTX_TO_L = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>';

function openCmpCtx(x, y, it, items) {
  closeCtx();
  const many = items.length > 1 ? ` (${fmtCount(items.length, true)} items)` : '';
  const busy = !!state.busy;
  const can = to => !busy && items.some(x => cmpSendable(x, to));
  const m = document.createElement('div');
  m.id = 'ctx-menu';
  m.className = 'ctx';
  m.innerHTML =
    `<div class="ctx-it${can('right') ? '' : ' off'}" data-k="cp-right">${CTX_TO_R}<span class="lbl">Copy to destination${many}</span></div>` +
    `<div class="ctx-it${can('left') ? '' : ' off'}" data-k="cp-left">${CTX_TO_L}<span class="lbl">Copy to source${many}</span></div>` +
    `<div class="ctx-sep"></div>` +
    `<div class="ctx-it${it.l ? '' : ' off'}" data-k="rv-left">${CTX_REVEAL}<span class="lbl">${REVEAL_VERB}: source</span></div>` +
    `<div class="ctx-it${it.r ? '' : ' off'}" data-k="rv-right">${CTX_REVEAL}<span class="lbl">${REVEAL_VERB}: destination</span></div>`;
  document.body.appendChild(m);
  const rct = m.getBoundingClientRect();
  m.style.left = Math.min(x, window.innerWidth - rct.width - 8) + 'px';
  m.style.top  = Math.min(y, window.innerHeight - rct.height - 8) + 'px';
  m.addEventListener('click', async e => {
    const el = e.target.closest('.ctx-it[data-k]');
    if (!el || el.classList.contains('off')) return;
    e.stopPropagation();
    closeCtx();
    const k = el.dataset.k;
    if (k === 'cp-right' || k === 'cp-left') await cmpCopy(k === 'cp-right' ? 'right' : 'left', items);
    else await revealNode(it.idx, k === 'rv-left' ? 'left' : 'right');
    cmpFocus();
  });
}

// ── (0.9.5) Copy from the panels ───────────────────────────────────────────
// A normal run of the engine on the picked rows only: same checks, locks,
// read-back, trash or revisions and report as SYNCHRONIZE. It adds what is
// missing and replaces what is older on the other side; it never deletes and
// never replaces a newer file. Asks first only when something is replaced.
function cmpLeftOut(d, where) {
  const bits = [];
  if (d.newer) bits.push(`${fmtCount(d.newer, true)} newer in the ${where}`);
  if (d.changedBoth) bits.push(`${fmtCount(d.changedBoth, true)} changed on both sides since the last synchronization (resolve them in the grid)`);
  if (d.excluded) bits.push(`${fmtCount(d.excluded, true)} excluded`);
  if (d.unsure) bits.push(`${fmtCount(d.unsure, true)} a file on one side and a folder on the other, or unreadable`);
  return bits.length ? `Left as they are: ${bits.join(', ')}.` : '';
}

function cmpAskCopy(d, where, from) {
  const j = state.job;
  // No trash on that disk (a network share, usually): said as it will happen.
  const how = j.sync.deletion === 'permanent' || (j.sync.deletion !== 'versioning' && d.noTrash && d.noTrash.length) ? 'deleted permanently'
            : j.sync.deletion === 'versioning' ? 'moved to the revision folder'
            : 'moved to the trash';
  $('cc-title').textContent = `Replace files in the ${where}?`;
  $('cc-sub').textContent = `Copy to the ${where}, from the ${from}` +
    (d.folders ? `, with ${fmtCount(d.folders, true)} folder${d.folders > 1 ? 's' : ''} to create.` : '.');
  $('cc-grid').innerHTML = [
    ['Files to copy', d.files],
    ['Data', fmtBytes(d.bytes)],
    ['Files replaced', d.overwrite],
  ].map(([l, v]) => `<div class="srow"><div class="sr-lbl">${l}</div><div class="sr-val">${typeof v === 'number' ? fmtCount(v, true) : v}</div></div>`).join('');
  const warns = [];
  if (d.overwrite) warns.push(`${fmtCount(d.overwrite, true)} file${d.overwrite > 1 ? 's' : ''} in the ${where} will be replaced by the version from the ${from}. ` +
    `The replaced version${d.overwrite > 1 ? 's are' : ' is'} ${how}.`);
  if (d.renames) warns.push(`${fmtCount(d.renames, true)} item${d.renames > 1 ? 's' : ''} will first be renamed for Windows (Settings › Windows-safe names). ` +
    'Projects that use them (Premiere, Resolve, After Effects…) will lose their links.');
  const left = cmpLeftOut(d, where);
  if (left) warns.push(left);
  $('cc-warn-body').innerHTML = warns.map(w => `<div class="err-item">${esc(w)}</div>`).join('');
  $('ov-cmpcopy').classList.add('open');
  return new Promise(resolve => { cmpAskCopy.answer = v => { $('ov-cmpcopy').classList.remove('open'); cmpAskCopy.answer = null; resolve(v); }; });
}

async function cmpCopy(to, items) {
  if (state.busy || !items.length || !isCompareOnly() || !cmp.data) return;
  uiToJob();
  // (0.9.7) Busy from the first question on, the dialog included: a
  // comparison started meanwhile (Cmd+R) gave the picked numbers to other
  // files. The engine also refuses rows picked in an older comparison.
  state.busy = 'sync';
  state.checkSkipped = false;
  const sel = { gen: cmp.data.gen, idx: items.map(x => x.idx) };
  const where = to === 'right' ? 'destination' : 'source';
  const from = to === 'right' ? 'source' : 'destination';
  let res = null, left = '';
  try {
    const d = await ipc(API.compareCopy(state.job, sel, to, true));
    if (!d || !d.ok) { showError('Nothing was copied', (d && d.error) || 'Unknown error.'); return; }
    if (d.blocked) { showError('Nothing was copied', d.blocked); return; }
    left = cmpLeftOut(d, where);
    if (!d.files && !d.folders) {
      $('status-note').textContent = `Nothing to copy to the ${where}.` + (left ? ' ' + left : '');
      return;
    }
    if ((d.overwrite || d.renames) && !(await cmpAskCopy(d, where, from))) return;
    state.runKind = 'copy';
    startRunUi('COPYING');
    res = await ipc(API.compareCopy(state.job, sel, to, false));
  } finally {
    state.busy = null;
    if (state.runKind) { state.runKind = null; setBusyUi(false); }
    if (!res) cmpFocus();
  }
  if (res.stats) state.stats = res.stats;
  await cmpLoad(true);
  refreshOverview().catch(() => {});
  cmpFocus();
  // (0.9.7) Stopped with STOP: said as such, not as a failure.
  if (!res.ok && res.cancelled) { $('status-note').textContent = 'Copy cancelled.' + (left ? ' ' + left : ''); return; }
  if (!res.ok) {
    showError('Copy failed', res.error || 'Unknown error.');
    $('status-note').textContent = 'The copy did not finish: compare again to see exactly what is on both sides.';
    return;
  }
  // (0.9.7) The file being copied when STOP was pressed is not an error.
  const errs = res.errors.filter(e => !/cancelled/i.test(e.message || ''));
  if (errs.length || res.stopped || res.lockLost || (res.notes || []).length) {
    showSummary(res);
    setRecheck(null);
  }
  const c = res.counters;
  const did = [];
  if (c.files) did.push(`${fmtCount(c.files, true)} file${c.files > 1 ? 's' : ''} (${fmtBytes(c.bytes)})`);
  if (c.folders) did.push(`${fmtCount(c.folders, true)} folder${c.folders > 1 ? 's' : ''}`);
  $('status-note').textContent = res.cancelled
    ? 'Copy cancelled' + (did.length ? ` after ${did.join(', ')}.` : '.') + (errs.length ? ` ${errs.length} error${errs.length > 1 ? 's' : ''}.` : '')
    : `Copied to the ${where}` + (did.length ? `: ${did.join(', ')}.` : ': nothing.') +
      (errs.length ? ` ${errs.length} error${errs.length > 1 ? 's' : ''}.` : '') + (left ? ' ' + left : '');
}

function bindCompare() {
  $('cc-cancel').addEventListener('click', () => cmpAskCopy.answer && cmpAskCopy.answer(false));
  $('cc-ok').addEventListener('click', () => cmpAskCopy.answer && cmpAskCopy.answer(true));
  $('cmp-view').addEventListener('click', e => {
    const b = e.target.closest('button[data-v]');
    if (!b || b.dataset.v === cmp.view) return;
    cmp.view = b.dataset.v;
    // (0.9.7) A view and a chip at once contradicted each other: one or the other.
    cmp.cat = '';
    cmpLoad(true);
  });
  $('cmp-expand').addEventListener('click', cmpExpandDiff);
  $('cmp-collapse').addEventListener('click', cmpCollapseAll);
  $('cmp-pair').addEventListener('change', e => { cmp.p = Number(e.target.value) || 0; cmpLoad(); });
  const boxes = ['left', 'right'].map(side => $('cmp-' + side).querySelector('.cmp-list'));
  for (const box of boxes) {
    const other = boxes[0] === box ? boxes[1] : boxes[0];
    let pending = false;
    // The two sides scroll together: they are the same rows.
    box.addEventListener('scroll', () => {
      if (other.scrollTop !== box.scrollTop) other.scrollTop = box.scrollTop;
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; drawCmpPanels(); });
    }, { passive: true });
    // The double click is read from the click's own count, as in the
    // overview (0.9.5): rebuilding the rows on the first click left the second
    // one on a new element, so the browser never fired 'dblclick'. Selecting
    // only moves the highlight; the rows stay where they are.
    box.addEventListener('click', e => {
      const row = e.target.closest('.cmp-row');
      if (!row) return;
      const idx = Number(row.dataset.idx);
      const mod = e.metaKey || e.ctrlKey ? 'toggle' : e.shiftKey ? 'range' : '';
      // (0.9.6) The chevron opens or closes at once. (0.9.7) Its second click
      // of a double click is ignored: it closed what the first had opened.
      if (e.target.closest('.tw:not(.no)') && !mod) { if (e.detail < 2) cmpToggle(cmpItem(idx)); return; }
      if (e.detail >= 2 && !mod) { cmpOpen(cmpItem(idx)); return; }
      cmpSelect(idx, mod);
    });
    box.addEventListener('contextmenu', e => {
      const row = e.target.closest('.cmp-row');
      if (!row) return;
      e.preventDefault();
      cmpMenu(Number(row.dataset.idx), e.clientX, e.clientY);
    });
    box.addEventListener('keydown', e => {
      const n = cmp.count;
      const at = cmp.sel != null && cmp.pos.has(cmp.sel) ? cmp.pos.get(cmp.sel) : -1;
      const it = at >= 0 ? cmpAt(at) : null;
      const page = Math.max(1, Math.floor(box.clientHeight / CMP_ROW) - 1);
      // (0.9.7) Shift extends the selection from where it started.
      const go = k => {
        k = Math.max(0, Math.min(n - 1, k));
        if (k < 0 || !n) return;
        const idx = cmp.sk.idx[k];
        if (e.shiftKey && cmp.sel != null) {
          const a = cmp.pos.get(cmp.anchor != null && cmp.pos.has(cmp.anchor) ? cmp.anchor : cmp.sel);
          cmp.anchor = cmp.sk.idx[a];
          cmp.picked = new Set();
          for (let j = Math.min(a, k); j <= Math.max(a, k); j++) cmp.picked.add(cmp.sk.idx[j]);
          cmp.sel = idx;
          cmpPaintSel(idx);
        } else { cmp.anchor = null; cmpSelect(idx); }
      };
      const parentAt = k => { const d = cmp.sk.depth[k]; for (let j = k - 1; j >= 0; j--) if (cmp.sk.depth[j] < d) return j; return -1; };
      if (e.key === 'ArrowDown' || (e.key === 'ArrowUp' && !e.altKey)) {
        e.preventDefault();
        go(at < 0 ? 0 : at + (e.key === 'ArrowDown' ? 1 : -1));
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        go(e.key === 'Home' ? 0 : n - 1);
      } else if (e.key === 'PageDown' || e.key === 'PageUp') {
        e.preventDefault();
        go((at < 0 ? 0 : at) + (e.key === 'PageDown' ? page : -page));
      } else if (e.key === 'ArrowRight' && it) {
        e.preventDefault();
        if (it.type === 'folder' && !it.open && it.kids) cmpToggle(it, true);
        else if (it.open && at + 1 < n) go(at + 1);
      } else if ((e.key === 'ArrowLeft' || e.key === 'Backspace' || (e.key === 'ArrowUp' && e.altKey)) && it) {
        e.preventDefault();
        if (e.key === 'ArrowLeft' && it.type === 'folder' && it.open) cmpToggle(it, false);
        else { const up = parentAt(at); if (up >= 0) go(up); }
      } else if ((e.metaKey || e.ctrlKey) && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        cmp.picked = new Set(cmp.sk ? cmp.sk.idx : []);
        drawCmpPanels();
      } else if (e.key === 'Enter' && it) {
        e.preventDefault();
        cmpOpen(it);
      } else if ((e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) && it) {
        // (0.9.7) The copy menu from the keyboard, on the selected row.
        e.preventDefault();
        const row = box.querySelector(`.cmp-row[data-idx="${it.idx}"]`);
        const r = (row || box).getBoundingClientRect();
        cmpMenu(it.idx, r.left + 40, r.top + Math.min(r.height, CMP_ROW));
      }
    });
  }
  window.addEventListener('resize', () => { if (isCompareOnly()) drawCmpPanels(); });
}

// The right-click menu on a row: a row outside the selection is selected
// alone first, as a file manager does.
function cmpMenu(idx, x, y) {
  const it = cmpItem(idx);
  if (!it) return;
  if (!cmp.picked.has(it.idx)) cmpSelect(it.idx);
  const items = [];
  for (const i of cmp.picked) { const x2 = cmpItem(i); if (x2) items.push(x2); }
  openCmpCtx(x, y, it, items);
}

// ── (1.1.0) Remote control (Companion) ─────────────────────────────────────
// Companion asks for a saved job; this window runs it the way auto-sync does:
// open the job, compare, then synchronize without the confirmation. Refused
// when a decision is waiting on screen, when the job is in COMPARE mode, and
// after the comparison when it would delete more than half of the files.
const REMOTE_BY = 'Companion';
// Dialogs that wait for someone's decision: a remote run never goes past one.
const REMOTE_BLOCKING = ['ov-confirm', 'ov-cmpcopy', 'ov-relink', 'ov-auto', 'ov-after', 'ov-filter', 'ov-settings', 'ov-server'];
function remoteWaiting() {
  if (vfBusy) return 'syncto is checking the integrity of a folder.';
  const open = REMOTE_BLOCKING.find(id => { const e = document.getElementById(id); return e && e.classList.contains('open'); });
  return open ? 'syncto is waiting for an answer on screen.' : '';
}

// What a run of `j` depends on (its folders, compare and sync settings), in a
// form in which two copies of one job compare equal.
function runShape(j) {
  const sorted = v => Array.isArray(v) ? v.map(sorted)
    : (v && typeof v === 'object') ? Object.keys(v).sort().filter(k => v[k] !== undefined).reduce((o, k) => { o[k] = sorted(v[k]); return o; }, {})
    : v;
  const c = ensurePairs(JSON.parse(JSON.stringify(j || {})));
  return JSON.stringify(sorted({ pairs: c.pairs.map(p => [p.left, p.right]), compare: c.compare || {}, sync: c.sync || {} }));
}

// Why the job on screen must not be replaced or run as it is: an untitled job
// with folders in it, or a saved one changed since it was saved. A remote run
// always runs the job as saved, and never loses what someone is typing.
async function unsavedReason() {
  uiToJob();
  if (!state.jobPath) {
    const typed = ensurePairs(state.job).pairs.some(p => p.left || p.right);
    return typed ? 'An untitled job is open in syncto: save it or close it first.' : '';
  }
  const saved = await API.jobRead(state.jobPath);
  if (!saved || saved.error || runShape(saved.job) !== runShape(state.job)) {
    return 'The job open in syncto has changes that are not saved: save them first.';
  }
  return '';
}

async function remoteRun({ req, file, action }) {
  if (state.busy || state.remoteRun) return API.remoteAck(req, { ok: false, error: 'syncto is busy.' });
  // Set before the first wait: a second request in the meantime is refused.
  state.remoteRun = true;
  let accepted = false;
  const name = () => state.job.name || 'Untitled';
  const report = (result, message) => { API.remoteReport({ result, job: name(), message }); $('status-note').textContent = message; };
  try {
    const refuse = async error => { await API.remoteAck(req, { ok: false, error }); };
    const waiting = remoteWaiting();
    if (waiting) return refuse(waiting);
    if (state.auto.tick && state.jobPath !== file) return refuse('Auto-sync is armed on the job open in syncto.');
    const unsaved = await unsavedReason();
    if (unsaved) return refuse(unsaved);
    // Cards that only told something are closed.
    $('ov-summary').classList.remove('open');
    const upd = document.getElementById('update-ov');
    if (upd) upd.remove();
    if (state.jobPath !== file) {
      const res = await API.jobOpenPath(file);
      if (!res || res.error) return refuse((res && res.message) || 'The job file could not be opened.');
      showOpenedJob(res);
    }
    if (!completePairs().length) return refuse('This job has no complete folder pair.');
    if (action === 'sync' && isCompareOnly()) return refuse('This job is in COMPARE mode: it never synchronizes.');
    // Companion may have stopped waiting (no answer in 15 s): then nothing runs.
    accepted = await API.remoteAck(req, { ok: true });
    if (!accepted) return;

    await API.remoteStarted(name(), REMOTE_BY);
    await doCompare();
    $('status-note').textContent = `Compared from ${REMOTE_BY}.`;
    if (!state.comparedPairs || !state.stats) return report('refused', 'Started from Companion: the comparison did not finish.');
    if (action === 'compare') return report('compared', `Compared from ${REMOTE_BY}: ${fmtCount(state.stats.filesToProcess, true)} item${state.stats.filesToProcess === 1 ? '' : 's'} to process.`);
    if (!state.stats.filesToProcess) return report('nothing', `Started from ${REMOTE_BY}: both sides already match.`);
    uiToJob();
    const stop = await API.remoteCheck(state.job);
    if (stop) return report('refused', `Not synchronized from ${REMOTE_BY}. ${stop}`);
    await API.remoteStarted(name(), REMOTE_BY);
    // Checked again after the last wait: a dialog opened during the
    // comparison (Settings, the confirmation) holds values nobody applied.
    const late = remoteWaiting();
    if (late) return report('refused', `Not synchronized from ${REMOTE_BY}: ${late}`);
    await doSync();
  } finally {
    state.remoteRun = false;
    if (accepted) API.remoteDone();
  }
}

// Stop, pause and resume from Companion go through the same buttons as here.
function remoteControl({ act }) {
  if (act === 'stop') $('btn-abort').click();
  else if (act === 'pause' && !state.paused) $('btn-pause').click();
  else if (act === 'resume' && state.paused) $('btn-pause').click();
}

// Settings › Remote control.
async function loadRemoteUi() {
  renderRemoteUi(await API.remoteGet());
}
function renderRemoteUi(r) {
  if (!r) return;
  $('st-remote-en').checked = r.enabled;
  $('st-remote-lan').checked = r.lan;
  $('st-remote-port').value = r.port;
  $('st-remote-allow').value = r.allow || '';
  $('st-remote-allow-row').style.display = r.lan ? '' : 'none';
  $('st-remote-key').textContent = r.key || '';
  const on = r.enabled && r.running;
  $('st-remote-detail').style.display = r.enabled ? '' : 'none';
  $('st-remote-addr').textContent = on ? r.addresses.map(a => `http://${a}:${r.port}`).join('   ') : '';
  $('st-remote-res').textContent = r.error ? r.error : on ? (r.lan ? 'Local network' : 'This machine only') : '';
  $('st-remote-res').style.color = r.error ? 'var(--red)' : 'var(--green)';
}
function bindRemote() {
  API.onRemoteRun(r => { remoteRun(r).catch(err => API.remoteAck(r.req, { ok: false, error: err.message || String(err) })); });
  API.onRemoteControl(remoteControl);
  const save = async patch => renderRemoteUi(await API.remoteSave(patch));
  $('st-remote-en').addEventListener('change', () => save({ enabled: $('st-remote-en').checked }));
  $('st-remote-lan').addEventListener('change', () => save({ lan: $('st-remote-lan').checked }));
  $('st-remote-port').addEventListener('change', () => save({ port: Number($('st-remote-port').value) }));
  $('st-remote-allow').addEventListener('change', () => save({ allow: $('st-remote-allow').value }));
  $('st-remote-newkey').addEventListener('click', () => save({ renewKey: true }));
  $('st-remote-copy').addEventListener('click', async () => {
    const ok = await API.copyText($('st-remote-key').textContent);
    $('st-remote-copy').textContent = ok ? 'Copied' : 'Copy key';
    setTimeout(() => { $('st-remote-copy').textContent = 'Copy key'; }, 1500);
  });
  loadRemoteUi().catch(() => {});
}

// ── Connect to a server ────────────────────────────────────────────────────
// Replaces "type an sftp:// URL from memory into a field that otherwise wants
// a local path". Two steps in one window: who and where, then which folder.
//
// The password is never held here longer than the moment it is typed. A
// remembered one is decrypted in the main process, used, and dropped — it
// never crosses into this window at all.
const srv = {
  target: null,      // { kind:'main'|'pair', side:'left'|'right', index }
  cwd   : '/',
  picked: '/',
  conn  : null,      // what we actually connected with (no password kept)
  savedId: null,
};

const SRV_ICONS = {
  idle: '<path d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  busy: '<g class="spin" style="transform-box:fill-box"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></g>',
  good: '<path d="M20 6 9 17l-5-5"/>',
  bad : '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
};

function srvStatus(kind, text) {
  const box = $('srv-status');
  box.className = 'srv-status ' + kind;
  box.querySelector('svg').innerHTML = SRV_ICONS[kind];
  $('srv-status-txt').textContent = text;
}

function srvShowStep(n) {
  $('srv-step1').style.display = n === 1 ? '' : 'none';
  $('srv-step2').style.display = n === 2 ? '' : 'none';
}

async function openServerDialog(target) {
  srv.target = target;
  srv.savedId = null;
  srv.conn = null;
  const side = target.side === 'left' ? 'source' : 'destination';
  // Plain text: SOURCE and DESTINATION are grey labels everywhere else since
  // the charte (green means "read back and verified", and in a two-way job
  // neither side is a source). An inline style was also out of the charte
  // block's reach.
  $('srv-sub').innerHTML = `This becomes the <b>${side}</b>` +
    (target.kind === 'pair' ? ` of pair ${target.index + 1}` : '') + '.';
  $('srv-title').textContent = 'Connect to a server';
  srvShowStep(1);
  srvStatus('idle', 'Not connected');
  // (0.9.4) Nothing carried over from the last time the window was open: the
  // address, login, key and name of another server stayed in the fields (a
  // Connect then used that key; Save made a second "NAS" entry).
  for (const id of ['srv-pass', 'srv-host', 'srv-user', 'srv-key', 'srv-name', 'srv-newname']) $(id).value = '';
  $('srv-tools-new').style.display = 'none';
  $('srv-remember').checked = true;
  $('srv-proto').value = 'sftp';
  $('srv-proto').dataset.prev = 'sftp';
  $('srv-port').value = SRV_DEFAULT_PORT.sftp;
  $('srv-mode').value = 'passive';
  srvProtoChanged('sftp');
  srv.savedId = null;
  $('ov-server').classList.add('open');

  const res = await API.serverListSaved();
  const list = res.servers || [];
  const box = $('srv-saved');
  box.innerHTML = list.map(s => `
    <div class="srow" data-id="${esc(s.id)}" data-tip="${esc(s.username)}@${esc(s.host)}:${s.port}">
      ${ICON_SERVER}
      <span class="s-name">${esc(s.name)}</span>
      <span class="host">${s.protocol && s.protocol !== 'sftp' ? esc(SRV_PROTO_TAG[s.protocol] || s.protocol) + ' · ' : ''}${esc(s.username)}@${esc(s.host)}</span>
      <button class="s-forget" data-forget="${esc(s.id)}" data-tip="Forget this server" aria-label="Forget">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
      </button>
    </div>`).join('');
  $('srv-div').style.display = list.length ? '' : 'none';

  // Said once, plainly: if the machine has no usable credential store, syncto
  // will not write the password down anywhere as a consolation prize.
  const note = $('srv-vaultnote');
  if (res.vaultAvailable) {
    note.style.display = 'none';
  } else {
    note.style.display = '';
    note.textContent = 'This machine has no usable credential store, so the password cannot be ' +
      'remembered safely: syncto will ask for it each time rather than write it to a file.';
    $('srv-remember').checked = false;
  }
  setTimeout(() => $('srv-host').focus(), 60);
}

// (0.9.1) The server window speaks four protocols. The port follows the
// protocol as long as the user has not typed one of their own.
const SRV_DEFAULT_PORT = { sftp: 22, ftps: 21, 'ftps-implicit': 990, ftp: 21 };
const SRV_PROTO_TAG = { ftp: 'FTP', ftps: 'FTPS', 'ftps-implicit': 'FTPS implicit' };
const SRV_PROTO_HINT = {
  ftp: 'Plain FTP sends the password and every file in clear on the network. Use it only on a network you control.',
  ftps: 'The connection is encrypted. A server certificate that no authority signed is trusted the first time it is seen, and refused if it ever changes.',
  'ftps-implicit': 'The connection is encrypted from the first byte (port 990). A certificate that no authority signed is trusted the first time it is seen, and refused if it ever changes.',
};
function srvProtoChanged(prev) {
  const p = $('srv-proto').value;
  const ftp = p !== 'sftp';
  // Same reflex as the port: a number the user typed is theirs.
  const cur = Number($('srv-port').value);
  if (!cur || cur === SRV_DEFAULT_PORT[prev]) $('srv-port').value = SRV_DEFAULT_PORT[p];
  $('srv-keyrow').style.display = ftp ? 'none' : '';
  $('srv-keyhint').style.display = ftp ? 'none' : '';
  $('srv-moderow').style.display = ftp ? '' : 'none';
  const hint = $('srv-proto-hint');
  hint.style.display = SRV_PROTO_HINT[p] ? '' : 'none';
  hint.textContent = SRV_PROTO_HINT[p] || '';
  if (ftp) $('srv-key').value = '';
  $('srv-proto').dataset.prev = p;
  srv.savedId = null;
}

function srvFormConn() {
  return {
    savedId : srv.savedId,
    // See srvForgetSaved: once the address or the login has been edited, this
    // is no longer that saved entry.
    host    : $('srv-host').value.trim(),
    protocol: $('srv-proto').value,
    transferMode: $('srv-mode').value,
    port    : Number($('srv-port').value) || SRV_DEFAULT_PORT[$('srv-proto').value] || 22,
    username: $('srv-user').value.trim(),
    password: $('srv-pass').value,
    keyPath : $('srv-key').value.trim(),
    name    : $('srv-name').value.trim(),
    savePassword: $('srv-remember').checked,
  };
}

async function srvConnect() {
  // Enter pressed twice while the connection is slow used to open two SSH
  // sessions: only the second was remembered, and the first stayed open on the
  // server until syncto quit.
  if (srv.connecting) return;
  const conn = srvFormConn();
  if (!conn.host)     { srvStatus('bad', 'Enter the address of the server.'); $('srv-host').focus(); return; }
  if (!conn.username) { srvStatus('bad', 'Enter the login to use.'); $('srv-user').focus(); return; }

  srv.connecting = true;
  $('srv-connect').disabled = true;
  srvStatus('busy', `Connecting to ${conn.host}…`);
  let res;
  try { res = await API.serverConnect(conn); }
  finally { srv.connecting = false; $('srv-connect').disabled = false; }

  if (!res.ok) {
    if (res.needsPassword) {
      srvStatus('bad', 'This server has no remembered password: type it here.');
      $('srv-pass').focus();
      return;
    }
    srvStatus('bad', res.error);
    return;
  }

  // Only now is the entry worth keeping: it is a server that actually answers.
  srv.conn = { host: conn.host, port: conn.port, username: conn.username,
               protocol: conn.protocol, transferMode: conn.transferMode };
  if (conn.savePassword || conn.keyPath || srv.savedId) {
    const saved = await API.serverSave(conn);
    if (saved.ok && saved.server) srv.savedId = saved.server.id;
    if (saved.ok && !saved.remembered) {
      // Do not let this pass silently: the user ticked "remember" and it
      // did not happen, and they will find out at the worst moment otherwise.
      $('srv-status2-txt').textContent =
        `Connected to ${res.banner}: the password could NOT be stored on this machine.`;
    }
  }

  $('srv-title').textContent = 'Choose a folder';
  $('srv-status2-txt').textContent = `Connected: ${res.banner}`;
  srvShowStep(2);
  srv.cwd = res.start || '/';
  srv.picked = srv.cwd;
  await srvDraw();
}

function srvCrumbs() {
  const c = $('srv-crumbs');
  c.innerHTML = '';
  const parts = srv.cwd.split('/').filter(Boolean);
  const add = (label, path, isCur) => {
    if (isCur) {
      const s = document.createElement('span');
      s.className = 'cur'; s.textContent = label;
      c.appendChild(s);
    } else {
      const b = document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', async () => { srv.cwd = path; srv.picked = path; await srvDraw(); });
      c.appendChild(b);
    }
  };
  add('/', '/', parts.length === 0);
  let acc = '';
  parts.forEach((p, i) => {
    acc = acc ? acc + '/' + p : '/' + p;
    if (i > 0) {
      const sep = document.createElement('span');
      sep.className = 'sep'; sep.textContent = '/';
      c.appendChild(sep);
    }
    add(p, acc, i === parts.length - 1);
  });
}

const ICON_FOLDER_SM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>';
const ICON_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>';

async function srvDraw() {
  const tree = $('srv-tree');
  tree.innerHTML = '<div class="tnode" style="cursor:default"><span style="color:var(--text3)">Reading…</span></div>';
  srvCrumbs();

  const res = await API.serverList(srv.cwd);
  tree.innerHTML = '';
  if (!res.ok) {
    const e = document.createElement('div');
    e.className = 'tnode';
    e.style.cursor = 'default';
    e.innerHTML = `<span style="color:var(--red)">${esc(res.error)}</span>`;
    tree.appendChild(e);
    $('srv-picked').innerHTML = '';
    return;
  }

  if (res.parent !== null) {
    const up = document.createElement('button');
    up.className = 'tnode up';
    up.innerHTML = ICON_UP + '<span>..</span>';
    up.addEventListener('click', async () => { srv.cwd = res.parent; srv.picked = res.parent; await srvDraw(); });
    tree.appendChild(up);
  }

  if (!res.folders.length) {
    const e = document.createElement('div');
    e.className = 'tnode';
    e.style.cursor = 'default';
    e.innerHTML = '<span style="color:var(--text3)">No sub-folder here</span>';
    tree.appendChild(e);
  }

  for (const f of res.folders) {
    const n = document.createElement('button');
    n.className = 'tnode';
    n.setAttribute('role', 'option');
    n.dataset.path = f.path;
    n.innerHTML = ICON_FOLDER_SM + '<span></span>';
    n.lastChild.textContent = f.name;         // never innerHTML for a remote name
    // One click selects, a second one goes in — the habit every file dialog has.
    // (1.1.3) Selecting only moves the highlight: it used to read the folder
    // from the server again, and the list emptied and came back as if it had
    // gone in (Stefan Girres).
    n.addEventListener('click', async () => {
      if (srv.picked === f.path) { srv.cwd = f.path; await srvDraw(); return; }
      srv.picked = f.path;
      srvMarkPicked();
    });
    // No 'dblclick' listener: a double click is two clicks, the second goes
    // in, and a listener on top read the folder from the server twice.
    tree.appendChild(n);
  }

  srvMarkPicked();
}

// The highlight and the "Selected:" line, without asking the server anything.
function srvMarkPicked() {
  for (const n of $('srv-tree').querySelectorAll('.tnode[role="option"]')) {
    const on = n.dataset.path === srv.picked;
    n.classList.toggle('sel', on);
    n.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  $('srv-picked').innerHTML = 'Selected: <b></b>';
  $('srv-picked').querySelector('b').textContent = srv.picked;
}

async function srvUseFolder() {
  let url;
  try { url = await API.serverUrl(srv.conn, srv.picked); }
  catch (err) { showError('Could not use this folder', (err && err.message) || String(err)); return; }
  const t = srv.target;
  uiToJob();                       // keep whatever else was typed in the rows
  state.job.pairs[t.index][t.side] = url;
  renderPairRows();
  closeServerDialog();
  onPathChanged();
}

async function closeServerDialog() {
  $('ov-server').classList.remove('open');
  $('srv-pass').value = '';
  await API.serverDisconnect();
}

function bindServerDialog() {

  // Editing the address, the port or the login means this is a different
  // server. Without dropping savedId, the main process reconnected to the
  // SAVED entry while the window built the URL from the typed fields — you
  // browsed one machine and wrote the address of another into the job.
  for (const id of ['srv-host', 'srv-port', 'srv-user']) {
    $(id).addEventListener('input', () => { srv.savedId = null; });
  }
  $('srv-proto').addEventListener('change', () => srvProtoChanged($('srv-proto').dataset.prev || 'sftp'));
  $('srv-mode').addEventListener('change', () => { srv.savedId = null; });

  $('srv-cancel').addEventListener('click', closeServerDialog);
  $('srv-back').addEventListener('click', () => { srvShowStep(1); $('srv-title').textContent = 'Connect to a server'; });
  $('srv-connect').addEventListener('click', srvConnect);
  $('srv-use').addEventListener('click', srvUseFolder);
  $('srv-refresh').addEventListener('click', srvDraw);

  $('srv-key-browse').addEventListener('click', async () => {
    const p = await API.browseKey();
    if (p) $('srv-key').value = p;
  });

  // The default port follows the protocol (srvProtoChanged).
  $('srv-host').addEventListener('keydown', e => { if (e.key === 'Enter') srvConnect(); });
  $('srv-user').addEventListener('keydown', e => { if (e.key === 'Enter') srvConnect(); });
  $('srv-pass').addEventListener('keydown', e => { if (e.key === 'Enter') srvConnect(); });

  $('srv-saved').addEventListener('click', async e => {
    const forget = e.target.closest('[data-forget]');
    if (forget) {
      e.stopPropagation();
      await API.serverForget(forget.dataset.forget);
      await openServerDialog(srv.target);
      return;
    }
    const row = e.target.closest('.srow');
    if (!row) return;
    const res = await API.serverListSaved();
    const s = (res.servers || []).find(x => x.id === row.dataset.id);
    if (!s) return;
    $('srv-proto').value = s.protocol || 'sftp';
    $('srv-mode').value = s.transferMode || 'passive';
    srvProtoChanged($('srv-proto').dataset.prev || 'sftp');
    srv.savedId = s.id;
    $('srv-host').value = s.host;
    $('srv-port').value = s.port;
    $('srv-user').value = s.username;
    $('srv-key').value  = s.keyPath || '';
    $('srv-name').value = s.name;
    $('srv-pass').value = '';
    $('srv-remember').checked = !!s.savePassword;
    srvStatus('idle', s.hasPassword || s.keyPath
      ? 'Ready, press Connect'
      : 'Type the password, then press Connect');
    srvConnect();
  });

  // Electron has no window.prompt, so the name is typed in place — which is
  // better anyway: the folder being created stays visible above the field.
  $('srv-newfolder').addEventListener('click', () => {
    const tools = $('srv-tools-new');
    const on = tools.style.display !== 'none';
    tools.style.display = on ? 'none' : '';
    if (!on) { $('srv-newname').value = ''; $('srv-newname').focus(); }
  });
  const createFolder = async () => {
    const name = $('srv-newname').value.trim();
    if (!name) return;
    const res = await API.serverMkdir(srv.cwd, name);
    if (!res.ok) { showError('Could not create the folder', res.error); return; }
    $('srv-tools-new').style.display = 'none';
    srv.picked = res.path;
    await srvDraw();
  };
  $('srv-newok').addEventListener('click', createFolder);
  $('srv-newname').addEventListener('keydown', e => {
    if (e.key === 'Enter') createFolder();
    if (e.key === 'Escape') { e.stopPropagation(); $('srv-tools-new').style.display = 'none'; }
  });

  // Pair rows are rebuilt constantly, so the handler lives on the container.
  $('pairrows').addEventListener('click', e => {
    const row = e.target.closest('.prow');
    if (!row) return;
    const i = Number(row.dataset.i);
    if (e.target.closest('.pr-server-l')) { uiToJob(); openServerDialog({ kind: 'pair', side: 'left',  index: i }); }
    if (e.target.closest('.pr-server-r')) { uiToJob(); openServerDialog({ kind: 'pair', side: 'right', index: i }); }
  });
}

// ── Tooltips ───────────────────────────────────────────────────────────────
function installTooltips() {
  let tip = null, owner = null;
  const drop = () => { if (tip) { tip.remove(); tip = null; } owner = null; };
  // (1.1.3) A name or a path cut short by its column ([data-cut]) shows in
  // full, above the row's own tooltip if it has one (Stefan Girres, Bilou).
  const cutText = el => {
    if (!el || el.scrollWidth <= el.clientWidth + 1) return '';
    return el.dataset.cut || (el.tagName === 'INPUT' ? el.value : el.textContent) || '';
  };
  document.addEventListener('mouseover', e => {
    const cutEl = e.target.closest('[data-cut]');
    const full = cutText(cutEl);
    const tipEl = e.target.closest('[data-tip]');
    const el = full ? (tipEl && tipEl.contains(cutEl) ? tipEl : cutEl) : tipEl;
    // (0.9.0) The row a tooltip belongs to can be redrawn under the mouse (the
    // grid is, twice a second during a run): no mouseout ever comes, and the
    // tooltip stayed on screen. It goes as soon as the mouse is elsewhere.
    if (!el) { if (tip && (!owner || !owner.isConnected || !owner.contains(e.target))) drop(); return; }
    if (tip) tip.remove();
    tip = null;
    owner = el;
    if (document.body.classList.contains('lassoing')) return;   // no tooltip while a lasso is drawn
    tip = document.createElement('div');
    tip.className = 'tooltip-float' + (full ? ' cut' : '');
    if (full) {
      const f = document.createElement('div'); f.className = 'tip-full'; f.textContent = full; tip.appendChild(f);
      if (tipEl && el === tipEl && tipEl.dataset.tip) { const t = document.createElement('div'); t.textContent = tipEl.dataset.tip; tip.appendChild(t); }
    } else tip.textContent = el.dataset.tip;
    document.body.appendChild(tip);
    const r = el.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    let x = r.left + r.width / 2 - tr.width / 2;
    x = Math.max(6, Math.min(x, window.innerWidth - tr.width - 6));
    let y = r.bottom + 7;
    if (y + tr.height > window.innerHeight - 6) y = r.top - tr.height - 7;
    tip.style.left = x + 'px';
    tip.style.top  = y + 'px';
  });
  document.addEventListener('mouseout', e => {
    if (!e.target.closest('[data-tip],[data-cut]')) return;
    if (tip) { tip.remove(); tip = null; }
  });
  document.addEventListener('mousedown', drop);
  document.addEventListener('scroll', drop, true);
  // A redraw that removes the row: checked each second while a tip is up.
  setInterval(() => { if (tip && owner && !owner.isConnected) drop(); }, 1000);
}

// ── Boot ───────────────────────────────────────────────────────────────────
// (0.9.0) A window that opens takes the focus, and keeps Tab inside it: the
// confirmation left it on SYNCHRONIZE behind the overlay, and Tab went on to
// PAUSE in the hidden strip. Cancel (or the first button) gets it, unless the
// window put it somewhere itself; closing gives it back.
function installOverlayFocus() {
  const focusables = ov => [...ov.querySelectorAll('button,input,select,textarea,[tabindex]:not([tabindex="-1"])')]
    .filter(x => !x.disabled && x.offsetParent !== null);
  const top = () => { const l = [...document.querySelectorAll('.ov.open')]; return l[l.length - 1] || null; };
  const before = new WeakMap();
  const obs = new MutationObserver(list => {
    for (const m of list) {
      const ov = m.target;
      const open = ov.classList.contains('open');
      if (open && !before.has(ov)) {
        before.set(ov, document.activeElement);
        setTimeout(() => {
          if (!ov.classList.contains('open') || ov.contains(document.activeElement)) return;
          const f = focusables(ov);
          // A button marked data-default takes it (Close on the summary card,
          // not Export report beside it); otherwise the first button.
          const first = f.find(x => x.dataset.default != null) || f.find(x => x.classList.contains('m-btn')) || f[0];
          if (first) first.focus();
        }, 0);
      } else if (!open && before.has(ov)) {
        const prev = before.get(ov);
        before.delete(ov);
        if (prev && prev.isConnected && typeof prev.focus === 'function' && !top()) prev.focus();
      }
    }
  });
  for (const ov of document.querySelectorAll('.ov')) obs.observe(ov, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const ov = top();
    if (!ov) return;
    const f = focusables(ov);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey ? i <= 0 : (i === -1 || i === f.length - 1)) {
      e.preventDefault();
      (e.shiftKey ? f[f.length - 1] : f[0]).focus();
    }
  }, true);
}

(async function boot() {
  if (API.platform !== 'darwin') document.body.classList.add('win');
  // (0.9.0) The shortcuts in the tooltips, as this system writes them.
  if (API.platform !== 'darwin') {
    for (const el of document.querySelectorAll('[data-tip*="⌘"]')) {
      el.dataset.tip = el.dataset.tip.replace(/⇧⌘/g, 'Ctrl+Shift+').replace(/⌘/g, 'Ctrl+');
    }
  }
  installOverlayFocus();
  state.version = await API.getVersion();
  const prefs = await API.loadPrefs();
  state.job = prefs.job;
  ensurePairs(state.job);
  // Auto-sync never survives a restart: it must be re-armed (and re-confirmed)
  // by a human every session.
  if (state.job.autoSync) state.job.autoSync.enabled = false;
  state.updateDismissedVersion = prefs.updateDismissedVersion || '';
  state.recent = prefs.recent || [];
  // The settings restored above came from a job FILE. Remembering which one
  // keeps the title honest and makes Ctrl+S save in place; without it every
  // restart showed "not saved yet" and the next save asked for a name again —
  // the short road to overwriting a different job.
  state.jobPath = prefs.lastJobPath || '';
  API.onUpdateAvailable(showUpdateNotice);
  state.view.showEqual = !!(prefs.ui && prefs.ui.showEqual);
  $('chk-equal').checked = state.view.showEqual;
  jobToUi();
  bind();
  installSplitters(prefs.ui || {});
  renderRecent();
  await loadNtfyUi();
  onPathChanged();
  // Marked, not raised: see showRelink.
  offerRelinkForJob(true);
  document.title = `syncto ${state.version}`;
  $('footer-ver').textContent = 'v' + state.version;
  $('footer-je').addEventListener('click', () => API.openExternal('https://www.just-edit.fr'));
})();
