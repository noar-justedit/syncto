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

// The execution engine: takes a compared tree whose operations are already
// resolved and actually moves the data.
//
// Order of work — it matters:
//   1. delete files      frees space before anything is written
//   2. create folders     parents before children
//   3. copy files         creations and overwrites
//   4. delete folders     children before parents, and only if now empty
//
// Every copy is fail-safe: data goes to "<target>.syncto_tmp" and is renamed
// over the target only once the whole file is written and its size checked. A
// power cut therefore leaves a stray .syncto_tmp file, never a half-written
// file wearing the name of a good one.
//
// At the secure level the fingerprints gathered while writing are checked in a
// SECOND PASS, once every file has been copied — same order as ingesto: copy
// everything, then read everything back.

const { OP, TEMP_EXT, OLD_EXT, ALWAYS_SKIP, OS_LITTER_FOLDERS, RECYCLE_FOLDERS, isSyncToInternal, equalContent, CHECKSUM_FILE } = require('./compare');
const { scratchPath } = require('../fs/longname');
const { plannedRenames } = require('./direction');
const { clearLink } = require('./safewrite');
const { createHasher, hashStream, algoFor } = require('./hash');
const { assertSafeRel } = require('./relpath');
const { Versioner, runTimestamp, streamCopy } = require('./versioning');

const RETRY_DEFAULT_DELAY = 5000;
// The longest path Windows' recycle bin accepts (MAX_PATH less its null).
const TRASH_MAX_PATH = 259;

function now() { return Date.now(); }

// ── Rolling throughput estimate ────────────────────────────────────────────
// A plain "bytes / elapsed" average is useless on a real ingest: it hides the
// stall when a card slows down. This keeps a 5-second window instead.
class RateMeter {
  constructor(windowMs = 5000) { this.windowMs = windowMs; this.samples = []; this.total = 0; }
  add(bytes) {
    const t = now();
    this.total += bytes;
    this.samples.push({ t, bytes });
    const cut = t - this.windowMs;
    while (this.samples.length && this.samples[0].t < cut) this.samples.shift();
  }
  get bytesPerSec() {
    if (this.samples.length < 2) return 0;
    const span = (this.samples[this.samples.length - 1].t - this.samples[0].t) / 1000;
    if (span <= 0) return 0;
    let sum = 0;
    for (const s of this.samples) sum += s.bytes;
    return sum / span;
  }
}

// ── Copy one file ──────────────────────────────────────────────────────────
// Reads the source once. When a hasher is supplied the source fingerprint is
// produced by the same pass, so the secure level costs one extra read (the
// verification read of the target), not two.
// (0.9.1) `serverAlgo` names a second fingerprint (sha256, sha1 or md5) taken
// from the same pass, to compare with what the SERVER says it holds: one
// command instead of reading the whole file back over the link.
function copyStream(srcFs, srcPath, dstFs, dstPath, hasher, onBytes, token, serverAlgo, size) {
  return new Promise((resolve, reject) => {
    if (hasher) hasher.init();
    const sha = serverAlgo ? require('crypto').createHash(serverAlgo) : null;
    // (0.9.3) A local file is read with a buffer the size of the file when it is
    // small (see fitBlock). Only for the local disk: a server's stream takes
    // other arguments.
    const hint = (fsx) => (fsx.kind === 'native' && size != null ? { size } : undefined);
    const rs = srcFs.createReadStream(srcPath, hint(srcFs));
    const ws = dstFs.createWriteStream(dstPath, hint(dstFs));
    let bytes = 0, settled = false, held = false;

    const fail = err => {
      if (settled) return;
      settled = true;
      if (pauseTimer) { clearInterval(pauseTimer); pauseTimer = null; }
      try { rs.destroy(); } catch (_) {}
      try { ws.destroy(); } catch (_) {}
      reject(err);
    };

    // PAUSE has to work DURING a file, not only between two. The gate the copy
    // loop calls sits between files, so on a server at 1.5 MB/s a single 17 MB
    // track meant eleven seconds of a button that did nothing — which is
    // indistinguishable from a button that is not wired at all.
    let pauseTimer = null;
    const checkPause = () => {
      if (settled) return;
      if (token && token.cancelled) return fail(new Error('Cancelled'));
      if (!token || !token.paused) {
        if (held) { held = false; rs.resume(); }
        clearInterval(pauseTimer); pauseTimer = null;
      }
    };

    rs.on('error', fail);
    ws.on('error', fail);
    // A single 6 GB clip over a slow link takes hours, and until it finished the
    // log said nothing at all about it — six minutes of lock heartbeats and
    // nothing else reads exactly like a freeze. A line every 15 seconds says
    // how far along it is and how fast, so a slow transfer is distinguishable
    // from a stuck one at a glance.
    const started = Date.now();
    let lastTick = started;
    rs.on('data', chunk => {
      if (token && token.cancelled) return fail(new Error('Cancelled'));
      if (token && token.paused && !held) {
        held = true;
        rs.pause();
        if (!pauseTimer) pauseTimer = setInterval(checkPause, 150);
      }
      bytes += chunk.length;
      // (0.9.4) More bytes than the size the source gave: stop now. A server
      // announcing 5 bytes and sending without end filled the destination disk
      // before the size check at the end said no.
      if (size != null && Number.isFinite(Number(size)) && bytes > Number(size)) {
        return fail(new Error(`Size mismatch during copy (more than the ${size} bytes the source announced).`));
      }
      if (hasher) { try { hasher.update(chunk); } catch (e) { return fail(e); } }
      if (sha) sha.update(chunk);
      if (onBytes) onBytes(chunk.length);
      const t = Date.now();
      if (t - lastTick >= 15000) {
        lastTick = t;
        const secs = (t - started) / 1000;
      }
      // Back-pressure. `held` has to be honoured here too: the drain handler
      // used to resume unconditionally, so a paused transfer restarted itself
      // the moment the writer emptied — 29 MB went through a "pause" in the
      // test that caught it.
      if (!ws.write(chunk)) { rs.pause(); ws.once('drain', () => { if (!held) rs.resume(); }); }
    });
    rs.on('end', () => ws.end());
    ws.on('finish', () => {
      if (settled) return;
      settled = true;
      if (pauseTimer) { clearInterval(pauseTimer); pauseTimer = null; }
      resolve({ bytes, digest: hasher ? hasher.digest() : null, serverDigest: sha ? sha.digest('hex') : null });
    });
  });
}

class SyncRunner {
  /*
   * ctx = {
   *   left:  { fs, path },
   *   right: { fs, path },
   *   nodes,                        // categorized, with .op resolved
   *   config: {
   *     writeChecksumList: bool,
   *     deletion: 'permanent'|'recycler'|'versioning',
   *     versioning: { leftFolder, rightFolder, style, maxAgeDays, countMin, countMax },
   *     failSafe: bool,             // temp file then rename (default true)
   *     preserveTimes: bool,
   *     retryCount, retryDelayMs,
   *     ignoreErrors: bool,
   *   },
   *   token: { cancelled, paused },
   *   onProgress(fn),
   *   trashItem(fsx, absPath) -> Promise<bool>
   * }
   */
  constructor(ctx) {
    Object.assign(this, ctx);
    this.cfg = ctx.config || {};
    this.token = ctx.token || { cancelled: false, paused: false };
    this.onProgress = ctx.onProgress || (() => {});
    this.stamp = runTimestamp();

    this.applied   = new Map();
    // What the window draws on each row during the run (1.2.0): `rs` on the
    // node, { p: pass, f: fraction done }. A previous run's marks go.
    for (const n of (ctx.nodes || [])) if (n.rs) n.rs = null;
    this.toVerify  = [];     // filled by the copy pass, drained by the verify pass
    // Every file this run wrote, per side and in that side's own spelling,
    // read back or not: their old lines in the checksum list are out of date.
    this.written   = { left: new Set(), right: new Set() };
    this.retries   = new Set();  // retry waits in progress, one per lane at most
    this.keptForBin = new Set(); // folders left in place: only a recycle bin in them
    this.notDeleted = new Set(); // what this run tried to delete and could not (absolute paths, NFC: macOS volumes may hand names back decomposed)
    // What this run did, file by file, for the report a person can export
    // afterwards: what was copied (and how it was checked), deleted, moved.
    // Paths in each side's own spelling.
    this.report    = { copied: [], deleted: [], moved: [] };
    this.errors    = [];
    this.notes     = [];
    this.checksums = { left: [], right: [] };

    // One archive per file per run. Retries call archiveExisting again, and
    // every revision path in a run shares the same timestamp — so the second
    // attempt overwrote the good version put aside by the first with whatever
    // fragment the failed attempt had left at the target.
    this._archived = new Set();

    this.meter = new RateMeter();
    this.done  = { files: 0, bytes: 0, deleted: 0, folders: 0, moved: 0, errors: 0 };
    this.plan  = { files: 0, bytes: 0, deletions: 0, folders: 0, moves: 0 };

    // Every byte written is also read back, so the real work is twice the
    // data. Counting only the writes made the ring freeze during
    // verification — the pass was invisible.

    this.done.workBytes = 0;      // written + read back
    this.plan.workBytes = 0;
    this.plan.verifyBytes = 0;
    this.inFlight = 0;            // files being copied or read back right now
    this.phase = 'copy';          // 'copy' | 'verify' | 'cleanup' — drives the colours
    this._lastEmit = 0;
  }

  side(which) { return which === 'left' ? this.left : this.right; }

  // The connection a given lane works on. Lane 0 is the one everything else
  // uses; the others exist only while a run is copying several files at once,
  // and only for a server — two lanes on one local disk would just make it
  // seek. Anything not opened falls back to lane 0, so a missing lane is slow,
  // never wrong.
  fsFor(which, lane) {
    const set = this.lanes && this.lanes[which];
    const alt = set && lane ? set[lane] : null;
    return (alt && alt.fs) || this.side(which).fs;
  }

  // How many files may be in flight at once. Only when a side of the copy is a
  // server: that is where one connection is capped by the SSH window (2 MB, a
  // constant inside ssh2) divided by the round trip, and where more
  // connections is the only way past it — which is exactly what a transfer
  // client does to go faster.
  laneCount(to, from) {
    const n = Math.max(1, Math.min(10, Number(this.cfg.transferLanes) || 1));
    if (n === 1) return 1;
    // A local side never limits anything: the same NativeFs serves every lane,
    // and reading four files at once from a disk is free. Only a server needs
    // a connection per lane, so only a server can cap the count.
    let remote = false;
    let avail = n;
    for (const which of [to, from]) {
      if (this.side(which).kind === 'native') continue;
      remote = true;
      const set = (this.lanes && this.lanes[which]) || [];
      avail = Math.min(avail, Math.max(1, set.length));
    }
    return remote ? Math.max(1, avail) : 1;
  }

  // Runs `worker` over `items`, `k` at a time, each worker on its own lane.
  // A worker stops taking new items as soon as the run is stopped or
  // cancelled, so "stop at the first error" still stops everything — the files
  // already in flight finish or fail on their own terms, which is the same
  // thing that happens to the single file in flight without lanes.
  // `keepGoing` is for the verification pass: stopping it would leave files
  // copied but unchecked, and they were then written into the database as
  // synchronized — so the next run skipped them too, for ever. An error there
  // must end the RUN, not the checking of what is already on the disk.
  async runLanes(items, k, worker, keepGoing) {
    const halted = () => (this.stopped && !keepGoing) || this.token.cancelled;
    if (k <= 1) {
      for (const item of items) {
        if (halted()) break;
        await worker(item, 0);
      }
      return;
    }
    let next = 0;
    const lanes = [];
    for (let lane = 0; lane < k; lane++) {
      lanes.push((async () => {
        for (;;) {
          if (halted()) return;
          const i = next++;
          if (i >= items.length) return;
          await worker(items[i], lane);
        }
      })());
    }
    await Promise.all(lanes);
  }
  // Anything copied but NOT read back must not be recorded as synchronized:
  // the database is what makes the next run skip a file, so a file whose
  // proof was never taken has to be looked at again. (0.8.8) Cancelling
  // included: a run cancelled before its read-back used to record every copy
  // as "synchronized", unproven. Left out, those files are simply identical on
  // both sides at the next comparison, which records them then.
  dropUnproven() {
    // (0.9.7) Once per run: run() also calls it when the run ends early.
    if (this._unprovenDropped) return 0;
    this._unprovenDropped = true;
    const unproven = (this.toVerify || []).filter(i => !i.ok);
    for (const i of unproven) this.applied.delete(i.rel);
    if (unproven.length) {
      this.notes.push(`${unproven.length} file${unproven.length > 1 ? 's were' : ' was'} copied but not read back: ` +
        `${unproven.length > 1 ? 'they are' : 'it is'} left out of the database, so the next run checks ` +
        `${unproven.length > 1 ? 'them' : 'it'} again.`);
    }
    return unproven.length;
  }

  other(which) { return which === 'left' ? 'right' : 'left'; }

  abs(which, rel) {
    const s = this.side(which);
    if (!rel) return s.path;
    // join() normalises, so one '..' segment in `rel` would resolve OUTSIDE
    // the chosen folder — and `rel` is built from names the other side chose.
    assertSafeRel(rel, 'This item');
    return s.fs.join(s.path, ...rel.split('/'));
  }

  // A node's path on ONE side, in that side's own spelling. `rel` is the
  // canonical NFC form used as a key everywhere; relL/relR are what the two
  // filesystems really hold. Building a destination path from the source
  // spelling is how an accented file ends up duplicated on a Linux server.
  relOn(node, side) {
    const r = side === 'left' ? node.relL : node.relR;
    return r == null ? node.rel : r;
  }

  absNode(node, side) { return this.abs(side, this.relOn(node, side)); }

  // (0.8.8) Nothing is written THROUGH a symbolic link. With links excluded
  // (the default) the comparison never looks inside one, so a link planted in
  // the destination (sub -> /somewhere/else) made "sub" look absent there:
  // mkdir went through it and every file landed outside the chosen folder.
  // Checks the folders between the root and the item (and the item itself
  // when `inclusive`); folders already checked in this run are not asked again.
  async assertNoLinkOnTheWay(side, node, inclusive) {
    const parts = this.relOn(node, side).split('/');
    const upto = inclusive ? parts.length : parts.length - 1;
    if (!this._checkedDirs) this._checkedDirs = new Set();
    const fsx = this.side(side).fs;
    for (let i = 1; i <= upto; i++) {
      const rel = parts.slice(0, i).join('/');
      const key = side + '\u0000' + rel;
      if (this._checkedDirs.has(key)) continue;
      const st = await fsx.stat(this.abs(side, rel));
      if (!st) return;                     // absent: everything below will be created by us
      if (st.type === 'symlink') {
        throw new Error(`"${rel}" is a link on this side: nothing is written through it.`);
      }
      this._checkedDirs.add(key);
    }
  }


  // Are two files byte-for-byte the same? For "Correct dates only".
  //
  // Between two native folders (a local disk, a mounted NAS) the files are
  // read with plain positioned reads, block after block, both in the same
  // loop — no streams. The stream version (compare.js) pauses and resumes two
  // streams in turn; on a NAS in the field (30/09/2026) a run using it sat at
  // 0 % and Cancel did nothing, which is what a read waiting for an event that
  // never comes looks like. Here every block is one awaited read with nothing
  // to miss, Cancel is looked at between blocks, and Pause holds. A server
  // (SFTP) side keeps the stream version: it has no positioned reads here.
  async sameContent(from, srcFs, src, to, dstFs, dst, onBytes) {
    const native = this.side(from).kind === 'native' && this.side(to).kind === 'native';
    if (!native) {
      const r = await equalContent(srcFs, src, dstFs, dst, onBytes, this.token);
      if (r === null) throw new Error('Cancelled');
      return r;
    }
    const fsp = require('fs').promises;
    const BLOCK = 4 * 1024 * 1024;
    const a = await fsp.open(src, 'r');
    let b = null;
    try {
      b = await fsp.open(dst, 'r');
      const bufA = Buffer.allocUnsafe(BLOCK), bufB = Buffer.allocUnsafe(BLOCK);
      let pos = 0;
      for (;;) {
        if (this.token.cancelled) throw new Error('Cancelled');
        while (this.token.paused && !this.token.cancelled) {
          this.emit(true);
          await new Promise(r => setTimeout(r, 200));
        }
        const [ra, rb] = await Promise.all([
          a.read(bufA, 0, BLOCK, pos),
          b.read(bufB, 0, BLOCK, pos),
        ]);
        if (ra.bytesRead !== rb.bytesRead) return false;
        if (ra.bytesRead === 0) return true;
        if (bufA.compare(bufB, 0, rb.bytesRead, 0, ra.bytesRead) !== 0) return false;
        pos += ra.bytesRead;
        if (onBytes) onBytes(ra.bytesRead);
      }
    } finally {
      try { await a.close(); } catch (_) {}
      if (b) { try { await b.close(); } catch (_) {} }
    }
  }

  // 🔴 The date, once more, after the flush (0.8.3). On a NAS mounted over SMB
  // the Mac keeps part of a file it has just written in its own cache and
  // sends it to the server later. The date was set right after the copy — then
  // the rest of the data reached the server when the verification flushed it,
  // and the server stamped the file with the time of that write. Every file on
  // the NAS ended up dated "today", and the next Mirror wanted to copy them all
  // again. The flush has happened by now, so a date set here stays.
  async keepDate(fsx, item) {
    if (item.mtime == null) return;
    const s = this.side(item.side);
    if (!s || s.kind !== 'native') return;
    let st = null;
    try { st = await fsx.stat(item.path); } catch (_) { return; }
    if (!st || Math.abs((st.mtime || 0) - item.mtime) <= 1000) return;
    try {
      await fsx.setMTime(item.path, item.mtime);
      this.redated = (this.redated || 0) + 1;
      const a = this.applied.get(item.rel);
      if (a) {
        if (item.side === 'left') a.mtimeL = item.mtime; else a.mtimeR = item.mtime;
      }
    } catch (err) {
      this.notes.push(`Could not preserve the date of ${item.rel}: ${err.message}`);
    }
  }

  // (0.9.1) Which fingerprint the SERVER of this side can compute for us, if
  // any (filo's way of checking an upload: sha256sum over SSH, HASH / XSHA256
  // over FTP). Probed once per connection. null means: read the file back.
  // Off with `serverChecksum: false` in the sync settings.
  async serverAlgoFor(fsx) {
    if (this.cfg.serverChecksum === false) return null;
    if (!fsx || typeof fsx.hashAlgos !== 'function' || typeof fsx.serverHash !== 'function') return null;
    if (!this._serverAlgos) this._serverAlgos = new WeakMap();
    if (this._serverAlgos.has(fsx)) return this._serverAlgos.get(fsx);
    let algo = null;
    try {
      const list = await fsx.hashAlgos();
      algo = ['sha256', 'sha1', 'md5'].find(a => list.includes(a)) || null;
    } catch (_) { algo = null; }
    this._serverAlgos.set(fsx, algo);
    return algo;
  }

  // Whether a copy landing on this side will be read back and compared.
  //
  // On a server or a mounted NAS the read-back is the whole file crossing the
  // network a second time. Some users check on the NAS itself and do not want
  // it twice (Noar, 05/11/2026), so the job can turn it off, for every side.
  // On by default: the read-back is the proof syncto exists to give.
  verifies(side) {
    if (!this.side(side)) return true;
    return this.cfg.readBack !== false;
  }

  emit(force, current) {
    const t = now();
    if (!force && t - this._lastEmit < 120) return;
    this._lastEmit = t;
    const remainingBytes = Math.max(0, this.plan.workBytes - this.done.workBytes);
    const bps = this.meter.bytesPerSec;
    this.onProgress({
      phase: 'sync',
      pass : this.phase,                       // 'copy' | 'verify' | 'cleanup'
      // Which side is being written to (or read back from) right now. The
      // window draws the direction of travel from it, and in a two-way run
      // that direction changes from one file to the next — nothing else in
      // this payload could tell you which way the last file went.
      way  : this.way || '',
      current: current || this.current || '',
      retry: this.retrying,
      inFlight: this.inFlight || 0,
      // Whether this run will read anything back. With the read-back off for a
      // server there is no second pass, and the window must not draw a step
      // that is never going to light up.
      willVerify: this.plan.verifyBytes > 0,
      // Attempted, not succeeded: the ring has to reach the end of the plan
      // even when some files failed, while `done.files` stays the honest
      // count of files that really landed.
      filesDone: this.done.files + (this.done.failed || 0) + (this.done.dated || 0) + (this.done.already || 0), filesTotal: this.plan.files,
      // (0.8.8) Every operation, copies or not: what the ring falls back on
      // when there are no bytes to move (a run that only deletes stayed at 0 %).
      itemsDone: this.done.files + (this.done.failed || 0) + (this.done.dated || 0) + (this.done.already || 0) +
        (this.done.deleted || 0) + (this.done.folders || 0) + (this.done.moved || 0) + (this.done.renamed || 0),
      itemsTotal: this.plan.files + (this.plan.deletions || 0) + (this.plan.folders || 0) + (this.plan.moves || 0) +
        (this.plan.renames || 0),
      bytesDone: this.done.workBytes, bytesTotal: this.plan.workBytes,
      // What the CURRENT pass has left to move, separately from the ring.
      // The ring counts the copy AND the read-back, so "remaining" over the
      // whole run is about twice the size of the folder — which is not what
      // anyone expects to read next to a listing that says 285 GB.
      passBytesDone : this.phase === 'verify'
        ? Math.max(0, this.done.workBytes - this.done.bytes - (this.done.checked || 0))
        : this.done.bytes + (this.done.checked || 0) / 2,
      passBytesTotal: this.phase === 'verify' ? this.plan.verifyBytes : this.plan.bytes,
      copiedBytes: this.done.bytes,
      deleted: this.done.deleted, deletionsTotal: this.plan.deletions,
      foldersDone: this.done.folders, foldersTotal: this.plan.folders,
      moved: this.done.moved, movesTotal: this.plan.moves,
      errors: this.done.errors,
      bytesPerSec: bps,
      etaSec: bps > 0 ? remainingBytes / bps : null,
      paused: !!this.token.paused,
    });
  }

  async gate() {
    while (this.token.paused && !this.token.cancelled) {
      this.emit(true);
      await new Promise(r => setTimeout(r, 200));
    }
    if (this.token.cancelled) throw new Error('Cancelled');
  }

  record(node, ok, extra) {
    // (0.9.0) No longer kept in a list: nothing read it, and at 400 000 copies
    // it held about 50 MB until the end of the run.
    const r = Object.assign({ rel: node.rel, op: node.op, type: node.type, ok }, extra || {});
    // (0.8.8) Said once, when the item is created there under its short name.
    const side = extra && extra.side;
    if (ok && side && node.short === side && !extra.deleted && !(node[side] && node[side].exists)) {
      const shortName = this.relOn(node, side).split('/').pop();
      this.notes.push(`Name too long for the ${side} folder: "${node.name}" was saved there as "${shortName}". ` +
        'syncto keeps the two paired; rename the original to end this.');
    }
    // The row's state for the window: deleted, failed, or done. A copy waiting
    // for its read-back keeps 'copied' (set when it joined the verify list).
    const mark = n => {
      if (!n) return;
      if (!ok) n.rs = { p: 'err', f: 1 };
      else if (r.deleted) n.rs = { p: 'del', f: 1 };
      else if (!n.rs || n.rs.p !== 'copied') n.rs = { p: 'done', f: 1 };
    };
    mark(node);
    if (node.movePair != null && this.nodes) mark(this.nodes[node.movePair]);
    // A row that is done counts as landed (the overview lists what is LEFT to
    // do). The grid keeps it, filled, until the run ends (1.2.0).
    if (ok) {
      node.doneInRun = true;
      if (node.movePair != null && this.nodes && this.nodes[node.movePair]) this.nodes[node.movePair].doneInRun = true;
    }
    if (!ok) { this.done.errors++; this.errors.push({ rel: node.rel, message: r.error }); }
    return r;
  }

  // A deletion the system refused (EPERM, EACCES), said in words a person can
  // act on, and not retried: a locked item gives the same answer every time.
  explainRefusal(err) {
    const code = err && err.code;
    if (code !== 'EPERM' && code !== 'EACCES') return err;
    const mac = (this.platform || process.platform) === 'darwin';
    const why = mac
      ? 'macOS refused to delete it: it, or a folder above it, is probably locked (Finder › Get Info › Locked) or read-only for this account. Unlock it, then run again.'
      : 'The system refused to delete it: it is read-only, in use by another program, or this account may not change it.';
    return Object.assign(new Error(`${why} (${code})`), { code, noRetry: true });
  }

  // The retry wait shown on screen: the latest one still running, if any.
  get retrying() {
    let last = null;
    for (const w of this.retries) last = w;
    return last;
  }

  // Runs `fn`, retrying transient failures the configured number of times.
  async withRetry(label, fn) {
    const max = Math.max(0, Number(this.cfg.retryCount) || 0);
    const delay = Number(this.cfg.retryDelayMs) || RETRY_DEFAULT_DELAY;
    let lastErr = null;
    for (let attempt = 0; attempt <= max; attempt++) {
      if (this.token.cancelled) throw new Error('Cancelled');
      try { return await fn(); }
      catch (err) {
        lastErr = err;
        if (/cancelled/i.test(err.message || '') || err.noRetry) throw err;
        if (attempt < max) {
          this.notes.push(`Retrying ${label} (${attempt + 1}/${max}): ${err.message}`);
          // Said on screen while it waits, or a run retrying file after file
          // looks frozen. Each lane has its own wait: the strip shows the
          // latest one still waiting, and one lane's end leaves the others.
          const wait = { label, attempt: attempt + 1, max, seconds: Math.round(delay / 1000), until: Date.now() + delay };
          this.retries.add(wait);
          this.emit(true, `Retrying ${label}…`);
          try { await new Promise(r => setTimeout(r, delay)); } finally { this.retries.delete(wait); }
        }
      }
    }
    throw lastErr;
  }

  // (0.9.0) One fingerprint engine per lane and pass, reset (init) at the
  // start of every file, instead of a new WebAssembly instance per file: on
  // 5 000 small files that alone took the run from 18 s to 11 s. A lane
  // works on one file at a time, so two files never share one.
  async _hasher(pass, lane, algo) {
    if (!this._hashers) this._hashers = new Map();
    const k = pass + ':' + (lane || 0) + ':' + algo;
    let h = this._hashers.get(k);
    if (!h) { h = await createHasher(algo); this._hashers.set(k, h); }
    return h;
  }

  // ── Planning ─────────────────────────────────────────────────────────────
  buildPlan() {
    const del = [], mkdir = [], copy = [], moves = [], rmdir = [];
    // (0.8.9) Windows-safe names: renamed in place before anything else.
    // (0.9.0) Only for rows that take part in the run (see plannedRenames).
    const renames = plannedRenames(this.nodes);
    for (const n of this.nodes) {
      switch (n.op) {
        case OP.DELETE_LEFT:  (n.type === 'folder' ? rmdir : del).push({ n, side: 'left'  }); break;
        case OP.DELETE_RIGHT: (n.type === 'folder' ? rmdir : del).push({ n, side: 'right' }); break;
        case OP.CREATE_LEFT:
        case OP.OVERWRITE_LEFT:
          if (n.type === 'folder') mkdir.push({ n, side: 'left' });
          else copy.push({ n, to: 'left', from: 'right' });
          break;
        case OP.CREATE_RIGHT:
        case OP.OVERWRITE_RIGHT:
          if (n.type === 'folder') mkdir.push({ n, side: 'right' });
          else copy.push({ n, to: 'right', from: 'left' });
          break;
        // One entry per pair, anchored on the TO node; its FROM mate is
        // resolved here so the executor never has to look it up.
        case OP.MOVE_LEFT_TO:
          moves.push({ n, side: 'left',  fromNode: this.nodes[n.movePair], fromRel: this.nodes[n.movePair].rel });
          break;
        case OP.MOVE_RIGHT_TO:
          moves.push({ n, side: 'right', fromNode: this.nodes[n.movePair], fromRel: this.nodes[n.movePair].rel });
          break;
        default: break;
      }
    }
    del.sort((a, b) => b.n.depth - a.n.depth);
    rmdir.sort((a, b) => b.n.depth - a.n.depth);
    mkdir.sort((a, b) => a.n.depth - b.n.depth);
    renames.sort((a, b) => a.n.depth - b.n.depth);   // a folder before what it holds

    this.plan.files     = copy.length;
    this.plan.deletions = del.length + rmdir.length;
    this.plan.folders   = mkdir.length;
    this.plan.moves     = moves.length;
    this.plan.renames   = renames.length;
    this.plan.bytes     = copy.reduce((s, c) => s + (c.n[c.from].size || 0), 0);
    // Only the copies that will be read back count twice. With the read-back
    // off for a server, the ring and the ETA stop promising a second pass that
    // is not going to happen.
    this.plan.verifyBytes = copy.reduce(
      (s, c) => s + (this.verifies(c.to) ? (c.n[c.from].size || 0) : 0), 0);
    this.plan.workBytes = this.plan.bytes + this.plan.verifyBytes;
    return { del, mkdir, copy, rmdir, moves, renames };
  }

  // ── Versioners ───────────────────────────────────────────────────────────
  versionerFor(side) {
    if (this.cfg.deletion !== 'versioning') return null;
    if (!this._vers) this._vers = {};
    if (this._vers[side] !== undefined) return this._vers[side];
    const v = this.cfg.versioning || {};
    const root = side === 'left' ? v.leftFolder : v.rightFolder;
    if (!root) { this._vers[side] = null; return null; }
    this._vers[side] = new Versioner({
      fs: this.side(side).fs, root,
      style: v.style, stamp: this.stamp,
      maxAgeDays: v.maxAgeDays, countMin: v.countMin, countMax: v.countMax,
    });
    return this._vers[side];
  }

  // Removes an item according to the configured deletion policy.
  async dispose(side, node, isFolder) {
    const fsx  = this.side(side).fs;
    const rel  = node.rel;
    const path = this.absNode(node, side);
    const mode = this.cfg.deletion || 'recycler';

    if (mode === 'versioning') {
      const v = this.versionerFor(side);
      if (v) {
        if (isFolder) { await this.rmdirClean(fsx, path); return 'removed'; }
        // (0.8.8) The name as it is on this side (it may be a shortened one).
        await v.archive(fsx, path, this.relOn(node, side));
        return 'versioned';
      }
      // No revision folder configured: refuse rather than delete silently.
      throw new Error('Versioning is selected but no revision folder is set for the ' + side + ' side.');
    }

    if (mode === 'recycler') {
      // A folder still holding items the hard filter hid must NOT go to the
      // trash whole — the user excluded those files precisely so syncto would
      // not touch them. rmdirClean sweeps only OS litter and lets rmdir fail
      // loudly on anything else, which is the guard the trash path skipped.
      if (isFolder) {
        await this.rmdirClean(fsx, path);
        return 'removed';
      }
      if (fsx.supportsTrash() && this.trashItem) {
        if (this.tooLongForTrash(side, path)) {
          await this.anySpelling(fsx, path, p => fsx.unlink(p));
          this.tooLong = (this.tooLong || 0) + 1;
          return 'deleted';
        }
        const ok = await this.trashItem(fsx, path);
        if (ok) return 'trashed';
        // (0.8.8) The trash works on this folder (the probe said so) but
        // refused THIS file (a very long Windows path, say). The permanent
        // fallback is for folders announced as having no trash — using it here
        // deleted the file for good with nothing said, before or after.
        if (await this.trashWorks(side)) {
          // Not retried: the recycle bin gives the same answer every time.
          throw Object.assign(new Error('The recycle bin refused this item, so it was left in place (nothing deleted).'), { noRetry: true });
        }
      }
      // SFTP and most network shares have no trash.
      if (!this.cfg.permanentFallback) {
        throw new Error('This location has no recycle bin. Choose permanent deletion or versioning.');
      }
    }

    if (isFolder) await this.rmdirClean(fsx, path);
    else          await this.anySpelling(fsx, path, p => fsx.unlink(p));
    return 'deleted';
  }

  // A name with an accent or certain Arabic letters can be written two ways in
  // Unicode (one character, or a letter plus a mark: NFC / NFD). macOS's SMB
  // client can list such a name in one form, find it with stat, and still
  // answer ENOENT when asked to delete it under that form (Noar, TerraMaster
  // NAS: "Haïkus.pdf", "موانئ دبي …"). On ENOENT the other forms of the path
  // are tried; if none works while the item is still there, the error says so
  // in words instead of "no such file".
  async anySpelling(fsx, path, op) {
    try { return await op(path); }
    catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
      for (const form of ['NFC', 'NFD']) {
        const alt = path.normalize(form);
        if (alt === path) continue;
        try { return await op(alt); }
        catch (e) { if (!e || e.code !== 'ENOENT') throw e; }
      }
      let there = null;
      try { there = await fsx.stat(path); } catch (_) { there = null; }
      if (!there) throw err;
      // (1.2.2) Seen on Noar's NAS: rm failed too, and the Finder only hid the
      // file (its folder still would not go); the NAS's own web interface
      // deleted it. So that is the advice.
      throw Object.assign(new Error('The volume lists this item but refuses to delete it under that name ' +
        '(its name has accents or letters that Unicode writes in two ways, and the network share ' +
        'accepts neither). Delete it from the NAS itself (its web file manager) or from another ' +
        'computer: the Finder may only hide it. Then run again.'), { code: 'ENOENT', noRetry: true });
    }
  }

  // rmdir refuses a non-empty folder — correct, except that the comparison
  // deliberately ignored OS litter (.DS_Store, Thumbs.db…) and syncto's own
  // leftovers, so a folder that LOOKED empty can still contain them. Sweep
  // exactly those before removing; anything else still makes rmdir fail loudly.
  async rmdirClean(fsx, path) {
    // Try the plain removal FIRST. The sweep below deletes real files — the
    // checksum list among them — and it used to run unconditionally: a folder
    // held back by one filtered file lost its checksum list and then
    // survived anyway, so the manifest was destroyed for nothing, outside any
    // deletion policy, with only an ENOTEMPTY to show for it.
    try { await this.anySpelling(fsx, path, p => fsx.rmdir(p)); return; } catch (_) { /* not empty */ }

    let entries = [];
    try { entries = await fsx.readdir(path); } catch (_) { await this.anySpelling(fsx, path, p => fsx.rmdir(p)); return; }

    // Only sweep when litter is ALL that stands in the way.
    const files = [], folders = [], blockers = [], bins = [], failed = [];
    for (const e of entries) {
      if (e.type === 'folder') {
        if (OS_LITTER_FOLDERS.has(e.name)) folders.push(e.name);
        // The volume's recycle bin, or a sub-folder kept for the same reason.
        else if (RECYCLE_FOLDERS.has(e.name) || this.keptForBin.has(fsx.join(path, e.name))) bins.push(e.name);
        else if (this.notDeleted.has(fsx.join(path, e.name).normalize('NFC'))) failed.push(e.name);
        else blockers.push(e.name);
        continue;
      }
      if (this.notDeleted.has(fsx.join(path, e.name).normalize('NFC'))) { failed.push(e.name); continue; }
      const isLitter = e.type === 'file' &&
        (ALWAYS_SKIP.has(e.name) || isSyncToInternal(e.name) ||
         e.name.endsWith(TEMP_EXT) || e.name.endsWith(OLD_EXT));
      if (isLitter) files.push(e.name);
      else blockers.push(e.name);
    }

    // Say WHAT is in the way. A bare "ENOTEMPTY: directory not empty" is a
    // dead end for the user: the folder looks empty in Finder, because what
    // holds it back is exactly what the comparison hides — an excluded file, a
    // symlink (excluded by default), the volume's recycle bin.
    // Two different reasons, said apart: what this run tried to delete and
    // could not (its own error is listed), and what is outside the run.
    if (blockers.length || failed.length) {
      const names = list => list.slice(0, 3).map(n => `"${n}"`).join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '');
      const parts = [];
      if (failed.length) parts.push(`it still contains ${names(failed)}, which could not be deleted (see ${failed.length > 1 ? 'their errors' : 'its error'}).`);
      if (blockers.length) parts.push(`${failed.length ? 'It also' : 'it still'} contains ${names(blockers)}. Those items are outside this synchronization ` +
        `(excluded by a filter, a symbolic link, or the volume's own recycle bin), so syncto will not delete them. ` +
        'Remove the folder by hand if you want it gone.');
      throw new Error(`The folder could not be removed: ${parts.join(' ')}`);
    }

    // Nothing but the recycle bin left: the folder stays, which is expected,
    // not a failure (the run says so in one note).
    if (bins.length) {
      this.keptForBin.add(path);
      throw Object.assign(new Error('Kept: it holds the recycle bin of the volume.'), { keptForBin: true });
    }

    for (const name of files) {
      try { await fsx.unlink(fsx.join(path, name)); } catch (_) {}
    }
    for (const name of folders) {
      try { await this.rmTree(fsx, fsx.join(path, name), 0); } catch (_) {}
    }
    await this.anySpelling(fsx, path, p => fsx.rmdir(p));
  }

  // Removes an OS bookkeeping folder whole — "System Volume Information",
  // ".Spotlight-V100" and friends. They are the ONLY folders this is ever
  // called on: their contents belong to Windows or macOS, never to the user,
  // and they are recreated on the spot if the volume still wants them. The
  // volume's recycle bin is deliberately NOT in that list — it holds files
  // someone deleted and may want back.
  //
  // This is what made the removal impossible before: the comparison skips
  // those names, and the sweep only ever unlinked FILES, so a folder holding
  // "System Volume Information" could never be emptied and every run reported
  // ENOTEMPTY on it, for ever.
  async rmTree(fsx, path, depth) {
    if (depth > 12) throw new Error(`Too deep to sweep: ${path}`);
    let entries = [];
    try { entries = await fsx.readdir(path); } catch (_) { entries = []; }
    for (const e of entries) {
      const child = fsx.join(path, e.name);
      if (e.type === 'folder') await this.rmTree(fsx, child, depth + 1);
      else { try { await fsx.unlink(child); } catch (_) {} }
    }
    await fsx.rmdir(path);
  }

  // ── Copy one file ────────────────────────────────────────────────────────
  // (0.8.8) Throws when the file at `p` on `side` is not what the comparison
  // recorded for this row. Files this run already wrote are ours and skip it.
  // Returns 'same' when the target is not what the comparison saw but is
  // already identical (size and date) to the source about to be copied: an
  // overlapping pair or job wrote it in the meantime. That is done, not an
  // error.
  assertTargetAsCompared(side, n, st, p, srcStat) {
    if (!st || st.type !== 'file') return null;
    if (!this._wrote) this._wrote = new Set();
    if (this._wrote.has(side + '\u0000' + n.rel)) return null;
    // Same instant, read twice: a FAT drive across a daylight-saving change
    // reports it one hour apart (it stores local time), 2 s apart at most
    // otherwise.
    const sameTime = (a, b, tol) => {
      const t = tol || 2000;
      const d = Math.abs((a || 0) - (b || 0));
      return d <= t || Math.abs(d - 3600000) <= t;
    };
    // (0.9.4) A server that lists dates to the minute (FTP without MLSD) gave
    // the comparison "12:30:00" and the stat here "12:30:41": every replace and
    // every delete there was refused as "changed since the comparison".
    const fsx = (this.side(side) || {}).fs;
    const coarse = Math.max(2000, ((fsx && fsx.timeResolutionSec) || 0) * 1000);
    const seen = n[side] || {};
    const changed = !seen.exists ||
      (seen.size != null && st.size !== seen.size) ||
      (seen.mtime && st.mtime && !sameTime(st.mtime, seen.mtime, coarse));
    if (!changed) return null;
    if (srcStat && st.size === srcStat.size && srcStat.mtime && sameTime(st.mtime, srcStat.mtime)) return 'same';
    if (!seen.exists) {
      throw new Error('A file appeared at the destination since the comparison: not replaced. Compare again.');
    }
    throw new Error('This file changed since the comparison: left untouched. Compare again.');
  }

  // (0.8.8) What one attempt added to the progress figures, taken back when it
  // fails: a retried file was counted twice, and the ring and "Left to copy"
  // went past 100 % (0 left) while the copy was still going.
  async copyOne(item, lane) {
    const acc = { bytes: 0, work: 0, checked: 0 };
    try {
      return await this._copyOne(item, lane, acc);
    } catch (err) {
      this.done.bytes     = Math.max(0, this.done.bytes - acc.bytes);
      this.done.workBytes = Math.max(0, this.done.workBytes - acc.work);
      this.done.checked   = Math.max(0, (this.done.checked || 0) - acc.checked);
      throw err;
    }
  }

  // (0.8.9) One Windows-safe rename, in place on one side. The folders above
  // were renamed first, so the old name is looked for under the new path.
  async renameOne({ n, side, from }) {
    const fsx = this.side(side).fs;
    const toRel = this.relOn(n, side);
    const parts = toRel.split('/');
    parts[parts.length - 1] = from;
    const src = this.abs(side, parts.join('/'));
    const dst = this.abs(side, toRel);
    await this.assertNoLinkOnTheWay(side, n, false);
    if (!(await fsx.stat(src))) {
      // (0.9.0) Already done: by another pair of this job sharing the folder
      // (they are all compared before the first one runs), or by an attempt
      // whose answer was lost on the way back from a server. The run used to
      // stop here, copying nothing for that pair.
      const there = await fsx.stat(dst);
      const seen = n[side] || {};
      const sameItem = there && (n.type === 'folder'
        ? there.type === 'folder'
        : there.type === 'file' && (seen.size == null || there.size === seen.size));
      if (sameItem) return 'already';
      throw new Error('It is no longer there.');
    }
    // Never onto something: the comparison left out names that clash once
    // cleaned, so anything here appeared since.
    if (await fsx.stat(dst)) throw new Error(`"${toRel.split('/').pop()}" already exists there.`);
    await fsx.rename(src, dst);
  }

  async _copyOne(item, lane, acc) {
    const { n, to, from } = item;
    const srcFs = this.fsFor(from, lane), dstFs = this.fsFor(to, lane);
    const src   = this.absNode(n, from);
    const dst   = this.absNode(n, to);
    // No fingerprint when nothing is going to compare it: hashing a file we
    // will not read back costs CPU and buys nothing.
    const algo  = this.verifies(to) ? algoFor() : null;
    const failSafe = this.cfg.failSafe !== false;
    // (0.8.8) Not always "<name>.syncto_tmp": on a name already close to
    // 255 characters the suffix alone made the destination refuse the copy
    // (ENOENT on Windows). The scratch name is shortened when it has to be.
    const tmp = failSafe ? scratchPath(dstFs, dst, TEMP_EXT) : dst;

    this.current = n.rel;
    this.way = to;
    // Not forced. A forced emit per file meant two events per file whatever
    // the rate: 10 000 of them for 5 000 files, and the window rebuilt its
    // step chips and its sparkline on every one — which is what a "frozen
    // during the copy" window actually is. The 120 ms throttle is faster than
    // anyone can read a file name.
    this.emit(false);

    const srcStat = await srcFs.stat(src);
    if (!srcStat) throw new Error('Source vanished before it could be copied.');

    // The comparison recorded a type for this row, but it is NOT the authority
    // here. When the two sides disagree — a symbolic link facing a real file,
    // a file facing a folder — the comparison deliberately files the row as a
    // "file" so it can be shown and resolved in the grid. Copying it as one is
    // what broke every macOS .framework whose copy on the target had been
    // flattened by another tool: `Resources` is a link to a directory, so
    // reading it gave "EISDIR: illegal operation on a directory, read", and
    // `MPClasses` is a link whose own length is 26 bytes while its target
    // holds a megabyte — measured as 26, written as 997472, then rejected as a
    // size mismatch. What lstat says right now decides, and it costs nothing:
    // the stat above was already being made.
    const srcType = srcStat.type || n.type;

    if (srcType === 'folder') {
      throw new Error('The source is a folder while the target is not. syncto will not turn a ' +
        'file into a folder in one step: remove one of the two by hand and run again.');
    }
    if (srcType === 'other') {
      throw new Error('The source is neither a file, a folder nor a symbolic link: a device, a ' +
        'socket or a pipe. There is nothing to copy.');
    }

    // Symlinks are recreated, not followed.
    if (srcType === 'symlink') {
      const target = await srcFs.readlink(src);
      const cur = await dstFs.stat(dst);
      if (cur && cur.type === 'folder') {
        // A real folder where the source has a link: a bundle already
        // flattened here. Removing it goes through the ordinary deletion
        // policy, so it lands in the recycle bin or the revision folder like
        // any other deletion — and a folder still holding real files refuses,
        // naming what is in the way, instead of being wiped behind the user.
        try { await this.dispose(to, n, true); }
        catch (err) {
          // rmdirClean names what is in the way, in a sentence written for an
          // ordinary deletion ("excluded by a filter…"). Here the reason is a
          // different one, so keep the names and drop the explanation.
          const m = /it still contains (.+?)\. Those items/.exec(err.message || '');
          const what = m ? ` It still holds ${m[1]}.` : ` (${err.message})`;
          throw new Error('The target holds a real folder where the source has a symbolic link: ' +
            'an application bundle copied here by a tool that followed its links.' + what +
            ' Remove that folder on the target side and run again.');
        }
      } else if (cur) {
        await this.archiveExisting(to, n);
        // Permanent mode archives nothing, and a full trash can fail silently:
        // the old link may still be there, and symlink() refuses to replace.
        if (await dstFs.exists(dst)) await dstFs.unlink(dst);
      }
      await this.assertNoLinkOnTheWay(to, n, false);
      await dstFs.mkdir(dstFs.dirname(dst));
      await dstFs.symlink(target, dst);
      // The recreated link carries today's date. Without lutimes the target
      // would look newer at every run and be recreated forever — and under
      // versioning, archived forever. Record what the link REALLY has now.
      let linkMtime = srcStat.mtime;
      if (dstFs.setLinkMTime) {
        try { await dstFs.setLinkMTime(dst, srcStat.mtime); }
        catch (_) { linkMtime = null; }
      } else {
        linkMtime = null;
      }
      if (linkMtime == null) {
        const st = await dstFs.stat(dst);
        linkMtime = st ? st.mtime : srcStat.mtime;
      }
      return {
        bytes: 0, hash: null, mtime: srcStat.mtime, size: 0,
        dstMtime: linkMtime, srcId: srcStat.id || null, dstId: null,
      };
    }

    await this.assertNoLinkOnTheWay(to, n, false);
    await dstFs.mkdir(dstFs.dirname(dst));

    // The mirror image of the case above: a real folder sitting where the
    // source has a file. The temporary file would be written happily and the
    // rename onto it would then fail with a bare errno, leaving the .syncto_tmp
    // behind. Clear it first, through the deletion policy like everything else.
    //
    // This one stat answers two questions — is a folder in the way, and is
    // there an old version to put aside — which used to cost two round trips
    // per file on a server.
    let existed = await dstFs.stat(dst);
    // (0.8.8) The plan was made at the comparison. A file at the target that
    // is not the one the comparison saw (changed since, or appeared since) is
    // somebody's newer work: another pair of this job sharing the folder, an
    // edit during a long run. Replacing it silently lost it.
    if (this.assertTargetAsCompared(to, n, existed, dst, srcStat) === 'same') {
      // Counted like a file checked by "Correct dates only": nothing written.
      const size = srcStat.size || 0;
      this.done.workBytes += 2 * size; acc.work += 2 * size;
      this.done.checked = (this.done.checked || 0) + 2 * size; acc.checked += 2 * size;
      return {
        alreadyThere: true, bytes: 0, hash: null, algo: null,
        mtime: srcStat.mtime, size: srcStat.size, dstMtime: existed.mtime,
        srcId: srcStat.id || null, dstId: existed.id || null,
      };
    }
    if (existed && existed.type === 'folder') {
      await this.dispose(to, n, true);
      existed = null;
    }
    // 🔴 A LINK where the file goes. Opening it for writing follows it, so the
    // bytes land on whatever it points at — a file outside both synchronized
    // folders, which nothing in the run ever mentions. (With the fail-safe on
    // the rename replaces the link itself and the target is safe; with it off,
    // the stream wrote straight through it.) The link is removed first, through
    // the deletion policy like every other thing that is replaced.
    if (existed && existed.type === 'symlink') {
      // As a file, not as a folder: a link to a directory is still one entry
      // to unlink, and rmdir on it fails with ENOTDIR.
      await this.dispose(to, n, false);
      existed = null;
    }

    // "Correct dates only" (0.8.4). Same size on both sides and only the date
    // differs: the two files are read side by side, byte for byte. Identical,
    // the destination only gets the source's date back — nothing is written,
    // nothing is put aside. Different, it is copied as usual. Made for a NAS
    // whose files all ended up dated "today" (the 0.8.3 date bug): Mirror
    // then wanted to copy hundreds of gigabytes that were already there.
    if (this.cfg.fixDatesOnly && existed && existed.type === 'file' &&
        existed.size === srcStat.size && srcStat.mtime) {
      const same = await this.sameContent(from, srcFs, src, to, dstFs, dst,
        b => {
          this.done.workBytes += 2 * b;
          this.done.checked = (this.done.checked || 0) + 2 * b;
          acc.work += 2 * b; acc.checked += 2 * b;
          this.meter.add(b); this.emit(false);
        });
      if (!same) {
        // (0.8.8) Different after all: it is copied as usual, and the copy
        // counts its own bytes. The comparison just made must not stay in the
        // figures on top of it (the ring went up to 150 %).
        this.done.workBytes = Math.max(0, this.done.workBytes - acc.work);
        this.done.checked   = Math.max(0, (this.done.checked || 0) - acc.checked);
        acc.work = 0; acc.checked = 0;
      }
      if (same) {
        await dstFs.setMTime(dst, srcStat.mtime);
        return {
          dateOnly: true, bytes: 0, hash: null, algo: null,
          mtime: srcStat.mtime, size: srcStat.size, dstMtime: srcStat.mtime,
          srcId: srcStat.id || null, dstId: existed.id || null,
        };
      }
    }

    // An existing target is put aside before being replaced, so "overwrite"
    // never means "lose the previous version" when versioning is on.
    if (!failSafe && existed) await this.archiveExisting(to, n);
    if (!failSafe) { if (!this._wrote) this._wrote = new Set(); this._wrote.add(to + '\u0000' + n.rel); }

    const hasher = algo ? await this._hasher('copy', lane, algo) : null;
    // Only where the file will be read back at all, and only on a server.
    const serverAlgo = algo && this.side(to).kind !== 'native' && this.verifies(to)
      ? await this.serverAlgoFor(dstFs) : null;
    let copied;
    try {
      this.phase = 'copy';
      copied = await copyStream(srcFs, src, dstFs, tmp, hasher,
        b => {
          this.done.bytes += b; this.done.workBytes += b;
          acc.bytes += b; acc.work += b;
          n.rs = { p: 'copy', f: srcStat.size ? Math.min(1, acc.bytes / srcStat.size) : 0 };
          this.meter.add(b); this.emit(false);
        }, this.token, serverAlgo, srcStat.size);
    } catch (err) {
      try { if (failSafe) await dstFs.unlink(tmp); } catch (_) {}
      throw err;
    }

    // Cheap guard, before the rename: did everything land? A truncated copy
    // therefore never takes the target's name, whatever the level.
    //
    // This now runs at the fast level too. One stat against a whole file copy
    // costs nothing, and over SFTP it is the only thing that catches a full
    // disk: ssh2 emits 'finish' before the server has acknowledged the CLOSE,
    // and a quota error arrives in that acknowledgement — after the copy has
    // been declared a success. Without this, a truncated file was renamed
    // straight over the good copy it was meant to replace.
    // Kept: this same answer carries the file id, and renaming does not
    // change it — so the third stat further down can often be skipped.
    let landed;
    {
      landed = await dstFs.stat(tmp);
      if (!landed || landed.size !== srcStat.size) {
        try { if (failSafe) await dstFs.unlink(tmp); } catch (_) {}
        throw new Error(`Size mismatch after copy (${landed ? landed.size : 0} vs ${srcStat.size}).`);
      }
    }

    // 🔴 Flush BEFORE the date (0.8.5, the order ingesto has always used). On a
    // NAS over SMB the Mac keeps the end of a file it has just written and
    // sends it later; the server stamps the file at that moment. syncto used
    // to set the date first and flush only at the read-back — so the date it
    // had just set was overwritten, every file on the NAS was dated "today",
    // and the next Mirror wanted to copy them all again (FreeFileSync, on the
    // same NAS, kept the dates). Flushed here, nothing is left to arrive after
    // the date. The read-back does not flush again: same number of flushes.
    let flushed = false;
    if (this.side(to).kind === 'native' && typeof dstFs.flush === 'function') {
      try { flushed = (await dstFs.flush(tmp)) !== false; } catch (_) { flushed = false; }
    }

    if (failSafe) {
      // Archive BEFORE the rename, and let a refusal abort the copy: the
      // temporary file is cleaned up and the target keeps its old content.
      if (existed) {
        try {
          await this.archiveExisting(to, n);
        } catch (err) {
          try { await dstFs.unlink(tmp); } catch (_) {}
          throw err;
        }
      }
      await dstFs.rename(tmp, dst);
    }
    // From here on the file at the target is ours (see assertTargetAsCompared).
    if (!this._wrote) this._wrote = new Set();
    this._wrote.add(to + '\u0000' + n.rel);
    this.written[to].add(this.relOn(n, to));
    const entry = { rel: this.relOn(n, to), side: to, size: srcStat.size, hash: copied.digest || null, replaced: !!existed, check: '' };
    this.report.copied.push(entry);

    let mtimeKept = false;
    if (this.cfg.preserveTimes !== false) {
      try { await dstFs.setMTime(dst, srcStat.mtime); mtimeKept = true; }
      catch (err) {
        this.notes.push(`Could not preserve the date of ${n.rel}: ${err.message}`);
      }
    }
    if (this.cfg.copyPermissions && srcStat.mode != null) {
      try { await dstFs.chmod(dst, srcStat.mode & 0o7777); } catch (_) {}
    }

    // At the secure level the fingerprint computed while writing is kept for the
    // verification pass, which happens once every file has been copied.
    if (algo) {
      n.rs = { p: 'copied', f: 1 };
      this.toVerify.push({
        rel: n.rel, node: n, side: to, path: dst, entry,
        // What the checksum list must name: the spelling the file really has
        // on THAT side. Writing the canonical NFC form made Verify Folder
        // report an intact accented file as missing on a byte-exact
        // filesystem, and made the manifest unusable with xxhsum -c.
        listRel: this.relOn(n, to),
        digest: copied.digest, size: srcStat.size, algo,
        serverAlgo: serverAlgo || null, serverDigest: copied.serverDigest || null,
        // The date it must carry, checked again after the read-back.
        mtime: mtimeKept ? srcStat.mtime : null,
        flushed,
      });
    }

    // The new copy's file id feeds the database, so a later rename of this
    // very file can be recognized as a move instead of re-copied. The same
    // stat also yields the target's REAL mtime: if preserving the date failed,
    // the database must record what is actually on disk — recording the wish
    // instead would make the next run see a spurious change and copy again.
    let dstId = null, dstMtime = srcStat.mtime;
    // One more round trip per file, for two answers we may already have: the
    // file id (which SFTP servers do not give at all) and the date really on
    // disk (which we only need when preserving it failed or was never tried).
    // The id is already in hand from the size check: a rename moves the name,
    // not the file, so the id under the final name is the id we measured under
    // the temporary one. What that answer CANNOT give is the date when
    // preserving it failed — the file was touched after that stat — so that
    // case still reads. One round trip per file saved on everything else.
    const needsRead = !mtimeKept || (dstFs.hasFileIds !== false && !(landed && landed.id));
    try {
      const st = needsRead ? await dstFs.stat(dst) : landed;
      // `mtimeKept` is false both when preserving the date FAILED and when it
      // was never attempted (preserveTimes off). Either way the copy carries
      // its own date, and that is what the database has to record. The extra
      // `preserveTimes !== false` test made the "off" case store the source's
      // date instead — a two-way job then saw a change on both sides at every
      // run and bounced the file back and forth for ever.
      if (st) { dstId = st.id; if (!mtimeKept) dstMtime = st.mtime; }
    } catch (_) {}

    return {
      bytes: copied.bytes, hash: copied.digest, algo,
      mtime: srcStat.mtime, size: srcStat.size, dstMtime,
      srcId: srcStat.id || null, dstId,
    };
  }

  // ── Execute one detected move ────────────────────────────────────────────
  // The data never travels: the side that still holds the file at its old path
  // renames it to the new one. If the rename fails (some network filesystems
  // refuse cross-directory renames), fall back to a LOCAL copy + delete on
  // that same side — still no transfer between left and right.
  async moveOne(item) {
    const { n, side, fromNode, fromRel } = item;
    const fsx  = this.side(side).fs;
    const from = fromNode ? this.absNode(fromNode, side) : this.abs(side, fromRel);
    const to   = this.absNode(n, side);

    this.current = `${fromRel} → ${n.rel}`;
    this.way = side;
    this.emit(false);

    const st = await fsx.stat(from);
    if (!st) throw new Error('The file to move vanished before it could be renamed.');
    // The file renamed must still be the one compared: a move found by name,
    // size and date rests on nothing else.
    const seen = fromNode && fromNode[side];
    if (seen && seen.exists && (st.size !== seen.size || Math.abs((st.mtime || 0) - (seen.mtime || 0)) > 2000)) {
      throw new Error('The file to move changed since the comparison: not moved. Compare again.');
    }

    // (0.8.8) A move is a write too: not through a link planted on the way.
    await this.assertNoLinkOnTheWay(side, n, false);
    // (0.9.0) The comparison saw nothing at the new name. Something there now
    // (another pair, another person, written since) would be overwritten by
    // the rename without a word: refused, as a copy is (0.8.8). The same file
    // seen under another spelling (a case-only difference) is not a clash.
    const there = await fsx.stat(to);
    if (there && !(st.id && there.id === st.id) && from.toLowerCase() !== to.toLowerCase()) {
      throw new Error('A file appeared at the new name since the comparison: not replaced. Compare again.');
    }
    await fsx.mkdir(fsx.dirname(to));
    try {
      await fsx.rename(from, to);
    } catch (_) {
      // Same fail-safe rule as any copy: never write the final name directly.
      // A power cut mid-copy must leave a stray .syncto_tmp, not a truncated
      // file wearing a good file's name.
      const tmp = scratchPath(fsx, to, TEMP_EXT);
      try {
        await streamCopy(fsx, from, fsx, tmp);
        // The source is about to be deleted, so this is the last moment the
        // data exists twice. Every other copy path checks the size before
        // committing; this one did not, and it is the one that then unlinks.
        const out = await fsx.stat(tmp);
        if (!out || out.size !== st.size) {
          throw new Error(`Size mismatch while moving ${n.rel} (${out ? out.size : 0} of ${st.size}).`);
        }
        await fsx.rename(tmp, to);
      } catch (err) {
        try { await fsx.unlink(tmp); } catch (_) {}
        throw err;
      }
      try { await fsx.setMTime(to, st.mtime); } catch (_) {}
      await fsx.unlink(from);
    }

    let newId = null;
    try { const st2 = await fsx.stat(to); if (st2) newId = st2.id; } catch (_) {}
    return { mtime: st.mtime, size: st.size, newId };
  }

  // Moves the file about to be replaced into the revision store / trash.
  //
  // This throws on exactly the cases dispose() throws on. It used to `return`
  // instead — so "keep every version" with a revision folder set on one side
  // only, or a trash that refused the item, destroyed the replaced version in
  // silence while the DELETE path for the same configuration shouted. An
  // overwrite is a deletion with a copy on top; it gets the same guarantees.
  async archiveExisting(side, node) {
    const mode = this.cfg.deletion || 'recycler';
    if (mode === 'permanent') return;
    // Already put aside earlier in this run — by a first attempt that then
    // failed, most likely. What sits at the target now is that attempt's
    // leftover, and archiving it again would bury the version we saved.
    const once = side + '\u0000' + node.rel;
    if (this._archived.has(once)) return;
    const fsx = this.side(side).fs;
    const p = this.absNode(node, side);
    if (!(await fsx.exists(p))) return;
    // (0.8.8) Marked only once the old version is really put aside: marked
    // before, a refused first attempt made the retry skip the archiving and
    // overwrite the file with nothing kept.

    if (mode === 'versioning') {
      const v = this.versionerFor(side);
      if (!v) {
        throw new Error('Versioning is selected but no revision folder is set for the ' + side +
          ' side: the file about to be replaced would be lost.');
      }
      await v.archive(fsx, p, this.relOn(node, side));
      this._archived.add(once);
      return;
    }

    if (fsx.supportsTrash() && this.trashItem) {
      // Too long for the recycle bin: the old version is replaced for good.
      if (this.tooLongForTrash(side, p)) { this.tooLong = (this.tooLong || 0) + 1; this._archived.add(once); return; }
      const ok = await this.trashItem(fsx, p);
      if (ok) { this._archived.add(once); return; }
      // (0.8.8) Same rule as dispose(): a trash that works here but refused
      // this file must not turn into a silent loss of the old version.
      if (await this.trashWorks(side)) {
        throw Object.assign(new Error('The recycle bin refused the version about to be replaced, so the file was not replaced.'), { noRetry: true });
      }
    }
    // No trash here (SFTP, most network shares).
    if (!this.cfg.permanentFallback) {
      throw new Error('This location has no recycle bin, so the version about to be replaced ' +
        'cannot be kept. Choose permanent deletion or versioning.');
    }
  }

  // ── Main loop ────────────────────────────────────────────────────────────
  // Cancellation must not reject: everything already done is real — files were
  // copied, files were deleted — and the caller still has to write the
  // database and the report from `applied`, or the NEXT run mistakes every
  // completed two-way copy for a fresh change. So run() always resolves; the
  // `cancelled` flag says why it stopped early.
  async run() {
    try { await this._run(); }
    catch (err) {
      if (!/cancelled/i.test(err.message || '')) throw err;
    } finally {
      // (0.9.7) STOP during the copy pass ended the run before the read-back,
      // and the copies nobody read back were recorded as synchronized (the
      // 0.8.8 fix only covered a STOP during the read-back itself).
      this.notReadBack = this.notReadBack || this.dropUnproven();
    }
    if (this.keptForBin.size) {
      const k = this.keptForBin.size;
      this.notes.push(`${k} folder${k > 1 ? 's were' : ' was'} kept: ${k > 1 ? 'they hold' : 'it holds'} nothing but the ` +
        'recycle bin of the volume (#recycle, $RECYCLE.BIN…), which syncto never empties. Empty that bin to remove them.');
    }
    if (this.tooLong) {
      this.notes.push(`${this.tooLong} item${this.tooLong > 1 ? 's had paths' : ' had a path'} too long for the Windows ` +
        `recycle bin (over ${TRASH_MAX_PATH} characters): deleted permanently, as Explorer does.`);
    }
    this.emit(true, this.token.cancelled ? 'Cancelled' : (this.stopped ? 'Stopped' : 'Done'));
    return {
      applied  : this.applied,
      errors   : this.errors,
      notes    : this.notes,
      checksums: this.checksums,
      written  : this.written,
      report   : this.report,
      verified : this.toVerify.filter(v => v.ok).length,
      notReadBack: this.notReadBack || 0,
      checkSkipped: !!this.checkSkipped,
      serverChecked: this.serverChecked || 0,
      counters : this.done,
      plan     : this.plan,
      cancelled: !!this.token.cancelled,
      stopped  : !!this.stopped,
      stopReason: this.stopReason || null,
      renamedIdx: this.renamedIdx,
      stamp    : this.stamp,
    };
  }

  // Called from every phase after a failure. Returns true when the run must
  // stop here. Stopping is graceful, exactly like cancelling: the database and
  // the report are still written from what really happened.
  halt(err) {
    if (/cancelled/i.test((err && err.message) || '')) return true;
    if (this.cfg.ignoreErrors) return false;
    if (!this.stopped) {
      this.stopped = true;
      this.stopReason = 'error';
      // (0.9.0) Named as the setting is.
      this.notes.push('Stopped at the first error because "Continue on error" is off. ' +
        'Nothing after this point was attempted.');
    }
    return true;
  }

  // Does the recycle bin actually work on this folder?
  //
  // NativeFs.supportsTrash() answers "yes" for every local path, and that is a
  // guess, not a fact: macOS and Windows both refuse to move a file to the
  // trash on most network shares. The only reliable answer is to try it — on a
  // file of our own, before touching anything of the user's.
  //
  // Doing this once per side, up front, is the whole point. The same failure
  // used to surface as one error per file, mid-run, which with "stop at the
  // first error" meant a NAS job that copied nothing at all.
  // Windows' recycle bin takes no path longer than MAX_PATH (260 characters,
  // the final null included): Explorer itself offers a permanent delete for
  // those. syncto does the same, and says so in the confirmation and in the
  // notes (1.1.4, Manuel López: a WordPress backup, paths of 250 characters
  // inside the folder alone).
  tooLongForTrash(side, absPath) {
    // `platform` is given by the tests only, to check the Windows rule anywhere.
    if ((this.platform || process.platform) !== 'win32' || this.side(side).kind !== 'native') return false;
    return String(absPath).replace(/^\\\\\?\\/, '').length > TRASH_MAX_PATH;
  }

  async trashWorks(side) {
    // (0.8.8) The promise is shared, not just the answer: two lanes asking at
    // the same moment ran two probes, and the loser's "no" stuck for the run.
    if (!this._trashAsk) this._trashAsk = {};
    if (!this._trashAsk[side]) this._trashAsk[side] = this._trashWorks(side);
    return this._trashAsk[side];
  }

  async _trashWorks(side) {
    if (!this._trashProbe) this._trashProbe = {};
    if (this._trashProbe[side] !== undefined) return this._trashProbe[side];

    const fsx = this.side(side).fs;
    if (!fsx.supportsTrash() || !this.trashItem) return (this._trashProbe[side] = false);

    // ".syncto." prefixed, so a leftover is invisible to every comparison.
    const probe = fsx.join(this.side(side).path, '.syncto.trash-probe');
    let ok = false;
    try {
      // (0.9.0) Not through a link planted under the probe's name.
      await clearLink(fsx, probe);
      await new Promise((resolve, reject) => {
        const ws = fsx.createWriteStream(probe);
        ws.on('error', reject);
        ws.on('finish', resolve);
        ws.end(Buffer.from('syncto trash probe\n', 'utf8'));
      });
      ok = await this.trashItem(fsx, probe);
    } catch (_) {
      ok = false;
    }
    // Whatever happened, do not leave the probe behind.
    try { if (await fsx.exists(probe)) await fsx.unlink(probe); } catch (_) {}
    return (this._trashProbe[side] = !!ok);
  }

  // Everything that cannot possibly work, said once, before a single byte
  // moves — instead of discovered file by file half way through a run.
  async preflight(plan) {
    const mode = this.cfg.deletion || 'recycler';
    if (mode !== 'recycler') return;
    // With the fallback on (the default since 0.8.3) nothing is refused: a
    // disk without a trash gets a permanent delete. The confirmation asks the
    // question anyway (collectNoTrash), so the person is told BEFORE the run
    // which folders that will be — the run itself does not pay for the probe.
    if (this.cfg.permanentFallback && !this.collectNoTrash) return;
    this.noTrash = [];

    // Which sides will actually lose a file: deletions, and overwrites, which
    // put the replaced version aside the same way.
    // Folder removals are NOT included: dispose(…, isFolder) goes through
    // rmdirClean and never touches the recycle bin, so demanding one for them
    // refused whole runs — a NAS with one stale empty folder to drop copied
    // nothing at all.
    const sides = new Set();
    for (const d of plan.del)   sides.add(d.side);
    for (const c of plan.copy) {
      const n = c.n;
      if (n.op === OP.OVERWRITE_LEFT || n.op === OP.OVERWRITE_RIGHT) sides.add(c.to);
    }
    if (!sides.size) return;

    // (1.1.4) What is too long for the recycle bin, said before the run.
    if (this.collectNoTrash) {
      let n = 0;
      for (const d of plan.del) if (d.n.type !== 'folder' && this.tooLongForTrash(d.side, this.absNode(d.n, d.side))) n++;
      for (const c of plan.copy) {
        if ((c.n.op === OP.OVERWRITE_LEFT || c.n.op === OP.OVERWRITE_RIGHT) && this.tooLongForTrash(c.to, this.absNode(c.n, c.to))) n++;
      }
      this.tooLongCount = n;
    }
    for (const side of sides) {
      if (await this.trashWorks(side)) continue;
      const where = this.side(side).path;
      if (this.cfg.permanentFallback) { this.noTrash.push({ side, path: where }); continue; }
      // Wording matters here: this is the message that has to get a user
      // moving again, so it names the folder and the exact controls to change.
      const err = new Error(
        `The recycle bin does not work on ${where}: network volumes usually have none. ` +
        `syncto will not delete or replace anything permanently while "Move to the trash" is ` +
        `selected. In Settings › Deletion, set "Default action" to "Delete permanently".`);
      err.preflight = true;
      throw err;
    }
  }

  async _run() {
    // (0.9.0) Which rows were renamed for Windows, per side: the checksum
    // list moves their lines to the new names.
    this.renamedIdx = { left: new Set(), right: new Set() };
    const plan = this.buildPlan();
    this.emit(true, 'Preparing…');
    await this.preflight(plan);
    await this.dropLeftoverLinks();
    // (0.9.0) The .syncto_tmp files an interrupted run left behind are swept
    // first, while their paths are still the ones the comparison saw: swept
    // at the end, one inside a folder renamed for Windows was looked for
    // under the old name and stayed until the next run. The lock is already
    // held on both folders.
    await this.sweepLeftovers();

    // (0.8.9) -1. Windows-safe names: rename in place first, folders before
    //    their contents, since every later path is written with the new
    //    names. One failure stops the run: what follows would look for paths
    //    that do not exist.
    for (const item of plan.renames) {
      await this.gate();
      this.current = item.n.rel;
      this.way = item.side;
      try {
        const res = await this.withRetry(item.n.rel, () => this.renameOne(item));
        this.done.renamed = (this.done.renamed || 0) + 1;
        this.renamedIdx[item.side].add(item.n.idx);
        // (0.9.0) A row with nothing else to do leaves the list, like a copy.
        if (item.n.op === OP.NONE && !item.n.doneInRun) { item.n.doneInRun = true; }
        const to = this.relOn(item.n, item.side).split('/').pop();
        if (res !== 'already') this.notes.push(`Renamed for Windows in the ${item.side} folder: "${item.from}" → "${to}".`);
      } catch (err) {
        this.record(item.n, false, { side: item.side, error: `Could not rename "${item.from}" for Windows: ${err.message || err}` });
        if (!/cancelled/i.test(err.message || '')) {
          this.stopped = true;
          this.stopReason = 'rename';
          this.notes.push('Stopped: a name could not be changed for Windows, so nothing else was done ' +
            '(every later step uses the new names).');
        }
        break;
      }
      this.emit(false);
    }

    // 0. execute detected moves — before anything else, so nothing they touch
    //    is deleted or re-copied by the later phases
    if (!this.stopped) for (const item of plan.moves) {
      await this.gate();
      try {
        const res = await this.withRetry(item.n.rel, () => this.moveOne(item));
        this.done.moved++;
        // The side that didn't rename already had the file at the new path,
        // so its id comes straight from the comparison.
        this.record(item.n, true, { side: item.side, moved: true, from: item.fromRel });
        this.report.moved.push({ side: item.side, from: item.fromNode ? this.relOn(item.fromNode, item.side) : item.fromRel, rel: this.relOn(item.n, item.side) });
        this.applied.set(item.n.rel, {
          ok: true, mtime: res.mtime, size: res.size,
          idL: item.side === 'left'  ? res.newId : (item.n.left.id  || null),
          idR: item.side === 'right' ? res.newId : (item.n.right.id || null),
        });
        this.applied.set(item.fromRel, { ok: true, deleted: true });
      } catch (err) {
        this.record(item.n, false, { side: item.side, error: err.message || String(err) });
        if (this.halt(err)) break;
      }
      this.emit(false);
    }

    // 1. delete files
    if (!this.stopped) for (const { n, side } of plan.del) {
      await this.gate();
      this.current = n.rel;
      this.way = side;
      try {
        const how = await this.withRetry(n.rel, async () => {
          // (0.8.8) Same check before a deletion: a file changed since the
          // comparison is not the one the plan decided to delete.
          const fsx = this.side(side).fs;
          const p = this.absNode(n, side);
          const now = await fsx.stat(p);
          if (!now) return 'gone';
          this.assertTargetAsCompared(side, n, now, p);
          try { return await this.dispose(side, n, false); }
          catch (e) { throw this.explainRefusal(e); }
        });
        this.done.deleted++;
        this.record(n, true, { side, how, deleted: true });
        if (how !== 'gone') this.report.deleted.push({ rel: this.relOn(n, side), side, size: (n[side] && n[side].size) || 0, how, folder: false });
        this.applied.set(n.rel, { ok: true, deleted: true });
      } catch (err) {
        this.notDeleted.add(this.absNode(n, side).normalize('NFC'));
        this.record(n, false, { side, error: err.message || String(err) });
        // Cancellation stops the loop unconditionally — "ignore errors" means
        // "keep going past failures", never "keep deleting after a cancel".
        if (this.halt(err)) break;
      }
      this.emit(false);
    }

    // 2. create folders
    if (!this.stopped) for (const { n, side } of plan.mkdir) {
      await this.gate();
      this.current = n.rel;
      this.way = side;
      const fsx = this.side(side).fs;
      try {
        await this.withRetry(n.rel, async () => {
          await this.assertNoLinkOnTheWay(side, n, true);
          return fsx.mkdir(this.absNode(n, side));
        });
        const src = this.other(side);
        if (this.cfg.preserveTimes !== false && n[src].exists) {
          try { await fsx.setMTime(this.absNode(n, side), n[src].mtime); } catch (_) {}
        }
        this.done.folders++;
        this.record(n, true, { side });
        this.applied.set(n.rel, { ok: true, mtime: n[src].mtime || 0, size: 0 });
      } catch (err) {
        this.record(n, false, { side, error: err.message || String(err) });
        if (this.halt(err)) break;
      }
      this.emit(false);
    }

    // 3. copy files
    if (!this.stopped) await this.runLanes(plan.copy, this.laneCount(
      plan.copy.length ? plan.copy[0].to : 'right',
      plan.copy.length ? plan.copy[0].from : 'left'), async (item, lane) => {
      await this.gate();
      if (this.stopped || this.token.cancelled) return;
      this.inFlight++;
      try {
        const res = await this.withRetry(item.n.rel, () => this.copyOne(item, lane));
        if (res.dateOnly) this.done.dated = (this.done.dated || 0) + 1;
        else if (res.alreadyThere) this.done.already = (this.done.already || 0) + 1;
        else this.done.files++;
        this.record(item.n, true, {
          side: item.to, bytes: res.bytes, hash: res.hash, algo: res.algo,
        });
        this.applied.set(item.n.rel, {
          ok: true, mtime: res.mtime, size: res.size,
          mtimeL: item.to === 'left'  ? res.dstMtime : res.mtime,
          mtimeR: item.to === 'right' ? res.dstMtime : res.mtime,
          idL: item.to === 'left'  ? res.dstId : res.srcId,
          idR: item.to === 'right' ? res.dstId : res.srcId,
        });
      } catch (err) {
        // NOT done.files++ — that counter is what the report calls "files
        // copied" and what the progress ring advances on. Counting failures
        // there produced reports reading "Files copied: 10 / Errors: 3" with
        // the number of files that actually landed appearing nowhere.
        this.done.failed = (this.done.failed || 0) + 1;
        this.record(item.n, false, { side: item.to, error: err.message || String(err) });
        this.halt(err);          // sets `stopped`; the lanes stop taking work
      } finally {
        this.inFlight--;
      }
      this.emit(false);
    });

    if (this.done.dated) {
      this.notes.push(`${this.done.dated} file${this.done.dated > 1 ? 's were' : ' was'} identical, byte for byte: ` +
        'only the date was corrected, nothing was copied.');
    }
    if (this.done.already) {
      this.notes.push(`${this.done.already} file${this.done.already > 1 ? 's were' : ' was'} already at the destination ` +
        '(same size and date), written there since the comparison by another pair or job, and left as is.');
    }

    // A checksum list is a list of fingerprints that were CHECKED. With the
    // read-back off for a server, nothing checked anything on that side, so
    // there is no list to write — and saying so is the point: a sidecar full
    // of fingerprints nobody verified is exactly the false proof this program
    // exists to avoid.
    if (this.cfg.writeChecksumList && !this.stopped && plan.copy.some(c => !this.verifies(c.to))) {
      this.notes.push('No checksum list was written: reading files back is turned off for this job, ' +
        'so nothing was checked. Turn it back on to get a list.');
    }

    // 4. verify — one pass over everything that was copied, exactly like
    //    ingesto: copy first, then read the whole lot back. The fingerprint of
    //    each source was captured while writing; here we re-read the file from
    //    its final location and compare.
    if (this.toVerify.length && !this.token.cancelled) {
      this.phase = 'verify';
      this.current = '';
      this.plan.verifyBytes = this.toVerify.reduce((t, i) => t + (i.size || 0), 0);
      this.emit(true, 'Verifying…');
      const vLanes = this.laneCount(this.toVerify[0].side, this.toVerify[0].side);
      // keepGoing: a mismatch on one file used to end the pass, leaving every
      // file after it copied but never read back — and recorded as
      // synchronized all the same.
      // Skip check (1.1.2): the read-back stops, the file being read included,
      // and the run goes on to its end. What was not read back is left out of
      // the database by dropUnproven() below, like any unproven copy.
      const t = this.token;
      const vToken = { get cancelled() { return !!(t.cancelled || t.skipCheck); }, get paused() { return t.paused; } };
      await this.runLanes(this.toVerify, vLanes, async (item, lane) => {
        await this.gate();
        if (vToken.cancelled) return;
        this.current = item.rel;
        this.way = item.side;
        this.inFlight++;
        const node = item.node || {};
        node.rs = { p: 'verify', f: 0 };
        this.emit(false);
        const fsx = this.fsFor(item.side, lane);
        try {
          const flushed = item.flushed ? true : await fsx.flush(item.path);
          if (flushed === false && !this._flushWarned) {
            this._flushWarned = true;
            this.notes.push('The write cache could not be flushed on this volume, so the ' +
              'verification read may have been served from memory rather than from the medium.');
          }
          // (0.9.1) Asked of the server first: it reads its own copy and says
          // what it holds, so nothing crosses the link a second time. A server
          // that cannot (no shell on the account, no HASH command) says null
          // and the file is read back as before.
          let viaServer = false;
          if (item.serverDigest && typeof fsx.serverHash === 'function') {
            let theirs = null;
            try { theirs = await fsx.serverHash(item.path, item.serverAlgo, item.size); } catch (_) { theirs = null; }
            if (theirs) {
              if (theirs !== item.serverDigest) throw new Error(`Checksum mismatch (${item.serverAlgo}, computed by the server).`);
              viaServer = true;
              this.serverChecked = (this.serverChecked || 0) + 1;
              this.done.workBytes += item.size || 0;
              this.emit(false);
            }
          }
          if (!viaServer) {
            const verifier = await this._hasher('verify', lane, item.algo);
            let got = 0;
            const back = await hashStream(fsx, item.path, verifier,
              b => {
                this.done.workBytes += b; got += b;
                node.rs = { p: 'verify', f: item.size ? Math.min(1, got / item.size) : 0 };
                this.meter.add(b); this.emit(false);
              }, vToken, item.size);
            if (back !== item.digest) throw new Error(`Checksum mismatch (${item.algo}).`);
          }
          item.ok = true;
          node.rs = { p: 'verified', f: 1 };
          item.entry.check = viaServer ? 'server' : 'read';
          await this.keepDate(fsx, item);
          if (this.cfg.writeChecksumList) {
            this.checksums[item.side].push({ rel: item.listRel || item.rel, hash: item.digest, size: item.size });
          }
        } catch (err) {
          // `finally` below decrements too: doing it here as well sent
          // inFlight negative in the progress payload.
          // Skipped or stopped: copied, never read back.
          if (/cancelled/i.test(err.message || '')) { node.rs = { p: 'copied', f: 1 }; return; }
          item.ok = false;
          node.rs = { p: 'err', f: 1 };
          item.entry.check = 'failed';
          this.done.errors++;
          this.errors.push({ rel: item.rel, message: err.message || String(err) });
          // The file already carries its final name, so the database must NOT
          // record it as synchronized — the next run has to look at it again.
          this.applied.delete(item.rel);
          this.halt(err);
        } finally {
          this.inFlight--;
        }
        this.emit(false);
      }, true);

      if (this.serverChecked) {
        this.notes.push(`${this.serverChecked} file${this.serverChecked > 1 ? 's were' : ' was'} checked by the server itself ` +
          `(it computed the checksum of what it holds), not read back over the link.`);
      }
      if (this.redated) {
        this.notes.push(`The destination changed the date of ${this.redated} file${this.redated > 1 ? 's' : ''} ` +
          'after the copy (the write cache of a network share); syncto set the original date back.');
      }

      // Anything copied but NOT read back must not be recorded as
      // synchronized: the database is what makes the next run skip a file, so
      // a file whose proof was never taken has to be looked at again.
      if (t.skipCheck && !t.cancelled) {
        this.checkSkipped = true;
        if (this.cfg.writeChecksumList) {
          this.notes.push('The check was skipped: the checksum list names only the files that were read back.');
        }
      }
      this.notReadBack = this.dropUnproven();
      // Not back to 'copy': what follows writes nothing, and the interface
      // must not flash green again as if a new file were being transferred.
      this.phase = 'cleanup';
    }

    // 5. delete folders, deepest first
    if (!this.stopped) for (const { n, side } of plan.rmdir) {
      if (this.token.cancelled) break;
      this.current = n.rel;
      try {
        let how;
        try { how = await this.dispose(side, n, true); }
        catch (e) { throw e.keptForBin ? e : this.explainRefusal(e); }
        this.done.deleted++;
        this.record(n, true, { side, deleted: true });
        this.report.deleted.push({ rel: this.relOn(n, side), side, size: 0, how, folder: true });
        this.applied.set(n.rel, { ok: true, deleted: true });
      } catch (err) {
        if (err.keptForBin) continue;
        this.notDeleted.add(this.absNode(n, side).normalize('NFC'));
        this.record(n, false, { side, error: err.message || String(err) });
        if (this.halt(err)) break;
      }
      this.emit(false);
    }

    // 6. (the .syncto_tmp files a previous run left behind are swept at the
    //    start since 0.9.0: half-written copies, never user data, hidden by
    //    the comparison, so nothing else would ever remove them.)

    // Prune stale revisions once everything else is done.
    for (const side of ['left', 'right']) {
      const v = this.versionerFor(side);
      if (v) { try { await v.prune(m => this.notes.push(m)); } catch (_) {} }
    }
  }

  // (0.9.0) A symbolic link found under a scratch name ("clip.mov.syncto_tmp")
  // is not a leftover of ours: somebody put it there, and a copy would write
  // through it. Removed (the link only) before anything is written.
  async dropLeftoverLinks() {
    const list = this.leftovers || [];
    const links = list.filter(x => x.type === 'symlink');
    if (!links.length) return;
    for (const item of links) {
      try { await this.side(item.side).fs.unlink(item.path); } catch (_) {}
    }
    this.leftovers = list.filter(x => x.type !== 'symlink');
    this.notes.push(`Removed ${links.length} link${links.length > 1 ? 's' : ''} found under syncto's temporary names ` +
      `(nothing is ever written through a link).`);
  }

  async sweepLeftovers() {
    const list = this.leftovers || [];
    if (!list.length || this.token.cancelled) return;
    let n = 0, bytes = 0;
    for (const item of list) {
      const fsx = this.side(item.side).fs;
      try { await fsx.unlink(item.path); n++; bytes += item.size || 0; }
      catch (_) { /* gone already, or not ours to remove */ }
    }
    if (n) {
      this.notes.push(`Removed ${n} leftover temporary file${n > 1 ? 's' : ''} ` +
        `(${(bytes / 1e9).toFixed(2)} GB) from an interrupted run.`);
    }
  }
}

module.exports = { SyncRunner, RateMeter, copyStream, streamCopy };
