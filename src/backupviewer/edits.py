"""Edit sets and workspace imports: where edited programs live once they leave
the editor's memory.

EDIT SETS
---------
An edit set is the edit workspace's saved work for one robot, kept in the
library beside that robot's backups:

    <robot>/_edits/<YYYY_MM_DD>/<HH_MM_SS>/
        MAIN.LS  PICK.LS  ...    complete edited programs, flat - exactly the
                                 folder a tech copies to a stick to load them
        edit.json                the marker, written LAST: the backup these
                                 are layered on, when, who, an optional note

Opened in the viewer it is that BASE backup with the carried programs swapped
in: each carried file shadows the base's file of the same name wherever it
sits in the base's tree (a controller knows a program by its name, not by the
dump subfolder it was listed from). Everything else - IO, registers, frames,
reports - is the base backup, untouched.

The trust contract, and why each rule exists:

- An edit set is NEVER a backup. It lives under the reserved `_edits` folder,
  which every backup walker skips (session.find_backup_roots, the library's
  skeleton pass, scan_signature), and it lands in a robot's `edits[]`, never
  in `backups[]` - so latest, staleness, retention, the health scan, the
  backup export and the Latest mirror, which all read backups[], cannot
  mistake one for evidence of what a robot holds.
- It never touches a backup: it is a NEW folder beside them, written under a
  `.__part` name (walkers skip those) with the marker last and then renamed,
  so a crash can only leave residue that nothing reads as finished.
- It is immutable. A later save writes another set; a robot's edit history is
  the list of them.
- It is layered on exactly ONE real dated backup, never on another edit set.
  A save made on top of an earlier set carries that set's programs forward,
  so every set is complete on its own: one folder holds every program that
  differs from its backup, and no missing link can strand a later set.
- A program byte-identical to the base's own copy is dropped at save time: a
  set carries only real differences.
- Files are law. The programs in the folder ARE the set; edit.json only says
  where each came from. A program listed there but missing on disk is not in
  the set; one on disk but unlisted is (its provenance just reads unknown).
  Only .LS listings count - a set carries programs, nothing else.

IMPORTS
-------
Programs brought in from outside the library - a USB stick, a share, a
colleague's folder - are COPIED into the app's own data folder before the
workspace opens them:

    %APPDATA%/BackupViewer/imports/<YYYY_MM_DD>/<HH_MM_SS>[_n]/
        MAIN.LS ...   import.json (where each file came from, and its sha1)

Copying rather than pointing is a correctness rule, not a convenience: the
workspace re-reads a program's pristine bytes to apply the edits at export
time, so a stick that gets pulled - or a file someone changes on it - must
never move the baseline under an open editor. One batch folder per source
folder, so two sticks' MAIN.LS never meet.
"""
from __future__ import annotations

import datetime as _dt
import hashlib
import json
import logging
import os
import re
import shutil
from pathlib import Path

from .ftpbackup import long_path

log = logging.getLogger(__name__)

EDITS_NAME = "_edits"           # reserved folder name inside a robot folder
MARKER = "edit.json"
KIND = "backupviewer-edit"
SCHEMA = 1

IMPORTS_DIR = "imports"         # under settings.app_dir()
IMPORT_MARKER = "import.json"
IMPORT_KIND = "backupviewer-import"

# the library's dated-snapshot shape (library._DATE_RE / _TIME_RE): ERBU-era
# two-digit years are real backups too, so they may be a BASE. Our own writes
# always use four digits.
_DATE_RE = re.compile(r"^(?:\d{4}|\d{2})_\d{2}_\d{2}$")
_TIME_RE = re.compile(r"^\d{2}_\d{2}_\d{2}$")

MAX_IMPORT_FILES = 400          # programs per import - a dropped backup tree is not an import
MAX_IMPORT_BYTES = 8_000_000    # per file: a TP listing is kilobytes, not megabytes
_IMPORT_WALK_DEPTH = 4          # how deep a dropped FOLDER is searched
_MAX_BASE_WALK = 20_000         # same bound the session walk uses
_BINARY_PROGRAM_EXTS = (".tp", ".pc", ".mr", ".vr")


class EditRefused(Exception):
    """A save that cannot become an edit set - the source is not a dated
    library backup, the base is gone, nothing differs. The message is shown
    to the user as-is."""


def _read_json(p: Path) -> dict:
    try:
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _resolve(p) -> Path:
    try:
        return Path(p).resolve()
    except OSError:
        return Path(p)


def _within(p: Path, root: Path) -> bool:
    try:
        p.relative_to(root)
        return True
    except ValueError:
        return False


def _abs_long(p) -> str:
    """A path string safe for writes at any depth (\\\\?\\ on Windows)."""
    return long_path(os.path.abspath(str(p)))


def _is_dated(snap: Path) -> bool:
    return bool(_TIME_RE.match(snap.name) and _DATE_RE.match(snap.parent.name))


def taken_of(snap) -> str:
    """A snapshot's taken stamp: its backup.json's word, else its dated folder
    names (ERBU two-digit years widened so it stays ISO-comparable), else ""."""
    snap = Path(snap)
    t = _read_json(snap / "backup.json").get("taken")
    if t:
        return str(t)
    if _is_dated(snap):
        d = snap.parent.name
        if len(d) == 8:
            d = "20" + d
        return d.replace("_", "-") + "T" + snap.name.replace("_", ":")
    return ""


# -- reading --------------------------------------------------------------------

def read_marker(folder) -> dict | None:
    """The parsed edit.json when `folder` is an edit set, else None. The KIND
    is what makes it one - a stray edit.json from some other tool is not."""
    p = Path(folder) / MARKER
    try:
        if not p.is_file():
            return None
    except OSError:
        return None
    d = _read_json(p)
    return d if d.get("kind") == KIND else None


def is_edit_set(folder) -> bool:
    return read_marker(folder) is not None


def robot_dir_of(edit_dir) -> Path:
    """<robot>/_edits/<date>/<time> -> <robot>."""
    return Path(edit_dir).parent.parent.parent


def in_edits_tree(rel) -> bool:
    """Does this (relative) path pass through a reserved _edits folder?"""
    return any(part.lower() == EDITS_NAME for part in Path(rel).parts)


def base_dir(edit_dir, meta: dict | None = None) -> Path | None:
    """The backup folder a set is layered on - the marker's `base`, relative
    to the robot folder - or None when the marker names nothing usable. A
    `base` that climbs out of the robot folder or into another set is
    refused: a hand-edited marker must not aim the overlay anywhere else."""
    meta = read_marker(edit_dir) if meta is None else meta
    rel = str((meta or {}).get("base") or "").replace("\\", "/").strip("/")
    parts = [x for x in rel.split("/") if x]
    if not parts or ".." in parts or in_edits_tree("/".join(parts)):
        return None
    return robot_dir_of(edit_dir).joinpath(*parts)


def layer_files(edit_dir) -> dict:
    """UPPER file name -> path for every program the set carries: the .LS
    files at its top level. A set is flat by construction; anything else in
    the folder is not part of it."""
    out: dict = {}
    try:
        with os.scandir(edit_dir) as it:
            for de in it:
                if not de.name.lower().endswith(".ls"):
                    continue
                try:
                    if not de.is_file():
                        continue
                except OSError:
                    continue
                out[de.name.upper()] = Path(de.path)
    except OSError:
        pass
    return out


def info(edit_dir) -> dict | None:
    """Everything the UI shows about one edit set, or None when the folder is
    not one: {path, created, note, by, base, base_rel, base_taken,
    base_missing, programs:[{name, from, change}], count}. `programs` are the
    files ON DISK (files are law), joined to the marker's provenance."""
    edit_dir = Path(edit_dir)
    meta = read_marker(edit_dir)
    if meta is None:
        return None
    base = base_dir(edit_dir, meta)
    recs: dict = {}
    for r in meta.get("programs") or []:
        if isinstance(r, dict) and r.get("name"):
            recs[str(r["name"]).upper()] = r
    progs = []
    for key, p in sorted(layer_files(edit_dir).items()):
        r = recs.get(key) or {}
        progs.append({"name": p.name, "from": str(r.get("from") or ""),
                      "change": str(r.get("change") or "unknown")})
    try:
        base_ok = base is not None and base.is_dir()
    except OSError:
        base_ok = False
    return {
        "path": str(edit_dir),
        "created": str(meta.get("created") or "") or taken_of(edit_dir),
        "note": str(meta.get("note") or ""),
        "by": str(meta.get("by") or ""),
        "base": str(base) if base is not None else "",
        "base_rel": str(meta.get("base") or ""),
        "base_taken": str(meta.get("base_taken") or "") or (taken_of(base) if base_ok else ""),
        "base_missing": not base_ok,
        "programs": progs,
        "count": len(progs),
    }


def scan_robot_edits(robot_dir) -> list:
    """Newest-first info() records for every edit set under <robot>/_edits.
    Cheap: one listing per date folder, then one marker read and one listing
    per set. A folder without a marker is not a set (a crashed save only ever
    leaves a .__part folder, which the time-name shape already refuses)."""
    root = Path(robot_dir) / EDITS_NAME
    out: list = []
    try:
        dates = [d for d in root.iterdir() if d.is_dir() and _DATE_RE.match(d.name)]
    except OSError:
        return out
    for d in dates:
        try:
            times = [t for t in d.iterdir() if t.is_dir() and _TIME_RE.match(t.name)]
        except OSError:
            continue
        for t in times:
            rec = info(t)
            if rec is not None:
                out.append(rec)
    out.sort(key=lambda r: r.get("created", ""), reverse=True)
    return out


def member_path(edit_dir, rel: str):
    """Where a workspace path points inside a set's LAYERED view: (path,
    "edit") when the set carries a program of that file name - wherever the
    base lists it, the shadowing rule - else (base/rel, "base"), or
    (None, "base") when the base is gone. Traversal checks are the caller's."""
    r = (rel or "").replace("\\", "/").strip("/")
    parts = [x for x in r.split("/") if x]
    carried = layer_files(edit_dir)
    if parts and parts[-1].upper() in carried:
        return carried[parts[-1].upper()], "edit"
    base = base_dir(edit_dir)
    if base is None or not parts:
        return None, "base"
    try:
        if not base.is_dir():
            return None, "base"
    except OSError:
        return None, "base"
    return base.joinpath(*parts), "base"


# -- saving ---------------------------------------------------------------------

def _dated_twin(mirror: Path) -> Path | None:
    """The dated snapshot a Latest mirror is a copy of: the robot folder's
    snapshot whose taken stamp equals the mirror's. None when the mirror
    cannot say when it was taken, or nothing matches (a stale mirror) - a
    mirror is overwritten by every backup, so anchoring history on IT would
    silently change what the history means."""
    want = _read_json(mirror / "backup.json").get("taken")
    if not want:
        return None
    robot = mirror.parent.parent / mirror.name
    try:
        dates = [d for d in robot.iterdir() if d.is_dir() and _DATE_RE.match(d.name)]
    except OSError:
        return None
    for d in sorted(dates, reverse=True):
        try:
            times = [t for t in d.iterdir() if t.is_dir() and _TIME_RE.match(t.name)]
        except OSError:
            continue
        for t in sorted(times, reverse=True):
            if taken_of(t) == want:
                return t
    return None


def plan_parent(root, lib_root) -> dict:
    """What a new edit set saved from workspace source `root` is layered on:
    {"robot_dir", "base", "base_taken", "carried": {UPPER: Path},
    "carried_meta": {UPPER: marker record}, "from_edit": the robot-relative
    path of the set it continues, or ""}. Raises EditRefused with a
    user-facing reason when `root` cannot anchor one.

    Sources, in order: an edit set (re-anchored on ITS base, its programs
    carried forward - sets never chain), a dated snapshot (the base itself),
    a Latest mirror (mapped to the dated snapshot it copies). Anything else -
    a flat import, a folder outside the library - keeps no history."""
    root = _resolve(root)
    lib = _resolve(lib_root)
    if read_import(root) is not None:
        raise EditRefused("imported from outside the library - it has no robot "
                          "history to join; export it instead")
    if root == lib or not _within(root, lib):
        raise EditRefused("not a library backup - only library robots keep an "
                          "edit history; export it instead")
    carried: dict = {}
    carried_meta: dict = {}
    from_edit = ""
    meta = read_marker(root)
    if meta is not None:
        robot = robot_dir_of(root)
        base = base_dir(root, meta)
        try:
            ok = base is not None and base.is_dir() and _is_dated(base)
        except OSError:
            ok = False
        if not ok:
            raise EditRefused("the backup this edited copy was based on is no longer "
                              "in the library - export it instead")
        carried = layer_files(root)
        for r in meta.get("programs") or []:
            if isinstance(r, dict) and r.get("name"):
                carried_meta[str(r["name"]).upper()] = r
        from_edit = root.relative_to(robot).as_posix()
    elif in_edits_tree(root.relative_to(lib)):
        raise EditRefused("that folder sits in an edit history but is not an edited copy")
    elif _is_dated(root):
        base, robot = root, root.parent.parent
    elif any(part.lower() == "latest" for part in root.relative_to(lib).parts):
        base = _dated_twin(root)
        if base is None:
            raise EditRefused("these programs came from the Latest mirror, which no "
                              "longer matches a dated backup - add them again from "
                              "the robot's history")
        robot = base.parent.parent
    else:
        raise EditRefused("not a dated backup (a flat import) - an edit history "
                          "sits beside dated backups; export it instead")
    if robot == lib or not _within(robot, lib):
        raise EditRefused("that backup does not sit in a robot folder of the library")
    return {"robot_dir": robot, "base": base, "base_taken": taken_of(base),
            "carried": carried, "carried_meta": carried_meta, "from_edit": from_edit}


def _base_programs(base: Path) -> dict:
    """UPPER file name -> the base backup's copy of each .LS, chosen by the
    session's own priority rule (shallowest, then the mdb/ dump dir, then
    alphabetic) - so "the base's MAIN.LS" is the file the viewer shows."""
    walk = Path(_abs_long(base))
    best: dict = {}
    n = 0
    for p in walk.rglob("*"):
        n += 1
        if n > _MAX_BASE_WALK:
            break
        if not p.name.lower().endswith(".ls"):
            continue
        try:
            if not p.is_file():
                continue
        except OSError:
            continue
        rel = p.relative_to(walk)
        k = (len(rel.parts), 0 if p.parent.name.lower() == "mdb" else 1, rel.as_posix().upper())
        cur = best.get(p.name.upper())
        if cur is None or k < cur[0]:
            best[p.name.upper()] = (k, p)
    return {name: v[1] for name, v in best.items()}


def compose(plan: dict, outputs: list) -> list:
    """The files a new set holds: the carried programs, then this save's
    outputs over them (a program edited again replaces its carried copy),
    minus any whose bytes equal the base's own copy - a set carries only real
    differences. Each keeps its provenance record, with `change` set to
    "edited" (the base has a program of that file name) or "added" (a rename,
    a duplicate, a new program). outputs = [(name, bytes, rec)]; returns the
    same shape, sorted by name."""
    merged: dict = {}
    for key, p in (plan.get("carried") or {}).items():
        try:
            data = p.read_bytes()
        except OSError as ex:
            raise EditRefused(f"could not read {p.name} from the edited copy: {ex}")
        merged[key] = (p.name, data, dict((plan.get("carried_meta") or {}).get(key) or {}))
    for name, data, rec in outputs:
        merged[str(name).upper()] = (str(name), data, dict(rec or {}))
    base_progs = _base_programs(Path(plan["base"]))
    out = []
    for key in sorted(merged):
        name, data, rec = merged[key]
        bp = base_progs.get(key)
        if bp is not None:
            try:
                same = bp.read_bytes() == data
            except OSError:
                same = False
            if same:
                continue                    # back to the backup's own bytes
            rec["change"] = "edited"
        else:
            rec["change"] = "added"
        rec["name"] = name
        out.append((name, data, rec))
    return out


def _same_files(have: dict, files: list) -> bool:
    """Is {UPPER: path} byte-for-byte exactly `files`?"""
    if len(have) != len(files):
        return False
    for name, data, _rec in files:
        p = have.get(name.upper())
        if p is None:
            return False
        try:
            if p.read_bytes() != data:
                return False
        except OSError:
            return False
    return True


def already_saved(plan: dict, files: list) -> bool:
    """Would this save only re-write what the history already holds - the set
    it was opened from, or the robot's NEWEST set on the same backup, byte for
    byte? A second save, or an export's autosave of work already saved, must
    not stack an identical twin. (Only the newest set counts: going back to
    an OLDER state is a real change of state and is worth its entry.)"""
    if plan.get("carried") and _same_files(plan["carried"], files):
        return True
    base = _resolve(plan["base"])
    for rec in scan_robot_edits(plan["robot_dir"]):
        if rec.get("base") and _resolve(rec["base"]) == base:
            return _same_files(layer_files(rec["path"]), files)
    return False


def _check_name(name: str) -> None:
    if (not name or name in (".", "..") or "/" in name or "\\" in name
            or not name.lower().endswith(".ls")):
        raise EditRefused(f"not a program file name: {name!r}")


def write_set(plan: dict, files: list, note: str = "", now=None, app: str = "") -> Path:
    """Write a NEW edit set for plan["robot_dir"] holding `files` (from
    compose) and return its folder. Written under a .__part name, every file
    read back and compared, the marker written LAST, then one rename - a
    crash leaves only a .__part folder, which no walker reads as a set. A
    second save inside the same second steps to the next free second, so the
    folder name stays a plain HH_MM_SS like every other snapshot."""
    if not files:
        raise EditRefused("nothing differs from the backup")
    seen: set = set()
    for name, _data, _rec in files:
        _check_name(name)
        if name.upper() in seen:
            raise EditRefused(f"two programs would both be saved as {name}")
        seen.add(name.upper())
    robot = Path(plan["robot_dir"])
    root = robot / EDITS_NAME
    t = (now or _dt.datetime.now()).replace(microsecond=0)
    for _ in range(600):
        final = root / t.strftime("%Y_%m_%d") / t.strftime("%H_%M_%S")
        part = final.with_name(final.name + ".__part")
        if not final.exists() and not part.exists():
            break
        t += _dt.timedelta(seconds=1)
    else:
        raise OSError("no free edit-set folder name")
    made = [d for d in (root, final.parent) if not d.exists()]
    try:
        os.makedirs(_abs_long(part))
        for name, data, _rec in files:
            fp = _abs_long(part / name)
            with open(fp, "wb") as f:
                f.write(data)
            with open(fp, "rb") as f:
                if f.read() != data:
                    raise OSError(f"verify failed writing {name}")
        marker = {
            "kind": KIND, "schema": SCHEMA,
            "created": t.isoformat(timespec="seconds"),
            "base": _resolve(plan["base"]).relative_to(_resolve(robot)).as_posix(),
            "base_taken": plan.get("base_taken", "") or "",
            "note": str(note or "").strip(),
            "by": os.environ.get("USERNAME", "") or "",
            "from_edit": plan.get("from_edit", "") or "",
            "programs": [{k: rec[k] for k in ("name", "from", "change", "source") if rec.get(k)}
                         for _n, _d, rec in files],
            "app": app,
        }
        tmp = _abs_long(part / (MARKER + ".tmp"))
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(marker, f, indent=2)
        os.replace(tmp, _abs_long(part / MARKER))       # the marker lands LAST
        os.replace(_abs_long(part), _abs_long(final))
    except BaseException:
        shutil.rmtree(_abs_long(part), ignore_errors=True)
        for d in reversed(made):                         # date dir first, then _edits
            try:
                os.rmdir(_abs_long(d))
            except OSError:
                pass
        raise
    return final


# -- imports --------------------------------------------------------------------

def read_import(folder) -> dict | None:
    """The parsed import.json when `folder` is an import batch, else None."""
    p = Path(folder) / IMPORT_MARKER
    try:
        if not p.is_file():
            return None
    except OSError:
        return None
    d = _read_json(p)
    return d if d.get("kind") == IMPORT_KIND else None


def _refusal(p: Path) -> str:
    """"" when p is an importable TP listing, else the user-facing reason."""
    ext = p.suffix.lower()
    if ext in _BINARY_PROGRAM_EXTS:
        return "a binary program - only .LS listings open in the editor"
    if ext != ".ls":
        return "not an .LS program"
    try:
        if p.stat().st_size > MAX_IMPORT_BYTES:
            return "too large to be a TP listing"
        with open(p, "rb") as f:
            head = f.read(120)
    except OSError as ex:
        return f"could not read it ({ex.strerror or ex})"
    if not head.decode("cp1252", errors="replace").startswith("/PROG"):
        return "not a TP program (a report or listing without /PROG)"
    return ""


def _gather(paths) -> tuple:
    """(programs, rejected, other, truncated) from picked or dropped paths. A
    FILE that is not a program is reported with its reason; a FOLDER is
    searched a few levels deep and whatever else it holds is only COUNTED -
    a stick carries plenty that is none of the editor's business."""
    progs: list = []
    rejected: list = []
    other = 0
    truncated = False
    seen: set = set()

    def add(p: Path) -> None:
        nonlocal truncated
        key = os.path.normcase(os.path.abspath(str(p)))
        if key in seen:
            return
        seen.add(key)
        if len(progs) >= MAX_IMPORT_FILES:
            truncated = True
            return
        progs.append(p)

    for raw in paths or []:
        s = str(raw or "").strip()
        if not s:
            continue
        p = Path(s)
        try:
            is_file, is_dir = p.is_file(), p.is_dir()
        except OSError:
            is_file = is_dir = False
        if is_file:
            why = _refusal(p)
            if why:
                rejected.append({"path": str(p), "reason": why})
            else:
                add(p)
        elif is_dir:
            stack = [(p, 0)]
            while stack:
                d, depth = stack.pop()
                try:
                    with os.scandir(d) as it:
                        entries = sorted(it, key=lambda e: e.name.upper())
                except OSError:
                    rejected.append({"path": str(d), "reason": "could not open the folder"})
                    continue
                for de in entries:
                    try:
                        if de.is_dir():
                            if depth + 1 < _IMPORT_WALK_DEPTH:
                                stack.append((Path(de.path), depth + 1))
                            continue
                        if not de.is_file():
                            continue
                    except OSError:
                        continue
                    fp = Path(de.path)
                    if _refusal(fp):
                        other += 1
                    else:
                        add(fp)
        else:
            rejected.append({"path": str(p), "reason": "not found (a stick pulled out?)"})
    return progs, rejected, other, truncated


def _sha1(data: bytes) -> str:
    return hashlib.sha1(data).hexdigest()


def import_programs(paths, dest_root, now=None) -> dict:
    """Copy the TP programs among `paths` into dest_root, ONE batch folder per
    source folder, each with an import.json recording where every file came
    from. A batch lands whole or not at all; nothing is written for a pick
    that holds no programs. Returns {"batches": [{"root", "source", "label",
    "files": [{"name", "source", "sha1", "bytes"}]}], "rejected": [{"path",
    "reason"}], "skipped": <other files passed over in folders>,
    "truncated": bool}."""
    progs, rejected, other, truncated = _gather(paths)
    groups: dict = {}
    for p in progs:
        k = os.path.normcase(os.path.abspath(str(p.parent)))
        groups.setdefault(k, (p.parent, []))[1].append(p)
    t = (now or _dt.datetime.now()).replace(microsecond=0)
    day = Path(dest_root) / t.strftime("%Y_%m_%d")
    stem = t.strftime("%H_%M_%S")
    batches: list = []
    n = 0
    for _k in sorted(groups):
        src_dir, files = groups[_k]
        while True:
            n += 1
            bdir = day / (stem if n == 1 else f"{stem}_{n}")
            if not bdir.exists():
                break
        label = src_dir.name or (src_dir.drive or str(src_dir)).rstrip("\\/")
        recs: list = []
        try:
            os.makedirs(_abs_long(bdir))
            for p in sorted(files, key=lambda x: x.name.upper()):
                data = p.read_bytes()
                tmp = _abs_long(bdir / (p.name + ".part"))
                with open(tmp, "wb") as f:
                    f.write(data)
                os.replace(tmp, _abs_long(bdir / p.name))
                recs.append({"name": p.name, "source": str(p),
                             "sha1": _sha1(data), "bytes": len(data)})
            marker = {"kind": IMPORT_KIND, "schema": 1,
                      "created": t.isoformat(timespec="seconds"),
                      "source": str(src_dir), "label": label, "files": recs}
            with open(_abs_long(bdir / IMPORT_MARKER), "w", encoding="utf-8") as f:
                json.dump(marker, f, indent=2)
        except OSError as ex:
            shutil.rmtree(_abs_long(bdir), ignore_errors=True)
            for p in files:
                rejected.append({"path": str(p),
                                 "reason": f"could not copy it ({ex.strerror or ex})"})
            continue
        batches.append({"root": str(bdir), "source": str(src_dir),
                        "label": label, "files": recs})
    return {"batches": batches, "rejected": rejected, "skipped": other,
            "truncated": truncated}
