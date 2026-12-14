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

// Holds one comparison in memory and drives it through to synchronization.
// The renderer never receives the whole tree: it asks for windows of rows and
// sends back edits by index. That keeps a 200 000-file comparison responsive.

const fs = require('fs');
const { Comparer, CAT, OP, CHECKSUM_FILE, OLD_CHECKSUM_FILE, DEFAULT_TOLERANCE_SEC, skippedByChoice, sameTime, compareTime } = require('./compare');
const { PathFilter, narrowsFilter } = require('./filter');
const { applyDirections, computeStats, operationFor, applyFolderRules,
        detectMoves, detectMovesByName, dissolveMove, usesDatabase, plannedRenames } = require('./direction');
const { SyncDb, loadPairDb, savePairDb, buildSession, pairIdFor, readSideSession } = require('./db');
const { SyncRunner } = require('./sync');
const { FsPool, parseLocation, redactLocation, isServerAddress } = require('../fs/afs');
const { NativeFs } = require('../fs/native');
const { formatChecksumList, parseChecksumList, createHasher, hashStream } = require('./hash');
const { isSafeRel } = require('./relpath');
const { offlineVolume, isUncPath } = require('./volume');
const { acquireAll, clearStaleLock, isLockFileName, DETECT_ABANDONED_MS } = require('./lock');
const { SftpFs } = require('../fs/sftp');
const { clearLink } = require('./safewrite');

// (0.9.0) What a plan depends on, besides the folders: the mode, how files are
// compared, the filters, move detection, date repair and Windows-safe names.
// Changing any of them after a comparison used to keep the old plan armed:
// compare in MIRROR, click UPDATE, and the confirmation said UPDATE while the
// engine ran the MIRROR plan, deletions included. Keys are sorted so the same
// settings always give the same text, however the object was built.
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

// (0.8.6) The id the pair had under the paths it held before the user changed
// them, or null when that history must not be read.
//
// The paths are resolved exactly the way the sides were opened, so the id is
// the one that run computed. Returns null when nothing changed, and when either
// old path now sits on the OTHER side: a swap reads left as right, and every
// date, size and file id of the session would describe the wrong folder.
function previousPairId(was, left, right) {
  if (!was || typeof was !== 'object') return null;
  const resolve = (phrase, side) => {
    const loc = parseLocation(phrase);
    if (!String(phrase || '').trim() || !loc.path) return '';
    if (loc.kind !== side.kind) return '';      // a disk became a server, or the reverse
    return loc.kind !== 'native' ? SftpFs.prototype.resolve(loc.path) : side.fs.resolve(loc.path);
  };
  const wl = resolve(was.left, left), wr = resolve(was.right, right);
  if (!wl || !wr) return null;
  const norm = p => String(p || '').replace(/[\\/]+$/, '').toLowerCase();
  if (norm(wl) === norm(right.path) || norm(wr) === norm(left.path)) return null;
  const prevId = pairIdFor(null, wl, wr);
  return prevId === pairIdFor(null, left.path, right.path) ? null : prevId;
}

// How the overview panel is ordered, at every level of its tree. Size,
// descending, is the default and the one the panel was born with: the point of
// zone 2 is "where is the weight of this run".
//
// Names go through a natural comparison — A002 before A010, which a plain
// string sort gets wrong, and clip names are numbered.
const OV_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function overviewSorter(sort) {
  const key = (sort && sort.key) || 'bytes';
  const desc = (sort && sort.dir) ? sort.dir === 'desc' : true;
  const sign = desc ? -1 : 1;
  return (a, b) => {
    let d = 0;
    if (key === 'name') d = OV_COLLATOR.compare(a.name, b.name);
    else if (key === 'items') d = a.items - b.items;
    else d = a.bytes - b.bytes;
    // Equal sizes are common (two folders with nothing but a rename), and an
    // order that shuffles on every refresh is unusable. The name settles it.
    if (d === 0) return OV_COLLATOR.compare(a.name, b.name);
    return d * sign;
  };
}

// The filter part of compare settings (what refilter may change).
function filterPart(c) {
  const o = c || {};
  return { includeFilter: o.includeFilter, excludeFilter: o.excludeFilter, skipFinderFiles: o.skipFinderFiles, skipOfficeTemp: o.skipOfficeTemp };
}

// The compare settings of a job as the window set them (the Windows-safe
// names, a sync setting, included: the comparison depends on it).
function askedCompare(job) {
  return Object.assign({}, job.compare, { safeNames: (job.sync && job.sync.safeNames) || 'off' });
}

class Session {
  constructor() {
    this.pool   = new FsPool();
    this.nodes  = [];
    this.stats  = null;
    this.errors = [];
    this.job    = null;
    this.left   = null;
    this.right  = null;
    this.db     = null;
    this.dbNote = null;
    this.byChange = false;
    this.comparedAt = 0;
  }

  async _openSides(job, credentials) {
    const l = parseLocation(job.left,  credentials);
    const r = parseLocation(job.right, credentials);
    if (!l.path || !r.path) throw new Error('Both folders must be set.');
    this.left  = await this.pool.open(l);
    this.right = await this.pool.open(r);
    // Kept so a run can ask the pool for more connections to the same server
    // without parsing the address — and without going near the credentials a
    // second time.
    this.leftLoc = l; this.rightLoc = r;
    this.leftPhrase  = l.phrase;
    this.rightPhrase = r.phrase;
  }

  // ── Compare ──────────────────────────────────────────────────────────────
  async compare(job, opts) {
    const { onProgress, token, credentials } = opts || {};
    this.job = job;
    await this._openSides(job, credentials);

    // (0.8.9) The comparison needs the Windows-safe names setting (a sync one).
    const cmp = Object.assign({}, job.compare, { safeNames: job.sync && job.sync.safeNames });
    // (0.9.1) An FTP server without MLSD lists dates to the minute: two files
    // that are the same would differ by up to 59 s. The tolerance of this
    // comparison (not the saved setting) is widened to what that side can say.
    const coarse = Math.max(this.left.fs.timeResolutionSec || 0, this.right.fs.timeResolutionSec || 0);
    if (coarse) {
      const wanted = cmp.timeTolerance == null ? DEFAULT_TOLERANCE_SEC : Number(cmp.timeTolerance) || 0;
      if (wanted < coarse) cmp.timeTolerance = coarse;
    }
    this.cmpCfg = cmp;   // (0.9.5) what a copy from the COMPARE panels judges dates with

    // The database is read for two reasons: Two way and Update decide their
    // directions with it, and move detection needs the file ids it remembers.
    // A mirror job with move detection on therefore reads (and later writes)
    // the database too, even though its directions never depend on it.
    //
    // It is read BEFORE the scan, not after, for a third reason: it remembers
    // how many items these two folders held last time. Walking a tree has no
    // knowable total — you find out how big it is by finishing — so without
    // that number the interface cannot honestly show progress at all. With it,
    // a backup that runs every day can say "about 60%" and mean it.
    this.db = null; this.dbNote = null; this.dbCarriedFrom = null; this.dbDocs = null;
    this.pairId = pairIdFor(job.pairId, this.left.path, this.right.path);
    this.wantMoves = cmp.detectMoves !== false;
    if (usesDatabase(job.sync.variant) || this.wantMoves) {
      let { db, reason, docs } = await loadPairDb(this.left, this.right, this.pairId);
      this.dbDocs = docs;
      // (0.8.6) A pair the user re-pointed — a renamed drive, a volume that
      // came back as "NAS 1", a folder picked again in the relink window — has
      // a new path-derived id, and so no history under it. The window keeps
      // the paths the pair had before the edit (pair.was); the session stored
      // under THOSE is read instead, and only if both folders hold it with the
      // same stamp. Pointing at a different folder therefore finds nothing on
      // that side and starts fresh, exactly as before. The run then writes
      // under the new id, and the old session is left where it is: another job
      // may still use those paths.
      if (!db.available && job.pairWas) {
        const prevId = previousPairId(job.pairWas, this.left, this.right);
        // (0.8.8) Only when NEITHER folder has a session under the new paths.
        // One side having it means a run already happened there (and its
        // database write failed on the other side): the old session is then
        // older than what the folders went through, and reading it planned
        // the deletion of a file restored since.
        const newOnEither = prevId && (
          !!(await readSideSession(this.left.fs, this.left.path, this.pairId)) ||
          !!(await readSideSession(this.right.fs, this.right.path, this.pairId)));
        if (prevId && !newOnEither) {
          const prev = await loadPairDb(this.left, this.right, prevId);
          this.dbDocs = prev.docs;
          if (prev.db.available) {
            db = prev.db; reason = null;
            this.dbCarriedFrom = prevId;
          }
        }
      }
      this.db = db;
      // "no database yet" is only worth mentioning when directions depend on it.
      this.dbNote = usesDatabase(job.sync.variant) ? reason : null;
    }
    this.expected = (this.db && this.db.items) ? Object.keys(this.db.items).length : 0;

    const comparer = new Comparer({
      left: this.left, right: this.right,
      config: cmp, token, onProgress,
      expected: this.expected,
      // (0.9.0) What the last run recorded, to recognise a short copy whose
      // long original is gone.
      knownRels: (this.db && this.db.items) ? Object.keys(this.db.items) : null,
    });
    const res = await comparer.run();
    // The tree as scanned, before any direction is decided: a filter that
    // only narrows is applied to it (refilter) without reading the folders
    // again. A shallow copy of each row is enough: deciding directions sets a
    // row's own fields and replaces its side objects, never edits them in
    // place. Not kept when a refilter is impossible anyway (Windows-safe
    // names), and dropped by anything that changes the folders (a copy, a run).
    const asked = askedCompare(job);
    this._scan = (res.cancelled || asked.safeNames !== 'off') ? null : { nodes: res.nodes.map(n => Object.assign({}, n)), cmp, asked };
    this.nodes  = res.nodes;
    this._touched();
    this.errors = res.errors;
    this.leftovers = res.leftovers || [];
    this.locks = res.locks || [];
    this.cancelled = !!res.cancelled;

    // A base folder that does not resolve is either gone or renamed, and the
    // two look identical from here. Ask the surviving side what it remembers.
    await this._inspectMissingRoots();

    this._decide(job, cmp);
    // A cancelled comparison stopped somewhere in the middle of the tree.
    // Stamping it as compared let the interface re-enable SYNCHRONIZE on a
    // partial plan — only the scanned fraction would have been copied, and the
    // summary would have said "completed successfully".
    this.comparedAt = this.cancelled ? 0 : Date.now();
    return this._compareResult();
  }

  // What happens to each row once the tree is known: directions, moves,
  // counts. Shared by compare() and refilter().
  _decide(job, cmp) {
    const applied = applyDirections(this.nodes, job.sync, cmp, this.db);
    this.byChange = applied.byChange;
    this.movesFound = this.wantMoves ? detectMoves(this.nodes, this.db) : 0;
    // Moves found by name, size and date, without history (MIRROR, opt-in).
    // Not when the job compares by content: a name, a size and a date are
    // weaker proof than the one the user chose.
    if (cmp.detectMovesByName === true && (job.sync.variant || 'mirror') === 'mirror' && cmp.compareVariant !== 'content') {
      this.movesFound += detectMovesByName(this.nodes, (a, b) => sameTime(a, b, cmp.timeTolerance, cmp.timeShifts));
    }
    this.stats = computeStats(this.nodes);
  }

  // (1.1.5) Whether `job`'s filter only narrows the one this pair was scanned
  // with, so the scanned tree holds everything it keeps.
  canRefilter(job) {
    // Errors (a folder that could not be read, two names clashing) belong to
    // the scan's filter: a new comparison says which ones still apply.
    if (!this._scan || !this.comparedAt || this.cancelled || (this.errors || []).length) return false;
    return narrowsFilter(this._scan.asked, askedCompare(job));
  }

  // Applies a narrower filter to the tree already scanned: the rows it now
  // leaves out go (a folder with everything under it), and directions, moves
  // and counts are decided again from scratch, exactly as after a scan. The
  // folders are not read again, so on a server it takes no time.
  refilter(job) {
    const prev = this._scan.cmp;
    const asked = askedCompare(job);
    // The settings the scan really used (a widened date tolerance on an FTP
    // server, say), with the new filter.
    const cmp = Object.assign({}, prev, {
      includeFilter: asked.includeFilter, excludeFilter: asked.excludeFilter,
      skipFinderFiles: asked.skipFinderFiles, skipOfficeTemp: asked.skipOfficeTemp,
    });
    const filter = new PathFilter(cmp.includeFilter, cmp.excludeFilter);
    const kept = [], newIdx = new Map();
    for (const n of this._scan.nodes) {
      if (n.parent >= 0 && !newIdx.has(n.parent)) continue;           // its folder went
      const folder = n.type === 'folder';
      if (folder ? !filter.passFolderAny([n.rel]) : !filter.passFileAny([n.rel])) continue;
      if (skippedByChoice(n.name, n.type, cmp)) continue;
      const c = Object.assign({}, n);
      newIdx.set(n.idx, kept.length);
      c.idx = kept.length;
      c.parent = n.parent >= 0 ? newIdx.get(n.parent) : n.parent;
      kept.push(c);
    }
    this._scan.cmp = cmp;
    this._scan.asked = asked;
    this.nodes = kept;
    this._touched();
    this._decide(job, cmp);
    this.comparedAt = Date.now();
    return this._compareResult();
  }

  _compareResult() {
    return {
      count : this.nodes.length,
      stats : this.stats,
      errors: this.errors,
      // Lock files a previous run never cleared. Reported, never removed on
      // the way past: a lock file is the one thing standing between two
      // machines writing the same files.
      staleLocks: (this.locks || []).filter(l => l.stale),
      cancelled: this.cancelled,
      byChange: this.byChange,
      dbNote: this.dbNote,
      historyCarried: !!this.dbCarriedFrom,
      movesFound: this.movesFound,
      pairId: this.pairId,
      left  : this.left.path,
      right : this.right.path,
    };
  }

  // ── Grid access ──────────────────────────────────────────────────────────
  // view: { showEqual, showExcluded, search, onlyCategory, onlyOperation }
  // Every scroll event asked for 60 rows and rebuilt the whole index to get
  // them: 7 ms at 40 000 rows, 28 ms at 400 000, sixty times a second while
  // the thumb moves. The answer only changes when the view changes or when
  // something in the tree is edited, so it is kept — and thrown away by
  // `_touched()`, which every mutator calls.
  _viewKey(v) {
    return [v.showEqual ? 1 : 0, v.showExcluded ? 1 : 0, v.onlyCategory || '',
            v.onlyOperation || '', (v.search || '').trim().toLowerCase(),
            (v.scope && v.scope.rel) || ''].join('\u0000');
  }

  _touched() { this._idxCache = null; this._cmpAgg = null; }   // (0.9.6) COMPARE counts too

  // (0.9.0) The Windows-safe renames of the current plan, by row: idx ->
  // { l, r } (the names they replace). Recomputed when the plan changes
  // (every edit recomputes the stats), not when a file lands during a run.
  _renameMap() {
    if (this._renFor !== this.stats || !this._ren) {
      const m = new Map();
      for (const { n, side, from } of plannedRenames(this.nodes || [])) {
        const e = m.get(n.idx) || { l: null, r: null };
        e[side === 'left' ? 'l' : 'r'] = from;
        m.set(n.idx, e);
      }
      this._ren = m; this._renFor = this.stats;
    }
    return this._ren;
  }

  _visibleIndices(view) {
    const key = this._viewKey(view || {});
    if (this._idxCache && this._idxCache.key === key) {
      return this._idxCache.list;
    }
    const list = this._computeVisible(view);
    this._idxCache = { key, list };
    return list;
  }

  _computeVisible(view) {
    const v = view || {};
    const needle = (v.search || '').trim().toLowerCase();
    const out = [];
    // Filtering BY "no action" is itself a request to see those rows. The
    // window used to get there by switching "show identical" on behind the
    // user's back — which then got saved to the preferences and came back
    // ticked at every launch from then on.
    const askedForEqual = v.onlyOperation === OP.NONE;
    // Scoped to one folder, from a click in the overview: that folder and
    // everything under it, nothing else.
    const scope = v.scope && v.scope.rel ? v.scope.rel : '';
    // (0.9.0) A row with nothing to copy but a name to clean for Windows is
    // work: it was hidden with the identical rows, and a comparison planning
    // only renames said "Everything is in sync" over five items to process.
    const ren = this._renameMap();
    for (const n of this.nodes) {
      if (scope && n.rel !== scope && !n.rel.startsWith(scope + '/')) continue;
      if (!v.showEqual && !askedForEqual && n.op === OP.NONE && !ren.has(n.idx)) continue;
      if (!v.showExcluded && !n.active) continue;
      if (v.onlyCategory && n.cat !== v.onlyCategory) continue;
      if (v.onlyOperation === 'rename') { if (!ren.has(n.idx)) continue; }
      else if (v.onlyOperation && n.op !== v.onlyOperation) continue;
      if (needle && !n.rel.toLowerCase().includes(needle)) continue;
      out.push(n.idx);
    }
    return out;
  }

  rows(offset, limit, view) {
    const idx = this._visibleIndices(view);
    const slice = idx.slice(offset || 0, (offset || 0) + (limit || 200));
    return {
      total: idx.length,
      pairs: 1,
      pairsShown: idx.length ? 1 : 0,
      rows : slice.map(i => this._row(this.nodes[i])),
    };
  }

  _row(n) {
    return {
      idx: n.idx, rel: n.rel, name: n.name, type: n.type, depth: n.depth,
      cat: n.cat, catMsg: n.catMsg, dir: n.dir, op: n.op, active: n.active,
      mv: n.movePair != null ? (this.nodes[n.movePair] ? this.nodes[n.movePair].rel : null) : null,
      // (0.9.0) Renamed for Windows by this run: the names it replaces.
      fx: this._renameMap().get(n.idx) || null,
      l: n.left.exists  ? { size: n.left.size,  mtime: n.left.mtime  } : null,
      r: n.right.exists ? { size: n.right.size, mtime: n.right.mtime } : null,
      // (1.2.0) During a run: where this row is (copy, copied, verify, done,
      // del, err) and how far, for the fill drawn behind it.
      rs: n.rs || null,
    };
  }

  // ── Manual edits ─────────────────────────────────────────────────────────
  setDirection(indices, dir) {
    for (const i of indices) {
      const n = this.nodes[i];
      if (!n) continue;
      // Overriding one half of a move pair dissolves the pair: both rows fall
      // back to their plain copy/delete, then the requested direction applies.
      if (n.movePair != null) dissolveMove(this.nodes, n);
      n.dir = dir;
      n.op  = operationFor(n);
    }
    this._touched();
    applyFolderRules(this.nodes);
    this.stats = computeStats(this.nodes);
    return this.stats;
  }

  // Excluding a folder excludes everything inside it — the whole subtree is
  // expanded here so the grid, the overview and the Space shortcut all agree.
  _expand(indices) {
    const out = new Set();
    for (const i of new Set(indices)) {
      const n = this.nodes[i];
      // (0.9.7) Already in: listed twice, or inside a folder already
      // expanded. The same folder sent 5 000 times walked its subtree 5 000
      // times (seconds of a frozen main process).
      if (!n || out.has(n.idx)) continue;
      out.add(n.idx);
      if (n.type === 'folder') {
        // (0.9.0) Nodes are listed parent first with idx === position, so a
        // folder's contents are the nodes right after it that are deeper.
        // Scanning every node for every folder froze the app 17 s when 500
        // folders were excluded at once in a 400 000-row comparison.
        for (let j = n.idx + 1; j < this.nodes.length && this.nodes[j].depth > n.depth; j++) out.add(j);
      }
    }
    return [...out];
  }

  setActive(indices, active) {
    for (const i of this._expand(indices)) {
      const n = this.nodes[i];
      if (n.movePair != null) dissolveMove(this.nodes, n);
      n.active = !!active;
      n.op = operationFor(n);
    }
    this._touched();
    applyFolderRules(this.nodes);
    this.stats = computeStats(this.nodes);
    return this.stats;
  }

  // Flip based on the clicked node's current state, applied uniformly to its
  // subtree — this is what Space and "Exclude temporarily" call.
  toggleActive(indices) {
    const first = this.nodes[indices[0]];
    if (!first) return this.stats;
    return this.setActive(indices, !first.active);
  }

  // Flips every direction, e.g. to turn a mirror right into a mirror left
  // without re-running the comparison.
  invertAll() {
    for (const n of this.nodes) {
      if (n.movePair != null) dissolveMove(this.nodes, n);
    }
    for (const n of this.nodes) {
      if (n.dir === 'left') n.dir = 'right';
      else if (n.dir === 'right') n.dir = 'left';
      n.op = operationFor(n);
    }
    this._touched();
    applyFolderRules(this.nodes);
    this.stats = computeStats(this.nodes);
    return this.stats;
  }

  visibleIndices(view) { return this._visibleIndices(view); }

  // ── Overview — a tree of the compared folders, like FreeFileSync's panel ─
  // Sizes count every file underneath (the larger of the two sides, so a
  // half-copied folder is not under-reported); pct is the share of the total.
  // Zone 2: where the work of this run sits, folder by folder.
  //
  // It used to walk every compared node, so two folders already in sync still
  // produced a full listing with percentage bars — a screen full of numbers
  // describing nothing to do. A row now has to carry actual work to appear,
  // and its size is the data that will really move, not the size of what is
  // already there. "Show identical" opts back into the whole tree, for when
  // you want to click a folder that is NOT changing and find it in the grid.
  overview(view, open, sort) {
    const all = !!(view && view.showEqual);
    const ren = this._renameMap();
    // Unticking a folder takes its work away, so the row would vanish from a
    // panel that only lists work — and with it the tick box you would use to
    // put it back. "Show excluded", the switch the grid already has, keeps
    // those rows here too.
    const showX = !!(view && view.showExcluded);
    const cmpView = !!(view && view.cmp);
    const cmp = overviewSorter(sort);
    // The folders the panel has unfolded. A row always totals everything
    // underneath it; unfolding one adds its DIRECT contents as rows of their
    // own, one level at a time — the panel is a tree, not a flat legend.
    const opened = new Set(open || []);
    const groups = new Map();   // displayed rel -> { name, type, items, bytes, idx, active }
    for (const n of this.nodes) {
      // Landed during the run in progress: it leaves the panel as it leaves
      // the grid — both list what is LEFT to do (0.8.3).
      if (n.doneInRun && !all) continue;
      // Walked rather than split: at 400 000 rows an array per node — rebuilt
      // every time a folder is unfolded — was 138 ms of pure allocation.
      const rel = n.rel;
      // (0.9.7) In COMPARE mode the panel lists what DIFFERS, not the plan of
      // the synchronization mode kept for later (Manuel López's panels and
      // this one disagreed: destination-only files at 0 B, some missing).
      const busy = cmpView
        ? (n.active && n.type !== 'folder' && n.cat !== CAT.EQUAL)
        : (n.active && n.op !== OP.NONE && n.op !== OP.DO_NOTHING &&
           n.op !== OP.MOVE_LEFT_FROM && n.op !== OP.MOVE_RIGHT_FROM) ||
          ren.has(n.idx);   // (0.9.0) a rename for Windows is work too
      let key = '';
      let from = 0;
      for (let i = 0; from <= rel.length; i++) {
        let cut = rel.indexOf('/', from);
        if (cut < 0) cut = rel.length;
        const part = rel.slice(from, cut);
        from = cut + 1;
        key = i ? key + '/' + part : part;
        let g = groups.get(key);
        if (!g) {
          g = { rel: key, name: part, depth: i,
                type: n.rel === key ? n.type : 'folder',
                items: 0, bytes: 0, idx: -1, active: true, work: 0, off: 0,
                kidsAll: false, kidsWork: false };
          groups.set(key, g);
        }
        // The row itself is recorded whatever it does — a folder is almost
        // always "equal" while its contents are not.
        if (n.rel === key) {
          g.idx = n.idx;
          g.active = n.active;
          if (n.type === 'folder') g.type = 'folder';
        } else {
          g.kidsAll = true;
          if (busy) g.kidsWork = true;
        }

        if (busy) g.work++;
        // Excluded, but it would move something if it were not: `op` is
        // DO_NOTHING for an inactive node, so the direction is what is left to
        // read it by.
        else if (!n.active && n.dir && n.dir !== 'none') g.off++;

        if (all) {
          if (n.rel !== key) g.items++;
          else if (n.type !== 'folder') g.items = 1;
          if (n.type !== 'folder') {
            g.bytes += Math.max(n.left.exists ? n.left.size || 0 : 0,
                                n.right.exists ? n.right.size || 0 : 0);
          }
        } else if (busy && cmpView) {
          g.items++;
          // What differs, the larger of the two copies.
          g.bytes += Math.max(n.left.exists ? n.left.size || 0 : 0, n.right.exists ? n.right.size || 0 : 0);
        } else if (busy) {
          g.items++;
          // The bytes that will cross: the source side of a copy. A deletion
          // moves nothing, and a detected move is a rename — counting either
          // would inflate the bars with data that never travels.
          if (n.type !== 'folder') {
            if (n.op === OP.CREATE_RIGHT || n.op === OP.OVERWRITE_RIGHT) {
              g.bytes += n.left.exists ? (n.left.size || 0) : 0;
            } else if (n.op === OP.CREATE_LEFT || n.op === OP.OVERWRITE_LEFT) {
              g.bytes += n.right.exists ? (n.right.size || 0) : 0;
            }
          }
        }

        // Anything deeper only exists on screen while this level is unfolded.
        if (!opened.has(key)) break;
      }
    }

    const keep = [...groups.values()].filter(g => all || g.work > 0 || (showX && g.off > 0));
    // Whether the arrow is worth offering: a folder whose contents would all
    // be filtered out unfolds to nothing, and an arrow that opens an empty
    // level is worse than no arrow.
    for (const g of keep) {
      g.kids = g.type === 'folder' && (all ? g.kidsAll : g.kidsWork);
      delete g.kidsAll; delete g.kidsWork;
    }

    // Children sit under their own parent, biggest first at every level.
    const byParent = new Map();
    for (const g of keep) {
      const p = g.rel.includes('/') ? g.rel.slice(0, g.rel.lastIndexOf('/')) : '';
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p).push(g);
    }
    const rows = [];
    const emit = parent => {
      const list = (byParent.get(parent) || []).sort(cmp);
      for (const g of list) {
        rows.push(g);
        if (g.kids && opened.has(g.rel)) { g.open = true; emit(g.rel); }
      }
    };
    emit('');

    // The share is of the WHOLE run, never of the level: only top-level rows
    // count towards the total, or a folder and its children would be added
    // together and every bar would shrink as you unfold.
    const total = rows.reduce((s, g) => s + (g.depth === 0 ? g.bytes : 0), 0) || 1;
    rows.forEach(g => { g.pct = Math.round((g.bytes / total) * 100); });
    return { rows, totalBytes: total === 1 ? 0 : total, identical: rows.length === 0 };
  }

  // Fills in what the surviving side knows about a missing one: whether these
  // two folders were ever synchronized, when, and whether a folder carrying
  // this pair's history is sitting next to the missing path under another name.
  //
  // Runs ONLY when a root is missing, so a normal comparison pays nothing.
  async _inspectMissingRoots() {
    for (const e of this.errors) {
      if (!e.missingRoot) continue;
      const other = e.missingRoot === 'left' ? this.right : this.left;
      const sess = await readSideSession(other.fs, other.path, this.pairId);
      if (!sess) continue;             // never synchronized: a genuinely new folder
      e.hadHistory = true;
      e.lastRun = sess.updated || 0;
      e.items = sess.items ? Object.keys(sess.items).length : 0;
    }
  }

  // A base folder that is GONE reads as an empty side, and an empty side plus
  // a mirror is a mass deletion of the healthy one. Returns the message to
  // refuse with, or null.
  //
  // This MUST be answered before the folder locks are taken: acquireAll
  // creates a base folder that is not there yet, so asking afterwards meant
  // the missing mount point existed by then — and the NEXT comparison, finding
  // an empty folder instead of a missing one, planned the mass deletion for
  // real.
  // The two roots, as they are at this second. A root that was already
  // missing when the comparison ran is not re-reported here: that case is the
  // business of missingRootProblem(), which knows whether it may be created.
  async checkRootsStillThere() {
    for (const which of ['left', 'right']) {
      const side = this[which];
      if (!side || !side.path) continue;
      if (this.errors.some(e => e.missingRoot === which)) continue;
      let st = null;
      try { st = await side.fs.stat(side.path); } catch (_) { st = null; }
      if (!st) {
        throw new Error(`The ${which} folder is no longer there (${side.path}). It was when the ` +
          'comparison ran, so the drive or the share has gone away since. ' +
          'Reconnect it and compare again.');
      }
      if (st.type !== 'folder') {
        throw new Error(`The ${which} folder is not a folder any more (${side.path}).`);
      }
    }
  }

  missingRootProblem() {
    for (const e of this.errors) {
      if (!e.missingRoot) continue;
      const otherSide = e.missingRoot === 'left' ? 'right' : 'left';
      const doomed = this.nodes.filter(n => n.active &&
        n.op === (otherSide === 'left' ? OP.DELETE_LEFT : OP.DELETE_RIGHT));
      if (doomed.length) {
        return `The ${e.missingRoot} folder is not there (${e.path}), which makes that side look empty, ` +
          `and this job would delete ${doomed.length} item${doomed.length > 1 ? 's' : ''} from the ${otherSide} side because of it. ` +
          `Reconnect the drive or fix the path, then compare again.`;
      }
      // Nothing would be DELETED, so the guard above stays quiet — and that is
      // exactly the case that let a renamed destination be copied again from
      // scratch, in full, beside the folder that already held it. A folder that
      // has a history and is no longer there is a problem whichever way the
      // files were about to move.
      if (!e.hadHistory) continue;
      const when = e.lastRun ? new Date(e.lastRun).toLocaleString() : 'an earlier run';
      return `The ${e.missingRoot} folder is not there (${e.path}), but it was synchronized on ${when}` +
        `${e.items ? ` and held ${e.items} items` : ''}. Copying everything again would duplicate it. ` +
        `Reconnect the drive or point that row at the right folder, then compare again.`;
    }
    return null;
  }

  // Everything that would make the run refuse, checked WITHOUT running it, so
  // the confirmation dialog can say it while the user still has a choice.
  // Returns [] when the job is good to go.
  // Folders the comparison could not read. In a mode that can delete, the run
  // is refused: an unreadable folder looks empty, and an empty side is how a
  // MIRROR deletes healthy files. UPDATE never deletes anything, so the run
  // goes ahead without them, and says so before and after.
  // Returns null, or { block, message, folders }.
  unreadableProblem(job) {
    const fatal = (this.errors || []).filter(e => e.fatal);
    if (!fatal.length) return null;
    const n = fatal.length;
    const what = n === 1 ? 'a folder' : n + ' folders';
    const first = `${redactLocation(fatal[0].path)}: ${fatal[0].message}`;
    if (((job && job.sync && job.sync.variant) || 'mirror') !== 'update') {
      return { block: true, folders: fatal, message: `The comparison could not read ${what} (${first}): ` +
        'synchronizing now could delete healthy files. Fix the error and compare again.' };
    }
    return { block: false, folders: fatal, message: `The comparison could not read ${what} (${first}). ` +
      'UPDATE never removes anything, so the run goes ahead without ' + (n === 1 ? 'it' : 'them') + ': nothing in ' +
      (n === 1 ? 'it' : 'them') + ' is compared or copied.' };
  }

  async preflight(job, opts) {
    if (!this.nodes.length) return [];
    const unreadable = this.unreadableProblem(job);
    if (unreadable && unreadable.block) return [{ message: unreadable.message, preflight: true }];
    const missing = this.missingRootProblem();
    if (missing) return [{ message: missing, preflight: true }];
    const runner = new SyncRunner({
      left: this.left, right: this.right,
      nodes: this.nodes,
      config: Object.assign({}, job.sync),
      trashItem: (opts || {}).trashItem,
      platform: (opts || {}).platform,
      token: { cancelled: false },
    });
    runner.collectNoTrash = true;
    try {
      await runner.preflight(runner.buildPlan());
      // Not a refusal: a notice the confirmation shows before the run.
      const out = (runner.noTrash || []).map(t => ({
        notice: true, noTrash: true, side: t.side, path: redactLocation(t.path),
        message: `No trash on ${redactLocation(t.path)}: what is removed or replaced there will be deleted permanently.`,
      }));
      if (unreadable) out.push({ notice: true, unreadable: unreadable.folders.length, message: unreadable.message });
      const n = runner.tooLongCount || 0;
      if (n) {
        out.push({ notice: true, tooLong: n,
          message: `${n} item${n > 1 ? 's have paths' : ' has a path'} too long for the Windows recycle bin: ` +
            `${n > 1 ? 'they' : 'it'} will be deleted permanently.` });
      }
      return out;
    } catch (err) {
      return [{ message: err.message, preflight: !!err.preflight }];
    }
  }

  // Extra connections for a run that copies several files at once. One per
  // lane, per server side. A connection that cannot be opened is not an error:
  // the run simply uses fewer lanes, which is slower and never wrong.
  async _openLanes(job) {
    const want = Math.max(1, Math.min(10, Number((job.sync || {}).transferLanes) || 1));
    const out = { left: [this.left], right: [this.right] };
    // (0.9.4) An FTP lane needs two connections (control and transfer). Each is
    // opened before the run, the first lane's first: a server limiting the
    // connections per account gets the lanes it can take, instead of failing
    // files halfway through.
    const warm = async (b) => { if (b && b.fs && typeof b.fs.prewarm === 'function') await b.fs.prewarm(); };
    for (const which of ['left', 'right']) {
      const side = this[which];
      if (side && side.kind !== 'native') { try { await warm(side); } catch (_) { continue; } }
    }
    if (want <= 1) return out;
    for (const which of ['left', 'right']) {
      const side = this[which];
      const loc = which === 'left' ? this.leftLoc : this.rightLoc;
      if (!side || side.kind === 'native' || !loc) continue;
      if (side.fs && side.fs._ctlOnly) continue;      // not even one transfer connection: one lane
      for (let i = 1; i < want; i++) {
        let lane = null;
        try {
          lane = await this.pool.openLane(loc, i);
          await warm(lane);
          out[which].push(lane);
        } catch (err) {
          if (lane) { try { await this.pool.closeLane(loc, i); } catch (_) {} }
          break;
        }
      }
    }
    return out;
  }

  // ── (0.9.5) Copy from the COMPARE panels ─────────────────────────────────
  // What "Copy to destination / source" does with the rows picked in the
  // panels, folders with everything inside. It adds what is missing on the
  // other side and replaces what is older there; it never deletes, and never
  // replaces a newer file (Noar's rule). Excluded rows, conflicts and files
  // whose date cannot be read are left alone and counted.
  planCopy(indices, to) {
    const from = to === 'right' ? 'left' : 'right';
    const CREATE = to === 'right' ? OP.CREATE_RIGHT : OP.CREATE_LEFT;
    const OVER   = to === 'right' ? OP.OVERWRITE_RIGHT : OP.OVERWRITE_LEFT;
    const newerThere = to === 'right' ? CAT.RIGHT_NEWER : CAT.LEFT_NEWER;
    const nodes = this.nodes;
    const cfg = this.cmpCfg || {};
    const out = { to, files: 0, folders: 0, bytes: 0, overwrite: 0, newer: 0, excluded: 0, unsure: 0, changedBoth: 0, renames: 0, ops: new Map() };
    for (const i of this._expand(indices)) {
      const n = nodes[i];
      if (!n[from].exists) continue;                       // nothing to send from this side
      const file = n.type !== 'folder';
      if (n.active === false) { if (file) out.excluded++; continue; }
      if (!n[to].exists) {
        out.ops.set(i, CREATE);
        if (file) { out.files++; out.bytes += n[from].size || 0; } else out.folders++;
        continue;
      }
      if (!file || n.cat === CAT.EQUAL) continue;
      // A file on one side and a folder on the other, content that could not
      // be read, an invalid date: nobody can say which copy to keep. (0.9.7)
      // Same date and another size is copied, after the confirmation (Noar).
      if ((n.cat === CAT.CONFLICT && !n.sizeOnly) || n.cat === CAT.TIME_INVALID) { out.unsure++; continue; }
      // (0.9.7) Changed on both sides since the last TWO WAY run: left for
      // the grid, where it is resolved by hand (Noar).
      if (n.dir === 'conflict' && n.dbChangeL && n.dbChangeR && n.dbChangeL !== 'noChange' && n.dbChangeR !== 'noChange') {
        out.changedBoth++; continue;
      }
      if (n.cat === newerThere) { out.newer++; continue; }
      // (0.9.7) Compared by content or size, no date was looked at: a newer
      // copy over there was replaced all the same.
      if (n.cat === CAT.DIFFERENT && compareTime(n[to].mtime, n[from].mtime, cfg.timeTolerance, cfg.timeShifts) === 'leftNewer') {
        out.newer++; continue;
      }
      out.ops.set(i, OVER);
      out.files++; out.overwrite++; out.bytes += n[from].size || 0;
    }
    // A row opened inside a folder the other side does not have: that folder
    // is created on the way, or the copy would have nowhere to land.
    for (const i of [...out.ops.keys()]) {
      for (let p = nodes[i].parent; p != null && p >= 0; p = nodes[p].parent) {
        const a = nodes[p];
        if (a[to].exists || out.ops.has(p)) break;
        out.ops.set(p, CREATE);
        out.folders++;
      }
    }
    return out;
  }

  // Every row takes the copy's operation, or none. Returns what to put back.
  // A row already identical stays "identical" (the database records it as a
  // normal run would), unless it has a Windows rename pending: that rename
  // belongs to a synchronization, not to this copy.
  _copyBegin(plan) {
    const saved = new Array(this.nodes.length);
    for (const n of this.nodes) {
      saved[n.idx] = n.op;
      const mine = plan && plan.ops.get(n.idx);
      n.op = mine || (n.op === OP.NONE && !n.fixL && !n.fixR ? OP.NONE : OP.DO_NOTHING);
    }
    return saved;
  }

  // Every operation back as it was: nothing was written. (0.9.7)
  _copyRestore(saved) {
    for (const n of this.nodes) n.op = saved[n.idx];
  }

  // The rows the copy did now hold what is on disk: the panels show them as
  // the same on both sides without comparing everything again (a NAS of
  // 400 000 files takes minutes). Every other row gets its operation back.
  _copyEnd(saved, plan, applied, renamed) {
    // The folders changed: the tree scanned before the copy no longer
    // describes them, so a later filter compares again.
    this._scan = null;
    const nodes = this.nodes;
    const done = new Set();
    if (plan && applied) {
      for (const [i] of plan.ops) {
        const n = nodes[i];
        const a = applied.get(n.rel);
        if (a && a.ok && !a.deleted) done.add(i);
      }
    }
    for (const n of nodes) {
      n.doneInRun = false;
      n.rs = null;
      if (!done.has(n.idx)) n.op = saved[n.idx];
    }
    if (done.size) {
      const to = plan.to, from = to === 'right' ? 'left' : 'right';
      const cfg = this.cmpCfg || {};
      const variant = cfg.compareVariant || 'timeSize';
      for (const i of done) {
        const n = nodes[i];
        const a = applied.get(n.rel);
        if (n.movePair != null) dissolveMove(nodes, n);
        const mt = (to === 'right' ? a.mtimeR : a.mtimeL) || a.mtime || n[from].mtime;
        const id = (to === 'right' ? a.idR : a.idL) || null;
        n[to] = { exists: true, size: n.type === 'folder' ? n[from].size : (a.size != null ? a.size : n[from].size), mtime: mt, id };
        if (n.type === 'folder' || variant !== 'timeSize' || sameTime(n[from].mtime, mt, cfg.timeTolerance, cfg.timeShifts)) {
          n.cat = CAT.EQUAL; n.catMsg = '';
        } else {
          // The copy got today's date (dates not kept): newer on the side it landed.
          n.cat = to === 'right' ? CAT.RIGHT_NEWER : CAT.LEFT_NEWER;
        }
        n.dbChangeL = 'noChange'; n.dbChangeR = 'noChange';
      }
      // (0.9.7) Their direction as a new comparison decides it: TWO WAY and
      // UPDATE read the database this copy just wrote (or none, if it wrote
      // none), the other modes the categories. The kept direction re-copied
      // files the database already called synchronized.
      applyDirections([...done].map(i => nodes[i]), plan.sync || {}, cfg, this.db);
    }
    // (0.9.7) Renamed for Windows by this copy: nothing left to rename.
    if (renamed) {
      for (const i of renamed.left || []) if (nodes[i]) delete nodes[i].fixL;
      for (const i of renamed.right || []) if (nodes[i]) delete nodes[i].fixR;
    }
    this._touched();
    applyFolderRules(nodes);
    this.stats = computeStats(nodes);
    return done.size;
  }

  // ── Synchronize ──────────────────────────────────────────────────────────
  async sync(job, opts) {
    const { onProgress, token, trashItem } = opts || {};
    if (job && job.compareOnly) throw new Error('This job is in COMPARE mode: it compares, it never synchronizes. Choose a synchronization mode first.');
    if (!this.nodes.length && !this.comparedAt) throw new Error('Run a comparison first.');

    // Folders the comparison could not read: refused where the run can
    // delete, gone ahead without them in UPDATE (see unreadableProblem).
    const unreadable = this.unreadableProblem(job);
    if (unreadable && unreadable.block) throw new Error(unreadable.message);

    // A base folder that is GONE reads as an empty side, and an empty side plus
    // a mirror is a mass deletion of the healthy one. That is what happens when
    // an external drive is unmounted or a share drops: ENOENT, not EACCES, so
    // the fatal-error guard above never saw it. Creating a missing TARGET is
    // legitimate — deleting the other side because of it is not, so the run is
    // refused only when the plan actually removes something over there.
    const missing = this.missingRootProblem();
    if (missing) throw new Error(missing);

    // 🔴 And again, NOW. Everything above reads the comparison, which may be
    // minutes old: a drive unplugged while the confirmation dialog was up left
    // all of it true and none of it current. The folder was then re-created by
    // the locking step — on the startup disk, under the mount point — and the
    // run copied happily into it and reported success.
    await this.checkRootsStillThere();

    // From here the folders change: the tree scanned before no longer
    // describes them, so a later filter compares again.
    this._scan = null;
    const startedAt = Date.now();

    const lanes = await this._openLanes(job);
    const runner = new SyncRunner({
      left: this.left, right: this.right,
      nodes: this.nodes,
      leftovers: this.leftovers || [],
      config: Object.assign({}, job.sync),
      lanes,
      token, onProgress, trashItem, platform: (opts || {}).platform,
    });
    let run;
    try {
      run = await runner.run();
    } finally {
      // The extra connections exist for the transfer and nothing else: holding
      // four idle sessions open on someone's NAS between two runs is rude, and
      // a server with a session limit would refuse the next job.
      try { await this.pool.closeLanes(); } catch (_) {}
    }
    const endedAt = Date.now();
    // (0.9.5) A copy from the COMPARE panels updates its rows from this.
    if (opts && typeof opts.onApplied === 'function') opts.onApplied(run.applied, run.renamedIdx);

    // Checksum sidecars, one per side that actually received data. The list is
    // MERGED with what is already there: each run only re-hashes what it
    // copied, and a sidecar reduced to today's three files would silently stop
    // vouching for the thousand verified last month.
    const sidecars = [];
    const wantList = !!job.sync.writeChecksumList;
    if (wantList) {
      for (const side of ['left', 'right']) {
        const list = run.checksums[side];
        // A run that only DELETED files still has to rewrite the list: the
        // lines of the files it removed must go with them, or the sidecar goes
        // on vouching for files that are not there any more.
        // (0.8.8) Deletions on THIS side only: a run that deleted on the
        // other side used to rewrite this side's list too.
        const delOp = side === 'left' ? OP.DELETE_LEFT : OP.DELETE_RIGHT;
        const anyDeleted = (this.nodes || []).some(nd => nd.op === delOp &&
          (run.applied.get(nd.rel) || {}).deleted);
        // (0.9.0) Same for a rename for Windows: the line under the old name
        // made Verify Folder report an intact file as missing.
        const renamedHere = run.renamedIdx ? run.renamedIdx[side] : null;
        const anyRenamed = !!(renamedHere && renamedHere.size);
        // Files rewritten here without a read-back (turned off, skipped,
        // failed): their old line names the content they had before.
        const writtenHere = (run.written && run.written[side]) || new Set();
        if (!list.length && !anyDeleted && !anyRenamed && !writtenHere.size) continue;
        const algo = 'xxh64';
        const target = this[side];
        const p = target.fs.join(target.path, CHECKSUM_FILE);
        try {
          const byRel = new Map();
          let foreign = null, hadList = false;
          try {
            // (1.1.3) The first list under the new name takes over the lines
            // of the old .txt, which is left where it is.
            let prevText = await readText(target.fs, p);
            if (prevText == null) {
              prevText = await readText(target.fs, target.fs.join(target.path, OLD_CHECKSUM_FILE));
              if (prevText != null) run.notes.push(`The checksum list is now ${CHECKSUM_FILE}, which other programs read ` +
                `(xxhsum -c). The ${OLD_CHECKSUM_FILE} on the ${side} side was left as is: delete it when you no longer need it.`);
            }
            if (prevText != null) {
              hadList = true;
              const prev = parseChecksumList(prevText);
              if (!prev.algo || prev.algo === algo) {
                for (const e of prev.entries) byRel.set(e.rel, e);
              } else if (prev.entries.length) {
                foreign = prev.algo;
              }
            }
          } catch (_) { /* unreadable previous list: start fresh */ }
          // (0.8.8) A list written with another algorithm (an older syncto
          // offered xxHash128, MD5, SHA-256) cannot be merged with this one,
          // and rewriting it threw away every line it vouched for. Left as is.
          if (foreign) {
            run.notes.push(`The checksum list on the ${side} side uses ${foreign}; it was left untouched ` +
              `and does not list the files of this run.`);
            continue;
          }
          // Entries deleted or re-copied this run must not survive from the
          // old list with a stale hash. The list is keyed by the side's OWN
          // spelling of a name (a Mac stores "é" decomposed, a server stores
          // it composed) while `applied` is keyed by the canonical one, so a
          // deleted accented file used to keep its line here for ever.
          const spelt = new Map();
          for (const n of this.nodes || []) {
            const own = side === 'left' ? (n.relL || n.rel) : (n.relR || n.rel);
            if (own && own !== n.rel) spelt.set(n.rel, own);
          }
          for (const [rel, res] of run.applied) {
            if (!res.deleted) continue;
            byRel.delete(rel);
            const own = spelt.get(rel);
            if (own) byRel.delete(own);
          }
          for (const rel of writtenHere) byRel.delete(rel);
          if (anyRenamed) {
            // The path each row had on disk before this run's renames, and
            // the one it has now; lines move from the first to the second
            // with their hash (a rename does not touch the data).
            const nodes = this.nodes;
            const before = new Array(nodes.length), now = new Array(nodes.length);
            for (const n of nodes) {
              const own = side === 'left' ? (n.relL || n.rel) : (n.relR || n.rel);
              const leaf = own.slice(own.lastIndexOf('/') + 1);
              const fix = side === 'left' ? n.fixL : n.fixR;
              const pb = n.parent != null && n.parent >= 0 ? before[n.parent] + '/' : '';
              const pn = n.parent != null && n.parent >= 0 ? now[n.parent] + '/' : '';
              before[n.idx] = pb + (fix || leaf);
              now[n.idx] = pn + (fix && !renamedHere.has(n.idx) ? fix : leaf);
              if (before[n.idx] !== now[n.idx] && byRel.has(before[n.idx]) && n.type !== 'folder') {
                const e = byRel.get(before[n.idx]);
                byRel.delete(before[n.idx]);
                byRel.set(now[n.idx], Object.assign({}, e, { rel: now[n.idx] }));
              }
            }
          }
          for (const e of list) byRel.set(e.rel, e);
          const merged = [...byRel.values()].sort((a, b) => a.rel < b.rel ? -1 : 1);
          // Nothing to vouch for and no list before: no empty file is left behind.
          if (!merged.length && !hadList) continue;
          await writeText(target.fs, p, formatChecksumList(merged));
          sidecars.push(p);
        } catch (err) {
          run.notes.push(`Could not write the checksum list on the ${side} side: ${err.message}`);
        }
      }
    }

    // Update the database so the next run knows what "in sync" means — needed
    // by two-way/update for their directions, and by every variant for move
    // detection (the ids recorded now are tomorrow's rename evidence).
    let dbStamp = null;
    // A lock lost mid-run means another machine owns these folders now, and it
    // may already have written its own database there. Merging ours on top
    // would replace a real synchronous state with our partial one — the next
    // run would then decide two-way directions from a state that never existed.
    if (opts && typeof opts.lockLost === 'function' && opts.lockLost()) {
      run.notes.push('The synchronization database was NOT updated: the folder lock was lost, ' +
        'so another machine may already have written its own.');
    } else if (opts && opts.onlyCopy && usesDatabase(job.sync.variant) && !(this.db && this.db.available)) {
      // (0.9.7) A copy from the COMPARE panels in a TWO WAY or UPDATE job that
      // has never been synchronized: writing a database of the few rows it
      // copied made every other difference a "both sides changed" conflict at
      // the next comparison. The first real synchronization writes it.
    } else if (usesDatabase(job.sync.variant) || this.wantMoves) {
      try {
        const pairId = this.pairId || pairIdFor(job.pairId, this.left.path, this.right.path);
        // Entries hidden by the current hard filter keep their history.
        const pf = new PathFilter(job.compare.includeFilter, job.compare.excludeFilter);
        const keepRel = (rel, e) => (e.t === 'd' ? !pf.passFolder(rel) : !pf.passFile(rel));
        const session = buildSession(
          this.nodes, run.applied, this.db,
          job.compare.compareVariant || 'timeSize',
          this.left.path, this.right.path, keepRel);
        dbStamp = await savePairDb(this.left, this.right, pairId, session, this.dbDocs);
        this.dbDocs = null;   // (0.9.0) used once: the files have changed now
        // (0.9.7) What is on disk now. The next copy from the COMPARE panels
        // (or a SYNCHRONIZE without comparing again) merged onto the database
        // read at comparison time, and undid what this run had recorded.
        this.db = new SyncDb(session);
      } catch (err) {
        // This is an ERROR, not a note. A two-way run whose database was not
        // written looks perfect and lies to the next one: delete a file the
        // run had just created and the following run, reading yesterday's
        // database, puts it straight back. The report used to say "Completed
        // successfully" over exactly that.
        const msg = `The synchronization database could not be written (${err.message}). ` +
          `The next run will not know what this one did: two-way jobs may resurrect deleted files. ` +
          `Check the permissions and the free space on both folders.`;
        run.notes.push(msg);
        run.errors.push({ rel: '.syncto.db', message: msg });
        run.counters.errors++;
      }
    }

    // UPDATE went ahead without the folders it could not read: each one is
    // reported, so the summary does not say "completed" over a partial run.
    if (unreadable) {
      for (const e of unreadable.folders) {
        run.errors.push({ rel: redactLocation(e.path), message: `Could not be read during the comparison (${e.message}): left out of this run.` });
        run.counters.errors = (run.counters.errors || 0) + 1;
      }
    }

    return {
      counters : run.counters,
      verified : run.verified || 0,
      notReadBack: run.notReadBack || 0,
      checkSkipped: !!run.checkSkipped,
      serverChecked: run.serverChecked || 0,
      plan     : run.plan,
      errors   : run.errors,
      notes    : run.notes,
      cancelled: run.cancelled,
      stopped  : run.stopped,
      stopReason: run.stopReason || null,
      startedAt, endedAt,
      durationMs: endedAt - startedAt,
      checksumFiles: sidecars,
      dbStamp,
      report   : run.report,
    };
  }

  async close() { await this.pool.closeAll(); }
}

// ═══════════════════════════════════════════════════════════════════════════
// MultiSession — several folder pairs, one job, one merged view.
//
// Each pair keeps its own Session (its own tree, database, checksum sidecars).
// This layer runs them in sequence and presents ONE grid, ONE set of stats,
// ONE overview and ONE report to the outside world.
//
// Row addressing: a global index encodes (pair, node) as p*PAIR_BASE + idx, so
// the renderer keeps sending plain integers and never learns about pairs.
// The grid also receives synthetic header rows (one per pair) so the merged
// list stays readable.
// ═══════════════════════════════════════════════════════════════════════════

// Up to a billion items per pair. It used to be a million, which a single
// backup of a card archive can genuinely exceed — and when it did, item
// 1 000 000 of pair 0 got the same global index as item 0 of pair 1, so
// ticking a row in one pair silently changed a row in another. A billion is
// far past any real folder, and pair 0..9 000 000 still stays inside
// Number.MAX_SAFE_INTEGER. _split also refuses an index it cannot decode
// rather than acting on the wrong pair.
const PAIR_BASE = 1_000_000_000;

// ── (0.9.5) COMPARE view helpers ───────────────────────────────────────────
// What a row is when nothing is going to be synchronized: where it exists and
// which side is newer. Independent of the mode, the directions and the moves.
const CMP_CATS = ['onlyL', 'onlyR', 'newL', 'newR', 'diff', 'same'];
function cmpOf(n) {
  switch (n.cat) {
    case CAT.LEFT_ONLY:   return 'onlyL';
    case CAT.RIGHT_ONLY:  return 'onlyR';
    case CAT.LEFT_NEWER:  return 'newL';
    case CAT.RIGHT_NEWER: return 'newR';
    case CAT.EQUAL:       return 'same';
    default:              return 'diff';       // different, conflict, invalid date, file vs folder
  }
}
function emptyCounts() { return { onlyL: 0, onlyR: 0, newL: 0, newR: 0, diff: 0, same: 0 }; }
function addCounts(a, b) { for (const k of CMP_CATS) a[k] += b[k] || 0; return a; }
function cmpDiffers(c) { return !!(c && (c.onlyL || c.onlyR || c.newL || c.newR || c.diff)); }
// Children of each folder, built once per comparison.
function cmpIndex(s) {
  if (s._cmpIx && s._cmpIx.nodes === s.nodes) return s._cmpIx;
  const kids = new Map();
  for (const n of s.nodes) {
    const k = n.parent >= 0 ? n.parent : -1;
    if (!kids.has(k)) kids.set(k, []);
    kids.get(k).push(n.idx);
  }
  s._cmpIx = { nodes: s.nodes, kids };
  return s._cmpIx;
}
// (0.9.7) The index of each path, only for browse(): built with the rest it
// took 250 ms and 14 MB at every comparison of 400 000 files, for nothing.
function cmpByRel(s, ix) {
  if (!ix.byRel) { ix.byRel = new Map(); for (const n of s.nodes) ix.byRel.set(n.rel, n.idx); }
  return ix.byRel;
}
// (0.9.7) The names in lower case, once per comparison, for the search: it
// lowered 400 000 names at every key typed.
function cmpLower(s, ix) {
  if (!ix.lower) ix.lower = s.nodes.map(n => n.name.toLowerCase());
  return ix.lower;
}
// How many files of each kind every folder holds, all the way down. Files
// only: a folder is a place, what differs is what is in it. (0.9.7) One slot
// per folder, not per row: 9.6 MB became a few hundred KB.
function cmpAggregate(s, shown) {
  const nodes = s.nodes;
  const K = CMP_CATS.length;
  const slot = new Int32Array(nodes.length);
  let F = 0;
  for (const n of nodes) slot[n.idx] = n.type === 'folder' ? F++ : -1;
  const per = new Int32Array(Math.max(1, F) * K);
  const root = emptyCounts();
  for (const n of nodes) {
    if (n.type === 'folder' || !shown(n)) continue;
    const k = CMP_CATS.indexOf(cmpOf(n));
    root[CMP_CATS[k]]++;
    for (let p = n.parent; p >= 0; p = nodes[p].parent) per[slot[p] * K + k]++;
  }
  return {
    root,
    counts(i) { const o = {}; const b = slot[i] * K; for (let k = 0; k < K; k++) o[CMP_CATS[k]] = b >= 0 ? per[b + k] : 0; return o; },
  };
}
// (0.9.6) The same, kept until the rows change (_touched) or another
// comparison replaces them: the tree asks for it at every click.
function cmpAggOf(s, showExcluded) {
  const key = showExcluded ? 'x' : 'a';
  const c = s._cmpAgg;
  if (c && c.nodes === s.nodes && c[key]) return c[key];
  if (!c || c.nodes !== s.nodes) s._cmpAgg = { nodes: s.nodes };
  const shown = showExcluded ? () => true : n => n.active !== false;
  return (s._cmpAgg[key] = cmpAggregate(s, shown));
}
// Children of a folder in the order the panels show them: folders first,
// then names in natural order (clip 9 before clip 10). Sorted once per folder.
const CMP_COLL = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
function cmpKids(s, ix, parent) {
  if (!ix.sorted) ix.sorted = new Map();
  let k = ix.sorted.get(parent);
  if (!k) {
    k = (ix.kids.get(parent) || []).slice();
    const nodes = s.nodes;
    k.sort((a, b) => {
      const fa = nodes[a].type === 'folder', fb = nodes[b].type === 'folder';
      return fa === fb ? CMP_COLL.compare(nodes[a].name, nodes[b].name) : (fa ? -1 : 1);
    });
    ix.sorted.set(parent, k);
  }
  return k;
}
// A tree fully opened on a NAS can be hundreds of thousands of rows: past
// this, the window is told the list was cut.
const CMP_TREE_MAX = 150000;

function mergeStats(list) {
  const out = {
    rows: 0, createLeft: 0, createRight: 0, updateLeft: 0, updateRight: 0,
    deleteLeft: 0, deleteRight: 0, moveLeft: 0, moveRight: 0,
    renameLeft: 0, renameRight: 0,
    conflicts: 0, equal: 0, excluded: 0, doNothing: 0,
    bytesLeft: 0, bytesRight: 0, bytesTotal: 0, filesToProcess: 0,
    conflictList: [], renameList: [], catCounts: {},
  };
  for (const s of list) {
    if (!s) continue;
    for (const k of Object.keys(out)) {
      if (typeof out[k] === 'number') out[k] += s[k] || 0;
    }
    out.conflictList.push(...(s.conflictList || []).slice(0, 5));
    out.renameList.push(...(s.renameList || []).slice(0, 25));
    for (const c of Object.keys(s.catCounts || {})) {
      out.catCounts[c] = (out.catCounts[c] || 0) + s.catCounts[c];
    }
  }
  return out;
}

function pairLabel(p) {
  // Redacted FIRST. An sftp:// address with no path made `split('/').pop()`
  // return "user:secret@host", and that label travels into error rows, the
  // report and the body of the phone notification.
  const base = s => {
    const r = redactLocation(s);
    return r.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || r;
  };
  return `${base(p.left)} → ${base(p.right)}`;
}

// Below this many removals, an unattended run that keeps half the files goes ahead.
const UNATTENDED_MIN_REMOVALS = 10;

class MultiSession {
  constructor() {
    this.sessions = [];       // one Session per pair
    this.pairs = [];
    this.stats = null;
    this.comparedAt = 0;
  }

  _pairsOf(job) {
    const pairs = (Array.isArray(job.pairs) && job.pairs.length)
      ? job.pairs
      : [{ left: job.left || '', right: job.right || '' }];
    return pairs.filter(p => (p.left || '').trim() && (p.right || '').trim());
  }

  _split(gidx) {
    if (!Number.isSafeInteger(gidx) || gidx < 0) return { s: null, idx: -1, p: -1 };
    const p = Math.floor(gidx / PAIR_BASE);
    const idx = gidx % PAIR_BASE;
    const s = this.sessions[p];
    // A row index past the end of that pair means the caller is working from a
    // stale grid (a comparison finished in between). Doing nothing is the only
    // safe answer — the alternative is toggling whatever now sits there.
    if (!s || !Array.isArray(s.nodes) || idx >= s.nodes.length) return { s: null, idx: -1, p };
    return { s, idx, p };
  }

  async compare(job, opts) {
    const { onProgress, token, credentials } = opts || {};
    await this.close();
    // A failed or cancelled comparison must not leave yesterday's comparedAt
    // standing — sync() would happily run against half-compared sessions.
    this.comparedAt = 0;
    this.stats = null;
    // (0.9.7) Which comparison the window's row numbers belong to.
    this.gen = (this.gen || 0) + 1;
    this.planKey = planKeyOf(job);
    this.pairs = this._pairsOf(job);
    if (!this.pairs.length) throw new Error('Set at least one folder pair.');
    const offline = offlineVolumesOf(this.pairs);
    if (offline.length) throw offlineError(offline);
    this.sessions = this.pairs.map(() => new Session());
    const multi = this.pairs.length > 1;

    const perPair = [];
    let cancelled = false;
    let scannedBefore = 0, bytesBefore = 0;
    const startedAt = Date.now();
    for (let i = 0; i < this.pairs.length; i++) {
      if (token && token.cancelled) { cancelled = true; break; }
      const pairJob = Object.assign({}, job, {
        left: this.pairs[i].left, right: this.pairs[i].right,
        // A job-level pairId predates multi-pair: shared by every pair, it
        // would make them overwrite each other's session in a shared base
        // folder. Path-derived ids are unambiguous — use them.
        pairId: multi ? null : job.pairId,
        // (0.8.6) The paths this pair had before the user changed them: its
        // history is looked up there when the new paths have none.
        pairWas: this.pairs[i].was || null,
      });
      // Every pair scans from zero, so a per-pair counter falls back to 0 at
      // each one and the ring empties and refills — which reads as a run
      // starting over rather than one making progress. What the window gets is
      // the RUNNING TOTAL across the whole comparison, plus where in the list
      // of pairs we are, so nothing on screen ever goes backwards.
      let lastScanned = 0, lastBytes = 0;
      const res = await this.sessions[i].compare(pairJob, {
        token, credentials,
        onProgress: p => {
          lastScanned = p.scanned || 0;
          lastBytes   = p.bytes || 0;
          if (onProgress) onProgress(Object.assign({}, p, {
            pair: i + 1, pairs: this.pairs.length, pairLabel: pairLabel(this.pairs[i]),
            pairIndex: i,
            scannedTotal: scannedBefore + lastScanned,
            bytesTotal  : bytesBefore + lastBytes,
            elapsedMs   : Date.now() - startedAt,
          }));
        },
      });
      // Carry the pair's own final counts forward, not a derived number: this
      // has to match the last figure the window was shown, or the total jumps
      // at every pair boundary.
      scannedBefore += lastScanned;
      bytesBefore   += lastBytes;
      perPair.push(res);
      if (res.cancelled) cancelled = true;
    }

    this.stats = mergeStats(this.sessions.map(s => s.stats));
    // Same rule as a single pair: a comparison that was interrupted — in the
    // middle of a pair or between two of them — is not a comparison. Stamping
    // it here undid the deliberate reset at the top of this method.
    this.comparedAt = cancelled ? 0 : Date.now();
    this.planJob = cancelled ? null : JSON.parse(JSON.stringify(job));
    return this._result(perPair, cancelled);
  }

  // What compare() and refilter() give the window, from each pair's result.
  _result(perPair, cancelled) {
    const errors = [], lockSeen = new Map();
    let movesFound = 0, dbNote = null;
    perPair.forEach((res, i) => {
      if (!res) return;
      movesFound += res.movesFound || 0;
      if (res.dbNote && !dbNote) dbNote = res.dbNote;
      errors.push(...res.errors.map(e => Object.assign({}, e, { pair: i + 1 })));
      // Two pairs can share a base folder; its lock must be listed once.
      for (const l of res.staleLocks || []) if (!lockSeen.has(l.path)) lockSeen.set(l.path, l);
    });
    return {
      count: this.sessions.reduce((n, s) => n + s.nodes.length, 0),
      stats: this.stats,
      cancelled,
      errors,
      staleLocks: [...lockSeen.values()],
      movesFound,
      dbNote,
      pairs: this.pairs.map((p, i) => ({ ...p, label: pairLabel(p), stats: perPair[i] && perPair[i].stats })),
      left : this.pairs[0].left,
      right: this.pairs[0].right,
    };
  }

  // (1.1.5) A filter that only narrows, applied to the comparison on screen
  // without reading the folders again (an FTP server took minutes for an
  // "exclude *.tmp"). Null when a new comparison is needed: another change
  // than the filter, other folders, or a filter that lets more through, on
  // any pair. The row numbers change, so this is a new comparison for the
  // window (gen) and the plan key follows the job.
  refilter(job) {
    if (!this.comparedAt || !this.sessions || !this.sessions.length || !this.planJob) return null;
    const keep = Object.assign({}, job, { compare: Object.assign({}, job.compare, filterPart(this.planJob.compare)) });
    if (planKeyOf(keep) !== this.planKey) return null;
    if (JSON.stringify(this._pairsOf(job)) !== JSON.stringify(this.pairs)) return null;
    if (!this.sessions.every(s => s.canRefilter(job))) return null;
    const multi = this.pairs.length > 1;
    const perPair = this.sessions.map((s, i) => s.refilter(Object.assign({}, job, {
      left: this.pairs[i].left, right: this.pairs[i].right, pairId: multi ? null : job.pairId,
    })));
    this.gen = (this.gen || 0) + 1;
    this._tree = null;
    this.planKey = planKeyOf(job);
    this.planJob = JSON.parse(JSON.stringify(job));
    this.stats = mergeStats(this.sessions.map(s => s.stats));
    this.comparedAt = Date.now();
    return this._result(perPair, false);
  }

  // One header pseudo-row per pair (only when there are several), followed by
  // that pair's visible rows carrying globalized indices.
  // A scope names ONE pair's folder, so the other pairs drop out entirely —
  // otherwise clicking "Rushes" in the overview would also show a "Rushes"
  // that happens to exist in another pair.
  _inScope(p, view) {
    const sc = view && view.scope;
    return !sc || sc.p === undefined || sc.p === null || sc.p === p;
  }

  rows(offset, limit, view) {
    const multi = this.sessions.length > 1;
    // (0.9.0) Only the window asked for is built; the rest is counted. One
    // object per visible row of every pair, at every scroll step, cost 65 ms
    // a frame at 400 000 rows with "show identical" on.
    const from = offset || 0, to = from + (limit || 200);
    const slice = [];
    let shown = 0, total = 0;
    // (1.2.0) `view.live` (during a run): where the first row in progress is,
    // so the window can follow the work. -1: none.
    // `failed`: the first row that failed, for the error badge.
    let live = -1, failed = -1;
    const going = n => n.rs && (n.rs.p === 'copy' || n.rs.p === 'verify');
    for (let p = 0; p < this.sessions.length; p++) {
      if (!this._inScope(p, view)) continue;
      const s = this.sessions[p];
      const vis = s._visibleIndices(view);
      // A heading with nothing under it says nothing. A pair that is entirely
      // in sync — the ordinary state of a backup that is kept up to date —
      // used to leave its heading behind, so five synchronized pairs produced
      // a list of five rows that looked like work and hid the "nothing to do"
      // message the window has for exactly this case.
      if (!vis.length) continue;
      shown++;
      if (multi) { if (total >= from && total < to) slice.push({ hdr: true, p, vis }); total++; }
      const a = Math.max(0, from - total), b = Math.min(vis.length, to - total);
      for (let k = a; k < b; k++) slice.push({ p, i: vis[k] });
      if (view && view.live) {
        if (live < 0) { const k = vis.findIndex(i => going(s.nodes[i])); if (k >= 0) live = total + k; }
        if (failed < 0) { const k = vis.findIndex(i => s.nodes[i].rs && s.nodes[i].rs.p === 'err'); if (k >= 0) failed = total + k; }
      }
      total += vis.length;
    }
    return {
      total,
      live, failed,
      pairs: this.sessions.length,
      pairsShown: shown,
      rows: slice.map(e => {
        if (e.hdr) {
          const pr = this.pairs[e.p];
          const s = this.sessions[e.p];
          const st = s.stats || {};
          return {
            hdr: true, idx: -1,
            pair: e.p + 1, pairs: this.pairs.length,
            // Ticked while anything at the top of the pair is still included.
            active: s.nodes.some(n => n.parent < 0 && n.active !== false),
            left: pr.left, right: pr.right, label: pairLabel(pr),
            // During a run the count goes down as the files land.
            todo: s.nodes.some(n => n.doneInRun)
              ? e.vis.filter(i => { const n = s.nodes[i]; return n.type === 'file' && n.op !== OP.NONE && n.active && !n.doneInRun; }).length
              : (st.filesToProcess || 0),
          };
        }
        const r = this.sessions[e.p]._row(this.sessions[e.p].nodes[e.i]);
        r.idx = e.p * PAIR_BASE + r.idx;
        if (r.mv != null) r.mv = r.mv;   // rel string, display only
        return r;
      }),
    };
  }

  // Where a row's item actually lives, for "Reveal in Finder". Resolved here
  // rather than in the window: the renderer knows a row index and a relative
  // path, not which pair it belongs to, which side is a server, or how that
  // side spells the name (a Mac stores accents decomposed, a Linux share
  // composed — handing the wrong spelling to the Finder reveals nothing).
  //
  // Returns { ok, path } or { ok:false, error }.
  locate(gidx, side) {
    const { s, idx } = this._split(gidx);
    if (!s || !s.nodes || !s.nodes[idx]) return { ok: false, error: 'That row is no longer there: compare again.' };
    const node = s.nodes[idx];
    const base = side === 'left' ? s.left : s.right;
    if (!base) return { ok: false, error: 'That side is not open.' };

    // A server has no Finder window. Say so rather than doing nothing.
    if (base.kind && base.kind !== 'native') {
      return { ok: false, error: 'That side is on a server, so it cannot be opened in a file window.' };
    }

    const state = side === 'left' ? node.left : node.right;
    if (!state || !state.exists) {
      return { ok: false, error: 'That item does not exist on this side: nothing to reveal.',
               fallback: base.path };
    }
    const rel = (side === 'left' ? node.relL : node.relR) || node.rel;
    return { ok: true, path: base.fs.join(base.path, ...rel.split('/')) };
  }

  _apply(indices, fn) {
    const bySession = new Map();
    for (const g of indices) {
      const { s, idx } = this._split(g);
      if (!s) continue;
      if (!bySession.has(s)) bySession.set(s, []);
      bySession.get(s).push(idx);
    }
    for (const [s, list] of bySession) fn(s, list);
    this.stats = mergeStats(this.sessions.map(s => s.stats));
    return this.stats;
  }

  setDirection(indices, dir) { return this._apply(indices, (s, l) => s.setDirection(l, dir)); }
  setActive(indices, act)    { return this._apply(indices, (s, l) => s.setActive(l, act)); }

  // Everything at the top of pair `p` (global indices): what its heading in
  // the grid or the overview stands for. Excluding these excludes the pair.
  pairItems(p) {
    const s = this.sessions && this.sessions[p];
    if (!s) return { idx: [], active: false };
    const top = s.nodes.filter(n => n.parent < 0);
    return { idx: top.map(n => p * PAIR_BASE + n.idx), active: top.some(n => n.active !== false) };
  }
  toggleActive(indices)      { return this._apply(indices, (s, l) => s.toggleActive(l)); }

  invertAll() {
    for (const s of this.sessions) s.invertAll();
    this.stats = mergeStats(this.sessions.map(s => s.stats));
    return this.stats;
  }

  // Global indices, in the same order as rows() (headers excluded — these are
  // selectable data rows only).
  visibleIndices(view) {
    const out = [];
    for (let p = 0; p < this.sessions.length; p++) {
      if (!this._inScope(p, view)) continue;
      for (const i of this.sessions[p]._visibleIndices(view)) out.push(p * PAIR_BASE + i);
    }
    return out;
  }

  // `open` — [{ p, rel }], the folders unfolded in the panel, pair by pair.
  // `sort` — { key: 'name' | 'items' | 'bytes', dir: 'asc' | 'desc' }.
  overview(view, open, sort) {
    const rows = [];
    let total = 0;
    const opens = open || [];
    for (let p = 0; p < this.sessions.length; p++) {
      const ov = this.sessions[p].overview(view, opens.filter(o => o && o.p === p).map(o => o.rel), sort);
      // The order comes from the pair's own tree — children under the folder
      // they belong to, biggest first at each level. Sorting the merged list
      // again would scatter the children away from their parent, and merging
      // the pairs into one size order hides which pair a root came from.
      ov.rows.forEach((g, i) => {
        g.idx = g.idx >= 0 ? p * PAIR_BASE + g.idx : -1;
        g.pairIdx = p;
        g.pair = p + 1;
        g.pairLabel = pairLabel(this.pairs[p]);
        g.first = i === 0;               // the renderer puts a heading here
        rows.push(g);
      });
      total += ov.totalBytes;
    }
    rows.forEach(g => { g.pct = total > 0 ? Math.round((g.bytes / (total || 1)) * 100) : 0; });
    return { rows, totalBytes: total, pairs: this.sessions.length, identical: rows.length === 0 };
  }

  // ── (0.9.5) The COMPARE view ────────────────────────────────────────────
  // One folder of one pair, both sides, as two panels show it (filo's
  // synchronized browsing, asked for by Manuel López on 27/10/2026). Read
  // only: built from the comparison already in memory, nothing touches a disk
  // or a server. `f` = { cat, diffOnly, search, showExcluded }.
  //   cat      '' | 'onlyL' | 'onlyR' | 'newL' | 'newR' | 'diff' | 'same'
  //   diffOnly keep what differs, and the folders with differences inside
  // A folder stays listed when what is looked for is somewhere inside it.
  browse(p, rel, f) {
    const opts = f || {};
    const pi = Number.isSafeInteger(p) && this.sessions[p] ? p : 0;
    const s = this.sessions[pi];
    const pr = this.pairs[pi];
    const empty = { ok: false, pairs: this.sessions.length, p: pi, rel: '', items: [], totals: emptyCounts() };
    if (!s || !Array.isArray(s.nodes) || !pr) return empty;
    const ix = cmpIndex(s);
    const want = String(rel || '').replace(/^\/+|\/+$/g, '');
    const at = want ? cmpByRel(s, ix).get(want) : -1;
    // A folder that is not in this comparison (renamed since, mistyped):
    // back to the root rather than an empty view that explains nothing.
    const here = at === undefined || (at >= 0 && s.nodes[at].type !== 'folder') ? -1 : at;
    const cur = here >= 0 ? s.nodes[here] : null;
    const shown = n => opts.showExcluded || n.active !== false;
    const agg = cmpAggOf(s, !!opts.showExcluded);
    const search = String(opts.search || '').trim().toLowerCase();
    const cat = CMP_CATS.includes(opts.cat) ? opts.cat : '';
    const items = [];
    for (const i of (ix.kids.get(here) || [])) {
      const n = s.nodes[i];
      if (!shown(n)) continue;
      const c = cmpOf(n);
      const folder = n.type === 'folder';
      const inside = folder ? agg.counts(i) : null;
      if (cat && c !== cat && !(folder && inside[cat] > 0)) continue;
      if (opts.diffOnly && c === 'same' && !(folder && cmpDiffers(inside))) continue;
      if (search && !n.name.toLowerCase().includes(search)) continue;
      items.push({
        idx: pi * PAIR_BASE + i, rel: n.rel,
        name: n.name, type: n.type, cmp: c, active: n.active !== false,
        l: n.left.exists  ? { size: n.left.size,  mtime: n.left.mtime  } : null,
        r: n.right.exists ? { size: n.right.size, mtime: n.right.mtime } : null,
        inside: folder ? inside : null,
      });
    }
    const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    items.sort((a, b) => ((a.type === 'folder') === (b.type === 'folder') ? coll.compare(a.name, b.name) : (a.type === 'folder' ? -1 : 1)));
    const curRel = cur ? cur.rel : '';
    const join = (base, r) => (r ? String(base).replace(/[\\/]+$/, '') + '/' + r : String(base));
    return {
      ok: true,
      pairs: this.sessions.length, p: pi,
      labels: this.pairs.map(x => pairLabel(x)),
      rel: curRel,
      parent: cur ? (cur.parent >= 0 ? s.nodes[cur.parent].rel : '') : null,
      left : { exists: cur ? !!cur.left.exists  : true, path: join(redactLocation(pr.left),  cur ? (cur.relL || cur.rel) : '') },
      right: { exists: cur ? !!cur.right.exists : true, path: join(redactLocation(pr.right), cur ? (cur.relR || cur.rel) : '') },
      items,
      // What the chips count: every file of every pair.
      totals: this.sessions.reduce((t, x) => addCounts(t, cmpAggOf(x, !!opts.showExcluded).root), emptyCounts()),
    };
  }

  // (0.9.6) The COMPARE tree. Manuel López: "expand and collapse folders while
  // keeping the overall structure visible", as Beyond Compare does. Both
  // sides on the same rows (a row missing on one side is blank there).
  // f: { view: 'all' | 'equal' | 'diff', cat, search, showExcluded }. Read
  // from the comparison in memory, like browse.
  //
  // (0.9.7) The engine keeps which folders are open, and the flattened list:
  // the window gets a skeleton of a few bytes per row (enough to select,
  // move with the keyboard and offer the copy) and asks for the details of
  // the rows it draws (cmpRows). Every click used to send the whole list
  // back: 10 to 30 MB and up to 0.8 s per click on a large NAS.
  // ops: { toggle: { idx, on }, expandDiff, collapse, reveal: rel }.
  cmpTree(p, ops, f) {
    const opts = f || {};
    const o = ops && typeof ops === 'object' && !Array.isArray(ops) ? ops : {};
    const pi = Number.isSafeInteger(p) && this.sessions[p] ? p : 0;
    const s = this.sessions[pi];
    const pr = this.pairs[pi];
    if (!s || !Array.isArray(s.nodes) || !pr) return { ok: false, pairs: this.sessions.length, p: pi, count: 0, totals: emptyCounts() };
    const nodes = s.nodes;
    const ix = cmpIndex(s);
    const showEx = !!opts.showExcluded;
    const shown = n => showEx || n.active !== false;
    const agg = cmpAggOf(s, showEx);
    const view = opts.view === 'equal' || opts.view === 'diff' ? opts.view : 'all';
    const cat = CMP_CATS.includes(opts.cat) ? opts.cat : '';
    const search = String(opts.search || '').trim().toLowerCase();
    const st = this._treeState(pi, search);
    if (o.collapse) { st.open.clear(); st.shut.clear(); st.shutAll = true; }
    if (o.expandDiff) { for (const r of this.cmpDiffFolders(pi, opts)) { st.open.add(r); st.shut.delete(r); } st.shutAll = false; }
    if (o.toggle) {
      const t = this._split(Number(o.toggle.idx));
      if (t.s === s && nodes[t.idx].type === 'folder') {
        const rel = nodes[t.idx].rel;
        if (o.toggle.on) { st.open.add(rel); st.shut.delete(rel); } else { st.open.delete(rel); st.shut.add(rel); }
      }
    }
    let revealIdx = -1;
    if (typeof o.reveal === 'string' && o.reveal) {
      const at = cmpByRel(s, ix).get(o.reveal);
      if (at != null) {
        revealIdx = at;
        for (let a = at; a >= 0; a = nodes[a].parent) if (nodes[a].type === 'folder') { st.open.add(nodes[a].rel); st.shut.delete(nodes[a].rel); }
      }
    }
    // A search shows what matches, and opens the folders on the way to it
    // (unless closed by hand since).
    let match = null, anc = null;
    if (search) {
      const lower = cmpLower(s, ix);
      match = new Uint8Array(nodes.length); anc = new Uint8Array(nodes.length);
      for (const n of nodes) {
        if (!shown(n) || !lower[n.idx].includes(search)) continue;
        match[n.idx] = 1;
        for (let a = n.parent; a != null && a >= 0 && !anc[a]; a = nodes[a].parent) anc[a] = 1;
      }
    }
    const filesIn = c => c.onlyL + c.onlyR + c.newL + c.newR + c.diff + c.same;
    const keep = (n, c, inside) => {
      const folder = n.type === 'folder';
      if (cat && (folder ? !(c === cat || inside[cat] > 0) : c !== cat)) return false;
      if (view === 'diff' && (folder ? !(c !== 'same' || cmpDiffers(inside)) : c === 'same')) return false;
      if (view === 'equal' && (folder ? !(c === 'same' && (inside.same > 0 || !filesIn(inside))) : c !== 'same')) return false;
      return true;
    };
    const list = [], depths = [], bits = [], cmps = [];
    let truncated = false;
    const walk = (parent, depth, under) => {
      for (const i of cmpKids(s, ix, parent)) {
        if (list.length >= CMP_TREE_MAX) { truncated = true; return; }
        const n = nodes[i];
        if (!shown(n)) continue;
        if (match && !under && !match[i] && !anc[i]) continue;
        const folder = n.type === 'folder';
        const c = cmpOf(n);
        const inside = folder ? agg.counts(i) : null;
        if (!keep(n, c, inside)) continue;
        const auto = !!(anc && !under && anc[i]) && !st.shutAll && !st.shut.has(n.rel);
        const opened = folder && (st.open.has(n.rel) || auto);
        const L = !!n.left.exists, R = !!n.right.exists;
        // What a copy could carry each way (the menu offers a side only then).
        const sendR = L && (folder ? (!R || !!(inside.onlyL || inside.newL || inside.diff)) : (c === 'onlyL' || c === 'newL' || c === 'diff'));
        const sendL = R && (folder ? (!L || !!(inside.onlyR || inside.newR || inside.diff)) : (c === 'onlyR' || c === 'newR' || c === 'diff'));
        list.push(i); depths.push(depth); cmps.push(CMP_CATS.indexOf(c));
        bits.push((folder ? 1 : 0) | (opened ? 2 : 0) | (folder && (ix.kids.get(i) || []).length ? 4 : 0) |
          (L ? 8 : 0) | (R ? 16 : 0) | (n.active !== false ? 32 : 0) | (sendR ? 64 : 0) | (sendL ? 128 : 0));
        if (opened) walk(i, depth + 1, under || !!(match && match[i]));
      }
    };
    walk(-1, 0, false);
    const id = (this._treeSeq = (this._treeSeq || 0) + 1);
    this._tree = { id, pi, s, list: Int32Array.from(list), depths: Uint16Array.from(depths), opts };
    const join = (base, r) => (r ? String(base).replace(/[\\/]+$/, '') + '/' + r : String(base));
    return {
      ok: true, id, gen: this.gen, pairs: this.sessions.length, p: pi,
      labels: this.pairs.map(x => pairLabel(x)),
      left : { path: join(redactLocation(pr.left), '') },
      right: { path: join(redactLocation(pr.right), '') },
      count: list.length, truncated,
      at: revealIdx >= 0 ? list.indexOf(revealIdx) : -1,
      skel: {
        idx: Float64Array.from(list, i => pi * PAIR_BASE + i),
        depth: Uint16Array.from(depths), bits: Uint8Array.from(bits), cmp: Uint8Array.from(cmps),
      },
      totals: this.sessions.reduce((t, x) => addCounts(t, cmpAggOf(x, showEx).root), emptyCounts()),
      // (0.9.7) The footers count the pair on screen, not every pair.
      pairTotals: Object.assign({}, cmpAggOf(s, showEx).root),
    };
  }

  // Which folders are open, per pair, for the comparison in memory. A new
  // comparison starts closed; a new search forgets the folders closed by hand.
  _treeState(pi, search) {
    if (!this._tState || this._tState.gen !== this.gen) this._tState = { gen: this.gen, pairs: new Map() };
    let st = this._tState.pairs.get(pi);
    if (!st) { st = { open: new Set(), shut: new Set(), shutAll: false, search: '' }; this._tState.pairs.set(pi, st); }
    if (st.search !== search) { st.search = search; st.shut.clear(); st.shutAll = false; }
    return st;
  }

  // (0.9.7) The details of the rows the window draws, from the last tree.
  cmpRows(id, start, count) {
    const t = this._tree;
    if (!t || t.id !== id || this.sessions[t.pi] !== t.s) return { stale: true };
    const s = t.s, nodes = s.nodes, ix = cmpIndex(s);
    const agg = cmpAggOf(s, !!t.opts.showExcluded);
    const from = Math.max(0, Number(start) || 0);
    const to = Math.min(t.list.length, from + Math.max(0, Math.min(2000, Number(count) || 0)));
    const rows = [];
    for (let k = from; k < to; k++) {
      const i = t.list[k];
      const n = nodes[i];
      const folder = n.type === 'folder';
      rows.push({
        pos: k, idx: t.pi * PAIR_BASE + i, rel: n.rel, name: n.name, type: n.type, depth: t.depths[k],
        cmp: cmpOf(n), active: n.active !== false,
        kids: folder && (ix.kids.get(i) || []).length > 0,
        l: n.left.exists  ? { size: n.left.size,  mtime: n.left.mtime  } : null,
        r: n.right.exists ? { size: n.right.size, mtime: n.right.mtime } : null,
        inside: folder ? agg.counts(i) : null,
      });
    }
    return { id, rows };
  }

  // (0.9.6) "Expand differences": every folder present on both sides with
  // something different inside. A folder on one side only stays closed: all
  // of it differs, its own line says so, and opening a 30 000-clip folder of
  // rushes nobody asked to see would bury the rest.
  cmpDiffFolders(p, f) {
    const opts = f || {};
    const pi = Number.isSafeInteger(p) && this.sessions[p] ? p : 0;
    const s = this.sessions[pi];
    if (!s || !Array.isArray(s.nodes)) return [];
    const agg = cmpAggOf(s, !!opts.showExcluded);
    const out = [];
    for (const n of s.nodes) {
      if (n.type !== 'folder' || !n.left.exists || !n.right.exists) continue;
      if (!opts.showExcluded && n.active === false) continue;
      if (cmpDiffers(agg.counts(n.idx))) out.push(n.rel);
    }
    return out;
  }

  // Same check as Session.preflight, across every pair, before anything runs.
  async preflight(job, opts) {
    const out = [];
    const only = (opts && opts._only) || null;
    for (let p = 0; p < this.sessions.length; p++) {
      if (only && p !== only.p) continue;    // (0.9.5) a copy checks its own pair
      const pairJob = Object.assign({}, job, {
        left: this.pairs[p].left, right: this.pairs[p].right,
      });
      const w = await this.sessions[p].preflight(pairJob, opts);
      for (const x of w) {
        out.push(Object.assign({}, x, {
          pair: p + 1,
          label: this.sessions.length > 1 ? pairLabel(this.pairs[p]) : '',
        }));
      }
    }
    return out;
  }

  // Whether the plan in memory may run with nobody watching (a run started
  // from Companion). Refused when, on one side of one pair, it removes more
  // than half of the files the filters keep there, and at least ten. Judged
  // per pair: a pair being emptied is not hidden by a large one
  // that has nothing to do. Returns why, or ''.
  unattendedRefusal() {
    if (!this.comparedAt) return 'The comparison did not finish.';
    for (let p = 0; p < this.sessions.length; p++) {
      const pairName = this.sessions.length > 1 ? ` in ${pairLabel(this.pairs[p])}` : '';
      for (const side of ['left', 'right']) {
        const del = side === 'left' ? OP.DELETE_LEFT : OP.DELETE_RIGHT;
        let files = 0, removed = 0;
        for (const n of this.sessions[p].nodes) {
          if (n.type === 'folder' || n.active === false || !n[side].exists) continue;
          files++;
          if (n.op === del) removed++;
        }
        if (removed >= UNATTENDED_MIN_REMOVALS && removed > files / 2) {
          return `It would remove ${removed} of the ${files} files on the ${side === 'left' ? 'source' : 'destination'} side${pairName}. ` +
            'Check the folders in syncto: a run started from Companion never removes more than half.';
        }
      }
    }
    return '';
  }

  // (0.9.5) "Copy to destination / source" from the COMPARE panels, on the
  // rows picked there (global indices, one pair). With `dryRun`, only says
  // what it would do, for the window to ask before replacing anything. The
  // run itself is a normal synchronization in which every other row does
  // nothing: same checks, locks, read-back, trash or revisions, report.
  async copyItems(job, sel, to, opts) {
    const { dryRun } = opts || {};
    if (to !== 'left' && to !== 'right') throw new Error('Copy to which side?');
    if (!this.comparedAt) throw new Error('Run a comparison first.');
    this._sameAsCompared(job);
    // (0.9.7) The rows were picked in one comparison: a comparison run since
    // (the dialog stays open while the user decides) gave the same numbers
    // to other files, and the copy replaced a file nobody had picked.
    const want = Array.isArray(sel) ? { idx: sel } : (sel || {});
    if (want.gen != null && want.gen !== this.gen) {
      throw new Error('The folders were compared again since these items were picked. Pick them again.');
    }
    // Held for the whole copy, whatever happens to this.sessions meanwhile.
    const sessions = this.sessions;
    let s = null, p = -1;
    const local = [];
    for (const g of new Set((want.idx || []).map(Number))) {
      const r = this._split(g);
      if (!r.s) continue;
      if (s && r.s !== s) throw new Error('Copy the items of one folder pair at a time.');
      s = r.s; p = r.p; local.push(r.idx);
    }
    if (!s) throw new Error('These items are no longer in the comparison. Compare again.');
    const plan = s.planCopy(local, to);
    plan.sync = job.sync || {};
    const counts = () => ({
      to, files: plan.files, folders: plan.folders, bytes: plan.bytes, overwrite: plan.overwrite,
      newer: plan.newer, excluded: plan.excluded, unsure: plan.unsure, changedBoth: plan.changedBoth,
      renames: plan.renames,
    });
    const saved = sessions.map(x => x._copyBegin(x === s ? plan : null));
    let applied = null, renamed = null, ran = false;
    try {
      // Windows-safe renames this copy would do first (only on its own rows).
      plan.renames = plannedRenames(s.nodes).length;
      if (dryRun) {
        // What the run would refuse, and where a replaced file has no trash
        // to go to: said in the window before anything is copied.
        const out = counts();
        if (plan.ops.size) {
          const w = await this.preflight(Object.assign({}, job, { compareOnly: false }), { trashItem: (opts || {}).trashItem, _only: { p } });
          const block = w.find(x => !x.notice);
          if (block) out.blocked = block.message;
          out.noTrash = w.filter(x => x.noTrash).map(x => x.path);
        }
        return out;
      }
      if (!plan.ops.size) return Object.assign(counts(), { nothing: true });
      const runJob = Object.assign({}, job, { compareOnly: false });
      ran = true;
      const res = await this.sync(runJob, Object.assign({}, opts, {
        _only: { p, bytes: plan.bytes, files: plan.files + plan.folders, onApplied: (a, r) => { applied = a; renamed = r; } },
      }));
      return Object.assign(res, { copy: counts() });
    } finally {
      // (0.9.7) A dry run changed nothing: the operations go back as they
      // were, and the caches built for the panels and the grid stay good.
      sessions.forEach((x, i) => {
        if (ran && x === s) x._copyEnd(saved[i], plan, applied, renamed);
        else x._copyRestore(saved[i]);
      });
      if (this.sessions === sessions) this.stats = mergeStats(sessions.map(x => x.stats));
    }
  }

  // The plan in memory belongs to the folders and settings that were compared.
  _sameAsCompared(job) {
    const wanted = this._pairsOf(job);
    const same = wanted.length === this.pairs.length &&
      wanted.every((p, i) => p.left === this.pairs[i].left && p.right === this.pairs[i].right);
    if (!same) throw new Error('The folders changed since the last comparison. Compare again before synchronizing.');
    if (planKeyOf(job) !== this.planKey) {
      throw new Error('The mode or a comparison setting changed since the last comparison. Compare again before synchronizing.');
    }
  }

  async sync(job, opts) {
    // (0.9.5) A job in COMPARE mode never writes: refused here too, whatever the window did.
    if (job && job.compareOnly) throw new Error('This job is in COMPARE mode: it compares, it never synchronizes. Choose a synchronization mode first.');
    const { onProgress, token, trashItem } = opts || {};
    // (0.9.5) A copy from the COMPARE panels: one pair, its own plan.
    const only = (opts && opts._only) || null;
    if (!this.comparedAt) throw new Error('Run a comparison first.');

    // The plan in memory belongs to the folders that were COMPARED. Nothing
    // used to check that they were still the folders on screen: swapping the
    // two sides, editing a path or loading another job left the grid and the
    // confirmation dialog showing the new folders while the engine replayed
    // the old plan — the classic way to mirror A over B when you meant B over A.
    const wanted = this._pairsOf(job);
    const same = wanted.length === this.pairs.length &&
      wanted.every((p, i) => p.left === this.pairs[i].left && p.right === this.pairs[i].right);
    if (!same) {
      throw new Error('The folders changed since the last comparison. Compare again before synchronizing.');
    }
    if (planKeyOf(job) !== this.planKey) {
      throw new Error('The mode or a comparison setting changed since the last comparison. Compare again before synchronizing.');
    }

    // Before the locks, not after: acquireAll creates a base folder that does
    // not exist yet, which would make a missing drive look like an empty one
    // from the next comparison on.
    const blocking = (await this.preflight(job, opts)).filter(w => !w.notice);
    if (blocking.length) {
      const b = blocking[0];
      throw new Error((b.label ? `[${b.label}] ` : '') + b.message);
    }

    const startedAt = Date.now();
    const multi = this.sessions.length > 1;
    // Lock every folder this run will write to, before touching anything.
    // Another machine synchronizing the same folders waits (or we wait for it).
    let locks = null;
    let lockLost = null;
    if (job.sync.lockFolders !== false) {
      const folders = [];
      // A folder the comparison found absent may be created when it is locked
      // (a first backup into a new folder on a NAS). One that was there at
      // comparison time and is gone now may NOT: it means the drive went away.
      const creatable = new Set();
      for (const s of this.sessions) {
        if (only && s !== this.sessions[only.p]) continue;   // (0.9.5) a copy locks its own pair
        folders.push(s.left, s.right);
        for (const e of (s.errors || [])) {
          if (!e.missingRoot) continue;
          const side = e.missingRoot === 'left' ? s.left : s.right;
          if (side && side.path) creatable.add(side.path);
        }
      }
      // The window showed NOTHING between pressing Synchronize and the first
      // file: a normal acquisition emits no status at all, and on a server each
      // folder is a handful of round trips on one serialized connection. A run
      // that was merely slow looked frozen — and a run that was stuck looked
      // identical to one that was working.
      if (onProgress) onProgress({ phase: 'lock', current: 'Locking the folders…', waiting: true });
      locks = await acquireAll(folders, {
        token,
        // Which of these folders may be created if they are not there. Only
        // the ones the comparison already reported missing: anything else
        // disappeared since, and re-creating it means writing to the wrong
        // place (typically the startup disk, under an empty mount point).
        mayCreate: creatable,
        onFolder: (p, i, n) => {
          if (onProgress) onProgress({
            phase: 'lock', waiting: true,
            current: `Locking folder ${i + 1} of ${n}…`,
          });
        },
        // Losing a lock mid-run means another machine now owns that folder and
        // may already be writing to it. Stopping is the only safe answer: two
        // engines renaming the same .syncto_tmp is how files get shredded.
        onLost: reason => {
          lockLost = lockLost || reason;
          if (token) token.cancelled = true;
        },
        onStatus: st => onProgress && onProgress({
          phase: 'lock', current: st.takingOver
            ? `Taking over an abandoned lock from ${st.holder}…`
            : `Waiting for ${st.holder}${st.secondsLeft != null ? `: ${st.secondsLeft}s` : ''}`,
          waiting: true, holder: st.holder, secondsLeft: st.secondsLeft,
        }),
      });
    }
    try {

    // Grand totals first, so the progress ring covers the whole job.
    // (0.8.8) An ESTIMATE per pair (every byte written then read back), each
    // replaced by the pair's own plan as soon as it starts, then by what it
    // really did once it ends. A fixed "× 2" left the TOTAL ring at 50 % on a
    // server with the read-back off; the estimate is the most a pair can do,
    // so replacing it can only make the ring go forward, never back.
    const verifyFactor = 2;
    const estBytes = this.sessions.map((s, i) => only ? (i === only.p ? only.bytes * verifyFactor : 0) : ((s.stats || {}).bytesTotal || 0) * verifyFactor);
    const estFiles = this.sessions.map(() => null);
    const estItems = this.sessions.map((s, i) => only ? (i === only.p ? only.files : 0) : (s.stats || {}).filesToProcess || 0);
    const sum = a => a.reduce((t, v) => t + (v || 0), 0);
    let bytesTotal = sum(estBytes);
    let filesTotal = sum(estItems);

    const perPair = [];
    let doneBytes = 0, doneFiles = 0, doneItems = 0, cancelled = false;
    const counters = { files: 0, bytes: 0, deleted: 0, folders: 0, moved: 0, renamed: 0, errors: 0, failed: 0, dated: 0 };
    let verified = 0, serverChecked = 0, notReadBack = 0, checkSkipped = false;
    const allErrors = [], allNotes = [], checksumFiles = [];
    const dbSaved = [];
    const reportPairs = [];   // what each pair did, file by file (the exportable report)

    // (0.9.0) A pair that stopped was reported as "Completed with 1 error":
    // the flag never left the pair. With "Continue on error" off the next
    // pairs are not started either ("nothing after this point").
    let stopped = false, stopReason = null;
    for (let p = 0; p < this.sessions.length; p++) {
      if (only && p !== only.p) continue;
      if (token && token.cancelled) { cancelled = true; break; }
      if (stopped && job.sync.ignoreErrors === false) break;
      // SKIP CHECK skips the read-back of the pair being checked, not the
      // read-back of the pairs still to come.
      if (token) token.skipCheck = false;
      const pr = this.pairs[p];
      const pairJob = Object.assign({}, job, {
        left: pr.left, right: pr.right,
        pairId: multi ? null : job.pairId,   // same rule as compare()
        pairWas: pr.was || null,
      });
      let res;
      let lastFiles = 0, lastItems = 0, lastBytes = 0;
      try {
        res = await this.sessions[p].sync(pairJob, {
          token, trashItem, platform: (opts || {}).platform,
          lockLost: () => !!lockLost,
          onApplied: only ? only.onApplied : undefined,
          onlyCopy: !!only,
          onProgress: prog => {
            if (prog.phase === 'sync' && prog.bytesTotal != null) {
              estBytes[p] = prog.bytesTotal; bytesTotal = sum(estBytes);
            }
            if (prog.phase === 'sync' && prog.filesTotal != null) {
              estFiles[p] = prog.filesTotal;
              filesTotal = sum(estFiles.map((f, i) => f != null ? f : estItems[i]));
            }
            if (prog.phase === 'sync' && prog.itemsTotal != null) estItems[p] = prog.itemsTotal;
            if (prog.phase === 'sync') {
              lastFiles = prog.filesDone || 0; lastItems = prog.itemsDone || 0; lastBytes = prog.bytesDone || 0;
            }
            if (onProgress) onProgress(Object.assign({}, prog, {
              pair: p + 1, pairs: this.pairs.length, pairLabel: pairLabel(pr),
              bytesDone: doneBytes + (prog.bytesDone || 0),
              bytesTotal,
              filesDone: doneFiles + (prog.filesDone || 0),
              filesTotal,
              itemsDone: doneItems + (prog.itemsDone || 0),
              itemsTotal: sum(estItems),
            }));
          },
        });
      } catch (err) {
        // One pair failing must not throw away what the pairs BEFORE it just
        // did — their copies are on disk and belong in the report. Record the
        // failure and move on to the next pair, like FreeFileSync.
        if (/cancelled/i.test(err.message || '')) { cancelled = true; break; }
        counters.errors++;
        allErrors.push({ rel: multi ? `[${pairLabel(pr)}]` : '', message: err.message || String(err) });
        // (0.8.8) A pair that failed as a whole counts for what it did, so the
        // ring still ends at 100 % (it stopped at 63 %).
        doneBytes += lastBytes; doneFiles += lastFiles; doneItems += lastItems;
        estBytes[p] = lastBytes; estFiles[p] = lastFiles; estItems[p] = lastItems;
        bytesTotal = sum(estBytes);
        filesTotal = sum(estFiles.map((f, i) => f != null ? f : estItems[i]));
        continue;
      }
      perPair.push(res);
      // (0.8.6) The window drops a pair's former paths once its history lives
      // under the new ones — that is, once this run wrote the database.
      if (res.dbStamp) dbSaved.push({ left: pr.left, right: pr.right });
      // The progress offset counts WORK bytes (a secure copy reads everything
      // back: 2× the data), same unit as bytesTotal above — mixing in plain
      // copied bytes made the ring jump backwards between pairs.
      const pairWork = res.counters.workBytes != null ? res.counters.workBytes : (res.counters.bytes || 0);
      doneBytes += pairWork;
      // (0.8.8) What the pair really did becomes its share of the total, so
      // the ring ends at 100 % even when files failed or were not read back.
      estBytes[p] = pairWork; bytesTotal = sum(estBytes);
      // Counted the way the pair counted them while it ran: the file counter
      // used to change units at each new pair and go backwards.
      doneFiles += lastFiles;
      doneItems += lastItems;
      estFiles[p] = lastFiles; estItems[p] = lastItems;
      filesTotal = sum(estFiles.map((f, i) => f != null ? f : estItems[i]));
      // res.counters.errors already counts this pair's errors — adding
      // res.errors.length again would double every one of them.
      for (const k of Object.keys(counters)) counters[k] += res.counters[k] || 0;
      verified += res.verified || 0;
      serverChecked += res.serverChecked || 0;
      notReadBack += res.notReadBack || 0;
      checkSkipped = checkSkipped || !!res.checkSkipped;
      allErrors.push(...res.errors.map(e => Object.assign({}, e, {
        rel: multi ? `[${pairLabel(pr)}] ${e.rel}` : e.rel,
      })));
      allNotes.push(...res.notes.map(n => multi ? `[${pairLabel(pr)}] ${n}` : n));
      checksumFiles.push(...(res.checksumFiles || []));
      if (res.report) reportPairs.push(Object.assign({ left: redactLocation(pr.left), right: redactLocation(pr.right) }, res.report));
      cancelled = cancelled || res.cancelled;
      if (res.stopped && !stopped) { stopped = true; stopReason = res.stopReason || 'error'; }
    }
    const endedAt = Date.now();
    // (0.8.8) One last event with the final figures: after a pair that failed
    // as a whole there was none, and the strip kept the earlier total (63 %).
    if (onProgress && this.sessions.length) {
      onProgress({
        phase: 'sync', pass: 'cleanup', way: '', current: '',
        pair: this.sessions.length, pairs: this.pairs.length,
        bytesDone: doneBytes, bytesTotal: Math.max(bytesTotal, doneBytes),
        filesDone: doneFiles, filesTotal: Math.max(filesTotal, doneFiles),
        itemsDone: doneItems, itemsTotal: Math.max(sum(estItems), doneItems),
        deleted: counters.deleted, errors: counters.errors,
        bytesPerSec: 0, etaSec: 0, paused: false,
      });
    }


    if (lockLost) {
      const msg = `The folder lock was lost during the run (${lockLost}): another machine took over, ` +
        `so syncto stopped to avoid two engines writing the same files. Nothing after that point was done.`;
      allNotes.push(msg);
      allErrors.push({ rel: '.syncto.lock', message: msg });
      counters.errors++;
    } else if (locks && locks.hiccups) {
      // The run survived the network dropping out. Said as a note, because a
      // run that finished correctly is not an error — but a share that stops
      // answering for half a minute is worth knowing about before it stops
      // answering for two.
      const h = locks.hiccups();
      if (h.count) {
        allNotes.push(`The network stopped answering ${h.count} time${h.count > 1 ? 's' : ''} ` +
          `during the run (longest ${Math.round(h.worstMs / 1000)} s). The run rode it out: ` +
          `a folder is only given up after ${Math.round(DETECT_ABANDONED_MS / 1000)} s of complete silence.`);
      }
    }

    return {
      counters,
      verified,
      notReadBack,
      checkSkipped,
      serverChecked,
      errors: allErrors,
      notes : allNotes,
      cancelled,
      stopped, stopReason,
      lockLost,
      startedAt, endedAt,
      durationMs: endedAt - startedAt,
      checksumFiles,
      locked: locks ? locks.count : 0,
      pairsDone: perPair.length, pairsTotal: this.pairs.length,
      dbSaved,
      report: { pairs: reportPairs },
    };
    } finally {
      // The last thing a run does, and it talks to the server. Announced, so a
      // window that sits at 100% is at least saying what it is waiting for.
      if (locks) {
        if (onProgress) onProgress({ phase: 'sync', pass: 'cleanup', current: 'Releasing the folder locks…' });
        await locks.release();
      }
    }
  }

  async close() {
    for (const s of this.sessions) { try { await s.close(); } catch (_) {} }
    this.sessions = [];
  }
}

// ── Verification of an existing folder ─────────────────────────────────────
// Reads back the checksum list of a folder and re-hashes every file it lists:
// syncto-checksums.xxh64, or the .txt an older version wrote.
async function verifyFolder(pool, phrase, opts) {
  const { onProgress, token, credentials } = opts || {};
  const loc = parseLocation(phrase, credentials);
  const { fs: fsx, path: root } = await pool.open(loc);

  let text = await readText(fsx, fsx.join(root, CHECKSUM_FILE));
  if (text == null) text = await readText(fsx, fsx.join(root, OLD_CHECKSUM_FILE));
  if (text == null) throw new Error(`No ${CHECKSUM_FILE} found in this folder.`);

  const { algo, entries } = parseChecksumList(text);
  if (!entries.length) throw new Error('The checksum list is empty.');

  const results = [];
  let done = 0, okCount = 0, badCount = 0, missingCount = 0;
  for (const e of entries) {
    if (token && token.cancelled) break;
    // The list is a file INSIDE the folder being checked — written by the
    // other side of a previous run, or by anyone who can write there. An entry
    // naming '../../…' would have syncto read a file nobody pointed it at.
    if (!isSafeRel(e.rel)) {
      badCount++; results.push({ rel: e.rel, status: 'error', error: 'This entry points outside the folder.' });
      done++; continue;
    }
    const p = fsx.join(root, ...e.rel.split('/'));
    const st = await fsx.stat(p);
    if (!st) { missingCount++; results.push({ rel: e.rel, status: 'missing' }); done++; continue; }
    try {
      const hasher = await createHasher(algo || 'xxh64');
      const got = await hashStream(fsx, p, hasher, null, token);
      if (got === e.hash) { okCount++; results.push({ rel: e.rel, status: 'ok' }); }
      else { badCount++; results.push({ rel: e.rel, status: 'mismatch', expected: e.hash, got }); }
    } catch (err) {
      // Cancelling is not a verdict on the file. hashStream rejects with
      // 'cancelled' when the token is set mid-file, and counting that as a
      // mismatch put a red row against a file that is byte-perfect.
      if (/cancelled/i.test(err.message || '')) break;
      badCount++; results.push({ rel: e.rel, status: 'error', error: err.message });
    }
    done++;
    if (onProgress && done % 5 === 0) {
      onProgress({ done, total: entries.length, current: e.rel, verified: okCount, mismatched: badCount, missing: missingCount });
    }
  }
  if (onProgress) onProgress({ done, total: entries.length, current: '', verified: okCount, mismatched: badCount, missing: missingCount });
  // Field names deliberately avoid "ok": the IPC layer wraps this in { ok: true }.
  return { algo, total: entries.length, verified: okCount, mismatched: badCount, missing: missingCount, results };
}

// ── Small text helpers that work on any backend ────────────────────────────
// (0.9.0) Not through a link planted under the list's name (see safewrite.js).
async function writeText(fsx, p, content) {
  await clearLink(fsx, p);
  return new Promise((resolve, reject) => {
    const ws = fsx.createWriteStream(p);
    ws.on('error', reject);
    ws.on('finish', resolve);
    ws.end(Buffer.from(content, 'utf8'));
  });
}

// (0.8.8) A checksum list sits in a synchronized folder, so it comes from
// whoever writes there: read up to a size no real list reaches (400 000 files
// make about 40 MB), not to whatever the file says.
const MAX_TEXT_BYTES = 128 * 1024 * 1024;

async function readText(fsx, p) {
  const st = await fsx.stat(p);
  if (!st || st.type !== 'file') return null;
  if (st.size > MAX_TEXT_BYTES) throw new Error(`${p} is larger than ${MAX_TEXT_BYTES / 1048576} MB: not a checksum list.`);
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    const rs = fsx.createReadStream(p);
    rs.on('data', c => {
      total += c.length;
      if (total > MAX_TEXT_BYTES) { rs.destroy(); reject(new Error(`${p} grew past ${MAX_TEXT_BYTES / 1048576} MB while being read.`)); return; }
      chunks.push(c);
    });
    rs.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    rs.on('error', reject);
  });
}

// ── Clearing a lock a previous run left behind ────────────────────────────
// Deliberately separate from the comparison that found them. Finding one costs
// a stat; removing one has to earn the right, and that can mean watching the
// file for twelve seconds to be sure nobody is still feeding it.
async function clearStaleLocks(job, items, opts) {
  const { onStatus, token, credentials } = opts || {};
  const pool = new FsPool();
  const results = [];
  try {
    // The folders this job actually names, each opened through its own
    // location. Two things used to go wrong when the window's `folder` string
    // was re-parsed instead: a server folder ("/export") does not look like an
    // sftp:// URL, so a lock seen on the SERVER was cleared through the LOCAL
    // filesystem; and any folder at all could be named, because the string
    // came from the window. A lock is now only ever removed in a folder this
    // job synchronizes, on the side it belongs to.
    const bases = [];
    // Same reading of a job as the rest of the engine: `pairs` when it holds
    // real folders, the job's own left/right otherwise — a saved job can carry
    // an empty pair row, and that must not leave the list of folders empty.
    const listed = ((job && job.pairs) || []).filter(p => p && (p.left || '').trim() && (p.right || '').trim());
    const jobPairs = listed.length ? listed
      : [{ left: (job && job.left) || '', right: (job && job.right) || '' }];
    for (const p of jobPairs) {
      for (const which of ['left', 'right']) {
        const phrase = p && p[which];
        if (!phrase) continue;
        try {
          const side = await pool.open(parseLocation(phrase, credentials));
          bases.push({ fs: side.fs, path: side.path });
        } catch (_) { /* a folder we cannot open holds no lock we can clear */ }
      }
    }

    for (const item of items || []) {
      if (!item || !item.path || !item.folder) continue;
      const base = bases.find(b => b.path === item.folder);
      if (!base || !isLockFileName(item.name)) {
        results.push({ path: item.path, status: 'failed',
                       error: 'That is not a lock file in a folder of this job.' });
        continue;
      }
      const fsx = base.fs;
      const target = Object.assign({}, item, { path: fsx.join(base.path, item.name) });
      let status = 'failed', error = null;
      try { status = await clearStaleLock(fsx, target, { onStatus, token }); }
      catch (err) { error = err.message || String(err); }
      results.push(error ? { path: item.path, status: 'failed', error } : { path: item.path, status });
    }
  } finally {
    try { await pool.closeAll(); } catch (_) {}
  }
  return results;
}

// ── A drive that is not mounted ────────────────────────────────────────────
// Checked before anything is scanned. A folder missing on a mounted drive will
// be created; a folder missing because its whole drive is absent would be
// "created" too — as a plan to copy everything into nothing. The comparison
// refuses and names the drive instead.
function offlineVolumesOf(pairs) {
  const fsx = new NativeFs();
  const byRoot = new Map();
  pairs.forEach((p, i) => {
    for (const side of ['left', 'right']) {
      const raw = String(p[side] || '').trim();
      if (!raw || isServerAddress(raw)) continue;
      let abs = raw;
      try { abs = fsx.resolve(raw); } catch (_) {}
      let there = false;
      try { there = fs.existsSync(abs); } catch (_) { there = true; }
      if (there) continue;
      const vol = offlineVolume(abs);
      if (!vol) continue;
      const e = byRoot.get(vol.root) || { root: vol.root, name: vol.name, uses: [] };
      e.uses.push({ pair: i + 1, side });
      byRoot.set(vol.root, e);
    }
  });
  return [...byRoot.values()];
}

function offlineError(list) {
  const multi = list.some(v => v.uses.some(u => u.pair > 1));
  // "It holds the destination of pairs 1 and 2."
  const holds = v => {
    const bySide = { left: [], right: [] };
    for (const u of v.uses) if (!bySide[u.side].includes(u.pair)) bySide[u.side].push(u.pair);
    const part = (side, word) => {
      const ps = bySide[side];
      if (!ps.length) return '';
      if (!multi) return `the ${word}`;
      const n = ps.length > 1 ? `pairs ${ps.slice(0, -1).join(', ')} and ${ps[ps.length - 1]}` : `pair ${ps[0]}`;
      return `the ${word} of ${n}`;
    };
    return [part('left', 'source'), part('right', 'destination')].filter(Boolean).join(' and ');
  };
  const one = v => `${v.name} is not mounted (${v.root}). It holds ${holds(v)}.`;
  const err = new Error(list.map(one).join(' ') + ` Connect ${list.length > 1 ? 'them' : 'it'}, then compare again.`);
  err.offline = list.map(v => ({ root: v.root, name: v.name }));
  return err;
}

// ── Checking a job's folders WITHOUT comparing anything ────────────────────
// Called when a job is opened, which is the moment a stale path can still be
// fixed cheaply — before a comparison plans a full copy against it, and before
// a run refuses. Every native side of every pair is stat'ed; a missing one gets
// the same treatment a missing root gets during a comparison: does the other
// side remember this pair, and is there a folder next to it carrying that pair's
// database under another name.
//
// SFTP sides are skipped. Answering "does it exist" there means opening a
// connection and possibly asking for a password, which is not something opening
// a job should do on its own.
async function checkJobPaths(job, opts) {
  const pairs = (Array.isArray(job.pairs) && job.pairs.length)
    ? job.pairs
    : [{ left: job.left || '', right: job.right || '' }];
  const multi = pairs.length > 1;
  const fsx = new NativeFs();
  const out = [];

  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    const left = String(pair.left || '').trim();
    const right = String(pair.right || '').trim();
    if (!left || !right) continue;                       // an unfinished row is not a problem yet
    // (0.8.8) A Windows network path (\\host\share) is skipped like a server:
    // looking at it makes Windows connect and present the user's login, and a
    // job file received from someone else must not be able to trigger that
    // just by being opened.
    const platform = (opts && opts.platform) || process.platform;
    const remote = p => isServerAddress(p) || isUncPath(p, platform);

    for (const side of ['left', 'right']) {
      const here  = side === 'left' ? left : right;
      const other = side === 'left' ? right : left;
      if (remote(here)) continue;
      let exists = false;
      try { const st = await fsx.stat(fsx.resolve(here)); exists = !!st && st.type === 'folder'; }
      catch (_) { exists = true; }   // unreadable is not missing — never claim it is
      if (exists) continue;

      const vol = offlineVolume(fsx.resolve(here));
      const entry = {
        offline: vol ? vol.name : '',
        pairIndex: i, pair: i + 1, side, path: here,
        label: multi ? `Pair ${i + 1}` : '',
        hadHistory: false, lastRun: 0, items: 0,
      };

      // What the surviving side remembers. Without it there is nothing to say
      // beyond "this folder is not there" — which is still worth saying.
      if (!remote(other)) {
        try {
          const pairId = pairIdFor(job.pairId, left, right);
          const sess = await readSideSession(fsx, fsx.resolve(other), pairId);
          if (sess) {
            entry.hadHistory = true;
            entry.lastRun = sess.updated || 0;
            entry.items = sess.items ? Object.keys(sess.items).length : 0;
          }
        } catch (_) { /* what the folder held is a bonus, never a reason to fail */ }
      }
      out.push(entry);
    }
  }
  return out;
}

module.exports = {
  planKeyOf, Session, MultiSession, verifyFolder, CHECKSUM_FILE, writeText, readText,
  pairLabel, checkJobPaths, clearStaleLocks };
