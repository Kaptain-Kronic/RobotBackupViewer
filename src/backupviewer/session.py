"""BackupSession: one opened backup folder.

- Recursive, case-insensitive index. MD backups are flat, but "maintenance
  data" backups are hierarchical (mnt_data/md_ls/*.ls programs, mnt_data/mdb/
  summary.dg + alarm reports, dlog/, rsch/, _backup_/).
- self.files is keyed by UPPER posix relpath; self.by_name resolves a bare
  basename to the best copy when duplicates exist across subfolders
  (shallowest path wins, then the mdb/ controller-dump dir, then alphabetic).
- .LS files are classified by content, not name: TP programs start with
  '/PROG'; report dumps (ERRALL.LS, LOGBOOK.LS, ...) start with
  '<NAME>.LS   Robot Name <host> <date>'.
- Nothing heavy is parsed at open; each tab's data is built lazily on first
  request and cached for the life of the session (per-key locks so two
  concurrent JS calls parse once).
- An EDIT SET (edits.py) opens as its base backup with the set's programs
  swapped in: the index walks the base, then every carried program shadows
  each base file of the same name. The manifest says so (`edit`), so no
  screen can present an edited copy as a pulled backup.
"""
from __future__ import annotations

import logging
import os
import re
import threading
from collections import defaultdict
from pathlib import Path
from typing import Callable

from . import edits
from .ftpbackup import long_path
from .parsers import TAB_REQUIREMENTS, cvx_image, cvx_models, cvx_program
from .parsers.common import read_text

log = logging.getLogger(__name__)

_REPORT_HEADER = re.compile(r"^(\S+)\s+Robot Name\s+(\S+)\s*(.*)$")
_KAREL_HEADER = re.compile(r"^\[([^\]]+)\]")

MAX_SCAN_FILES = 20_000  # guard against opening C:\ by accident
_BINARY_PROGRAM_EXTS = (".TP", ".PC", ".MR")
_IMAGE_EXTS = (".JPG", ".JPEG", ".PNG", ".BMP")

# signatures that mark a folder as a FANUC backup root (used by the bulk-add
# walker - kept in sync with _detect_type's markers)
_BACKUP_MARKER_DIRS = {"mnt_data", "md_ls", "mdb"}
_BACKUP_FILE_EXTS = (".LS", ".VA", ".TP", ".PC", ".MR", ".DG", ".SV", ".IO", ".DT")
# camera backups hold none of the FANUC file types. A hand-dropped export is
# marked by its content dir: cv-x/ (Keyence - a distinctive name) or the Matrox
# da/ + Documents/ PAIR. da/ ALONE is too common a folder name (a source tree, a
# "DA" initials folder) to claim as a backup. The app's own camera snapshots
# also carry backup.json and a CAM<n>/ wrapper, so they're recognised regardless.
_KEYENCE_MARKER_DIR = "cv-x"
# a CV-X simulator workspace: workspace.xml AND SD1/ together (either alone is too
# ordinary a name to claim). Covers both the simulator's own saves and our pulls.
_KEYENCE_WS_FILE = "workspace.xml"
_KEYENCE_WS_DIR = "sd1"
_MTX_MARKER_DIRS = {"da", "documents"}
_CAM_DIR_RE = re.compile(r"^CAM\d+$", re.IGNORECASE)


def looks_like_backup(d: Path) -> bool:
    """Conservative, NON-recursive test: does this folder directly look like a
    backup root? True when it holds any FANUC backup file (.LS/.VA/.TP/.DG/...),
    a maintenance-data marker subfolder (mnt_data/md_ls/mdb), the app's own
    snapshot sidecar (backup.json - the reliable marker for ANY app-taken backup,
    robot or camera), a Keyence cv-x/ tree, a CV-X simulator workspace
    (workspace.xml + SD1/), a CAM<n>/ wrapper, or a Matrox da/+Documents/ export.
    Deliberately strict - da/ alone is NOT enough - so the scan never mistakes an
    ordinary folder for a backup."""
    dirs = set()
    files = set()
    try:
        for p in d.iterdir():
            try:
                if p.is_dir():
                    n = p.name.lower()
                    if n in _BACKUP_MARKER_DIRS or n == _KEYENCE_MARKER_DIR:
                        return True
                    if _CAM_DIR_RE.match(p.name):
                        return True
                    dirs.add(n)
                elif p.name.lower() == "backup.json":
                    return True
                elif p.suffix.upper() in _BACKUP_FILE_EXTS:
                    return True
                else:
                    files.add(p.name.lower())
            except OSError:
                continue
    except OSError:
        return False
    if _KEYENCE_WS_FILE in files and _KEYENCE_WS_DIR in dirs:
        return True                      # a CV-X simulator workspace
    return _MTX_MARKER_DIRS <= dirs      # da/ AND Documents/ together = a Matrox export


def _entry_is_dir(e) -> bool:
    """DirEntry.is_dir with OSError folded to False — the same answer
    Path.is_dir gives for an unstat-able entry."""
    try:
        return e.is_dir()
    except OSError:
        return False


def find_backup_roots(parent: Path, max_depth: int = 7, cap: int = 5000,
                      stats: dict | None = None, on_root=None,
                      edit_dirs: list | None = None) -> list[Path]:
    """Every backup root at or beneath `parent`. A folder that looks_like_backup
    is a root and is NOT descended into (its dated <date>/<time> subfolders are
    snapshots of the same backup, not separate ones). Handles a per-line Latest/
    mirror (each child is a root), a LINE/ROBOT/<date>/<time> tree (the time
    folder is the root), and a flat folder of backups. Bounded by depth + count;
    when a bound trips, stats["truncated"] is set so callers can SAY SO instead
    of silently listing a partial library (each dated snapshot counts as one
    root, so a plant-scale tree runs to thousands). `on_root(count)`, when
    given, is called as roots are found (feeds the library-scan progress).

    A robot's reserved `_edits` folder is never descended - an edited copy is
    not a backup (edits.py). `edit_dirs`, when given, collects every `_edits`
    folder passed over: the library scan's zero-cost way to learn which robots
    carry an edit history. An edit set handed in AS `parent` is no root
    either (a dropped one must not import as a backup)."""
    parent = Path(parent)
    if not parent.is_dir():
        return []
    if looks_like_backup(parent):
        return [] if edits.is_edit_set(parent) else [parent]
    roots: list[Path] = []
    stack = [(parent, 0)]
    while stack and len(roots) < cap:
        d, depth = stack.pop()
        try:
            # scandir, not iterdir + is_dir: the dir bit comes with the listing,
            # saving a stat per entry (thousands of them on a plant-scale tree)
            with os.scandir(d) as it:
                children = sorted(Path(e.path) for e in it if _entry_is_dir(e))
        except OSError:
            continue
        for c in children:
            if len(roots) >= cap:
                break
            if c.name.endswith((".__part", ".__tmp")) or c.name.lower() == "_staged":
                continue    # move residue / cleanup staging area (also guards the cap)
            if c.name.lower() == edits.EDITS_NAME:
                if edit_dirs is not None:
                    edit_dirs.append(c)
                continue    # edited copies: never backups (edits.py)
            if looks_like_backup(c):
                roots.append(c)
                if on_root:
                    on_root(len(roots))
            elif depth + 1 < max_depth:
                stack.append((c, depth + 1))
    if len(roots) >= cap:
        log.warning("find_backup_roots hit cap=%d under %s", cap, parent)
        if stats is not None:
            stats["truncated"] = True
    return sorted(roots)


class BackupSession:
    def __init__(self, root: Path):
        self.root = Path(root)
        # The index walks the \\?\ extended-length form of the root: a deep
        # library root + a Matrox SavedImages filename passes 260 chars easily,
        # and with the OS long-path policy off (the Windows default) is_file()
        # on such a path is a failed stat = False - the backup writer has
        # landed those files via \\?\ since v0.99h, but this walk silently
        # dropped them from the index (photos tab: "no photos" with the photos
        # right there on disk). abspath first: \\?\ paths skip Win32
        # normalization, so any ../ must be resolved before prefixing.
        # self.root stays as given - it is the display path (manifest) and the
        # compare cache key; every Path the session hands out carries the
        # prefix, so downstream stat/open work at any depth.
        own = Path(long_path(os.path.abspath(self.root)))
        if not own.is_dir():
            raise NotADirectoryError(str(root))

        # An edit set indexes its BASE backup, then layers its programs over
        # it (see _layer_edit). A set whose base is gone indexes its own
        # programs alone - the manifest's edit.base_missing says so.
        self.edit = edits.info(self.root)
        self.edited_names: set[str] = set()          # UPPER basenames the set carries
        self._rel_override: dict[str, str] = {}      # str(path) -> rel for layered files
        base = None
        if self.edit is not None and not self.edit["base_missing"]:
            base = Path(long_path(os.path.abspath(self.edit["base"])))
        self._walk_root = base if base is not None else own

        self.files: dict[str, Path] = {}             # UPPER posix relpath -> Path
        self.by_name: dict[str, list[Path]] = {}     # UPPER basename -> priority-sorted
        self.truncated_scan = False
        if self.edit is None or base is not None:
            for p in sorted(self._walk_root.rglob("*")):
                if not p.is_file():
                    continue
                if len(self.files) >= MAX_SCAN_FILES:
                    self.truncated_scan = True
                    log.warning("scan capped at %d files under %s", MAX_SCAN_FILES, self.root)
                    break
                self.files[p.relative_to(self._walk_root).as_posix().upper()] = p
                self.by_name.setdefault(p.name.upper(), []).append(p)
        for lst in self.by_name.values():
            lst.sort(key=self._priority)
        # what KIND of backup this is belongs to the base: a program swapped
        # in must never change it (shadowing a dump folder's only listing
        # would otherwise demote "maintenance data" to "MD")
        self._md_marked = self._has_md_markers()
        if self.edit is not None:
            self._layer_edit(own)

        self._cache: dict[str, object] = {}
        self._locks: defaultdict[str, threading.Lock] = defaultdict(threading.Lock)
        self._classify_ls()
        self._classify_karel()
        self.backup_type = self._detect_type()

    def _priority(self, p: Path) -> tuple:
        rel = p.relative_to(self._walk_root)
        return (
            len(rel.parts),                                # shallowest first
            0 if p.parent.name.lower() == "mdb" else 1,    # controller dump dir next
            rel.as_posix().upper(),                        # deterministic tiebreak
        )

    def _layer_edit(self, own: Path) -> None:
        """Swap an edit set's programs in: each carried file REPLACES every
        base file of the same name, wherever the base lists it (md_ls/, mdb/,
        the root) - a controller knows a program by its name, so a second,
        stale copy left visible in a subfolder would be a second answer to
        "what is MAIN". A carried file's rel is its bare name."""
        for key, p in edits.layer_files(own).items():
            for old in self.by_name.pop(key, []):
                self.files.pop(self.rel(old).upper(), None)
            self.by_name[key] = [p]
            self.files[p.name.upper()] = p
            self._rel_override[str(p)] = p.name
            self.edited_names.add(key)

    # -- file access ------------------------------------------------------

    def find(self, name: str) -> Path | None:
        key = name.replace("\\", "/").upper()
        if "/" in key:
            return self.files.get(key)
        hits = self.by_name.get(key)
        return hits[0] if hits else None

    def rel(self, p: Path) -> str:
        o = self._rel_override.get(str(p))
        if o is not None:
            return o
        return p.relative_to(self._walk_root).as_posix()

    def text(self, name: str) -> str | None:
        p = self.find(name)
        return read_text(p) if p else None

    def va_files(self) -> list[tuple[str, Path]]:
        """(basename, best-copy path) for every .VA in the backup - SYSTEM.VA
        first, then alphabetical. This is the scan set for the system-variable
        browser, which merges [*SYSTEM*] records out of ALL of them (they are
        scattered across ~two dozen SY*.VA chunks, not just SYSTEM.VA)."""
        out = [(n, ps[0]) for n, ps in self.by_name.items() if n.endswith(".VA")]
        out.sort(key=lambda np: (np[0] != "SYSTEM.VA", np[0]))
        return out

    def cached(self, key: str, builder: Callable[[], object]):
        if key in self._cache:
            return self._cache[key]
        with self._locks[key]:
            if key not in self._cache:
                self._cache[key] = builder()
        return self._cache[key]

    # -- .LS classification -------------------------------------------------

    def _classify_ls(self) -> None:
        """Classify the best copy of each .LS basename (duplicates across
        subfolders are snapshots of the same report - listing both would
        double every alarm file)."""
        self.program_files: list[Path] = []
        self.report_files: list[Path] = []
        self.robot_name = ""
        for name, paths in self.by_name.items():
            if not name.endswith(".LS"):
                continue
            p = paths[0]
            try:
                with open(p, "rb") as f:
                    head = f.read(120).decode("cp1252", errors="replace")
            except OSError:
                continue
            if head.startswith("/PROG"):
                self.program_files.append(p)
            else:
                m = _REPORT_HEADER.match(head.splitlines()[0] if head else "")
                if m:
                    self.report_files.append(p)
                    if not self.robot_name:
                        self.robot_name = m.group(2)

    def _classify_karel(self) -> None:
        """KAREL programs: stored as <stem>.VR (binary, called .PC on the
        pendant) with a <stem>.VA text twin holding the program's variables.
        A .VA is a KAREL program's vars when it has a same-stem .VR twin AND
        its first record's section == the stem (excludes shared dumps like
        NUMREG.VA [*NUMREG*] or FRAMEVAR.VA [TPFDEF])."""
        self.karel_programs: dict[str, dict] = {}  # STEM(upper) -> {stem, va, vr}
        for name, paths in self.by_name.items():
            if not name.endswith(".VA"):
                continue
            stem = name[:-3]
            vr = self.by_name.get(stem + ".VR")
            if not vr:
                continue
            va = paths[0]
            try:
                with open(va, "rb") as f:
                    head = f.read(160).decode("cp1252", errors="replace")
            except OSError:
                continue
            m = _KAREL_HEADER.match(head)
            if m and m.group(1).upper() == stem:
                self.karel_programs[stem] = {"stem": va.stem, "va": va, "vr": vr[0]}

    def alarm_files(self) -> list[Path]:
        return sorted(
            (p for p in self.report_files if p.name.upper().startswith("ERR")),
            key=lambda p: p.name.upper(),
        )

    def has_binary_programs(self) -> bool:
        return any(n.endswith(_BINARY_PROGRAM_EXTS) for n in self.by_name)

    # -- matrox camera --------------------------------------------------------

    def saved_image_files(self) -> list[Path]:
        """Every runtime inspection image (jpg/png/…) sitting under a
        SavedImages/ path - the Matrox camera's saved photos. Kept narrow (a
        SavedImages ancestor) so a robot backup or a UI logo never lights up the
        photos tab."""
        out = []
        for key, p in self.files.items():
            if "SAVEDIMAGES/" in key and key.endswith(_IMAGE_EXTS):
                out.append(p)
        return out

    def has_photos(self) -> bool:
        return bool(self.saved_image_files()) or bool(self.cvx_image_files())

    # -- keyence camera -------------------------------------------------------

    def cvx_image_files(self) -> list[Path]:
        """Every readable CV-X image in the camera's `cv-x/setting/` tree: the
        taught masters, and captured triggers when a tech had image logging on.

        The header is checked, not just the extension - a name is not evidence
        that a file is an image, and this is what decides whether the photos tab
        appears. Cheap: a real CV-X carries a handful of these, 64 bytes each."""
        def build():
            out = []
            for key, p in self.files.items():
                parts = key.split("/")
                if "CV-X" not in parts[:-1] or not key.endswith(".BMP"):
                    continue
                try:
                    with open(p, "rb") as fh:      # indexed paths are already \\?\
                        head = fh.read(64)
                except OSError:
                    continue
                if cvx_image.header_kind(head):
                    out.append(p)
            return out

        return self.cached("cvx_images", build)

    def cvx_program_files(self) -> list[tuple[str, Path]]:
        """Every CV-X inspection program (`setting/<NNN>/inspect.dat`) whose
        first bytes prove the container, as (rel, path) in program order.

        The program number is the folder the file sits in, which is how the
        camera itself numbers them; the name only claims, the magic proves."""
        def build():
            out = []
            for key in sorted(self.files):
                if not key.endswith("/INSPECT.DAT"):
                    continue
                parts = key.split("/")
                if "CV-X" not in parts[:-1]:
                    continue
                p = self.files[key]
                try:
                    with open(p, "rb") as fh:      # indexed paths carry the prefix
                        head = fh.read(8)
                except OSError:
                    continue
                if cvx_program.is_program(head):
                    out.append((self.rel(p), p))
            return out
        return self.cached("cvx_programs", build)

    def cvx_model_files(self) -> list[tuple[str, Path]]:
        """Every vouched CV-X 3D-model container in the camera's `cv-x/` tree,
        as (rel, path) pairs in index order: part CAD (TDC), workspace models
        (WSM), gripper (HND), templates (TDM), robot model (RMD), hand-eye
        calibration (CLB), screen layouts (LYT).

        Mirrors cvx_image_files: the filename only CLAIMS a model family
        (cvx_models.classify), the first bytes must prove a container header
        before the file counts - this is what decides whether the 3D tab
        appears. Cheap: a real camera carries a few dozen of these, 64 bytes
        read from each."""
        def build():
            out = []
            for key in sorted(self.files):
                parts = key.split("/")
                if "CV-X" not in parts[:-1] or not key.endswith((".TBD", ".DAT")):
                    continue
                if not cvx_models.classify(key):
                    continue
                p = self.files[key]
                try:
                    with open(p, "rb") as fh:      # indexed paths are already \\?\
                        head = fh.read(64)
                except OSError:
                    continue
                if cvx_models.header_kind(head):
                    out.append((self.rel(p), p))
            return out

        return self.cached("cvx_models", build)

    def _is_keyence(self) -> bool:
        """A Keyence CV-X backup: the camera's `cv-x/` tree (setting/, box/)."""
        for key in self.files:
            if "CV-X" in key.split("/")[:-1]:
                return True
        return False

    def _is_matrox(self) -> bool:
        """A Matrox Design Assistant camera backup: a `da/` project folder, saved
        images, or the DA marker paths. (A camera carries no FANUC program/report
        files, so the FANUC branches below never fire on one.)"""
        for key in self.files:
            parts = key.split("/")
            if "DA" in parts[:-1]:                     # a 'da' folder in the path
                return True
            if "SAVEDIMAGES" in parts:
                return True
            if "MATROX DESIGN ASSISTANT" in key or ".MATROX_IMAGING" in key:
                return True
        return False

    # -- backup type ----------------------------------------------------------

    def _has_md_markers(self) -> bool:
        """A maintenance-data dump: the backup root itself, or any folder in
        the index, is one of the dump dirs. Judged on the walked tree (for an
        edited copy, its base) before any program is layered in."""
        markers = {"mnt_data", "md_ls", "mdb"}
        return self._walk_root.name.lower() in markers or any(
            part.lower() in markers
            for key in self.files
            for part in key.split("/")[:-1]
        )

    def _detect_type(self) -> str:
        if self._is_keyence():
            return "keyence camera"
        if self._is_matrox():
            return "matrox camera"
        if self._md_marked:
            return "maintenance data"
        if self.program_files:
            return "MD"
        if self.has_binary_programs():
            return "all of the above"
        return "unknown"

    # -- manifest -----------------------------------------------------------

    def _tab_need(self, need: str) -> bool:
        """One TAB_REQUIREMENTS item: a plain name is an index lookup, the
        "*"-prefixed specials ask the session. A tab lights when ANY of its
        items is met, so each item is judged on its own."""
        if need == "*programs":
            return bool(self.program_files) or self.has_binary_programs()
        if need == "*alarms":
            return bool(self.alarm_files())
        if need == "*photos":
            return self.has_photos()
        if need == "*camera":
            return self.backup_type.endswith("camera")
        if need == "*cvxlogic":
            # the logic tab reads inspection programs; only a Keyence camera
            # has them, and the magic must vouch before the tab appears
            return self._is_keyence() and bool(self.cvx_program_files())
        if need == "*cvx3d":
            # gated on _is_keyence so a robot backup never pays the model
            # scan just to decide view3d (its DCS files already decided it)
            return self._is_keyence() and any(
                cvx_models.classify(rel) for rel, _p in self.cvx_model_files())
        return self.find(need) is not None

    def manifest(self) -> dict:
        f_number = ""
        summary = self.find("SUMMARY.DG")
        if summary:
            try:
                with open(summary, "rb") as f:
                    head = f.read(400).decode("cp1252", errors="replace")
                m = re.search(r"F Number:\s*(\S+)", head)
                if m:
                    f_number = m.group(1)
            except OSError:
                pass

        tabs = {}
        for tab, needs in TAB_REQUIREMENTS.items():
            tabs[tab] = not needs or any(self._tab_need(n) for n in needs)

        try:
            root_key = str(Path(self.root).resolve())
        except OSError:
            root_key = str(self.root)

        return {
            "path": str(self.root),
            # the RESOLVED root. `path` is the session id and must stay exactly
            # as the caller spelled it, but that spelling varies (an 8.3 short
            # name, a mapped drive), so anything that has to recognise "the same
            # backup reached another way" - the edit workspace keys on it - needs
            # a canonical form or the same robot shows up twice.
            "root_key": root_key,
            "name": self.root.name,
            "file_count": len(self.files),
            "robot_name": self.robot_name,
            "f_number": f_number,
            "backup_type": self.backup_type,
            "truncated_scan": self.truncated_scan,
            "tabs": tabs,
            # magnet end-effector: detected by its MAG*.PC KAREL programs (cheap,
            # gates the overview/mhvalves magnet sections; full config via get_magnet)
            "magnet": any(stem.startswith("MAG") for stem in self.karel_programs),
            # an edited copy, never a pulled backup: every screen that shows
            # this session reads this to say so (None for a real backup)
            "edit": self.edit,
        }
