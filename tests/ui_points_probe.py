"""Hidden-window probe for the edit workspace's POINT TRACKING and RENUMBER.

A program names its points twice - every line using one says P[n:comment],
its /POS record holds the taught data under P[n:"comment"] - and the
workspace keeps one table joining them. This drives the real WebView2 shell:
  - the details panel lists points in the order the program first uses
    them, with the lines using each, and /POS records no line uses kept in
    their own section (never dropped);
  - a comment or number changed in the details changes every line using the
    point (a `!` comment line is text and stays untouched);
  - a comment or number changed ON A LINE changes it everywhere once the
    caret leaves that line (the real selectionchange trigger) - a number
    moved onto a free one renames the point and its data follows; moved
    onto an existing point it just points that line there, as the pendant
    does;
  - renumber: 1..n in first-use order, shared points share, data follows,
    the button vanishes once there is nothing left to renumber;
  - ctrl+z / ctrl+y restore numbers AND which data each owns, together;
  - the export writes the lines and the /POS records renamed in step, data
    byte-exact, in the controller's order.

Fully synthetic and identifier-clean: an RB fake under FakePlant.
Run: python tests/ui_points_probe.py
"""
import json
import sys
import time

from probeutil import FAILURES, check, exit_code, isolate, js, poller, report

_TMP = isolate("bv_points_probe_").resolve()

import webview  # noqa: E402

from backupviewer import settings as bv_settings  # noqa: E402
from backupviewer.api import Api  # noqa: E402
from backupviewer.app import resource_path  # noqa: E402
from backupviewer.parsers.ls_edit import split_sections  # noqa: E402

poll = poller(tries=40, delay=0.25)
ROBOT = "RB010R01B01"
SNAP = _TMP / "lib" / "FakePlant" / "RBB01" / ROBOT / "2026_09_28" / "08_55_04"
DEST = _TMP / "usb_out"


def rec(head, x):
    return (head + "{\r\n   GP1:\r\n\tUF : 0, UT : 1,\t\tCONFIG : 'N U T, 0, 0, 0',\r\n"
            f"\tX =   {x}  mm,\tY =   {x}  mm,\tZ =   {x}  mm,\r\n"
            "\tW =      .000 deg,\tP =      .000 deg,\tR =      .000 deg\r\n};\r\n")


LS = ("/PROG  PICK\r\n/ATTR\r\nOWNER\t\t= MNEDITOR;\r\nCOMMENT\t\t= \"\";\r\n"
      "PROTECT\t\t= READ_WRITE;\r\n/MN\r\n"
      "   1:J P[3:APPROACH] 100% FINE ;\r\n"
      "   2:L P[1] 500mm/sec FINE ;\r\n"
      "   3:  ! P[3] stays as written ;\r\n"
      "   4:  //L P[1] 200mm/sec FINE ;\r\n"
      "   5:J P[3:APPROACH] 100% FINE ;\r\n"
      "/POS\r\n" + rec("P[1]", "100.000") + rec('P[3:"APPROACH"]', "333.000")
      + rec('P[9:"SPARE"]', "999.000") + "/END\r\n").encode("latin-1")


class ProbeApi(Api):
    def pick_export_folder(self):
        return {"ok": True, "data": str(DEST)}


CARET = """(function(n){
    var code=document.querySelector('.lsed-code'); code.focus();
    var w=document.createTreeWalker(code, NodeFilter.SHOW_TEXT), node, line=1;
    while ((node=w.nextNode())) {
        var t=node.nodeValue;
        for (var i=0;i<=t.length;i++) {
            if (line===n) { var r=document.createRange(); r.setStart(node,i); r.collapse(true);
                var s=window.getSelection(); s.removeAllRanges(); s.addRange(r); return 'y'; }
            if (t[i]==='\\n') line++;
        }
    }
    return '';
})(%d)"""


def text(window):
    return js(window, "(document.querySelector('.lsed-code')||{}).textContent||''") or ""


def set_text(window, t):
    """Type: the editor's text replaced and an input event fired - the caret
    parked on line 1, the line being 'edited'."""
    js(window, """(function(){var code=document.querySelector('.lsed-code');
        code.textContent=%s; code.dispatchEvent(new Event('input',{bubbles:true}));})()"""
       % json.dumps(t))
    js(window, CARET % 1)
    time.sleep(0.3)


def view(window):
    """{number: [original /POS number or None, uses]} from the table itself."""
    raw = js(window, """JSON.stringify((function(){
        var e=BV.workspace.entries()[0], v=BV.workspace.pointsView(e), out={};
        v.rows.concat(v.unused).forEach(function(r){ out[r.id]=[r.pos?r.pos.id:null, r.uses, r.comment]; });
        return out; })())""")
    return {int(k): v for k, v in json.loads(raw or "{}").items()}


def details_numbers(window):
    return js(window, """[...document.querySelectorAll('.edpos .edpos-num')].map(function(i){
        return i.value;}).join(',')""") or ""


def set_field(window, sel_js, value):
    js(window, """(function(){var i=%s; i.value=%s;
        i.dispatchEvent(new Event('change',{bubbles:true}));})()""" % (sel_js, json.dumps(value)))
    time.sleep(0.4)


def num_input(n):
    return ("[...document.querySelectorAll('.edpos .edpos-num')].find(function(i){"
            "return i.value===%s;})" % json.dumps(str(n)))


def probe(window):
    try:
        time.sleep(4)
        js(window, """BV.workspace.add({root:%s, file:'PICK.LS', name:'PICK.LS', label:%s});
                      location.hash='#edit';""" % (json.dumps(str(SNAP)), json.dumps(ROBOT)))
        poll(window, "document.querySelector('.ws-prog')?'y':''")
        js(window, """(function(){var r=document.querySelector('.ws-prog');
            r.dispatchEvent(new MouseEvent('click',{bubbles:true}));
            r.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));})()""")
        check("open.editor", bool(poll(window, "(document.querySelector('.lsed-code')||{}).textContent||''")))
        js(window, "document.querySelector('.ws-strip .ws-detbtn').click()")
        check("open.details", bool(poll(window, "document.querySelector('.edpos')?'y':''")))

        # ---- one list, in the order the program uses its points ----
        check("list.first_use_order_then_unused", details_numbers(window) == "3,1,9",
              f"({details_numbers(window)!r})")
        v = view(window)
        check("list.uses_skip_comment_lines_count_remarks",
              v.get(3, [None, 0])[1] == 2 and v.get(1, [None, 0])[1] == 2 and v.get(9, [None, 1])[1] == 0,
              f"({v})")
        check("list.unused_record_kept_in_its_own_section",
              "not used by any line" in (js(window, "document.querySelector('.edpos').textContent") or ""))
        check("list.renumber_offered_when_out_of_order",
              bool(js(window, "!!document.querySelector('.edpos-renumber')")))

        # ---- details -> every line ----
        set_field(window, """[...document.querySelectorAll('.edpos .edpos-p')].find(function(p){
            return p.querySelector('.edpos-num').value==='3';}).querySelector('input:not(.edpos-num)')""",
                  "APPR2")
        t = text(window)
        check("details.comment_rewrites_every_line",
              t.count("P[3:APPR2]") == 2 and "! P[3] stays as written" in t, f"({t!r})")
        set_field(window, num_input(1), "7")
        t = text(window)
        v = view(window)
        check("details.number_renames_every_line_data_follows",
              "L P[7] 500mm" in t and "//L P[7] 200mm" in t and v.get(7, [None])[0] == 1,
              f"({v})")

        # ---- a line -> everywhere, when the caret leaves it ----
        set_text(window, t.replace("J P[3:APPR2] 100% FINE\n", "J P[3:NEWNAME] 100% FINE\n", 1))
        check("line.not_folded_while_still_on_the_line",
              text(window).count("P[3:APPR2]") == 1)
        js(window, CARET % 2)
        got = poll(window, "(document.querySelector('.lsed-code').textContent.split('P[3:NEWNAME]').length-1)===2?'y':''")
        v = view(window)
        check("line.comment_follows_everywhere_on_commit", bool(got) and v.get(3, [0, 0, ""])[2] == "NEWNAME",
              f"({text(window)!r} {v})")
        set_text(window, text(window).replace("J P[3:NEWNAME] 100% FINE\n", "J P[4:NEWNAME] 100% FINE\n", 1))
        js(window, CARET % 2)
        got = poll(window, "(document.querySelector('.lsed-code').textContent.split('P[4:NEWNAME]').length-1)===2?'y':''")
        v = view(window)
        check("line.number_onto_free_renames_everywhere_data_follows",
              bool(got) and v.get(4, [None])[0] == 3 and 3 not in v, f"({v})")
        lines = text(window).split("\n")
        lines[4] = "J P[7] 100% FINE"            # line 5: onto an EXISTING point
        set_text(window, "\n".join(lines))
        js(window, CARET % 5)                    # caret lands elsewhere first
        js(window, CARET % 1)
        time.sleep(0.6)
        v = view(window)
        check("line.number_onto_existing_just_repoints_that_line",
              v.get(4, [None, 0])[0] == 3 and v.get(4, [None, 0])[1] == 1
              and v.get(7, [None, 0])[0] == 1 and v.get(7, [None, 0])[1] == 3
              and text(window).count("P[4:NEWNAME]") == 1, f"({v} {text(window)!r})")

        # ---- renumber ----
        before = text(window)
        js(window, "document.querySelector('.edpos-renumber').click()")
        time.sleep(0.6)
        t = text(window)
        v = view(window)
        check("renumber.first_use_order_shared_share_data_follows",
              t.split("\n")[0] == "J P[1:NEWNAME] 100% FINE" and t.count("P[2]") == 3
              and v.get(1, [None])[0] == 3 and v.get(2, [None])[0] == 1 and v.get(3, [None])[0] == 9,
              f"({v} {t!r})")
        check("renumber.comment_lines_untouched", "! P[3] stays as written" in t)
        check("renumber.button_vanishes_when_in_order",
              bool(poll(window, "document.querySelector('.edpos') && "
                                "!document.querySelector('.edpos-renumber')?'y':''")))

        # ---- undo / redo keep numbers and data paired ----
        js(window, """(function(){var c=document.querySelector('.lsed-code'); c.focus();
            c.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}));})()""")
        time.sleep(0.5)
        v = view(window)
        check("undo.brings_back_numbers_with_their_data",
              text(window) == before and v.get(4, [None])[0] == 3 and v.get(7, [None])[0] == 1,
              f"({v})")
        js(window, """(function(){var c=document.querySelector('.lsed-code');
            c.dispatchEvent(new KeyboardEvent('keydown',{key:'y',ctrlKey:true,bubbles:true,cancelable:true}));})()""")
        time.sleep(0.5)
        v = view(window)
        check("redo.renumbers_again", v.get(1, [None])[0] == 3 and v.get(2, [None])[0] == 1, f"({v})")

        # ---- export: lines and records renamed in step ----
        js(window, """(function(){var b=document.querySelector('.toolbar-slot .btn.primary'); b.click();})()""")
        poll(window, "document.querySelector('#modal-root .ws-autosave')?'y':''")
        js(window, """[...document.querySelectorAll('#modal-root button')].find(function(b){
            return b.textContent.trim()==='choose folder…';}).click()""")
        out = DEST / ROBOT / "PICK.LS"
        for _ in range(40):
            if out.is_file():
                break
            time.sleep(0.25)
        check("export.written", out.is_file())
        if out.is_file():
            ls = out.read_bytes().decode("latin-1")
            suf = split_sections(ls)["suffix"]
            heads = [ln for ln in suf.split("\r\n") if ln.startswith("P[")]
            check("export.records_renamed_in_controller_order",
                  heads == ['P[1:"NEWNAME"]{', "P[2]{", 'P[3:"SPARE"]{'], f"({heads})")
            blocks = suf.split("};")
            check("export.data_travelled_with_each_point",
                  "333.000" in blocks[0] and "100.000" in blocks[1] and "999.000" in blocks[2])
            check("export.lines_match_the_records",
                  "   1:J P[1:NEWNAME] 100% FINE ;\r\n" in ls and "   2:L P[2] 500mm/sec FINE ;\r\n" in ls
                  and "   3:  ! P[3] stays as written ;\r\n" in ls)
        check("trust.backup_untouched", (SNAP / "PICK.LS").read_bytes() == LS)
        report()
    except Exception as e:  # noqa: BLE001
        print("[FAIL] probe crashed:", type(e).__name__, e)
        import traceback
        traceback.print_exc()
        FAILURES.append("crash")
    finally:
        for w in list(webview.windows):
            try:
                w.destroy()
            except Exception:  # noqa: BLE001
                pass


def main():
    SNAP.mkdir(parents=True)
    (SNAP / "PICK.LS").write_bytes(LS)
    (SNAP / "backup.json").write_text(json.dumps({
        "robot": ROBOT, "taken": "2026-09-28T08:55:04", "complete": True}), encoding="utf-8")
    bv_settings.set_value("library_root", str(_TMP / "lib"))
    api = ProbeApi()
    window = webview.create_window(
        "probe", url=str(resource_path("web/index.html")),
        js_api=api, width=1400, height=900, hidden=True)
    api.bind(window)
    webview.start(probe, window, gui="edgechromium")


if __name__ == "__main__":
    main()
    sys.exit(exit_code())
