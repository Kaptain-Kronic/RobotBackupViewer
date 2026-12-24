"""The file half of the editor's point tracking: ls_edit.apply_point_map and
the export seam that runs it.

A program names its points twice - every line using one says P[n:comment],
its /POS record holds the taught data under P[n:"comment"] - and the editor's
point table keeps the two in step (number or comment changed anywhere is
changed everywhere; RENUMBER as the pendant does it). What the export must
guarantee is that a renamed point's DATA travels with it byte-exact, that no
two points ever collapse into one, and that the result reads the way the
controller writes it.

Fully synthetic and identifier-clean.
"""
import json

import pytest

from backupviewer.api import Api
from backupviewer.parsers.ls_edit import LsEditError, apply_point_map, split_sections

LS = (
    "/PROG  PICK\r\n"
    "/ATTR\r\n"
    "OWNER\t\t= MNEDITOR;\r\n"
    'COMMENT\t\t= "";\r\n'
    "PROTECT\t\t= READ_WRITE;\r\n"
    "/MN\r\n"
    "   1:J P[3:APPROACH] 100% FINE ;\r\n"
    "   2:L P[1] 500mm/sec FINE ;\r\n"
    "   3:J P[3:APPROACH] 100% FINE ;\r\n"
    "/POS\r\n"
    "P[1]{\r\n"
    "   GP1:\r\n"
    "\tUF : 0, UT : 1,\t\tCONFIG : 'N U T, 0, 0, 0',\r\n"
    "\tX =   100.000  mm,\tY =   200.000  mm,\tZ =   300.000  mm,\r\n"
    "\tW =      .000 deg,\tP =      .000 deg,\tR =      .000 deg\r\n"
    "};\r\n"
    'P[3:"APPROACH"]{\r\n'
    "   GP1:\r\n"
    "\tUF : 0, UT : 1,\t\tCONFIG : 'N U T, 0, 0, 0',\r\n"
    "\tX =   333.000  mm,\tY =   333.000  mm,\tZ =   333.000  mm,\r\n"
    "\tW =      .000 deg,\tP =      .000 deg,\tR =      .000 deg\r\n"
    "};\r\n"
    "/END\r\n"
)


def records(suffix):
    """[(head, data-lines)] in file order."""
    out, cur = [], None
    for ln in suffix.split("\r\n"):
        if ln.startswith("P["):
            cur = [ln, []]
            out.append(cur)
        elif cur is not None:
            cur[1].append(ln)
            if ln == "};":
                cur = None
    return [(h, "\r\n".join(d)) for h, d in out]


def suffix():
    return split_sections(LS)["suffix"]


def test_renumber_moves_heads_keeps_data_and_writes_controller_order():
    """The pendant's RENUMBER on this program: P[3] is used first -> 1, P[1]
    -> 2. Each record's data rides with its head, byte for byte."""
    before = dict((h.split("]")[0], d) for h, d in records(suffix()))
    out = apply_point_map(suffix(), [{"from": 3, "id": 1, "comment": "APPROACH"},
                                     {"from": 1, "id": 2, "comment": ""}])
    recs = records(out)
    assert [h for h, _ in recs] == ['P[1:"APPROACH"]{', "P[2]{"]      # sorted by number
    assert recs[0][1] == before['P[3:"APPROACH"']                      # 333s went with it
    assert recs[1][1] == before["P[1"]
    assert out.startswith("/POS\r\n") and out.endswith("/END\r\n")


def test_a_comment_alone_changes_only_that_head_and_no_order():
    out = apply_point_map(suffix(), [{"from": 1, "id": 1, "comment": "HOME"}])
    assert [h for h, _ in records(out)] == ['P[1:"HOME"]{', 'P[3:"APPROACH"]{']
    assert out.replace('P[1:"HOME"]{', "P[1]{") == suffix()           # nothing else moved


def test_no_changes_is_byte_identical():
    assert apply_point_map(suffix(), []) == suffix()
    same = [{"from": 1, "id": 1, "comment": ""}, {"from": 3, "id": 3, "comment": "APPROACH"}]
    assert apply_point_map(suffix(), same) == suffix()


def test_two_points_never_collapse_into_one():
    with pytest.raises(LsEditError, match="both be P\\[3\\]"):
        apply_point_map(suffix(), [{"from": 1, "id": 3, "comment": ""}])


def test_a_swap_is_fine_because_nothing_collides():
    out = apply_point_map(suffix(), [{"from": 1, "id": 3, "comment": ""},
                                     {"from": 3, "id": 1, "comment": "APPROACH"}])
    assert [h for h, _ in records(out)] == ['P[1:"APPROACH"]{', "P[3]{"]


@pytest.mark.parametrize("bad", [
    {"from": 7, "id": 1, "comment": ""},           # not in this /POS
    {"from": 1, "id": 0, "comment": ""},           # below 1
    {"from": 1, "id": 2, "comment": 'say "hi"'},   # would break the quoting
    {"from": "x", "id": 2, "comment": ""},
])
def test_refusals(bad):
    with pytest.raises(LsEditError):
        apply_point_map(suffix(), [bad])


# ---------------------------------------------------------------- the export

@pytest.fixture
def api(monkeypatch):
    monkeypatch.setenv("BV_NO_WATCHER", "1")
    monkeypatch.setattr("backupviewer.settings.set_value", lambda *a, **k: None)
    return Api()


def test_export_renumbers_lines_and_records_together(api, tmp_path):
    """What the workspace sends after a RENUMBER: the body with its new
    numbers, the point table's renames - and value edits still addressed by
    the ORIGINAL number (they splice before the renames)."""
    snap = tmp_path / "RB010R01B01" / "2026_01_01" / "12_00_00"
    snap.mkdir(parents=True)
    (snap / "PICK.LS").write_bytes(LS.encode("latin-1"))
    (snap / "backup.json").write_text(json.dumps({"robot": "RB010R01B01"}), encoding="utf-8")
    edit = {"root": str(snap), "file": "PICK.LS",
            "body": [{"text": "J P[1:APPROACH] 100% FINE"},
                     {"text": "L P[2] 500mm/sec FINE"},
                     {"text": "J P[1:APPROACH] 100% FINE"}],
            "positions": [{"id": 3, "gp": 1, "field": "z", "value": "350"}],
            "points": [{"from": 3, "id": 1, "comment": "APPROACH"},
                       {"from": 1, "id": 2, "comment": ""}]}
    res = api.ws_export([edit], str(tmp_path / "out"))
    assert res["ok"], res
    text = (tmp_path / "out" / "RB010R01B01" / "PICK.LS").read_bytes().decode("latin-1")
    recs = dict(records(split_sections(text)["suffix"]))
    assert "Z =   350.000  mm" in recs['P[1:"APPROACH"]{']            # the edit found its point
    assert "X =   333.000  mm" in recs['P[1:"APPROACH"]{']            # and its data moved with it
    assert "X =   100.000  mm" in recs["P[2]{"]
    assert "   1:J P[1:APPROACH] 100% FINE ;\r\n" in text
    assert "   2:L P[2] 500mm/sec FINE ;\r\n" in text
    assert (snap / "PICK.LS").read_bytes() == LS.encode("latin-1")    # the backup: untouched
