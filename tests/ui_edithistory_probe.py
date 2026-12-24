"""Hidden-window probe for the workspace's IMPORT and EDIT HISTORY (edits.py).

Covers what pytest cannot, in the real WebView2 shell:
  - import: the rail's import… button (picker stubbed - a hidden probe cannot
    answer a native dialog) copies stick programs in as their own group,
    pilled "imported", opens the first, and lists every refusal WITH its
    reason; a drop of the same file again adds no twin;
  - save: the dialog names what each source becomes BEFORE anything is
    written (a robot -> its history, an import -> why not), the edited copy
    lands beside the backups with the note, the saved rows go clean and the
    unsaved import honestly does not;
  - export: the "autosave" box is there and on by default, the files land on
    the stick, the history gains a COMPLETE copy (carrying the earlier save),
    and the exported edits are kept across a restart (the field bug: they
    used to vanish);
  - history: the overview's date picker lists the edited copies beside the
    backups, opening one says "not a backup" on the banner AND the tab strip,
    its programs are pilled, and continuing to edit from it labels the
    workspace group;
  - the trust contract: the backup's bytes are untouched throughout.

Fully synthetic and identifier-clean: an RB fake under FakePlant in a temp
library, APPDATA redirected before any backupviewer import.
Run: python tests/ui_edithistory_probe.py
"""
import json
import sys
import time

from probeutil import FAILURES, check, exit_code, isolate, js, poller, report

_TMP = isolate("bv_hist_probe_").resolve()

import webview  # noqa: E402

from backupviewer import library  # noqa: E402
from backupviewer import settings as bv_settings  # noqa: E402
from backupviewer.api import Api  # noqa: E402
from backupviewer.app import resource_path  # noqa: E402

poll = poller(tries=40, delay=0.25)
ROBOT = "RB010R01B01"
LIB = _TMP / "lib"
SNAP = LIB / "FakePlant" / "RBB01" / ROBOT / "2026_09_28" / "08_55_04"
STICK = _TMP / "stick"
DEST = _TMP / "usb_out"
ORIGINAL = {}


def prog(name, stmt):
    return (b"/PROG  " + name + b"\r\n/ATTR\r\nOWNER\t\t= MNEDITOR;\r\n"
            b'COMMENT\t\t= "PROBE";\r\nPROTECT\t\t= READ_WRITE;\r\n/MN\r\n'
            b"   1:  !setup ;\r\n   2:  " + stmt + b" ;\r\n/POS\r\n/END\r\n")


class ProbeApi(Api):
    """Native dialogs cannot be answered in a hidden probe: the import picker
    always 'picks' the stick's three files, the export picker the temp
    folder. Everything else is the real Api."""

    def ws_import_pick(self):
        return {"ok": True, "data": [str(STICK / "PROGS" / "PNS0001.LS"),
                                     str(STICK / "PROGS" / "ERRALL.LS"),
                                     str(STICK / "MAIN.TP")]}

    def pick_export_folder(self):
        return {"ok": True, "data": str(DEST)}


def click(window, scope, label):
    """Click the first enabled button under `scope` whose text is `label`."""
    return js(window, """(function(){
        var b=[...document.querySelectorAll(%s)].find(function(x){
            return x.textContent.trim()===%s;});
        if(!b) return '';
        if(b.disabled) return 'disabled';
        b.click(); return 'y';
    })()""" % (json.dumps(scope + " button"), json.dumps(label)))


def modal_text(window):
    return js(window, "(document.querySelector('#modal-root .modal')||{}).textContent||''") or ""


def entry_js(pred):
    return "BV.workspace.entries().find(function(e){return %s;})" % pred


def edit_buffer(window, pred, old, new):
    """Change a program the probe has NOT opened in a tab (a mounted editor
    owns its own text), through the workspace's own buffer API."""
    js(window, """(function(){
        window._eb='';
        var e=%s;
        BV.workspace.buffer(e).then(function(b){
            BV.workspace.setBody(e, b.text.replace(%s, %s)); window._eb='y';
        }, function(x){ window._eb='err:'+x.message; });
    })()""" % (entry_js(pred), json.dumps(old), json.dumps(new)))
    return poll(window, "window._eb")


def probe(window):
    try:
        time.sleep(4)                                  # boot
        root = json.dumps(str(SNAP))
        js(window, "location.hash='#edit'")
        check("boot.workspace", bool(poll(window, "document.querySelector('.ws-rail')?'y':''")))

        # ---------------------------------------------------------- import
        check("import.button_in_rail", click(window, ".ws-railhead", "import…") == "y")
        txt = poll(window, """(function(){var t=(document.querySelector('#modal-root .modal')||{})
                                .textContent||''; return t.indexOf('not imported')>=0?t:'';})()""")
        check("import.refusals_listed_with_reasons",
              "ERRALL.LS" in (txt or "") and "without /PROG" in (txt or "")
              and "MAIN.TP" in (txt or "") and "binary" in (txt or ""), f"({txt!r})")
        click(window, "#modal-root .modal", "ok")
        imp = json.loads(js(window, "JSON.stringify(%s||null)" % entry_js("e.origin==='import'")) or "null")
        check("import.entry_added", bool(imp) and imp["name"] == "PNS0001.LS", f"({imp!r})")
        appdata = str(_TMP / "appdata")
        check("import.copied_into_the_app_not_pointed_at_the_stick",
              bool(imp) and imp["root"].startswith(appdata)
              and imp["source"] == str(STICK / "PROGS" / "PNS0001.LS"), f"({imp and imp['root']!r})")
        pill = poll(window, "(document.querySelector('.ws-robot-h .ws-src')||{}).textContent||''")
        check("import.group_pilled_imported", pill == "imported", f"({pill!r})")
        check("import.first_program_opened",
              bool(poll(window, """[...document.querySelectorAll('.ws-tab')].some(function(t){
                  return t.textContent.indexOf('PNS0001')>=0;})?'y':''""")))
        counts = js(window, "(document.querySelector('.ws-rail')&&document.querySelector('.toolbar-slot'))"
                            "?document.querySelector('.toolbar-slot').textContent:''") or ""
        check("import.counted_as_an_import_not_a_robot",
              "1 import" in counts and "robot" not in counts.split("programs")[0], f"({counts[:80]!r})")
        n0 = js(window, "BV.workspace.count()")
        js(window, "BV.importDrop([%s])" % json.dumps(str(STICK / "PROGS" / "PNS0001.LS")))
        toast = poll(window, """(function(){var t=(document.getElementById('toast')||{}).textContent||'';
                                  return t.indexOf('already in the workspace')>=0?t:'';})()""")
        check("import.drop_of_the_same_file_adds_no_twin",
              bool(toast) and js(window, "BV.workspace.count()") == n0, f"({toast!r})")

        # ---------------------------------------------------------- save
        js(window, """BV.workspace.add({root:%s, file:'md_ls/MAIN.LS', name:'MAIN.LS', label:%s})"""
           % (root, json.dumps(ROBOT)))
        check("save.robot_program_edited",
              edit_buffer(window, "e.name==='MAIN.LS'", "DO[1]=ON", "DO[2]=ON") == "y")
        # a rename-only change on the import: pending, but it has no robot history
        js(window, "BV.workspace.rename(%s.id, 'PNS0002')" % entry_js("e.origin==='import'"))
        time.sleep(0.6)
        check("save.button_enabled_with_unsaved_work", click(window, ".toolbar-slot", "save") == "y")
        txt = poll(window, """(function(){var t=(document.querySelector('#modal-root .modal')||{})
                                .textContent||''; return t.indexOf('save to history')>=0?t:'';})()""") or ""
        check("save.dialog_says_where_each_source_goes",
              ROBOT in txt and "→ its history" in txt and "imported from outside the library" in txt,
              f"({txt[:220]!r})")
        js(window, "document.querySelector('#modal-root .ws-note').value='probe note'")
        check("save.confirm", click(window, "#modal-root .modal", "save") == "y")
        robot_dir = SNAP.parent.parent
        sets = []
        for _ in range(40):
            sets = sorted((robot_dir / "_edits").glob("*/*/edit.json"))
            if sets:
                break
            time.sleep(0.25)
        check("save.edited_copy_beside_the_backups", len(sets) == 1, f"({sets!r})")
        if sets:
            ed = sets[0].parent
            m = json.loads(sets[0].read_text(encoding="utf-8"))
            check("save.note_and_base_recorded",
                  m["note"] == "probe note" and m["base"] == "2026_09_28/08_55_04", f"({m!r})")
            check("save.carries_only_the_edit", sorted(p.name for p in ed.iterdir())
                  == ["MAIN.LS", "edit.json"] and b"DO[2]=ON" in (ed / "MAIN.LS").read_bytes())
        poll(window, "BV.workspace.dirty(%s)?'':'y'" % entry_js("e.name==='MAIN.LS'"))
        check("save.saved_row_goes_clean",
              not js(window, "BV.workspace.dirty(%s)" % entry_js("e.name==='MAIN.LS'")))
        check("save.unsaved_import_honestly_stays_pending",
              bool(js(window, "BV.workspace.pending(%s)" % entry_js("e.origin==='import'"))))
        lib = library.list_robots()["robots"]
        check("save.library_knows_without_a_rescan",
              len(lib) == 1 and len(lib[0]["edits"]) == 1 and lib[0]["latest_path"] == str(SNAP),
              f"({[(r['robot'], len(r['edits'])) for r in lib]})")

        # ---------------------------------------------------------- export + autosave
        js(window, """BV.workspace.add({root:%s, file:'OTHER.LS', name:'OTHER.LS', label:%s})"""
           % (root, json.dumps(ROBOT)))
        check("export.second_program_edited",
              edit_buffer(window, "e.name==='OTHER.LS'", "DO[5]=ON", "DO[6]=ON") == "y")
        time.sleep(0.6)
        opened = js(window, """(function(){var b=document.querySelector('.toolbar-slot .btn.primary');
                                 if(!b||b.disabled) return ''; b.click(); return b.textContent;})()""")
        check("export.offers_every_changed_program", (opened or "").startswith("export 3 files"),
              f"({opened!r})")
        auto = json.loads(js(window, """JSON.stringify((function(){
            var l=document.querySelector('#modal-root .ws-autosave');
            return l ? {text:l.textContent.trim(), on:l.querySelector('input').checked} : null;
        })())""") or "null")
        check("export.autosave_box_on_by_default", auto == {"text": "autosave", "on": True}, f"({auto!r})")
        js(window, "document.querySelector('#modal-root .ws-note').value='on the stick'")
        check("export.go", click(window, "#modal-root .modal", "choose folder…") == "y")
        done = poll(window, """(function(){var t=(document.querySelector('#modal-root .modal')||{})
                                 .textContent||''; return t.indexOf('saved to history')>=0?t:'';})()""") or ""
        check("export.summary_says_what_autosave_kept",
              ROBOT in done and "2 programs" in done and "not in history: PROGS" in done,
              f"({done[:260]!r})")
        check("export.files_on_the_stick",
              (DEST / ROBOT / "MAIN.LS").is_file() and (DEST / ROBOT / "OTHER.LS").is_file()
              and (DEST / "PROGS" / "PNS0002.LS").is_file())
        sets = sorted((robot_dir / "_edits").glob("*/*/edit.json"))
        newest = sets[-1].parent if sets else None
        check("export.history_gains_a_complete_copy",
              len(sets) == 2 and newest is not None
              and sorted(p.name for p in newest.iterdir()) == ["MAIN.LS", "OTHER.LS", "edit.json"],
              "(the second copy carries the first save's MAIN - one folder holds every change)")
        click(window, "#modal-root .modal", "done")
        check("export.all_clean_after", not js(window, "BV.workspace.anyDirty()"))
        # the drafts write is debounced (and hidden windows throttle timers),
        # so the pre-export snapshot - still dirty, no x - can be read first:
        # wait for the state itself, not merely for the text to appear
        kept = []
        for _ in range(60):
            drafts = bv_settings.get("ws_drafts") or {}   # its own file, not settings.json
            kept = [d for d in drafts.values() if "DO[2]=ON" in (d.get("t") or "")
                    or "DO[6]=ON" in (d.get("t") or "")]
            if len(kept) == 2 and all(d.get("x") == 1 for d in kept):
                break
            time.sleep(0.25)
        check("export.edits_survive_a_restart",
              len(kept) == 2 and all(d.get("x") == 1 for d in kept),
              "(exported edits used to be dropped from the drafts - the next launch "
              f"re-read the backup and they looked gone) ({len(kept)} kept)")

        # ---------------------------------------------------------- history
        rid = library.list_robots()["robots"][0]["id"]
        js(window, """BV.api.call('lib_open', %s, 'latest').then(function(m){
            BV.session.open(m); BV.state.setManifest(m); location.hash='#overview'; })""" % json.dumps(rid))
        check("history.picker_offered",
              bool(poll(window, "document.querySelector('.ov-datepick')?'y':''")))
        js(window, "document.querySelector('.ov-datepick').click()")
        items = poll(window, """(function(){var m=document.querySelector('.ctx-menu');
            return m ? [...m.querySelectorAll('.ctx-item')].map(function(b){
                return b.textContent;}).join(' | ') : '';})()""") or ""
        check("history.picker_lists_edited_copies_beside_backups",
              "edited (2)" in items and "edited (1)" in items and "latest" in items, f"({items!r})")
        js(window, """[...document.querySelectorAll('.ctx-menu .ctx-item')].find(function(b){
            return b.textContent.indexOf('edited (2)')>=0;}).click()""")
        banner = poll(window, "(document.querySelector('.ov-edit-banner')||{}).textContent||''") or ""
        check("history.banner_says_not_a_backup",
              "not a backup" in banner and "MAIN.LS" in banner and "OTHER.LS" in banner
              and "on the stick" in banner, f"({banner[:200]!r})")
        check("history.tab_strip_marks_it",
              bool(poll(window, "document.querySelector('.stab.active .stab-edited')?'y':''")))
        js(window, "location.hash='#programs'")
        pills = poll(window, """(function(){var n=document.querySelectorAll('.vt-row .pill.acc').length;
                                  return n>=2?n:0;})()""")
        check("history.programs_pilled_edited", pills == 2, f"({pills!r})")
        js(window, """(function(){var s=BV.workspace.currentSource();
            BV.workspace.add({root:s.root, label:s.label, file:'MAIN.LS', name:'MAIN.LS'});
            location.hash='#edit';})()""")
        gp = poll(window, """(function(){var p=[...document.querySelectorAll('.ws-robot-h .ws-src')]
            .map(function(x){return x.textContent;}).filter(function(t){return t.indexOf('edited ')===0;});
            return p.length?p[0]:'';})()""")
        check("continue.workspace_group_says_edited_copy", bool(gp), f"({gp!r})")

        # ---------------------------------------------------------- the contract
        now = {p.relative_to(SNAP).as_posix(): p.read_bytes()
               for p in SNAP.rglob("*") if p.is_file()}
        check("trust.backup_untouched", now == ORIGINAL,
              f"({sorted(set(now) ^ set(ORIGINAL))})")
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
    (SNAP / "md_ls").mkdir(parents=True)
    (SNAP / "md_ls" / "MAIN.LS").write_bytes(prog(b"MAIN", b"DO[1]=ON"))
    (SNAP / "OTHER.LS").write_bytes(prog(b"OTHER", b"DO[5]=ON"))
    (SNAP / "SUMMARY.DG").write_text(f"Robot Name     {ROBOT}\n", encoding="utf-8")
    (SNAP / "ERRALL.LS").write_bytes(
        f"ERRALL.LS       Robot Name  {ROBOT}\r\n\r\nnothing here\r\n".encode())
    (SNAP / "backup.json").write_text(json.dumps({
        "robot": ROBOT, "line": "RBB01", "plant": "FakePlant",
        "taken": "2026-09-28T08:55:04", "complete": True}), encoding="utf-8")
    for p in SNAP.rglob("*"):
        if p.is_file():
            ORIGINAL[p.relative_to(SNAP).as_posix()] = p.read_bytes()
    (STICK / "PROGS").mkdir(parents=True)
    (STICK / "PROGS" / "PNS0001.LS").write_bytes(prog(b"PNS0001", b"DO[9]=ON"))
    (STICK / "PROGS" / "ERRALL.LS").write_bytes(b"ERRALL.LS   Robot Name  RB020R01B01\r\n")
    (STICK / "MAIN.TP").write_bytes(bytes(range(64)))
    bv_settings.set_value("library_root", str(LIB))

    api = ProbeApi()
    window = webview.create_window(
        "probe", url=str(resource_path("web/index.html")),
        js_api=api, width=1400, height=900, hidden=True)
    api.bind(window)
    webview.start(probe, window, gui="edgechromium")


if __name__ == "__main__":
    main()
    sys.exit(exit_code())
