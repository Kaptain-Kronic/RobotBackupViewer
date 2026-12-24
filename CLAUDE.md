# BackupViewer — how this codebase is built

Standing principles for every change, whoever (or whatever) writes it. The
goal of this file is that two people can build in parallel and their work
lands in the same style, the same layers, and the same quality bar — no
rework, no drift.

## What this app is

A desktop viewer for robot controller backups that plant techs trust when
troubleshooting real equipment. It runs offline on plant-floor PCs, ships as
a single ~13 MB exe, and reads evidence — it does not modify robots or
backups. Wrong data erodes trust worse than missing data, so **correctness
beats features, honesty beats polish, and lightweight is a feature**.

## The stack is locked

Python 3.13 **stdlib only** + pywebview (WebView2) + vanilla JS/CSS.
PyInstaller onefile. No Node, no build step, no bundler, no framework, no
CDN or network fetch of any kind — plant PCs are offline and the exe must be
the whole app.

- **No new runtime dependencies.** If a feature seems to need a library,
  redesign the feature. (The 3D zone viewer is a hand-rolled SVG projection
  for exactly this reason — zero bytes added, works under software
  rendering.)
- Any exception must survive all three: works fully offline · adds almost
  nothing to the exe · genuinely cannot be hand-rolled in a few hundred
  lines.

## Layers — where code goes

| Layer | Location | Rules |
|---|---|---|
| Parsers | `src/backupviewer/parsers/` | **Pure functions, text → dict.** No file I/O, no state, no UI concerns. This is what makes them testable and reusable. |
| Session | `session.py` | The backup's file index + lazy parse cache (`s.text(name)`, `s.cached(key, fn)`, `s.find(name)`). |
| API | `api.py` | Thin endpoints. Parse in parsers, cache via `s.cached`, fail with `ApiError`, return JSON-able dicts. Envelope (`{ok,data}/{ok,error}`) is handled for you. |
| Frontend | `web/js/` | Plain scripts, each an IIFE attaching to `window.BV`. Load order lives in `index.html` and matters. No imports, no modules. |
| Tabs | `web/js/tabs/` | `BV.tabs.push({id, label, render(view, toolbar, params)})`. Render runs fresh on an emptied slot each route. |

Cross-layer rules:

- JS never parses robot files; Python never renders HTML.
- Shared state lives **only** in `BV.state` (manifest, compare, settings,
  pub/sub). Per-tab memory: `BV.tabState(id)` — cleared per backup.
- The compare feature works through a **trailing `side="a"/"b"` parameter**
  on endpoints. Add new parameters *before* `side`, never after it, and
  never reorder — callers pass it positionally.
- Tab availability is data-driven: add your files to `TAB_REQUIREMENTS` in
  `parsers/__init__.py`; the tab lights up only when the backup has them.

## Composition — the core habit

Screens are assembled from small shared primitives in `web/js/components/`:
`BV.pill`, `BV.segmented`, `BV.card`, `BV.kv`, `BV.table` (static),
`BV.VTable` (virtualized: sort/resize/keys/persistence), `BV.MultiTable`,
`BV.checklist` (shift-ranges), `BV.collapsible`, `BV.menu`, `BV.modal`,
`BV.frameCard`, `BV.libTree`, `BV.dragReorder`, `BV.dcsDetail`,
`BV.proj3d`, `BV.persistScroll`, `BV.vsToggle` patterns.

The decision rule, in order:

1. **A primitive already does it** → use it.
2. **A primitive almost does it** → extend the primitive (an option, a
   callback), so every existing caller benefits. Never copy-paste-and-tweak
   a component into a private variant.
3. **It's genuinely new and will be used once** → keep it local to the tab.
4. **The same shape appears a third time** → promote it into a primitive.

This is why bugs stay sectioned (fix the primitive once, every screen
heals) and why features spread for free (add sorting to `VTable`, every
table gains it). A change that duplicates an existing behavior in new code
is wrong even if it works.

The same habit applies in Python: one parser per file format, shared
helpers promoted into `parsers/common.py` / `va.py`-style engines
(`record_tree` powers sysvars, KAREL vars, *and* MH valves — that's the
model).

## Honesty rules — the trust contract

- **Backups are read-only evidence.** Nothing in the app writes into a
  backup folder — with exactly one ruled exception, and it stays one: a
  Matrox re-run whose `da/` tree is unchanged folds its new photos into the
  snapshot they match instead of stacking a 400-file near-twin beside it
  (`mtxbackup._settle`). It only ever ADDS files the camera itself produced,
  never rewrites or removes one, keeps the snapshot's original `taken` and
  records the visit as `updated` + `topups`, and runs only after this pull
  has already landed as a complete snapshot of its own. Nothing else may
  write into a backup folder; a second exception needs the same ruling.
- **Edited copies are not backups.** The edit workspace's saves (its edit
  history, `edits.py`) land under a robot's reserved `_edits/<date>/<time>/`:
  NEW folders beside its backups, never inside one, written `.__part` with the
  `edit.json` marker last, immutable once written, each layered on exactly one
  dated backup. They live in a robot's `edits[]`, never `backups[]` — nothing
  that decides latest, staleness, retention, the health scan or the backup
  export may read one — every screen showing one says "edited", and the backup
  a copy is layered on is protected from cleanup.
- **Files are law.** The folder tree is the source of truth; sidecar JSON
  (`robot.json`, `backup.json`) carries identity + config only, never
  claims that contradict what's on disk. Presence = existence. A backup is
  only "complete" when its marker was written LAST (a job that dies mid-way
  must never look finished).
- **Parse what you can prove.** Map a raw value to a meaning only when it's
  been verified against a real controller/pendant. Unverified → show `?`
  plus the raw value. (The DCS `$MODE` map ships only the two values we
  ground-truthed; everything else says so.)
- **Diffs are two labeled columns** with `non-existent` for a missing side.
  Never a one-sided diff row.
- **Flag, never auto-fix.** The app points at problems; humans change
  robots.
- Empty/disabled entries are hidden by default but honestly listed behind a
  "show empty/disabled" toggle — never silently dropped.

## The plant-identifier firewall

The repo is public. **Nothing that identifies a real plant ever gets
committed**: no real robot or line names, plant names, IP addresses,
F-numbers, or real backup-tree paths — not in code, comments, tests,
fixtures, or commit messages.

- Fixture IPs come from TEST-NET (`192.0.2.x`). Fixture robots use fake
  families (`RB…`, `RC…` — e.g. `RB010R01B01`). Plants are
  `FakePlant`/`YourPlant`. **Before inventing a family prefix, check it is not
  in `robots.json` (untracked) — some obvious-looking two-letter prefixes are
  real lines, so never pick one from memory; `RB`/`RC` are known-safe.**
- Probes/tools that need the real tree stay untracked via
  `.git/info/exclude`. `SampleBackup/`, `robots.json`, and anything with
  live hardware references never enter git.
- **Before every push: grep the outgoing diff** for IP patterns and
  robot-name shapes and eyeball every hit.
- Passwords are prompted per run and held in memory only — never persisted,
  never logged.

## Gentle with live equipment

Discovery and backup touch production robots. Be conservative: throttled,
one connection at a time, timeouts everywhere, no retry storms. The viewer
never writes to a controller — write-back is a future, separately-gated,
human-in-the-loop tier, and it lands last.

## UI conventions

- **Theme through CSS variables only** (`--accent`, `--bg`, `--bg2`,
  `--edge`, `--sub`, `--ok/--warn/--error`, …). Never hardcode a color —
  derive from the variables (zone colors hue-rotate `--accent`, so all 28
  themes keep their character).
- Labels lowercase; status shown as pills (`ok-soft` / `warn` / `err`).
- **Feature surfaces vanish when unusable; evidence never does.** A screen
  this backup can't have, a lens with zero cameras behind it, an action with
  nothing to act on — gone entirely, not greyed (no data → no display). But
  anything that says something ABOUT a backup's contents is evidence and
  stays honestly visible: empty/disabled entries listed behind the
  show-empty toggle, and compare always shows a side's absence
  (`non-existent`) — there, the absence IS the finding.
- **Least input, most info.** A view scrolls only when it truly overflows —
  phantom scrollbars are bugs. Two-pane screens give each pane its own
  scroll. Every tab restores exactly how you left it (scroll, sort, folds,
  selection) — new UI wires `BV.tabState` / `BV.persistScroll` / VTable
  `stateKey` from day one.
- Keyboard reachable: digit keys switch tabs, `/` focuses the filter,
  `j/k` move, `esc` backs out. New screens respect the existing map in
  `keys.js`.

## Testing — the definition of done

### Verifying the app — the commands

```powershell
python -m pytest tests                            # unit only, ~1.5 min — the default
python -m pytest tests -m probe                   # the probes, ~6.5 min
python -m pytest tests -m "probe or not probe"    # EVERYTHING, ~8 min
```

The last one is **the** verify command: it boots the real app once per probe
in a hidden WebView2 and asserts on real DOM. Spelled that way rather than `-m ""`
because PowerShell drops an empty argument before pytest ever sees it. The
default stays fast on purpose — a suite slow enough to stop being run is worse
than one that skips its slowest part.

- Parsers get **pytest** with synthetic fixtures that mirror real file
  shapes (self-contained, committed, identifier-clean).
- UI gets the **hidden-window probe** pattern: boot pywebview hidden,
  drive it with `evaluate_js`, assert on real DOM. Probes that point at
  real backups stay out of the repo. New probes go in `tests/`, take their
  preamble from `tests/probeutil.py` (`isolate()` **before** any
  `backupviewer` import), and get added to the list in `tests/test_probes.py`
  — a probe nothing runs rots silently, which is how three of them broke.
- **Never add a tracked `tests/conftest.py`.** The excluded one holds the
  private `SampleBackup` fixtures; a tracked file of that name collides with
  it. That is why `pythonpath` lives in `pyproject.toml`.
- **Private fixtures fail loud, never silent.** Every private-tree fixture
  goes through `tests/fixtureutil.py`: on a machine that should hold the tree
  (the excluded conftest exists), a missing pin is an **error**; a clean clone
  skips and *says so* (`test_fixture_gate` reports "0 backup roots present").
  `BV_REQUIRE_SAMPLE=1/0` overrides either way. When the sample tree moves,
  re-pin the conftest and re-baseline — 74 tests once skipped green for ten
  days because absence looked like success.
- A feature is not done until it has run against a **real backup** and the
  numbers were checked against what the pendant/file actually says.
- Probe environment quirks your code must survive: no `requestAnimationFrame`,
  no native scroll events, pointer capture can fail (wrap in try/catch).
- **Assert the invariant, not the incidental number.** A check frozen to a
  count drifts into a lie the day the code grows — `fx_menu_items` compares
  against `BV.bgfx.EFFECTS.length` because "the menu lists every effect" is
  the actual rule. Keep a literal only where the literal *is* the point (a
  did-we-lose-one anchor), and say so in a comment.

## Windows / WebView2 gotchas (paid for already)

- Persist settings via `set_setting` (→ `%APPDATA%`), **never**
  `localStorage` (private mode wipes it).
- No transforms/zoom on the body — the page-zoom era is over (v0.98 split
  text size / chrome scale into plain font-size knobs). `BV.menu` appends to
  `<html>` with plain fixed coords; reintroducing a body transform breaks
  every `getBoundingClientRect` popup again.
- Sizes in content CSS are rem/em, **never px** — px shells freeze while rem
  content grows with the text-size setting (the mh-valves crush). Grid tracks
  use `minmax(min(NNrem, 100%), 1fr)`. Values in a label/value row must never
  char-split: `overflow-wrap: break-word` (floors at the longest word), not
  `word-break: break-word` (floors at one glyph); short compound values are
  NBSP-joined (the `\u00A0` escape in source, never the invisible literal)
  so the label wraps instead.
- **The web Fullscreen API is a silent no-op here.** WebView2 grants
  `requestFullscreen()` — no exception, `document.fullscreenElement` gets set,
  `fullscreenEnabled` is true — but it only stretches the element inside the
  same window; the host window never moves. Any overlay that is already
  `inset:0` therefore changes by exactly nothing. Fullscreen belongs to the
  window: go through `BV.fullscreen` (→ `api.toggle_fullscreen` →
  pywebview `toggle_fullscreen`), and don't read `document.fullscreenElement`
  to decide what `esc` does.
- Never write a literal-NUL escape through a tool/JSON layer — build NULs
  programmatically (`String.fromCharCode(0)`, `bytes([0])`).
- A stray `*/` inside a JS block comment silently kills the whole file (the
  tab just vanishes).
- Robot files are `cp1252`, mixed line endings, sometimes masked
  (`********`) values — parsers tolerate all of it.

## Process

- **Check [ROADMAP.md](ROADMAP.md) before starting a feature** — it says
  what's decided, what's in progress, and which questions are still open.
  Claim a lane before building in it; two half-built versions of the same
  thing is the expensive kind of fun.
- **Docs track code.** A change that alters what a file *does* — its
  behavior, contract, invariants, or any fact a subsystem doc asserts —
  updates the doc that `Covers:` it in the **same slice**
  (`python tools/doc_coverage.py` maps a file to its owning doc), and
  re-anchors that doc's header commit when the pass is substantive. Pure
  renames/refactors/typos owe no doc edit, and line-number cites are
  *expected* to drift — the anchor commit, not the line, is the reference.
  `doc_coverage.py --check` catches only structural drift (a doc naming a
  file that no longer exists); a fact gone quietly stale is caught only by
  this habit and each doc's closing "what this pass could not verify". A file
  no doc covers yet still owes its `INVENTORY.md` row
  (`tools/update_inventory.py` keeps the counts honest).
- **Small slices.** One coherent change per commit; the message says what
  and why, lowercase, like the existing history.
- Don't rename, move, or reformat files you aren't functionally changing —
  diff noise buries real changes.
- Prefer deleting code to adding it; prefer extending to duplicating;
  prefer the ASCII file that already exists to inventing new I/O.
- If the right implementation seems to require reworking something that
  already exists, stop and align first — agreeing on the seam beforehand is
  cheaper than reworking twice.
- Run before calling anything done:
  `python -m pytest tests -m "probe or not probe"` (see **Verifying the app**),
  and the identifier/NUL sweep if you're committing. Sweep the **commit
  message** too, and print the term count — a sweep whose term set came out
  empty passes everything.

## Quick reference — before you build X

| You need | Use |
|---|---|
| a table | `BV.table` (small/static) or `BV.VTable` (big/virtualized) |
| status chips | `BV.pill(text, variant)` |
| a mode switch / filter row | `BV.segmented` |
| collapsible anything | `BV.collapsible` (direct-child CSS rule for nesting) |
| a checkbox list with ranges | `BV.checklist` |
| a popup menu / picker | `BV.menu(anchor, items)` |
| a dialog | `BV.modal(title, body)` |
| key/value blocks | `BV.kv` / `BV.dcsDetail` (pendant-style) |
| frames/positions card | `BV.frameCard` |
| the library tree | `BV.libTree` |
| 3D/2D projection math | `BV.proj3d` |
| remembering UI state | `BV.tabState` / `BV.persistScroll` / VTable `stateKey` |
| a program's point references (`P[n:comment]`) | `BV.tpPoints` (live, in the editor) / `ls_edit.apply_point_map` (the export's `/POS`) |
| keeping edited programs | the edit history — `ws_record` → `edits.py` (never a backup, see the trust contract) |
| a new file format | a pure parser in `parsers/` + a thin endpoint + `TAB_REQUIREMENTS` |
