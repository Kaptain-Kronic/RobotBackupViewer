# Parsing — the parser layer

*Subsystem doc #1. Written 2026-07-31 against `main` @ `0dca2d0`, clean tree.
Line-number cites are against that revision and drift with edits; the anchor
commit is the reference. §5 invariant 10, §7 Coverage and §8 items 1–2 updated
2026-08-01 after the fixture repair (`e99fc3b` · `8804f62` · `c502ad5`).
§2, §7 and the CV-X facts updated 2026-08-10 with the `cvx_models` parser
(the cvx-camera-tabs slice); the CV-X facts updated again later that day, same
slice, when `raw_facets` decoded the HND gripper mesh and then the RMD
robot arm that shares its encoding. §2, §4 and §8 updated 2026-08-11, same
slice, with `cvx_program` — the `inspect.dat` reader behind the camera **logic**
tab: the container shape, the tool-name language table, the calculation
scripts, and the three things that pass could not prove.
§2 updated 2026-08-20, the program-path slice, with `ls_motion` — the /MN
motion-instruction reader behind the 3D view's program playback — and with
`ls_program.mn_stream`, the promoted instruction stream it and `healthscan`
now share. §4 updated 2026-09-11, the positions slice: extended axes (a
rail's E1) are read from both `.LS` representations and from POSREG.VA,
kept as `ext` beside the six joints — the shapes were corpus-measured on the
real rail robots that day. §3, §4, §5 (invariant 11) and the closing list
updated 2026-09-29, the edit-history + point-tracking slice (on top of
`d8b6262`): the session opens an EDITED COPY (`edits.py`) as its base backup
with the carried programs layered over it, `find_backup_roots` never
descends a robot's reserved `_edits/`, and `ls_edit.apply_point_map`
renumbers/re-comments `/POS` records for the editor's point tracking and
RENUMBER.*

Covers: src/backupviewer/session.py, src/backupviewer/parsers/__init__.py,
src/backupviewer/parsers/alarms.py, src/backupviewer/parsers/callgraph.py,
src/backupviewer/parsers/common.py, src/backupviewer/parsers/curpos.py,
src/backupviewer/parsers/cvx_image.py, src/backupviewer/parsers/cvx_inspect.py,
src/backupviewer/parsers/cvx_models.py, src/backupviewer/parsers/cvx_program.py,
src/backupviewer/parsers/dcs.py, src/backupviewer/parsers/dcszones.py,
src/backupviewer/parsers/frames.py, src/backupviewer/parsers/gmwizlog.py,
src/backupviewer/parsers/io_dg.py, src/backupviewer/parsers/kinematics.py,
src/backupviewer/parsers/ls_edit.py, src/backupviewer/parsers/ls_motion.py,
src/backupviewer/parsers/ls_program.py,
src/backupviewer/parsers/macros.py, src/backupviewer/parsers/magnet.py,
src/backupviewer/parsers/mastering.py, src/backupviewer/parsers/mhvalves.py,
src/backupviewer/parsers/mtx_portal.py, src/backupviewer/parsers/mtx_saved_image.py,
src/backupviewer/parsers/payloads.py, src/backupviewer/parsers/registers.py,
src/backupviewer/parsers/roboguidedef.py, src/backupviewer/parsers/styles.py,
src/backupviewer/parsers/summary_dg.py, src/backupviewer/parsers/sysvars.py,
src/backupviewer/parsers/va.py
(32 files)

*Four of those — `curpos`, `dcszones`, `kinematics`, `roboguidedef` — are also
claimed by [3d-viewer.md](3d-viewer.md), which uses what they produce. Here they
are documented as parsers; there, as the pose pipeline's evidence. Deliberate
overlap, not duplication: each links rather than restates.*

> **Template note.** This is the first subsystem doc and sets the shape:
> sections 1–8 below, closing with **What this pass could not verify**. That
> closing section is deliberate and every later subsystem doc should end the
> same way — an honest gap handed to the next session beats a confident guess.
> If a later doc's material demands a different shape, change it *and say so*,
> so the shape stays a decision rather than an accident.
>
> Division of labour: [CLAUDE.md](../../CLAUDE.md) owns the rules (layers,
> honesty contract, firewall, testing commands); [INVENTORY.md](../INVENTORY.md)
> owns per-file breadth (descriptions, line counts, subsystem assignments).
> This file holds only what neither has: ground truth and how it was verified,
> decisions and their alternatives, cross-file invariants, and paid-for traps.
> If something reads like a restatement of a function, it should be cut.

---

## 1. What it is

The parser layer turns a backup folder's files into the JSON-shaped models
every screen renders. `session.py` owns *which bytes to read* — one
`BackupSession` per opened backup: a recursive case-insensitive file index,
best-copy resolution, content-based file classification, backup-type
detection, and a lazy per-key parse cache. `parsers/` owns *what the bytes
mean* — pure functions, no file I/O, no state, one file format per module.
The boundary with neighbours: `api.py` glues session to parser and owns the
`{ok,data}` envelope; `healthscan.py` and `compare.py` are second and third
consumers of the same parsers; the frontend never parses robot files
(CLAUDE.md layer rule). Binary TP formats (`.TP`/`.PC`/`.MR`) are indexed and
counted but never decoded — only text formats are parsed, by design.

## 2. The files

Per-file descriptions live in the [INVENTORY map](../INVENTORY.md); this is
the structure the flat listing hides. The folder is *not* one subsystem — the
inventory assigns its 32 files to four: **backup parsing** (20: the engine
plus the robot-file leaves), **3D viewer** (5: `curpos`, `dcszones`,
`kinematics`, `program_path`, `roboguidedef`), **cameras** (6: `cvx_image`, `cvx_inspect`,
`cvx_models`, `cvx_program`, `mtx_portal`, `mtx_saved_image`), **program
editor** (1: `ls_edit`).
`session.py` is backup parsing (also cameras). Use those assignments; don't
reinvent them.

Structurally the layer is two tiers:

- **Engines** — `common.py` (cp1252 read, `coerce_scalar`, FANUC dates,
  `MASKED`), `va.py` (the `.VA` record tokenizer + three body-shape readers),
  and `sysvars.py`'s display half (`record_tree`/`flatten`, which render *any*
  `VaRecord` as a tree or flat leaf map). Engines are where shared behaviour
  gets promoted; forking one is how the layer's worst bug happened (§6).
- **Leaves** — one module per format. `.VA`-family leaves (`registers`,
  `frames`, `macros`, `mastering`, `payloads`, `mhvalves`, `styles`,
  `dcszones`) sit on `va.py`; `.DG` leaves (`summary_dg`, `io_dg`, `dcs`,
  `curpos`) and `.LS` leaves (`ls_program`, `ls_motion`, `ls_edit`, `alarms`,
  `callgraph`)
  each carry their own line grammar; the camera leaves parse bytes
  (`cvx_image`, `cvx_inspect`, `cvx_models`, `cvx_program`) or non-backup text
  (`mtx_saved_image`, and `mtx_portal`, which parses live portal HTML fetched
  by the api layer).

New code goes where CLAUDE.md's quick reference says: a new file format is a
pure parser module here, a thin endpoint, and a `TAB_REQUIREMENTS` entry in
[`parsers/__init__.py`](../../src/backupviewer/parsers/__init__.py) — the
data-driven map of which files light which tab (`"*programs"`/`"*alarms"`/
`"*photos"` entries are special-cased by `BackupSession.manifest()`,
`session.py:385`).

Two deliberate structure decisions worth knowing before "fixing" them:

- **Two `.LS` readers coexist on purpose.** `ls_program.py` decodes cp1252
  with `errors="replace"` for *display* — lossy, any byte ≥ 0x80 that isn't
  clean cp1252 becomes U+FFFD and can never be encoded back. `ls_edit.py`
  decodes latin-1 for the *editor* — a 1:1 byte↔codepoint map, so a program
  round-trips byte-exact and an un-encodable edit fails loudly
  (`LsEncodeError` names the line, `ls_edit.py:26-31,50-64`). The cost is
  acknowledged: each carries its own body/POS regex set, so a format fix must
  be made twice. The alternative — one reader — was rejected because display
  wants replacement characters shown and editing cannot tolerate them.
  **`ls_motion.py` is not a third reader** and does not join that obligation:
  it takes already-decoded instruction *text* from `ls_program.mn_stream` and
  never touches the `/POS` grammar or the byte layer, so a `/POS` format fix
  still has exactly the two homes it always had.
- **The `/MN` instruction stream is `ls_program.mn_stream`, and only there.**
  It is the numbered lines *plus* the unnumbered continuation rows of circular
  moves — which `parse_ls_program`'s `body` deliberately drops (the programs
  tab renders numbered lines) but which carry the second `P[..]` of a circular
  move, so a motion reader cannot see a `C` move without them. A continuation
  belongs to the numbered line above it and inherits its remark state.
  `healthscan._RobotData.mn_lines` reads it too — its five listing checks were
  the original caller — and the promotion happened when `ls_motion` became the
  third place needing the same scan.
- **`record_tree` lives in `sysvars.py`, not `va.py`.** CLAUDE.md's
  composition section cites it as the shared-engine model ("powers sysvars,
  KAREL vars *and* MH valves") — true, but the claim is about the *va.py
  engine family*, and the function itself sits in `sysvars.py:99`. Verified
  callers: the sysvars tab (`api.py:1523`), KAREL `.PC` variable views
  (`api.py:1255`), the MH valves full-config tree (`api.py:1544`), and — via
  `sysvars.flatten` — the PC-variable compare diff (`api.py:1258-1275`).
  `mhvalves.build_mhvalves` itself uses `va.parse_struct_fields`, not
  `record_tree`; the valves tab uses both paths.

## 3. The flow

```
backup folder (read-only evidence — nothing here ever writes into it)
   │
   BackupSession(root)                      session.py
   │   index: UPPER posix relpath -> Path   walked once via \\?\ paths (§6)
   │   by_name: basename -> best copy       priority: shallowest, then mdb/,
   │                                        then alphabetical (session.py:186)
   │   classify: .LS by CONTENT not name    /PROG -> program; report header
   │            KAREL = .VA + same-stem .VR twin, first section == stem
   │   detect: keyence / matrox / maintenance data / MD / all-of-the-above
   │   an EDITED COPY (edit.json, edits.py): the walk is its BASE backup;
   │   then each carried .LS replaces every base file of that name
   │   (session._layer_edit); the kind is judged BEFORE the layering
   │
   s.text(name) ── parsers.* (pure) ──> dict   cached via s.cached(key, build)
   │                                           per-key lock: two concurrent JS
   │                                           calls parse once (session.py:219)
   │
   api.py endpoint  ->  {ok,data} envelope  ->  web/js tab
```

What's pure vs stateful: every `parsers/` function is pure (text or bytes in,
JSON-able dict out — no I/O, no globals). All state lives in `BackupSession`:
the index built once at open, and the `_cache` that lives for the session.
Nothing heavy parses at open; each tab's model is built on first request
(`session.py:12-14`).

Three consumers share the parsers, two of them share cache state:

- **`api.py`** — cache keys are either plain (`"io"`, `"frames"`,
  `"dcszones"`, `"sysvar_index"`, `"mhvalves"`, `"photos"`) or parameterized
  (`"program:NAME"`, `"alarms:NAME"`, `"dcs:NAME"`, `"registers:kind"`,
  `"karel:STEM"`).
- **`healthscan.py`** — its `_RobotData` (healthscan.py:126) wraps a
  `BackupSession` per scanned robot and uses `hs_*`-prefixed keys so a scan
  never poisons a viewer cache — with one deliberate exception: `"progtext"`
  is shared with api.py *by name* ("same key/shape api.py uses",
  healthscan.py:184). That is a cross-module contract: change the shape under
  that key in either place and the other silently gets the old/new shape.
- **`compare.py` / `search.py`** — reached through api helpers on two
  sessions (compare keys the second one `side="b"`; the trailing-`side`
  parameter-order rule is CLAUDE.md's, pinned by `tests/test_sessions.py`).
  Parsers themselves are side-blind — purity is what makes the compare
  feature free.

## 4. Domain truths

The crown-jewel section. Everything below is a fact about FANUC/Keyence/
Matrox artifacts that cost real verification effort, with *how it was
verified* — or an honest **assumed**. The evidence tags:

- **pendant-paired** — value matched against pendant/controller output for
  the same robot, same data.
- **corpus-measured** — measured across N real files; N stated.
- **live-run 2026-07-31** — re-verified today by command against the private
  fixture tree (counts printed, identifiers not).
- **simulator-experiment 2026-08-11** — a *controlled* write: a known value was
  typed into a named place in the vendor's own CV-X simulator, the program
  saved, and the bytes searched for it. This is the strongest tag for "where
  does field X live" — the value is unique, so a hit is not a coincidence — and
  it proves nothing whatsoever about fields nobody typed into. Where it is
  cited, the scope of the experiment is stated with it.
- **assumed** — plausible, in the code, *not* verified; UI must show `?` +
  raw per CLAUDE.md's parse-what-you-can-prove rule.

### Files as a whole

| Fact | Evidence |
|---|---|
| One backup mixes line endings (SUMMARY.DG LF; .VA/.LS CRLF) → always `splitlines()`. Content is cp1252-ish; decode with replacement so no file ever fails to read | verified against a real MD backup, recorded `common.py:1-8` |
| `'********'` = masked value; `'Uninitialized'` = no value | same header; meaning of masked refined below |
| Two-digit years pivot at 70 (`97` → 1997, `26` → 2026) | `common.py:53-61`; assumed cutoff — no pre-1990 backup has been seen to prove the pivot placement |

### `.LS` programs (both readers)

| Fact | Evidence |
|---|---|
| Body line = 4-wide right-justified number + `:` + separator + text + `' ;'`; separator is 2 spaces EXCEPT motion lines (`J/L/C/A` + space) which butt against the colon; long statements wrap with `    :  ` continuations, `';'` on the last physical line; everything CRLF | **corpus-measured**: 6,478 real programs / 378k body lines, zero counter-examples (`ls_edit.py:7-17`) |
| Position values print with 3 decimals | **corpus-measured**: unanimous across 30k values (`ls_edit.py:265`) |
| An extended axis prints as its own `E1=   900.000  mm` line after J6 *or* after R — the same `E1=` in BOTH representations, never `J7=`; a masked one is `E1=  ********  mm` | **corpus-measured 2026-09-11**: 178 `E`-lines across the rail robots, 26 of them in joint representation, zero `J7=` anywhere (`ls_program.py:44-48`); `parse_ls_program` keeps them as `ext`, so `joints` stays six long for the kinematics |
| `FILE_NAME` in `/ATTR` is vestigial — it disagrees with its own file in the wild | **corpus-measured**: 90 of 400 sampled programs (`ls_edit.py:193-199`); why rename only rewrites `/PROG` |
| A masked `********` point is *placed logically but never initialized with data*; typing a value initializes it — so the editor treats masked fields as editable | domain call recorded `ls_edit.py:271-273`; ground-truthed during the editor build (pendant behaviour), not re-provable from files alone |
| `.LS` is a program ⇔ content starts `/PROG`; otherwise a report dump whose first line is `<NAME>.LS  Robot Name <host> <date>` — the name tells you nothing | `session.py:9-11,229-252`; how ERRALL.LS et al. are told apart from TP source |
| A KAREL program = binary `<stem>.VR` + text `<stem>.VA` twin whose first record's section equals the stem (excludes shared dumps like NUMREG.VA) | `session.py:254-276` |
| `!` lines are comments, `//` lines are remarked-out instructions; the robot executes **neither**, and `//CALL` ships fleet-wide as a deliberate standard | field fact, `callgraph.py:41-46`; counting `//CALL` produced false broken-call flags (§6) |
| A point is named twice: `P[n:comment]` on every line using it, `P[n:"comment"]{` on its `/POS` record — and the taught data lives ONLY in the record. So a renumber moves heads and never data; a `!` line's `P[3]` is text, a `//` remarked motion keeps its point | `ls_edit.apply_point_map` (heads renamed, data byte-exact, records re-sorted by number when any moved); the pendant's RENUMBER semantics — first-use order, a shared point keeps one number, data follows — are Cody's field description (2026-09-29), **not** corpus-measured |

### `.VA` dumps (the `va.py` engine)

| Fact | Evidence |
|---|---|
| Three body shapes cover every `.VA` we read: scalar arrays, position arrays (cartesian or joint), struct fields | `va.py:1-22`; held across the corpus so far — a fourth shape would land in `record_tree`'s verbatim branch, visible not lost |
| POSREG.VA prints an extended axis as its own `EXT1:   700.000 mm` line (unit included) after the six joints or after W/P/R; `parse_position_array` keeps it as `ext`, never as a seventh joint. `parse_posreg` stays one entry per `[group, index]` line — a two-group robot lists PR[7] twice, and folding those into one row is the viewer's job | verified 2026-09-11 on the four real rail-robot dumps in the tree (`va.py:48-52`, `registers.py:6-11`); the rendered cards were read back against the files by a scratch probe that day |
| A trailing quoted string on a scalar-array line is the COMMENT when something precedes it (`[1] = 10 'Spot Count G1'`) but the VALUE when alone (`[4] = 'STYLE04'` — string arrays dump quoted) | `va.py:99-123`; mis-reading this swaps values and comments in string registers |
| KAREL struct fields dump *plain* field names (no `$`), so the `$` in `Field:` lines must be optional | `va.py:36-39`, `sysvars.py:35-41` — the same lesson threaded through both engines |
| The `[*SYSTEM*]` section tag — not the filename — is a system variable's identity; the controller scatters them across SY*.VA chunks and odd names (CELLIO, DCSIOC, DCSPOS, TWLOGVAR) | `sysvars.py:1-11`; **live-run 2026-07-31**: on a real MD backup, 190 `.VA` files total, 24 carry `[*SYSTEM*]` records; SYSTEM.VA alone holds 744, the merge yields 978 |
| Every `[*SYSTEM*]` `$`-name is unique across a whole dump — nothing to collide when merging | claimed `sysvars.py:58-59`; **live-run 2026-07-31** confirmed (978 records, 978 unique names) on that one robot; other loadouts unproven, and the first-record-wins guard stays (`api.py:1500-1505`) |
| `$STYLE_NAME/$STYLE_COMNT/$STYLE_ENAB` live in CELLIO.VA on some cells and SYSTEM.VA on others; unused slots hold `'********...'` | `styles.py:1-4` |
| Payloads: FANUC's *default* mass is 100 kg, so mass alone is not evidence a schedule is real (needs comment or non-zero CG/inertia); `-9999` is the unset sentinel for groups the robot doesn't have | `payloads.py:41-47`; pinned by `tests/test_payloads.py` |

### MH valves (`MHGRIPDT.VA`)

| Fact | Evidence |
|---|---|
| A valve's `*_SN` field is NOT a DI/DO number — it is a 1-based index into one of four signal tables in the same file (VALVE/PARTP/CLAMP/VMADE); the table entry holds name, type (`_T`: 1=DI, 2=DO) and the real number (`_I`) | `mhvalves.py:13-24`; **pendant-paired** on a real bin-picker cell's dump: two valves' resolved DO/DI numbers matched the pendant (`mhvalves.py:26-28`) |
| Index 0 / an empty table slot is a *controller default*, not a wired signal — `VACMADE_SN[1]=1` sits on every valve even with no vacuum wired, and `GRIP_VSENSOR` is 1 on every valve | `mhvalves.py:16-19`; the phantom-vacuum bug (§6) |
| One clamp index = one photo head (open + closed pair, interleaved per head) | `mhvalves.py:23,111-121`; **assumed** from table structure + pendant menu shape, not independently re-verified |

### DCS (`dcszones.py` / `dcs.py`) — the model for marking verified vs not

| Fact | Evidence |
|---|---|
| `$MODE` 0 ↔ keep-in diagonal ("Working zone(Diagnal)"), 1 ↔ keep-out diagonal (both pendant vocabularies), 3 ↔ polygon keep-out ("Restricted zone(Lines)") | **pendant-paired** — each mapping paired with the same robot's verify-report text (`dcszones.py:12-17`) |
| `$MODE` 2: **never seen on a real controller** — method reads `?` + a vertex-count heuristic | `dcszones.py:16-17`, ROADMAP DCS lane; the honest gap that defines this repo's style |
| `$STOP_TYP` 0/1/2 ↔ Power-Off / Controlled ("Stop Category 1") / Not stop; newer pendants print the "Stop Category" wording | **pendant-paired** (`dcszones.py:18-20`) |
| `$MODEL_NUM` legend: 0=Disable, −1=Robot, −2=Tool, positive n = user model n | printed by the pendant itself in the report (`dcszones.py:21-23`) |
| `$DCSS_MODEL` elements: `$SHAPE` 1=Point 2=Line_seg, `$LINK_NO` 99=FacePlate, `$LINK_TYPE` 1=NORMAL | **pendant-paired** (`dcszones.py:24-27`) |
| `$SIZE[2]` is nonzero on real elements but no pendant report ever prints it — passed through raw, **meaning unverified** | `dcszones.py:27-29,444-446` |
| `$NUM_VTX` stays at its factory 8 on Diagonal zones — only trusted in Lines mode; diagonal geometry is always the 2 corner points | `dcszones.py:31-32,232-247` |
| `$DCSS_TUIRO`/`$DCSS_TUIZN`: **unknown semantics**, not handled; none seen configured with geometry | `dcszones.py:32-33` |
| The pendant has two method-text vocabularies, including FANUC's own "Diagnal" spelling — both parsed, verify text wins over `$MODE` when present | `dcszones.py:48-51,203-229` |
| Without DCSPOS.VA, zones rebuilt from the verify report's Point 1/Point 2 are frame-less (the DCS user frame's rotation isn't in the report) and flagged `approx` | `dcszones.py:381-418` — lossy-but-drawable, said out loud |

### Kinematics (`kinematics.py` / `roboguidedef.py` / `curpos.py`)

| Fact | Evidence |
|---|---|
| The FK chain (home placements from `.def`, joint motion `T·Rz·T⁻¹`, CAD→world ZeroOffset shift, NegDirection flip, ParallelLink J3 slaved to J2) | **pendant-paired**: brute-forced then validated against controllers' own CURPOS.DG — 0.13 mm / 0.005° on the Roboguide testbed, <0.15 mm and ≤0.03° across five robot families (`kinematics.py:3-5`, `roboguidedef.py:16-19`) |
| A `.def` is *not* Denavit-Hartenberg — `OffsetCADToAxis` is the absolute home placement of each joint frame; rotation about local Z | `roboguidedef.py:4-10` |
| `NegDirection` sits on J2 of every FANUC arm parsed so far | `roboguidedef.py:11-12`; corpus observation, not a spec guarantee |
| The robot type name is NOT in the `.def` XML; the filename carries it | `roboguidedef.py:20-22` |
| `-IF` dress variants carry an adapter plate the plain library `.def` omits: +23.0 mm (two families), +10.06 mm (one) — recovered per robot by `measure_flange` from the backup's own CURPOS + taught tool, trusted only when the residual is a pure flange-Z shift (|xy| < 1.5 mm, orientation < 0.1°) | `kinematics.py:15-23,125-148`; the trust gate is the point — anything else means "do not draw the pose" |
| CURPOS.DG's active tool number sits on the line directly above each world block | `curpos.py:64-67`; positional pairing, no labeled association exists in the file |

### Cameras

| Fact | Evidence |
|---|---|
| CV-X `.bmp` files under `cv-x/setting/` are two kinds, told apart by bit depth: 8-bpp palettised = intensity photo; 24-bpp = packed 15-bit **height** data, `H = (G << 7) \| (R << 4) \| B`, all-zero pixel = no data | **corpus-measured**: 157 files, six cameras, two plants — nothing else appears (`cvx_image.py:4-7`) |
| How the packing was established (it is documented nowhere): G's weight pinned at 128 by watching it step exactly when the low field rolls over 127→0 on smooth surfaces; that ordering scores ~4× smoother across scanlines than any other arrangement; R ≤ 7 and B ≤ 15 corroborate the field widths | `cvx_image.py:25-30` — kept because it is the *method*, reusable next time a vendor format needs cracking |
| A true height of 0 encodes identically to "no return" — unreadable, a format limit; real cameras sit their range at ~4,000–29,000 counts, clear of it | `cvx_image.py:16-19` |
| A CV-X carries no readable controller name over FTP (banner = model only; env.dat = paths, no identity); the inspection *program names* are the camera's own account of itself | `cvx_inspect.py:3-9` |
| `inspect.dat` holds the program name at 0x4C and a byte-for-byte echo at 0x398; the two agreed in **154/154** real files (13 cameras, 2026-07-25) — so the parser *requires* agreement, making the read self-validating against mis-seeks and impostor files (nearby fields hold localized factory defaults like `Neu115` a looser scan would grab) | `cvx_inspect.py:11-23` |
| One camera name out of many drifting program names: most-frequent wins, ties break to the lowest program slot (oldest, plainest); verified to pick right for all 13 sample cameras | `cvx_inspect.py:66-88` |
| `inspect.dat` is an `ST`-magic container that is almost all zlib: **98.2–98.7 %** of its bytes are complete zlib streams, and the block set is stored **twice** — a working copy and a recovery copy, the second at a fixed offset from the first. Every block but the leading one inflates byte-identically between the copies (the two leading blocks differ in bytes while matching in inflated size), so `blocks()` folds on exact inflated content and never on position — a program's contents are counted once, and a block without a twin is still kept | **corpus-measured** 2026-08-11: six real camera programs, 6–8 zlib streams each folding to 3–5 distinct contents (three of them taken apart stream by stream, which is where the copy structure and the odd leading pair were seen); `cvx_program.py:4-8` records 98.7 % from the slice's own files |
| Tool names are a length-prefixed **language table**: `(u32 language_index, u32 byte_length, <bytes>)` repeated with **ascending** indices, empty languages present at length 0, text cp932 (a superset of ASCII, so one decode serves every slot). A real record carries about twenty consecutive slots (0–19); `LANGUAGES` names only the six the experiment proved. **Slot 1 is English** — the slot a technician types and reads, the same rule `cvx_inspect` uses for the program name | **simulator-experiment 2026-08-11** for the layout and the English slot: a known string typed into two tools' English names was found at both records with every other language slot intact around it (`cvx_program.py:10-19`). **corpus-measured** the same day: 695 records over three real programs — 577 English slots pure ASCII, 539 slot-0 texts non-ASCII, 118 records with an empty English slot (kept: nobody having named that tool in English is itself evidence) |
| A name record ends where the bytes stop being plausible, not at a declared count — there is no length field for the run. 9 of those 695 records ran one slot past 19 to a trailing index 64; whether that is a real slot or a neighbouring u32 pair that happened to satisfy the ascending rule is **unresolved**. It is never the English slot, so nothing displayed depends on it | **corpus-measured** 2026-08-11 (three real programs); `cvx_program._read_name_record`, guarded by `MIN_LANG_SLOTS`/`MAX_NAME_BYTES` |
| The **calculation scripts** a technician wrote are stored as plain ASCII in the CV-X's own expression grammar — `@local` assignments, `ANSn` outputs, `IF`/`ELSEIF … THEN`/`ELSE`/`ENDIF` (and the help's two-word `END IF`), the loops `FOR @i = a TO b [STEP c]`…`NEXT`, `DO`…`LOOP [WHILE cond]`, `EXIT FOR`/`EXIT DO`, `Tnnn.RSLT.<MNEMONIC>[i]:MS` cross-tool references, `'` comments — and real cameras genuinely carry them, at plant scale. (The loop forms joined `_SCRIPT_LINE` on 2026-11-19: `scripts()` skips what fails the grammar, so the logic tab showed a loop's body with its FOR/NEXT silently gone - a real 30-line script read as 26. Grammar from Keyence's own simulator help; pinned by `test_cvx_program.py::test_loop_lines_are_never_dropped_from_a_script`, not re-run against a live camera) | **simulator-experiment 2026-08-11**: a known string typed into two script comments came back verbatim. **corpus-measured** the same day, twice over — the two cameras measured while the endpoint was built (8–26 script runs per program, 270–506 script lines, 68–102 of them distinct) and an independent six-program sample (4–26 runs, 135–512 lines, 89–139 distinct, 18–45 distinct English names) |
| **NEGATIVE — no name record has been tied to a tool NUMBER.** The records sit in a plausible order, but no tool number or type code has been found beside one, so the parser returns names as a list and nothing may label one "tool 5" or imply an ordering | **not proved** 2026-08-11, recorded as an explicit non-claim (`cvx_program.py:27-31`); the experiment renamed tools and located their records, which pins *where a name lives*, not *whose* it is |
| **NEGATIVE — a technician's own names cannot be told from the vendor's built-in tool-type vocabulary in-file.** The same records carry both: three programs yielded 74 distinct English names, among them stock strings like "Color Detection", "Edge Pitch" and "Edge Position" sitting beside names a tech typed. No discriminator was found, so the honest surface lists them together and *says so* rather than filtering on a guess | **corpus-measured** 2026-08-11 (three real programs); filtering here would silently drop real names, the failure this repo cares most about |
| **NEGATIVE — the numeric parameter slots are unmapped.** The blocks' numeric half is sparse float64 at an offset **6 mod 8**, with a repeated ~1e12 value that reads as an "unset" sentinel. The experiment identified exactly ONE slot by typing a known number; the slot → setting map is unknown, so no parameter value is surfaced anywhere. A camera's *settings* are therefore NOT solved — its names and its logic are | **simulator-experiment 2026-08-11**, one slot only (`cvx_program.py:35-37`); §8 item 10 |
| CV-X 3D-pick model blobs use two container headers: u32 `1001` + u32 `1342` (header size) + payload size + u16 type id + a cp932 label at 0x0E with an English copy at 0x4A; or u32 `28` + u32 `1001` with the payload size at 0x10 — both verified byte-exact against one real 3D-pick backup (file = header + payload to the byte) | **corpus-measured** 2026-08-07/10: `cvx_models.py:1-40` |
| The geometry inside `TDC_L`/`WSM_L` blobs is zlib streams of raw binary-STL facet records (50 B: unit normal + 3 vertices + u16 attr, no STL header); a stream is geometry only if its length divides by 50 AND ≥90 % of sampled records carry a unit first vector — name is never evidence | `cvx_models.py` `stl_streams`; real T101 part = 5,144 facets, decompressed size matches the container's own count field |
| A WSM stream is a part-CAD *copy* or a workspace *scan*; the split keys on distance from origin (part-local CAD sits inside 700 mm, robot-world scans sit 1.26–1.5 m out) — span is useless, a real fixture scan spanned only 109×227×191 mm | `api.py` `_cvx_stream_kind`; measured 2026-08-10 |
| `RBT_G_RMD_*.dat` self-identifies the cell's robot in two NUL-padded 64-byte slots at 0x53E/0x57E ("FANUC", "M-20iD/35"); a slot is accepted only if it is printable ASCII with a clean NUL tail | `cvx_models.py` `rmd_identity` |
| The ~1.8 MB "proprietary" mesh in `RBT_G_RMD_*.dat` is **the same uncompressed 48-byte facet block the gripper uses** — decoded 2026-08-10 by the same `raw_facets`, no robot-specific code: 32,250 facets, a complete M-20iD/35 (base, J2 arm, curved J3 with cable routing, wrist). It is **one fused mesh at its saved pose, not per-link geometry**, so it can be drawn but not posed by joint angles — and the joint/kinematics table in the same file is still unread | **corpus-measured** 2026-08-10, one real robot model; block at 0x4735A, bbox 702×1259×1019 mm |
| `3D_RBT_G_CLB_*.dat` holds the hand-eye calibration run as 16-double records (robot pose + camera-measured pose + 4 extra); records are accepted only when the first six self-validate as a pose, so noise scans yield an honest empty list — the real camera yields 38 pairs on a 300×200 mm grid | `cvx_models.py` `calibration_records` |
| `HND_L` (gripper/EOAT CAD) — and, it turned out, the `RBT_G_RMD` arm — **is** decoded as of 2026-08-10: the same facet triples as the zlib path, but stored **uncompressed** in one or more blocks inside the `.tbd`, so a hand now renders and exports exactly like a part. `TDM_L` (matching templates) is still only recognized and labeled — its payload encoding is NOT decoded, and the viewer keeps saying so instead of rendering a guess | `cvx_models.py` `raw_facets`; **corpus-measured** 2026-08-10, two real hand files (46,952 and 481,039 facets; bboxes 76×129×502 mm and 363×288×909 mm — tool-sized, as a gripper should be) |
| A CV-X program's blocks come in working+recovery PAIRS with identical lengths (measured: 8 blocks, 4 lengths, each twice); three pairs are byte-identical and the program pair differs in a few bytes, so de-duplication keys on length and keeps the working copy — without it every script and name is reported twice | **corpus-measured** 2026-08-11, one real 3D-pick camera |
| One calculation script is stored in PIECES with nonzero binary records between them; the gap distribution is bimodal — 41–150 B between pieces of one script vs 23,278–1,359,322 B between different scripts — so scripts split on DISTANCE (`MERGE_GAP`), never on "the next text does not parse". The old rule truncated a 99-line script to 74 and hid its closing `ENDIF` | **corpus-measured** 2026-08-11 |
| A run of lines that all parse can still be rubbish (`'5` repeated decodes out of the binary and is technically a comment), so a script must either perform an action or carry a comment of at least `MIN_COMMENT_CHARS`; a technician's notes-only tool passes that test and is kept | `cvx_program._has_substance`, measured against a real notes tool |
| An uncompressed facet record is **48 bytes** — twelve float32 (unit normal + 3 vertices, mm) with **no u16 attribute word** — where the zlib `TDC_L`/`WSM_L` path's records are 50. `hnd_facets` repacks to the 50-byte form on the way out, so `stl_bytes` / `mesh_arrays` / `_facet_bounds` accept its output unchanged | **corpus-measured** 2026-08-10 (both real hand files); `cvx_models.HND_FACET` vs `FACET` |
| The mesh sits at a file offset that is **2 mod 4**. That misalignment is the whole reason an earlier pass — reading 4-aligned floats — saw noise and wrote the payload off as an unreversed encoding; nothing about the container header points at the real start | **corpus-measured** 2026-08-10 (both real hand files); `cvx_models.py` `raw_facets` docstring |
| Blocks are *found by self-validation*, never by a hardcoded offset: a candidate must open with a run of **≥24** consecutive records whose normals are unit-or-exactly-zero (a zero normal is legal STL — "you compute it"), and the run must contain at least one genuinely unit normal; the block then grows outward over records that still read as facets. All-zero padding fails the "at least one non-zero vertex component" clause and stops the growth, which is what keeps a block's edge from eating the pad around it. A sub-header ahead of the block does carry a count (46,946 / 481,016) and the scan lands within a handful of it *without being told* — corroboration read after the fact, never instruction | `cvx_models.py` `raw_facets` / `_facet_like` / `_unit_run`, constants `_HND_RUN=24`, `_HND_MIN=64`; **corpus-measured** 2026-08-10 |
| The layout was proved **geometrically**, not by plausibility: the stored normal equals the cross product of the record's own vertex winding, dot 1.0000 on both real files — an agreement no accidental alignment survives. TDC/TDM/WSM files and random noise all yield `{}` — the negatives were measured, not assumed | **corpus-measured** 2026-08-10, two real hand files (46,952 and 481,039 facets) plus the other blob kinds and noise as refusals |
| Matrox saved photos come as jpg/png/txt triples; the `.txt` sidecar's values contain colons (timestamps, MACs) so keys split on the FIRST colon only; a colon-less line starts a section | `mtx_saved_image.py:3-33` |
| The camera stamps its own filenames — `…-2026_07_07-13.05.02.100.jpg` — but writes hours before 10:00 with **no leading zero** (`…-9.14.30.020`), so sorting those names as text puts a 9am shot above a 1pm one. `photo_sort_key` pads every part to a fixed width before joining, and falls back to mtime for a name the camera never stamped | **real filenames, one camera's whole day of them 2026-08-26**; pinned `test_mtx_saved_image.py`. Load-bearing twice: the photos grid's order, and which photos the Matrox backup carries back (backup-capture.md §7) |
| Older Matrox portals write literal DesignAssistant links; DA 9.x never does — each project row carries a `prj-name` attribute (unquoted in the wild) and the portal builds the URL in JS, so the parser builds the same one | `mtx_portal.py:6-12` |

### `.DG` reports

| Fact | Evidence |
|---|---|
| SUMMARY.DG is pseudo-HTML (`<H2><A NAME=…>` sections, `<PRE>` bodies); section bodies use `…::` mode markers | `summary_dg.py:1-9` |
| Backups without IOCONFIG/IOSTATE (all-of-the-above, maintenance data) carry the same signal tables — same line formats, same `::` marker — inside SUMMARY.DG's I/O sections | `summary_dg.py:65-79`; the io-fallback path |
| SUMMARY.DG *truncates the first character* of the customization string; GMWIZLOG.DT carries it untruncated — a controller-side bug, theirs not ours | `gmwizlog.py:14-16` |
| IOSTATE state columns float or butt against the bracket; FLG rows pack TWO signals per line — pre-split on 2+ spaces followed by a full `TYPE[ n] STATE` entry, and the strict state-token rule is what keeps comments like `UserGI[26]Bit 1` from reading as a second column | `io_dg.py:9-19` |
| `.DG` long type names vs pendant short names (`DIN`→`DI`, `FLG`→`F`); the viewer shows short names exclusively, and search aliases queries the same way | `io_dg.py:37-48`, `search.py:15-16` |
| Alarm rows are quote-delimited (`seq " datetime " code+msg " cause " severity+flags" act`); anything that doesn't decode lands under `unparsed`, never raised, never dropped | `alarms.py:1-9,30-42` |
| DCS reports print a duplicated "input size" line under CIP safety, and leading numbers in raw sections are pendant *menu indices*, not data | `dcs.py:56-61` |

### Assumed-but-unverified maps (say so in UI)

- `macros.ASSIGN_TYPE_NAMES` (`macros.py:11-23`) — ten numeric codes mapped to
  pendant assignment kinds, header says "Observed/pendant convention" but
  *which* of the ten were actually observed is unrecorded. Unknown codes fall
  back to the raw number, so the honesty rule holds mechanically; the map
  itself is not per-value ground-truthed the way DCS `$MODE` is. (§8)
- The `-9999` payload sentinel is inferred from groups the robot doesn't
  have; no FANUC document confirms it.
- `dcszones` unknown-`$MODE` heuristic (any vertex beyond the first two set →
  treat as polygon, `dcszones.py:243-247`) is a guess and labels itself
  `method_source: "heuristic"`.

## 5. Invariants

What must stay true, and what breaks if it doesn't:

1. **Parsers are pure.** Text/bytes in, JSON-able out — no file I/O, no
   state. This is what makes them unit-testable without a backup, reusable by
   healthscan/compare/search, and side-blind for the compare feature. An
   impure parser breaks all three at once. (`session.py` and the api layer
   own all I/O.)
2. **Presence = existence; the session never invents.** The index is a walk
   of what's on disk; `manifest()` claims a tab only when the files (or
   content-classified programs/alarms/photos) are there. When a bound trips
   it says so: `truncated_scan` on the 20,000-file cap (`session.py:35,171`),
   `stats["truncated"]` on `find_backup_roots`' cap — callers must surface
   these, not swallow them.
3. **Best-copy resolution is deterministic**: shallowest path, then the
   `mdb/` controller-dump dir, then alphabetical (`session.py:186-192`).
   Reports are classified on the best copy only — listing duplicates would
   double every alarm file (`session.py:229-232`). Change the priority and
   which SUMMARY.DG a hierarchical backup shows silently changes.
4. **Every `Path` the session hands out carries the `\\?\` prefix**; the walk
   root is the extended-length form while `self.root` stays as-spelled (it is
   the session id and display path; `root_key` is the canonical form for
   "same backup reached another way", `session.py:149-161,398-410`). Strip
   the prefix anywhere and deep Matrox image paths silently fail `is_file()`
   again (§6).
5. **`s.cached` is per-key locked and lives for the session** — two
   concurrent JS calls parse once; nothing invalidates (a backup is immutable
   evidence). Key namespaces: api's plain/parameterized keys, healthscan's
   `hs_*` — and the ONE deliberately shared key, `"progtext"`
   (healthscan.py:184). Its value shape is a two-consumer contract.
6. **The `[*SYSTEM*]` tag is identity, filename is provenance.** The merge
   keeps `source` per record as a tag; the browser sorts by `$`-name, never
   groups by file (`api.py:1506-1508`). Grouping by file would shatter the
   pendant's mental model of one variable list.
7. **Engines get extended, never forked.** The one recorded fork
   (`dcszones`' private `_value` replacing `coerce_scalar`) produced a
   safety-relevant wrong answer (§6). The `dcszones.py:63-71` comment now
   says "do NOT re-implement these here" — that instruction is the invariant.
8. **`emit()` renumbers, refs preserve bytes.** In `ls_edit`, `{"ref": i}`
   passes a record through byte-exact except the 4-char number field;
   `{"text": s}` emits the corpus-measured canonical form. Splices
   (`apply_attrs`/`apply_positions`) replace only the value token and
   preserve every surrounding byte — derived sizes and timestamps are the
   controller's numbers, "not ours to invent" (`ls_edit.py:224-225`). This is
   the editor's trust anchor; the round-trip fuzz over the 6,478-program
   corpus is its proof.
9. **Unverified maps fall back to `?` + raw** — `_MODES`/`_SHAPES`/
   `_LINK_TYPES` misses, unknown assign types, unknown stop types all render
   the raw value, never a guess. Extending a map requires pendant pairing
   (§4), not plausibility.
10. **The JS `fk.js` twin must equal `chain_frames`.** The math is
    duplicated in JS *deliberately* (posing the arm per frame in Python
    would mean a bridge call per orbit tick); since `c502ad5`,
    `tests/ui_fk_probe.py` holds the twins equal within 1e-6 per matrix
    cell across builtin chains (measured agreement ~1e-13; §8 item 2).
11. **An edited copy is layered, never mistaken for a backup.** A folder
    with a `backupviewer-edit` `edit.json` opens as its base backup plus the
    carried programs (`manifest()["edit"]` says so, for every screen to show);
    the backup's kind is judged on the base before any program is swapped
    in (shadowing a dump folder's only listing once demoted "maintenance
    data" to "MD"); a carried program replaces EVERY base file of its name —
    a controller knows a program by name, so a stale second copy in `md_ls/`
    would be a second answer. `find_backup_roots` never descends `_edits/`
    and refuses an edit set handed in as a root, so no walker (library scan,
    drop import) can read one as a pull.

## 6. Traps paid for

The bug, the cause, and what prevents recurrence. These are the expensive
lessons; do not re-learn them.

- **A disabled safety zone read back as ENABLED.** `dcszones` had a private
  `_value` that returned literal text for `'Uninitialized'` and `'FALSE'` —
  both truthy strings — so `bool(rec.get("ENABLE"))` was True for a zone that
  was explicitly disabled, and an uninitialized `$UFRM_NUM` crashed `int()`.
  Worst-possible failure for a safety screen. Fix: the shared
  `coerce_scalar` (`dcszones.py:63-71`); prevention: the fork-ban comment +
  `tests/test_dcszones.py`'s disabled/uninit honesty tests.
- **Phantom vacuums on every valve.** The old MH view resolved controller
  *defaults* as live signals: `VACMADE_SN[1]=1` exists on every valve, and
  keying "vacuum" off `GRIP_VSENSOR` (1 everywhere) made every gripper claim
  a vacuum. Rule now: a signal is real only when its resolved table number
  is > 0 (`mhvalves.py:44-52`); prevention: the no-phantom-vacuum guard in
  `tests/test_mhvalves.py`.
- **`//CALL` false-flags.** Counting remarked-out `//CALL` lines as edges
  made the health scan flag "broken calls" that never run and mark orphans
  reachable. `//` ships fleet-wide as a deliberate standard. Fix:
  `callgraph.py:41-46` skips both `!` and `//`; prevention: healthscan tests
  cover the demotion.
- **"No photos" with the photos on disk.** The index walked the plain path
  while the backup writer had landed deep Matrox images via `\\?\`; past 260
  chars, `is_file()` is a failed stat = False, and files silently vanished
  from the index. Fix: walk `\\?\` + `abspath` first (`.\..` must resolve
  before prefixing — `\\?\` skips Win32 normalization), `session.py:149-161`.
  This is also why `session.py` imports `long_path` from `ftpbackup.py` — a
  known layer inversion (INVENTORY §D), tolerated until the helper finds a
  neutral home.
- **Lossy decode almost ate the editor.** cp1252-with-replacement turns
  unknown bytes into U+FFFD, which cannot encode back — fine for display,
  corruption for export. Hence latin-1 in `ls_edit` and the loud
  `LsEncodeError` with line number instead of silent damage
  (`ls_edit.py:26-31,50-64`).
- **A height image looks *almost* like a photo.** Open a CV-X 24-bpp file in
  Paint and green-as-high-byte makes a washed-out but legible-looking image —
  exactly wrong enough to mislead techs into trusting it as a photo
  (`cvx_image.py:20-23`). The decoder renders height as a stretched ramp with
  transparent no-data instead.
- **The plausible-name grab.** `inspect.dat` carries localized factory
  defaults (`Neu115`, `Nouveau115`) near the real name — a "first text run"
  scan would have named cameras after UI slots. The dual-copy agreement
  requirement exists to make that structurally impossible
  (`cvx_inspect.py:17-23`).
- **String-array values read as comments.** The trailing-quote rule in
  `parse_scalar_array` (§4) is the fix for STRREG/style values swapping into
  the comment column.
- **Sections vs `-m ""`** — the verify command is spelled
  `-m "probe or not probe"` because PowerShell eats an empty `-m` argument
  before pytest sees it (CLAUDE.md, Verifying the app). Parser tests are part
  of that suite; use the spelled form.

## 7. Coverage

Verified 2026-08-01, after the fixture repair: `python -m pytest tests -m
"probe or not probe"` → **701 passed, 0 skipped, 4:02** on this machine
(immediately before the repair: 620 passed, 74 skipped). The clean-clone
story was measured too, on a facsimile holding only the tracked+unexcluded
file set: **596 passed, 2 skipped, 0 errors** — one of the two skips being
the fixture gate's visible "0 backup roots present" line.

**Tracked, direct** (run on any clone) — 249 tests across 13 files, recollected
2026-08-11 (the 701-passed total above is from 2026-08-01 and predates the
cvx-camera-tabs slice):
`test_ls_edit` (31, incl. the byte-round-trip engine), `test_cvx_image` (29),
`test_dcszones` (12), `test_kinematics` (11, synthetic `.def`; FK
expectations hand-derived), `test_cvx_inspect` (10), `test_cvx_models` (74, incl. the
session/api integration over a synthetic pull), `test_cvx_program` (53: the
`ST` container and its recovery copy, the name-table and script-grammar
refusals, and the `*cvxlogic` tab gate + `cvx_logic` endpoint over a synthetic
camera pull), `test_sysvar_merge` (9),
`test_backup_formats` (7: format detection, recursive index, dupe-basename
priority, per-format tabs, io-from-summary fallback — synthetic trees,
the tracked successor to the retired real-corpus format tests),
`test_magnet` (5), `test_mhvalves` (4), `test_label_xref` (2),
`test_payloads` (2).

**Tracked, indirect**: `test_healthscan` (25) drives ten parsers (`alarms`,
`callgraph`, `dcs`, `ls_program`, `macros`, `mastering`, `payloads`,
`registers`, `styles`, `summary_dg`) with synthetic texts through a fake
session; `test_discover` covers `looks_like_backup`/`find_backup_roots`;
`test_ftpbackup`/`test_keyencebackup`/`test_mtxbackup`/`test_cvx_image`
construct real `BackupSession`s over synthetic trees and assert manifests;
`test_mtx_remote` covers `mtx_portal.find_da_pages`; `test_modeldb` re-uses
the `.def` chain; `test_mtxbackup`'s self-naming path exercises
`mtx_saved_image.parse_saved_image`. Since the repair, `ui_fk_probe` (the
tenth hidden-window probe) holds the `fk.js` JS twin equal to
`chain_frames`, and `test_fixture_gate` unit-tests the private-fixture
gate itself so the guard cannot silently rot either.

**Git-excluded, direct** — 74 tests across 13 files that assert against the
private real-backup fixtures (their real robot names and F-numbers are *why*
they are excluded; correct firewalling, per CLAUDE.md): `test_alarms` (3),
`test_dcs` (12, incl. the rich sections — cartesian position check, user
models, CIP safety, stop-position prediction — which now live on the primary
pin), `test_frames` (6), `test_io` (6), `test_io_fallback` (2, the FLG
column split), `test_macros` (1), `test_programs` (7), `test_registers` (4,
cartesian PRs via the second pin), `test_session` (6), `test_summary` (7),
`test_sysvars` (5, incl. `record_tree` on KAREL structs),
`test_va_tokenizer` (4, one synthetic), `test_v02_parsers` (11: callgraph,
gmwizlog, mastering, styles, pendant names, search). The retired
`test_session_formats` corpus lives on as logic in the tracked
`test_backup_formats`; the excluded `test_compare` adds 5 more
cross-backup integration tests over the same pins.

The fixtures are four exact snapshots pinned in the excluded conftest
inside the private library tree: the primary (a full MD pull that is also
the tree's rich-DCS robot), the same robot one month earlier (compare's
quiet case), a second robot type (compare's loud case, and the only pin
with cartesian position registers), and a truncated pull with no `.VA`
payload (compare's skipped-category honesty). Pins are exact paths on
purpose — any "newest snapshot" rule would re-anchor the suite on every
rescan. A missing pin is an **error** on this machine now, never a skip
(`tests/fixtureutil.py`, `8804f62`).

**What a clean clone therefore does *not* verify**: real controller dumps
through `summary_dg`, `io_dg`, `dcs` section classification, `frames`,
`registers`, `alarms`, `gmwizlog`, `mastering`, `styles`, and the `sysvars`
display engine. (Backup-type detection and the session index rules *are*
clone-verified now, via `test_backup_formats`.) A clone sees the deep
parsers only as far as healthscan's synthetic texts exercise them — and,
since the repair, its run *says so* out loud in the skip summary instead
of saying nothing.

Two real-data gaps worth knowing, recorded in the tests' own comments:
nothing in the pinned tree carries a live-active alarm row (the
`active=True` branch of `alarms` has no real instance — nothing was
faulted when the backups ran) or a used DCS tool/user frame (every DCS
frame in the tree is all-zero). Both branches stay covered only
synthetically until a backup shows up with one.

**No coverage at all** (tracked or excluded): `curpos.parse_tool_frames`'
section-end edge cases beyond what `test_kinematics` touches. (`mtx_saved_
image`'s grouping half — `photo_sort_key`/`group_photo_files`/`photo_record`
— was in this list until 2026-08-26; `test_mtx_saved_image.py` now pins all
three, because the Matrox backup started using them to choose WHICH photos a
pull carries back.) The `parsers/` docstring-level claims from
corpora (6,478 programs, 157 BMPs, 154 inspect.dat) are records of past
measurement, not repeatable tests — the corpora are not in the repo.

## 8. Open questions

Found during this pass, written down instead of fixed (ground rule: a doc
pass changes no code). Evidence attached so the next session doesn't have to
re-derive it.

1. **RESOLVED 2026-08-01 — the private-fixture suite skips no more.** The
   conftest was re-pinned at four exact snapshots inside the reorganized
   plant tree (identities stay in the excluded file; §7 describes the four
   roles), every assertion re-baselined to invariants plus measured anchors
   of the pinned robots, and the `maint_data`/`all_above` fixtures retired
   per the owner's ruling — their detection/index/tab logic converted to
   tracked synthetic trees (`test_backup_formats`, `e99fc3b`). Absence is
   now loud: the tracked gate errors on this machine, clean clones report
   "0 backup roots present" visibly, and `-ra` prints every skip reason in
   every run (`fixtureutil` + `test_fixture_gate`, `8804f62`). Verified:
   701 passed / 0 skipped. The re-baseline also dated the rot precisely —
   the excluded compare tests still drove pre-registry api internals
   (`api._session`) and `search_backup`'s old positional signature, and
   the manifest tests asserted all-tabs-lit, impossible since the photos
   tab landed 2026-07-20 — so nothing had run them since the reorg,
   exactly as suspected.
2. **RESOLVED 2026-08-01 — the fk twins are held equal.**
   `tests/ui_fk_probe.py` (`c502ad5`, the tenth probe) feeds identical
   chains and joint sets to `kinematics.chain_frames` and `BV.fk.chain`
   and asserts every matrix cell of every joint frame and the faceplate
   within 1e-6: every validated builtin type, the longest builtin chain,
   an even spread of the rest, plus the synthetic parallel-link arm so
   NegDirection / ParallelLink / flange-dz are always exercised. Measured
   agreement ~1e-13 — five orders inside tolerance. Both twins' docstrings
   now cite the probe by name.
3. **`$MODE = 2`** remains unmapped — never seen on a real controller
   (ROADMAP, DCS lane). Shows `?` + heuristic, as designed. Needs one backup
   whose pendant pairs it.
4. **Newer-vocabulary Lines vertex table renders raw** — the
   "Working/Restricted zone" pendant generation prints its vertex table in a
   layout `dcs.py`'s pos-table parser doesn't structure (correct but
   unstyled; ROADMAP). Teach `_parse_list_detail`'s pos-table state machine
   that shape when a backup needs it.
5. **`$SIZE[2]` on DCS model elements and `$DCSS_TUIRO`/`$DCSS_TUIZN`**:
   semantics unknown (§4). Passed through raw / not handled.
6. **`macros.ASSIGN_TYPE_NAMES` verification status is unrecorded** — which
   of the ten codes were pendant-observed vs pattern-completed is lost. Next
   time a pendant is at hand, pair the table and annotate per-value like
   `dcszones` does.
7. **`parsers/__init__.py:1-3` docstring is stale** ("All parsers are pure
   functions text -> JSON-serializable dicts") — `cvx_image`/`cvx_inspect`
   parse *bytes* and `mtx_portal` parses live portal HTML. Purity holds;
   "text" doesn't. Already flagged in INVENTORY §C; recorded here because
   this file is now the layer's reference.
8. **`session.py` ← `ftpbackup.long_path` layer inversion** (INVENTORY §D):
   parsing imports from capture for one path helper. Candidate fix is moving
   `long_path` to a neutral module (`common.py` is the obvious seam — it
   already owns "how to read files safely"), but that touches capture-side
   callers, so it waits for a code pass.
9. ~~**`mtx_saved_image`'s grouping half has no tests**~~ — **closed
   2026-08-26** by `test_mtx_saved_image.py`. What forced it: the Matrox
   backup now uses `photo_sort_key` + `group_photo_files` to decide which
   photos a pull carries back, so an untested sort was about to decide what
   lands on disk. The fix that came out of it: real cameras write hours
   before 10:00 with no leading zero, so the key had to pad its parts —
   until then a 9am shot sorted as the newest of the day.
10. **CV-X inspection *settings* are not decoded** (§4 negatives, 2026-08-11).
    The float64 slots at offset 6 mod 8 hold the numbers behind every tool —
    thresholds, windows, tolerances — and exactly one slot has been located,
    by typing a known value into the vendor's simulator. The route is the same
    experiment repeated one setting at a time (type a unique value, save, find
    it, then vary it to confirm the slot rather than the string); until a slot
    is pinned that way it must not be surfaced, because a wrong threshold on a
    troubleshooting screen is worse than a blank one.
11. **Which tool owns a name, and which owns a script** (§4 negatives). Names
    have no tool number beside them and scripts carry no owner field; a script's
    first comment line often says, but that is a technician's habit, not a
    format. Both would need either a field found by experiment (rename tool *n*
    and watch which record moves) or an index table nobody has found yet.
    Everything downstream — endpoint and UI — is built to state this plainly
    rather than imply an order.

---

## What this pass could not verify

The honest tail, per the template. Later subsystem docs: end with yours.

- **The corpus-measured claims** (6,478 `.LS` programs / 378k lines; 30k
  position values; 157 CV-X BMPs; 154 `inspect.dat` files; 400-program
  FILE_NAME sample) — the corpora live outside the repo. I verified the
  claims are *recorded* at the cited lines and that the current tests enforce
  their consequences, not the measurements themselves.
- **Pendant pairings** ($MODE/$STOP_TYP/model legends, the MH valve DO/DI
  resolutions, the masked-point editing semantics) — verified as recorded +
  consistent with the honesty pattern (`?` fallbacks in code), but I had no
  pendant. Re-pairing them needs plant access.
- **The kinematics accuracy numbers** (0.13 mm / 0.005°, five families) —
  the tracked tests prove the chain math against hand-derived synthetic
  expectations and two flange cases; the against-real-controller residuals
  are recorded results, re-provable only against real CURPOS dumps (available
  again since §8 item 1's repair — the pinned snapshots carry curpos.dg —
  but re-proving them was out of scope for that pass).
- **`[*SYSTEM*]` name uniqueness** — proven today on one robot (978/978);
  claimed "in practice" for all. Other software loadouts unchecked.
- **The two-digit-year pivot at 70** — no backup old enough (or clock-wrong
  enough) to exercise the 19xx branch was available.
- **The CV-X program experiment's reach** (added 2026-08-11). It was run in
  the vendor's *simulator*, not on a controller, and it typed known values into
  a handful of named places — two tool names, two script comments, one numeric
  slot. That is enough to prove where those fields live and nothing more: every
  claim above that rests on it is scoped to the field that was typed, and the
  parameter map, the per-tool ownership of names and scripts, and the meaning of
  every slot nobody touched stay open (§8 items 10–11).
- **RENUMBER parity with the pendant** (added 2026-09-29). The editor's
  renumber follows Cody's description of the pendant's own; tests prove the
  rule as described (first use, shared points share, data follows, `!` lines
  untouched). Unproven on hardware: whether the pendant renumbers points
  inside `//` remarked motion lines too (the editor does, so a remark never
  strands its data), and whether a controller load accepts `/POS` records
  re-sorted by number (the order the controller itself writes; `.LS` loading
  has otherwise proven liberal).
- **Behaviour on a genuinely malformed `.VA`/`.DG`** (truncated mid-record,
  binary garbage) — the parsers are written tolerant (skip/unparsed/verbatim
  branches) and `alarms`/`summary_dg` state it, but no test feeds them
  garbage systematically; tolerance is by construction, not by proof.
