"""ui_libstate_probe - the library remembers your place, and the session strip
survives a page refresh.

Three user-visible invariants, probed end to end on a synthetic library:

  * roundtrip: opening a robot's backup from the library and coming back
    restores BOTH the fold state (a line you collapsed stays collapsed) and
    the scroll anchor (the same robot row is back at the top of the viewport,
    not the top of the tree). The anchor is asserted by ROW IDENTITY, never by
    raw scrollTop: content-visibility makes off-screen heights estimates, so
    the pixel number is the incidental and the row is the invariant.
  * refresh: a page reload (what a user does after a renderer crash) reboots
    the JS but not the server registry - the strip must re-seed itself from
    list_open_sessions, or the lost tabs are invisible, unclosable, and still
    count against MAX_OPEN_SESSIONS (field symptom: "can't open any more
    tabs" after an out-of-memory refresh). Fold state must come back too -
    that is the settings file speaking, not module memory.
  * the re-seeded tabs are REAL: closing one closes its server session.

Scroll positions are set programmatically with a manual scroll event (hidden
windows fire none natively), and the probe leaves home through the robot row's
click path, which banks the anchor synchronously - the scroll-settle debounce
also exists but hidden windows throttle timers to ~1s, so nothing waits on it."""
import json
import sys
import time
from datetime import date, timedelta

from probeutil import FAILURES, check, exit_code, isolate, js, poll, report

_TMP = isolate("bv_libstate_probe_")

import webview  # noqa: E402

from backupviewer import settings as bv_settings  # noqa: E402
from backupviewer.api import Api  # noqa: E402
from backupviewer.app import resource_path  # noqa: E402

LIB = _TMP / "lib"

FOLD_KEY = "FakePlant|||RBB01"   # the line the probe collapses (libtree's key shape)


def snap(line, robot):
    d = (date.today() - timedelta(days=5)).strftime("%Y_%m_%d")
    t = "10_00_00"
    p = LIB / "FakePlant" / line / robot / d / t
    p.mkdir(parents=True, exist_ok=True)
    (p / "SUMMARY.DG").write_text("Robot: " + robot + "\n", encoding="utf-8")
    meta = {"robot": robot, "line": line, "plant": "FakePlant",
            "taken": d.replace("_", "-") + "T" + t.replace("_", ":"),
            "type": "all of above", "files": 2, "bytes": 1000, "source": "ftp"}
    (p / "backup.json").write_text(json.dumps(meta), encoding="utf-8")


def build_tree():
    # 8 lines x 8 robots: tall enough that a mid-tree position really scrolls
    for ln in range(1, 9):
        for rb in range(1, 9):
            snap("RBB%02d" % ln, "RB%02d%dR01B01" % (ln, rb))


# the first robot row still in the viewport, by name - scrollAnchor's loop,
# reread from the outside so the assertion can't drift with the implementation
FIRST_IN_VIEW = """(function(){
    var view = document.getElementById('view');
    if (!view) return '';
    var vt = view.getBoundingClientRect().top;
    var rows = document.querySelectorAll('.lib-robot');
    for (var i = 0; i < rows.length; i++) {
        var r = rows[i].getBoundingClientRect();
        if (r.bottom > vt + 2) {
            var n = rows[i].querySelector('.lib-robot-name');
            return (n || rows[i]).textContent.slice(0, 11);
        }
    }
    return '';
})()"""

LINE_OPEN = """(function(){
    var lines = document.querySelectorAll('.lib-line');
    for (var i = 0; i < lines.length; i++) {
        var name = lines[i].querySelector('.lib-line-name');
        if (name && name.textContent === '%s')
            return lines[i].classList.contains('open') ? 'open' : 'closed';
    }
    return '';
})()"""


def click_robot(window, name):
    return js(window, """(function(){
        var rows = [].slice.call(document.querySelectorAll('.lib-robot'));
        var r = rows.filter(function(x){ return x.textContent.indexOf('%s') >= 0; })[0];
        if (!r) return '';
        r.click();
        return 'y';
    })()""" % name)


def probe(window):
    try:
        ok = poll(window, "document.querySelectorAll('.lib-robot').length >= 64 ? 'y' : ''",
                  tries=120)
        check("boot.tree_rendered", ok == "y",
              str(js(window, "document.querySelectorAll('.lib-robot').length")))

        # ---- roundtrip: fold a line, scroll deep, open a robot, come back ----
        js(window, """(function(){
            var heads = [].slice.call(document.querySelectorAll('.lib-line-h'));
            var h = heads.filter(function(x){ return x.textContent.indexOf('RBB01') >= 0; })[0];
            if (h) h.click();
        })()""")
        st = poll(window, LINE_OPEN % "RBB01")
        check("fold.collapsed", st == "closed", st)

        js(window, """(function(){
            var view = document.getElementById('view');
            view.scrollTop = Math.floor(view.scrollHeight / 2);
            view.dispatchEvent(new Event('scroll'));
        })()""")
        time.sleep(0.3)
        anchor = js(window, FIRST_IN_VIEW)
        top0 = js(window, "document.getElementById('view').scrollTop")
        check("scroll.mid_tree", bool(anchor) and (top0 or 0) > 0,
              "anchor=%r top=%s" % (anchor, top0))

        check("open.row_clicked", click_robot(window, anchor) == "y", anchor)
        ok = poll(window, "location.hash === '#overview' && BV.state.manifest ? 'y' : ''",
                  tries=60)
        check("open.backup", ok == "y", str(js(window, "location.hash")))

        js(window, "BV.goHome()")
        poll(window, "location.hash === '#home' && document.querySelector('.lib-robot') ? 'y' : ''",
             tries=60)
        time.sleep(1.0)   # lib_list repaint + anchor restore settle
        st = js(window, LINE_OPEN % "RBB01")
        check("fold.survives_roundtrip", st == "closed", st)
        back = js(window, FIRST_IN_VIEW)
        top1 = js(window, "document.getElementById('view').scrollTop")
        check("scroll.same_row_back", back == anchor,
              "left at %r, returned to %r" % (anchor, back))
        check("scroll.not_reset_to_top", (top1 or 0) > 0, str(top1))

        # the fold must reach the settings FILE before the reload phase can
        # prove anything about a reboot (the write is debounced ~0.5s, and
        # hidden windows stretch that to about a second)
        ok = poll(window, """(function(){
            BV.api.call('get_settings').then(function(s){
                window.__lf = (s && s.lib_folds &&
                               s.lib_folds['""" + FOLD_KEY + """'] === false) ? 'y' : '';
            }).catch(function(){});
            return window.__lf || '';
        })()""", tries=48)
        check("fold.saved_to_settings", ok == "y")

        # ---- refresh: a second backup, reload, the strip re-seeds ----
        check("open2.row_clicked", click_robot(window, "RB081R01B01") == "y")
        ok = poll(window, "BV.session.list.length === 2 ? 'y' : ''", tries=60)
        check("open2.two_tabs", ok == "y", str(js(window, "BV.session.list.length")))

        js(window, "location.reload()")
        time.sleep(2)
        ok = poll(window, "window.BV && BV.session && BV.session.list.length === 2 ? 'y' : ''",
                  tries=120)
        check("refresh.tabs_reseeded", ok == "y",
              str(js(window, "window.BV && BV.session ? BV.session.list.length : 'no BV'")))
        srv = poll(window, """(function(){
            BV.api.call('list_open_sessions').then(function(r){
                window.__srv = JSON.stringify(r.map(function(x){ return x.sid; }).sort());
            }).catch(function(){});
            return window.__srv || '';
        })()""", tries=24)
        strip = js(window,
                   "JSON.stringify(BV.session.list.map(function(t){ return t.sid; }).sort())")
        check("refresh.strip_matches_registry", bool(srv) and srv == strip,
              "server=%s strip=%s" % (srv, strip))

        # fold state after the reboot comes from settings.json, not module memory
        js(window, "BV.goHome()")
        poll(window, "location.hash === '#home' && document.querySelector('.lib-line') ? 'y' : ''",
             tries=60)
        st = poll(window, LINE_OPEN % "RBB01")
        check("fold.survives_reload", st == "closed", st)

        # ---- a re-seeded tab is real: closing it closes the server session ----
        js(window, """(function(){
            var tabs = [].slice.call(document.querySelectorAll('#sessionbar .stab'));
            var t = tabs.filter(function(x){
                return x.dataset.sid !== BV.session.currentSid; })[0];
            if (t) t.querySelector('.stab-x').click();
        })()""")
        ok = poll(window, """(function(){
            if (BV.session.list.length !== 1) return '';
            BV.api.call('list_open_sessions').then(function(r){
                window.__srv2 = r.length === 1 ? 'y' : '';
            }).catch(function(){});
            return window.__srv2 || '';
        })()""", tries=48)
        check("close.really_closes", ok == "y",
              "strip=%s" % js(window, "BV.session.list.length"))
    finally:
        window.destroy()


def main():
    build_tree()
    bv_settings.set_value("library_root", str(LIB))
    api = Api()
    window = webview.create_window(
        "probe", url=str(resource_path("web/index.html")), js_api=api,
        width=1280, height=860, hidden=True,
    )
    api.bind(window)
    webview.start(probe, window, gui="edgechromium")
    report()
    sys.exit(exit_code())


if __name__ == "__main__":
    main()
