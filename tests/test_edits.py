"""Edit history (edited copies) + workspace imports - edits.py and its seams.

An edited copy is the workspace's saved work for one robot, kept beside its
backups under <robot>/_edits/<date>/<time>/ and layered over ONE dated backup.
What these tests hold the code to is the trust contract: it is never a backup
(nothing that reads backups[] ever sees one), it never writes into a backup,
it lands whole or not at all, and the viewer shows it as the backup with the
edited programs swapped in - labelled, never passed off as a pull.

Fully synthetic and identifier-clean: RB* fakes under FakePlant, a temp
library, settings isolated to a temp APPDATA.
"""
import json
import os
import threading

import pytest

from backupviewer import edits, library, session, settings
from backupviewer.api import Api


def prog(name: bytes, stmt: bytes) -> bytes:
    return (b"/PROG  " + name + b"\r\n/ATTR\r\nOWNER\t\t= MNEDITOR;\r\n"
            b'COMMENT\t\t= "TEST";\r\nPROTECT\t\t= READ_WRITE;\r\n/MN\r\n'
            b"   1:  " + stmt + b" ;\r\n/POS\r\n/END\r\n")


MAIN = prog(b"MAIN", b"DO[1]=ON")
OTHER = prog(b"OTHER", b"DO[5]=ON")


@pytest.fixture(autouse=True)
def _iso(monkeypatch, tmp_path):
    appdir = tmp_path / "appdata"
    appdir.mkdir()
    monkeypatch.setattr(settings, "app_dir", lambda: appdir)
    monkeypatch.setenv("BV_NO_WATCHER", "1")
    yield
    for t in threading.enumerate():          # no scan may outlive its test
        if t.name == "libscan":
            t.join(timeout=30)


@pytest.fixture
def lib(tmp_path):
    root = tmp_path / "lib"
    root.mkdir()
    settings.set_value("library_root", str(root))
    return root


def snapshot(lib, robot="RB010R01B01", date="2026_09_28", time="08_55_04", nested=True):
    """A dated backup: MAIN.LS in a dump subfolder (the maintenance-data shape,
    so shadowing has to reach past the top level), OTHER.LS at the root."""
    snap = lib / "FakePlant" / "RBB01" / robot / date / time
    (snap / "md_ls").mkdir(parents=True)
    ((snap / "md_ls") if nested else snap).joinpath("MAIN.LS").write_bytes(MAIN)
    (snap / "OTHER.LS").write_bytes(OTHER)
    (snap / "SUMMARY.DG").write_text("x", encoding="utf-8")
    (snap / "backup.json").write_text(json.dumps({
        "robot": robot, "taken": date.replace("_", "-") + "T" + time.replace("_", ":"),
        "complete": True}), encoding="utf-8")
    return snap


def save(root, lib, outputs, note="", when=None):
    plan = edits.plan_parent(root, lib)
    files = edits.compose(plan, outputs)
    return edits.write_set(plan, files, note=note, now=when)


def _dt(s):
    import datetime
    return datetime.datetime.fromisoformat(s)


EDITED_MAIN = prog(b"MAIN", b"DO[2]=ON")


# ------------------------------------------------------------------ writing

def test_a_set_is_flat_programs_plus_a_marker_beside_the_backups(lib):
    snap = snapshot(lib)
    before = sorted(p.relative_to(snap).as_posix() for p in snap.rglob("*"))
    ed = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {"from": "MAIN.LS"})], note="fix",
              when=_dt("2026-09-29T14:30:05"))
    robot = snap.parent.parent
    assert ed == robot / "_edits" / "2026_09_29" / "14_30_05"
    assert sorted(p.name for p in ed.iterdir()) == ["MAIN.LS", "edit.json"]
    assert (ed / "MAIN.LS").read_bytes() == EDITED_MAIN
    m = json.loads((ed / "edit.json").read_text(encoding="utf-8"))
    assert m["kind"] == edits.KIND and m["base"] == "2026_09_28/08_55_04"
    assert m["base_taken"] == "2026-09-28T08:55:04" and m["note"] == "fix"
    assert m["programs"] == [{"name": "MAIN.LS", "from": "MAIN.LS", "change": "edited"}]
    # the backup itself: not one byte, not one file different
    assert sorted(p.relative_to(snap).as_posix() for p in snap.rglob("*")) == before
    assert (snap / "md_ls" / "MAIN.LS").read_bytes() == MAIN
    assert not list(robot.rglob("*.__part"))


def test_a_failed_write_leaves_nothing_that_looks_finished(lib, monkeypatch):
    snap = snapshot(lib)
    plan = edits.plan_parent(snap, lib)
    real = edits.os.replace
    calls = []

    def boom(a, b):
        calls.append(b)
        if str(b).endswith("edit.json"):        # die exactly at the marker
            raise OSError("disk yanked")
        return real(a, b)

    monkeypatch.setattr(edits.os, "replace", boom)
    with pytest.raises(OSError):
        edits.write_set(plan, [("MAIN.LS", EDITED_MAIN, {})], now=_dt("2026-09-29T10:00:00"))
    robot = snap.parent.parent
    assert not (robot / "_edits").exists()     # residue swept, empty parents pruned
    assert edits.scan_robot_edits(robot) == []


def test_two_saves_in_one_second_step_to_the_next_free_name(lib):
    snap = snapshot(lib)
    t = _dt("2026-09-29T10:00:00")
    a = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})], when=t)
    b = save(snap, lib, [("MAIN.LS", prog(b"MAIN", b"DO[3]=ON"), {})], when=t)
    assert (a.name, b.name) == ("10_00_00", "10_00_01")


def test_nothing_that_matches_the_backup_is_carried(lib):
    snap = snapshot(lib)
    plan = edits.plan_parent(snap, lib)
    files = edits.compose(plan, [("MAIN.LS", MAIN, {}), ("OTHER.LS", OTHER, {})])
    assert files == []                       # both byte-identical to the base's own
    with pytest.raises(edits.EditRefused):
        edits.write_set(plan, files)


def test_a_rename_is_an_added_program_and_the_original_stays(lib):
    snap = snapshot(lib)
    ed = save(snap, lib, [("MAIN2.LS", prog(b"MAIN2", b"DO[1]=ON"), {"from": "MAIN.LS"})])
    recs = {p["name"]: p for p in edits.info(ed)["programs"]}
    assert recs["MAIN2.LS"]["change"] == "added" and recs["MAIN2.LS"]["from"] == "MAIN.LS"
    s = session.BackupSession(ed)
    assert {p.name for p in s.program_files} == {"MAIN.LS", "MAIN2.LS", "OTHER.LS"}


# ----------------------------------------------------------- where it anchors

def test_a_save_on_an_edited_copy_reanchors_on_its_backup_and_carries_it(lib):
    snap = snapshot(lib)
    e1 = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {"from": "MAIN.LS"})],
              when=_dt("2026-09-29T10:00:00"))
    edited_other = prog(b"OTHER", b"DO[6]=ON")
    e2 = save(e1, lib, [("OTHER.LS", edited_other, {"from": "OTHER.LS"})],
              when=_dt("2026-09-29T11:00:00"))
    m = json.loads((e2 / "edit.json").read_text(encoding="utf-8"))
    assert m["base"] == "2026_09_28/08_55_04"            # never chained on e1
    assert m["from_edit"] == "_edits/2026_09_29/10_00_00"
    # complete on its own: e1's MAIN carried forward beside the new OTHER
    assert (e2 / "MAIN.LS").read_bytes() == EDITED_MAIN
    assert (e2 / "OTHER.LS").read_bytes() == edited_other


def test_a_latest_mirror_anchors_on_the_dated_backup_it_copies(lib):
    snap = snapshot(lib)
    mirror = lib / "FakePlant" / "RBB01" / "Latest" / "RB010R01B01"
    mirror.mkdir(parents=True)
    for p in snap.iterdir():
        if p.is_file():
            (mirror / p.name).write_bytes(p.read_bytes())
    assert edits.plan_parent(mirror, lib)["base"] == snap.resolve()
    # a stale mirror (its backup is gone) must not become a history anchor
    (mirror / "backup.json").write_text(json.dumps({"taken": "2026-01-01T00:00:00"}),
                                        encoding="utf-8")
    with pytest.raises(edits.EditRefused, match="Latest mirror"):
        edits.plan_parent(mirror, lib)


@pytest.mark.parametrize("where", ["outside", "flat"])
def test_sources_that_keep_no_history_are_refused_with_a_reason(lib, tmp_path, where):
    if where == "outside":
        root = tmp_path / "stick" / "RB010R01B01"
    else:                                     # a flat import: files right in the robot folder
        root = lib / "FakePlant" / "RBB01" / "RB020R01B01"
    root.mkdir(parents=True)
    (root / "MAIN.LS").write_bytes(MAIN)
    with pytest.raises(edits.EditRefused) as ex:
        edits.plan_parent(root, lib)
    assert "export it instead" in str(ex.value)


def test_an_edited_copy_whose_backup_is_gone_cannot_be_built_on(lib):
    import shutil
    snap = snapshot(lib)
    e1 = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})])
    shutil.rmtree(snap)
    with pytest.raises(edits.EditRefused, match="no longer in the library"):
        edits.plan_parent(e1, lib)


def test_a_hand_edited_marker_cannot_aim_the_overlay_elsewhere(lib):
    snap = snapshot(lib)
    e1 = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})])
    for bad in ("../../..", "_edits/2026_09_29/10_00_00", ""):
        m = json.loads((e1 / "edit.json").read_text(encoding="utf-8"))
        m["base"] = bad
        assert edits.base_dir(e1, m) is None


def test_already_saved_catches_twins_but_not_a_return_to_an_older_state(lib):
    snap = snapshot(lib)
    v1, v2 = EDITED_MAIN, prog(b"MAIN", b"DO[3]=ON")
    save(snap, lib, [("MAIN.LS", v1, {})], when=_dt("2026-09-29T10:00:00"))
    plan = edits.plan_parent(snap, lib)
    assert edits.already_saved(plan, edits.compose(plan, [("MAIN.LS", v1, {})]))
    save(snap, lib, [("MAIN.LS", v2, {})], when=_dt("2026-09-29T11:00:00"))
    # v1 again is a real change of state now (the newest set holds v2)
    assert not edits.already_saved(plan, edits.compose(plan, [("MAIN.LS", v1, {})]))


# ------------------------------------------------------------- reading it back

def test_files_are_law_for_what_a_set_holds(lib):
    snap = snapshot(lib)
    ed = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {"from": "MAIN.LS"}),
                          ("OTHER.LS", prog(b"OTHER", b"DO[7]=ON"), {"from": "OTHER.LS"})])
    (ed / "OTHER.LS").unlink()                          # listed, gone -> not in the set
    (ed / "EXTRA.LS").write_bytes(prog(b"EXTRA", b"DO[9]=ON"))   # unlisted -> in it
    (ed / "notes.txt").write_text("not a program", encoding="utf-8")
    got = {p["name"]: p["change"] for p in edits.info(ed)["programs"]}
    assert got == {"EXTRA.LS": "unknown", "MAIN.LS": "edited"}


def test_the_viewer_opens_it_as_the_backup_with_the_programs_swapped_in(lib):
    snap = snapshot(lib)
    ed = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})])
    s = session.BackupSession(ed)
    m = s.manifest()
    assert m["edit"]["base_taken"] == "2026-09-28T08:55:04" and not m["edit"]["base_missing"]
    assert m["backup_type"] == "maintenance data"        # the BASE's shape
    # MAIN shadowed wherever the base listed it: one answer, the edited one
    assert s.find("MAIN.LS").read_bytes() == EDITED_MAIN
    assert s.find("md_ls/MAIN.LS") is None
    assert "MAIN.LS" in s.files and "OTHER.LS" in s.files and "SUMMARY.DG" in s.files
    assert s.rel(s.find("MAIN.LS")) == "MAIN.LS"
    assert s.edited_names == {"MAIN.LS"}
    assert "EDIT.JSON" not in s.files                   # the marker is not content


def test_an_orphaned_set_shows_only_its_own_programs_and_says_so(lib):
    import shutil
    snap = snapshot(lib)
    ed = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})])
    shutil.rmtree(snap)
    s = session.BackupSession(ed)
    assert s.manifest()["edit"]["base_missing"] is True
    assert sorted(s.files) == ["MAIN.LS"]


def test_a_real_backup_manifest_says_it_is_not_an_edit(lib):
    assert session.BackupSession(snapshot(lib)).manifest()["edit"] is None


# ------------------------------------------------------- never a backup, ever

def test_the_library_lists_sets_as_edits_never_as_backups(lib):
    snap = snapshot(lib)
    ed = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})], note="n1",
              when=_dt("2027-01-01T00:00:00"))           # NEWER than every backup
    robots = library.scan_library_root(lib)["robots"]
    assert len(robots) == 1                               # no stray "_edits" robot
    e = robots[0]
    assert [b["path"] for b in e["backups"]] == [str(snap)]
    assert e["latest_path"] == str(snap)                 # latest stays a pull
    assert e["last_backup"] == "2026-09-28T08:55:04"     # staleness untouched
    assert [(x["path"], x["note"], x["count"]) for x in e["edits"]] == [(str(ed), "n1", 1)]


def test_the_backup_walker_never_descends_into_an_edit_history(lib):
    snap = snapshot(lib)
    ed = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})])
    seen = []
    roots = session.find_backup_roots(lib, edit_dirs=seen)
    assert roots == [snap]
    assert seen == [snap.parent.parent / "_edits"]
    assert session.find_backup_roots(ed) == []           # a dropped set is no backup


def test_a_robot_with_only_edits_left_still_lists_them(lib):
    import shutil
    snap = snapshot(lib)
    save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})])
    shutil.rmtree(snap.parent)                           # every backup gone
    e = library.scan_library_root(lib)["robots"][0]
    assert e["backups"] == [] and len(e["edits"]) == 1 and e["edits"][0]["base_missing"]


def test_a_second_set_on_the_same_day_moves_the_signature(lib):
    snap = snapshot(lib)
    save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})], when=_dt("2026-09-29T10:00:00"))
    before = library.settled_signature(lib)
    save(snap, lib, [("MAIN.LS", prog(b"MAIN", b"DO[3]=ON"), {})],
         when=_dt("2026-09-29T11:00:00"))
    assert library.settled_signature(lib) != before


def test_cleanup_never_stages_a_backup_an_edit_is_layered_on(lib):
    old = snapshot(lib, date="2024_01_01", time="00_00_00")
    snapshot(lib, date="2024_02_01", time="00_00_00")
    snapshot(lib, date="2024_03_01", time="00_00_00")
    save(old, lib, [("MAIN.LS", EDITED_MAIN, {})])
    library.scan_library_root(lib)
    robots = library.list_robots()["robots"]
    v = {x["taken"]: x for x in library.retention_verdicts(robots, 30, 1,
                                                          now="2026-09-29T00:00:00")}
    assert v["2024-01-01T00:00:00"]["verdict"] == "protected"
    assert v["2024-01-01T00:00:00"]["reason"] == "base"
    assert v["2024-02-01T00:00:00"]["verdict"] == "candidate"     # the rule is not blanket
    res = library.stage_backups([{"robot_id": robots[0]["id"], "taken": "2024-01-01T00:00:00"}],
                                30, 1)
    assert res["staged"] == [] and old.is_dir()


def test_edits_is_a_reserved_name(lib):
    snapshot(lib)
    e = library.scan_library_root(lib)["robots"][0]
    with pytest.raises(ValueError, match="reserved"):
        library.relocate_robot(e["id"], "FakePlant", "RBB01", "_edits")


def test_refresh_touches_the_edit_history_only(lib):
    snap = snapshot(lib)
    library.scan_library_root(lib)
    before = library.list_robots()["robots"][0]
    save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})])
    after = library.refresh_robot_edits(snap.parent.parent)
    assert len(after["edits"]) == 1
    for k in ("backups", "latest_path", "last_backup"):
        assert after[k] == before[k]


# ----------------------------------------------------------------- imports

def test_import_copies_programs_with_provenance_and_says_why_not(lib, tmp_path):
    stick = tmp_path / "stick"
    (stick / "PROGS" / "deeper").mkdir(parents=True)
    (stick / "PROGS" / "PNS0001.LS").write_bytes(prog(b"PNS0001", b"DO[1]=ON"))
    (stick / "PROGS" / "deeper" / "CELL.LS").write_bytes(prog(b"CELL", b"DO[2]=ON"))
    (stick / "PROGS" / "readme.txt").write_text("x", encoding="utf-8")
    (stick / "ERRALL.LS").write_bytes(b"ERRALL.LS   Robot Name  RB010R01B01\r\n")
    (stick / "MAIN.TP").write_bytes(b"\x00\x01binary")
    dest = tmp_path / "appdata" / "imports"
    res = edits.import_programs([str(stick / "PROGS"), str(stick / "ERRALL.LS"),
                                 str(stick / "MAIN.TP"), str(stick / "gone.LS")], dest)
    # one batch per source folder - two sticks' MAIN.LS never meet
    by_label = {b["label"]: b for b in res["batches"]}
    assert sorted(by_label) == ["PROGS", "deeper"]
    b = by_label["PROGS"]
    assert [f["name"] for f in b["files"]] == ["PNS0001.LS"]
    root = __import__("pathlib").Path(b["root"])
    assert (root / "PNS0001.LS").read_bytes() == prog(b"PNS0001", b"DO[1]=ON")
    marker = json.loads((root / "import.json").read_text(encoding="utf-8"))
    assert marker["files"][0]["source"] == str(stick / "PROGS" / "PNS0001.LS")
    assert len(marker["files"][0]["sha1"]) == 40
    why = {os.path.basename(r["path"]): r["reason"] for r in res["rejected"]}
    assert "without /PROG" in why["ERRALL.LS"]
    assert "binary" in why["MAIN.TP"]
    assert "not found" in why["gone.LS"]
    assert res["skipped"] == 1                           # readme.txt: counted, not listed


def test_an_import_with_no_programs_writes_nothing(tmp_path):
    (tmp_path / "empty").mkdir()
    dest = tmp_path / "imports"
    res = edits.import_programs([str(tmp_path / "empty")], dest)
    assert res["batches"] == [] and not dest.exists()


# ---------------------------------------------------------------- endpoints

@pytest.fixture
def api():
    return Api()


def _ok(res):
    assert res["ok"], res
    return res["data"]


def test_ws_record_saves_per_source_and_says_why_it_skipped(api, lib, tmp_path):
    snap = snapshot(lib)
    library.scan_library_root(lib)
    imp = _ok(api.ws_import_files([str(_stickfile(tmp_path))]))["batches"][0]
    got = _ok(api.ws_record([
        {"root": str(snap), "file": "md_ls/MAIN.LS", "label": "RB010R01B01",
         "body": [{"ref": 0}, {"text": "DO[2]=ON"}]},
        {"root": imp["root"], "file": "PNS0001.LS", "body": [{"text": "DO[9]=ON"}]},
    ], "why it changed"))
    assert [r["robot"] for r in got["recorded"]] == ["RB010R01B01"]
    rec = got["recorded"][0]
    assert rec["roots"] == [str(snap)] and rec["programs"] == ["MAIN.LS"]
    # the caller's own spelling comes back, so the workspace stamps the right rows
    assert got["skipped"][0]["roots"] == [imp["root"]]
    assert "imported from outside the library" in got["skipped"][0]["reason"]
    # the library entry knows at once - no rescan needed to see it
    e = library.list_robots()["robots"][0]
    assert [x["note"] for x in e["edits"]] == ["why it changed"]
    assert e["latest_path"] == str(snap)
    # and a repeat is refused, not stacked
    again = _ok(api.ws_record([{"root": str(snap), "file": "md_ls/MAIN.LS",
                                "body": [{"ref": 0}, {"text": "DO[2]=ON"}]}]))
    assert again["recorded"] == [] and "already in the history" in again["skipped"][0]["reason"]
    assert len(library.list_robots()["robots"][0]["edits"]) == 1


def _stickfile(tmp_path):
    d = tmp_path / "usb"
    d.mkdir(exist_ok=True)
    p = d / "PNS0001.LS"
    p.write_bytes(prog(b"PNS0001", b"DO[1]=ON"))
    return p


def test_the_workspace_reads_an_edited_copy_through_its_layers(api, lib):
    snap = snapshot(lib)
    ed = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})])
    listed = {p["name"]: p for p in _ok(api.ws_list_programs(str(ed)))}
    assert (listed["MAIN.LS"]["file"], listed["MAIN.LS"]["edited"]) == ("MAIN.LS", True)
    assert (listed["OTHER.LS"]["file"], listed["OTHER.LS"]["edited"]) == ("OTHER.LS", False)
    main = _ok(api.ws_get_program(str(ed), "MAIN.LS"))
    assert "DO[2]=ON" in main["body"] and main["edited"] is True
    # the BASE's nested spelling of a carried program still answers with the edit
    assert "DO[2]=ON" in _ok(api.ws_get_program(str(ed), "md_ls/MAIN.LS"))["body"]
    other = _ok(api.ws_get_program(str(ed), "OTHER.LS"))
    assert "DO[5]=ON" in other["body"] and other["edited"] is False
    assert not api.ws_get_program(str(ed), "../../../2026_09_28/08_55_04/OTHER.LS")["ok"]


def test_source_info_names_what_each_root_is(api, lib, tmp_path):
    snap = snapshot(lib)
    ed = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})], note="n")
    imp = _ok(api.ws_import_files([str(_stickfile(tmp_path))]))["batches"][0]["root"]
    info = _ok(api.ws_source_info([str(snap), str(ed), imp, str(tmp_path / "usb"),
                                   str(tmp_path / "nope")]))
    assert (info[str(snap)]["kind"], info[str(snap)]["recordable"]) == ("backup", True)
    assert (info[str(ed)]["kind"], info[str(ed)]["note"]) == ("edit", "n")
    assert info[str(ed)]["base_when"] == "2026-09-28T08:55:04"
    assert (info[imp]["kind"], info[imp]["recordable"]) == ("import", False)
    assert (info[str(tmp_path / "usb")]["kind"], info[str(tmp_path / "usb")]["recordable"]) == ("folder", False)
    assert info[str(tmp_path / "nope")]["kind"] == "missing"


def test_an_imported_program_exports_like_any_other(api, lib, tmp_path):
    imp = _ok(api.ws_import_files([str(_stickfile(tmp_path))]))["batches"][0]
    assert imp["label"] == "usb" and imp["programs"][0]["sha1"]
    out = tmp_path / "out"
    got = _ok(api.ws_export([{"root": imp["root"], "file": "PNS0001.LS", "label": imp["label"],
                              "body": [{"text": "DO[9]=ON"}]}], str(out)))
    assert got["files"] == ["usb/PNS0001.LS"]
    assert b"DO[9]=ON" in (out / "usb" / "PNS0001.LS").read_bytes()
    # the stick copy itself is untouched
    assert (tmp_path / "usb" / "PNS0001.LS").read_bytes() == prog(b"PNS0001", b"DO[1]=ON")


def test_opening_from_the_library_carries_the_history_and_flags_programs(api, lib):
    snap = snapshot(lib)
    ed = save(snap, lib, [("MAIN.LS", EDITED_MAIN, {})])
    library.scan_library_root(lib)
    rid = library.list_robots()["robots"][0]["id"]
    m = _ok(api.lib_open(rid, str(ed)))
    assert m["edit"]["count"] == 1 and [x["path"] for x in m["edits"]] == [str(ed)]
    progs = {p["name"]: p for p in _ok(api.get_programs())}
    assert progs["MAIN"]["edited"] is True and progs["OTHER"]["edited"] is False
