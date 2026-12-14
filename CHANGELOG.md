# Changelog

All notable changes to syncto are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versioning follows [Semantic Versioning](https://semver.org/lang/fr/).

## [1.2.2] — 2026-12-14

### Changed

- **COMPARE, SYNCHRONIZE and INTEGRITY stay in place**, centred at the bottom
  of the window. The strip of a comparison or a run opens above them instead
  of pushing them up, and during a run they stay on screen, disabled.
- **The next step glows**, as INSERT YOUR CARD does in ingesto: COMPARE when
  nothing (or nothing current) is compared, SYNCHRONIZE when the comparison
  found work, nothing when all is in sync.
- **The comparison's counts are back under the list.**
- **Footer**: the version on the left, the just edit. wordmark on the right,
  a link to www.just-edit.fr. The GitHub link is in the menu.

### Fixed

- **A name a NAS refuses to delete** now points to the NAS's own web file
  manager (or another computer): the Finder may only hide such a file.

## [1.2.1] — 2026-12-14

### Fixed

- **Files with accents or Arabic letters in their names could not be deleted
  on a network share** ("ENOENT: no such file or directory, unlink"), and
  every folder above them stayed. Such letters can be written two ways in
  Unicode, and macOS's SMB client may list a name one way and then refuse to
  delete it that way. syncto now tries the other way when a deletion answers
  "no such file" for an item that is there; if the share refuses both, the
  error says so and asks to delete it by hand. Reported on a TerraMaster NAS
  ("Haïkus.pdf").

## [1.2.0] — 2026-12-14

### Changed

- **The run in the list.** During a synchronization each row fills as its
  file goes, as in ingesto: green while it is copied, blue while it is
  verified, red when it is deleted or fails, with its state in a new STATE
  column (`COPY 42%`, `copied`, `VERIFY 42%`, `✓ verified`, `deleted`,
  `failed`). The rows stay until the run ends (they used to leave the list as
  they landed, so nothing showed during the verification), and the list
  follows the files in progress until you scroll it yourself.
- **A quieter run strip.** One ring and one figure for the whole run; the
  step going on carries its own percentage. The errors are a red badge beside
  the title, shown only when there is one; a click shows the first failed
  row. The first tile names the pair going on and which way the files go.
  PAUSE, STOP and SKIP CHECK are the same size, on one line. Gone: the second
  ring, the bar at the top, the file line during the copy, the Removed and
  Errors tiles, the breathing outline.
- **The action row.** COMPARE, SYNCHRONIZE and INTEGRITY, the same size,
  under the list, with the counts of the comparison on their left. INTEGRITY
  left the modes row.

## [1.1.12] — 2026-12-14

### Fixed

- **A deletion the system refuses now says why.** When a folder is locked in
  the Finder (Get Info › Locked) or read-only, every file in it failed with a
  bare "EPERM: operation not permitted", and every folder above them claimed
  to hold items "outside this synchronization (excluded by a filter…)", which
  was wrong. Now the file says that macOS refused to delete it and that it, or
  a folder above it, is probably locked; on Windows, that it is read-only, in
  use or not allowed. It is no longer retried: a locked file gives the same
  answer every time. A folder held back by such files names them as "could
  not be deleted (see its error)"; the "outside this synchronization" sentence
  is kept for what the run never touched.
- **The selected rows of the overview were barely visible.** They now have a
  clear outline, a light tint and the name in white.

### Changed

- **Colours, as in ingesto**: copying is green, verifying is blue. COMPARE,
  which was blue too, is now violet: its button, its strip and its ring.
- **One name per function.** "Verify" is the read-back of a run everywhere:
  the toolbar switch (was "Read back"), the strip (`VERIFY 42%`, was
  `READ BACK`), the title and the step. The button that checks a folder
  against its checksum list is now **INTEGRITY** (menu: *Check folder
  integrity…*). The comparison after a run says COMPARING (was CHECKING,
  which read like the verification). Saved jobs and settings are unchanged.

## [1.1.11] — 2026-11-29

### Fixed

- **Windows: empty folders on Mac drives read through MacDrive were reported
  as unreadable** ("ENOENT: no such file or directory"), though Explorer opens
  them. Such a driver returns nothing at all for an empty folder, and Windows
  then answers "no file found". syncto now checks the folder itself: when it
  is there and is a folder, it is read as empty. A folder that is really
  missing is still an error. Reported by Manuel López (Sony `AXSTMP`
  folders).

## [1.1.10] — 2026-11-29

### Changed

- **Folders the comparison could not read are shown at once**, on a card
  listing them, with what SYNCHRONIZE will do. They were mentioned in one line
  of the status bar, and the run was refused only when it started. Reported
  by Manuel López (Windows 11, MacDrive).
- **UPDATE no longer refuses to run over such folders.** It never removes
  anything, so it goes ahead without them and lists them among the errors of
  the run. MIRROR, 2 WAYS and CUSTOM still refuse.

## [1.1.9] — 2026-11-26

### Fixed

- **A MIRROR to a NAS no longer ends in errors for folders it cannot remove
  because of the Finder or of the NAS recycle bin.**
  - The hidden `Icon` file of a folder with a custom icon is now a Finder
    file, like `.DS_Store`: ignored by default, and removed with its folder.
    A NAS recycle bin refused it, and the folder stayed with an error.
  - A folder that holds nothing but the volume's recycle bin (`#recycle` on
    Synology, `@Recycle` on QNAP, `$RECYCLE.BIN`, `.Trashes`) is kept, as
    before, but said in one note instead of one error per folder. syncto
    still never empties a recycle bin.

## [1.1.8] — 2026-11-26

### Fixed

- **Windows: Mac drives read through MacDrive (APFS, HFS+) looked empty.**
  Windows lists files that carry a reparse point as links, and such drivers
  put one on ordinary files and folders; syncto leaves links out. The type of
  each item now comes from the file itself, as Explorer sees it. Reported by
  Manuel López.

### Changed

- **The progress ring covers the whole synchronization.** The big figure and
  the thick ring no longer go back to 0 at each folder pair: they follow the
  whole run, every pair, copy and read-back together. The thin outer ring and
  the line under the figure follow the step going on (COPY, READ BACK).

### Added

- **A folder pair's heading takes the gestures of a folder**, in the grid and
  in the overview: its box includes or excludes the whole pair, a click
  selects it for Space or the right-click menu (Exclude temporarily, show its
  folders), and a double-click in the overview shows that pair alone in the
  grid.

## [1.1.7] — 2026-11-21

### Added

- **Export report** on the card that closes a run: a PDF of that run only.
  It lists the job, mode, source, destination, start, end, duration and
  result, then every file copied with its size, its check and its XXH64,
  and what was removed or moved. Light: one font, no image. Asked by Manuel
  López, for a record of each day's transfers on a shoot.

## [1.1.6] — 2026-11-15

Fixes from the code review of 15/11/2026.

### Fixed

- **A filter applied after a copy from the COMPARE panels** could plan the
  deletion of the file just copied. syncto now compares again in that case,
  and after a synchronization.
- **A second filter brought back Finder and Office temp files** that were
  turned off, and MIRROR then deleted them on the other side.
- **Companion**:
  - the "never more than half" rule is checked on each folder pair, so a pair
    being emptied is no longer hidden by a large one with nothing to do;
  - one request at a time: a second press while a job opens is refused,
    instead of running the wrong job or ending with the after-run action;
  - the job runs as saved: a job open with unsaved changes, or untitled with
    folders in it, refuses the request instead of being run or lost;
  - refused with a dialog open (Settings included, even opened during the
    comparison), during Verify, and when it would delete files permanently
    where syncto asks first;
  - an update notice no longer blocks it;
  - a request Companion stopped waiting for no longer runs anyway;
  - turning the server off right after turning it on leaves it off;
  - a server error can no longer crash the app;
  - the list of jobs no longer waits on a share that does not answer.
- **The Companion module reconnects** when syncto is quit or restarted.
- **FTP**:
  - a comparison after a network drop no longer hangs;
  - on a server that limits connections, a run right after a comparison
    keeps its own transfer connections instead of falling back to a single
    one for good;
  - a connection is no longer left open when a comparison is cancelled while
    it reconnects;
  - a file with a very long name can be replaced on Windows servers.
- **SFTP**: an upload to a server that stops answering ends with a network
  error after a minute instead of waiting for ever.
- **The checksum list** no longer keeps the old line of a file rewritten
  without being read back (Read back off, SKIP CHECK): Verify no longer
  reports a false mismatch.
- **Right-click filters during a run**: greyed out. They were saved and
  announced, but the run copied those files anyway.
- **COMPARE mode**: the sidebar can be resized again.
- **CLOSE on the open job** keeps the job settings for the blank one, as NEW
  does.
- **RETRYING** with several transfers: one transfer that stops waiting no
  longer clears the wait of another, and the seconds count down.
- **Undo** after removing a pattern keeps the filter as it was written.
- A failed **Save & close** says so in the status bar.

### Changed

- **SKIP CHECK** skips the read-back of the folder pair being checked; the
  next pairs are read back.
- **Moves without history** are not used when the job compares by content.
- **Read back** cannot be changed while auto-sync is armed.
- **Remote control › Allowed addresses**: the computers running Companion,
  when **Other machines** is on. Empty: any computer that has the key.
- Comparisons use less memory and time: the copy kept for instant filters is
  lighter, and none is kept when Windows-safe names are on.
- The search field is "Filter…" and takes the room left in the toolbar.
- A server connection refuses to open if no check of host keys or
  certificates is set up (the app always sets one).

## [1.1.5] — 2026-11-15

### Changed

- **A filter that only narrows the comparison is applied at once**, without
  reading the folders again: an exclusion added (by right-click or in the
  Filter window), Finder files or Office temp files turned on, an include
  pattern taken out. On an FTP or SFTP server this saves the whole comparison.
  Directions, moves and counts are decided again exactly as after a scan. A
  filter that lets more through still compares again.
- **Settings, reorganized** (Noar): two tabs, **This job** (saved in the
  `.syncto` file) and **syncto** (every job: notifications, Companion), and in
  the job's tab one card per category with its title and icon: Moves, Copy,
  Errors, Deletion, Servers and shared folders.
- **Settings: Save & close** writes the job's file (it was **Close**, which
  applied the settings without saving them). An untitled job reads **Apply &
  close**; Escape applies without writing.
- **FTP and FTPS: comparisons up to about three times faster.** Folders are
  listed three at once (two more connections while the tree is read, closed a
  few seconds later), as in filo. Measured with 40 ms of latency: 201 folders
  in 6.0 s instead of 16.9 s. A server that allows a single connection is
  listed on that one.
- **Read back is a switch in the toolbar**, beside Filter and Auto-sync, to
  turn it on or off from one run to the next. It left Settings. On narrow
  windows the view switches read "identical" and "excluded".
- **Toolbar: every switch on one line.** The labels (Compare by, Filter, Read
  back, Auto-sync) share one line and every control, the view switches and the
  search field included, is centred on the next.
- **Settings: more room above each category title.**
- **Auto-sync: the minutes field holds its unit** ("30 min" in one box).

### Fixed

- **The glow of the run strip and of the big buttons was cut flat at the
  bottom** (auto-sync armed, comparing, synchronizing), and on the left in
  COMPARE mode. It is drawn in full; nothing moves.

## [1.1.4] — 2026-11-09

### Fixed

- **Windows: files whose path is too long for the recycle bin** (over 260
  characters) are deleted permanently, as Explorer does, instead of being left
  in place. The confirmation says how many before the run, the notes after.
- **A refusal of the recycle bin is no longer retried**: it gives the same
  answer every time, and each refusal cost two waits of five seconds, so a run
  with many of them looked frozen.
- **A run waiting to retry a file says so**: the strip turns orange and reads
  RETRYING, with the attempt and the wait.

## [1.1.3] — 2026-11-07

### Changed

- **A new job takes the settings of the job that is open** (read-back,
  checksum list, transfers, retries...), not the factory defaults. Its folders,
  mode and filters are its own.
- **The checksum list is now `syncto-checksums.xxh64`**: plain xxhsum lines,
  no comment lines, so `xxhsum -c` and other tools read it. A
  `syncto-checksums.txt` written before is still read by Verify, never
  deleted, and its lines are carried into the new list.

### Fixed

- **A name or a path cut short shows in full** when the pointer rests on it:
  in the COMPARE panels, the list, the two folders of a pair and the file line
  of a run.
- **Choosing a folder on a server** no longer reads the folder again at each
  click: the list no longer empties and comes back. One click selects, a second
  one goes in, as before.

## [1.1.2] — 2026-11-06

### Added

- **Settings › Read files back**, for every destination: local disks, mounted
  NAS and servers. On by default. Off, nothing is read back, no checksum list
  is written, and the summary and the phone notification say so. It replaces
  the servers-only switch; a job that had it off for its servers keeps it off.
- **SKIP CHECK** during the read-back: it ends the read-back and lets the run
  finish (a MIRROR still removes its folders). The summary says how many files
  were verified and how many were not read back; the next comparison looks at
  those again.

### Changed

- The run's **CANCEL** button is now **STOP**: it stops the run.

## [1.1.1] — 2026-11-05

### Added

- **Filter › Office temp files**, on by default. syncto ignores the owner file
  Word, Excel and PowerPoint put beside an open document (`~$Keynote.pptx`),
  Word's working files (`~WRL0001.tmp`, `~WRD0002.tmp`) and LibreOffice's lock
  (`.~lock.Budget.ods#`). Copied, they made the other side believe the document
  was open. Turn the switch off to copy them like any file.

### Fixed

- **Paste works in the text fields on macOS** (issue #1). Cmd+V did nothing
  in the server, user name and password fields, or anywhere else: the menu had
  no Edit menu, and on macOS that is where the keyboard shortcuts for undo,
  cut, copy, paste and select all come from. The menu now has Edit.

## [1.1.0] — 2026-11-05

### Added

- **Remote control for Bitfocus Companion.** Settings › Remote control turns on
  a small HTTP server (port 7531, this computer only unless *Other machines* is
  on, protected by a key). It can start a saved job (compare, or compare then
  synchronize), stop, pause, resume, and send the state, the progress and the
  last result as they change.
- **Companion module** in `companion/`, built by `build_companion.command`:
  actions, button colors (comparing, synchronizing, paused, error), variables
  (progress, time left, speed, last result) and one preset button per job.
- A run started from Companion is refused when it would remove more than half
  of the files, while a dialog is open, or while syncto is busy. It never shows
  the end-of-run window, so nothing waits for a click at the console.

## [1.0.0] — 2026-11-05

### Added

- **Filters are easy to undo.** The right-click menu now lists the patterns
  in the filters under *Remove from the exclude filter* (and *… include
  filter*): one click takes a pattern out and compares again. After a pattern
  is added or removed by right-click, the status bar says so, with **Undo**
  and **Edit filter**. A file hidden by the exclude filter is not in the
  comparison, so there was no row to right-click to bring it back.

### Changed

- **Buttons say what they do.** *Replace* (copy from the COMPARE panels, it
  was *Copy*), *Sleep now* / *Shut down now* / *Quit now* (was *Do it now*),
  *Keep paths* / *Update paths* for a missing folder (was *Leave them as they
  are* / *Apply*), *Download* for an update (was *Get it*), *Apply filter*
  (was *Apply*), *Use folder* (was *Use this folder*).
- The publishing script is no longer sent to GitHub.

## [0.9.9] — 2026-11-04

### Added

- **Finder files, an option** (Manuel López). `.DS_Store`, `Thumbs.db` and
  `desktop.ini` were always ignored, and nothing in the app said so: a MIRROR
  checked with another tool seemed to miss files. **Filter › Finder files**
  (on by default, so nothing changes) can now be turned off for an exact
  mirror. The Filter window also lists what is always ignored: the volume's
  own folders, the recycle bins and syncto's own files.

### Changed

- **The Filter window is short and plain**: three examples instead of a page
  of syntax rules (the full syntax stays in the README).

## [0.9.8] — 2026-11-04

### Added

- **Moves without history** (Manuel López; Settings › Main, off by default,
  MIRROR only). A drive reorganized by hand had to be copied again: moves were
  only recognized from the history of a previous run. Now a file only in the
  source and a file only in the destination with the same name, size and date,
  each without another such twin, are one file moved: the destination copy is
  renamed into place, from the first run, nothing travels again. Anything
  ambiguous (twins of the same name, size and date; another date) is copied
  and deleted as before. The moves show in the grid and the confirmation as
  "Move (rename)".
- **A move checks the file it renames is still the one compared** (size and
  date): one changed meanwhile is not renamed over the new name. This applies
  to the moves found from the history too.

## [0.9.7] — 2026-10-28

A full review of 0.9.6 (engine, security, window, speed), every finding
reproduced, and the fixes Noar chose: all four lots.

### Fixed: files

- **A comparison started during a copy from the COMPARE panels** (Cmd+R
  while its dialog was open, or while it waited for a server) got the
  copy's operations put back onto its new rows: a MIRROR run afterwards could
  delete files that were equal on both sides. The engine now runs one
  operation at a time (compare, synchronize, copy, clear leftovers, the check
  before a run), and a copy keeps to the comparison it started from.
- **The same race could replace another file than the one picked**: the
  rows a copy works on now belong to one comparison, and are refused after a
  new one ("pick them again").
- **Compared by content or size, a copy replaced a newer file** at the other
  side: no date was looked at. It is kept, as with time and size.
- **STOP during the copy pass** recorded the files copied but not yet read
  back as synchronized (only a STOP during the read-back was handled). This
  was true of every synchronization, not only the copies.
- **Two copies in a row in a TWO WAY job** could undo what the first had
  recorded when the dates could not be kept, and turn it into a false "both
  sides changed" conflict.
- **The first copy in a TWO WAY or UPDATE job never synchronized** wrote a
  database of the few rows it copied, and every other difference became a
  conflict. It writes none now; the first synchronization does.
- After a copy, the copied rows take the direction a new comparison gives
  them, and a name renamed for Windows has nothing left to rename.
- The same folder sent many times to a copy walked its contents each time.

### Changed

- **A file with the same date and another size can be copied** from the
  panels (Noar), after the dialog. It was offered, then never copied.
- **Files changed on both sides since the last TWO WAY run are left alone**
  by a copy and counted, to be resolved in the grid (Noar).

### Fixed: window

- A comparison cancelled in COMPARE mode showed the part scanned as if it
  were everything.
- At the smallest window size the COMPARE panels had no room left (0 rows):
  they keep a dozen rows and the column scrolls; the date column goes when the
  panels are narrow; the four mode names were cut ("2 WA", "MIRI").
- After a change of mode or folders, the grid went on showing the old plan
  (red deletions of a MIRROR under UPDATE): it shows "Compare again".
- STOP during a copy said "Copy failed"; it says "Copy cancelled".
- A double click on a chevron opened the folder and closed it again.
- With several pairs, the panel footers counted every pair; "newer here"
  included "different" files.
- In COMPARE mode the overview listed the plan of the synchronization mode
  kept for later; it lists what differs.
- The keyboard: Shift+arrows extend the selection; Home, End, Page Up and Page
  Down; the menu key or Shift+F10 opens the copy menu; the focus comes back to
  the panels after the menu and after a copy.
- The menu shortcuts (Cmd+R...) do nothing while a dialog waits; "Invert all
  directions" does nothing in COMPARE mode; another job opens unfiltered; a
  folder hidden by the filter, opened from the overview, brings everything
  back and says so.
- Dark scrollbars in the panels; "equal" everywhere (the chip said
  "identical"); the COMPARE tooltip no longer says "nothing is written"; the
  pair's name is a title, not an empty field; no "Removed" tile during a copy;
  the panels do not change while a copy runs.

### Speed (COMPARE mode, large NAS)

- **Cmd+A then right-click froze the window** (2.5 s on a folder of 50 000
  clips, 30 s after "Expand differences"): a few milliseconds now.
- **Every click sent the whole tree to the window** (10 to 30 MB, up to 0.8 s):
  the engine keeps the open folders and sends a skeleton of a few bytes per
  row; the details come for the rows on screen. About 2 MB at most.
- First display 0.25 s faster and 14 MB lighter (an index nobody used); the
  folder counts take a few hundred KB instead of 10 to 18 MB; a search no
  longer works out the hidden grid at every key, nor lowers 400 000 names.
- A dry run (the question before a copy) no longer throws away the counts
  kept for the panels and the grid.

### Security

- The push script also keeps back App Store Connect API keys (`.p8`), SSH
  keys, `.netrc` and Java keystores.

## [0.9.6] — 2026-10-28

Manuel López's second round on the COMPARE mode, with Beyond Compare as his
reference. Mockup validated by Noar.

### Changed

- **COMPARE is a tree.** Both sides on the same rows: an item missing on one
  side leaves a blank, hatched row there, so the two sides always line up.
  Folders open and close in place (chevron, double-click, Enter, Left and
  Right arrows) and the rest of the structure stays visible. *Expand
  differences* opens every folder present on both sides that has differences
  inside (a folder on one side only stays closed: all of it differs, its line
  says so); *Collapse all* closes everything. The two sides scroll together.
  The overview on the left opens a folder in the tree and brings it on screen.
  A search shows what matches and opens the folders on the way to it.
- **Status readable at a glance**, on the name and the icon. filo's codes stay:
  yellow = only on this side, green = newer on this side (the older copy in
  front stays plain). Identical items fade to grey. A folder with differences
  inside is blue and shows how many, in place of the small dot.
- **All / Equal / Different** at the top, in place of "Differences only".
  Different gathers every kind of difference; the chips at the bottom still
  narrow to one kind.

### Fixed

- **Opening Filter or Settings emptied both COMPARE panels** (Manuel López):
  those windows reload the job on screen, and that reset the view although
  the comparison was still good. Only a comparison that no longer matches
  the folders resets it now.
- **Filter has a Cancel button**, beside Apply. Escape already left without
  applying; nothing on screen said so.

## [0.9.5] — 2026-10-27

### Added

- **COMPARE mode**, asked for by Manuel López: compare two folders or volumes
  side by side without synchronizing anything. Next to VERIFY in the modes
  row. After a comparison, two panels show one folder of the source and the
  same folder of the destination; opening a folder (double-click) on one side
  opens it on the other, as filo's synchronized browsing does, with its codes: a yellow name is
  only on this side, a green name is newer on this side. A dot after a folder
  says something differs inside it. The chips count what is only in the
  source, only in the destination, newer on either side, different and
  identical; a click shows that category alone, and "Differences only" hides
  what is identical. The overview jumps to a folder, "Filter the view" filters
  the names, a right-click reveals a row in the Finder / Explorer.
  SYNCHRONIZE and auto-sync are disabled, leftovers are not cleared, and the
  engine refuses to synchronize such a job. The job keeps its synchronization
  mode for when one is chosen again, and a job saved in COMPARE mode reopens
  in it.
- **Copy item by item from the COMPARE panels** (Noar): right-click a
  selection, *Copy to destination* or *Copy to source*. Folders go with their
  contents, and folders missing on the other side are created on the way.
  Missing files are added, older ones replaced; nothing is deleted and a newer
  file is never replaced (counted and left alone, like excluded files and
  conflicts). A dialog asks first only when files are replaced, and says
  where the replaced versions go. The run is the engine's own, restricted to
  those rows and to their pair: same checks, lock, read-back and report. The
  panels are updated from what was copied, without a new comparison.
- **Several rows at once** in the panels: Cmd/Ctrl-click, Shift-click,
  Cmd/Ctrl+A.

## [0.9.4] — 2026-10-24

A full review of 0.9.1 to 0.9.3 (bugs, security, window, speed), and the
fixes Noar chose from it.

### Security

- **A password saved for an FTPS server was offered in clear to an `ftp://`
  address naming the same host and port** (a job received from someone else
  was enough). Saved FTP passwords are now kept per protocol.
- **A server whose certificate an authority signed could be replaced by an
  impostor with a home-made one**: it counted as a first visit, was trusted and
  pinned, and received the password. Such a server is now remembered as
  "signed by an authority", and a home-made certificate in its place is refused
  before anything is sent.
- Forgetting a plain FTP server erased the certificate pinned for the FTPS
  server on the same host and port.
- **A server announcing a small file and sending without end filled the
  destination disk** before the size check at the end. The copy now stops as
  soon as more than the announced size arrives.
- A password holding `@` or `/` typed in an address was cut at that character:
  the rest, or all of it, was written in clear in the preferences and the job.
- A password inside a received job replaced the one saved for that server.
- Saving a job wrote through a symbolic link planted as `job.syncto.tmp`.
- The engine now answers syncto's own window only, the window may change its
  job and layout in the preferences but not the servers or the remembered keys,
  and no browser permission (camera, location…) is ever granted.
- The packaged app is built with Electron fuses: it can no longer be run as a
  plain Node.js, be handed code through `NODE_OPTIONS` or `--inspect`, or load
  its code from anywhere but its own archive.
- `scripts/push_github.command` never sends `node_modules` (at any depth) nor
  anything that looks like a secret (`.env`, `.npmrc`, `*.p12`, `*.pfx`,
  `*.pem`, `*.key`, `*.cer`, provisioning profiles, keychains), and lists what
  it kept back.

### Fixed

- **FTP servers without MLSD (vsftpd, older IIS): a file could be neither
  replaced nor deleted there**, every time refused as "changed since the
  comparison". A server that cannot keep dates (no MFMT) now gets the files
  again in MIRROR when their dates differ, instead of an error.
- **FTP: a connection the server closed for inactivity was never reopened.**
  Reading the comparison for a few minutes before SYNCHRONIZE, or a long
  transfer, made every later file fail and left `.syncto_tmp` files on the
  server. It is now reopened, and idle connections are kept alive.
- **FTP: a server computing a checksum for over 60 s stopped the run** (the
  folder lock could not be refreshed meanwhile). The checksum is now asked on a
  transfer connection.
- **FTP: a server limiting the connections per account failed files** (with 4
  lanes, 8 connections were needed; at 4 nothing was copied). The lanes are now
  counted before the run, and a server allowing one connection works too.
- **Cancelling a copy from an SFTP server killed the connection**: the
  database was not written and the lock stayed on the server.
- FTP: a "busy, try later" answer to a stat counted as "absent", and a delete
  was reported done while the file stayed.
- FTP without MLSD: files over six months old (listed with a date and no time)
  and files on the other side of a daylight-saving change were copied again at
  every run. The exact date is asked when it is all that tells them apart.
- The server window: Cancel and Connect ran off the bottom of the window with a
  few saved servers; the address, login, key and name of the last server stayed
  in the fields.
- Browse on a pair left the server button lit and SYNCHRONIZE offered after
  replacing a server address.
- The summary and the phone notification said "read back (xxHash64)" for files
  the server had checked itself; they now say which.
- The bell could be green with no topic set.
- A long overview (thousands of folders) froze the window for about a second
  at every refresh; past 600 rows only the visible ones are drawn.

### Changed

- The Settings section "S-FTP" is now "Servers" (it applies to FTP too).
- No long dash ("—") in messages, labels and tooltips any more.
- Said more precisely than in 0.9.3: the faster comparison of folders with many
  sub-folders helps a mounted NAS share; an `ftp://` or `sftp://` address gains
  nothing (its listings go one at a time on one connection).

## [0.9.3] — 2026-10-22

### Changed

- **Faster on small files** (audit of 13/10/2026, lot E). A local file smaller
  than 4 MiB is read and written with a buffer the size of the file instead of
  a 4 MiB one: 3000 files of 2 to 150 KB copied 25 to 60 % faster in our
  measurement. Large files are unchanged. Servers are unchanged.
- **Faster comparison of folders with many sub-folders, on a slow link or a
  NAS.** While a folder is walked, the listings of its next sub-folders are
  already requested (eight at most). The comparison order, its results and the
  way an unreadable folder is reported are unchanged. With 40 ms per listing, 40
  folders took 470 ms instead of about 1640 ms. On a local disk there is no
  gain.
- **`scripts/push_github.command` no longer sends the maintainer's working
  files to GitHub**: `CLAUDE.md`, `AGENTS.md`, `ETAT_PROJET.md`, the `test/`
  folder and the `docs/` folder (its `screenshots/` stays, the README shows
  it). They remain in the project ZIP, so any AI can still resume the work.
  Where they were already on GitHub, the next push removes them (the history
  keeps them).
- README and CONTRIBUTING no longer point readers at files that are not in the
  repository.

### Removed

- The Linux screenshot scripts (`scripts/shots.js`, `shot-seed.js`,
  `shot-steps.js`, `shot-steps-lock.js`, `shots-linux.sh`, `shot-dataset.sh`),
  the `"shots"` npm script and the README section on regenerating the
  screenshots. They only worked in a Linux container, and one of them deleted
  folders under `/Volumes/`.
- Unused code: `certSummary` and `canResumeUpload` in the FTP client, and
  `hostKeyFor` in the preferences.

## [0.9.2] — 2026-10-21

### Added

- **A ntfy button in the title bar.** One click turns the phone notifications
  on (green bell) or off (struck-through bell). With no topic set yet, the
  click opens Settings on the topic field. The title bar now reads, left to
  right: ntfy, Settings, end action (it was end action, Settings). The bell and
  the switch in Settings always agree.

## [0.9.1] — 2026-10-14

filo's transfer engine now drives syncto's servers. SFTP reads and writes
faster on a slow link, and syncto speaks FTP and FTPS.

### Added

- **FTP, FTPS (explicit TLS) and FTPS (implicit TLS)** as server addresses:
  `ftp://`, `ftpes://` (explicit, port 21) and `ftps://` (implicit, port
  990). The server window has a Protocol list and, for FTP, a data mode
  (passive, or active for a server that needs it). Saved servers keep both.
  Built on `basic-ftp` (MIT), the protocol layer of
  [filo](https://github.com/noar-justedit/filo).
- **Server-side checksums.** While a file is copied to a server, syncto also
  computes its SHA-256 (SHA-1 or MD5 when that is all the server offers). In
  the verification pass the server is asked for the checksum of what it
  holds (`sha256sum` over SSH, `HASH` over FTP) and the two are compared: the
  file no longer crosses the network a second time. A server that cannot
  answer (no shell on the account, no `HASH` command) is read back as
  before. The run says how many files were checked by the server.
- **FTPS certificates are pinned the way SSH host keys are.** A certificate
  no authority signed is trusted the first time and remembered; a changed
  certificate is refused before the login is sent. Forgetting a server
  forgets its certificate.
- Test section 53: real FTP and FTPS servers in the test process, with
  options for the awkward ones (no MLSD, no MFMT, no HASH, a folder that
  cannot be entered).

### Changed

- **SFTP uses filo's pipeline.** The read depth grows with the round trip
  and the receive window follows it, so a long link no longer starves the
  transfer. Keyboard-interactive login is accepted. The host-key policy, the
  lock operations and the saved credentials are unchanged.
- The password of an SSH server is never offered to an FTP server of the same
  name; FTP entries are stored under their own key.
- A server's dates may be coarser than a second (a FTP listing without MLSD
  gives the minute): the comparison tolerance widens to match instead of
  copying everything again.

### Limits of FTP, by nature of the protocol

- Locks are best effort: FTP has no atomic exclusive create and no atomic
  rename, so two machines racing for one folder can both win.
- No symbolic links, no file ids (renames are copies), no trash (deletion is
  permanent).
- A file's date is kept only on servers that implement MFMT; the run says so
  when one does not.
- Up to eight connections to one server with four lanes (a control and a transfer connection per lane); 0.9.4 adapts to servers that allow fewer.

## [0.9.0] — 2026-10-13

A full audit of 0.8.9 (engine, security, window, speed), and everything it
confirmed: settings that could change the plan behind the confirmation,
writes through planted links, filters that stopped protecting folders, and a
window that hid what a run did.

### Fixed

#### Data and decisions

- **Clicking VERIFY erased the synchronization mode.** It sits in the modes
  row without being one; the job then ran, and was saved, as MIRROR.
- **Changing the mode or a comparison setting after a comparison kept the
  old plan.** Compare in MIRROR, click UPDATE: the confirmation said UPDATE
  and the MIRROR plan ran, deletions included. The engine now refuses a plan
  made with other settings (mode, comparison method, filters, move
  detection, date repair, Windows-safe names, custom directions), and the
  window drops it as soon as one of them changes.
- **The keyboard could change the plan during a run** (swap a pair, change
  the mode, add a pair, open Filter or auto-sync). The controls that shape
  the plan are now out of reach during a comparison and a run, keyboard
  included; the settings that shape it are greyed out.
- **Windows-safe names: a filter written with an item's real name stopped
  applying.** `/Archive: old/` matched nothing once the item was known as
  `Archive_ old`, and MIRROR deleted the folder it protected. A filter now
  matches either spelling.
- **A detected move could overwrite a file that appeared at its new name
  after the comparison.** Refused and reported, as a copy already was.
- **A live lock could be taken over when the NAS clock runs behind.** A lock
  is now judged old by the disk's own clock.
- **2 WAYS: deleting a file whose name was too long for the destination
  brought it back** under its short name. The short copy is deleted.
- Two pairs writing to the same destination: the second one stopped,
  copying nothing, when the first had already renamed a name for Windows.
- Rows that were unticked, filtered out, in conflict or set to "do nothing"
  were renamed for Windows anyway (on the source too, in "Both sides").
- A name both too long and refused by Windows, created on the destination,
  was not paired again with its copy at the source.
- The checksum list kept a renamed file under its old name (Verify Folder
  called it missing), and a name holding a line break (the Mac's `Icon` file)
  broke its line.
- A temporary file left inside a folder renamed in the same run stayed until
  the next run.

#### Security

- **No more writes through a symbolic link planted under a name syncto
  writes** (the database and its temporary copy, the checksum list, the
  recycle-bin probe, a file's temporary copy). Someone able to write in a
  synchronized folder could make a run overwrite any file of yours outside
  it. On macOS and Linux a write never follows a link.
- Environment variables are no longer expanded in a network path
  (`\\host\share\%USERNAME%`): a job received from someone else could send
  their values to that machine.
- A server password written after a leading space (`␠sftp://user:pass@host`)
  was saved in clear in the job and the preferences. It is moved to the
  credential store like any other.

#### Window

- With many pairs, COMPARE, SYNCHRONIZE and CANCEL went below the bottom of
  the window. The pairs now scroll in their card.
- A run stopped on an error said "Completed with 1 error"; it now says it
  stopped, and why (a name that could not be changed for Windows, or an
  error with "Continue on error" off). The reason comes first in the notes.
  With "Continue on error" off, the next pairs are not started.
- Lists cut short (errors, notes) say how much is missing.
- Renames for Windows are visible: in the list (blue, with the names they
  replace), a "Windows names" chip, the overview and the summary. A
  comparison planning only renames no longer says "Everything is in sync".
- Cancelling auto-sync's comparison no longer goes on to a run that fails
  and sends a "run failed" notification.
- Cancelling the check after a run is no longer reported as a failure.
- A failed call to the engine no longer leaves the window busy for good.
- The Errors and Notes panels show their scroll bar.
- Tooltips no longer stay on screen after their row is redrawn.
- Thousands separators in every count, in one format.
- Pair labels with right-to-left names keep source → destination.
- Words: source/destination in the row tooltips, "Continue on error",
  "Windows names"; shortcuts read Ctrl+ off a Mac.
- Colours: connecting to a server is blue, excluding is not red, the size
  bars of the overview are neutral; sentences in the text font.
- A window that opens takes the keyboard focus and keeps it.
- Clearing leftover locks shows the countdown.

### Changed

- **Faster with big folders** (measured at 400 000 rows): unticking 500
  folders at once 15.8 s → 0.06 s; scrolling the list with "show identical"
  28 ms → 4 ms a step; the database is no longer copied item by item
  (0.4 s) nor parsed twice when unchanged (about 1.4 s per side); move
  detection 0.8 s → 0.6 s; the list is filtered, not rebuilt, as files land.
  How files are read and written is unchanged.
- One fingerprint engine per lane instead of one per file.
- Leftover temporary files are swept at the start of a run instead of the
  end.

### Removed

- A bridge call between the window and the engine that had no handler, and
  unused styles.

## [0.8.9] — 2026-10-13

Windows-safe names: the names a Mac accepts and Windows refuses, renamed during
the synchronization, on the destination only or on both sides.

### Added

- **Windows-safe names** (Settings › Main). Names a Mac accepts and Windows
  refuses: `< > : " | ? *`, control characters, a trailing space or dot, and
  device names (CON, NUL, COM1…). Written to a share by a Mac, these come out
  on a PC as boxes or odd symbols. With the option on, each refused character
  becomes `_`, a trailing space or dot is dropped and a device name gets `_`
  (`CON.txt` → `CON_.txt`). Parentheses, commas, `&`, apostrophes and accents
  are legal on Windows and kept.
  - **Destination only**: names created at the destination are clean, and
    names already there are renamed in place. The source is never touched;
    every run pairs `a:b` at the source with `a_b` at the destination.
  - **Both sides**: the source is renamed too, before anything else is done.
    The confirmation lists what will be renamed in the source and warns that
    projects using those files (Premiere, Resolve, After Effects…) will lose
    their links.
  - Each rename is reported in the run's notes. Two names that become the same
    once cleaned (`a:b` and `a_b`) are both left out and reported. A rename
    that cannot be done stops the run before anything else happens.
  - A Mac's custom-icon file (`Icon` + carriage return, a file named "Icon"
    and a strange symbol on a PC) is left out: neither copied, renamed nor
    deleted.

## [0.8.8] — 2026-10-11

A complete review of the code, and everything it found that could lose data,
take a wrong decision, leak something, or mislead on screen. Also: long file
names, the end-of-run action and auto-sync, and Electron 44 (macOS 13 or
later).

### Fixed — data and decisions

- 🔴 **A file that could not be read for an instant during the comparison was
  taken as absent**: MIRROR then deleted the backup copy, 2 WAYS propagated a
  "deletion". It is asked again; if it still cannot be read the folder is
  reported and the run blocked (unless the item is filtered out or system
  litter).
- 🔴 **Pairs sharing a folder could lose an edit everywhere.** Before replacing
  or deleting a file, syncto now checks it is still the one the comparison
  saw; a file changed since is left alone and reported. A file already
  identical (written meanwhile by an overlapping pair or job) counts as done.
- 🔴 **A file the recycle bin refused was deleted for good**, with nothing said
  (and a version about to be replaced was lost on the retry). It is kept and
  reported.
- **A new file that got a deleted file's id back was taken for a move**: the
  destination kept the old content under the new name. A move now also needs
  the same date and an unchanged copy on the other side.
- **Comparison by content, 2 WAYS / UPDATE**: a difference neither side made
  (one copy damaged) is a conflict instead of being ignored at every run.
- **Two names differing only by case** (Linux, servers): neither is
  synchronized any more (MIRROR overwrote the backup of one with the other).
- A checksum list written with another algorithm is no longer emptied; lists
  are rewritten only on the side that changed.
- The same folder reached under two spellings in one job no longer stops the
  run ("lock lost").
- The history of a re-pointed pair is carried over only when neither folder
  has one under the new paths.
- A run cancelled before its read-back no longer records the copies as
  synchronized.
- Files named `constructor`, `__proto__`, `toString`… synchronize in 2 WAYS.
- 🔴 **Long file names failed with "ENOENT: no such file or directory"** (on
  Windows; "name too long" elsewhere). Every filesystem caps one name at 255
  characters, and the `.syncto_tmp` suffix used while a file is written pushed
  a 246-character name past it. The temporary name is now shortened when it
  has to be, so any name that fits at the destination is copied under that
  very name. Same fix for timestamped revisions and the SFTP parking name.
- **A name that fits nowhere is no longer refused.** A name over 255 bytes or
  255 characters (an Arabic title of 130 letters, say: two bytes each) is
  written at the destination under a shortened name,
  `<beginning of the name>~<8 characters>.<ext>`, and the run says so in its
  notes, once. The 8 characters come from the full name, so every later run
  pairs the two: updates go to the short copy, 2 WAYS brings its edits back
  to the original, MIRROR deletes it with the original. Renaming the original
  ends it. Folders are handled the same way.

### Fixed — security

- Opening a job received from someone else no longer makes Windows connect to
  a network path it names (which presents your login to that machine).
- A password saved for a server on port 22 is no longer sent to another port
  of the same server.
- A crafted `.syncto.db` placed in a synchronized folder can no longer exhaust
  memory; checksum lists are read up to a sane size.
- Nothing is written through a symbolic link sitting in the destination
  (files, folders, moves) — it could put files outside the chosen folder.
- Environment variables are no longer expanded in server addresses.
- *Reveal* shows a folder instead of opening it (a folder named Something.app
  would launch); an unused "open this path" channel was removed.

### Changed — auto-sync

- **The end-of-run action (quit, sleep, shut down) never fires while auto-sync
  is on**, whether the run was started by auto-sync or by hand. Auto-sync stays
  on and the status line says the action was skipped. Until now the first
  clean cycle turned auto-sync off and shut the machine down.

### Fixed — window

- The end of a run no longer drops the strip to 0 % / "undefined".
- Auto-sync runs show the right labels; every comparison starts from 0 %
  (CHECKING began at 99 %); PAUSED is not undone by a late update; waiting
  for another machine reads WAITING.
- Menu shortcuts (⌘T, ⌘N, ⌘O, F9) and Space do nothing during a run.
- Progress never goes past 100 %, ends at 100 % (also with the read-back off
  on a server, or a failed pair), counts runs that only delete.
- Escape in the Filter window leaves without applying; an error card no
  longer keeps "Compared again" from the previous run; the confirmation no
  longer says both "trash" and "no trash"; the verify ring starts uncoloured.
- Charter: disabled buttons look disabled, conflicts are orange (red is for
  deletions), ERRORS is red only above zero, "reduce motion" also stops the
  spinning ring and CANCEL's glow.
- Small windows keep the whole run strip; long file names no longer run under
  PAUSE / CANCEL; the server port field is narrow again.
- Counts have thousands separators; the Overview shows 123k with the exact
  count on hover; mode names are spelt as on their buttons; "Total ETA".

### Changed — platform

- **Electron 43 → 44** (44.7.0, Chromium 152, Node 24.21). One change reached
  syncto: copying a list (errors, notes, damaged files) now waits for the
  clipboard, which Electron 44 answers asynchronously, so a refusal is no
  longer reported as "copied".
- **macOS 13 (Ventura) or later is required.** Electron 44 does not start on
  older systems. The disk image used to declare macOS 11, already below what
  Electron 38 and later need; it now declares 13, so an older Mac refuses it
  at once instead of installing an application that cannot open.
  Windows 10 and Linux x64 are unchanged.

## [0.8.7] — 2026-10-07

Each pass of a run has its own name and its own ring, and a second ring shows
the whole run.

### Changed

- **The run strip names each pass and shows two rings.** The title reads
  *SYNCHRONIZING* while files are copied, *VERIFYING* while they are read back
  (in blue), *FINISHING* for the last tidy-up. The inner ring and the big figure
  follow the pass going on, from 0 to 100 %; a thinner outer ring, with
  *TOTAL x %* under the figure, follows the whole run. In a job with several
  pairs, each pair copies then reads back, so the inner ring starts again for
  each of them; the outer ring runs from start to end. A comparison still shows
  one ring.

## [0.8.6] — 2026-10-05 (never published)

A folder picked again keeps its two-way history, and syncto's own files no
longer show up in Windows Explorer.

### Fixed

- **A re-pointed pair keeps its history.** The synchronization history of a
  pair is filed under its two paths, so picking a folder again — a renamed
  drive, a volume that came back under another name, the relink window — started
  from nothing: in 2 WAYS, a file deleted on one side came back from the other.
  syncto now remembers the paths a pair had before the change and reads the
  history there, but only when both folders hold the same copy of it; pointing
  at a different folder still starts fresh, and swapping the sides is not
  mistaken for a re-point.

### Changed

- **`.syncto.db` and `.syncto.lock` are hidden on Windows.** The leading dot
  hides them on macOS and Linux; Windows ignores it, so both showed up in every
  synchronized folder. syncto now sets Windows' *hidden* attribute on them.
  `syncto-checksums.txt` stays visible: it is the proof of the read-back.
- The build launchers are now `build_mac.command` and `build_windows.command`,
  at the top of the folder.

### Added

- `scripts/push_github.command`: publishes the folder to GitHub, removals
  included, only for a new version, and holds `version.json` back until the
  Release exists.
- `AGENTS.md` and `ETAT_PROJET.md`: working rules and project state, for
  whoever (or whichever AI) picks the project up.

## [0.8.5] — 2026-09-30

Files copied to a NAS keep their date, a NAS with wrong dates can be repaired
without copying again, and the Overview selects with a click and a lasso.

### Fixed

- 🔴 **Dates on a NAS over SMB.** A Mirror left every file dated the day of the
  copy, even with *Preserve dates* on, and the next Mirror wanted to copy the
  whole folder again. The Mac keeps the end of a freshly written file in its
  cache and sends it later; the server then re-dated the file after syncto had
  set the date. syncto now has the Mac send the whole file first, sets the date
  after that, and checks it once more after the read-back.
- **Locks left behind by a force-quit.** On a NAS, taking over an abandoned lock
  failed with *"ENOTSUP … Delete it manually"*; it works now. A lock that was
  already old when the run starts is taken over at once instead of after the
  usual wait.

### Added

- **Correct dates only** (Settings › Main, off by default). When a file has the
  same size on both sides and only its date differs, syncto reads both copies
  byte for byte: identical → only the destination's date is corrected, nothing
  is written; different → copied as usual. Counted as *Dates corrected* in the
  summary. Pause and Cancel work while it reads.
- **Overview.** A click selects a folder; a double-click opens it (unfolds it and
  narrows the list to its contents); the arrow unfolds with one click without
  narrowing; a lasso selects every row the rectangle touches, Cmd/Ctrl adds to
  the selection, and the list scrolls near its edges.

### Changed

- ⚠️ A single click in the Overview no longer narrows the list on the right. Use
  a double-click for that.

Checks: 1106.

## [0.8.4] — 2026-09-30 (never published)

The first version of the NAS date fix, *Correct dates only*, resizable *Size*
and *Date* columns (grip on the left edge of each heading, double-click to
reset, widths remembered, wider date column by default) and an Overview that
empties during a run. Superseded by 0.8.5, which reworks the date fix (flush
before the date) and adds the lasso and the lock fixes. The comparison shows
its percentage without the *≈*. Checks: 1090.

## [0.8.3] — 2026-09-30

### Added

- **A volume that is not mounted stops the comparison** and names the drive
  (*"NAS_EDIT is not mounted (/Volumes/NAS_EDIT). It holds the destination of
  pairs 1 and 2…"*). Before, the missing folder read as an empty one and the
  comparison planned a copy of everything into it. A folder missing on a mounted
  drive is still a folder to create. On macOS an empty leftover folder in
  `/Volumes` counts as not mounted. Missing folders and volumes are red again.
- **The run happens in the window.** A strip at the bottom replaces the frosted
  overlay: SYNCHRONIZING (green while copying, blue while reading back), PAUSED
  (grey), COMPARING then CHECKING (blue). The list empties as files land; a
  failed file stays. Modes, folders and rows take no clicks during a run.
- **Settings fit on one screen**: Main, S-FTP, Deletion, Notifications. Up to 10
  simultaneous files on an SFTP server (4 by default).
- The chosen mode is outlined in its colour; VERIFY sits on the modes line;
  *When it finishes* moved to the title bar (power icon, changeable during a
  run); the open job is green in the Jobs list.

### Changed

- ⚠️ **Where there is no recycle bin, deletion is permanent** (most NAS shares,
  every SFTP server), and the confirmation says so before the run, naming the
  folders. "No trash? delete anyway" is gone.
- ⚠️ A self-hosted ntfy server that requires an access token no longer receives
  notifications; the token is erased from the preferences. The phone is now
  told after every run.

### Removed

- Reports (HTML, CSV, JSON); the summary and the checksum list remain.
- The diagnostic journal; what an older version wrote is deleted at first launch.

Checks: 1071.

## [0.8.2] — 2026-09-25

### Added

- **Linux**: an AppImage and a `.deb` (Ubuntu, Debian and derivatives), built on
  a Linux machine with `scripts/build-linux.sh`. Sleep and shutdown go through
  `systemctl`.

### Changed

- **Server passwords need a desktop keyring** (GNOME Keyring or KWallet). Without
  one, Electron falls back to a store encrypted with a key written in its own
  source; syncto refuses it and asks for the password at each connection.

### Fixed

- An intermittent test failure (about one run in thirty): the test SFTP server's
  generated host key was sometimes rejected by ssh2's own parser. Test-only; the
  application never generates keys.

Checks: 1065.

## [0.8.1] — 2026-09-24

### Changed

- **A colour per mode**: 2 WAYS blue (neutral), MIRROR orange (it removes: a
  decision), UPDATE green (never removes), CUSTOM grey (claims nothing). Red
  stays reserved for rows that will be deleted now.
- A crash in one section of the test suite no longer ends the whole run: it is
  named and the other sections still run.

Checks: 1050.

## [0.8.0] — 2026-09-24

Result of a full audit: security (SFTP host keys, relative paths), engine
defects, speed (×3–10 on the measured cases) and interface. The
`disable-library-validation` entitlement was removed. Checks: 1044. The detail
of each finding was kept in the private working notes, not in this file.

## [0.7.4] — 2026-09-21

The UI charter: three surfaces and no structural borders, a cyan accent
reserved for the logo, and the new *Loop* icon. Checks: 928.

## [0.7.3] — 2026-09-20

"After the synchronization: shut down" never worked. Neither did sleep.

### Fixed

- 🔴 **The machine was never asked.** The window sends two things — what to do,
  and whether the run finished cleanly — and the main process refuses to touch
  the machine unless the second is exactly `true`. The bridge between them
  forwarded only the first, so that check saw `undefined`, every request was
  turned down as *"the run did not finish cleanly"*, and nothing happened. On
  macOS and on Windows alike, since the day the setting existed: the fault was
  in neither operating system, which is why it looked like both were at fault.
- **macOS refused the request even once it was made.** Shutting down goes
  through System Events, which is an Apple event, and an application signed
  with the hardened runtime may not send one at all unless it says so: the
  `com.apple.security.automation.apple-events` entitlement and the sentence
  macOS shows in the permission prompt were both missing. They are there now.
  ⚠️ **The first run after updating will ask** for permission to control System
  Events — that prompt is the shutdown being allowed to happen. If it was
  refused once before, turn syncto back on in *System Settings › Privacy &
  Security › Automation*.
- **A refusal now names the panel that fixes it** rather than reporting
  "Not authorized to send Apple events", which points at nothing anyone can act
  on.

### Added

- The test suite reads the bridge and the main process side by side and fails
  when a channel is called with fewer arguments than its handler reads. That is
  the shape of this bug, and it could have been anywhere on the thirty-odd
  channels between the window and the engine.

## [0.7.2] — 2026-09-19

Transfers to a server, three times faster — and two copies of syncto that can
run side by side.

### Fixed

- **syncto asked a server ten questions for every file it copied.** Before each
  copy it confirmed the destination folder by stat'ing *every segment of the
  path*, file after file — five round trips to rediscover a folder it had just
  written four hundred files into. At 100 ms of latency that is half a second
  per file before a byte moves, and it is the main reason a plain FTP client
  looked so much faster. A folder confirmed once is now remembered for the run,
  two more redundant checks per file are gone, and the file id nobody can read
  over SFTP is no longer asked for: **10.2 requests per file → 5.0**.
- **"Data remaining" counted the read-back pass as well as the copy**, so it
  showed about twice the size of the folder the overview had just listed. The
  tile now follows the pass that is running and says which one it is: **Left to
  copy**, then **Left to verify**. The ring still counts both passes, because
  both take time.
- **Two copies of syncto shared one log file.** It is truncated at launch, so
  the second to start wiped the first one's log and the two then wrote into it
  at once. Each copy now has its own file, and a log left behind by a copy that
  has ended is swept up at the next launch.
- **Two copies of syncto overwrote each other's preferences.** Before writing,
  syncto now re-reads the file and lays only its own changes over it; what it
  did not touch keeps whatever the other copy put there.

### Added

- **Several files are copied at once on a server, each on its own connection**
  — Settings › Servers › *Files at a time*, four by default. One connection
  cannot go faster than the SSH window (2 MB, a constant inside the ssh2
  library) divided by the round trip: 20 MB/s at 100 ms, whatever the link.
  Opening several is the only way past it, and it is what a transfer client
  does. Local disks and mounted shares are untouched — they still copy one file
  at a time, because a spinning drive asked for four files at once seeks
  instead of reading.
- **The read-back can be turned off for servers** — Settings › Servers › *Read
  files back on a server*, on by default. On a server the verification is the
  whole file crossing the link a second time; turning it off roughly halves the
  time and leaves a copy nothing has checked, which is what an ordinary FTP
  client gives you. **Local disks keep their verification whatever this says.**
  A run with no read-back says so on the summary card, drops the Verify step
  from the run panel, and writes no checksum list for that side.
- **File › New syncto window** (⌥⌘N, Ctrl+Alt+N) starts a second copy: on macOS
  the Dock and the Finder refuse to. The folder locks needed nothing — a second
  copy of the same installation already reads the first one's lock as a live
  process, not as a leftover to clear.

### Measured

Against a real SFTP server with injected latency, 64 MB in 8 files at 40 ms:

| | time | rate |
|---|---|---|
| one file at a time, read back (0.7.1) | 16.3 s | 3.9 MB/s |
| four at a time, read back | 6.2 s | 10.3 MB/s |
| four at a time, no read-back | 4.4 s | 14.7 MB/s |

## [0.7.1] — 2026-09-14

Getting out of a narrowed view, and a run you can read from across the room.

### Fixed

- **Unticking a folder in the overview left the grid empty**, with the
  "Show everything" button as the only way out. Unticking takes the work away
  from that folder, so a grid scoped to it has nothing left to show. The window
  now asks the engine what is left and drops a scope that has nothing to
  display — from the tick box, from Space and from the context menu alike.
- **The wait at the end of a run had no name.** syncto compares both folders
  again to confirm the result; that ran with nothing at all on screen, which
  reads as a frozen window. It announces itself in the progress strip, and the
  summary card carries a line that says what is happening and then what it
  found: *both folders now match*, or how many items still need attention.

### Added

- **The empty space of the overview is the way back to everything** — and the
  panel says so, with a reminder under the list that appears only while a
  folder, a chip or a search is narrowing the view.
- **During a run the progress panel takes the working area**: a ring you can
  read from across the room, the passes, the file, the two buttons and the six
  figures, on a frosted background that leaves the comparison visible
  underneath. The chips describing the old comparison are hidden while it runs,
  and the sidebar stops taking clicks — unticking a folder mid-run would change
  the plan on screen and nothing in the run.
- **A lane between the two folders shows which way the files are going.** The
  engine now reports the side it is writing to (or reading back from), so in a
  two-way run the chevrons turn round between two files. They follow the colour
  of the pass, freeze on PAUSE, and empty during the tail of the run.

### Changed

- **Scrollbars can be caught.** They were 5 to 9 px wide in a colour one step
  off the background. Every scrolling panel now uses one rule: wider, lighter,
  with a hover state and a minimum thumb height, so a job of forty thousand rows
  still gives you something to hold.

## [0.7.0] — 2026-09-11

Ordering and batch selection in the overview, and a filter menu that says what
it will do.

### Added

- **The overview can be ordered by name, by number of items or by size.** The
  three column titles are controls: click one to order by it, click it again to
  reverse. Only the column in charge carries an arrow. The order applies at
  every level of the tree, so unfolding a folder arranges its contents the same
  way. Names are compared naturally — A2 before A10, which a plain text sort
  gets wrong as soon as clips are numbered. Equal values are settled by name, so
  the list cannot reshuffle between two refreshes. The panel still opens sorted
  by size, biggest first.
- **Several folders can be picked at once and unticked in one gesture.** Click
  selects a row, **Shift-click** takes everything between it and the last row
  clicked *as drawn on screen*, **Cmd/Ctrl-click** adds or removes one. Neither
  moves the grid: picking a batch is not the same gesture as asking to look at a
  folder.
- **Each overview row now has a tick box**, like the grid. Unticking one that
  belongs to a selection unticks the whole selection — a single call to the
  engine, not one per folder. Space and right-click › *Exclude temporarily* act
  on the selection too.

### Changed

- **The overview obeys "Show excluded".** An unticked folder has no work left,
  so its row used to leave the panel — taking with it the tick box you would use
  to put it back. With the switch on, those rows stay, unticked and counting
  nothing.
- Working in the grid clears a selection made in the overview, so Space cannot
  act on a batch you left highlighted behind you.
- **The filter menu says what each pattern does, in words.** Right-clicking a
  row offered a list of patterns and nothing else, so a folder's two
  suggestions — `KADAZ/` and `/260628/KADAZ/` — read as the same line twice:
  nothing said that the leading slash is what anchors a pattern to one place.
  Each entry now leads with a sentence (*Every folder with this name* ·
  *anywhere in this job, with its contents*) and keeps the pattern underneath,
  since the pattern is what lands in the filter. The two parent entries say
  which way the rule goes: **Keep — add to the include filter** and **Skip —
  add to the exclude filter**.
- **The submenu is placed rather than left to fall off.** Three-line entries are
  tall, and near the bottom of the window the list used to run off the edge —
  hiding *This one only*, the safest of the suggestions. It is measured each
  time it opens, pulled back up, and flipped to the other side when there is no
  room on the right.
- The share column is narrower and the rows carry a tick box; names lose a
  little more room, and the tooltip still gives the full path. That column is
  now titled `%`: "Share" was wider than the column it named, and a grid cell
  that overflows is drawn straight over its neighbour. Header titles are clipped
  from now on, and the items and size columns were widened so a five-digit count
  cannot do the same.

## [0.6.7] — 2026-09-10

The overview panel unfolds.

### Added

- **A folder in the overview can be opened to see what is inside it.** The
  panel listed the top level and stopped there, so the only way to know what a
  folder held was to click it and read the grid. Every folder now carries an
  arrow: it opens ONE level, showing its direct contents — folders and files,
  each with its own share, item count and size. Opening a child works the same
  way, as deep as the tree goes.
- **Clicking the row itself does both**: it opens the folder in the panel and
  narrows the grid to it, as it already did. Clicking it again folds it back
  and returns the grid to everything. The arrow alone opens the folder
  *without* moving the grid, for reading down a tree while the grid stays put.
- A folder with nothing to do offers no arrow, since unfolding it would open an
  empty level. Ticking **Show identical** puts the whole tree back, arrows
  included.
- The share shown by a row stays a share of the **whole run**, never of its
  level, so a bar does not change meaning as you unfold, and a folder keeps
  totalling everything underneath it whether it is open or closed.

### Changed

- The overview columns are slightly tighter (share, items, size) to leave more
  room for names now that they can be indented.

### Notes

- A new comparison starts folded, and what is open is never written to the job
  file — it is a way of looking at one comparison, not part of it.

## [0.6.6] — 2026-09-07

Two lines the log should not have written.

### Fixed

- **A disconnection syncto asked for was logged as `connection lost`, at ERROR
  level.** Ending a connection fires the same handler a dropped one does, so
  every normal close left a red line behind. In a log somebody sends for
  support that is worse than no line at all: it sends the reader hunting for a
  fault that was never there. A deliberate close now says `connection closed`,
  at INFO.
- **`EEXIST EEXIST: file already exists`** — the code was printed twice when the
  message already began with it.

## [0.6.5] — 2026-09-07

SFTP transfers stop being bounded by the round trip.

### Fixed

- **SFTP throughput was one chunk per round trip.** ssh2's SFTP streams issue
  ONE request and wait for its answer before issuing the next — `SFTP.write()`
  sends each piece of a large buffer from the callback of the piece before it,
  and the read stream does the same. So the speed of a transfer was not set by
  the bandwidth but by `one chunk ÷ one round trip`, which is invisible on a LAN
  and ruinous on a real link: two users measured **1.5 MB/s at 22 ms** of
  latency and **0.3 MB/s at 100 ms** — the same code, the same chunk, the ratio
  of their pings. A single BRAW clip took hours, and the window, showing nothing
  during the lock phase and nothing per file until it finished, looked frozen.

  syncto now keeps **64 requests in flight** in both directions. Measured
  against a real SFTP server with an injected delay, on the same connection and
  the same file: **0.19 → 9.9 MB/s at 20 ms**, **0.14 → 4.8 MB/s at 100 ms**.
  The gain counts twice, because the verification pass reads every file back.

  Deliberately not ssh2's `fastGet`/`fastPut`, which do pipeline but take a local
  path and hand back a finished file — that would cost the three things this
  engine is built on: the fingerprint computed while the bytes go past,
  byte-level progress, and a pause that works inside a file. All three still
  work, and are covered by tests.

- **A file with no bytes was not created at all on an SFTP target.** It never
  reached the write path, so the remote file was never opened — silently.
- **Pause restarted itself.** The back-pressure handler resumed the read
  whenever the writer emptied, without asking whether the transfer was paused:
  29 MB went through a "pause" in the run that caught it.

### Added

- **A real SFTP server in the test suite** (`test/sftp-server.js`), serving a
  real folder with a configurable delay on every reply. A bound that only shows
  up under latency cannot be tested without latency; syncto's SFTP path had
  never been exercised by a test before this.
- **A line every 15 seconds during a long file**, with bytes, elapsed time and
  rate. A 6 GB clip on a slow link produced no log line at all until it
  finished — six minutes of lock heartbeats and nothing else, which reads
  exactly like a freeze.

## [0.6.4] — 2026-09-07

Three things the log immediately found, on a real transfer to a NAS.

### Fixed

- **The log panel showed the same three lines all session.** It was read from
  disk once at launch and never again, so it still showed the header while the
  file on disk held the whole run — and Copy copied that stale snapshot. Opening
  the settings now re-reads it, and keeps re-reading every 1.5 s so a run in
  progress can be watched line by line. Scrolling up to read something is no
  longer undone by the next refresh.
- **PAUSE did nothing during a file.** The gate the copy loop honours sits
  BETWEEN two files, so on a server at 1.5 MB/s a single 17 MB track meant
  eleven seconds of a button with no effect — indistinguishable from one that is
  not wired at all. The read is now held and resumed inside the file.
- **A run could sit at 100% FINISHING for ever.** Reading a lock file uses a raw
  stream, which the 45-second deadline on queued requests does not cover; and
  releasing the locks happens in a `finally`, so a read that never delivered
  left the whole run unsettled — with nothing in that phase looking at the
  cancel token either. That read now gives up after 20 s and says so.

### Added

- **The finishing phase says what it is doing** — removing emptied folders,
  sweeping leftovers, writing the database, releasing the locks — in the window
  and in the log, with timings. A silent 100% is indistinguishable from a hang.

## [0.6.3] — 2026-09-07

A diagnostic log, because syncto wrote nothing at all.

### Added

- **A log, switched on in Settings › Diagnostics.** It records every step of a
  comparison and of a run, every request sent to a server, and how long each one
  took. **Off by default**, and **emptied every time syncto starts**: turn it on,
  reproduce the problem, copy it. No archive to dig through, no file that grows
  for a year.
- **Read and copied from the settings window** — the whole log, not the part
  scrolled into view — with **SAVE .TXT** for a file to attach to a message,
  plus REFRESH and CLEAR. Clicking the path shows the file in the Finder or in
  Explorer.
- **Per-file timings.** Each copy and each verification read records the bytes,
  the milliseconds and the rate they work out to. That is what separates a slow
  link from a slow server from a slow disk, instead of "it feels slow".
- **Server requests are timed at both ends.** A start line with no matching end
  line is the request that never came back — the one question a run that appears
  frozen actually raises. A request the server never answers is logged as
  `TIMED OUT` with the operation that was in flight.
- **The lock phase is no longer invisible.** Between pressing Synchronize and the
  first file, syncto locks every folder — a handful of round trips per folder on
  a server, all on one serialized connection — and showed nothing at all while it
  did. It now says `Locking folder 1 of 4…`, and the log names each one. A run
  that was merely slow looked identical to one that was stuck.
- **A refused lock file says so.** When a server answers a generic "Failure" to
  the create — which SFTPv3 cannot distinguish from "already exists" — the log
  now says the create was refused with no lock file present, and to check that
  the account may write there. Comparison only reads; the lock file is the first
  thing syncto ever writes, so a read-only destination passes the comparison and
  fails here.

### Notes

- **No password ever reaches the file.** A folder field accepts
  `sftp://user:secret@host`, and every line goes through a redaction pass first.
- The log stops itself at 8 MB rather than filling a disk, and says where it
  stopped. A profile it cannot write to disables it rather than failing the run.

## [0.6.2] — 2026-09-05

Locks: a run that survives the network, and the files a dead run leaves behind.

### Fixed

- **A synchronization between two machines died on every network hiccup**, with
  *"the lock file has not been refreshed for 15 s — the folder may have been
  taken over"*. Nobody had taken anything over. Two causes:
  - **The silence window was 12 seconds.** That is the right number for two
    processes on one machine and much too tight for two machines on a share.
    An SMB reconnection, a switch renegotiating, a NAS spinning a disk back up:
    fifteen seconds of nothing is an ordinary Tuesday. It is now **60 seconds**,
    the same number at both ends — the owner gives up exactly when a waiter
    becomes entitled to take over, never later.
  - **A read that failed was read as "the lock file disappeared."** The helper
    that reads a lock returns nothing both when the file is missing and when the
    read failed, and the heartbeat treated the two the same — so one unreadable
    instant ended the run. The check now distinguishes *gone* (the filesystem
    said absent) from *unknown* (the share did not answer), and only the first
    is proof. A genuine takeover — the file replaced by another machine's lock —
    still stops the run immediately, as it must.
- **The run summary says what the network did.** A run that rode out three
  dropouts finished correctly; that is a note, not an error, and it is worth
  knowing before the share stops answering for good.

### Added

- **Leftover lock files are found and reported.** syncto locks each folder it
  writes to and clears the lock when it finishes. A run that never finished — a
  crash, a cable pulled, a machine put to sleep — leaves the file behind, and
  until now nothing cleared it unless another run happened to want that folder.
  A comparison already lists the root of every base folder, so noticing one
  costs nothing. `3 leftover locks — clear` appears in the status strip.
- **Clearing them is a click, never automatic.** A lock file is the one thing
  standing between two machines writing the same files, so an old-looking
  timestamp is not a licence to delete: each one is re-verified — a lock held by
  a live process is left exactly where it is, an unidentified one is watched for
  real life signs first — and removal goes through the same atomic rename the
  protocol uses. The summary says how many were removed, how many were still in
  use, and how many refused.

### Notes

- ⚠️ **Update both machines.** Two machines running different versions no longer
  agree on the silence window: an older one would take a folder after 12 s while
  a newer one still believes it holds it.

## [0.6.1] — 2026-09-05

The check moves to the moment a job is opened, and syncto stops guessing.

### Added

- **Opening a saved job checks every folder it names.** The ones that are not
  there arrive in one list — one line per folder, with the pair number and the
  side — each with a **Browse…** button. *Apply* writes only the rows that were
  resolved. This happens before anything is planned against a stale path, which
  is the cheapest moment to fix one.
- **A missing folder is drawn in red in its own row**, with the reason on hover.
  That is what is still on screen an hour after the dialog was closed, and the
  row is where the problem actually is. The red follows what is typed: it clears
  the moment a path resolves and appears the moment one stops.
- **Browse opens where the folder used to be.** When the path no longer
  resolves, the picker walks up until it finds something that does, instead of
  landing on wherever the user last browsed.
- **A red mark in the status strip** — `2 folders missing — fix` — reopens the
  list. At launch the window only marks: a drive that is not mounted yet is the
  normal state of a morning, and a dialog in the face at every start is how a
  warning stops being read.

### Removed

- **The search for the folder under its new name, added in 0.6.0.** syncto no
  longer reads the neighbouring folders' databases looking for a lookalike to
  propose. It says the row is wrong, in words and in red, and the person points
  it at the right place. One less thing deciding on the user's behalf, and one
  less directory scan.

### Kept

- **The run still refuses** when a folder that has a history is not there:
  copying all of it again would duplicate it. The message now says to fix the
  row rather than naming a folder syncto went looking for.

### Notes

- **SFTP sides are not checked.** Answering "does this folder exist" on a server
  means opening a connection and possibly asking for a password, which is not
  something opening a job should do on its own.

## [0.6.0] — 2026-09-05

A folder that was renamed is no longer copied again from scratch.

### Fixed

- **A base folder renamed on the drive was treated as a new one.** The job
  still named the old path, the path no longer resolved, that side read as
  empty — and the next comparison proposed to copy everything into the old
  name, beside the folder that already held it. Nothing refused, because the
  guard that catches a missing root only fires when the OTHER side would lose
  files, and here nothing was going to be deleted. A destination that has a
  history and is no longer there is now a refusal, whichever way the files were
  about to move.

### Added

- **syncto looks for the folder under its new name, and offers it.** A renamed
  folder takes its `.syncto.db` with it, and that file names the pair — so the
  folder identifies itself. No inode numbers (Windows and exFAT have no stable
  ones), no name similarity, no scoring of contents. When the candidate's stamp
  matches the surviving side's, it is not a resemblance: `savePairDb` writes the
  same stamp to both sides, so that folder is literally the other half of the
  last run.
- **A dialog, not an action.** It names the missing path, the folder that looks
  like it, and why. *Use this folder* writes the new path into that one pair,
  on that one side, and compares again. Nothing is ever retargeted on its own —
  repointing a mirror at a folder nobody confirmed is how the wrong folder gets
  emptied. Several folders carrying the same pair are listed, and none is
  chosen.

### Notes

- **The scan is the immediate parent only**, never the volume, and it gives up
  on a parent holding more than 200 entries. It runs only when a base folder is
  missing, so a normal comparison pays nothing for it.
- **A brand-new destination raises nothing** — no dialog, no refusal. That is
  where every job starts.
- **A folder that was really deleted** is still reported, with no folder offered
  in its place and the advice that fits.
- Still true, and the subject of a later version: a pair's identity is derived
  from its two paths, so changing a path starts a fresh database. It costs
  nothing in MIRROR; in UPDATE and 2 WAYS it means the next run has no memory of
  the previous one.

## [0.5.11] — 2026-09-03

Interface only. The engine is untouched.

### Added

- **A CLOSE button, next to NEW, OPEN, SAVE and SAVE AS.** It closes the open
  job and takes it out of the JOBS list. It is greyed out while no job file is
  open — NEW is what clears an untitled one — so CLOSE can never lose work that
  is not already on disk.
- **Right-click on a job in the list**: *Open*, *Reveal in Finder* (*Show in
  Explorer* on Windows), and *Close*.
- **Close job** in the File menu. Deliberately without a keyboard shortcut:
  ⌘W already belongs to the window's own Close and to the Window menu, and two
  menu items claiming one key is a coin toss.

### Notes

- **Closing never deletes anything.** It removes the entry from the list; the
  `.syncto` file stays where it is, and the status strip says so with the full
  path. A job file is often the only record of which two folders belong
  together, and a right-click menu that deletes one is a trap.
- **Closing the open job also clears the last-opened path**, so the next launch
  starts on an untitled job instead of reopening the one just closed.

### Changed

- The recent-jobs list moved out of the window process into `config.js`
  (`pushRecent` / `removeRecent`). Opening a job and closing one now share one
  definition of what that list is, and it is covered by the test suite without
  needing Electron.

## [0.5.10] — 2026-09-01

Interface only. The engine is untouched; the same checks pass, plus 25 new ones.

### Fixed

- **A job whose pairs are all in sync no longer lists them.** A multi-pair job
  drew one heading per pair unconditionally, so a backup that is up to date —
  the ordinary state of a backup — produced a column of headings with nothing
  underneath: five rows that look like work. Worse, it kept the grid from ever
  being empty, so the "nothing to do" message the window already had could not
  be reached in a multi-pair job at all. A pair now appears only when it has
  something to show.
- **A pair that has work still appears in full**, heading included. With three
  pairs and one of them behind, the list holds that one pair and the status
  strip says `2 of 3 pairs already in sync` — in words, not as empty rows.

### Changed

- **The empty grid answers the question that was actually asked.** One hedging
  sentence — "everything is in sync, or the view filters are hiding it" — is
  replaced by four states that know which one they are:
  - every pair identical → a green check, **All pairs are in sync**, the figures
    underneath, and a button to list the identical files anyway;
  - work exists but the current view hides all of it → how many items need
    attention, and a button that clears the filters;
  - nothing was compared at all → the folders are empty, or the filter removes
    everything in them;
  - nothing compared yet → pick two folders and press Compare.

## [0.5.9] — 2026-09-01

Application bundles, and a log you can send to somebody.

### Fixed

- **A macOS `.app` could be destroyed a little more at every run.** A
  `.framework` is built on symbolic links — `Resources` points at
  `Versions/Current/Resources`, `Current` points at `A`. syncto recreates
  links as links, but only while it believes the item is a link. When the two
  sides disagreed about an item's type — a link here, a real file or folder
  there, which is what a bundle copied by another tool leaves behind — the
  comparison filed the row as a plain file so it could be shown and resolved in
  the grid, and the copy took that at face value. Resolving the conflict then
  read the link as if it were a file: `EISDIR: illegal operation on a
  directory, read` on a link pointing at a folder, and a size mismatch on a
  link pointing at a file, whose own length is 26 bytes where its target holds
  a megabyte. The copy now decides from what `lstat` says at that instant, not
  from what the comparison recorded — the stat was already being made, so it
  costs nothing. Present since symbolic links arrived.
- **A real folder standing where the source has a link is now replaced**, so a
  flattened bundle is repaired instead of reported for ever. The removal goes
  through the configured deletion policy — recycle bin, revision folder or
  permanent — and a folder that still holds files refuses and names them,
  rather than being wiped behind the user's back.
- **A folder facing a file is explained in words** instead of failing with an
  errno.

### Added

- **A Copy button on the Errors, Notes and Problems panels.** It puts the whole
  list on the clipboard — all of it, not the sixty lines the panel shows —
  behind a header naming the version, the job and the date. The heading no
  longer scrolls with the list, so the button stays reachable at the sixtieth
  line.

## [0.5.8] — 2026-09-01

Interface only. The engine is untouched and the same 447 checks pass.

### Changed — the top of the window

- **The synchronization mode is now the first thing on screen**, above the
  folders. It is the decision that governs everything below it, and it was
  sitting underneath — the comment in the source even claimed it was at the top.
- **The copy-mode box is gone.** It described the one and only copy mode, at
  length, permanently. That is not a choice, so it does not need a panel: it is
  in the settings, and in the run summary where it is actually being used. The
  grid gains about 140 px — eight rows visible where five fitted before, which
  the progress panel also benefits from.

### Changed — the folder pairs

**Pair 1 is no longer a special case.** It had its own markup up in the header,
with the only swap button and the only free-space readouts, so nothing below it
lined up with anything.

- **Every pair is numbered**, from 1.
- **The header row and every pair row share one CSS grid** — remove · number ·
  source · swap · destination. That is what makes the columns line up, and it
  cannot drift: changing a track moves both together.
- **Every pair has its own swap button**, and it swaps that pair. ⌘T still
  swaps them all at once.
- **The free-space readouts are gone.** "27.8 GB free of 252 GB" is a fact about
  the machine, not about the job — and it was the main reason pair 1 was taller
  than the rest. A pair is a source and a destination.
- **Remove moved to the left, is red, and uses Lucide's `trash-2`.** It is the
  one destructive control in that strip and it was last in the row, in the same
  grey as Browse. On the last remaining pair it is disabled rather than hidden,
  so the columns do not shift when a job is down to one.

### Fixed

- **The server button stopped lighting up** when an `sftp://` address was typed
  by hand. The old code only did that for pair 1, in the function that
  free-space removal emptied. It now updates in place as you type — in place
  rather than by redrawing the rows, because redrawing takes the focus away
  from someone tabbing between fields.

---

## [0.5.7] — 2026-09-01

Reported as "on a multi-pair comparison over a large volume, the circle fills,
empties, fills again — I have no idea of the progress or the time". Three
separate things were wrong, and the third is the one that mattered most.

### Fixed — you could not see the progress panel at all

**During a comparison the whole progress panel was cut off below the bottom of
the window.** The ring, the counters, the elapsed time, the Cancel button — all
of it, on a default-sized window. `#gridscroll` is a scrolling flex child and
had no `min-height: 0`, so it refused to shrink below its content, the column
kept growing, and everything under it was pushed off screen.

It only showed up during a **comparison**, because that is the one phase where
the grid is still filling while the panel is up. A synchronization, running
against an already-drawn grid, fitted. That is why it had gone unnoticed —
including by the screenshots, which had never photographed a comparison in
progress.

### Fixed — a ring that filled, emptied and filled again

The ring was driven by `(scanned % 500) / 500`: it filled once per 500 items
scanned and started over. On a large job that cycles for minutes. It was meant
to read as "working", and it reads as a progress bar that has lost its mind.

**And every pair restarted its own counter from zero**, so at each pair boundary
the numbers fell back and the ring emptied for real.

Two honest answers now, depending on what is actually known:

- **The pair has been synchronized before.** The database remembers how many
  items these two folders held last time, which for a backup that runs
  regularly is a good estimate. It is read *before* the scan now rather than
  after, and the ring shows a real percentage — written `≈62%`, because the
  tree has changed since, which is the entire reason you are comparing. Capped
  at 99 %: the run is over when it says it is.
- **First comparison of this pair.** No percentage at all — inventing one is
  what caused this. The arc spins, and the count of items scanned sits in the
  middle where the percentage would be. A number that only ever grows.

Across pairs everything is a running total, and the ring's own progress is
(finished pairs + fraction of the current one) / pairs. **Nothing goes
backwards**, at a pair boundary or anywhere else.

### Fixed — no idea of the time

The four tiles kept their copy-phase labels during a comparison, so "ETA" was
sitting over a number that was not an ETA. They now say what they are showing:
**Items scanned · Data read · Scan rate · Elapsed**, and "Removed" — which a
comparison never does — is hidden.

Elapsed time and scan rate need no total to be true, which is the point: they
answer "is this thing moving?" even on a first run with nothing to estimate
against. The rate is computed from milliseconds, so it is there in the first
second rather than blank for the exact moment you are wondering.

The window also gets its first progress event **before** the walk starts
instead of at the 200th item — on a deep tree or a slow share, that was a long
stare at an empty panel — and one at the end of each pair, so the running total
handed to the next pair is the same number you were last shown.

### Added — Reveal, on right-click

Right-clicking a row in the grid or in the overview now offers **Reveal in
Finder** (Show in Explorer on Windows) for **both sides** — a row is two places
on disk, not one. The side the item is not on is greyed rather than hidden: a
menu that changes shape from row to row is harder to use than one where the
missing half is visible and inert.

Right-clicking a folder field — SOURCE, DESTINATION, or any extra pair — offers
the same thing for the folder itself.

The path is resolved in the main process, not in the window, because that is
where the pairs, the two roots and each side's own spelling of the name live: a
Mac stores accents decomposed and a Linux share composed, and handing the wrong
spelling to the Finder reveals nothing. A side that is on a server says so
instead of doing nothing. And when the item is gone, the containing folder
opens — more useful than an error, and where you were heading anyway.

### Tests

18 new assertions, to **447**: the running total never falls (including across
a pair boundary), the estimate appears on the second comparison and not the
first, elapsed time is always reported, and Reveal resolves both sides,
falls back to the containing folder, refuses a stale row index and refuses a
server.

---

## [0.5.6] — 2026-09-01

**The macOS build now handles signing and notarization by itself.** Reported as
"the build script should do the whole notarization thing for me — I want
something simple for my future builds", and that is the right instinct: 0.5.5
shipped a separate setup step to run first, which is one thing too many to
remember.

### Changed

- **There is nothing to run before the build.** Double-clicking
  `scripts/build-mac.command` — or `./build.sh` — is the whole procedure, now
  and for every build after. The first signed build asks two questions (an Apple
  ID and an app-specific password), stores them in the keychain, and never asks
  again. `scripts/notarize-setup.sh` and its `.command` are gone; everything
  they did happens during the build.
- **A failed notarization no longer costs you the build.** Notarization is the
  one step that depends on a company on the other side of the internet
  answering. When the build fails with it switched on — Apple down, Wi-Fi
  dropped, a submission rejected — it runs again without it and hands you a
  signed application, instead of an empty `dist/` and a wasted evening.
- **The build now checks Apple's command line tools too**, and reports the one
  command that installs them. Without `notarytool` the failure looked like a
  credentials problem, which sends you hunting in the wrong place.
- `./build.sh --sign-setup` is replaced by `./build.sh --sign-check`: a pure
  report of what you would get, asking and changing nothing. Use it to look
  without building; you never need it to build.
- **Credentials Apple has accepted are never second-guessed.**
  `notarytool store-credentials` validates against Apple before it writes
  anything, so its exit code is the verdict; re-checking afterwards can only
  throw away something known to be good. And when the build does look up an
  already-stored profile, a `notarytool` that will not answer no longer means
  "not notarized" — the keychain is asked instead, the reason is printed, and
  the submission itself remains the real test.
- **Every option the build passes to `notarytool` and `stapler` is now checked
  by the test suite**, against the list in `notarytool(1)`. `history` takes
  authentication options and nothing else — no `--limit`, no `--page` — and one
  invented flag there is enough to make notarytool reject the command line
  before it reaches Apple, which reads exactly like a wrong password when the
  output is discarded. A fake `xcrun` that answers on the subcommand alone
  cannot catch that; reading the real command lines out of the scripts can, and
  needs no Mac. 15 new assertions, taking the suite to **429**.

### Unchanged

Everything that 0.5.5 established stays exactly as it was: the credentials live
in the keychain under `syncto-notarization` and never touch the project, the
disk image gets its own trip to Apple so the first launch works offline, and
`spctl` reports at the end what a stranger's Mac will do with the file.

**The Windows build script is untouched**, deliberately. It never had anything
to do with signing, and the fix that made the Windows cross-build work again
lives in `electron-builder.yml`, not in the script.

---

## [0.5.5] — 2026-08-31

Two build problems, both reported from a real Mac. Nothing in the engine
changed; the 414 checks pass identically.

### Fixed

- **The Windows build from a Mac was impossible.** It stopped at
  `⨯ node-gyp does not support cross-compiling native modules from source`,
  before packaging anything.

  syncto's own code compiles nothing — but **ssh2 declares two optional native
  modules, `cpu-features` and `nan`**, and npm installs them on any machine that
  happens to have a compiler, which every Mac with the Xcode command line tools
  does. electron-builder then ran `@electron/rebuild` before packaging, found
  `cpu-features`, and tried to rebuild it for `win32-x64`. node-gyp cannot
  cross-compile, so the build died there.

  `electron-builder.yml` now sets `npmRebuild: false` — nothing in syncto needs
  rebuilding — and excludes both modules from the package, so a macOS `.node`
  binary can no longer be shipped inside a Windows application. ssh2 works
  without them: it wraps the require in a try/catch and falls back to its
  JavaScript implementation, losing only a CPU-feature probe used to pick an
  accelerated cipher.

  Reproduced and fixed against a real cross-build, not reasoned about: the same
  error first, then a Windows package that contains neither module.

### Added — signed and notarized macOS builds

With a **Developer ID Application** certificate in the keychain, `./build.sh`
and `scripts/build-mac.command` now sign the application, send it to Apple for
notarization, and attach the returned ticket to **both** the app and the disk
image. It opens with a plain double-click on any Mac, with no internet
connection needed on first launch.

**Set it up once**, before the first signed build:

```
./build.sh --sign-setup      # or double-click scripts/notarize-setup.command
```

It checks the four things that have to be true and stops at the first that is
not — macOS, Apple's command line tools, a *Developer ID Application*
certificate, and credentials Apple actually accepts. Thirty seconds, instead of
finding out five minutes into a build. It is also the diagnostic: run it any
time, it changes nothing that already works.

It is deliberately picky about the certificate. An *Apple Development* or *Mac
App Distribution* certificate signs the application perfectly and is then
refused by every other Mac, so when one of those is all that is installed the
script lists what it found and says so. And when Apple rejects the credentials
it names the three usual causes: an Apple ID password given instead of an
app-specific one, an Apple ID that does not belong to the certificate's team,
and a lapsed Developer Program membership — a certificate outlives it, and
notarization stops working while signing still appears to.

- The credentials go to the macOS keychain through
  `xcrun notarytool store-credentials`, under the name `syncto-notarization`.
  **Nothing is written into the project** — no file to add to `.gitignore`, no
  secret to leak into a release zip.
- The disk image gets its own trip to Apple. electron-builder notarizes the
  `.app`; the `.dmg` around it is a separate file that Gatekeeper checks when it
  is downloaded, and stapling it is what makes the first launch work with no
  network — which is exactly the situation syncto is used in.
- **Three outcomes, and the script says which one you got**: *notarized*,
  *signed but not notarized*, or *unsigned*. It then runs `spctl` and reports
  what a stranger's Mac will do with the file, because a build that is signed
  but not notarized looks perfect on the machine that made it and is refused
  everywhere else.
- None of it is mandatory. No certificate → an unsigned build, exactly as
  before. `SYNCTO_SKIP_SIGN=1 ./build.sh` forces one on purpose, and
  `SYNCTO_NOTARY_PROFILE` picks a different keychain profile.

The work lives in `scripts/notarize-lib.sh`, shared by both build entry points.

### Added — what macOS asks the user

The app now carries a usage description for removable volumes, network volumes,
Desktop, Documents and Downloads. macOS shows that sentence in the permission
prompt; without one it shows a blank, alarming dialog, and on some releases
refuses outright. A folder synchronizer lives on cards and NAS shares, so every
location it can legitimately be pointed at now explains itself.

---

## [0.5.4] — 2026-08-31

The screenshots in this README were taken on 0.2.x. Regenerating them against
the current build turned up three things that had gone stale in the interface
itself — which is the argument for regenerating them at every release, and for
doing it from the running application rather than by hand.

### Fixed

- **The connection window's boxes were white.** Login, Password, Private key and
  Name fell back to the browser's default styling and looked nothing like the
  rest of the application. The rule that styles a settings field was written
  `input[type=text]`, and none of those inputs spell out a type — `type`
  defaults to `text` when the attribute is absent, so the selector matched
  nothing. Present since the window was introduced in 0.3.0, on every platform.
- **"syncto-checksums.txt at the root of each target (SECURE only)"** — there
  has been one copy mode since 0.5.0. The label now says what the file is for:
  checkable months later.
- **The auto-sync confirmation said "verified copy"**, another leftover of the
  three-level era. It now says every file is read back and compared, which is
  the only thing syncto does.

### Screenshots

Ten of them, regenerated from the running application: main window, copy pass,
verification pass, run summary, the connection window, the filter, settings,
the after-the-run and phone-notification panel, the auto-sync confirmation, and
one machine waiting on another's lock. Two are new — the SFTP connection window
(0.3.0) and the ntfy panel (0.4.0) had never been shown.

`scripts/shots-linux.sh` produces them: it builds a demo dataset under
`/Volumes`, seeds a profile, launches the real application under Xvfb and drives
it through the DevTools protocol. Nothing is mocked up and nothing is drawn by
hand — the verification frame is a real verification pass, and the "another
machine is running" frame is a second process genuinely holding the lock, under
its own user, its own install id and its own machine name.

Two details that only matter to whoever runs the script next: the keyring has to
be unlocked inside the session bus, or the connection window is photographed
saying "this machine has no usable credential store" — true of a build
container, false of every Mac; and the copy pass is over in seconds on a fast
disk, so the capture loop polls the step strip rather than waiting politely.

The files are also about 60 % smaller than the ones they replace.

---

## [0.5.3] — 2026-08-31

One defect, reported from a real backup: every folder on an HFS+ backup volume
refused to be removed, run after run, with `ENOTEMPTY: directory not empty` on a
folder Finder showed as empty. Fixed, along with the two other situations that
produced that same unreadable error.

### Fixed

- **A folder holding `System Volume Information` could never be removed.** That
  name is on the list syncto always ignores, so the comparison did not see it
  and the folder looked empty — but the routine that empties a folder before
  removing it only ever unlinked **files**. A directory with that name was
  therefore invisible to one half of the code and immovable by the other, for
  ever. Same trap for `.Spotlight-V100`, `.fseventsd` and `.TemporaryItems`.
  These folders are now taken with their parent: their contents belong to
  Windows or to macOS, never to the user, and the volume recreates them on the
  spot if it still wants them. Removal is recursive with a depth limit.
- **`.Trashes` and `$RECYCLE.BIN` are deliberately not swept.** They hold files
  somebody deleted and may want back, so a folder containing one is still
  refused — with an explanation rather than an error code.
- **`ENOTEMPTY: directory not empty` is gone from the interface.** What blocks a
  removal is now named: *"The folder could not be removed: it still contains
  "notes.bak". Those items are outside this synchronization — excluded by a
  filter, a symbolic link, or the volume's own recycle bin — so syncto will not
  delete them."* This covers the two other cases that produced the same opaque
  message: a file hidden by an exclusion filter, and a symbolic link (excluded
  from the comparison by default).

### Changed

- `.DocumentRevisions-V100` joins the always-ignored names. macOS version
  history is not something a backup should carry.

### Tests

15 new assertions, 8 of which fail on 0.5.2. The engine suite goes from 399 to
**414 checks**.

---

## [0.5.2] — 2026-08-31

A full audit of the code, and the fixes it produced. No new feature: 32 defects
found by reading every file, each one covered by a regression test that fails on
0.5.1. The engine suite goes from 356 to **399 checks**.

### Fixed — data safety

- **A missing drive could still lead to a mass deletion.** The guard that
  refuses a run when one side's root folder is gone ran *after* the folder
  locks were taken — and taking a lock creates the folder if it is not there.
  So the first attempt was refused, the mount point was created anyway, and the
  *next* comparison saw a legitimately empty folder and planned to delete the
  whole healthy side for real. The check now runs before anything is created.
- **A retry could bury the only good version.** With versioning on, a failed
  attempt archived the target, left a truncated fragment behind, and the retry
  archived *that* fragment over the version it had just put aside — every
  revision path in a run shares one timestamp. A file is now archived at most
  once per run.
- **A folder held back by a filtered file lost its checksum list.** Removing a
  folder swept its leftovers first and called `rmdir` afterwards. When the
  folder was not going away, `syncto-checksums.txt` had already been deleted
  for nothing, outside any deletion policy. `rmdir` is tried first now, and the
  sweep only runs when leftovers are all that stands in the way.
- **A move deleted the source without checking the copy.** Every other copy
  path verifies the size before committing; the one that then *unlinks* the
  original did not.
- **Two-way sync fell into a conflict it could never leave.** When the target
  refused to take the source's date — an SFTP server without `SETSTAT`, a FAT
  volume, or simply "preserve dates" off — the two recorded dates differed and
  the next run called it "both sides have changed". Conflicts are skipped, a
  skip leaves the database untouched, so the same conflict came back for ever.
  Entries written by a run of syncto's own are now marked as such.
- **A lost lock no longer writes its database over the new owner's.** Losing
  the lock mid-run means another machine owns those folders and may already
  have recorded its own state there.
- **A frozen network share went unnoticed.** The heartbeat counted failed
  writes, and a frozen mount does not fail — it blocks, for ever, so the
  counter stayed at zero while the lock file stopped growing and another
  machine legitimately took the folder. It now measures elapsed time since the
  last beat that actually landed.
- **A NAS with one stale empty folder to drop refused to run at all.** The
  recycle-bin preflight demanded a working bin for folder removals, which never
  use the bin.
- **Beyond a million items in one pair, ticking a row changed another pair's
  file.** The grid's global index wrapped. It now has a billion per pair, and
  an index it cannot decode acts on nothing.
- **Windows long paths were only protected at the root.** The root is usually
  short (`D:\Backup`); it is the tree *under* it that runs past 260
  characters. Every path built below the root now carries the prefix.

### Fixed — secrets

- **`sftp://user:password@host/folder` typed into a folder field is no longer
  stored as typed.** It was a legal path, so people used it — and it landed in
  `preferences.json`, in the `.syncto` file handed to a colleague, in reports,
  and in the phone notification. The password is now moved into the OS
  credential store on the way to disk and the path is redacted; the job keeps
  working.
- **The window no longer receives the encrypted blobs.** `load-prefs` handed
  over `servers[].passwordEnc` and `ntfy.tokenEnc` — decryptable by anything
  running as this user, which defeats the point of never sending the passwords
  themselves.
- **Migrating a machine with no credential store said nothing.** The old
  plain-text block was deleted, correctly, but the passwords went with it in
  silence. syncto now tells you, once, that they have to be typed again.
- **Repointing a saved server at another machine carried the old password to
  it.** The next Connect would have sent it to a host that never had it.
- **A password that cannot be read is no longer shown as remembered.**
  Preferences copied from another machine carry blobs this account cannot
  decrypt; the window promised a password, and the resulting authentication
  failure was blamed on the user's typing.
- **Two servers on the same host and login but different ports shared one
  password.** The credential key ignored the port, so only the last one
  survived.
- **"Saved" was announced even when nothing reached the disk.** A failed write
  is now reported.
- **An ntfy token with a non-ASCII character was silently mangled** into
  something the server answered 401 to. It is refused with an explanation
  instead.

### Fixed — interface

- **The countdown before shutting the machine down was invisible.** It sat
  behind the summary card, unclickable, while it ran.
- **A run that failed sent no phone notification** — the very run the person
  away from the screen most needs to hear about.
- **A failed notification was never mentioned**, so someone relying on it for
  overnight backups read silence as success.
- **The green "verified" shield from the previous run stayed under a red error
  card**, certifying something unrelated.
- **Shutting the machine down left the auto-sync switch on**, red frame and
  all, over a scheduler that would never fire again.
- **Editing a pair's folders did not invalidate the plan in memory.**
- **Removing a pair left the ✕ on pair 1 in the wrong state**, and clicking it
  emptied SOURCE and DESTINATION — and saved that.
- **Enter pressed twice on a slow connection opened two SSH sessions**, only
  the second of which was remembered; the first stayed open on the server until
  syncto quit. Guarded in the window *and* in the main process, which now also
  refuses to let a slow handshake overwrite a newer one.
- **Editing the address of a saved server browsed the old machine** while
  writing the new address into the job.
- **The Synchronize button was live during the preflight**, so a quick click
  started a run the check was about to refuse.
- **Clearing the ntfy token and pressing Test passed** — with the old token
  still attached.
- **Two verifications at once** shared one cancel token and one progress
  channel: closing the second cancelled the first, and the ring appeared to run
  backwards. The second is refused.
- **"Sleep" reported a failure on a machine that had slept exactly as asked.**
  On Windows the command does not return until the machine wakes up.
- **The checksum list used the canonical spelling of a name, not the one the
  file really has on that side**, which made Verify Folder report an intact
  accented file as missing on a byte-exact filesystem, and the manifest
  unusable with `xxhsum -c`.

### Changed

- `README.md` no longer refers to a "Secure level" — there is one copy mode
  since 0.5.0.

---

## [0.5.1] — 2026-08-31

A build fix. Nothing in the application changed — the 350 engine checks pass
identically.

### Fixed

- **`./build.sh` and `build-mac.command` failed on macOS** with
  `Exit code: 1. Command failed: which python`, after the application itself
  had already been built. electron-builder 24's `dmg-builder` shells out to
  `python` to assemble the disk image, and macOS has not shipped a binary by
  that name since 12.3 — only `python3`. Every recent Mac hit this.
  The build toolchain is now the one ingesto already runs on the same
  machines: **Electron 43.4.1 and electron-builder 26.15.3**. Version 26 of
  `dmg-builder` contains no reference to `python` at all.
- **A failed disk image no longer means an empty `dist/`.** The `.app` is built
  first and the `.dmg` is wrapped around it afterwards, so a failure at the
  second step used to throw away a finished application. Both build scripts now
  notice, pack the `.app` as a zip, and say so.

### Changed

- Electron 34 → 43, nine major versions. syncto uses nothing that moved:
  `safeStorage`, `shell.trashItem`, `powerSaveBlocker`, `webUtils`, the CSP and
  navigation guards all behave the same. The packaged application was built and
  launched under Electron 43 before this went out.
- macOS 11 and Windows 10 remain the floor, as before.

---

## [0.5.0] — 2026-08-29

One copy mode, and a verification you can see happening.

Reported as "the verification phase is not clearly shown to the user". Looking
into it turned up the reason: for two of the three copy levels there was no
verification to show.

### Changed — syncto has one copy mode

**Fast, Verified and Secure are gone. Every run copies, then reads everything
back and compares.**

The three levels had stopped being three things. Since 0.2.5 the size check ran
at every level — a fix for an SFTP hole where a truncated file could replace a
good one — and that check was the only thing Verified had over Fast. Measured
on 0.4.0, on the same file:

```
fast      copied: 1 · files read back and compared: 0 · work bytes: 5000
verified  copied: 1 · files read back and compared: 0 · work bytes: 5000
secure    copied: 1 · files read back and compared: 1 · work bytes: 10000
```

Two thirds of the choice was a choice between identical behaviours with
different names, and anyone on **Verified** — the reassuring middle option —
was getting a copy nothing had verified. A folder synchroniser for rushes has
no business offering "copy and hope".

**What this costs:** a run now moves twice the data, so it takes roughly twice
as long as a copy alone, and over SFTP the read-back crosses the network too.
Jobs already saved as `fast` or `verified` are pinned to the single mode when
they load — running weaker than the window now claims would be the worse
outcome. The copy-mode selector is replaced by a statement of what syncto does.

### Added — the verification is visible

- **The passes are shown as steps** — Copy → Verify · xxHash64 → Finish —
  from the moment SYNCHRONIZE is pressed, *before* either starts. A pass that
  only appears once it begins reads as a stall, which is exactly what was
  reported.
- The step that is running is lit in its own colour, the ones behind it are
  ticked. Same colour code as ingesto: copying green, reading back blue.
- **The summary states what was checked**, in a line at the top: *"128 files
  read back and verified — every file was copied, then read from its final
  location and compared with the xxHash64 fingerprint taken while writing. Not
  one differed."* A verification failure turns that line red and says how many.
- **The HTML report carries the same sentence**, since the report is the
  artefact a DIT keeps and shows a client. It also carries the verified count
  as a field.
- **The phone notification says it too** — `✓ 128 read back and verified
  (xxHash64)` rather than a bare "done". The whole point of the notification is
  that nobody is at the screen.

### Tests

350 checks, up from 327. The new ones pin the single mode from every angle: an
old `fast` or `verified` job is loaded as secure, every run reads back what it
wrote whatever the file asks for, the work counter accounts for both passes so
the ring cannot freeze at 50%, and the report states the verification without a
trace of the old middle level.

---

## [0.4.0] — 2026-08-28

Two ways of walking away from a long run: let the machine finish and switch
itself off, and be told on your phone when it is done.

Nothing in the synchronization engine changed. Jobs, databases and checksum
lists carry over untouched.

### Added — after the synchronization

- **Do nothing · Quit syncto · Sleep · Shut down**, in Settings. The action is
  saved with the job, so an overnight backup can be set once.
- **It only fires on a clean run.** An error, a cancellation, a stop, or a lost
  folder lock leaves the machine alone — otherwise the summary you need to read
  disappears with it. When it is skipped, the status line says so.
- **A 30-second countdown with a Cancel button** comes first, every time, with
  a *Do it now* if you are watching and impatient. Escape cancels. This is the
  part FreeFileSync does not have, and the reason its shutdown option is the
  one people ask to turn off.
- Auto-sync is disarmed when the action fires: a machine that shuts down is not
  going to run the next cycle.
- **There is no hibernate entry, on purpose.** macOS has no such command —
  `hibernatemode` describes what the Mac does *during* sleep, it is not
  something you can ask for — and on Windows `shutdown /h` only works when
  hibernation is enabled, which it is not by default on machines with fast
  startup. An entry that silently does something else on half the machines is
  worse than no entry. FreeFileSync draws the same line.
- Nothing here needs an administrator password, and nothing forces applications
  to quit: on macOS the shutdown is the same request the Apple menu makes, so
  another app with unsaved work can still stop it.

### Added — phone notifications (ntfy)

The same mechanism as ingesto, deliberately: a plain POST to
`<server>/<topic>`. No account, no SDK, no dependency, and whatever is
subscribed to that topic — the free ntfy app on a phone, a browser tab —
receives it.

- Settings carry the **server** (`https://ntfy.sh` by default, or your own),
  the **topic**, an optional **access token** for a server that needs one, a
  **Send a test** button, and a QR code to install the app.
- A notification goes out **after every run**, with the job name in the title,
  what was copied, how long it took, and the first error if there was one.
  Failures are raised in priority so the phone actually rings, and tagged so
  the app shows the right icon.
- **Only when there is a problem** is a switch, for people who only want to
  hear from a backup when it goes wrong.
- Sending never blocks and never fails a run: one retry two seconds later, then
  silence.
- **The access token is stored like every other secret in syncto** — encrypted
  through the OS credential store, never readable on disk, and never handed to
  the window, which only learns that one exists.
- Title, Tags and Priority are stripped to printable ASCII before they are
  sent. They are HTTP *header* values, where a single accent or emoji throws
  `ERR_INVALID_CHAR` and loses the entire notification, body included. The
  message body keeps everything — it travels as UTF-8 in the request body.

**Worth knowing about the public server:** on `ntfy.sh` the topic *is* the
password. Anyone who guesses it can read your notifications, so make it long
and unguessable. The settings panel says so.

### Tests

327 checks, up from 292. The platform commands are asserted rather than run —
a test suite that puts the machine to sleep is not a test suite.

---

## [0.3.1] — 2026-08-28

A job that could not run at all against a NAS, and an overview panel nobody
could read. Nothing in the synchronization engine's decisions changed, so 0.3.0
jobs, databases and checksum lists carry over untouched.

### Fixed

- **A mirror to a NAS did nothing at all.** Reported from a real run: *Completed
  with 2 errors*, 0 files copied, 0 items removed, 0 s.
  Two things combined. `supportsTrash()` answers "yes" for every local path,
  which is a guess — macOS and Windows both refuse to move a file to the trash
  on most network shares. And 0.2.5 had just made "ignore errors" real, so the
  first refusal stopped the whole run before a single file was copied.
  syncto now **probes the recycle bin once, before the run**, by trashing a
  file of its own, and refuses up front — naming the folder and the two
  settings that fix it, worded exactly as they read on screen. The confirmation
  dialog runs the same check, so it is said while the settings are one click
  away instead of after a run that did nothing. A destination that *does* have
  a working bin is not slowed down or blocked, and a job with nothing to delete
  or replace is never checked at all.
- **"Ignore errors" is on by default again.** 0.2.5 made the setting real for
  the first time — it had been stored, loaded and read nowhere — and left it
  off, which turned one unreadable file into a job that copied nothing. That is
  the wrong trade for a backup tool. A run works through what it can and lists
  the failures at the end; untick it for a run you are watching and want
  stopped at the first problem.
  A job saved before 0.3.1 carries a `false` nobody chose, since the setting
  did nothing when it was written; it is corrected on load. Jobs now carry a
  revision marker so a deliberate choice made from here on is kept.

### Changed — the overview panel

- **One block per folder pair, with its label.** Every row in the overview is a
  *top-level* entry of its own pair — but with several pairs, the lists were
  merged and sorted by size together, so a root folder of pair 2 landed between
  two root folders of pair 1 with nothing on screen saying so. It read as an
  arbitrary mix of roots and sub-folders: `Resolve`, a root of
  `_GOODIES → public`, sat among the roots of `MEDIAS_RAID0 → TNAS`, and the
  only clue was a tooltip you had to hover. Pairs keep their own block now, and
  rows are sorted by size *within* a pair.
- **Clicking a folder shows its contents in the grid.** The panel is a
  navigator, not a legend: click a row and the grid is limited to that folder
  and everything under it. A bar above the grid says what is being shown, with
  one button back to everything; clicking the same row again clears it too.
  Prefix names are handled properly — `Rush` does not also pull in `Rushes`.

### Tests

292 checks, up from 268. The new ones reproduce the NAS run that copied
nothing, cover a working bin and permanent deletion so the check cannot become
a nuisance, and pin the overview scope including the prefix case.

---

## [0.3.0] — 2026-08-22

Reaching a server no longer means typing an `sftp://` URL from memory into a
field that otherwise expects a local path. And passwords are no longer stored
in a readable file.

Jobs (`.syncto`), sync databases (`.syncto.db`) and checksum lists are
unchanged. The preferences file changes shape once, on first launch.

### Added

- **A server button in every folder field.** The Lucide *server* glyph, beside
  **Browse**, in Source, in Destination, and in every additional pair. It opens
  a window that asks for the address, the port, the login, the password or a
  private key — and then lets you walk the server's folders and pick one. The
  field still ends up holding an `sftp://` URL, so existing jobs and the engine
  are untouched; nobody has to write one any more.
- **A remote folder browser.** One level at a time, with a clickable path and a
  **New folder…** button, because "the destination does not exist yet" is the
  normal state of a new backup target. Only folders are listed — a destination
  is a folder, and listing the files of a rushes directory would mean tens of
  thousands of unpickable rows.
- **Saved servers.** Named, listed at the top of the window, one click to fill
  everything in. This is what actually removes the friction: without it, typing
  a URL would just have become filling five boxes.
- **A private key field**, next to the password. The engine already accepted
  one; there was no way to enter it. Only the path is stored, never the key.
- **Connection errors in plain language.** ssh2 says "All configured
  authentication methods failed"; syncto now says which login was refused and
  what to check. Same for a wrong port, an unreachable host, and a timeout.

### Changed — worth knowing

- **Passwords move to the operating system's credential store.** Up to 0.2.6
  they sat in `preferences.json` in plain text. They are now encrypted through
  Electron's `safeStorage`, which is backed by the **macOS Keychain** and by
  **DPAPI on Windows**. On first launch, any password already in that file is
  moved and the readable copy deleted; a `password` key cannot survive a write
  from then on, whatever puts it there.
  **The deliberate limit:** if a machine has no usable credential store, syncto
  does *not* fall back to writing the password down. It says so in the window
  and asks each time.
  **Why not keytar,** the usual answer to this: it is a compiled native module.
  syncto has none, and that is precisely why a Windows build can be produced
  from a Mac. One native dependency would have ended cross-building — for a
  password field.
- **A remembered password never reaches the interface.** It is decrypted in the
  main process, used for the connection, and dropped. The window only ever
  learns that a password exists.
- The URL written into the field carries the login and the host, never the
  password — it is displayed, saved into `.syncto` files, and printed in
  reports.
- The placeholder in both fields no longer advertises URL syntax.

### Fixed

- `SftpFs` gained `realpath`, so the browser opens in the login directory
  instead of at `/` on an archive server with two hundred entries at the root.

### Tests

268 checks, up from 244.

---

## [0.2.6] — 2026-08-22

Two interface fixes. Nothing in the synchronization engine changed, so 0.2.5
jobs, databases and checksum lists carry over untouched.

### Fixed

- **"Show identical" came back ticked at every launch.** Clicking the
  *identical* chip in the statistics bar switched it on behind the user's back
  — the window's way of making those rows visible — and the next write to
  `preferences.json` made that permanent. Nothing ever switched it off again,
  and nothing said it had happened, so the setting looked like it defaulted to
  on. Filtering on that chip now tells the engine to include those rows
  directly, and the switch stays exactly where you left it. On first launch of
  0.2.6, a value stored by the old behaviour is cleared once (the preferences
  file carries a revision number for this); anything you set deliberately
  afterwards is kept.
- **The overview listed every folder even when there was nothing to do.** Zone
  2 walked the whole compared tree, so two folders already in sync still filled
  it with rows and percentage bars describing work that did not exist. A folder
  now has to carry actual work to appear, and its size is the data that will
  really cross — not the size of what is already sitting there, which made the
  bars meaningless. Two folders in sync leave the panel empty, with one line
  saying so. Ticking **Show identical** puts the whole tree back, for when you
  want to click a folder that is *not* changing and find it in the grid.
  A deletion still shows its folder, at zero bytes: it is work, but nothing
  travels.

### Tests

244 checks, up from 228. Six cover the overview and the switch.

---

## [0.2.5] — 2026-08-20

A full audit of 0.2.4 and the repair of everything it found: 36 issues, six of
which could lose data. The engine test suite grows from 179 to 228 checks;
every fix below has a regression test that fails on 0.2.4.

Jobs (`.syncto`), sync databases (`.syncto.db`) and checksum lists carry over
untouched.

### Fixed — data loss

- **An unmounted source folder made a mirror delete the whole target.** The
  comparison recorded "Left folder not found — it will be created" without
  marking it fatal, so an absent base folder (ENOENT — an ejected drive, a
  dropped share) read as an empty side, every file on the healthy side became
  one-sided, and mirror removed the lot. A missing base folder now stops the
  run whenever the plan would delete anything on the other side, and says which
  side is gone. Creating a missing *target* still works exactly as before.
- **Overwriting destroyed the replaced version in silence.** `archiveExisting`
  returned quietly where the delete path throws: with "keep every version"
  selected and a revision folder set on one side only — which `migrateJob`
  allows, since it only falls back to the trash when *both* are empty — the
  file being replaced was simply gone. Same hole when the location has no
  recycle bin (SFTP, most NAS) or the bin refused the item: the return value
  was never checked. An overwrite is a deletion with a copy on top, and it now
  gets the same guarantees — if the previous version cannot be kept, the copy
  is refused and the target keeps its content.
- **Swapping the two sides did not invalidate the comparison.** The engine
  looped over the folder pairs memorised at the last comparison and never
  looked at the ones on screen, while the confirmation dialog read the new
  ones. Swapping the sides to restore B onto A therefore mirrored A onto B.
  Same for editing a path or loading another job — which also brought that
  job's `deletion` setting, turning planned trash removals into permanent ones.
  The engine refuses a plan whose folders have changed, and the window clears
  the plan as soon as they do.
- **A machine was identified by hostname and user name.** Two Windows PCs
  deployed from one image, or two Macs on their factory name, matched — so each
  read the other's *live* lock, checked that process id against its own process
  table, found nothing and took the folder. Both then wrote the same files.
  Every installation now carries an id of its own (`~/.syncto/install-id`); a
  lock that cannot be proved ours takes the slow, always-correct path of
  watching for twelve seconds of silence.
- **A dropped SFTP connection froze the run for ever.** ssh2 discards requests
  issued on a closed channel without ever calling back, so the first operation
  after a sleeping laptop or a lost Wi-Fi blocked the request queue — and with
  it the whole run — with no error, no progress, and an Abort button that could
  not fire. The channel is now watched, every request carries a deadline,
  transfers in flight are torn down with a real error, and a connection that
  never became usable is closed instead of being left running.
- **The heartbeat never re-checked ownership, and release deleted whatever was
  there.** If the share went away for longer than the abandonment window,
  another machine legitimately took over — and the old owner carried on
  writing, its blind append feeding the *new* owner's lock file, then deleted
  that lock at the end of its run and let a third machine in. The heartbeat now
  verifies the lock is still ours and stops the run when it is not; release
  only removes a lock it still owns.

### Fixed — silent failures

- **`preserveTimes: false` made two-way jobs copy the same file for ever.** The
  database recorded the source's date as the target's, so both sides looked
  changed at every run and the file bounced back and forth — and became a
  permanent conflict if it was edited in between.
- **A cancelled comparison was presented as a complete one.** The byte-for-byte
  comparison returned "different" for files it had not finished reading, the
  walker left the tree truncated, and the timestamp was set anyway, so
  SYNCHRONIZE came back enabled on a partial plan and the summary said
  "Completed successfully". An interrupted comparison is now marked as such,
  the grid says the list is partial, and synchronizing is refused.
- **"Ignore errors" was never read.** The checkbox was saved, loaded and passed
  to the engine, which referenced it nowhere: the run always carried on.
  **Behaviour change worth knowing:** the setting is off by default, so a run
  now stops at the first error instead of pushing through. Stopping is
  graceful — the database and the report are still written from what really
  happened. Tick "ignore errors" for the old behaviour.
- **A database that could not be written was a footnote.** It was recorded as a
  note, not an error, so the report showed "Completed successfully" — and the
  next two-way run, reading yesterday's state, put back the file you had just
  deleted. It is now an error, counted and reported.
- **`.syncto.db` was rewritten in place.** The stream truncated it on open, and
  a single file holds the history of every pair based in that folder, so an
  interrupted write silently reset all of them to "no database yet". It is
  written beside and renamed, like everything else the engine writes. A
  database that exists but cannot be read is now reported as damaged rather
  than as missing.
- **Deleting a folder through the recycle bin took the filtered files with
  it.** The trash path bypassed the sweep that removes only OS litter and lets
  `rmdir` fail loudly on anything else, so files hidden by an exclude filter —
  excluded precisely so syncto would not touch them — went to the bin inside
  their parent folder.
- **A truncated file could replace a good one at the fast copy level.** ssh2
  reports a write as finished before the server has acknowledged the close, and
  a quota or disk-full error arrives in that acknowledgement. The size check
  before the rename now runs at every level; one stat against a whole file copy
  costs nothing.
- **Verification could not report that it had not verified anything.** The
  cache flush swallowed its own failure, including the EACCES it hit whenever
  `copyPermissions` had just made the file read-only. It reports now, and the
  run says so once. Worth knowing, and deliberately not overstated in the
  interface: fsync guarantees the data left the write cache; it does not
  invalidate the read cache, and Node offers no portable way to do that. The
  secure level catches a truncated or mis-written file. It is not a media test.
- **Replacing a file over SFTP deleted the target before renaming.** Between
  the two there is a full network round trip; a connection that dropped in that
  window left nothing at the destination — old version deleted, new one still
  under its temporary name. The old file is moved aside instead, and put back
  if the rename does not go through.
- **A stray takeover file blocked every lock, for ever.** The takeover always
  renamed to the same name and deleted it best-effort; one interruption left
  the file behind, and since SFTPv3's rename refuses an existing target, every
  later takeover failed silently and the window sat on "Waiting for…" until
  someone deleted the file by hand on the server. Several slots are tried now,
  a stale one is cleared, and a takeover that genuinely cannot proceed says so
  with the path to fix.
- **`renameStrict` was a plain rename**, which overwrites the target silently on
  both POSIX and Windows — so the "exactly one machine wins" guarantee the lock
  is built on was not true. It uses a hard link and fails with EEXIST, falling
  back to check-then-rename only where links do not exist.
- **A folder that could not be listed was synchronized without a lock.** A
  catch-all treated a permission error or a network hiccup as "does not exist
  yet" and skipped the lock in silence. Real errors surface, and a folder that
  genuinely is not there yet is created and locked — two machines starting
  their first backup into the same new share were both unprotected until the
  second run.
- **Accented file names were duplicated on Linux servers and Windows shares.**
  macOS hands back decomposed names (NFD); the destination path was built from
  the source spelling, so a file already there in composed form (NFC) got a
  twin — and the run after that reported the pair as differing only by case and
  stopped synchronizing one of them. Each side now keeps the spelling it really
  has on disk, and the key shared by the two sides is the composed form.
- **A failed SFTP connection stayed alive.** Ten attempts against a
  misconfigured server left ten sockets and their keepalive timers running
  until the app quit, and the server started refusing everyone. The failure is
  no longer cached either, so a retry after the network comes back is a real
  retry.
- **Symlinks were re-copied at every run.** The recreated link carried today's
  date and there was no `lutimes` to fix it, so it looked newer for ever — and
  under versioning, a revision was archived every night. The date is set on the
  link itself now, and where that is impossible (SFTP) the comparison asks what
  the two links point at before calling one newer.

### Fixed — the application itself

- **No content security policy, no navigation guard.** The window holds the
  whole IPC bridge — reading any folder, running a file with its default
  application, the stored SFTP credentials — and Electron's default for a
  window-open handler is "allow", so a child window would have inherited the
  preload. Dropping an `.html` file on the window during the moment before the
  drop zones are installed navigated the main view, and the page that loaded
  kept the bridge. A policy is now applied as both a meta tag and a response
  header, navigation is confined to syncto's own page, external links go to the
  browser, and `<webview>` is refused outright.
- **`shell.openExternal` accepted any scheme, from a remote JSON.** The update
  notice passed the URL out of `version.json` straight to the operating
  system's "open this" machinery; a `file://` or UNC value there means "run
  this program". Only http and https are opened, the notice always points at
  the releases page, the response body is capped, redirects may not leave the
  host, and the callback can no longer fire twice.
- **`preferences.json` and `.syncto` files were written in place.** An
  interruption left a truncated file: a blank application on the next launch —
  recent jobs, window size and SFTP credentials gone with no message — or the
  user's own job file destroyed. Both are written beside and renamed.
- **Resizing the window wrote the whole configuration to disk on every pixel.**
  No debounce, a deep merge and a *synchronous* write, in the process that runs
  the synchronization: dragging a corner during a large transfer stalled the
  event loop, the progress updates and the throughput. Debounced to 400 ms.
- **Saving could replace an existing job without asking.** The dialog checked
  the name typed, then the code appended `.syncto` to it — so the system's
  overwrite warning never applied to the file actually written. syncto asks.
- **The re-comparison after a run left the buttons live.** It never claimed the
  busy flag, so a second comparison could start and close the filesystem pool
  underneath the first one.
- **Any failure to open a recent job deleted it from the list.** An unmounted
  share or a damaged file was read as "the file is gone" and the entry vanished
  without a word. Only a genuine ENOENT drops an entry; anything else is
  reported and the entry kept.
- **A hand-edited job file could freeze the window.** A `null` section replaced
  a whole default and the redraw threw halfway through, with the path fields
  already updated and the rest still showing the previous job. Sections are
  validated on load.
- **`lastJobPath` was written and never read**, so a restart detached the
  settings from their file: the title said "not saved yet" and Ctrl+S asked for
  a name again — the short road to overwriting a different job.
- **Failed copies were counted as copies.** Reports read "Files copied: 10 ·
  Errors: 3" with the number that actually landed appearing nowhere. The
  summary shows "Files not copied" separately.
- **Leftover `.syncto_tmp` files were never removed.** Invisible to the
  comparison by design, swept by nothing: an interrupted 180 GB copy sat on a
  NAS for ever and the space disappeared with no explanation in the app. They
  are removed at the end of the next run, and the run says how much it
  reclaimed.
- **The size filter judged a two-sided file on the left copy alone**, so a file
  edited yesterday on the right was dropped because the left copy was a year
  old. Either side passing is enough.
- **An interrupted revision kept a good version's name.** `pipe` does not
  forward errors, so a broken read left a truncated file in the revision store,
  indistinguishable from a valid one when restoring. Revisions are written
  beside, size-checked, then renamed.
- **Windows long paths.** `.syncto_tmp` adds twelve characters, enough to push
  a legal name past 260 and fail the copy with ENOENT on a path plainly visible
  in Explorer. Long paths get the `\\?\` prefix.
- **A file named `a\b.txt` on a Linux server was treated as a path.** The SFTP
  backend translated every backslash into a separator. It no longer does —
  these are POSIX paths.

### Files

Two new names to know: `~/.syncto/install-id`, the per-installation identifier
the lock uses, and `*.syncto_old`, a target parked for a moment while its
replacement is renamed over it on SFTP. A stray one is swept like any leftover.

### Documentation

`docs/AUDIT-0.2.4.md` records the audit itself: every issue with its file, its
line and the situation that triggers it.

---

## [0.2.4] — 2026-08-10

### Fixed
- **The first folder pair could not be removed.** Pairs 2 and beyond had a ✕
  button; pair 1 — the big SOURCE/DESTINATION fields — did not, so a
  multi-pair job could never drop back below its original first pair. Pair 1
  now shows the same ✕ as every other pair, hidden only when it is the job's
  last remaining pair (exactly like the others). Removing it promotes pair 2
  into the main fields, same as removing any other pair shifts the ones below
  it up.

---

## [0.2.3] — 2026-08-09

### Changed
- **New application icon.** The Lucide-derived glyph on a dark rounded square is
  replaced by the Just Edit artwork: a violet folder with the sync arrows, drawn
  as a shape on a transparent background. Every embedded asset is regenerated
  from `build-resources/icon.svg` — `icon.icns` (10 representations up to
  1024 px), `icon.ico` (16 → 256 px), the 1024 px master and the Linux set.
  Nothing else in the build configuration changes.
  **Worth knowing:** macOS caches application icons aggressively. If the old one
  survives an upgrade, move the `.app` or run `killall Dock`.

### Fixed
- **Warning text was broken mid-word.** The warning block in the confirmation
  dialogs (auto-sync, copy errors) used `word-break: break-all`, which is right
  for file paths and wrong for sentences: the auto-sync warning read
  `with th / e current settings` and `as a r / eminder`. It now uses
  `overflow-wrap: anywhere`, which only breaks a word that genuinely does not
  fit, so paths still wrap and prose reads normally.

### Tooling
- `scripts/gen-icons.py` regenerates every icon asset from the SVG on any
  platform (needs `cairosvg` and `pillow`); `scripts/make-icon.sh` stays the
  macOS path and now prefers `rsvg-convert` over `qlmanage`, which could flatten
  the transparent background into white.
- `scripts/shots.js`, `scripts/shot-steps.js` and `scripts/shot-dataset.sh`
  produce the README screenshots by driving the real application through the
  DevTools protocol. No screenshot is retouched and nothing in the shipped code
  is modified to accommodate them.

### Documentation
- Screenshots retaken at 1440×900 @2×, on a two-pair job with realistic paths
  and file names. Three new ones: the copy phase, the verification pass and the
  end-of-run summary.

---

## [0.2.2] — 2026-08-08

### Changed
- **Verification is now a second pass, like ingesto.** Every file is copied
  first; only once the whole copy phase is finished does syncto read everything
  back and compare fingerprints. It used to verify each file inline, before
  giving it its final name.
  **Consequence worth knowing:** a file that fails verification already carries
  its final name, so it has already replaced the previous version. It is
  reported as an error, excluded from the checksum list, and deliberately *not*
  recorded in the synchronization database — the next run looks at it again. The
  cheap size check still runs before the rename, so a truncated copy never lands
  under a good name.

### Fixed
- **The verification pass was invisible.** Only the written bytes counted
  towards the progress, so the ring froze during the read-back and nothing said
  why. Verification is now half of the planned work and has its own phase,
  styled like ingesto: the title reads `VERIFYING · SECURE` and the ring, the
  top bar and the label turn blue. Speed and ETA include the verification I/O,
  which is what actually determines how long a secure run takes.
- The summary now reports how many files were verified.

### Fixed by the full-code review (32 regression tests added)

*Data safety*
- **An unreadable folder was treated as an empty one.** A permission error or a
  dropped network share during the comparison made every file on the healthy
  side look one-sided — and a mirror would have deleted them. Unreadable
  directories are now a fatal comparison error: the affected subtree is left
  out entirely, and synchronizing on top of a broken comparison is refused (the
  auto-sync skips it too). The same rule now applies to `stat` on both backends:
  "permission denied" is an error, never "absent".
- **A name-only include filter synchronized almost nothing.** Include `*.jpg`
  pruned every folder (no folder is named `*.jpg`), so files in subfolders were
  never reached. Name-only include masks no longer prune folders.
- **Two-way: a file identical on both sides but unknown to the database was an
  unresolvable conflict** ("both sides have changed", forever, since conflicts
  are skipped and skipping preserves the stale entry). Identical-right-now is
  now in sync, whatever the database believed.
- **Two-way: folder mtime drift produced perpetual folder conflicts.** Folder
  dates carry no sync meaning and are now ignored by the database check.
- **Cancelling a run threw everything away.** The database and the report were
  skipped, so the next two-way run re-discovered (and could mis-judge) work
  that had actually completed. A cancelled run now ends cleanly: partial
  results, report and database are all written.
- The failure of a "preserve the date" step is now noted, and the database
  records the target's real date — it used to record the wish, guaranteeing a
  spurious re-copy.
- The move fallback (when a rename is refused) now goes through the fail-safe
  temp file like every other copy.

*Locking*
- The takeover of an abandoned lock over SFTP could fall back to a
  delete-and-retry rename, breaking the one guarantee the rename provides (a
  single winner). Takeovers now use a strict rename on every backend.
- Locking a destination folder that does not exist yet made the first sync into
  it fail; such folders are now skipped (the run creates them).
- A generic SFTP failure during lock creation (reported as "exists" by SFTPv3)
  caused a sleepless retry loop; the acquire now paces itself and gives up with
  the real error after a few attempts.
- The heartbeat could recreate the lock file just after release; release now
  waits for the in-flight beat.

*Correctness & robustness*
- Legacy jobs: `copyLevel: "pro"` now maps to `secure` (it silently degraded to
  a FAST copy); `deletion: "versioning"` with no revision folder falls back to
  the trash.
- The checksum sidecar is merged run after run instead of being overwritten
  with only the latest run's files.
- Database entries hidden by the current include/exclude filter keep their
  history instead of being erased.
- Overwriting a symlink no longer fails with EEXIST (and a dangling symlink at
  the destination is no longer mistaken for an absent file).
- A folder containing only OS litter (`.DS_Store`, `Thumbs.db`…) can now be
  deleted permanently.
- Two names differing only by upper/lower case are reported instead of silently
  colliding.
- Multi-pair: errors were counted twice; one failing pair discarded the results
  of the pairs already done; the progress ring mixed two byte units during a
  secure run and could jump backwards; a job-level pair id made pairs sharing a
  base folder overwrite each other's database session. All fixed.
- A failed or cancelled comparison no longer leaves the previous "compared"
  state standing.
- Interface: quotes in file names could break out of HTML attributes; Escape
  now goes through each dialog's own close logic (settings persist, filter
  re-compares, verify cancels); the cleanup phase no longer claims to be
  copying; the row selection is dropped when the tree is re-compared.

### Removed
- **The PRO copy level**, and everything that existed only for it: the
  xxHash128 / MD5 / SHA-256 selector and the always-on checksum sidecar. SECURE
  covers the same ground with xxHash64, and the checksum list stays available as
  a switch in the settings. Jobs saved with `copyLevel: "pro"` are migrated to
  SECURE automatically.
- Dead code swept out: unused backend methods (`statFollow`, `freeSpace`),
  unused exports (`ALGOS`, `VARIANTS`), orphan CSS rules, a stale preference
  key, and the `--pro` colour variable (renamed `--violet`, which is what it
  is).

## [0.2.1] — 2026-08-08

### Added
- **Directory locking.** A `.syncto.lock` file at the root of each synchronized
  folder means one machine at a time. Ported from FreeFileSync's design, which
  needs no OS locking primitive and therefore works over SMB, AFP, NFS and SFTP:
  a heartbeat appends one byte every 5 s, a waiting machine polls every 2 s and
  presumes the owner dead after 12 s of silence. A lock left behind by a crash on
  the same machine is reclaimed immediately (the process id is checked directly);
  taking over an abandoned lock goes through an atomic rename to
  `Delete.0.<name>` so two waiting machines can never both proceed. The interface
  shows which machine and user is holding the run. Switchable off in the settings.

## [0.2.0] — 2026-08-08

### Added
- **Multi-pair jobs.** One job synchronizes any number of folder pairs, all
  sharing the same settings, in a single compare/synchronize. Each pair has its
  own row of SOURCE/DESTINATION fields; the merged grid separates them with a
  header line, and statistics, overview and report are aggregated.
- **Moved-file detection.** A renamed or moved file is recognized by its file id
  and replayed as a rename on the other side — a folder reorganization costs
  seconds instead of a full re-copy. Requires one previous run of the pair and a
  filesystem exposing inodes (not SFTP).
- **Auto-sync.** Compare + synchronize every N minutes, armed only after an
  explicit confirmation, with the window framed in red while it runs. Never arms
  itself: a restart always starts disarmed.
- **Per-job filters** behind a funnel button, with a clarified anchoring rule —
  a pattern without `/` matches the item's name at any depth, a pattern starting
  with `/` matches one exact path.
- **Context menu** on grid and overview rows: exclude temporarily (Space),
  include via filter, exclude via filter — with ready-made patterns.
- **FreeFileSync converter** (`scripts/ffs-convert.js`): `.ffs_gui` / `.ffs_batch`
  to `.syncto`, all folder pairs included.
- Update check against `version.json` on this repository, with a dismissible
  notice.
- Resizable panels, drag and drop of a volume or folder anywhere in the window,
  version shown in the footer.

### Changed
- Job files use the `.syncto` extension; the file name IS the job name.
- Interface reorganized into four zones (jobs, overview, source, destination)
  with the synchronization modes on top and the copy modes at the bottom, in the
  ingesto button style.
- Colour code across the grid: green added, orange updated, red struck-through
  deleted, violet renamed — applied to the full path.
- Excluding a folder now excludes its whole subtree.
- Checksum list and report are off by default.

### Removed
- Versioning (revision folders), time tolerance, time shifts, symlink policy and
  the size filter are no longer exposed in the settings. The engine keeps safe
  defaults for the comparison ones.

## [0.1.0] — 2026-08-08

Initial release. Comparison (time & size, content, size), four synchronization
variants (2 Ways, Mirror, Update, Custom), synchronization database for two-way,
four copy levels up to xxHash128 with checksum sidecar, fail-safe copy,
include/exclude filters, HTML/CSV/JSON reports, SFTP support, folder verification
against a checksum list.
