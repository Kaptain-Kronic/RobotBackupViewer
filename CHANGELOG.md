# Changelog

## v1.7.2 — programs come in off a stick, edits keep a history beside their backups, a point is one thing everywhere, and exporting to a stick stops being refused; and a security and data-safety audit closes eighteen holes
- **Import programs from outside the library.** The working set's
  **import…** button (or a drop of `.LS` files, or a whole folder, anywhere
  on the workspace) brings programs in off a USB stick or a share — a
  reference to copy from, a program to edit, one to diff against a robot's.
  They are copied into the app's own data folder first, because the editor
  re-reads a program's original bytes to apply its edits at export time: a
  stick pulled out, or a file someone changes on it, must never move that
  baseline. Each source folder becomes its own group, pilled "imported";
  anything refused says why (a binary `.TP` has no listing to open, a report
  dump like `ERRALL.LS` is not a program); the same file imported twice
  adds no twin.
- **Edits keep a history, beside the backups they change.** Programs
  exported to a stick used to leave the editor: the next launch re-read each
  one from its backup and the edits looked gone, with no way back to them.
  Now **save** (ctrl+s) keeps each robot's edits as an *edited* entry in its
  own history — a folder beside its backups (`<robot>\_edits\<date>\<time>\`)
  holding just the edited `.LS` files, ready to copy to a stick, and an
  `edit.json` saying which backup they are layered on, when, by whom, and an
  optional note. Every entry is complete against its backup (saving on top of
  an earlier one carries it forward), so one folder always holds everything
  that differs; a program edited back to the backup's own bytes is dropped,
  and saving what the history already holds is refused rather than stacked.
  The export dialog's **autosave** box (on by default) keeps the same entry
  when the files go to a stick. The robot's date picker lists edited entries
  beside its backups; opening one shows that backup with the edited programs
  swapped in, and says "edited" on the tab, across the overview and on every
  edited program — it is never a backup: latest, stale-backup warnings,
  cleanup, the health scan and the backup export never see it, and cleanup
  will not stage a backup an edit is layered on. "vs" in the picker compares
  an edited entry with its backup. Imported programs have no robot history
  to join and say so. And edits exported or saved now survive a restart.
- **A point is one thing everywhere — and renumber.** A program names each
  point twice: every line using it says `P[3:APPROACH]`, and its `/POS`
  record keeps the taught position under the same number. Change the comment
  or the number in the details panel and every line using that point changes
  with it; change one on a line and, once the caret leaves that line, the
  panel and every other line follow (renumbering onto a number that is
  already another point just points that line there, the way the pendant
  does). **renumber** does what the pendant's does: 1, 2, 3… in the order
  the program first uses each point, a point used on several lines keeps one
  number, and every point keeps its own position data. Points no line uses
  are listed separately and kept. Every change is one undo step, and ctrl+z
  brings back the numbers AND which position data each belongs to. The
  export writes the lines and the `/POS` records renamed together, the
  position data byte for byte, in the order the controller writes them.
- **Export to a stick that already holds robot files.** Export, the files
  tab's extract and the STL export refused any folder that merely looked
  like a backup — which, on a stick full of earlier exports, was every
  folder. Now they refuse only a folder inside the library (the next scan
  would read the copy as a backup) or inside a backup being copied from, and
  any single file that would land inside one; everything lands in its own
  robot-named folder as before, and the summary says which files replaced
  ones already there.
- **The library keeps your place.** Opening a robot's backup and coming back
  landed at the top of the tree — folds survived, but the scroll did not, so
  picking the next robot down the same line meant re-finding the line first.
  The scroll anchor (which row sat at the top of your screen, and how far
  into it) is now banked as you scroll and the moment you open a robot, and
  returning puts that row back exactly where it was. A library listing that
  resolves after you have already left the screen no longer scrolls whatever
  tab you moved to.
- **Tabs survive a refresh.** The server keeps every opened backup's session
  across a page reload, but the strip rebooted empty and only the active
  backup got its tab back — the rest stayed open invisibly, uncloseable, and
  still counting against the six-backup cap, so a refresh near the cap could
  wedge the app into "backups are already open" until a full restart. The
  strip now re-seeds itself from the server's own session list on boot: every
  tab comes back in its order, edited copies keep their badge, and closing
  one really closes it.
- **The out-of-memory warning after days idle — found, and starved.** Every
  bridge round-trip is delivered by pywebview as a freshly-worded one-off
  script, and WebView2's V8 retains each unique script (~3 KB, measured)
  past full garbage collections — so the plant-link pill, polling every 2
  seconds into an untouched app, grew the renderer's heap by roughly 125 MB a
  day until WebView2 gave up with its out-of-memory page over a long weekend.
  The pill now backs off to one poll every 30 seconds once the app has seen
  no input for five minutes (an open panel holds the full beat — someone is
  watching the dots), and the first touch of the mouse polls immediately, so
  the pill is current by the time an eye can land on it.
- **A device names files, never local paths.** A backup wrote every file name
  an FTP listing gave it, and pathlib lets an absolute name replace the
  snapshot folder outright - so a rogue box answering on a robot's or a CV-X's
  address (the FTP is anonymous and unencrypted) could drop a file anywhere on
  the PC, a Startup-folder script included. Reproduced against a fake server
  on both paths; the CV-X job even reported done. A name must now be one plain
  path component; anything else is recorded as skipped and never pulled.
- **A damaged settings.json no longer wipes every other setting.** An
  unreadable file read back as empty, and the next ordinary click saved just
  that one key over it - the library folder fell back to the home default and
  the app quietly showed a different library. Saves are now flushed to disk
  before the rename (a hard power-off could leave the file empty), the last
  good copy is kept as `.bak` and read when the file is damaged, and a damaged
  file is set aside as `.corrupt-<time>` instead of written over. The library
  registry, backup log and imported kinematics save the same way.
- **The simulator export never half-deletes a workspace, and asks before
  replacing one that changed.** Re-loading a camera deleted the old copy and
  then renamed the new one in; with the simulator holding any file open, most
  of the workspace was gone and nothing replaced it. The swap now renames the
  old copy aside first, which Windows refuses while a file is open - so it is
  left exactly as it was ("close the simulator and load again"). And the
  export remembers what each workspace held when it loaded it: one that changed
  since (edits saved in the simulator, scans pulled in with Keyence's tool)
  asks first, like a folder the app did not create. Every Latest mirror uses
  the same swap.
- **One controller never gets two backups at once.** A double-click, a retry
  or two library rows for one IP opened a second session beside the first; the
  second backup now waits its turn (cancel it while it waits and it never
  dials). Two runs of one robot in the same second also get their own
  snapshot folders instead of sharing one.
- **The CV-X logic tab shows every line of a script.** `FOR`/`NEXT`,
  `DO`/`LOOP`, `EXIT FOR`/`EXIT DO` and the two-word `END IF` were not in the
  script grammar, so they were silently left out - a loop read as if its body
  ran once.
- **A camera scan never hands out your Windows login.** The Matrox probe
  touched the camera share before setting up the camera's own login, so
  Windows signed in as you - and the scan probes any device that claims to be
  a Matrox. The camera login is now staged first; a credential you saved for a
  camera is never overwritten or deleted.
- **The phone mirror shows the window, not the screen.** "Mirror this window"
  copied the screen where the window sat, so an email or chat lying over the
  app went to the phone too. The window now renders itself, and only the app's
  own windows can be mirrored.
- **Phone shares are harder to guess and end on their own.** The share code is
  now 128-bit (was 48), idle connections time out, a stranger cannot hold
  hundreds open, and a share nobody watches for 30 minutes stops by itself.
  The firewall rule the phone panel adds now admits only this app.
- **Smaller ones.** PowerShell and Explorer are started by full path; the
  Recycle Bin cleanup refuses (and says why) when the bin would delete a
  snapshot permanently - turned off by IT, set to delete immediately, or too
  small; staging mirrors each snapshot's real folder, so a robot named with
  `:` or `?` can be staged; a network sweep is capped at 4,096 addresses (a
  /8 froze the app); only one copy of the app runs per settings folder (a
  second launch brings the first to the front); the WebView2 profile is one
  reused folder instead of a new one in %TEMP% per launch; a page that never
  reaches the bridge in 90 s gets the same once-only rescue relaunch as a
  WebView2 init failure; app.log rotates at 2 MB; the edit workspace keeps
  its program list in its own file instead of inside settings.json; the CV-X
  remote's buffers stay bounded and a lost mouse call can no longer leave a
  button held; the LibraryImporter refuses `..` as a line or robot name.
- **The about box names Jake Parsons beside Cody.** The credit pill reads
  "cody beach + jake parsons + claude code", and under "questions, bugs,
  suggestions" each of them has a row with an address and its own copy
  button.

## v1.7.1 — the app boots whole again, the camera wall pops out into boxes and a window of its own, a picker chooses what the wall shows, and global-5 robots back up over http
- **Every boot now loads every file — and says so when one does not.** v1.7
  came up half-built on most launches: a blank library, a settings dialog
  that stopped at its first row, and a `library unavailable: Cannot read
  properties of undefined (reading 'latest')` that had nothing to do with
  the library. The page is served from the app's own local http server, and
  that server's accept queue was the stdlib default of five: WebView2 fires
  the page's 62 script requests down six parallel connections faster than
  the single accept thread drains them, Windows resets the overflow, and a
  run of consecutive scripts (jobs.js, theme.js, bgfx.js…) simply never
  arrives — so the modules they define never exist. Measured at five boots
  in six on the source and every boot of the v1.7 exe; with the queue
  widened to 128, none in six. The fix is one line in app.py, before the
  server listens. The belt: the page records every script or stylesheet it
  asked for and never received, judges that before anything else runs,
  reloads once when something is missing (the loss is a race, not a missing
  file), and if it is missing again stops and names the files with the one
  thing to do — instead of failing somewhere unrelated minutes later. A
  module that loaded but never defined itself (a file killed by a parse
  error) gets the same halt. Probe-pinned: the recorder against a real
  failed load, the judge's whole table, and the halt's words.
- **The boot fix met its twin.** Jake hit the same half-booting app when
  WebView2 153 auto-installed on 09-17, found the same five-deep listen
  backlog over CDP, and fixed it in this bundle by swapping pywebview's
  server class for one with an OS-deep backlog; the fix above widened the
  stdlib backlog every server inherits a week later. One mechanism stays —
  the one above, because it reaches into no pywebview internals — and the stronger
  guard is his: `test_page_server` runs pywebview's real server adapter on a
  real socket, accepts nothing, fires one connect per script in `index.html`
  and asserts none is refused, while a five-deep control refuses most of
  them, so a green run means something. The page lists 66 scripts now.

- **"add all programs from N selected robots" stops counting cameras as
  robots.** A ticked camera was inflating that count and then being handed to
  a program resolver with nothing to find — a camera has no TP programs. The
  action now takes the robots out of the selection and says how many robots
  that is, and when the selection holds no robot at all (a camera row on its
  own) it is gone from the menu entirely rather than offering to add programs
  that cannot exist.


- **Camera rows on the backup list pop out too.** Right-click (or ⋯) a camera
  row and the bottom of its menu, behind a rule, carries the same two actions
  the wall's tiles do: *pop out into a floating box*, or *find its floating
  box* if it is already up — and *pop out the N selected* when cameras are
  ticked. Cameras only: a robot row's menu is unchanged, a ticked robot is never
  counted or popped, and a camera action unticks only the cameras it popped, so
  a robot selection lined up for a backup is left exactly as it was. No toolbar
  controls were added to this lens, and the items are not offered from a
  backup tab's menu — the float layer is parked everywhere but the library, so
  a box popped from there would land where nobody could see it.


- **Giving control back no longer blinks, and `tile them` lays out a real
  grid.** Handing a box back to view-only used to blank the picture and wait
  for the next beat — up to two seconds of nothing, which reads as a dropped
  camera. The last frame is still true, so it stays up, and the still is asked
  for in the same turn as the hand-back. And tiling past four boxes used to
  cycle the four magnet zones and stack everything after the fourth on top of
  them; four or fewer still land on real snap zones (so a window resize
  re-derives them exactly), and beyond that they free-place on a grid. Locked
  boxes are skipped and the grid lays out around them.


- **Closing the camera window gives the boxes back, and a matrox box can be
  driven too.** Closing that window used to close its cameras with it — the
  arrangement now comes home to the main window, in the same places, and any
  session it had taken control of is hung up on the way out (a promoted session
  has no lease, so nothing else would ever collect it and that controller's one
  slot would be held until the app exited). And **control** on a Matrox box
  embeds the page the camera already serves, sandboxed by the same rule the
  full remote uses — no arming step, because an iframe takes its own clicks and
  a Matrox has no single remote slot to take off anyone; that rule was only
  ever about CV-X.


- **Taking control of a CV-X box went dark two seconds later**, claiming
  another terminal held the camera. It was our own session: the driven picture
  still carried the class the shared beat selects on, so the next tick asked
  for a lease that taking control had just removed, python found the promoted
  session sitting on that camera and honestly answered BUSY — and the re-fetch
  reassigned `img.src`, killing the live stream with it. A picture with an
  owner is no longer the beat's to touch. Every check around control read the
  instant after the click, which is precisely the window where this looked
  fine; the probe now sleeps past a beat and asserts the box is still
  streaming, still says nothing, and has left the beat's selector.


- **Pick several cameras and pop them all out, into a window of their own if
  you want one.** The wall's tiles gained the same selection checkbox every
  other list in the app has (shift+click ranges included), and a **pop out · N**
  button puts the lot into floating boxes, arranged rather than stacked. From
  the **floating** menu, *move them to their own window* hands the boxes to a
  second OS window that is nothing but the cameras — so the main window is free
  for the backup work — with its own slim bar to add, tile and close.
  Both windows then keep feeding cameras, which needed the tile leases to count
  **viewers** rather than assume one: a CV-X has a single session, so the second
  window *joins* it instead of dialling beside it, each window renews its own
  lease, and the session only stops when nobody holds one. Before that, flipping
  the lens in one window hung up a camera the other window was showing.
  Moving boxes between windows costs **zero dials**.
  Two fixes to the boxes themselves: the **lock and close buttons did nothing**
  — raising a box re-appended it to the DOM on every mousedown, which aborts the
  click the browser was about to fire (dragging, which needs no click, worked
  fine and hid it); boxes stack by z-index now and never move. And the resize
  grips were painted over the top-right of the bar, swallowing the ✕ where
  people actually aim. The probe missed both because `el.click()` bypasses hit
  testing entirely — it reads `elementFromPoint` at each button's corners now,
  and asserts a press never re-parents the box.


- **The camera wall grows floating boxes.** A tile is 150 px tall, which is not
  big enough to read a camera's screen from a step away — the workaround was
  four camera remotes opened into their own OS windows and arranged by hand,
  losing the pick, the shared beat and the layout every restart. Now
  **right-click a tile → pop out into a floating box**: drag it by its bar,
  magnet it to a corner or an edge (with a ghost preview of the zone it will
  take), resize it from any of eight grips, ctrl+scroll to zoom inside it, and
  lock it where it is. The bar's title swaps which camera the box shows, so an
  arrangement outlives its contents, and `floating · N` on the cam toolbar
  carries the count with *tile them* / *close all*. Boxes park when you leave
  the library and come back exactly where you left them.
  **Popping a camera out costs zero dials**: the box and the tile it came from
  are two views of one leased session, so a CV-X controller is never asked for
  a second remote slot it does not have. The wall keeps the tile in place but
  renders it as a quiet placeholder with no `<img>` in it at all — the camera
  is fetched exactly once by construction, and the grid never reflows under a
  tech mid-look.
  **Control is opt-in and one box at a time.** A float is view-only until you
  press *control*, which promotes the leased session and swaps the 2 s still
  for the live stream; one click inside then arms it, and only an armed box
  forwards a mouse event. Arming a second box releases the first — button
  included, so no camera is ever left mid-drag — and clicking away or `esc`
  hands the mouse back to the app. Giving control back demotes the session to a
  lease (`cvx_tile_yield`, the new inverse of `cvx_tile_adopt`) rather than
  stopping and redialling, so the controller's single slot is never let go of
  and raced for.
  Under it: the wall's beat became `BV.camFeed` (one budget, one lease map,
  shared by the wall and the floats), the CV-X mouse became `BV.cvxMouse`, and
  `BV.zoomStage` / `BV.chromeInset` came out of the two remotes — all four are
  promotions with both remotes converted onto them, not copies, and the
  existing `ui_cvxremote_probe` / `ui_camwall_probe` passing unmodified is what
  proves each extraction faithful.


- **Pick which cameras the wall shows.** A `cameras · all` button beside the
  CV-X switch drops the wall's own plant → line → camera folders with a
  checkbox at every level, so "just this line" is one click rather than fifty.
  The pick is saved as the cameras that are *off*, so a camera discovered
  tomorrow lands on the wall by itself; taking a CV-X off hands its remote
  slot back at once instead of waiting out the reaper; and the button carries
  the count (`cameras · 12 of 60`) while an emptied wall names the control
  that emptied it — a trimmed wall is never a silent absence.


- **Global-5 robots back up without a password.** R-50iA controllers with user
  management turned on refuse anonymous FTP (530), which is how every backup
  was pulled. Their built-in web server still serves the whole `md:` device,
  so a robot that refuses FTP is now backed up over HTTP instead — the same
  files, the same crash-safe snapshot with its complete marker written last,
  chosen per robot automatically (FTP first, HTTP on a 530, detected on the
  worker thread so an unreachable host never blocks the start). One file that
  stalls is recorded as a skip rather than sinking the backup; a run of stalls
  aborts honestly. Checked live against a real R-50iA line: 672 files, 15 MB,
  reopens in the viewer.

## v1.7 — backups drag in and export out, the statusbar finds the switch, a program plays in 3d, the camera wall lights up all the way down, a matrox pull brings home its photo history, a taught position opens up whole, and the remote views stop zooming the whole app
- **Ctrl+scroll in a remote view zooms the view — and only the view.** v1.6
  said browser zoom was disabled app-wide; it never was. pywebview leaves
  WebView2's own page zoom switched on, and that zoom is window-wide: a
  ctrl+scroll or trackpad pinch that landed anywhere the app was not
  listening — the top bar, a main screen, the Matrox page itself — scaled the
  whole app, chrome included, on top of the text and toolbar size settings,
  stayed that way after the remote was parked, and nothing could read or
  undo it (the remote's % never moved, because it was never that zoom).
  Every app window now locks the browser's zoom the moment it loads — both
  user controls off, factor pinned at 100% — and cancels ctrl+wheel on the
  page as the belt to that brace; the two size settings are once again the
  only thing that scales the app. The remotes' own view zoom also stops
  slamming: a trackpad pinch arrives as a burst of tiny ctrl+wheel events
  and each used to count as a whole 25% step, so one gesture hit 400%; a
  step is now proportional to the wheel delta, a pinch glides, and no single
  event moves more than one notch. Probe-pinned on the real WebView2
  settings, main window and pop-out alike.
- **Positions read whole — and the rail finally shows.** The PR table and a
  program's positions card used to cram every axis into one ellipsised cell
  and put the motion group in a column of its own, so a two-group robot
  listed PR[7] twice and nobody could read either line. Now a position is
  one row (`#` · name · a compact summary) that expands in place into its
  card: every axis at full precision with its unit, the representation, uf/ut
  and config on the head line, and — when a point is taught for more than
  one group — small ‹ › arrows under the data page through the groups
  (`group 1 · 1/2`). Untaught groups are named once, dimly, never paged.
  Extended axes are parsed for the first time: a rail robot's `E1=` in a
  listing (both representations) and `EXT1:` in POSREG.VA now ride on every
  position and register as `E1 700.000 mm`, and the compare report diffs a
  moved carriage like any other axis. Enter toggles the selected row, the
  open set and the chosen page survive leaving the tab, and the row math of
  the windowed table stays exact around the taller rows. "find uses" moved
  into the card, so a click reads instead of jumping to search. Verified
  card-by-card against a real rail robot's files.
- **Export backups to a stick — the manage-backups modal grows a third tab.**
  Pick robots and/or cameras (grouped plant → line, tri-state select-alls,
  a robots/cameras/both filter), choose how many of each device's newest
  *completed* backups to copy — optionally only those from the last X days —
  and hand them to any folder outside the library. The folder layout is a
  row of drag-to-reorder chips — plant / line / robot / date / time, each
  omittable, plus **+** for fixed folders you name yourself (those carry ✕
  instead of a checkbox) — defaulting to `Plant\Line\Robot\Date\(backup
  data)`. The preview tree is computed by the same Python engine the copy
  re-runs, so what you see is what lands; it folds like the rest of the app
  (right-click a folder = toggle its whole subtree). A layout that would
  drop two backups into one folder is flagged as a collision and refuses to
  run rather than silently merging. Copies are verified `.__part` trees
  renamed into place (a crash or cancel can never leave a complete-looking
  half copy), sources are only ever read, targets already holding data are
  skipped and marked "already there", and partials never export (a copy of
  a died pull would read as a fresh complete backup). Two opt-ins: *include
  robot.json* rides each robot's identity sidecar along, making a full
  plant/line/robot/date/time export a rescannable library tree; *zip* turns
  the folder at a level you pick into a CRC-verified `.zip` — "backup data"
  makes one archive per backup, a higher level (say, robot) rolls
  everything under that folder into one archive — while its parent folders
  stay real. The copy runs as a background job with live progress and a
  cancel that stops between files.
- **The star check samples five pairs, and `star_off` finally gets a budget.**
  Two sessions fixed `perf_probe`'s favourite-star flake at the same time and
  their fixes disagreed, so this is what survived the merge. One session went
  at the symptom: the check was a single sample of a 2400-row rebuild against
  a 500 ms line — four consecutive runs gave 532, 466, 397 and 463 ms, and
  only the first failed, straight after `ui_camwall_probe` and its sixteen
  local HTTP servers — so it took the best of five pairs and moved the budget
  to 700. The other session had already gone at the cause: the surgical star
  repaint, which stopped the toggle rebuilding the tree at all.
  On the merged tree the cause fix wins the number. A toggle costs 33.9–67.0
  ms now (`star_off` 32.7–69.2) across four runs of five pairs, so the 700
  would have been ten times the real cost — wide enough for a full rebuild to
  slide back onto the click path unnoticed, which is the entire cliff this
  guards. **The budget stays 150.**
  The sampling is kept regardless, because it is nearly free and the noise
  here is one-sided — a scheduler slice or a GC pause only ever *adds* time —
  so the fastest of a few is the honest floor, and a real regression lifts the
  floor along with everything else. What it buys now is drift resolution
  rather than flake protection: the flake itself is gone at the source, and
  the run taken deliberately straight after `ui_camwall_probe` came back
  40.9 / 37.0 ms, in line with the three idle ones.
  `star_off`, measured all along and asserted never, gets the same 150 rather
  than staying a number nobody checks. And the pair now asserts that it is its
  own undo — same robot every time, same row count afterwards — because the
  favourites strip renders its own copy of the row, which shifts every index
  below it, and the samples are only comparable if that puts itself back.
- **Every move shows the frame and tool it was taught in, and a program can be
  played one tool at a time.** A move's utool is what decides where its TCP
  physically is, so a program that changes tool part-way — most of a drop on
  one tool, a couple of points on another — is really two paths in two
  different frames, and playing it straight through makes the arm lurch
  between them.
  So each row in the step list now carries its `uf`/`ut`, and a program that
  uses more than one tool gets a checkbox per tool above the list. Unchecked
  tools leave the drawn path, the point markers, the run and the framing;
  their moves stay in the list, struck through, because they are still
  evidence about the program. A program that only uses one tool gets no
  checkboxes at all, and the last tool cannot be unchecked — an empty run is
  not a filter.
  The honest part: skipping a move means the next one is joined **directly**,
  which is not a path the robot ever takes. Its interior waypoints were solved
  along a straight line from the point now being skipped, so keeping them
  would bow the arm through space the run no longer visits; they are dropped,
  and the panel says plainly that the joins are not real path.
- **The program picker moved into the panel, and stopped listing programs it
  cannot draw.** It was a dropdown under the toolbar button, which on a real
  controller meant six hundred lines of crushed, clipped text covering the very
  viewport you were picking a program to look at. It is a section in the side
  panel now, at the bottom, with room to breathe: one row per program, its
  comment beside it, and its taught-point count on the right.
  It offers only listings that carry taught positions, because a program with
  no `/POS` section has nothing to draw — on a real controller that turned out
  to be 58 of 400. Nothing is hidden for good: "show all" lists the rest, the same way
  "show disabled" reaches the empty zone slots, and a line underneath says how
  many are being held back and why.
  The toolbar's `program` button went with the dropdown. The picker is in the
  panel; a second door into the same list is one door too many.
  Counting the points is deliberately cheap — anchored at `/POS`, ids only,
  about 19 ms across 660 programs against the 10 ms the existing header pass
  already spends on the same text. It counts taught points, not references, so
  a `P[1]` sitting in a motion line is read as the reference it is; counting
  those would call every program positional and the filter would be a lie.
- **Press play, and the robot runs the program.** The 3d view gained a player
  bar: play, pause, back to the start, a scrubber, and a quarter/one/four-times
  speed. The arm walks the taught path through the DCS zones, and clicking any
  move in the list jumps it there.
  Between two taught points it interpolates in joint space, which is exactly
  what a FANUC joint move does — all axes starting and stopping together — so
  a J move is not an approximation of anything. A linear or circular move is
  walked in substeps along the drawn line, so the arm follows the path instead
  of bowing off it.
  Timing is the programmed speed wherever the listing proves it: a feedrate
  over a computed distance, or a time-specified move. A percentage move is a
  percentage of an axis speed no backup file anywhere records, so that one is
  an assumption and is labelled one. There is no acceleration, no
  deceleration, and no CNT blending, and the viewport says so the whole time
  it is running: this is a path preview, not a cycle time.
  It works with no `requestAnimationFrame` at all — the same fallback a plant
  PC on the software-rendering rescue path may need — and the playhead runs
  off the wall clock in both paths, so a throttled window advances by real
  time rather than stalling.
- **The arm goes where the program says.** Pick a step in the 3d view and the
  robot poses at that point. A joint-recorded point uses its own taught angles
  — exact, no solver involved, and labelled `exact` to say so. A cartesian
  point is solved for, by a damped-least-squares inverse over the same chain
  the forward pose has always used, and the answer is only accepted when
  running it back forward reproduces the taught point inside half a
  millimetre. When it doesn't, the point still draws and its row goes amber
  with the residual the solver actually reached — "not reached", which is a
  different finding from "not placed" and is kept a different one.
  One thing the app cannot check and therefore says out loud: a robot can
  reach the same point with its elbow up or down, and both are correct to
  within nothing. The taught CONFIG string records which one the robot used,
  but nothing in this app has ever proven what its letters mean, so it is
  carried verbatim and not read. The solver instead starts from the previous
  step, which keeps the posture continuous the way real motion is — and the
  viewport says plainly that a solved posture may differ from the one the
  robot used. Anything that would make that claim stronger needs a pendant.
- **A program's path, drawn where it actually is.** The 3d view gained a
  program picker in its toolbar (and a "view in 3d" button on the programs
  tab's positions card): pick a program and its taught points draw among the
  DCS zones, in the same millimetres, with the line between them. The side
  panel lists every move — line number, the instruction verbatim, and what we
  could make of it — and the selected one opens its evidence: the raw CONFIG
  string, the taught numbers, the uf/ut as written, the world position we
  computed, the distance and how long the move takes.
  A cartesian point is a pose *in its user frame, measured to the tool*, so
  neither number means anything alone; the composition is the inverse of the
  one the flange measurement already proves against a controller's own report,
  reused rather than re-derived. A joint-recorded point needs no frames at all
  — forward kinematics places it exactly, through the same chain the arm poses
  on, and it is labelled `exact` to say so.
  Nothing is placed that cannot be proven, and nothing that cannot be placed
  is dropped. A move whose position the program never recorded, an anonymous
  `P[...]`, an indirect `P[R[4]]`, a masked value, an uninitialized position
  register or one a running program overwrites, a missing or uninitialized
  frame, `uf: F` resolved to whatever was current, a point taught for a
  different motion group — each stays in the list, dimmed, saying which of
  those it is. The viewport prints how many.
  The contradiction gate extends to it: a backup whose kinematics disagree
  with its own position report already refuses to draw the arm, and now
  refuses to place joint-recorded points too — while its cartesian path still
  draws, because that composition never touched the kinematics.
- **The 3d view has a test at last.** Its own subsystem doc called the
  unprobed viewport "the uncomfortable part" — the forward-kinematics probe
  pinned the *math* while nothing pinned the pixels. `ui_view3d_probe.py` now
  boots the tab hidden on two fabricated backups and asserts on real DOM: the
  zones draw, the arm poses, the scene layers stay in paint order, the view
  cube snaps and refits, elevation stops exactly at the pole, per-tab state
  survives leaving and coming back, and the whole program-path surface behaves
  — including the contradiction case, end to end.
- **A program's moves are read as structure, not text.** A new parser
  (`parsers/ls_motion.py`) turns the `/MN` instruction stream into moves: type
  (J/L/C/A), destination, speed with its unit, termination (FINE, CNT, or a
  register-driven CNT whose value a listing cannot know), and the option
  tokens. Nothing shows this on screen yet — it is the groundwork for drawing a
  program's path in the 3D view.
  Two rules it exists to get right. The destination is the reference
  **immediately after the motion letter**, never "the first `P[..]` in the
  line": options carry references of their own (`Offset,PR[7]`, `Skip,LBL[3]`,
  `TIME BEFORE 0.5sec,DO[1]=ON`), and reading one of those as the destination
  would put the arm somewhere the robot never went. And bracket contents nest,
  so `P[R[4]]` is scanned by bracket depth rather than by a character class
  that would quietly truncate it. A circular move collapses into one move: the
  numbered line names the via point, its continuation row names the end point.
  Durations say how well they are known. A linear feedrate over a computed
  distance, and a time-specified move (`3sec`), are **derived**. A percentage
  move is **assumed** — no `.VA`, `.DG` or listing in a FANUC backup records
  per-model maximum joint rates, so the number rests on an assumption and says
  so. A register-driven speed is **unknown** and yields no number at all.
  Alongside it, the `/MN` scan itself moved into the parser that owns the
  format (`ls_program.mn_stream`) — numbered lines plus the continuation rows
  of circular moves, remark state inherited. The health scan now reads that
  instead of its own copy; it was the third place needing the same scan.
- **Every robot's actions ride its backup tab.** Right-clicking an open
  backup's tab offered exactly two things — pop out and close — so acting on
  the robot you were already looking at meant going back to the library first:
  the listing is off the screen while a backup is open, and with it went every
  way to edit that robot, note it, open its folder, or send its programs to the
  editor. A tab's right-click now carries the robot's own menu above a divider,
  with pop out and close still beneath it. It is not a copy of the library
  row's menu, it IS that menu — one builder serves the row, the row's ⋯ and the
  tab, so an action added to one appears on all three (the probe asserts the
  two match rather than a frozen list, which is the part that keeps it true).
  A backup with no library entry behind it still gets the plain two-item menu
  rather than actions that would do nothing. Adding a note from a tab uses the
  row's own inline editor when the listing is on screen — scrolled to first, so
  the cursor never lands somewhere you can't see — and the edit window's notes
  box when it isn't.
- **"Add all programs to edit workspace" takes the whole selection.** Ticking
  four robots and clicking it on one of them added one robot's programs and
  quietly ignored the other three ticks. It now acts on every selected robot,
  and the label says which — "add all programs from 4 selected robots to edit
  workspace" — so the menu can never act on rows you had forgotten were lit;
  right-clicking a row that is NOT ticked still means that row alone, and a
  tab's menu, which has no selection behind it, always means its one robot.
  One robot that can't be read no longer sinks the batch: everything readable
  is added and the rest are named in the toast, the way the other batch flows
  report. A backup that simply holds no TP programs now says so, instead of
  claiming they were "already in the workspace".
- **The camera wall stops going dark past the twelfth tile.** On a wall of
  fifteen cameras the first nine showed pictures and the last six were black
  rectangles with no message on them at all — while every one of those cameras
  was up and serving a picture, several of them *newer* than the ones the wall
  was showing. Nothing was wrong with the cameras or the network. The wall
  starts at most six new pictures every two seconds, which is a deliberate
  kindness to the plant network, but it handed those six out by starting at the
  top of the list every single time. A picture takes about a second and a tile
  wants a fresh one every two, so the same twelve tiles at the top used up the
  whole allowance forever and the thirteenth onward was **never asked for a
  picture at all** — with 56 cameras in the library, 44 of them could never
  appear. Never being asked is also why they had nothing to say: a tile only
  knows it is in trouble when a request fails, and no request was ever made,
  so it sat there blank, which looks exactly like a dead camera. The allowance
  now goes **round the wall** instead of restarting at the top: a tile that has
  never shown a picture jumps the queue (so a row you have just scrolled to
  fills in on the next beat), and the ordinary refresh picks up where the last
  one left off, so every tile gets its turn. A bigger wall now means each tile
  refreshes a little less often — never that some of them never refresh at all.
  Two smaller things came with it: the wall no longer spends its allowance on
  tiles up to two screens away that nobody is looking at, and a tile still
  waiting for its first picture now says **"waiting for its first frame…"**
  instead of showing an empty black box. This was hidden by a test that used
  nine cameras (fewer than the twelve that worked), drove the tiles by hand
  instead of letting the wall's own timer do it, and only ever tested Keyence
  cameras — which are the one kind this never affected, because a Keyence tile
  only spends the allowance once, when it first connects. Matrox tiles pay
  every time, and Matrox is where the wall went dark. The test now uses
  twenty-four cameras of both makes, lets the real timer drive, and refuses to
  run at all if fewer than thirteen tiles are on screen.
- **A "CV-X live" switch on the library toolbar.** On the right-hand end of the
  same bar as "+ add robot", while you are on the camera wall: one click takes
  every Keyence camera off the wall, and another puts them back. It is not just
  a filter — mirroring a CV-X takes that controller's *single* remote slot for
  as long as its tile is on screen, so a wall left open on a Keyence line is a
  terminal nobody at the HMI can use. Switching them off hangs up every one of
  those sessions immediately rather than waiting out the eight-second lease, so
  the slots go back at once. Matrox tiles are unaffected and keep running. The
  setting is remembered, and if switching them off empties the wall it says so
  ("… CV-X cameras are switched off") instead of reading as an empty library.
- **The camera wall sorts by camera type.** The sort button gains a fourth
  option while you are on the wall — name, IP, last backup, and now **camera
  type** — which groups the Keyence tiles together and the Matrox tiles
  together inside each line instead of interleaving them. Worth having because
  the two vendors are genuinely different animals: they mirror through
  different paths and they fail in different ways, so working through one of
  them means working through one of them. Picking the same option twice
  reverses it, like every other sort. It is offered only on the wall, where it
  means something, and reads as plain "name" back in the backup lens. Fixed
  alongside: the sort button never updated its own label — it looked in the
  wrong place for itself, so it kept showing whatever it started as no matter
  how many times you changed the sort.
- **A camera that is up no longer gets called dead.** Three Matrox tiles read
  "no image — not answering" about cameras that answer in a thirtieth of a
  second. The frame a tile polls, `SavedImages/HMIImage.jpg`, is not something
  a Design Assistant camera serves on its own — a step inside the camera's
  project writes it, and a project built without that step has nothing at that
  address, ever. A dark tile now asks once (and at most once a minute) which
  kind of dark it is: a camera that replies at all, even to say "no such file",
  is up, so its tile reads **"no HMI image published"**; only a camera that
  does not reply at all still reads "not answering". Nothing the viewer can do
  will produce a picture for those cameras — that needs a change to the
  camera's own project — but a tech reading the wall is now pointed at the
  project instead of at a power cable.
- **The camera wall lights up all the way down.** On a real line every CV-X
  tile read "no image — not answering" while clicking that same camera opened
  it instantly. The tiles were not wrong about anything they could see: each
  one held its mirror open as a never-ending stream, all of them from the one
  local bridge address, and a browser only allows six connections to an
  address at a time — so from the seventh camera on the picture was never
  refused, just never sent, and a tile that stayed dark once was never asked
  again. A tile now asks for a single still frame on the same two-second beat
  the Matrox tiles already used: the connection is handed straight back, the
  wall scales to as many cameras as a line has, and a tile that misses a
  picture simply tries again on the next beat instead of staying dark until
  the app restarts. Live mirroring is unchanged where it belongs — the
  full-screen remote and its pop-out window still stream. Tiles also learned a
  third thing to say: a controller that is connected but has not sent a
  picture yet now reads "connected — no picture yet" rather than claiming the
  camera is not answering, and a tile that once reported a held slot no longer
  keeps saying so after the slot comes free. Nine cameras on one wall is now a
  test (every other camera test used one, which is exactly why this reached
  the plant floor).
- **The theme editor takes color codes, and keeps a palette.** Every color
  row grew a hex field beside its picker — paste `#0d3b3e` and it applies
  the moment the code is whole (a letter O reads as zero, because codes
  hand-copied from chat and screenshots carry them), half-typed codes never
  flash a wrong color, and junk marks the field instead of painting. Next to
  the colors sits a saved palette: ＋ keeps the highlighted row's color,
  clicking a swatch paints the highlighted row, × forgets one. The palette
  is yours rather than any theme's — it lives in settings and follows you
  across every theme you build. A draft restore now also repaints all nine
  pickers (the four main ones used to keep their stale colors), and a quick
  save no longer resurrects its own draft — the debounced draft write used
  to fire after save had cleared it, so the next open grew a ghost
  "unsaved edits" bar for a theme that saved fine.
- **Existing backups drag-and-drop into the library.** `+ add robot` grew a
  third entry — *import backup folder…* — for the coworker question "how do I
  add a backup I already have?" without teaching anyone the folder
  convention. Drop a folder (or browse to it): one robot's backup or a whole
  slice of robots, dated trees, bare flat folders, even a stray `Latest/`
  mirror — the scan groups it per robot (mirrors dedup against their dated
  twins), reads device types off the same markers the library trusts, and
  shows it all pre-ticked with sizes and honest leftovers (junk says "no
  backups found inside", a folder already under the root says so, a capped
  walk says it was capped). Pick plant &amp; line (the discover flow's own
  step, now shared) and the copy runs in the background: file-for-file
  through the MAX_PATH-safe path with modified times kept, staged to
  `.__part` and verified before landing, *never* touching the source. A
  snapshot that already exists lands as a skipped duplicate when it verifies
  identical, a reported conflict when it doesn't — never an overwrite. No
  fabricated sidecars: a bare folder's dated home comes from its own
  `backup.json` when it has one, and a folder-mtime stand-in is labeled
  "date from folder timestamp" right in the list. The landed tree is adopted
  by the normal rescan, exactly as if Explorer had copied it in — the import
  is that same supported path, with the plant/line question asked for you.
  (A drop while the import window is closed gets a pointer to the flow —
  never a silent ignore, never a surprise import.)
- **CV-X cameras join the camera wall.** The cam lens used to tile Matrox
  only; Keyence controllers now tile beside them, each tile mirroring the
  controller's live screen through the same remote-desktop bridge the overlay
  uses — strictly view-only: no input path is ever wired to a tile, and the
  mouse endpoint refuses a tile session outright. Tiles dial staggered under
  the grid's existing per-beat cap, back off honestly when a camera is off or
  another terminal holds its one remote slot (and say which of those it is),
  and hold that slot only while actually being watched: sessions are leases
  the grid renews each tick, and a reaper hangs up anything unwatched for
  ~8 seconds — lens flipped, window hidden, tile scrolled away, an overlay or
  modal up — so the slot frees itself for Keyence Terminal on another PC.
  Clicking a tile opens the full remote by adopting the tile's live session;
  the controller is never asked for its slot twice.
- **The CV-X remote paints its final frame.** When the controller's screen
  settled, the browser held the last frame of the burst un-painted until the
  mouse moved — Chromium's multipart parser releases frame N only when frame
  N+1's boundary arrives, and the CV-X pushes frames on change only, so the
  stream simply went silent at exactly the wrong moment. The bridge now
  re-sends the settled frame once after a 150 ms idle (the duplicate becomes
  the held part, so what is on screen is always current), stops nagling the
  loopback socket, and paces the writer on a per-frame condition instead of a
  40 ms poll. Applies everywhere the mirror renders: the overlay, the pop-out
  window, and the phone view behind it. The MJPEG writer also gains its first
  tests — a real session handshakes against a loopback fake controller and a
  raw HTTP client reads the stream a browser would.
- **The statusbar says whether you are actually on the plant switch.** When a
  backup fails on the floor, the first question is whether it is you, the
  network, or the device, and until now the app had no opinion at all. A pill
  now sits between the status line and the version reading one of five things —
  `no plant adapter`, `no link`, `no ip`, `no gateway`, `connected` — each
  naming the next thing to check rather than just going red. It is read
  entirely from this laptop: adapter link state, address, gateway and the
  neighbour (ARP) table, straight out of `iphlpapi` through ctypes
  (`netlink.py`). **The switch is never contacted** — no SSH, no SNMP, no
  credentials anywhere in it. Two measurements shaped the design: the whole
  read costs 12 ms (the PowerShell cmdlets that answer the same questions cost
  3.8 s, which is why the discover dialog's adapter list was never poll-able),
  and on a healthy plant segment 13 of 15 neighbours sit in ARP state `stale` —
  so `stale` renders as *known and quiet*, never as a fault, or the panel would
  cry wolf on a perfectly good network.
- **Clicking it lists what is on that switch.** The OS's neighbour table merged
  with the library: known devices by name, and anything answering that is *not*
  in the library flagged rather than hidden — an unexpected device on a robot
  subnet is exactly what you want to see. A device the laptop simply has not
  spoken to since the cable went in shows a hollow ring and says so; it is
  never painted as down. Devices on other subnets are honestly out of scope,
  because they are reached through the gateway and cannot be seen from here.
  A dot pulses only when that device's entry genuinely just refreshed, so a
  blink always means real traffic. Which adapter counts as the plant link is
  decided by where your own library devices live (on the dev machine: 83 on the
  dongle, 0 on wi-fi, 0 on the tunnel) and the panel shows that reasoning and
  lets you pin a different one — wi-fi is never promoted on a hunch, because
  calling a phone hotspot "connected" would answer a question nobody asked.
- **"check now" is one ARP request per listed address.** Layer 2 only, touching
  no service on the device — strictly gentler than opening a camera's FTP or
  SMB port — and it refreshes the very table the panel already reads, so there
  is no second set of answers to disagree with the first.
- **The plant-link pill tells a stale pin from an unplugged dongle, and looks
  like the rest of the statusbar.** A pin to an adapter that is no longer in
  the table — the dongle out, or a pin left over from another dock, PC or VM —
  read "dongle unplugged?" forever over an empty panel, printed `pinned-missing`
  raw in the *chosen* row, and kept the only way out folded shut at the
  bottom. It now names the pinned adapter and both causes, shows the ghost as
  the choice in force in the adapter picker, and offers *use automatic* right
  in the panel. The pill is now the same plain chip as the update and credit
  pills beside it (no dot, no button chrome, one shared size), *check now*
  only appears when there is something to check, the segment list only when
  there is a segment, and the panel's paragraphs shrank to one-liners.
- **A Matrox backup now brings home the last 25 photos, not the last one.**
  The pull used to take the newest `SavedImages/<date>/` folder, which on a
  real shop-floor camera is usually a single inspection — a 367-file backup
  whose photos tab had exactly one photo in it. It now walks the date folders
  newest-first until it has 25 photos (a slider in ⚙ → preferences → matrox
  cameras, 1–100), so a camera arrives with a run of recent inspections to
  scroll back through. Photos, not files: a photo is the camera's jpg + png +
  txt triple. Only the newest day's come whole — an older photo brings its jpg
  and its sidecar and leaves the png behind, because the two images are the
  same 1920×1200 frame and the png is ten times the size (measured on a real
  pull: 2.29 MB against 213 KB). A photo the camera saved as a png only still
  comes, as its png: a photo listed but not showable is the dishonest kind of
  small.
- **Backing a camera up again adds to the snapshot instead of cloning it.**
  Two pulls of one camera minutes apart used to leave two ~400-file folders
  differing by a single photo (there are two such pairs in the field library
  right now). A re-run whose `da/` tree matches the camera's newest complete
  snapshot file-for-file now folds its new photos into that snapshot and
  removes the folder it just pulled into, so a camera's photo history
  accumulates in one place. The snapshot keeps its own `taken` and records the
  visit as `updated` + `topups`; the library reads "last backup" from the
  top-up, so a camera pulled this morning never reads as weeks stale, and the
  camera's overview carries a **photos added** stamp beside the take time (in
  the hero chips and in every dated-backup row) so a top-up run never looks
  like it did nothing. This is
  the one place the app writes inside a backup folder and it stays one — it
  only ADDS files the camera itself produced, never rewrites or deletes one,
  never touches a partial snapshot, and runs only after the pull has already
  landed as a complete snapshot of its own, so a death mid-fold leaves two
  honest folders and never a hole. A real `da/` change still earns its own
  dated snapshot, exactly as before.
- **Two old bugs fell out of building it.** The `Latest/` mirror copied with
  plain paths, so a deep Matrox tree tripped Windows' 260-char limit and the
  mirror silently stopped tracking while every dated snapshot looked perfect —
  it now uses the same `\\?\` prefix the downloads have used since v0.99h. And
  the camera writes hours before 10:00 with no leading zero
  (`…-2026_07_07-9.14.30.020`), so sorting those filenames as text called a 9am
  shot the newest of the day: that decided the photos grid's order and which
  sidecar a camera was named from, and now the timestamp parts are padded
  before they are compared.

## v1.6 — the camera's 3d view, background scans, and remotes on the tab strip
- **The Keyence remote stops "freezing" between clicks.** The live screen
  streams as MJPEG, and Chromium renders a multipart frame only once the
  boundary that *ends* it arrives — the server framed parts lazily, so the
  newest screen (exactly the one your click was waiting on) sat invisible
  until the *next* frame, which on an on-change stream meant your next mouse
  input. In the field that read as "frozen — orbit the cursor until it
  updates." The stream now closes every frame eagerly and repeats the newest
  frame about once a second during a lull, so the picture is always current
  and the connection provably alive (`test_mjpeg_closes_each_part_eagerly…`
  pins the framing invariant: boundaries = parts + 1).
- **Remote views ride the session bar like open backups.** A live camera
  remote (CV-X mirror, Matrox web UI) used to take over the entire window —
  no tabs, no way to glance at the backup behind it. Now it parks on a chip
  with the monitor icon: the panel sits below the top bar, esc or navigating
  anywhere hides it with the session held (the stream and pages stay warm, so
  the chip brings it back instantly, exactly as you left it), re-opening the
  same camera focuses its chip instead of redialling its one remote slot, and
  the chip's ✕ is what disconnects. Different cameras can stay open on
  side-by-side chips. Solo pop-outs and owned remote windows keep the old
  takeover — they have no strip to park on. The old fullscreen tab-key guard
  is retired: number keys now deliberately switch screens, because a route
  parks the remote.
- **Ctrl+scroll zooms a remote view — locally.** Browser zoom is disabled
  app-wide (the page-zoom era is over), so the remotes grew their own:
  ctrl+wheel, ctrl+= / ctrl+-, ctrl+0, and a % button with presets. On the
  CV-X the fitted screen box scales and the stage pans, mouse mapping intact,
  and a ctrl+wheel is never forwarded to the camera (a plain wheel still
  drives the controller's own zoom — probe-pinned both ways). On the Matrox
  the iframes scale like browser zoom, including below 100% to fit an
  oversized operator page. Zoom lives with the view: parked and restored it
  keeps, a fresh open starts back at 100%.
- **The screens dropdown survives compare, search, and program diff.** Those
  are hidden always-on screens — not in the screens list — so landing on one
  erased the active tab's "· screen ▾" breadcrumb, and with it the only mouse
  path back out of a compare. The breadcrumb now keeps naming the screen you
  stand on and its menu still opens (probe-pinned on both #compare and
  #search).
- **Background effect settings: the rack follows the picker, and the dials
  finally survive a restart.** Switching effects rebuilt the per-effect
  slider rack on menu-*open* instead of on the actual pick, so it trailed one
  effect behind until the dialog was reopened — the rack (and the density
  ceiling) now repaint on the pick itself. Worse, the six global dials wrote
  their *first* drag's values to disk forever: the debounced writer captured
  that first snapshot and every later drag re-fired it, so everything looked
  right all session and snapped back on restart. The writer now reads the
  live values at fire time (per-effect dials already persisted correctly —
  keyed `bgfx_p_<effect>_<dial>`, seeded back at boot). One `defaults` button
  returns the whole background block — the six dials and the active effect's
  own — to stock.
- **The 3d viewports: instruments that survive every setting, one cube for
  both viewers, and drag frames 4–7× faster.** The floor grid and the
  orientation cube are instruments, not chrome — they used to vanish with
  the "borders off" display setting because they borrowed its `--edge`
  tokens; now they keep their exact look in either mode. The snap cube (26
  targets: faces, edges, corners) moves out of view3d into a shared
  `BV.viewCube` primitive, and the camera mesh viewer gains it plus the
  same perspective toggle the robot view has — and in both viewers the mm
  ruler now hides while perspective is on, because mm-per-px varies with
  depth there and a ruler that lies is worse than none. The mesh painter
  learns the classic software-renderer moves, each exact or honest: face
  normals precomputed once per mesh; backface culling only on meshes
  *proven* closed and consistently wound (every directed edge pairs with
  its reverse — open scan surfaces keep the two-sided draw, and decimated
  soups fail the proof by construction); painter order by O(n) counting
  sort on quantized depth; same-shade, same-winding depth runs batched
  into one fill; and big meshes drag at 0.6× backing resolution without
  the antialiasing hairline, settling to a full-quality frame on release —
  the resting image is always exact. Measured on the real 29,424-triangle
  part that raised the complaint: drag frames that cost 258–452 ms before
  (varying with machine load) cost 45–93 ms now, 14–27 ms internal per
  coarse frame, with 51% of the part's faces skipped only because its mesh
  proves closed. The enlarge lightbox carries the cube too, and
  `ui_cvx3d_probe` pins all of it — cube render and snap, the perspective
  toggle, the borders exemption, and the closed-culls/open-never-culls
  proof. And the field-reported **seamless mirror**: the top plan and the
  bottom plan are exact XZ mirror images that both draw X up-screen, and
  spam-clicking the cube's rim targets teleports across the equator with
  only the cube's small label as a tell — reading a keep-out zone off a
  mirrored layout is exactly the wrong-data case this app exists to
  prevent. Any below-floor camera (snapped or dragged there) now stamps
  "⚠ viewing from BELOW the floor — the layout reads mirrored" first in
  the viewport notes; bottom views stay reachable, because under-cell
  inspection is legitimate evidence — the ambiguity was the bug, not the
  viewpoint. *Known issue (field-reported 2026-08-28, parked): occasional
  missing triangles and wrong front/behind stacking after this engine —
  ranked suspects and the one-line cull kill-switch live in ROADMAP's 3D
  follow-ups.*
- **Scans become background jobs — closing a window no longer cancels minutes
  of work.** The fleet health scan and the network discover used to live and
  die with their dialog: an Esc mid-scan (or, for discover, one stray click
  outside the window) silently killed the job and every minute it had already
  run. Now closing only *detaches*: the scan keeps running, and the same
  global progress strip the backups use grows one compact row per live scan —
  its label and live n/total, an **open** that re-attaches the window right
  where it was, and a ✕ that is now the only close-shaped gesture that
  cancels anything. A fleet scan that finishes while detached still saves its
  report (reopening the scan window goes straight to it), a finished network
  sweep re-lists its results when discover reopens, and the whole app stays
  usable — backups included — while scans grind. Closing the app itself now
  asks about a running scan the same way it always asked about running
  backups.
- **Cleanup: the library learns to let go — without learning to delete.** The
  manage-backups modal (was "last backup") splits into two tabs. **report** is
  the taking side: the last run with retry-failed, the stale list, and the
  never-backed-up robots finally *listed* behind a fold instead of only
  counted. **cleanup** is the keeping side: one grouped checklist of every
  snapshot the retention policy says is safe to lose — partial snapshots with
  newer completed siblings (age-exempt: a pull that died is junk from day one,
  so each row states its own age instead), and superseded backups older than
  N days (default 90) beyond the newest-K completed per robot (default 2). Verdicts are
  computed once, in Python (`lib_retention`), and the same engine re-judges
  every pick inside `lib_stage` — the checkbox list is a request, not an
  authority. Checked snapshots MOVE into `<library>/_staged`, a mirrored tree
  the scanner treats as reserved (like `Latest`), every move logged to
  `staged.log`; deleting that one folder in Explorer is the human's step, and
  restoring is moving a folder back and rescanning — files are law. Protected
  snapshots stay visibly locked with their reason — latest completed, within
  keep-N, the robot's only backup or last trace, pinned, offline, undated —
  and the old-but-latest case warns "take a fresh backup first" instead of
  ever becoming deletable. A per-snapshot **pin** (kept on the library entry,
  keyed by the snapshot's timestamp, so it survives rescans and relocates)
  makes "keep forever" one click. Nothing anywhere in the app deletes backup
  data; staging claims its own tree delta, so no rescan is ever paid for it.
  Two preferences round it out: a **staging destination** (the library's
  `_staged`, any folder *outside* the library — a second disk actually
  reclaims this one — or the **Windows recycle bin**, which the shell can
  restore from and Windows' own storage policy expires; local drives only,
  because a network share or USB stick has no bin and "recycling" there would
  silently hard-delete, so the app refuses), and **auto-stage partial
  backups**, which sweeps dead pulls for you when the cleanup tab loads —
  deliberately skipping any partial that is a robot's *newest* snapshot,
  because that partial is the evidence the robot's current state was never
  captured. Those robots get a **backup broken** button on the partial
  section instead: back them up now, and the fresh completed backup is also
  what frees their partial for the next sweep. Staging itself runs as a
  **background job with live n/total progress** — same-volume staging is
  instant renames, but a cross-volume destination is a real file-by-file copy
  that takes minutes at plant scale, and the first field run proved the old
  synchronous shape let the app imply "done" mid-move (an app exit followed;
  the per-snapshot transaction kept every backup intact, but the lesson
  stuck). Close and reopen the modal and it reattaches to the running move.
  Cleanup lists fold plant → line → **robot**, so a robot with a dozen old
  backups is one row with a count until opened, and the whole tab dropped its
  sentence-length labels: categories are two words, protections are one
  ("latest", "kept", "pinned" — the full why lives in each row's hover tip),
  and byte totals finally know what a gigabyte is.
- **The files tab extracts to USB.** Every row grew a checkbox — tick one,
  shift-click a range, or take the header box, which selects exactly what the
  filter shows (the `tp` chip plus one click is every TP file in the backup).
  "⇪ extract" copies the ticked files byte-for-byte to a folder you choose,
  under one folder named for the robot with each file's path kept beneath it,
  so extracts from two robots in a row can never interleave. Same trust
  contract as the editor's export (and the same folder pick + reveal, so both
  remember the same last destination): never into a backup, `.part` → rename
  landing so a yanked stick never leaves a half-written file pretending to be
  whole, and each copy keeps the source's modified time — extracted evidence
  still dates itself.
- **A Keyence camera backup now has an overview and a 3d view.** The tab strip
  used to offer a CV-X backup nothing but photos and files; the robot-only
  screens are gone for cameras (they always were on v1.5 source — the greyed
  strip lived only in pre-63f7196 builds) and two camera surfaces light up in
  their place, both data-driven through `TAB_REQUIREMENTS` specials
  (`"*camera"`, `"*cvx3d"`), so badges, digit keys and the screens menu all
  agree for free.
- **The camera overview** keeps the dated-backup picker/compare/remote
  toolbar, and pairs the CV-X crossfade hero (greyscale⇆height, the same
  slider the photos tab grew in v1.3 — now extracted into a shared
  `BV.photoFigure` so one renderer serves both tabs) with summary cards:
  camera identity, the controller's own program names, and a 3d card
  (model counts · the cell's robot · calibration pairs) linking to the viewer.
- **The camera 3d view** decodes the backup's own model blobs — the
  registered part CAD and workspace scans hide inside `TDC_L`/`WSM_L`
  containers as zlib-wrapped binary-STL facets (`parsers/cvx_models.py`,
  format read off a real 3D-pick backup and self-validating: a stream is
  geometry only when its records prove unit normals) — and renders them in a
  hand-rolled canvas-2d mesh viewer on the existing `proj3d` math (orbit /
  pan / zoom-about-cursor / mm ruler / enlarge lightbox; WebGL stays parked).
  Matching templates, the FANUC robot identity and the hand-eye calibration
  run (38 recorded pose pairs on the real camera) are listed as honest info
  cards — recognized, sized, labeled, and explicitly *not* rendered, because
  their encodings are not decoded.
- **The gripper and the robot arm render too.** The `HND_L` hand/EOAT blob had been
  written off as an unreversed encoding — wrongly, and the reason was
  alignment: the mesh is the same binary-STL facet geometry, but stored
  uncompressed, in 48-byte records (twelve float32, no attribute word), at a
  file offset that is *2 mod 4*, so the earlier pass reading 4-aligned floats
  saw nothing but noise. It decodes now, and a hand draws and extracts to
  `.stl` exactly like the part CAD. Nothing is hardcoded: blocks are located
  by a run of records whose normals prove themselves unit (or exactly zero,
  which STL allows) and grown outward while the bytes still read as facets, so
  a file with no mesh honestly yields nothing. Real hands decode at 46,952 and
  481,039 facets — and pointing the same decoder at `RBT_G_RMD`, whose ~1.8 MB
  of "proprietary mesh" had been written off for the same reason, produced a
  whole FANUC M-20iD/35 (32,250 facets) with no robot-specific code. The arm
  is one fused mesh at its saved pose, so it draws but cannot be posed.
- **Meshes stop being decimated for no reason.** The display cap was 30k
  triangles, which halved a 32k robot arm into visible holes — sampling a
  triangle soup punches gaps, so the cap is worth real milliseconds. Measured
  redraw in the real window (5,144-tri part 23 ms · 48,066-tri scan 34 ms ·
  32,250-tri arm 81 ms · 481,039-tri gripper 413 ms) put the cap at 60k: every
  real mesh but the giant gripper now draws whole. The model list proves a
  gripper's mesh exists from a bounded prefix rather than decoding it (a probe
  costs ~0.3 s against 1.2-1.9 s) and leaves its triangle count honestly blank
  until you open it; the arm is the exception, because its block sits ~290 KB
  in, so a probe would cost 93% of a real decode and answer nothing - it is
  decoded properly and counted.
- **Extract STL** writes any viewable model as a real binary `.stl` (byte-exact
  facet records, full detail even when the viewer decimates) to a user-picked
  folder through the house export contract — never into a backup, `.part` →
  rename, reveal-in-explorer — one model or all of them at once.
- **The logic tab shows each script once, and whole.** First cut listed every
  script twice and cut each one short: a program is stored twice (a working copy
  and a recovery copy) and the pair is not byte-identical, so an equality test
  missed it — the blocks are now paired by length and only the working copy is
  read. And a script is stored in PIECES with binary records between them, so
  the old "any gap ends the script" rule stopped at the first one and hid the
  ending; the gap distribution is cleanly bimodal (tens of bytes inside a
  script, tens of thousands between scripts), so the split now happens on
  distance. A real camera went from 26 half-scripts to 6 whole ones, and the
  longest grew from 74 lines to 99 — the 25 lines it had been missing included
  its closing `ENDIF`. Runs of decoded rubbish that are technically comments
  (`'5` repeated) no longer count as scripts, while a technician's notes-only
  tool still does.
- **The logic tab leads with the Calculation units.** A program's block holds
  more script-shaped text than the controller lists as a Calculation — helper
  expressions belonging to other tools share the region — and a technician
  comparing the tab against the camera sees only their calculations. The rail
  now leads with the units whose own first comment names them one (the shop's
  convention: `'Dual Bin 1 Calculation Redundancy`, `'Path priority
  Calculation`), and the rest folds behind a "show other script text" toggle.
  It is a convention rather than a guarantee of the format, so nothing is
  dropped, and a program whose scripts name none of themselves shows all of
  them rather than going blank.
- **The 3D view leads with the part models.** The registered part CAD is what
  that screen is for; the workspace scans, gripper, arm, calibration and
  templates the backup also carries now fold behind one "other models & data"
  toggle — present and openable, just not in the way.
- **A camera backup now shows the calculation logic the camera actually runs.**
  A CV-X inspection program is more than tools and pictures: it carries the
  expression scripts a technician wrote — `@local` variables, `IF`/`ELSEIF …
  THEN`/`ENDIF`, `ANSn` outputs, and `Tnnn.RSLT.<MNEMONIC>[i]:MS` references
  pulling another tool's result — and those lived only behind the controller's
  own screen. The **logic** tab reads them straight out of `inspect.dat` and
  shows them as plain text, so the judgement a camera makes can be read at a
  desk, and read against another dated pull of the same camera instead of being
  reconstructed from memory. Real cameras carry 4–26 scripts and 135–512 script
  lines per program. The tab appears only when a backup holds a program whose
  own bytes vouch for it (`TAB_REQUIREMENTS` special `"*cvxlogic"`), so it is
  simply absent on a Matrox pull. The tool names in the same file are listed
  beside the scripts — with what could *not* be proved said out loud rather than
  papered over: nothing in the file ties a name to a tool **number**, so no name
  is labeled "tool 5"; and the vendor's own tool-type vocabulary ("Color
  Detection", "Edge Pitch") is stored right beside the names a tech typed with
  no discriminator found, so both are listed rather than one being filtered away
  on a guess. The numeric settings behind each tool (float64 slots at an offset
  6 mod 8, with a ~1e12 "unset" sentinel) stay unmapped and unshown — this reads
  a camera's *logic*, not its *settings*. Format read off real cameras plus a
  controlled experiment in the vendor's own simulator (a known value typed into
  a named place, then found verbatim in the saved file): `parsers/cvx_program.py`,
  written up in `docs/subsystems/parsing.md`.
- Probe: `ui_cvx3d_probe.py` (tabs light/vanish, canvas paints pixels, extract
  modal, enlarge overlay). Inventory: dropped the three long-deleted
  `*_sandbox.html` rows that were blocking `update_inventory.py`.
- **The fleet-scan picker is a compact flat list.** No category headers, no
  per-category select-alls — every check in one list, two tight side-by-side
  columns under a single "all" box. The window now hugs the list (the full
  80vh frame comes back when a report paints), the find bar and scan button
  sit flush at its bottom edge, and the close button is gone — the ✕ and Esc
  already do that job. Text still sitting in the find box when scan is
  clicked rides along without needing Enter (it always did; now it's pinned
  by a probe and the tooltip says so).
- **The style table is checked in both directions.** "style table broken"
  still flags an enabled style row pointing at a program the backup doesn't
  have — and now also flags a STYLE-named main sitting in the backup with no
  style row at all (the PLC starts styles through the table, so an unlisted
  STYLE07 can never run). Disabled rows still count as deliberate parking,
  in both directions.
- **"unused S## programs" grew into "S## subroutine discipline."** Same
  check, wider truth: S## subs never reached from a style's call tree are
  still listed (dead style code, info) — and a sub reached by the WRONG
  style (an S61 program inside STYLE04's tree) is now a flag, with the call
  path named. Style chaining is understood: the walk stops where STYLE04
  calls STYLE05, so the next style's own kit never false-flags.
- **"scan again" always shows the live check list.** The picker used to
  rebuild from the kept report's own snapshot of the checks, so reopening
  an old report and hitting "scan again" resurrected outdated labels — and
  would have silently hidden any check added since that report ran. The
  snapshot is now id+label only (just enough to title the report's
  sections) and the picker re-pulls the registry every time.
- **Clock drift reads like a clock, not a stopwatch.** Drift and tolerance
  now print as a unit cascade — `+2M 4D 10H 43m 12s`, or just `+7m` when
  that's the whole story. The robot whose RTC died years ago reads
  `+15Y 11M 28D 8H` instead of a six-digit pile of hours.
- **One checkbox, everywhere.** The library's hand-drawn selection box
  (the sketched square with the X) is now the app-wide checkbox: the scan
  picker, the programs pick column, the editor workspace (program finder,
  find/replace tree, search options), the network scan, the 3D zone list,
  and every modal checklist all wear it. It was scoped to the library by
  accident of birth; the style is shared now, so a restyle lands once.

## v1.5 — the library overhaul
- **Renaming a robot no longer rescans the library.** Every app-initiated
  metadata change — rename/relocate, camera link, note or IP edit, add,
  merge, bulk add — already updates the library index in place, but its
  `robot.json` write bumped the folder tree and the next listing paid a full
  rescan for data it already had: seconds of blanked view and a lost scroll
  position for a one-entry change. Those operations now claim their own tree
  delta (the signature re-baselines only when the tree was clean *before*
  the op, so an Explorer copy racing a rename still gets its rescan — files
  stay law), and the post-action refresh is a cache read that repaints in
  place through the existing scroll anchor.
- **The library listing never blocks on a rescan.** A changed tree used to
  hold the whole screen behind "checking library…" while the walk ran. Now
  the last-known library is served instantly (stamped `scanning`), the
  rescan runs on a background thread with the slim progress strip over the
  live tree, and a push refetches the settled cache — a ms-cheap in-place
  repaint. The disk walk also moved outside the library lock, so edits made
  mid-scan aren't held behind it; a tree that moved *during* the walk is
  never stamped as current (the runner re-walks until its start and end
  signatures agree). The one blocking case left is a library with nothing
  to serve — virgin install, wiped cache, or a switched root, where showing
  an empty or wrong-root tree would be a lie. A listing during an active
  backup run serves the cache quietly and leaves the scanning to the run's
  end, exactly like the watcher always has.
- **Cold scans stream the library in as it's found.** The first-ever look at
  a big tree (and any blocking scan) publishes each robot as the walk leaves
  its folder — favorites first, re-read from their own folders ahead of the
  walk — and the home screen renders the growing library under the progress
  bar instead of a dead spinner. Entries only ever appear or grow during the
  roll-out; nothing is dropped until the final merged result says so.
- **The library is a details view now.** Rows became dense aligned columns —
  name · ip · last backup · saved · cams · status — under a sticky column
  header; every column sorts (saved and cams by count, status by severity —
  missing, then partial, then never-backed-up, worst first), clicking the
  same column again flips the direction (the caret says which way), and the
  old chrome-bar sort button survives only in the cam lens, which has no
  columns. Each
  plant (and the ★ favorites strip, whose rows render exactly like tree rows
  — plant/line context rides the tooltip) is ONE bordered, frostable panel;
  the per-row card chrome, its per-row backdrop-filter, and the hairlines
  between robots are gone (separators belong to the line headers, robot
  names sized with them). The robot model came out of the labels — it lives
  in the row tooltip and the edit modal; only the small pills that identify
  cameras remain. Selection boxes are hand-drawn now (an SVG mask painted by
  the theme, star-sized, honest tri-state: box · box+X · box+dash). Notes
  keep their inline editor as a dim second line; a running pull swaps the
  row's data cells for its live progress bar. Row layout is flex on shared
  column widths, deliberately not grid — a viewport shows ~50% more rows and
  grid track resolution measured ~4× a flex pass on the 2400-row perf probe
  (its editor-open budget is re-baselined to the new density and says so).
- **Robots fold their cameras.** Linked cameras collapse behind a caret that
  sits with the row controls (right of the favorite star), while the cams
  column counts them — a number and a small camera glyph. On a CAMERA row
  that same column is its remote access point: an uncolored `remote` pill
  straight into the live camera (Matrox web UI or CV-X screen mirror),
  shown only when there is an IP to reach. The fold persists per robot, the
  favorites strip honors the same fold, and a filter that matches a hidden
  camera forces its robot open — a match never hides.
  Camera rows gained a direct "link to robot…" action (the same picker the
  edit modal uses, committing straight through the link endpoint), so
  linking no longer requires the full edit form.
- **"untaught positions" now catches `P[...]` too.** A motion line printed as
  `P[...]` carries no position id at all, so it matched neither the numbered
  `P[n]` reference nor the `P[R[..]]` indirect bucket — it slipped through
  both nets and was reported nowhere. It is now a finding in its own right,
  counted separately in the summary and listed with its line. A program that
  prints `P[...]` while recording no positions whatsoever is counted
  separately again — a listing written without position data is a different
  story from one point never taught, and the app does not claim to know
  which produced a given file.
- **Findings read as evidence, not commentary.** Every row in the report is
  now the program line itself (`line 254  J P[...] 100% CNT100`) instead of
  a sentence explaining it — the section header already says what the
  problem is. Caveats that apply to a whole robot are stated once in its
  summary rather than repeated on every line.
- **Two new fleet-scan checks: PAUSE and logic-on-continuous.** "PAUSE in
  programs" flags live PAUSE instructions (remarked lines and MESSAGE texts
  that merely say "pause" don't count). "logic on continuous" catches the
  classic mid-flight mistake: a CNT-terminated motion whose next real
  instruction is logic rather than another motion — outputs flip and clears
  get checked while the robot is still moving. The forward scan sees through
  comments, remarks and bare labels (a commented block can't hide the logic
  behind it), register-driven CNT R[..] counts, logic riding on the motion
  line itself doesn't, and a program that *ends* on a CNT flags too — the
  blend carries out into whatever the caller does next.
- **The scan report is a tree now.** Findings arrive structured, so a robot's
  row expands into per-program groups with every line listed — the capped
  "+8 more" text is gone, and so is the run-on detail sentence. Left-click
  expands; every action moved to right-click: open this backup, ignore this
  finding, ignore the flag, exclude program X from the scan (drops X's
  findings across every robot in the report — one right-click cleans a
  fleet-wide standard you don't care about), and add the program straight to
  the edit workspace — right-clicking a section header offers all its
  flagged programs at once. A program header carries both scopes: "ignore
  these findings" hides that program's lines on that robot only, "exclude"
  sweeps the fleet — across *every* section, so excluding a program drops
  its remarked lines, its broken CALLs and its find hits in one action.
  Ignores are view filters scoped to the open report: a "reset filters (N)"
  chip brings everything back, filtering never moves the view (what's
  expanded stays expanded, the scroll stays put), and every count follows —
  the report header, each section header and each robot row all recount to
  what is actually shown ("4 of 17 findings"), so a filtered report never
  quotes its pre-filter numbers. "copy report" emits exactly that filtered
  tree as clean indented text — paste beats a screenshot.
- **A scan report is hard to lose now.** The scan dialog ignores stray
  clicks outside it (✕ and Esc close it), and the finished report is written
  to its own file in `%APPDATA%` — it survives closing the app, filters and
  folds included. The scan picker grows a "last scan · 14:32" button that
  reopens it instead of re-running minutes of work, and **"scan" no longer
  greys out when nothing is selected**: with no robots picked the window
  opens straight into the last report, because re-reading a finished scan
  should not cost you a robot selection you did not want.
- **The scan window is a list now, and it uses the screen.** It was a small
  box whose content fought for room: every check spent three lines on a
  description, categories sat in fixed grid cells (so a two-check category
  reserved the height of the tallest one), and the whole thing still
  scrolled. Now it is one plain list flowing across three columns —
  one line per check, the description on hover — so every check fits on
  screen at once under its category heading. The window is wider and sized
  to sit centred rather than hanging off the bottom edge. Everything you act
  with is stapled to the footer: the find box, the scan button and
  "last scan" stay put no matter how the list scrolls, and the report's own
  toolbar does the same.
- **Two ways to copy a report.** "copy full" is the line-by-line version you
  work from. **"copy list"** is the short one you paste to someone: a ruled
  banner per check, then each robot with its finding count and just the
  programs involved — no line detail. Both leave a blank line between robots
  so the result reads as a list instead of a wall.
- **Find programs across the whole library.** The edit workspace's working
  set gained "find…": type a name or a piece of one (KEYPLC finds
  S01KEYPLCTRG and S62KEYPLCTRG alike, * wildcards work), search every
  robot's saved backup in one shot, and add the hits — grouped per robot,
  pre-ticked — in bulk. The "same program on 22 robots" job is now search,
  glance, add.
- **Find/replace takes whole blocks now.** The find and replace boxes accept
  multiple lines — paste a block (or press Enter) and the search goes
  multi-line: a hit is the exact block wherever it occurs, shown as a line
  range with how many lines it spans, and replacing swaps the whole block
  for whatever you typed, growing or shrinking the program as needed.
  Ctrl+F with a multi-line selection prefills a block search. Options that
  cannot apply to a block (whole word, identity matching, the remark filter)
  step aside while one is in the box.
- **The find panel stays where you put your eyes.** The search box is
  stapled to the top of the rail and the "N selected / M found" line with
  its replace button to the bottom — a long hit list scrolls between them
  instead of pushing either out of view. Search options and the replace box
  fold behind a ▸ caret, closed by default, so a plain search spends one
  row. If the replace box is folded away and empty, the replace button
  reveals it instead of silently deleting every ticked match — deleting
  takes a second, informed click.
- **Remarks are shown by default, and the filter knows both spellings.**
  "include ! remarks" (off, hiding them) became "exclude ! // remarks"
  (off, showing everything): search results now include remarked-out lines
  unless you ask to hide them, and hiding covers both the `!` remark and
  the newer `//` comment line. The call navigator learned the same lesson —
  a CALL on a `//` line calls nothing, so it is no longer listed.
- **Alt+arrow moves lines.** Alt+↑/↓ in the editor moves the caret line —
  or every line the selection touches — one line up or down, with the
  caret and selection riding along so the gesture repeats. Each move is one
  undo step.
- **Quick copy shuttles code between programs.** A toolbar toggle: while it
  is on, highlighting code in one editor copies it (mirrored to the system
  clipboard when allowed), and the next highlight in a *different* program
  replaces that highlight with the copy — or double-click an empty spot to
  paste at the caret. The clip clears itself after every paste so a stray
  gesture can never paste twice, esc drops an armed clip, and the flow is
  symmetric: A→B and B→A are the same two gestures.
- **A removed program can no longer be reopened from a stale rail row.**
  Removing an entry through the state API while its rail row still stood
  let a double-click resurrect a ghost tab over a buffer the workspace no
  longer owned — edits into it went nowhere. Opening now refuses and
  repaints the rail instead.
- **Review your edits before they leave the tool.** A "review…" button beside
  export (and "review changes" on any program's ⋯ menu) shows original vs
  edited side by side — body lines aligned and highlighted, plus attribute
  edits, point edits (a masked `********` original honestly stays masked), and
  renames with a note that the export repoints the `/PROG` header. The
  original is the pristine backup copy, which is exactly what the export
  re-applies your edits to. A clean program says "no changes — matches the
  backup" instead of showing an empty table, and unchanged programs in a set
  are listed rather than silently dropped — grouped per robot and folded
  behind a count, so the changes are what fills the screen.
- **The workspace splits like an editor should.** Up to four panes, split by
  dropping a program on any edge of a pane — left/right side by side,
  top/bottom stacked — with draggable seams both ways; the center of a pane
  still means "into its tabs", an emptied pane folds away on its own, and
  ctrl+W / ctrl+shift+T close and reopen tabs. The details panel's height is
  yours to drag too, and a long program scrolls inside its editor — never the
  whole window.
- **Diff two programs inside their live editors.** "diff…" arms picking: the
  next two clicks (open tabs or working-set rows) choose the pair, your
  layout parks while a clean side-by-side pair presents itself, and closing
  the diff puts everything back exactly. Differences are marked behind the
  text as you type; where one side has lines the other lacks, the other side
  shows real blank rows, so both editors sit aligned row for row and scroll
  as one. It compares on *identity*: `R[21]` vs `R[21:SERVO GUN WORK]`, or
  the pendant's IO-status form `DI[10:OFF:Comment]` vs `DI[10:Comment]`, are
  the same instruction saved under different display state — those rows read
  as "display-only", never as changes, because a diff that cries wolf on
  every IO line is worse than no diff. Blank lines and `!****` banners never
  anchor the alignment (they staggered unrelated regions into huge gaps),
  and the line under your caret holds still when the diff re-settles. While
  a diff is up the layout is locked — opening more panes mid-comparison
  scrambled the restore, so now it says "close the diff first".
- **A rename alone is an exportable change.** Renaming a program without
  touching its body used to leave the export button disabled — the rename
  exported fine, but only if something else was edited too. The button, the
  count and the topbar badge now treat an unexported rename as pending work.
- **A CV-X backup is now a simulator workspace.** Pulling a Keyence camera got
  you the settings tree and nothing that could open it — to look at a backup in
  the CV-X Series Simulator you re-took it with Keyence's own software. The pull
  now lands under `SD1/` (the camera's real FTP login dir) with the simulator's
  `workspace.xml` beside it, so the camera folder inside a backup opens in the
  simulator directly, no export and no second copy. Multi-camera stations get one
  workspace per camera, each pointed at its own address. The manifest format was
  read off 52 real workspaces and is reproduced byte-for-byte (BOM, CRLF, field
  order and all); it is written only when files actually arrived, so a failed
  pull never leaves a manifest promising a tree that isn't there. Simulator saves
  dropped into the library are recognised as backups too, so it reads both ways.
- **A CV-X names itself.** A camera found by discovery was filed under its bare
  IP, so the simulator folder filled up with `192.0.2.44`-style names. A CV-X
  exposes no controller name over FTP — the banner carries only the model, and
  `env.dat` no identity — but every inspection program carries the name a tech
  typed for it, and on a plant floor those read as station tags. Keyence now has
  the same self-naming Matrox has had: the backup teaches the library its real
  name (folder and all, so a rescan can't revert it), and a name someone typed
  is still never overwritten. Format pinned against 154 real `inspect.dat` files
  across 13 cameras — the name sits at `0x4c` and is echoed at `0x398`, and the
  parser requires the two copies to agree, so a mis-seek yields nothing rather
  than a plausible wrong name. On the 46 real camera backups on hand this
  produces a station-style tag for 85%; the rest get whatever the tech actually
  typed (a part name like `Lower Hinge Reinforcement`), which still beats an IP.
- **"Load cameras into the simulator."** The simulator takes one base path and
  lists the workspace folders directly inside it — it will not walk a plant/line/
  dated tree, so pointing it at the library showed nothing. Settings gained a
  **simulator folder** row (under `library folder`) with a **copy** button,
  because that path's whole job is to be pasted into the simulator, and a
  **load cameras…** picker that copies the chosen cameras' latest workspaces
  side by side into it. Names follow the shop's own convention — the station
  alone, plus the camera label only when a station really has two — and a name
  already claimed by a different station gets its line appended rather than
  overwriting it, and says so. Copying is on demand, not automatic, because each
  workspace is ~100 MB and the simulator only ever needs the few you are about
  to open; re-loading a camera replaces its copy whole, so an interrupted copy
  can't leave a half-workspace, and the backup itself is only ever read.
- **The export will not eat a workspace it didn't write.** Loading a camera
  replaces `<simulator folder>/<name>`, and replacing means deleting first —
  which is fine for our own previous export and unacceptable for a workspace
  somebody built by hand. Since the two are byte-identical in shape, the export
  now keeps a ledger of the folders it created (one dotfile at the base path,
  never inside a workspace the simulator reads). Ours are replaced silently;
  anything else stops, is listed by name and full path, and is destroyed only
  after an explicit "replace them" — the safe cameras in the same batch still
  land. A wiped or corrupt ledger makes it ask rather than assume.

## v1.4 — the edit workspace
- **The app is called Backup Viewer.** The window title, taskbar entry, crash
  dialog and `--help` line all used to lead with a robot vendor's name, which
  was never the app's name. Vendor names now appear where they're a technical
  fact — which camera protocol a backup uses, which file format a parser reads
  — and not as branding.
- **The top-left is three buttons instead of a logo.** A book (the library), a
  camera (the live camera wall) and a hammer-and-anvil (the edit workspace),
  with the count of programs you're editing riding the anvil — tinted amber
  when any of them have unsaved changes, so "there's work in there" is visible
  from every screen. The backup/multi-cam switch moves out of the library
  header and onto those buttons: it was a control you had to arrive somewhere
  to find, and it changed the very screen it sat on. The wordmark isn't gone —
  it's how a popped-out window tells you it isn't the main one.
- **Split view opens by dragging, and closes itself.** There's no "split"
  button any more. Drop a program on the right edge of the editing area and a
  second pane appears there; close the last thing in a pane and the layout
  folds back to one. If the left side is what empties, the right slides over
  rather than leaving a hole. Dropping a program somewhere is now a real
  instruction — it moves the program there, even if it's already open
  elsewhere.
- **Pick several programs in the working set at once.** Click, ctrl+click and
  shift+click select a range, and Delete removes the lot — no checkbox column,
  just highlighting. Right-clicking a selection offers to remove all of it;
  right-clicking outside one selects just that row first, so a menu can never
  act on rows you'd forgotten were still lit. A range stops at rows you can
  actually see, so one shift+click can't sweep up a folded robot's forty
  programs, and the header says how many are selected.
- **Adding programs to the workspace is one control, not a button with moods.**
  "+ workspace" used to act if you'd ticked something and open a menu if you
  hadn't. Now it's two halves: a switch that shows or hides the selection
  checkboxes (off by default — the list stays a list), and an add button
  showing the count. A header checkbox or ctrl+a takes everything the filter is
  showing. Right-clicking any program adds it straight to the workspace without
  throwing you onto another screen.
- **Tear a backup tab off downward to float it.** Popping a backup into its own
  window used to need the tab released outside the whole application — which is
  impossible while the window is maximized, so on most plant PCs that gesture
  simply didn't exist. Drag it down out of the strip instead. Ctrl+E opens the
  edit workspace from anywhere; from a floating window it raises the main
  window and opens it there, rather than starting a second workspace over the
  same drafts.
- **A camera-only backup opens on its photos again.** It had started landing on
  the edit workspace instead: when a backup has no overview to show, the app
  picks the first tab it can, and the workspace counts as always-available even
  though it isn't something you can click to. It now falls back only to tabs
  that are actually on the bar.
- **The app has its own icon.** A pixel-art robot arm lifting a floppy disk —
  the whole job in one picture — replacing the generic PyInstaller default in
  Explorer, the taskbar, and the window's title bar. Ships as a
  multi-resolution `.ico` (16 through 256) so every size Windows asks for is a
  real entry rather than a scaled-down 256.
- **The phone button moved to the top bar, where it reaches every screen.**
  📱 used to live only on the Matrox remote's bar, so mirroring a screen to
  the phone meant being inside that one overlay. It now sits beside compare
  and mirrors *this* window — a camera remote, a backup you're reading,
  whatever is on it — and a popped-out window mirrors itself instead of the
  main one. The window is named by key, never by title, so only windows this
  app opened can ever be shared.
- **Fullscreen actually goes fullscreen.** On both remote bars the button did
  nothing at all, and the reason is a trap: WebView2 *grants*
  `requestFullscreen()` — no error, `fullscreenElement` gets set — but it only
  stretches the element inside the same window, and a remote overlay is
  already `inset:0`, so there was nothing left to stretch. Fullscreen belongs
  to the host window, so it now goes through pywebview and takes the whole
  screen, borderless. `esc` backs out one step at a time: the window first,
  then the remote. Closing a remote never leaves a borderless window behind.
- **The CV-X remote's bar carries the same options as the Matrox one.** It
  had fullscreen and close; it now also has reload, open in window and phone.
  - *reload* hangs up and dials the same camera again, in that order and
    under the same session id — the controller keeps exactly one remote slot,
    so letting go first is the whole point.
  - *open in window* moves the remote into its own OS window with the mouse
    still live: it **adopts** the running session rather than dialling again,
    so the slot is never asked for twice. Ownership transfers — closing that
    window is what ends the session, and closing the app takes it along.

## v1.3.1 — the honesty pass
- **A disabled DCS zone no longer draws as an enabled one.** The zone parser
  carried its own copy of the value reader instead of the shared one, and it
  handed back the raw text — so `FALSE` and `Uninitialized`, both of which are
  "true" to a plain truth test, made the 3D view show a switched-off or
  never-taught safety zone as a live fence. A zone with an untaught user frame
  crashed the tab outright. Wrong data about a safety zone is the worst thing
  this app can do, so the fix is pinned by four tests.
- **Remarked-out CALLs are no longer treated as real calls.** The scan counted
  `//CALL` — a line the robot skips, and a deliberate fleet standard — as a
  live call. So *broken calls* flagged calls that can never run, while
  *orphan programs* called a dead program reachable. Two checks in the same
  report disagreed about the same line; now neither counts a remark.
- **A backup that skipped files says so.** Files a pull couldn't read were
  recorded in the run and then thrown away: a camera station that lost a whole
  lens finished with the same green tick as a clean pull. The skip list now
  lands in `backup.json` — the backup's own honesty record — and a finished
  job that lost anything shows a warning mark with what it lost, not a tick.
- **"Show hidden" stopped re-scanning the library.** It flips a display
  filter, but it was re-reading the whole folder tree — and during a mass
  backup the tree changes every second, so one click mid-run re-scanned and
  pilled every in-flight robot "partial". Same fix the sort button already had.
- **One status colour for DCS.** The 3D view kept its own copy of the
  status→colour map and disagreed with the DCS tab: the same zone read green
  on one screen and red on the other. It also tested for a status no
  controller has ever emitted. `PEND` and `WARN` now read as warnings rather
  than errors — a status literally named WARN wearing an error pill is a
  false alarm.
- **Themes with alpha in their colours paint correctly again.** The background
  effects and the glass slider each parsed hex their own way and quietly fell
  back to a hardcoded colour, so an 8-digit theme colour painted the stock
  yellow over your actual theme.
- **The full-width tabs are full width.** Files, io, registers, macros,
  photos and programs all asked for edge-to-edge and had been silently given a
  gutter since the view was restructured — 18 lines of code that had quietly
  stopped doing anything.
- **Housekeeping.** The test suite runs from a fresh clone again (it needed a
  file that was excluded from the repo, so anyone else cloning it got zero
  tests). Removed a pile of code nothing reached: an unreachable FTP
  directory-walker that had never once run against a real controller, a
  "remove robot" action that couldn't actually remove anything (the folder is
  the truth, so the next scan just brought it back — hide is the real one),
  and several dead helpers, exports and stylesheet rules.

- **Phone view firewall helper.** If a phone reaches the laptop but the page
  times out with *"server stopped responding,"* that's the Windows Firewall
  dropping the port on that network profile (a rule scoped to Public while
  the phone's hotspot is Private is the classic case). The phone-view popup
  now has a **?** in the corner that explains it and offers the exact
  one-time fix: **copy command**, or **add the rule (admin)** — one click
  that opens an elevated prompt and installs an inbound-allow rule for the
  phone-view port range on every network profile. It reports back whether
  the rule is already in place.
- **Phone view: mirror the Matrox window to your phone.** Press 📱 (MTX
  remote bar, camera cards) and a QR appears immediately — scan it and your
  phone shows a black page mirroring the Matrox window (the app window, with
  the remote overlay up), live. No box to draw, no extra window, nothing to
  place: whatever the window shows is what the phone shows, and the capture
  follows it if you move or resize it. The second pair of eyes for focus
  work at the lens: one person's at the camera, the phone is the screen.
  Scan, hit **close (keeps sharing)** so the camera fills the window again,
  and walk to the lens. View-only — the phone sends nothing back. The phone
  just needs to reach the PC (same wifi, or the Windows mobile hotspot — the
  modal ranks the hotspot address first with a chip per adapter). Off by
  default, token-gated; the share stops with the app, the stop button, or on
  its own when it ages out forgotten. A camera-direct relay of the MTX HMI
  frame ships alongside as the API-level variant. The QR encoder is
  hand-rolled stdlib (the stack stays locked), ground-truthed against an
  independent decoder across every version and mask it emits; the window
  grab is ctypes GDI + a hand-rolled PNG writer, so the exe gains zero
  dependencies.
- **Dialogs beat overlays.** Modals (and menus above them) now stack above
  the remote-operation overlay, so the phone-view QR can open from inside
  the MTX remote without vanishing behind it.
- **CV-X remote: full mouse.** The live Keyence remote now forwards the
  scroll wheel (zoom), the middle button, real drags (pan — the controller
  only pans on its dedicated drag events, so dragging used to snap at
  release) and a reliable right-click (context menu). Event ids
  ground-truthed against Keyence's own Vapi.Net.dll, events resequenced so
  they reach the controller in gesture order, and hand jitter during a
  click no longer reads as a drag.
- **Browser-style backup tabs.** Every opened robot or camera lands on a tab
  in the topbar (the content tabs drop to a slim second row): open several
  backups at once, click to switch — every tab restores exactly where you
  left it, scroll, sort, folds and its own compare pairing included — drag
  to rearrange, ✕/middle-click to close, and re-opening a robot focuses its
  existing tab instead of rebuilding it. Backed by a real per-session
  registry (each backup's parse caches stay warm and independent; a hard
  cap of six refuses honestly rather than quietly eating memory), with the
  compare `side` parameter kept trailing-positional per the house rule.
- **Pop-out windows.** Drag a tab out of the app (or right-click → pop out)
  and that backup opens in its own OS window — pinned to the one backup, no
  library or tabs of other robots, closing it really closes the backup.
  The main window closing takes its pop-outs with it.
- **Frosted glass on a slider.** The theme window's background block gains a
  **frost** slider: content surfaces go translucent so the animated
  backgrounds glow through, and the sticky library head / overview hero /
  modals get real backdrop blur (rows stay legible scrolling beneath). At 0
  the app renders exactly as the solid original. The library head no longer
  paints an opaque slab over the background effects.
- **Theme window layout.** The background block (effect + intensity / size /
  frost) tops the **themes** tab with the color packs below it; text size
  and chrome scale became live sliders on customize.
- **The library remembers its folds.** Plant/line expand-collapse state and
  the favorites strip survive closing the app, per lens (backup and
  multi-cam remember separately).
- **Deep backups read fully again.** The viewer's file index now walks a
  backup through the same `\\?\` extended-length form the backup writer has
  used since v0.99h. Before this, a tree whose paths passed Windows'
  260-char MAX_PATH (a deep library root plus a Matrox SavedImages filename
  is enough) would *back up* fine but *view* empty — the walk's stat failed
  silently on machines without the OS long-path policy, so every photo (and
  the deepest da/ files) quietly dropped out of the index and the photos tab
  swore there was nothing to show. The photos were on disk the whole time.
- **The 🎨 theme window.** A new topbar button (and `t`) opens a two-tab
  window that owns everything about how the app looks: **themes** is the
  familiar category accordion (hover previews, j/k/enter, custom-theme
  edit/delete), **customize** collects the appearance and text & scale rows
  that used to crowd ⚙ settings, two new zero-byte system font choices
  (sans, serif) beside mono and ROG, and the background effect with new
  **intensity** and **size** sliders that tune the animation live. The ⚙
  modal keeps app behavior only: 3d view and the library folder.
- **Animated backgrounds.** The theme window's background section offers
  twelve optional ambient effects that draw behind the app chrome — five
  house styles (gradient drift, aurora, particles, starfield, waves) and
  seven inspired by PewDiePie's Odysseus workspace (synapse, rain,
  constellations, flow field, petals, sparkles, embers; AGPL-3.0 source,
  combined per GPLv3 §13 and credited in the window). Every effect tints
  itself from the live theme's accent, so all 28 themes keep their
  character. Off by default and deliberately cheap: one canvas at capped
  DPR, spawn caps, paused whenever the window is hidden, and a single
  static frame under prefers-reduced-motion or when requestAnimationFrame
  is missing (the probe environment). The choice persists like every other
  pref.

- **Release check.** The app can now notice a newer release on GitHub: the
  packaged exe pings the public releases feed once on boot (source runs and
  probes never phone home) and shows a quiet toast plus a statusbar pill;
  the about box grows a **check for updates** button that works anywhere
  and answers honestly — up to date / newer on github (with an
  open-the-release-page button) / this build is ahead of the newest
  release / no releases yet / couldn't reach github. One 4-second attempt,
  no retries: offline is a first-class outcome, not an error. A found
  version can be skipped (silences the boot reminder for that one) and ⚙
  settings gains a check-on-startup switch.

## v1.3 — the camera wall + six sharper scans
- **Six new fleet-scan checks.** Two catch hand-edits left in programs:
  **remarked positions** (motion lines commented out with `//` — the robot is
  skipping taught points; red flag) and **remarked logic** (remarked CALLs /
  IO / logic — reported quietly, since some remarks are deliberate fleet
  standards). Two catch positions that will fault the moment they run:
  **untaught positions** (a motion line references a P[n] the program records
  no data for — INTP-311 waiting to happen; circular-move continuation lines
  included) and **uninitialized PRs in use** (programs read position
  registers POSREG.VA lists as uninitialized — demoted to info when another
  program writes that PR, since it may be set at runtime; indirect `P[R[..]]`
  / `PR[R[..]]` references are counted and disclosed, never guessed at). Two
  read controller config: **general override < 100%** ($MCR.$GENOVERRIDE
  left turned down — the robot runs slow until someone notices) and
  **controller clock drift**, the first check with its own dial: enter the
  drift you'll tolerate (30s · 2m · 5m) right on the picker row, and the
  check compares the controller's own stamp (BACKDATE.DT, seconds; DG heads
  as a minute-resolution fallback) against the moment the backup was
  written — off clocks scramble alarm timelines across a line, and a
  decades-off stamp usually means a dead RTC battery.
- **CV-X remote view: the patchy image glitching is fixed.** The live
  mirror was appending every video message body into the frame whole, so
  each chunk's 40-byte protocol sub-header landed inside the JPEG's
  entropy-coded scan data — where every stray byte decodes as garbage until
  the next restart marker. Frames are now assembled from exactly the
  video-data bytes (sub-headers stripped, control messages excluded) and
  come out byte-identical to what the controller sent.
- **Multi-cam: watch the line's cameras live from the home screen.** A
  backup ↔ multi-cam toggle in the library head re-renders the same
  plant/line folders as a grid of live Matrox tiles — each shows the
  camera's current HMI frame, refreshed only while actually on screen:
  folded lines, tiles scrolled away, a hidden window, and any open modal or
  remote session don't fetch, new loads are capped per beat, and a tile
  waits for its last load to finish before asking again (a slow camera gets
  to answer instead of being aborted mid-frame). Clicking one goes straight
  into remote operation (the MTX web-UI overlay). CV-X cameras aren't
  tiled — they have no live frame to show; their screen mirror stays on the
  robot's photos tab. A camera that stops answering — or never answers —
  says so on its tile, decays to a slow retry instead of hammering a dead
  IP, and comes back on its own; the lens choice persists across launches.
- **Favorite stars.** Star a robot and it pins — nested cameras in tow — into
  a ★ favorites strip above the plant tree, as full rows (checkbox included,
  so star-select-backup works straight from the strip). Toggling is instant;
  in the multi-cam lens a starred robot's cameras lead their line. The star
  is a per-machine overlay flag (like hide): it survives rescans and never
  touches robot.json, so a star click can't trigger a rescan.
- **Multi-cam lens fix batch.** "Manage backups" moved in with the library
  actions, so it stays reachable from the multi-cam lens (it was hidden with
  the selection row — auto-link cameras lives inside it). Each lens now keeps
  its own scroll position, so flipping backup → multi-cam → backup lands
  exactly where you left the tree instead of thousands of rows off. The cam
  filter matches the "↳ robot" name printed on the tiles (the name a tech
  actually knows) and its no-match note says cameras, not robots. An empty
  grid distinguishes "no matrox cameras yet" from "N are hidden — show
  hidden", and the show-hidden count in cam mode counts hidden cameras, not
  hidden robots. Cam lines start folded (plants open, counts on the heads):
  the first flip shows where the cameras are without fetching every line's
  frames at once. Tiles are keyboard-reachable (Tab / Enter / Space, Esc
  drops focus), and a stray "undefined/0" in the filter counter is fixed.
- **Library quality-of-life.** A real multi-line notes
  editor, inline on the row (double-click to type where you are); edit moved
  into the row's ⋯ menu, which also opens on right-click at the mouse;
  auto-link cameras lives in manage backups now; the linked-robot picker is
  the library tree, not a 2400-name dropdown; and only the rows on screen
  are laid out, so a plant-scale library stays snappy while you type.

## v1.2 — the big merge
- **Cameras self-name from their first backup and auto-link to their robot.**
  A camera the scan couldn't name live (no saved images yet, a flaky read)
  lands in the library as its bare IP; now, the moment a backup completes, the
  camera reads its real name + model out of the snapshot it just pulled (the
  newest saved-image sidecar — the camera twin of a robot naming itself from
  `SUMMARY.DG`), renames its folder to match — the folder is identity, so a
  name the folder didn't carry would have been reverted by the very next
  library scan — keeps the old IP name as an alias so nothing recorded under
  it is orphaned, and auto-linking runs to seat it under its robot. A name someone
  typed by hand is never overwritten. Auto-link also gained a **same-name
  fallback**: a robot and camera(s) sharing one name across device types link
  even when the station+robot key can't parse the name — with the same
  ambiguity guards (same-cell tiebreak, or left for manual linking).
- **Matrox camera backups now take on the first try.** The camera password
  baked into the app was the wrong case — `MATROX` where the camera wants
  `Matrox` — and the camera's Linux Samba compares passwords case-sensitively,
  so every programmatic login was refused (`WinError 86` / `STATUS_LOGON_FAILURE`).
  A first backup only ever succeeded when a tech had already opened `\\<ip>` in
  Explorer by hand (the app rode that session), which is exactly why "the first
  backup always fails, the retry works" — and why it looked like "SMB only works
  interactively." Corrected the default; the SMB login now authenticates on its
  own, no manual Explorer step. Live-verified against two cameras.
- **A camera backup that dies midway no longer masquerades as complete.** Both
  camera takers (Matrox and Keyence) now write their `backup.json` marker
  `complete:false` the instant the folder is created and flip it true only after
  every file lands — the same crash-safety the FANUC backup has always had. A
  pull cut short by a crash, a cancel, or a yanked cable is demoted on the next
  scan instead of being adopted as the newest "good" backup.
- **Discovery stays off machines that aren't cameras.** A subnet scan now only
  attempts the Matrox share login on hosts the EtherNet/IP identity broadcast
  already named as cameras — it no longer tries the camera credentials against
  every PC, HMI, or file server that happens to have file-sharing open. The
  camera password is also cleared from Windows the moment a backup finishes,
  never left staged.
- **A linked camera's photos refresh after a new backup.** The robot's Cameras
  tab keyed its cached photo set to a path that never changes between backups,
  so it could keep showing the previous pull's images until the app restarted;
  it now refreshes whenever a new snapshot lands.
- **The live camera views clean up after themselves.** Closing a CV-X remote
  mid-connect no longer strands the controller's single remote session, and a
  slow-loading Matrox page can no longer leave its window stuck open.
- **The camera line and the viewer line are one app again.** Everything from
  v0.99a–v0.99q below (Matrox + Keyence CV-X backup, the photos tab, both live
  remotes, camera↔robot linking) merged onto v1.1's 3d view, fleet health scan,
  durable backup log and LibraryImporter. The posed 3d robot (detailed under
  *the posed 3D robot* below) is first versioned in this release too.
- **Camera backups join the durable run log.** A bulk selection that mixes
  robots and cameras groups as one run — "last run" and **retry failed** cover
  cameras too.
- **Linked cameras nest in the shared library tree** (home and the compare
  picker both), and shift+click ranges follow the nested order the screen
  actually shows.
- **The CV-X remote's replayed channel-open now advertises the address of the
  camera actually being dialed** (was: the capture-time address, verbatim).
- **The discover modal's select-all follows the robot/camera filter** — it
  covers only the visible rows, with the same tri-state checklist as every
  other list.

### also in v1.2 — the posed 3D robot
- **The robot poses in the 3d view.** Import FANUC's own kinematics once
  from a Roboguide install ("import…" in the 3d view's robot panel → the
  `Robot Library` folder; ~260 types, stored locally — the app still ships
  zero FANUC data) and the arm appears as a to-scale stick-figure skeleton,
  posed exactly as the robot stood when the backup ran (`CURPOS.DG`), with
  every DCS user-model sphere and capsule riding its true frame — your EOAT
  bubbles at the flange, among the fences they're checked against. Joint
  fields in the panel repose the arm live; "reset pose" returns to the
  backup's snapshot.
- **Every FANUC robot type is built in — robots pose with zero setup.**
  The full 228-type kinematics table ships inside the app as its own
  dimension-sheet data (~160 KB). Types verified against real controllers'
  position reports carry their validation record (36 robots, all
  ≤0.23 mm); the rest are labeled "not yet validated against a
  controller" — and any backup with a position report still self-verifies
  at runtime regardless. The Roboguide import remains for future types
  and overrides a built-in.
- **The arm has a body.** Capsule limbs sized from the robot's reach,
  tapering to the wrist — a deliberate schematic (not the DCS robot model,
  not a mesh), so the EOAT bubbles read against a robot instead of a wire.
- **No more over-the-top flip.** Orbit elevation now stops exactly at the
  poles: dragging past straight-down used to carry the camera over the top
  and invert the world's screen-vertical — seamlessly, and right at the
  pole the compass cube is face-on so nothing warned you. Top and bottom
  views stay exact; the portal is gone.
- **The pose is verified against the controller's own numbers, per robot.**
  Every backup with a position report self-checks: forward kinematics
  through the taught tool must land on the controller's printed world TCP.
  Plain robots verify to ~0.1 mm; dress-package variants ("-IF") carry a
  real flange adapter the base model lacks — the app *measures* it from the
  backup itself (+23.0 mm on R-2000iC/210F-IF and R-1000iA/100F-IF,
  +10.07 mm on M-900iB/280L-IF across the fleet) and labels it. A backup
  that contradicts the imported kinematics refuses to pose the arm and
  says why. Types with no def imported (or missing from the library, like
  ARC Mate 120iD/35) stay honestly un-posed — never a borrowed arm.
- **DCS user models parsed from the backup** (`$DCSS_MODEL` in `DCSPOS.VA`):
  every EOAT/gripper element with its shape, radius, positions and link —
  cross-checked digit-for-digit against the pendant's verify report. The 3d
  view's "user models" rows now carry the full geometry (`element 1 ·
  line_seg r350 · faceplate`) whether or not the backup has a `DCSVRFY.DG`,
  and "show disabled" lists the empty slots. Elements stay data-only in the
  viewport — they are link-attached, and placing them honestly needs
  kinematics we don't parse yet.
- **Zones name their target models.** Each Cartesian zone's three
  `$MODEL_NUM` slots are resolved per the pendant's own legend (`Robot
  model` / `User model n` / `DISABLE`) with the referenced model's comment
  attached — in the 3d view's zone detail and, as a dim note beside the
  pendant's verbatim number, in the dcs tab's report view.
- **Lines-mode zones ground-truthed.** `$MODE=3` ↔ `Restricted zone(Lines)`
  (polygon keep-out, vertex count honored), `$MODE=0` ↔ `Working
  zone(Diagnal)` (keep-in) — confirmed against real controllers, both
  pendant vocabularies. Stop type 2 ↔ `Not stop` joins the confirmed map.
  `$MODE=2` remains unmapped and still says so.

## v1.1 — the 3D view (DCS zones drawn to scale)
- **New tab on the `0` key: "3d view".** DCS Cartesian Position Check zones
  drawn to scale from `DCSPOS.VA` — the authoritative vertex arrays, Z extents
  and (rotated) DCS user frames — cross-checked against the pendant's
  `DCSVRFY.DG` verify text (status, method, stop type) and stamped with the
  TCP position captured when the report was written.
- **Free orbit + the viewport cube.** Drag rotates with no limits — over
  the top and upside down are real (the world genuinely flips, axes and
  all); middle-drag (or shift+drag) pans, wheel zooms, `fit` or
  double-click resets, and rotation pivots about whatever sits at the
  viewport center, so pan-then-rotate stays on target. The cube in the
  top-right corner rotates with the view as a compass and snaps the
  camera to any of 26 directions — click a face, an edge, or a corner.
  Views are named per the FANUC world frame (right-handed, X forward /
  Y left / Z up); top and bottom are plan-oriented with X up-screen.
  A `perspective` button adds mild depth foreshortening; the default
  stays orthographic (parallel, true to scale). Vertical/horizontal
  rotate feel is invertible per-axis in settings (drag-down raises the
  camera by default).
  Auto-fit frames the scene's bounding sphere — one radius — so the view
  holds a steady scale while rotating, and the same mm-per-px carries
  across every view. Zone names, axis letters, the tcp marker and the
  scale ruler live on a fixed-size overlay: they anchor to the geometry
  but never grow, shrink, or drift with zoom and orbit.
  Hand-rolled SVG — no WebGL, no libraries — so it renders even on the
  software-rendering boot rescue path and adds nothing to the exe.
- **Side panel = every DCS check as a row.** Cartesian zones get a show/hide
  checkbox + a color swatch matching the viewport (keep-out drawn solid,
  keep-in dashed); joint position, speed checks and user models carry their
  data as honest list rows — nothing is drawn that would need a robot model
  we don't have. Every row expands to the same pendant-style detail block
  the dcs tab shows.
- Floor grid, world axes, base marker and a scale bar; "show disabled" lists
  every pendant slot; the tab remembers view, zoom and checkboxes per backup.
- Backups without `DCSPOS.VA` fall back to the verify report's Point 1 /
  Point 2 boxes — drawn without the frame rotation and flagged **approx**.

## LibraryImporter 0.1 — the hand-out library seeder (companion exe)
- **New standalone tool** (`dist/LibraryImporter.exe`, built from
  `packaging/libraryimporter.spec`): give a coworker the exe + a robots.json
  and their library exists in under a minute — no CLI, no BackupViewer needed
  on the machine first.
- Drag a robots.json onto the window (or click to browse), pick the plant
  folder (`Documents\RobotBackups\<Plant>`), tick lines or robots — per-line
  select-alls, one master "all", shift+click ranges, the same honest tri-state
  checklist as the app — and **import** writes `<LINE>\<FULL NAME>\robot.json`
  skeletons (schema 2, IP attached) that BackupViewer's scan adopts as-is.
- **Never duplicates:** robots already in the destination (same folder, or the
  IP already claimed anywhere in that line — even under a different name) show
  grayed "already in library" and are skipped again at write time. Safe to
  re-run as the list grows.
- Soft warnings when the destination looks wrong (the library root itself,
  nested too deep, a date-looking name the scanner would skip, or outside the
  machine's configured library).
- Carries the WebView2 boot rescue (one automatic software-rendering relaunch
  on the 0x8007139F field failure) and logs to
  `%LOCALAPPDATA%\LibraryImporter\app.log`.
- The seeding core is a stdlib-only module (`libraryimporter/core.py`) with a
  pluggable source-parser seam — a future DCDL parser (or absorbing the whole
  flow into BackupViewer 2.0) slots in without touching the GUI.

## v0.99q — the Design Assistant tab now actually appears
- **Fixed: no "design assistant" tab on DA 9.x portals.** Those portals never
  write the operator-page link into their HTML — the page builds it in script
  from each project row's name. The app now reads the project names straight from
  the portal's project table and builds the exact URL the portal itself builds
  (verified against two live cameras, both yielding the real
  `/DesignAssistant/<project>/default.htm` operator page).

## v0.99p — Matrox remote gets tabs (Design Assistant in-app)
- **The Matrox remote now has tabs: home + its Design Assistant page(s).** The
  portal normally pops its operator page (`…/DesignAssistant/<project>/default.htm`)
  into your default browser — the app now finds that page on the camera itself and
  shows it as a **second tab inside the remote panel**. With the tab in place, the
  portal's popup is suppressed, so nothing escapes to the browser. When a camera
  serves exactly one operator page, the panel opens **straight on it** (home stays
  one click away).
- **⟳ reload** and **open in window** act on the current tab, and every Design
  Assistant load gets a fresh cache-buster the same way the portal does it.

## v0.99o — Matrox remote, in-app
- **🖥 remote on Matrox cameras too.** A Matrox camera is operated through the web
  page it serves, so its remote button embeds that page **inside the app** — same
  fullscreen-capable panel as the CV-X remote, plus **⟳ reload** and an
  **open in window** button. If a camera's page refuses to be embedded, it opens
  in its own app window automatically.
- Both camera brands now share one rule: open the camera (files toolbar) or find
  it under its robot's photos tab, and hit **🖥 remote**.

## v0.99n — live CV-X remote desktop
- **Mirror a Keyence CV-X camera's live screen — right in the app.** Open a CV-X
  camera (or find it under its robot's photos tab) and hit **🖥 remote**: a
  fullscreen-capable panel shows the controller's live 1024×768 screen and forwards
  your **mouse** (move, left- and right-click) straight to it — no Keyence software,
  no separate Terminal PC. Press **f** for true fullscreen, **Esc** to close.
- **How it works.** The app speaks the controller's own remote-desktop protocol over
  its three TCP channels (reverse-engineered from packet captures), re-streams the
  JPEG frames over a private localhost feed, and maps your clicks back to screen
  pixels. It's a wholly separate path from the CV-X config backup — one live session
  per camera (don't connect while an operator or the Terminal is already on it).

## v0.99m — camera photos + auth polish
- **Matrox backups auto-authenticate.** The app now stages the camera credential in
  Windows Credential Manager (session-only, like Explorer's "remember me") and
  connects — so a fresh camera backs up **without the tech opening it in Explorer
  first**. Falls back through server-qualified login and session-riding, with a
  clear "open \\\\<ip> in Explorer" message only if all of it fails.
- **One photos tab, no greyed twin.** The robot's linked-camera view and a camera's
  own photos now share a single "photos" tab (the duplicate greyed tab is gone).
- **Photo hero: green-boxes / raw toggle + fullscreen.** Instead of links that
  dumped raw binary, the hero opens on the annotated **green boxes** image (the
  vision-tool overlay), toggles to the **raw** frame, and has a **fullscreen** view
  (click the image or the button; Esc closes).
- **"link cameras" resolves duplicate robot names.** When the same robot name exists
  under several lines, a camera auto-links to the robot in **its own plant+line** —
  so the button actually links instead of punting everything to manual.

## v0.99l — a robot's camera tab is labelled "photos"
- **A robot's linked-camera tab now reads "photos"** (was "cameras"), matching the
  tab you get opening a camera on its own — same data, consistent name. The tab id
  is unchanged, so a robot and a camera still never show two photo tabs at once.

## v0.99k — Matrox SMB login is more forgiving
- **Fixed "WinError 86" when backing up a Matrox camera.** On a workgroup laptop
  Windows sends its OWN name as the domain for a bare `mtxuser`, which the camera's
  Samba rejects. The connect now tries, in order: plain `mtxuser`/`MATROX`, then the
  server-qualified `<ip>\mtxuser` (forces the camera's local account), then riding
  an existing Explorer session (no creds), then a clear-and-retry — and if all fail
  it says exactly what to do ("open \\\\<ip> in Explorer, sign in as mtxuser, retry").

## v0.99j — linking to the right robot twin
- **Duplicate robot names no longer sabotage camera links.** Libraries carry the
  same robot under several lines (test-cell copies, legacy folders), and a camera
  linked to the wrong twin looked like "nothing happened." The camera's
  linked-robot picker now shows each robot's full **plant/line**, robots with
  linked cameras wear an **"N cams" pill** in the library (so you can see which
  twin holds the link), and the link-cameras toast now explains the **ambiguous**
  case (same robot name in several lines) instead of silently skipping it.

## v0.99i — cameras nest under their robot in the library
- **Linked cameras now group under the robot they inspect** in the library list
  (indented beneath it), so a bin-picker and its 2 MTX + 1 CV-X cameras read as one
  unit. Unlinked or cross-line cameras stay at top level. Pair with the **link
  cameras** button (auto-links Matrox by name; assign Keyence by hand in a camera's
  edit screen) and the robot's **cameras** tab, which already shows each linked
  camera's photos/inspection data with the same Photos-view feel.

## v0.99h — camera backups no longer die on long paths
- **Fixed the "cannot find the path" crash halfway through a camera backup.** A
  deep Matrox tree (`CAM1\Documents\Matrox Design Assistant\SavedImages\<date>\` +
  a long inspection filename + the `.part` temp suffix) pushes past Windows' legacy
  260-char path limit right when the backup reaches SavedImages. Downloads now use
  the `\\?\` extended-length path so any depth works.
- **A single unreadable/vanishing file is skipped, not fatal.** A live camera
  rotates SavedImages mid-backup; one missing file no longer sinks the whole pull —
  it's logged/skipped and the backup finishes (applies to Matrox and Keyence).

## v0.99g — discovery by EtherNet/IP identity + Matrox login fixes
- **Matrox cameras are discovered by EtherNet/IP identity, not just SMB.** One
  broadcast ListIdentity packet (the mechanism RSLinx uses) enumerates every
  industrial device on the subnet at once; Matrox cameras answer with ODVA vendor
  id 1144. This finds a camera **even if its SMB share is closed**, and is far
  cheaper than SMB-probing all 254 addresses. Live-confirmed: one packet found
  ~20 cameras on a plant /24. A camera identified this way but with no reachable
  share is still listed (flagged "no share") instead of vanishing.
- **Fixed the Matrox SMB login.** The account is the lowercase Linux user
  `mtxuser` (what a tech types in Explorer) — the app was sending `MTXuser`, which
  the camera's Samba rejects on a programmatic login. The backup also now **rides
  an existing Explorer session** to the camera when one is open (the proven path)
  instead of always forcing its own login, and clears a stale/conflicting session
  before authenticating.
- **Discovery scan port is spec-configurable** (SMB port joined the FTP port);
  robot/CV-X FTP discovery is unchanged.

## v0.99f — camera backups you can see, and Matrox over SMB
- **Camera backups now show up in the library.** A completed camera backup was
  invisible ("the program doesn't see the actual backup"): the folder scan only
  recognized FANUC file types, so a camera snapshot (a `CAM<n>/` tree + a
  `backup.json`) counted as "no backup." The scan now recognizes any snapshot by
  its `backup.json` sidecar (plus `da/`/`cv-x/`/`CAM<n>` camera folders), so
  camera history attaches to its entry like a robot's. **Validated live** against
  the existing CV-X pull.
- **Matrox cameras back up over SMB — the real transport.** Matrox cameras never
  appeared in discovery because they don't speak FTP at all: a Matrox smart camera
  is a **Samba** server (the `\\<ip>\mtxuser` share you reach in Explorer), not an
  FTP host — port 21 is closed. The whole Matrox path moved from FTP to SMB
  (`WNetAddConnection2` + a plain file copy — no new dependency, since SMB is
  native to Windows), and discovery now probes **port 445** so an SMB-only camera
  isn't skipped. **First live Matrox backup ever**: 550 files / 84 MB off a real
  GTX2000, re-opening straight into the photos tab; discovery classifies it as a
  Matrox camera named from its newest saved-image sidecar.
- **Robot / camera filter in discovery.** A segmented control by "select all"
  filters the scan results to **all · robots · cameras**, with live counts, so a
  cell full of robots doesn't bury the cameras (and vice-versa).

## v0.99e — Keyence cameras, over plain FTP
- **Keyence CV-X cameras back up over FTP — no C# helper needed.** Discovered
  live on the floor: a CV-X482D exposes an anonymous FTP server, lands on the SD
  card at `/SD1`, and serves its whole `cv-x/setting/` config tree. So Keyence is
  now a third device type (`camera-keyence`) that works exactly like the robot and
  Matrox paths — the old plan's proprietary `Vapi.Net.dll` C# helper is no longer
  required. **Validated against a live CV-X482D**: a real pull brought down 61
  files / 211 MB of the settings tree cleanly.
- **Discovery finds CV-X cameras too.** The subnet sweep now classifies a CV-X by
  its FTP banner and adds it to the library already typed as keyence camera
  (verified live alongside a FANUC robot on the same subnet).
- **Handles the CV-X FTP quirks.** The controller refuses pathful `RETR`/`LIST`
  (`550 Bad path`), so the downloader positions CWD per directory and transfers
  bare basenames. A FANUC backup mistakenly pointed at a CV-X now refuses loudly
  ("looks like a Keyence CV-X — set its device type to keyence camera").

## v0.99d — discovery finds cameras
- **Network discovery now finds Matrox cameras alongside FANUC robots.** The
  subnet sweep probes every non-FANUC FTP host with the MTXuser login and a
  `da/`/SavedImages sniff (cameras refuse anonymous login, so a 530 on the
  robot probe no longer ends the story). Discovered cameras show a CAM pill +
  model in the results, are named from their newest SavedImages sidecar
  ("Camera Name:"), and add to the library already typed as matrox camera —
  ready to back up without editing.

## v0.99c — test connection
- **"test connection" button in the add/edit device modal.** A read-only FTP
  probe of the form's current IP + device type: a robot answers with its MD:
  check, a camera with da/ + images checks, and a wedged controller or an
  off/moved camera shows up in seconds — instead of as a timed-out backup.

## v0.99b — field fixes
- **A robot backup pointed at a Matrox camera now refuses loudly** ("this host
  looks like a Matrox camera — set its device type to 'matrox camera'") instead
  of pulling a junk flat listing of the camera's home dir and choking on `da/`.
  The field symptom was "the backup ran but didn't grab the camera data" — the
  entry was still typed as a robot (or an older exe was used).
- **Backups no longer die on a settings-file rename race.** A multi-select
  backup fires many jobs at once; each persisted the library root, and on
  Windows the settings.json rename can hit "Access is denied" while any other
  handle has the file open — killing every backup before a single file was
  pulled. The write now retries the transient hold, only happens when the root
  actually changed, and can never fail the backup itself.

## v0.99a — cameras join the ecosystem
- **Matrox (MTX) smart cameras back up over FTP.** A camera is now a device type in
  the library alongside FANUC robots: add one with its IP, hit backup, and the app
  pulls its Design Assistant `da/` folder plus the newest day of `SavedImages` off the
  camera over plain FTP (default `MTXuser`/`MATROX` login) into the same dated-snapshot
  + Latest-mirror tree, using the same gentle, throttled, crash-safe engine. A station
  with several cameras pulls each into its own `CAM<n>` subfolder of one snapshot.
- **A photos view for what the camera saw.** Opening a camera backup lights up a
  **photos** tab: the most recent inspection image big with its pass/fail result,
  recipe, exposure and camera identity — parsed from the saved `.txt` sidecar — its
  per-tool blob/edge results, and a lazy-loading, pass/fail-filterable thumbnail grid
  of the rest. Robot backups are untouched; the viewer adapts to what's in the folder
  (a camera backup shows only photos + files).
- **Read-only camera probe / diagnose.** Before the first real pull, `diagnose` a live
  camera to confirm its FTP login + `da/`/`SavedImages` layout with zero writes — the
  same pre-flight safety the robot side has.
- **Under the hood:** the FTP engine's download + Latest-mirror steps are now shared
  primitives (`retrieve` / `mirror_latest`) reused by both the robot and camera jobs;
  `robot.json` gains a `device_type` (schema 3 — older sidecars read as `robot`).

## v0.99 — polish pass: one of everything, everywhere
- **Every checkbox list is the same checklist now.** Robot rows, the per-line
  select-alls, the fix-names rename/merge previews, and discover results all
  share one selection controller, so what works in one place works in all of
  them — shift+click selects the visible range everywhere, not just in the
  library. (The other lists were hand-rolled copies that never learned it.)
- **Select-all boxes stopped lying.** A line's box shows "−" when only some
  of its robots are selected — clicking it now clears the line (the minus is
  a reset) instead of silently selecting the rest. From an empty line one
  click still selects everything. The rename / merge previews gained the same
  "all" box.
- **Right-click expand/collapse leaves the clicked folder alone.** It folds or
  unfolds only what's under the folder you right-clicked — no more slamming
  the folder itself shut along with its children. (Expanding a closed folder
  still opens it, so the result is never invisible.) Same fix in the programs
  call-tree, which carried its own copy of the old behavior.
- **Text and chrome can go bigger.** Text size now reaches 24px (was 18) and
  chrome scale 160% (was 125%) — for high-DPI screens read at arm's length.
- **The library has a filter.** A search box in the library header narrows the
  tree as you type — by robot name, model, IP, or note text — and a matching
  plant/line name keeps its whole group visible. Groups render expanded while
  a filter is active (your fold state comes back when it clears), the match
  count shows in the box, and `/` focuses it. The selection toolbar acts on
  what you can see, never on filtered-out robots.
- **The compare picker IS the library now.** "Compare → from library" shows
  the same plant/line tree as the home screen (one shared tree component,
  not a look-alike), just stripped to click-to-pick rows and sized for a
  modal: LINE folders finally collapse (they were fixed labels), the open
  robot's plant starts expanded, folded groups show how many robots they
  hold, rows carry model + IP, and a filter box narrows the tree — finding
  one robot across 71 lines no longer means scrolling for it. Esc clears an
  active filter first; a second Esc closes the picker.
- **Filtering can't wipe your fold state anymore.** Rendering the tree
  expanded during a filter used to overwrite which folders you'd collapsed —
  clear the filter and everything sprang open. Folders now only remember
  toggles you actually click.
- **Every tab now remembers where you were.** io and registers — the two
  split-pane tables — get the same leave-and-return memory the other tabs
  already had: scroll, sort, category, in/out sides, register kind,
  "show empty", the active pane and the scroll lock all come back. system
  vars and mh valves now also remember WHICH records and branches you had
  open (and mh valves: the selected tool and collapsed valve cards), not
  just how far down you'd scrolled. All of it per-backup, in-session, like
  the rest.
- **"Merged" now means merged.** Merging a robot whose folder holds no dated
  snapshots (a flat copied-in backup, stray files) used to move nothing and
  still report "merged" — with both robots sitting there untouched. It now
  comes back "nothing merged — no dated snapshots to fold in", and a blocked
  merge changes truly nothing (no alias, no config fold, no writes). The
  same honesty applies when a rename/move collides into a merge.
- **Failed renames and moves say who failed and why.** The "3 rename(s)
  failed" count toast became per-robot reasons, shown verbatim for both
  fix-names and bulk "move to…" (long batches clamp to the first few).
- **Big text stopped crushing the valve cards.** At 20–24px text the
  MH-valves setup values squeezed into a one-character-wide column (12px
  wide, measured). Card grids' minimum width was a fixed 280/330px designed
  for 14px text; it now scales with the text size — measured at 24px text,
  the narrowest value column went 12px → 196px. The fix covers every card
  grid, so overview cards can't pull the same trick.
- **Discover got a real layout.** The modal is wide, network picker on the
  left, results on the right — the network row and the scan/add buttons are
  always visible and ONLY the results list scrolls (the whole modal body
  used to scroll, sinking the buttons below the fold on small screens).
  Falls back to one column on narrow windows.

## v0.99 — the folder tree is the whole truth
- **Where a folder sits is who the robot is.** The scan now derives every
  robot's plant/line/name from its folder's location — a stale `robot.json` or
  `backup.json` carried along in a copied tree can no longer teleport a robot
  into the plant/line it lived in years ago (the "I imported my old library
  into one plant folder and robots scattered everywhere else" field bug). A
  robot's home folder (the one carrying its sidecar id) always outranks a
  stray old-named copy.
- **`robot.json` no longer stores identity at all** (schema 2). The sidecar
  carries the stable id + config — IPs, FTP user, model, F-number, notes,
  aliases — and never plant/line/name: the folder hierarchy is the only
  source of that truth, so there is no second copy to go stale or fight the
  tree. Legacy schema-1 identity fields are ignored on read and shed whenever
  a sidecar is rewritten; a folder is recognized as a robot by the sidecar
  file's presence. (In-app renames still record the old name as an alias on
  the entry, so stray old-named folders keep re-merging.)
- **Empty folders are real structure.** An empty folder at the library root
  shows as a plant, an empty folder inside a plant as a line, and a folder at
  robot depth — even completely empty — as a robot with "no backup". Build
  your building's skeleton in Explorer, see it in the library, back it up
  from there.
- **Imported 2-digit-year snapshots recognized.** ERBU-era dated backups
  (`YY_MM_DD/HH_MM_SS`) group under their robot like the app's own snapshots
  (and sort/merge correctly) instead of spawning one pseudo-robot per date.
- **Merges need evidence, not a matching name.** Fix-names now confirms two
  entries are the same physical robot before suggesting a merge, using the
  field checklist: hostname, IP, F-number, master counts. 2+ matching signals
  = suggested (and it says which); exactly 1 = shown deselected with a ⚠ why;
  mismatched F-numbers veto outright (an F-number never changes). The FANUC
  factory hostname ("ROBOT") no longer counts as identity — backups reporting
  it used to merge into any robot that happened to be named ROBOT. Every
  merge row in the preview now has its own checkbox (like renames) plus both
  sides' backup counts, and merge targets prefer the convention-named /
  richer-history side. Merging remains strictly line-scoped.
- **Fix-names shows it's working**: the preview scan (it opens every selected
  robot's backup) now raises the global busy strip — "reading names from
  backups…" — instead of going silent for its longest step.
- **Refreshes stopped flashing.** Library refreshes repaint the robot tree in
  place — the old tree stays on screen until the new one is ready, and your
  scroll position survives. The folder watcher also no longer re-announces a
  change the app itself just made (the second, delayed flash after every
  rename/merge/backup).
- **`tools/apply_ip_list.py`**: stamp a building IP list (`{line: {robot:
  ip}}`) onto the tree as `robot.json` sidecars — dry-run by default, atomic
  writes, undo manifest, and a same-line duplicate-IP report for short-name /
  full-name twin folders.
- **`tools/seed_library.py`**: standalone, zero-dependency script to hand a
  coworker with the robot list — seeds their library (blank or existing) with
  every robot + IP under a plant they choose, expanding names to the plant
  convention (080R01 on line RBB01 → RB080R01B01) and silently skipping
  robots they already have by folder name or by IP.

## v0.98 — files are law (the field-feedback release)
- **The library IS your backup folder.** Every listing reflects the tree: folders
  copied in with Explorer appear (a background watcher refreshes within seconds),
  deleted folders disappear, and re-pointing the library folder shows exactly that
  folder's contents — old entries no longer tag along or lock up. An offline
  network drive still serves the last known library, marked stale, never wiped.
- **Adding a robot creates its real folder** (with `robot.json`, IP included), so
  discovery-added robots on a brand-new line survive rebuilds and PC moves. The
  "from backup" / "bulk from folder" import flows and the Delete button are gone —
  copy backups in / delete them with Explorer; hide covers the everyday case.
  Copied folders carrying a `robot.json` fold into that robot's history — and the
  scan now says so ("2 copied snapshots joined R01").
- **Merge, triple-checked.** The duplicate-skip path verifies file-for-file (both
  directions, byte content) before ever dropping a source copy; missing metadata
  and partial copies are conflicts, never deletions. Cross-volume moves stage in a
  `.__part` folder so a crash can't leave a half-snapshot at a real name. Merge
  keeps the folded robot's IPs/notes/config, and the confirm dialog shows the
  direction with a ⇄ swap button. Fix-names previews every rename first.
- **Never lose work.** Stray clicks can't destroy a half-built theme or typed
  form — dismissing warns first, and theme edits autosave a crash-proof draft
  with a restore offer. Closing the app during a backup asks before cutting it off.
- **The library screen at plant scale.** One sticky toolbar (selection-aware
  backup / hide / fix names / merge + counter) replaces the per-line button rows;
  sort by name, IP, or last backup; the compare picker groups by plant/line;
  discovery asks for plant & line at the add step, with pick-from-existing
  suggestions everywhere you'd otherwise retype them. Scan limits raised for
  plant-scale libraries (and truncation is reported, never silent).
- **Backups visible from every screen.** A global progress strip (aggregate bar,
  per-robot details, cancel) survives navigation and even a reload; slow
  operations show a "working…" pulse, and double-clicks can't run them twice.
- **Settings in one place, scaling that respects your data.** One ⚙ panel
  (appearance / text & scale / library folder). "Text size" now grows the DATA;
  the header/tabs/footer are pinned to a separate "chrome scale" — cranking the
  font no longer swells the chrome until nothing fits. The whole-page zoom (and
  its menu-positioning workarounds) is retired.

## v0.9 — ecosystem shell + backup taker
- **Home menu**: open a backup, add one to the library, or take a new one.
- **Robot library** organized PLANT / LINE / ROBOT, persisted locally; add manually
  or import an existing backup folder.
- **Take a new backup**: connect to a FANUC controller over FTP and pull an
  "all of above" backup (the `MD:` device) into a `Latest`-mirror + dated-history
  tree, with a pre-flight reachability probe and live progress.

## v0.82 — compare polish
- Compare screen: refresh, hide individual entries, persistence, in-place filter;
  dropped binary/metadata-only program changes to declutter.

## v0.8 / v0.81 — trust pass
- Bug-batch correctness pass; added the MH Valves and Payloads views.

## v0.76 — composable primitives
- Extracted pills / segmented / table / frame-card / card-hero-kv / drag into shared
  builders; migrated every tab onto them.

## v0.75 — more data
- System-vars tab, KAREL `.PC` programs, DCS rework, program-to-program hops.

## v0.7 / v0.7.1 — DCS
- DCS tab: verify report, change history, signatures; section menu, drop-down
  details, code-styled safe-I/O logic.

## v0.6 — dashboard + compare
- Overview dashboard cleanup and a compare workflow for verifying programs fast.

## v0.3 — feedback round
- Alarm history, search fixes, IO configuration view, linked scroll-lock.

## v0.1 — first cut
- FANUC robot backup viewer: overview, frames, IO, registers, programs, alarms, files.
