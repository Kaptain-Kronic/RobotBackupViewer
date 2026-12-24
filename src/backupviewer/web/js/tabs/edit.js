/* tabs/edit.js - the multi-robot EDIT WORKSPACE (#edit).

   A shell screen (like home): it owns the whole window and renders with zero
   backups open, because a working set spans robots while the tabbar and
   BV.tabState are per-backup. It replaces the old in-place edit toggle that
   lived in the programs tab - one editing surface, no drift.

   Layout: [rail] | panes | [navigator], both side panels collapsible, every
   divider draggable. The split is DERIVED, never toggled: a second pane exists
   exactly while it holds tabs, so dropping a program on the right edge opens it
   and closing the last tab folds it away. Programs are read and exported
   through the path-addressed ws_* endpoints (BV.workspace), so the workspace
   never opens a session.

   Editor instances are CACHED per program and their DOM re-attached on every
   re-render, so undo history, caret and scroll survive closing a tab, switching
   panes and a whole route away. They are dropped only when the program leaves
   the workspace.

   All state here is MODULE-LEVEL - route() rebuilds the DOM on every hash
   change, so nothing may live in the DOM alone. */
(function () {
  "use strict";

  /* the pane LAYOUT is a tree: a leaf holds tabs, a split holds two kids in a
     row (side by side) or a column (stacked) with draggable sizes. Up to
     MAX_PANES leaves; dropping on a pane's EDGE splits it in that direction,
     the center lands in its tabs. An emptied leaf folds away and a single-kid
     split collapses - still derived, never toggled. */
  var MAX_PANES = 4;
  var treeSeq = 0;
  function mkLeaf(tabs) {
    return { id: "L" + (++treeSeq), leaf: true, tabs: tabs || [], active: 0 };
  }

  var st = {
    tree: mkLeaf([]),
    activeLeaf: null,        /* leaf id; fixed up by normalizeTree */
    railOpen: true,
    navOpen: true,
    railTab: "set",          /* set | find */
    setFolds: {},            /* working-set robot folds */
    frFolds: {},             /* find-result folds */
    details: {},             /* leaf id -> attrs/positions panel open */
    detH: {},                /* leaf id -> details panel px height */
    navSeg: "calls",         /* calls | labels */
    /* the rail's selection: a set of ENTRY IDS (stable across renames, unlike
       a row index or a name), plus the row a shift-range measures from. Ids,
       not nodes: renderWorkingSet() re-runs on every keystroke in an editor. */
    sel: {}, selAnchor: null,
  };
  st.activeLeaf = st.tree.id;
  var closedTabs = [];       /* ctrl+shift+t: [{entryId, leafId}], newest last */
  var fr = {
    find: "", repl: "",
    matchCase: false, wholeWord: false,
    ignoreComment: true,     /* R[21] also matches R[21:ANY] and R[21:OFF:ANY] */
    excludeRemarks: false,   /* default shows EVERYTHING; ticking hides !-and-// lines */
    optsOpen: false,         /* the ▸ caret: options + replace fold away by default */
  };

  var editors = {};          /* key -> the cached BV.lsEditor instance */
  var namesByRoot = {};      /* root -> {STEM: true} for honest CALL resolution */
  var el = {};
  var drag = null;

  function keyOf(t) { return t.id; }   /* stable: a rename must not orphan a tab */

  /* ---- tree walkers ---- */
  function leaves(node, out) {
    node = node || st.tree;
    out = out || [];
    if (node.leaf) out.push(node);
    else node.kids.forEach(function (k) { leaves(k, out); });
    return out;
  }
  function leafById(id, node) {
    node = node || st.tree;
    if (node.id === id) return node.leaf ? node : null;
    if (node.leaf) return null;
    for (var i = 0; i < node.kids.length; i++) {
      var f = leafById(id, node.kids[i]);
      if (f) return f;
    }
    return null;
  }
  function parentOf(id, node) {
    node = node || st.tree;
    if (node.leaf) return null;
    for (var i = 0; i < node.kids.length; i++) {
      if (node.kids[i].id === id) return node;
      var f = parentOf(id, node.kids[i]);
      if (f) return f;
    }
    return null;
  }
  function activeLeafObj() {
    return leafById(st.activeLeaf) || leaves()[0];
  }

  /* ---- the working set's selection ---- */
  function selIds() { return Object.keys(st.sel); }
  function selCount() { return selIds().length; }
  function selEntries() {
    return selIds().map(function (id) { return BV.workspace.byId(id); }).filter(Boolean);
  }
  function setSel(ids) {
    st.sel = {};
    (ids || []).forEach(function (id) { st.sel[id] = true; });
  }
  /* an id can outlive its entry (removed here, renamed away by find/replace, a
     workspace cleared elsewhere, a set restored from settings). Prune on every
     paint so a stale id can never inflate the count or resurrect a row. */
  function pruneSel() {
    var live = {};
    BV.workspace.entries().forEach(function (e) { live[e.id] = true; });
    selIds().forEach(function (id) { if (!live[id]) delete st.sel[id]; });
    if (st.selAnchor && !live[st.selAnchor]) st.selAnchor = null;
  }
  /* the rail top to bottom, a folded group contributing nothing. A shift-range
     runs over THIS list, so one shift-click can never sweep up forty programs
     you cannot see. Folding does not clear the selection (find/replace keeps
     its ticks across a fold too) - the rail head says "N of M selected", so
     nothing is ever armed and invisible at the same time. */
  function visibleEntries() {
    var out = [];
    BV.workspace.byRobot().forEach(function (g) {
      if (st.setFolds[g.root]) return;
      g.programs.forEach(function (e) { out.push(e); });
    });
    return out;
  }

  /* ------------------------------------------------------------------ *
   * render
   * ------------------------------------------------------------------ */
  var prefsRead = false;
  function readPrefs() {
    if (prefsRead) return;
    prefsRead = true;
    var s = BV.state.settings || {};
    if (s.ws_panels) {
      st.railOpen = s.ws_panels.rail !== false;
      st.navOpen = s.ws_panels.nav !== false;
    }
    /* (ws_split is dead - the split is derived from pane 1's tabs now. The
       stale settings key is left alone rather than bought with a migration.) */
  }

  function render(view, toolbar, params) {
    BV.workspace.load();
    readPrefs();
    view.classList.add("no-pad");
    el = {};

    var bar = BV.el("div", { style: "display:flex;gap:.6rem;align-items:center;flex-wrap:wrap" });
    el.counts = BV.el("span", { class: "dim", style: "font-size:.78rem" });
    bar.appendChild(el.counts);
    bar.appendChild(BV.el("span", { style: "flex:1" }));
    /* the inline pane diff: diff… arms pick-two, the stats + prev/next ride
       here while it is on. Always offered - picking opens what it needs. */
    el.diffStats = BV.el("span", { class: "ws-diffstats",
      style: "display:flex;gap:.3rem;align-items:center" });
    bar.appendChild(el.diffStats);
    el.armHint = BV.el("span", { class: "ws-armhint" });
    bar.appendChild(el.armHint);
    el.qcHint = BV.el("span", { class: "ws-armhint" });
    bar.appendChild(el.qcHint);
    el.qcBtn = BV.el("button", { class: "btn",
      title: "shuttle code between open programs: highlight to copy, then " +
             "highlight (or double-click) in another program to paste - the " +
             "clip clears after each paste, and it works in both directions" },
      "quick copy");
    el.qcBtn.addEventListener("click", function () {
      qc.on = !qc.on;
      if (!qc.on) { qc.text = null; qc.srcKey = null; }
      syncQcUi();
    });
    bar.appendChild(el.qcBtn);
    el.diffPrev = BV.el("button", { class: "btn", title: "previous difference" }, "↑");
    el.diffNext = BV.el("button", { class: "btn", title: "next difference" }, "↓");
    el.diffPrev.style.display = el.diffNext.style.display = "none";
    el.diffPrev.addEventListener("click", function () { jumpDiff(-1); });
    el.diffNext.addEventListener("click", function () { jumpDiff(1); });
    bar.appendChild(el.diffPrev);
    bar.appendChild(el.diffNext);
    el.diffBtn = BV.el("button", { class: "btn",
      title: "mark the differences between two programs inside their editors, " +
             "live while you edit - click it, then pick the two" }, "diff…");
    el.diffBtn.addEventListener("click", function () {
      if (pd.on) { clearPaneDiff(); renderPanes(); return; }
      pd.armed = !pd.armed;
      pd.picked = [];
      renderPanes();
    });
    bar.appendChild(el.diffBtn);
    el.reviewBtn = BV.el("button", { class: "btn",
      title: "original vs edited for every program - body, attributes, points and renames" },
      "review…");
    el.reviewBtn.addEventListener("click", function () { showReview(); });
    bar.appendChild(el.reviewBtn);
    /* save = record the edits in each robot's HISTORY in the library (an
       "edited" entry beside its backups - edits.py); export = write them to
       a folder or stick. Neither ever touches a robot or a backup. */
    el.saveBtn = BV.el("button", { class: "btn",
      title: "keep these edits in each robot's history in the library - an " +
             "\"edited\" entry beside its backups (ctrl+s). Nothing is written " +
             "to a robot or into a backup." }, "save");
    el.saveBtn.addEventListener("click", function () { showSave(); });
    bar.appendChild(el.saveBtn);
    el.exportBtn = BV.el("button", { class: "btn primary" }, "export…");
    el.exportBtn.addEventListener("click", showExport);
    bar.appendChild(el.exportBtn);
    toolbar.appendChild(bar);

    var shell = BV.el("div", { class: "ws" });
    view.appendChild(shell);
    el.shell = shell;
    renderShell();
    updateCounts();
    syncQcUi();
    return true;
  }

  /* the three columns, honouring the two collapse toggles */
  function renderShell() {
    var shell = el.shell;
    shell.innerHTML = "";

    if (st.railOpen) {
      var rail = BV.el("div", { class: "ws-rail" });
      var savedW = BV.state.settings && BV.state.settings.ws_rail_w;
      if (savedW) rail.style.width = savedW + "px";
      el.rail = rail;
      el.railTabs = BV.el("div", { class: "ws-railtabs" });
      el.railHead = BV.el("div", { class: "ws-railhead" });
      el.railBody = BV.el("div", { class: "ws-railbody" });
      rail.appendChild(el.railTabs);
      rail.appendChild(el.railHead);
      rail.appendChild(el.railBody);
      shell.appendChild(rail);
      shell.appendChild(makeResizer(function (dx, startW) {
        var w = Math.max(176, Math.min(736, startW + dx));
        rail.style.width = w + "px";
        return w;
      }, function (w) {
        BV.api.call("set_setting", "ws_rail_w", w).catch(function () {});
        if (BV.state.settings) BV.state.settings.ws_rail_w = w;
      }, function () { return rail.getBoundingClientRect().width; }));
      renderRail();
    } else {
      shell.appendChild(stub("rail", "working set / find", function () {
        st.railOpen = true; persistPanels(); renderShell();
      }));
    }

    el.work = BV.el("div", { class: "ws-work" });
    shell.appendChild(el.work);

    if (st.navOpen) {
      shell.appendChild(makeResizer(function (dx, startW) {
        var w = Math.max(160, Math.min(640, startW - dx));
        el.nav.style.width = w + "px";
        return w;
      }, function (w) {
        BV.api.call("set_setting", "ws_nav_w", w).catch(function () {});
        if (BV.state.settings) BV.state.settings.ws_nav_w = w;
      }, function () { return el.nav.getBoundingClientRect().width; }));
      el.nav = BV.el("div", { class: "ws-nav" });
      var navW = BV.state.settings && BV.state.settings.ws_nav_w;
      if (navW) el.nav.style.width = navW + "px";
      shell.appendChild(el.nav);
    } else {
      shell.appendChild(stub("nav", "calls / labels", function () {
        st.navOpen = true; persistPanels(); renderShell();
      }));
    }

    renderPanes();
  }

  function stub(side, title, onOpen) {
    var s = BV.el("div", { class: "ws-stub", title: "show " + title },
      side === "rail" ? "»" : "«");
    s.addEventListener("click", onOpen);
    return s;
  }
  function persistPanels() {
    BV.api.call("set_setting", "ws_panels",
      { rail: st.railOpen, nav: st.navOpen }).catch(function () {});
  }

  function makeResizer(onMove, onDone, startValue) {
    var rz = BV.el("div", { class: "ws-resizer", title: "drag to resize" });
    rz.addEventListener("mousedown", function (e) {
      e.preventDefault();
      var x0 = e.clientX, start = startValue(), cur = start;
      rz.classList.add("dragging");
      function mv(ev) { cur = onMove(ev.clientX - x0, start); }
      function up() {
        document.removeEventListener("mousemove", mv);
        document.removeEventListener("mouseup", up);
        rz.classList.remove("dragging");
        if (onDone) onDone(cur);
      }
      document.addEventListener("mousemove", mv);
      document.addEventListener("mouseup", up);
    });
    return rz;
  }

  function updateCounts() {
    if (!el.counts) return;
    /* CHANGED, not dirty: what an export writes is everything that differs
       from its source - a rename with no buffer edit included (gating on
       buffer dirt made a rename-only set unexportable), and a program that
       was already saved or exported too (gating on "since the last export"
       made a saved edit impossible to put on a stick). Save is the one gated
       on unsaved work: re-saving what history already holds adds nothing. */
    var n = BV.workspace.count(), d = BV.workspace.changedCount();
    var unsaved = BV.workspace.unsavedRoots().length;
    /* an import batch is not a robot - it is counted as what it is */
    var groups = BV.workspace.byRobot();
    var imports = groups.filter(isImportGroup).length;
    var robots = groups.length - imports;
    el.counts.textContent = n
      ? (robots ? robots + (robots === 1 ? " robot · " : " robots · ") : "") +
        (imports ? imports + (imports === 1 ? " import · " : " imports · ") : "") +
        n + " programs" + (d ? " · " + d + " edited" : "")
      : "nothing in the workspace yet";
    el.exportBtn.textContent = d ? "export " + d + " file" + (d === 1 ? "" : "s") + "…" : "export…";
    el.exportBtn.disabled = !d;
    if (el.saveBtn) el.saveBtn.disabled = !unsaved;
    /* review stays available while anything is IN the workspace: a review of a
       clean program answers "no changes" plainly instead of being unreachable */
    if (el.reviewBtn) el.reviewBtn.disabled = !n;
  }
  /* counts are safe any time; the RAIL must never be rebuilt while find owns
     it, or clicking a result would destroy the list being worked through */
  function afterChange() {
    updateCounts();
    if (st.railTab === "set" && st.railOpen) renderWorkingSet();
  }
  /* dirty dots without touching the rest of the DOM */
  function refreshDirtyMarks() {
    if (!el.paneEls) return;
    leaves().forEach(function (l) {
      var pEl = el.paneEls[l.id];
      if (!pEl) return;
      var tabs = pEl.querySelectorAll(".ws-tab");
      l.tabs.forEach(function (t, ti) {
        var tab = tabs[ti];
        if (!tab) return;
        var dirty = BV.workspace.dirty(t);
        var dot = tab.querySelector(".dot");
        if (dirty && !dot) tab.insertBefore(BV.el("span", { class: "dot" }), tab.querySelector(".x"));
        else if (!dirty && dot) dot.parentNode.removeChild(dot);
      });
    });
  }

  /* ------------------------------------------------------------------ *
   * rail: working set
   * ------------------------------------------------------------------ */
  function renderRail(prefill) {
    if (!st.railOpen) return;
    el.railTabs.innerHTML = "";
    [["set", "working set"], ["find", "find/replace"]].forEach(function (t) {
      var b = BV.el("div", { class: "ws-railtab" + (st.railTab === t[0] ? " active" : "") }, t[1]);
      b.addEventListener("click", function () {
        if (st.railTab === t[0]) return;
        st.railTab = t[0];
        renderRail();
      });
      el.railTabs.appendChild(b);
    });
    var hide = BV.el("div", { class: "ws-railtab ws-hidetab", title: "hide this panel" }, "«");
    hide.addEventListener("click", function () {
      st.railOpen = false; persistPanels(); renderShell();
    });
    el.railTabs.appendChild(hide);
    /* find STAPLES its inputs and foot: the railbody becomes a flex host so
       the results list is the only scroller (the working set keeps the plain
       scrolling railbody) */
    el.railBody.classList.toggle("fp-host", st.railTab === "find");
    if (st.railTab === "find") renderFind(prefill);
    else renderWorkingSet();
  }

  function headText() {
    var n = BV.workspace.count(), s = selCount();
    return s ? s + " of " + n + " selected" : n + " programs";
  }

  function renderWorkingSet() {
    pruneSel();
    el.railHead.innerHTML = "";
    el.headCount = BV.el("span", null, headText());
    el.railHead.appendChild(el.headCount);
    /* bulk intake: search the WHOLE library for programs by name and add the
       hits in one go - the "same program on 22 robots" job. Offered even on
       an empty workspace; that is exactly when it earns its keep. */
    var fnd = BV.el("button", { class: "btn",
      style: "margin-left:auto;padding:.1rem .4rem;font-size:.7rem",
      title: "search every library robot's backup for programs by name and " +
             "add them in bulk (KEYPLC finds S01KEYPLCTRG and S62KEYPLCTRG alike)" },
      "find…");
    fnd.addEventListener("click", showProgramFinder);
    el.railHead.appendChild(fnd);
    /* intake from OUTSIDE the library: .LS files off a stick or a share.
       Dropping files or a folder anywhere on the workspace does the same. */
    var imp = BV.el("button", { class: "btn",
      style: "padding:.1rem .4rem;font-size:.7rem",
      title: "bring .LS programs in from outside the library - a USB stick, a " +
             "share. They are copied in first, so the stick can come out. " +
             "(dropping files or a folder on the workspace does the same)" },
      "import…");
    imp.addEventListener("click", pickImport);
    el.railHead.appendChild(imp);
    if (BV.workspace.count()) {
      var clr = BV.el("button", { class: "btn",
        style: "padding:.1rem .4rem;font-size:.7rem",
        title: "remove everything from the workspace" }, "clear");
      clr.addEventListener("click", function () {
        if (BV.workspace.anyDirty() &&
            !window.confirm("There are unsaved edits. Discard them?")) return;
        BV.workspace.entries().forEach(function (e) { dropEditor(e); });
        BV.workspace.clear();
        setSel([]);
        st.selAnchor = null;
        st.tree = mkLeaf([]);
        st.activeLeaf = st.tree.id;
        st.details = {};
        st.detH = {};
        closedTabs = [];
        renderPanes();
        afterChange();
      });
      el.railHead.appendChild(clr);
    }

    el.railBody.innerHTML = "";
    el.progRows = [];
    el.groupHeads = {};
    var groups = BV.workspace.byRobot();
    if (!groups.length) {
      el.railBody.appendChild(BV.el("div", { class: "ws-empty" },
        '<div class="big">the workspace is empty</div>' +
        '<div class="hint">add programs from the programs tab, a compare, ' +
        "or right-click a robot in the library — or import .LS files " +
        "from a stick</div>"));
      return;
    }
    groups.forEach(function (g) {
      var folded = !!st.setFolds[g.root];
      var dirtyN = g.programs.filter(function (e) {
        return BV.workspace.dirty(e);
      }).length;
      var h = BV.el("div", { class: "ws-robot-h", title: g.root });
      h.appendChild(BV.el("span", { class: "caret" }, folded ? "▸" : "▾"));
      h.appendChild(BV.el("span", { class: "nm" }, BV.esc(g.label)));
      var sp = sourcePill(g.root);
      if (sp) h.appendChild(sp);
      el.groupHeads[g.root] = h;
      var right = BV.el("span",
        { style: "margin-left:auto;display:flex;gap:.3rem;align-items:center" });
      if (dirtyN) right.innerHTML = BV.pill(dirtyN + " edited", "warn");
      right.appendChild(BV.el("span", { class: "dim", style: "font-size:.7rem" },
        String(g.programs.length)));
      h.appendChild(right);
      h.addEventListener("click", function () {
        st.setFolds[g.root] = !folded;
        renderWorkingSet();
      });
      el.railBody.appendChild(h);
      if (folded) return;

      g.programs.forEach(function (e) {
        var dirty = BV.workspace.dirty(e);
        var row = BV.el("div", { class: "ws-prog", draggable: "true", title: e.file });
        if (pd.armed) row.classList.add("pickable");
        if (st.sel[keyOf(e)]) row.classList.add("sel");
        if (st.selAnchor === keyOf(e)) row.classList.add("anchor");
        row.innerHTML = '<span class="dot' + (dirty ? " dirty" : "") + '"></span>' +
          '<span class="nm">' + BV.esc(BV.workspace.displayName(e)) + "</span>";
        var more = BV.el("span", { class: "rm",
          title: "actions (or right-click the row)" }, "⋯");
        more.addEventListener("click", function (ev) {
          ev.stopPropagation();
          rowMenu(more, e, dirty);
        });
        row.appendChild(more);
        /* one menu for the ⋯ button AND right-click on the row (home.js does
           the same for library rows). Anchored to a POINT, not to the ⋯ node:
           the rail can be rebuilt under an open menu, and BV.menu's dismissal
           holds on to an element anchor. */
        row.addEventListener("contextmenu", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          /* right-clicking OUTSIDE the selection means "I mean this one": it
             re-selects that row first, so a menu can never act on rows you had
             forgotten were lit. */
          if (!st.sel[keyOf(e)]) {
            setSel([keyOf(e)]);
            st.selAnchor = keyOf(e);
            paintSelection();
          }
          if (selCount() > 1) multiMenu({ x: ev.clientX, y: ev.clientY });
          else rowMenu({ x: ev.clientX, y: ev.clientY }, e, dirty);
        });
        row.addEventListener("click", function (ev) {
          if (pd.armed) { pickForDiff(e); return; }
          clickRow(e, ev);
        });
        row.addEventListener("dblclick", function () {
          if (pd.armed) return;
          openTab(e);
        });
        row.addEventListener("dragstart", function (ev) {
          drag = { kind: "prog", entry: e };
          try { ev.dataTransfer.setData("text/plain", e.name); } catch (x2) {}
        });
        row.addEventListener("dragend", function () { drag = null; hideDrop(); });
        el.railBody.appendChild(row);
        /* node <-> id pairs live HERE, never in a data attribute: an entry id
           contains BV.KEYSEP, which is a NUL. */
        el.progRows.push({ el: row, id: keyOf(e) });
      });
    });
    /* what each source IS arrives async (once per root) - its pill is added
       to the header IN PLACE: rebuilding the rail here could land between the
       two halves of a double-click and eat the open (the rail lesson) */
    BV.workspace.fetchSources(groups.map(function (g) { return g.root; })).then(function (fresh) {
      if (!fresh || !el.groupHeads) return;
      Object.keys(el.groupHeads).forEach(function (root) {
        var head = el.groupHeads[root];
        if (!head.isConnected || head.querySelector(".ws-src")) return;
        var pill = sourcePill(root);
        if (pill) head.insertBefore(pill, head.querySelector(".nm").nextSibling);
      });
    });
  }

  /* ---- sources: what a working-set group came from ---- */
  function fmtWhen(t) { return t ? String(t).replace("T", " ").slice(0, 16) : ""; }
  function shortWhen(t) { return t ? String(t).replace("T", " ").slice(5, 16) : ""; }
  function isImportGroup(g) {
    return g.programs.some(function (e) { return e.origin === "import"; });
  }
  /* the header pill for a source that is not a plain library backup - an
     edited copy from a robot's history, an import, a folder that is gone */
  function sourcePill(root) {
    var si = BV.workspace.sourceInfo(root);
    if (!si) return null;
    var p = null;
    if (si.kind === "edit") {
      p = BV.pill.node("edited " + shortWhen(si.when), "acc");
      p.title = "an edited copy from this robot's history, saved " + fmtWhen(si.when) +
        (si.base_when ? ", on the backup of " + fmtWhen(si.base_when) : "") +
        (si.base_missing ? " - that backup is no longer in the library" : "") +
        (si.note ? "\nnote: " + si.note : "");
    } else if (si.kind === "import") {
      p = BV.pill.node("imported", "ghost");
      p.title = "copied in from " + (si.source || "outside the library") +
        (si.when ? " at " + fmtWhen(si.when) : "") + " - the stick can come out";
    } else if (si.kind === "missing") {
      p = BV.pill.node("gone", "err");
      p.title = "this source folder is no longer there";
    }
    if (p) p.classList.add("ws-src");
    return p;
  }
  /* what an entry's ORIGINAL honestly is: an edited copy and an import are
     not backups, so the review never calls them one (a backup opened from a
     folder outside the library still is one) */
  function originWord(root, short) {
    var si = BV.workspace.sourceInfo(root);
    var k = si ? si.kind : "backup";
    if (k === "edit") return short ? "saved edit" : "the edited copy saved " + fmtWhen(si.when);
    if (k === "import") return short ? "imported copy" : "the imported copy";
    return short ? "backup" : "the backup";
  }

  /* ------------------------------------------------------------------ *
   * import: programs from OUTSIDE the library
   *
   * The import… picker and a drop anywhere on the workspace both land in
   * importPaths. The backend COPIES the programs into the app's own imports
   * folder before anything opens them (edits.py): a pulled stick, or a file
   * someone changes on it, must never move an open editor's baseline. Each
   * source folder becomes its own group, pilled "imported"; a stick file
   * already imported with the same bytes is not added twice.
   * ------------------------------------------------------------------ */
  function pickImport() {
    BV.api.call("ws_import_pick").then(function (paths) {
      if (paths && paths.length) importPaths(paths);
    }).catch(function (e) { BV.toast("import failed: " + (e.message || e), 4500); });
  }

  function importPaths(paths) {
    if (!paths || !paths.length) return;
    BV.api.call("ws_import_files", paths).then(function (res) {
      var added = [], twins = 0;
      (res.batches || []).forEach(function (b) {
        (b.programs || []).forEach(function (p) {
          if (BV.workspace.hasImport(p.source, p.sha1)) { twins++; return; }
          var made = BV.workspace.add({ root: b.root, label: b.label, file: p.file,
            name: p.name, origin: "import", source: p.source, sha1: p.sha1 });
          if (made) added.push(made);
        });
      });
      afterChange();
      if (added.length) openTab(added[0]);
      reportImport(res, added.length, twins);
    }).catch(function (e) { BV.toast("import failed: " + (e.message || e), 4500); });
  }

  function reportImport(res, n, twins) {
    var rej = res.rejected || [];
    var bits = [n ? "imported " + n + " program" + (n === 1 ? "" : "s")
                  : "nothing new imported"];
    if (twins) bits.push(twins + " already in the workspace");
    if (res.skipped) {
      bits.push(res.skipped + " other file" + (res.skipped === 1 ? "" : "s") + " left alone");
    }
    if (res.truncated) bits.push("stopped at the import limit");
    if (!rej.length) { BV.toast(bits.join(" · "), 3500); return; }
    /* refusals are listed with their reasons - never a silent drop */
    var body = BV.el("div", { class: "ws-imp" });
    body.appendChild(BV.el("div", { style: "margin-bottom:.5rem" }, BV.esc(bits.join(" · "))));
    body.appendChild(BV.el("div", { class: "dim", style: "font-size:.8rem;margin-bottom:.3rem" },
      "not imported:"));
    rej.forEach(function (r) {
      body.appendChild(BV.el("div", { class: "ws-imp-row", title: r.path },
        '<span class="nm">' + BV.esc(String(r.path).split(/[\\/]/).pop()) + "</span>" +
        '<span class="dim">' + BV.esc(r.reason) + "</span>"));
    });
    var acts = BV.el("div", { style: "display:flex;justify-content:flex-end;margin-top:.8rem" });
    var ok = BV.el("button", { class: "btn primary" }, "ok");
    acts.appendChild(ok);
    body.appendChild(acts);
    var m = BV.modal("import", body);
    ok.addEventListener("click", function () { m.close(true); });
  }

  /* ------------------------------------------------------------------ *
   * rename / duplicate / create
   *
   * A rename is export-time only: the source stays untouched (as everything
   * here does) and the export writes <newname>.LS with its /PROG header
   * repointed to match. A duplicate is a SECOND entry on the same source with
   * its own name and its own buffer - and a duplicate with an empty body is
   * the honest "new program", because the header it inherits is one this
   * controller already accepted.
   * ------------------------------------------------------------------ */
  function askName(title, initial, hint, onOk) {
    var body = BV.el("div");
    if (hint) body.appendChild(BV.el("div", { class: "dim", style: "font-size:.8rem;margin-bottom:.5rem" }, hint));
    var inp = BV.el("input", { type: "text", spellcheck: "false",
      style: "width:100%;box-sizing:border-box;font-family:var(--font-mono);" +
             "background:var(--bg);color:var(--text);border:1px solid var(--edge);" +
             "border-radius:4px;padding:.3rem .5rem" });
    inp.value = initial || "";
    body.appendChild(inp);
    var err = BV.el("div", { style: "color:var(--error);font-size:.76rem;min-height:1.1em;margin-top:.3rem" });
    body.appendChild(err);
    var acts = BV.el("div", { style: "display:flex;gap:.5rem;justify-content:flex-end;margin-top:.6rem" });
    var cancel = BV.el("button", { class: "btn" }, "cancel");
    var ok = BV.el("button", { class: "btn primary" }, "ok");
    acts.appendChild(cancel);
    acts.appendChild(ok);
    body.appendChild(acts);
    var m = BV.modal(title, body, {
      onKey: function (e, close) {
        if (e.key === "Enter") { submit(); return true; }
        return false;
      },
    });
    function submit() {
      var v = inp.value.trim();
      var why = onOk(v);
      if (why) { err.textContent = why; return; }
      m.close(true);
    }
    cancel.addEventListener("click", function () { m.close(true); });
    ok.addEventListener("click", submit);
    setTimeout(function () { try { inp.focus(); inp.select(); } catch (e) {} }, 0);
  }

  function baseName(e) {
    return (e.saveAs || e.name).replace(/\.[Ll][Ss]$/, "");
  }

  /* plain = only this - ctrl = toggle - shift = range from the anchor -
     ctrl+shift = add the range.

     This repaints CLASSES rather than calling renderWorkingSet(): replacing
     the row node between the two halves of a double-click eats the dblclick
     that opens the program, which is exactly what the old single-selection
     click did. */
  function clickRow(e, ev) {
    var id = keyOf(e);
    if (ev.shiftKey && st.selAnchor) {
      var list = visibleEntries().map(keyOf);
      var a = list.indexOf(st.selAnchor), b = list.indexOf(id);
      if (a >= 0 && b >= 0) {
        if (!(ev.ctrlKey || ev.metaKey)) st.sel = {};
        for (var i = Math.min(a, b); i <= Math.max(a, b); i++) st.sel[list[i]] = true;
        /* the anchor STAYS: shift again re-measures from the same origin, the
           way every file list behaves */
        paintSelection();
        return;
      }
      /* the anchor sits inside a folded group - fall through to a plain click */
    }
    if (ev.ctrlKey || ev.metaKey) {
      if (st.sel[id]) delete st.sel[id]; else st.sel[id] = true;
    } else {
      setSel([id]);
    }
    st.selAnchor = id;
    paintSelection();
  }

  function paintSelection() {
    (el.progRows || []).forEach(function (r) {
      r.el.classList.toggle("sel", !!st.sel[r.id]);
      r.el.classList.toggle("anchor", st.selAnchor === r.id);
    });
    if (el.headCount) el.headCount.textContent = headText();
  }

  /* THE way a program leaves the workspace: the ⋯ item, the multi-select menu
     and the Delete key all land here, so the unsaved-work guard and the
     editor/tab teardown can never drift apart. */
  function removeEntries(list) {
    list = (list || []).filter(Boolean);
    if (!list.length) return false;
    var dirty = list.filter(function (e) { return BV.workspace.dirty(e); });
    if (dirty.length && !window.confirm(dirty.length === 1
        ? "Discard unsaved edits to " + BV.workspace.displayName(dirty[0]) + "?"
        : "Discard unsaved edits to " + dirty.length + " programs?")) return false;
    list.forEach(function (e) {
      dropEditor(e);
      closeEverywhere(e);
      BV.workspace.remove(e.id);
      delete st.sel[keyOf(e)];
    });
    st.selAnchor = null;
    renderPanes();
    afterChange();
    return true;
  }

  /* ------------------------------------------------------------------ *
   * the program finder: one pattern, every robot, add in bulk
   *
   * The "adjust KEYPLCTRG on all 22 robots" job used to be a per-robot
   * open -> programs -> sort -> tick -> add crawl. Now: search the pattern
   * across every library backup (ws_find_programs - no sessions), get the
   * hits grouped per robot with everything PRE-TICKED (you searched for
   * exactly this), untick strays, add. Substring by default, * for
   * wildcards, case never matters.
   * ------------------------------------------------------------------ */
  function showProgramFinder() {
    var body = BV.el("div", { class: "pf" });
    var row = BV.el("div", { class: "pf-row" });
    var inp = BV.el("input", { type: "text", spellcheck: "false",
      placeholder: "program name or a piece of it — * for wildcards" });
    var goBtn = BV.el("button", { class: "btn primary" }, "search");
    row.appendChild(inp);
    row.appendChild(goBtn);
    body.appendChild(row);
    var out = BV.el("div", { class: "pf-out" });
    body.appendChild(out);
    var foot = BV.el("div", { class: "pf-foot" });
    var info = BV.el("span", { class: "dim", style: "flex:1;font-size:.75rem" });
    var addBtn = BV.el("button", { class: "btn primary" }, "add");
    addBtn.disabled = true;
    foot.appendChild(info);
    foot.appendChild(addBtn);
    body.appendChild(foot);

    var m = BV.modal("find programs across the library", body, {
      onKey: function (e) {
        if (e.key === "Enter" && document.activeElement === inp) {
          search();
          return true;
        }
        return false;
      },
    });
    m.el.classList.add("pf-modal");

    var picks = BV.checklist({ onChange: updateAdd });
    var found = [];
    function keyFor(g, p) { return g.root + "|" + p.file; }
    function updateAdd() {
      var n = picks.size();
      addBtn.textContent = "add " + n + " program" + (n === 1 ? "" : "s");
      addBtn.disabled = !n;
    }
    function search() {
      var pat = inp.value.trim();
      if (!pat) return;
      out.innerHTML = '<div class="dim" style="padding:.6rem;font-size:.78rem">searching every backup…</div>';
      addBtn.disabled = true;
      BV.api.call("ws_find_programs", pat).then(function (res) {
        if (!document.body.contains(out)) return;       /* closed mid-search */
        found = res.groups || [];
        picks.clear();
        out.innerHTML = "";
        var skipNote = res.skipped
          ? " · " + res.skipped + " robot" + (res.skipped === 1 ? "" : "s") + " skipped (no readable backup)"
          : "";
        if (!found.length) {
          out.innerHTML = '<div class="dim" style="padding:.6rem;font-size:.78rem">' +
            "nothing matches across " + res.searched + " robots" + BV.esc(skipNote) + "</div>";
          info.textContent = "";
          updateAdd();
          return;
        }
        found.forEach(function (g) {
          var keys = g.programs.map(function (p) { return keyFor(g, p); });
          var h = BV.el("div", { class: "pf-rb" });
          if (keys.length > 1) {
            h.appendChild(picks.group(BV.el("input", { type: "checkbox", class: "lf-check" }),
              function () { return keys; }, "rb:" + g.root));
          }
          h.appendChild(BV.el("span", { class: "nm" }, BV.esc(g.label || g.robot)));
          if (g.line) h.appendChild(BV.el("span", { class: "ln" }, BV.esc(g.line)));
          h.appendChild(BV.el("span", { class: "n" }, String(g.programs.length)));
          out.appendChild(h);
          g.programs.forEach(function (p) {
            var r2 = BV.el("label", { class: "pf-ln" });
            r2.appendChild(picks.bind(BV.el("input", { type: "checkbox", class: "lf-check" }), keyFor(g, p)));
            r2.appendChild(BV.el("span", { class: "nm" }, BV.esc(p.name)));
            if (p.comment) r2.appendChild(BV.el("span", { class: "cm" }, BV.esc(p.comment)));
            out.appendChild(r2);
          });
          /* found = wanted: everything starts ticked, strays get unticked */
          keys.forEach(function (k) { picks.set(k, true); });
        });
        picks.sync();
        info.textContent = res.total + " program" + (res.total === 1 ? "" : "s") +
          " on " + found.length + " robot" + (found.length === 1 ? "" : "s") + skipNote;
        updateAdd();
      }).catch(function (e) {
        if (!document.body.contains(out)) return;
        out.innerHTML = '<div class="dim" style="padding:.6rem;font-size:.78rem">search failed: ' +
          BV.esc(e.message || e) + "</div>";
      });
    }
    goBtn.addEventListener("click", search);
    addBtn.addEventListener("click", function () {
      var chosen = {};
      picks.selected().forEach(function (k) { chosen[k] = true; });
      var entries = [];
      found.forEach(function (g) {
        g.programs.forEach(function (p) {
          if (chosen[keyFor(g, p)]) {
            entries.push({ root: g.root, label: g.label, file: p.file, name: p.name });
          }
        });
      });
      var n = BV.workspace.addMany(entries);
      m.close(true);
      BV.toast(n ? "added " + n + " program" + (n === 1 ? "" : "s") + " to the workspace"
                 : "already all in the workspace");
      afterChange();
    });
    setTimeout(function () { try { inp.focus(); } catch (e) {} }, 0);
  }

  /* the menu for a SET. Deliberately one item: rename and duplicate have no
     sane bulk form, and everything else here acts on one program. */
  function multiMenu(at) {
    var list = selEntries(), n = list.length;
    BV.menu(at, [
      { label: "remove " + n + " programs from workspace (del)", danger: true,
        onClick: function () { removeEntries(list); } },
    ]);
  }

  function rowMenu(anchor, e, dirty) {
    var items = [];
    var held = leafHolding(e);
    var act = activeLeafObj();
    /* "open beside what I'm looking at": splits the active pane to the right,
       or focuses the pane that already shows it. Omitted (BV.menu has no
       disabled state) when it cannot mean anything: a split needs work on
       BOTH sides, so the active pane must keep at least one tab after the
       move - and a new pane needs room under the cap. */
    var elsewhere = held && held.id !== act.id;
    var actKeeps = act.tabs.length - (held && held.id === act.id ? 1 : 0);
    if (!pd.on && (elsewhere || (actKeeps > 0 && leaves().length < MAX_PANES))) {
      items.push({ label: "open in split view",
        onClick: function () {
          if (elsewhere) {
            held.active = held.tabs.findIndex(function (t) { return keyOf(t) === keyOf(e); });
            st.activeLeaf = held.id;
            renderPanes();
            return;
          }
          if (held) {
            held.tabs = held.tabs.filter(function (t) { return keyOf(t) !== keyOf(e); });
          }
          if (!splitLeaf(activeLeafObj(), "row", 1, e)) placeTab(e);
          normalizeTree();
          renderPanes();
          afterChange();
        } });
    }
    items.push(
      { label: "review changes",
        onClick: function () { showReview([e]); } },
      { label: e.saveAs ? "rename (now " + e.saveAs + ")" : "rename…",
        onClick: function () {
          askName("rename program", baseName(e),
            "exports as <name>.LS with its /PROG header repointed. The backup " +
            "is never touched, and CALLs to it elsewhere are a separate " +
            "find/replace.",
            function (v) {
              if (!v) return "a name is required";
              if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.replace(/\.[Ll][Ss]$/, ""))) {
                return "letters, digits and underscore only, not starting with a digit";
              }
              if (!BV.workspace.rename(e.id, v)) return "that name is already used for this robot";
              afterChange();
              renderPanes();
              return "";
            });
        } },
      { label: "duplicate…",
        onClick: function () {
          askName("duplicate program", baseName(e) + "_COPY",
            "a second program from the same source, with its own edits.",
            function (v) {
              if (!v) return "a name is required";
              var made = BV.workspace.duplicate(e.id, v, false);
              if (!made) return "invalid name, or already used for this robot";
              afterChange();
              openTab(made);
              return "";
            });
        } },
      { label: "new empty program from this…",
        onClick: function () {
          askName("new program", "NEWPROG",
            "clones this program's header (one the controller already accepted) " +
            "with an empty body.",
            function (v) {
              if (!v) return "a name is required";
              var made = BV.workspace.duplicate(e.id, v, true);
              if (!made) return "invalid name, or already used for this robot";
              afterChange();
              openTab(made);
              return "";
            });
        } },
      { label: "remove from workspace", danger: true,
        onClick: function () { removeEntries([e]); } });
    BV.menu(anchor, items);
  }

  /* ------------------------------------------------------------------ *
   * panes + tabs
   * ------------------------------------------------------------------ */

  /* a program lives in exactly ONE pane: asking for it anywhere else focuses
     the pane that already has it instead of opening a second copy */
  function leafHolding(entry) {
    return leaves().filter(function (l) {
      return l.tabs.some(function (t) { return keyOf(t) === keyOf(entry); });
    })[0] || null;
  }

  /* split `l` in `dir`; the new leaf (holding `entry`) sits before (side=0)
     or after (side=1) it. null when the pane cap is hit. */
  function splitLeaf(l, dir, side, entry) {
    if (leaves().length >= MAX_PANES) {
      BV.toast(MAX_PANES + " panes is the cap");
      return null;
    }
    var nl = mkLeaf([entry]);
    var split = { id: "S" + (++treeSeq), dir: dir, sizes: [0.5, 0.5],
                  kids: side ? [l, nl] : [nl, l] };
    if (st.tree.id === l.id) st.tree = split;
    else {
      var p = parentOf(l.id);
      p.kids[p.kids.indexOf(l)] = split;
    }
    st.activeLeaf = nl.id;
    return nl;
  }

  /* every path that can change the tree funnels through here: an emptied leaf
     folds away (the survivor slides over by construction), a single-kid split
     collapses to that kid, actives are clamped, per-leaf state for dead
     leaves is dropped, and the active leaf is always a live one. */
  function normalizeTree() {
    (function prune(n) {
      if (n.leaf) return;
      n.kids.forEach(prune);
      n.kids = n.kids.filter(function (k) { return k.leaf ? k.tabs.length : k.kids.length; });
      n.kids = n.kids.map(function (k) {
        return (!k.leaf && k.kids.length === 1) ? k.kids[0] : k;
      });
    })(st.tree);
    if (!st.tree.leaf) {
      st.tree.kids = st.tree.kids.filter(function (k) {
        return k.leaf ? k.tabs.length : k.kids.length;
      });
      if (st.tree.kids.length === 1) st.tree = st.tree.kids[0];
      else if (!st.tree.kids.length) st.tree = mkLeaf([]);
    }
    var live = {};
    leaves().forEach(function (l) {
      live[l.id] = true;
      if (l.active >= l.tabs.length || l.active < 0) {
        l.active = l.tabs.length ? l.tabs.length - 1 : 0;
      }
    });
    Object.keys(st.details).forEach(function (id) { if (!live[id]) delete st.details[id]; });
    Object.keys(st.detH).forEach(function (id) { if (!live[id]) delete st.detH[id]; });
    if (!live[st.activeLeaf]) st.activeLeaf = leaves()[0].id;
    /* closing one of the diff's two tabs ends the diff AND restores the
       parked layout in one motion (the pair it pointed at is gone) */
    if (pd.on && !pairOpen()) clearPaneDiff();
  }

  /* put an entry in a leaf WITHOUT painting; returns the leaf it actually
     landed in (a program lives in exactly one pane, so an already-open one
     wins its existing home). openTab is the single-entry wrapper that paints. */
  function placeTab(entry, leaf) {
    var held = leafHolding(entry);
    leaf = held || leaf || activeLeafObj();
    var at = -1;
    leaf.tabs.forEach(function (t, i) { if (keyOf(t) === keyOf(entry)) at = i; });
    if (at < 0) {
      leaf.tabs.push(entry);
      at = leaf.tabs.length - 1;
    }
    leaf.active = at;
    return leaf;
  }

  function openTab(entry, leaf) {
    /* a captured entry can outlive its membership (removed through the state
       API while the rail row still stood): opening it would resurrect a
       ghost tab over a buffer the workspace no longer owns. Refuse, and
       repaint so the stale row goes with it. */
    if (!BV.workspace.byId(keyOf(entry))) {
      BV.toast("that program is no longer in the workspace");
      afterChange();
      return;
    }
    /* diff mode locks the layout; a program already on screen may still be
       focused (that changes nothing about the tree) */
    if (pd.on && !leafHolding(entry)) {
      BV.toast("close the diff first");
      return;
    }
    st.activeLeaf = placeTab(entry, leaf).id;
    normalizeTree();
    renderPanes();
    afterChange();
  }
  /* closing a tab keeps the cached editor (undo history included); the TAB
     itself goes on the reopen stack for ctrl+shift+t */
  function closeTab(leaf, idx) {
    var t = leaf.tabs[idx];
    if (t) {
      closedTabs.push({ entryId: keyOf(t), leafId: leaf.id });
      if (closedTabs.length > 40) closedTabs.shift();
    }
    leaf.tabs.splice(idx, 1);
    normalizeTree();
    renderPanes();
  }
  function reopenClosedTab() {
    while (closedTabs.length) {
      var c = closedTabs.pop();
      var e = BV.workspace.byId(c.entryId);
      if (!e) continue;                     /* left the workspace since */
      if (leafHolding(e)) continue;         /* already back on screen */
      openTab(e, leafById(c.leafId) || activeLeafObj());
      return;
    }
    BV.toast("no closed tab to reopen");
  }
  function closeEverywhere(entry) {
    leaves().forEach(function (l) {
      l.tabs = l.tabs.filter(function (t) { return keyOf(t) !== keyOf(entry); });
    });
    /* an entry removed mid-diff must leave the PARKED tree too, or the
       restore would resurrect a tab for a program that no longer exists */
    if (parked) {
      leaves(parked).forEach(function (l) {
        l.tabs = l.tabs.filter(function (t) { return keyOf(t) !== keyOf(entry); });
      });
    }
    normalizeTree();
  }
  /* only leaving the workspace discards the editor (and its undo) */
  function dropEditor(entry) {
    var k = keyOf(entry);
    var ed = editors[k];
    if (ed && ed.el && ed.el.parentNode) ed.el.parentNode.removeChild(ed.el);
    delete editors[k];
  }
  function cycleTab(dir) {
    var leaf = activeLeafObj();
    if (!leaf || leaf.tabs.length < 2) return;
    leaf.active = (leaf.active + dir + leaf.tabs.length) % leaf.tabs.length;
    renderPanes();
  }
  function hideDrop() {
    document.querySelectorAll(".ws-pane > .dropzone.show").forEach(function (d) {
      d.classList.remove("show", "split");
    });
  }

  var EDGE_ZONE = 0.22;  /* the outer band of a pane that means "split here" */

  /* where would a drop land? Read by dragover (to paint it) and by drop (to
     act on it), so the picture and the result can never drift apart. The
     nearest edge wins inside the outer band - left/right split side by side,
     top/bottom stack - and everything else lands in this pane's tabs. */
  function zoneFor(paneEl, cx, cy) {
    var r = paneEl.getBoundingClientRect();
    var x = r.width ? (cx - r.left) / r.width : 0.5;
    var y = r.height ? (cy - r.top) / r.height : 0.5;
    var edge = [
      { z: "left", d: x }, { z: "right", d: 1 - x },
      { z: "top", d: y }, { z: "bottom", d: 1 - y },
    ].sort(function (a, b) { return a.d - b.d; })[0];
    return edge.d < EDGE_ZONE ? edge.z : "center";
  }
  function paintZone(dz, zone) {
    hideDrop();              /* ONE lit zone ever - stale ones die here */
    dz.style.left = zone === "right" ? "50%" : "0";
    dz.style.top = zone === "bottom" ? "50%" : "0";
    dz.style.width = (zone === "left" || zone === "right") ? "50%" : "100%";
    dz.style.height = (zone === "top" || zone === "bottom") ? "50%" : "100%";
    dz.classList.toggle("split", zone !== "center");
    dz.classList.add("show");
  }

  function dropOn(leaf, zone, d) {
    if (pd.on) { BV.toast("close the diff first"); return; }
    var entry = d.entry;
    var held = leafHolding(entry);
    if (zone === "center") {
      /* a drop is an explicit PLACEMENT, so it moves a program that is open
         elsewhere. (Double-click is the "just show me this" gesture, and that
         one still focuses wherever it already lives.) */
      if (held && held.id !== leaf.id) {
        held.tabs = held.tabs.filter(function (t) { return keyOf(t) !== keyOf(entry); });
        normalizeTree();
      }
      openTab(entry, leafById(leaf.id) || activeLeafObj());
      return;
    }
    if (held && held.id === leaf.id && leaf.tabs.length === 1) {
      BV.toast("that's the only program here — nothing to split against");
      return;
    }
    /* remove-then-count: moving a pane's last tab onto another pane's edge
       folds the source away, so the split must not be refused for a pane
       that is about to stop existing */
    if (held) {
      held.tabs = held.tabs.filter(function (t) { return keyOf(t) !== keyOf(entry); });
      normalizeTree();
    }
    var target = leafById(leaf.id) || activeLeafObj();
    var made = splitLeaf(target, (zone === "left" || zone === "right") ? "row" : "col",
                         (zone === "right" || zone === "bottom") ? 1 : 0, entry);
    if (!made) {
      /* cap hit: the entry still needs a home - back into the target's tabs */
      placeTab(entry, target);
      st.activeLeaf = target.id;
    }
    normalizeTree();
    renderPanes();
    afterChange();
  }

  function activeTab() {
    var leaf = activeLeafObj();
    return leaf.tabs[leaf.active] || null;
  }

  function renderPanes() {
    if (!el.work) return;
    /* detach cached editors before wiping, so their DOM (and undo) survives */
    Object.keys(editors).forEach(function (k) {
      var ed = editors[k];
      if (ed && ed.el && ed.el.parentNode) ed.el.parentNode.removeChild(ed.el);
    });
    el.work.innerHTML = "";
    el.paneEls = {};                       /* leaf id -> pane element */
    var wrap = BV.el("div", { class: "ws-panes" });
    el.work.appendChild(wrap);
    wrap.appendChild(renderNode(st.tree));
    syncDiffUi();
    renderNav();
  }

  /* the layout tree, recursively: a split is a flex row/column of two kids
     with a draggable seam between them; a leaf is a pane */
  function renderNode(node) {
    if (node.leaf) return buildPane(node);
    var box = BV.el("div", { class: "ws-split " + node.dir });
    node.kids.forEach(function (k, i) {
      if (i) box.appendChild(splitResizer(box, node, i));
      var kid = BV.el("div", { class: "ws-kid" });
      kid.style.flex = node.sizes[i] + " 1 0";
      kid.appendChild(renderNode(k));
      box.appendChild(kid);
    });
    return box;
  }

  function splitResizer(box, node, i) {
    var rz = BV.el("div", { class: "ws-splitrz", title: "drag to resize" });
    rz.addEventListener("mousedown", function (e) {
      e.preventDefault();
      rz.classList.add("dragging");
      var horiz = node.dir === "row";
      var r = box.getBoundingClientRect();
      function mv(ev) {
        var f = horiz ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height;
        f = Math.max(0.12, Math.min(0.88, f));
        node.sizes[i - 1] = f;
        node.sizes[i] = 1 - f;
        var kids = box.querySelectorAll(":scope > .ws-kid");
        kids[i - 1].style.flex = f + " 1 0";
        kids[i].style.flex = (1 - f) + " 1 0";
      }
      function up() {
        document.removeEventListener("mousemove", mv);
        document.removeEventListener("mouseup", up);
        rz.classList.remove("dragging");
      }
      document.addEventListener("mousemove", mv);
      document.addEventListener("mouseup", up);
    });
    return rz;
  }

  /* ------------------------------------------------------------------ *
   * the inline pane diff: pick two programs, their EDITORS carry the marks
   *
   * diff… arms picking; the next two clicks (open tabs or working-set rows)
   * choose the pair. Diff mode is a VIEW, not a rearrangement: unless the
   * two already are the only two panes, the layout is PARKED and a clean
   * side-by-side pair presented; closing the diff - or one of its two tabs -
   * restores the parked tree exactly. While it is on the layout is LOCKED:
   * opening anything else says "close the diff first" rather than quietly
   * reshaping the tree under the comparison.
   *
   * The marks are honest: ws_diff_texts runs in normalize mode, so two
   * robots' programs differing only in ref comments / the pendant's
   * IO-status display read as display-only, never as changed lines. Where
   * one side has lines the other lacks, the other side shows REAL blank
   * rows (lsEditor gaps) - both editors are then the same height row for
   * row, and the scroll lock is a plain mirror.
   * ------------------------------------------------------------------ */
  var pd = { armed: false, picked: [], on: false, a: null, b: null,
             rows: null, idx: [], cur: -1, lastD: null };
  var parked = null;          /* the tree as it was before diff mode took over */

  function pairOpen() {
    if (!pd.a || !pd.b) return false;
    var la = leafHolding(pd.a), lb = leafHolding(pd.b);
    return !!(la && lb && la.id !== lb.id);
  }
  function diffEditors() {
    var ea = pd.a && editors[keyOf(pd.a)], eb = pd.b && editors[keyOf(pd.b)];
    return ea && eb && ea.el.parentNode && eb.el.parentNode ? [ea, eb] : null;
  }
  function sideOfLeaf(leaf) {
    if (!pd.on) return null;
    var t = leaf.tabs[leaf.active];
    if (t && pd.a && keyOf(t) === keyOf(pd.a)) return "a";
    if (t && pd.b && keyOf(t) === keyOf(pd.b)) return "b";
    return null;
  }

  function pickForDiff(entry) {
    if (pd.picked.some(function (e) { return keyOf(e) === keyOf(entry); })) return;
    pd.picked.push(entry);
    if (pd.picked.length < 2) {
      renderPanes();
      if (st.railTab === "set" && st.railOpen) renderWorkingSet();
      return;
    }
    var a = pd.picked[0], b = pd.picked[1];
    pd.armed = false;
    pd.picked = [];
    pd.on = true;
    pd.a = a;
    pd.b = b;
    var ls = leaves();
    function shows(l, e) {
      var t = l.tabs[l.active];
      return !!(t && keyOf(t) === keyOf(e));
    }
    var already = ls.length === 2 &&
      ((shows(ls[0], a) && shows(ls[1], b)) || (shows(ls[0], b) && shows(ls[1], a)));
    if (!already) {
      parked = st.tree;
      st.tree = { id: "S" + (++treeSeq), dir: "row", sizes: [0.5, 0.5],
                  kids: [mkLeaf([a]), mkLeaf([b])] };
      st.activeLeaf = st.tree.kids[0].id;
    }
    renderPanes();
    if (st.railTab === "set" && st.railOpen) renderWorkingSet();
    runPaneDiff();
  }

  function clearPaneDiff() {
    var eds = diffEditors();
    pd.on = false;
    pd.armed = false;
    pd.picked = [];
    unlockScroll();
    if (eds) {
      eds.forEach(function (ed) {
        ed.el.querySelectorAll(".wsd-bar").forEach(function (bx) { bx.remove(); });
        ed.setGaps([]);
      });
    }
    pd.a = pd.b = pd.rows = pd.lastD = null;
    pd.idx = [];
    pd.cur = -1;
    if (parked) {
      st.tree = parked;
      parked = null;
      st.activeLeaf = leaves()[0].id;
      normalizeTree();       /* entries removed mid-diff leave holes to fold */
    }
  }

  var diffSeq = 0, diffTimer = null;
  /* debounced: onChange fires per keystroke, and every buffer mutation path
     (typing, find/replace, attrs) funnels through a workspace emit anyway */
  function schedulePaneDiff() {
    if (!pd.on) return;
    clearTimeout(diffTimer);
    diffTimer = setTimeout(function () { runPaneDiff(); }, 400);
  }
  function runPaneDiff(tries) {
    if (!pd.on) return;
    if (!diffEditors()) {          /* first-open editors mount async */
      if ((tries || 0) < 40) {
        setTimeout(function () { runPaneDiff((tries || 0) + 1); }, 100);
      }
      return;
    }
    var seq = ++diffSeq;
    var a = pd.a, b = pd.b;
    Promise.all([BV.workspace.buffer(a), BV.workspace.buffer(b)])
      .then(function (bufs) {
        return BV.api.call("ws_diff_texts", bufs[0].text, bufs[1].text, true);
      })
      .then(function (d) {
        if (seq !== diffSeq || !pd.on || pd.a !== a || pd.b !== b) return;  /* stale */
        var eds = diffEditors();
        if (!eds) return;
        pd.rows = d.rows;
        pd.lastD = d;
        pd.idx = [];
        d.rows.forEach(function (r, i) {
          if (r.kind !== "same" && r.kind !== "equiv") pd.idx.push(i);
        });
        /* re-seating gaps moves content; pin the FOCUSED editor's caret line
           to its on-screen position so the text never jumps mid-keystroke
           (the mirror lock carries the other side along) */
        eds.forEach(function (ed, i) {
          var focused = ed.code === document.activeElement ||
                        ed.code.contains(document.activeElement);
          var ln = focused ? ed.caretLine() : null;
          var before = ln ? ed.lineTop(ln) : 0;
          ed.setGaps(gapsFor(d.rows, i === 0 ? "a" : "b"));
          if (ln) {
            var shift = ed.lineTop(ln) - before;
            if (shift) ed.el.querySelector(".lsed-scroll").scrollTop += shift;
          }
        });
        decorateDiff(eds, d.rows);
        lockScroll(eds);
        syncDiffUi();
      })
      .catch(function (e) {
        if (seq !== diffSeq || !pd.on) return;
        if (el.diffStats) {
          el.diffStats.innerHTML = '<span class="dim" style="font-size:.74rem">' +
            "diff unavailable: " + BV.esc(e.message || e) + "</span>";
        }
      });
  }

  /* rows -> [{after, n}] for one side: a run of rows where this side is null
     becomes one gap after the last line this side DID have */
  function gapsFor(rows, mine) {
    var out = [], last = 0, run = 0;
    rows.forEach(function (r) {
      var n = r[mine + "_n"];
      if (n === null) { run++; return; }
      if (run) { out.push({ after: last, n: run }); run = 0; }
      last = n;
    });
    if (run) out.push({ after: last, n: run });
    return out;
  }

  function decorateDiff(eds, rows) {
    [["a", eds[0]], ["b", eds[1]]].forEach(function (cfg) {
      var mine = cfg[0], ed = cfg[1];
      var scroller = ed.el.querySelector(".lsed-scroll");
      var lh = parseFloat(getComputedStyle(ed.code).lineHeight) || 16;
      ed.el.querySelectorAll(".wsd-bar").forEach(function (bx) { bx.remove(); });
      rows.forEach(function (r) {
        var n = r[mine + "_n"];
        if (n === null || r.kind === "same") return;  /* nulls are real gaps */
        var bar = BV.el("div", { class: "wsd-bar " +
          (r.kind === "change" ? "change" : r.kind === "equiv" ? "equiv" : "only") });
        bar.style.top = ed.lineTop(n) + "px";         /* gap-aware, never n*lh */
        bar.style.height = lh + "px";
        scroller.appendChild(bar);
      });
    });
  }

  /* locked scrolling: the gaps made both sides the same height row for row,
     so the lock is a plain mirror - no alignment map needed */
  var lockHandlers = null;
  function lockScroll(eds) {
    unlockScroll();
    var sA = eds[0].el.querySelector(".lsed-scroll");
    var sB = eds[1].el.querySelector(".lsed-scroll");
    var syncing = false;
    function mirror(src, dst) {
      return function () {
        if (syncing) return;
        syncing = true;
        dst.scrollTop = src.scrollTop;
        syncing = false;
      };
    }
    var hA = mirror(sA, sB), hB = mirror(sB, sA);
    sA.addEventListener("scroll", hA);
    sB.addEventListener("scroll", hB);
    lockHandlers = [[sA, hA], [sB, hB]];
  }
  function unlockScroll() {
    (lockHandlers || []).forEach(function (h) { h[0].removeEventListener("scroll", h[1]); });
    lockHandlers = null;
  }

  function jumpDiff(dir) {
    if (!pd.on || !pd.rows) return;
    if (!pd.idx.length) { BV.toast("no differences"); return; }
    pd.cur = (pd.cur + dir + pd.idx.length) % pd.idx.length;
    var r = pd.rows[pd.idx[pd.cur]];
    var side = r.a_n !== null ? "a" : "b";
    var ed = editors[keyOf(pd[side])];
    if (!ed || !ed.el.parentNode) return;
    var scroller = ed.el.querySelector(".lsed-scroll");
    var lh = parseFloat(getComputedStyle(ed.code).lineHeight) || 16;
    var top = ed.lineTop(r[side + "_n"]);
    scroller.scrollTop = Math.max(0, top - scroller.clientHeight / 2);
    /* the mirror lock carries the other side to the same row */
    var bar = BV.el("div", { class: "flashbar" });
    bar.style.top = top + "px";
    bar.style.height = lh + "px";
    scroller.appendChild(bar);
    setTimeout(function () { if (bar.parentNode) bar.parentNode.removeChild(bar); }, 1600);
  }

  /* the toolbar follows the mode; stats repaint from the last result so a
     route away and back does not blank them */
  function syncDiffUi() {
    if (!el.diffBtn) return;
    el.diffBtn.textContent = pd.on ? "diff ✕" : (pd.armed ? "picking…" : "diff…");
    el.diffBtn.classList.toggle("on", pd.on || pd.armed);
    el.diffPrev.style.display = el.diffNext.style.display = pd.on ? "" : "none";
    el.armHint.textContent = pd.armed
      ? (pd.picked.length
          ? "picked " + BV.workspace.displayName(pd.picked[0]) + " — pick the second"
          : "pick two open tabs or working-set programs (esc cancels)")
      : "";
    if (pd.on && pd.lastD) paintDiffStats(pd.lastD);
    else el.diffStats.innerHTML = "";
  }

  function paintDiffStats(d) {
    var s = d.stats;
    var html = '<span class="pill acc">~' + s.change + "</span>" +
      '<span class="pill err">a only ' + s.a_only + "</span>" +
      '<span class="pill on">b only ' + s.b_only + "</span>" +
      (s.equiv ? '<span class="pill ghost" title="same instruction, different ref ' +
                 'comments or IO-status display — not a change">' + s.equiv +
                 " display-only</span>" : "") +
      '<span class="dim" style="font-size:.74rem">' + s.same + " identical</span>";
    if (d.io_status && d.io_status.a !== d.io_status.b) {
      html += '<span class="pill ghost" title="the two sides were saved under ' +
        'different IO-status display (a pendant toggle) — those rows are ' +
        'display-only, not changes">io display differs</span>';
    }
    el.diffStats.innerHTML = html;
  }

  function buildPane(leaf) {
    var many = leaves().length > 1;
    var p = BV.el("div", { class: "ws-pane" + (st.activeLeaf === leaf.id && many ? " active" : "") });
    p.dataset.leaf = leaf.id;
    el.paneEls[leaf.id] = p;
    p.addEventListener("mousedown", function () {
      if (st.activeLeaf === leaf.id) return;
      st.activeLeaf = leaf.id;
      /* classes ONLY - a re-render here destroys the node under the pointer
         between mousedown and click, eating the click (the rail lesson) */
      var multi = leaves().length > 1;
      Object.keys(el.paneEls).forEach(function (id) {
        el.paneEls[id].classList.toggle("active", multi && id === leaf.id);
      });
      renderNav();
    });

    var stripBox = BV.el("div", { class: "ws-strip" });
    /* which side of the diff this pane is - matches the stats pills */
    var side = sideOfLeaf(leaf);
    if (side) stripBox.appendChild(BV.el("span", { class: "ws-side" }, side));
    var strip = BV.el("div", { class: "ws-tabs" });
    stripBox.appendChild(strip);
    /* a vertical wheel pans the strip: with a mouse you are otherwise stuck */
    strip.addEventListener("wheel", function (ev) {
      if (!ev.deltaY) return;
      strip.scrollLeft += ev.deltaY;
      ev.preventDefault();
    }, { passive: false });
    leaf.tabs.forEach(function (t, ti) {
      var dirty = BV.workspace.dirty(t);
      var tab = BV.el("div", { class: "ws-tab" + (leaf.active === ti ? " active" : ""),
                               draggable: "true", title: t.root + "\n" + t.file });
      tab.innerHTML = '<span class="rb">' + BV.esc(labelFor(t.root)) + "</span>" +
        "<span>" + BV.esc(BV.workspace.displayName(t)) + "</span>" + (dirty ? '<span class="dot"></span>' : "");
      if (pd.armed) {
        tab.classList.add("pickable");
        if (pd.picked.some(function (p) { return keyOf(p) === keyOf(t); })) {
          tab.classList.add("picked");
        }
      }
      var x = BV.el("span", { class: "x" }, "✕");
      x.addEventListener("click", function (ev) { ev.stopPropagation(); closeTab(leaf, ti); });
      tab.appendChild(x);
      tab.addEventListener("click", function () {
        if (pd.armed) { pickForDiff(t); return; }
        leaf.active = ti; st.activeLeaf = leaf.id; renderPanes();
      });
      tab.addEventListener("dragstart", function (ev) {
        drag = { kind: "tab", entry: t, fromLeaf: leaf.id };
        try { ev.dataTransfer.setData("text/plain", t.name); } catch (x2) {}
      });
      tab.addEventListener("dragend", function () { drag = null; hideDrop(); });
      strip.appendChild(tab);
    });
    if (!leaf.tabs.length) {
      strip.appendChild(BV.el("span", { class: "dim", style: "font-size:.72rem;padding:.25rem" },
        "drop or double-click a program"));
    } else {
      /* pinned OUTSIDE the scrolling tab box, so it never drifts off-screen
         behind a long tab strip */
      var dt = BV.el("button", { class: "btn ws-detbtn",
        title: "attributes + point data (rarely edited)" },
        st.details[leaf.id] ? "hide details" : "details");
      dt.addEventListener("click", function () {
        st.details[leaf.id] = !st.details[leaf.id];
        renderPanes();
      });
      stripBox.appendChild(dt);
    }
    p.appendChild(stripBox);

    var host = BV.el("div", { class: "ws-pane-host" });
    p.appendChild(host);

    /* drop zones live on the PANE: edges split it, the center lands in its
       tabs. One overlay per pane, but paintZone puts out every other one. */
    var dz = BV.el("div", { class: "dropzone" });
    p.appendChild(dz);
    p.addEventListener("dragover", function (e) {
      if (!drag || pd.on) return;   /* locked layout: no zones to offer */
      e.preventDefault();
      e.stopPropagation();
      paintZone(dz, zoneFor(p, e.clientX, e.clientY));
    });
    p.addEventListener("dragleave", function (e) { if (e.target === p) hideDrop(); });
    p.addEventListener("drop", function (e) {
      if (!drag) return;
      e.preventDefault();
      e.stopPropagation();
      var d = drag;
      drag = null;
      hideDrop();
      var zone = zoneFor(p, e.clientX, e.clientY);
      if (d.kind === "tab" && d.fromLeaf === leaf.id && zone === "center") return; /* no reorder yet */
      dropOn(leaf, zone, d);
    });

    var t = leaf.tabs[leaf.active];
    if (!t) {
      host.innerHTML = '<div class="empty-state" style="height:100%">' +
        '<div class="hint">' + (BV.workspace.count()
          ? "double-click a program in the working set"
          : "add programs to the workspace first") + "</div></div>";
      return p;
    }
    mountEditor(t, host, p, leaf);
    return p;
  }

  /* cached instance re-attached; only a first open builds one */
  function mountEditor(t, host, paneEl, leaf) {
    var k = keyOf(t);
    var cached = editors[k];
    if (cached) {
      host.appendChild(cached.el);
      if (st.details[leaf.id]) {
        var buf = BV.workspace.peek(t);
        if (buf) mountDetails(t, buf, paneEl, leaf);
      }
      renderNav();
      return;
    }
    host.innerHTML = '<div class="dim" style="padding:1rem">loading…</div>';
    BV.workspace.buffer(t).then(function (buf) {
      if (!document.body.contains(host)) return;      /* routed away mid-load */
      host.innerHTML = "";
      editors[k] = BV.lsEditor(host, {
        text: buf.text,
        /* the point table rides every undo step WITH the text: ctrl+z after
           a renumber brings back the old numbers and which data each owns */
        meta: {
          get: function () { return BV.workspace.pmSnapshot(t); },
          set: function (s, txt) {
            BV.workspace.pmRestore(t, s, txt);
            setTimeout(function () { refreshDetails(t); }, 0);
          },
        },
        onChange: function (txt) {
          BV.workspace.setBody(t, txt);
          updateCounts();
          refreshDirtyMarks();
          if (st.railTab === "set" && st.railOpen) renderWorkingSet();
          if (activeTab() && keyOf(activeTab()) === k) renderNav();
        },
      });
      if (st.details[leaf.id]) mountDetails(t, buf, paneEl, leaf);
      loadNames(t.root);
      renderNav();
    }).catch(function (e) {
      host.innerHTML = '<div class="empty-state"><div class="hint">' +
        BV.esc(e.message || e) + "</div></div>";
    });
  }

  function labelFor(root) {
    var g = BV.workspace.byRobot().filter(function (x) { return x.root === root; })[0];
    return g ? g.label : root.split(/[\\/]/).pop();
  }

  /* ------------------------------------------------------------------ *
   * navigator: LBL/JMP + CALL for the ACTIVE program
   *
   * Computed client-side from the buffer text, not from get_program: the
   * workspace is path-addressed and its backups may have no session at all.
   * The upside is that it stays live while you type. CALL targets resolve
   * against that backup's own program list (cached per root) so "not in this
   * backup" is an honest statement rather than a guess.
   * ------------------------------------------------------------------ */
  var LBL_DEF = /^LBL\[\s*(\d+)\s*(?::([^\]]*))?\]$/;
  var JMP_REF = /\bJMP\s+LBL\[\s*(\d+)/g;
  var CALL_REF = /\b(CALL|RUN)\s+([A-Z][A-Z0-9_]*)/g;

  /* both remark spellings the pendant knows: the ! remark instruction and
     the newer // comment line */
  function isRemark(line) {
    var t = line.trim();
    return t.charAt(0) === "!" || t.slice(0, 2) === "//";
  }

  function tpNav(text, known) {
    var lines = text.split("\n");
    var defs = [], byId = {}, broken = {}, calls = {};
    lines.forEach(function (raw, i) {
      var m = LBL_DEF.exec(raw.trim());
      if (m) {
        var e = { id: +m[1], name: (m[2] || "").trim(), line: i + 1, jumps: [] };
        defs.push(e);
        if (byId[e.id] === undefined) byId[e.id] = e;
      }
    });
    lines.forEach(function (raw, i) {
      if (isRemark(raw)) return;        /* remarked lines jump and call nowhere */
      var mm;
      JMP_REF.lastIndex = 0;
      while ((mm = JMP_REF.exec(raw)) !== null) {
        var id = +mm[1];
        var e = byId[id];
        if (!e) e = broken[id] = broken[id] || { id: id, name: "", line: null, jumps: [] };
        e.jumps.push(i + 1);
      }
      CALL_REF.lastIndex = 0;
      while ((mm = CALL_REF.exec(raw)) !== null) {
        var nm = mm[2];
        var c = calls[nm] || (calls[nm] = { name: nm, kind: mm[1].toLowerCase(),
                                            lines: [], exists: null });
        c.lines.push(i + 1);
        if (known) c.exists = !!known[nm.toUpperCase()];
      }
    });
    Object.keys(broken).forEach(function (k) { defs.push(broken[k]); });
    return {
      labels: defs,
      calls: Object.keys(calls).sort().map(function (k) { return calls[k]; }),
    };
  }

  function loadNames(root) {
    if (namesByRoot[root]) return Promise.resolve(namesByRoot[root]);
    namesByRoot[root] = {};      /* claim it so we ask once */
    return BV.api.call("ws_list_programs", root).then(function (list) {
      var set = {};
      (list || []).forEach(function (p) {
        set[String(p.name).replace(/\.[Ll][Ss]$/, "").toUpperCase()] = true;
      });
      namesByRoot[root] = set;
      renderNav();
      return set;
    }).catch(function () { return {}; });
  }

  function renderNav() {
    if (!st.navOpen || !el.nav) return;
    el.nav.innerHTML = "";
    var head = BV.el("div", { class: "ws-navhead" });
    var t = activeTab();
    var seg = BV.segmented([{ id: "calls", label: "calls" }, { id: "labels", label: "labels" }],
      { value: st.navSeg, onChange: function (id) { st.navSeg = id; renderNav(); } });
    head.appendChild(seg.el);
    var hide = BV.el("span", { class: "ws-navhide", title: "hide this panel" }, "»");
    hide.addEventListener("click", function () {
      st.navOpen = false; persistPanels(); renderShell();
    });
    head.appendChild(hide);
    el.nav.appendChild(head);

    var body = BV.el("div", { class: "ws-navbody" });
    el.nav.appendChild(body);
    if (!t) {
      body.innerHTML = '<div class="dim" style="padding:.7rem;font-size:.78rem">' +
        "no program open</div>";
      return;
    }
    var buf = BV.workspace.peek(t);
    if (!buf) {
      body.innerHTML = '<div class="dim" style="padding:.7rem;font-size:.78rem">loading…</div>';
      return;
    }
    var nav = tpNav(buf.text, namesByRoot[t.root]);
    var known = namesByRoot[t.root];

    if (st.navSeg === "calls") {
      if (!nav.calls.length) {
        body.innerHTML = '<div class="dim" style="padding:.7rem;font-size:.78rem">' +
          "calls nothing</div>";
        return;
      }
      nav.calls.forEach(function (c) {
        var row = BV.el("div", { class: "ws-navrow", title: "line " + c.lines.join(", ") });
        var miss = known && c.exists === false;
        row.innerHTML = '<span class="pill ghost">' + BV.esc(c.kind) + "</span>" +
          '<span class="nm' + (miss ? " miss" : "") + '">' + BV.esc(c.name) + "</span>" +
          (c.lines.length > 1 ? '<span class="dim">×' + c.lines.length + "</span>" : "") +
          '<span class="dim ln">' + c.lines[0] + "</span>";
        if (miss) row.title = c.name + " is not a program in this backup";
        row.addEventListener("click", function () { revealLine(t, c.lines[0] - 1); });
        body.appendChild(row);
      });
      return;
    }

    if (!nav.labels.length) {
      body.innerHTML = '<div class="dim" style="padding:.7rem;font-size:.78rem">' +
        "no labels</div>";
      return;
    }
    nav.labels.forEach(function (L) {
      var brokenLbl = L.line === null;
      var row = BV.el("div", { class: "ws-navrow" + (brokenLbl ? " miss" : "") });
      row.innerHTML = '<span class="nm">LBL[' + L.id + "]</span>" +
        (L.name ? '<span class="dim">' + BV.esc(L.name) + "</span>" : "") +
        (brokenLbl ? '<span class="dim">never defined</span>'
                   : '<span class="dim ln">' + L.line + "</span>");
      row.title = brokenLbl
        ? "jumped to from line " + L.jumps.join(", ") + " but never defined"
        : L.jumps.length ? "jumped to from line " + L.jumps.join(", ") : "no jumps to this label";
      if (!brokenLbl) row.addEventListener("click", function () { revealLine(t, L.line - 1); });
      else if (L.jumps.length) {
        row.addEventListener("click", function () { revealLine(t, L.jumps[0] - 1); });
      }
      body.appendChild(row);
    });
  }

  /* ------------------------------------------------------------------ *
   * details: editable attributes + point data
   * ------------------------------------------------------------------ */

  /* the panel plus its drag seam: the height is yours to set, remembered
     per pane (module state, like everything else here) */
  function mountDetails(t, buf, paneEl, leaf) {
    var rz = BV.el("div", { class: "ws-detrz", title: "drag to resize the details" });
    var det = detailsPanel(t, buf, leaf);
    if (st.detH[leaf.id]) {
      det.style.height = st.detH[leaf.id] + "px";
      det.style.maxHeight = "none";     /* an explicit height outranks the cap */
    }
    rz.addEventListener("mousedown", function (e) {
      e.preventDefault();
      rz.classList.add("dragging");
      var y0 = e.clientY, h0 = det.getBoundingClientRect().height;
      function mv(ev) {
        var max = paneEl.getBoundingClientRect().height - 120;
        var h = Math.max(70, Math.min(max, h0 - (ev.clientY - y0)));
        st.detH[leaf.id] = h;
        det.style.height = h + "px";
        det.style.maxHeight = "none";
      }
      function up() {
        document.removeEventListener("mousemove", mv);
        document.removeEventListener("mouseup", up);
        rz.classList.remove("dragging");
      }
      document.addEventListener("mousemove", mv);
      document.addEventListener("mouseup", up);
    });
    paneEl.appendChild(rz);
    paneEl.appendChild(det);
  }

  function detailsPanel(t, buf, paneIdx) {
    var box = BV.el("div", { class: "ws-details scrollbody" });
    var ac = BV.el("div", { class: "card" });
    ac.appendChild(BV.el("h3", null, "attributes"));
    function textRow(label, name) {
      var row = BV.el("div", { class: "edattr-row" });
      row.appendChild(BV.el("label", null, label));
      var inp = BV.el("input", { type: "text", style: "flex:1" });
      inp.value = buf.attrs[name] || "";
      inp.addEventListener("input", function () {
        BV.workspace.setAttr(t, name, inp.value);
        updateCounts();
        refreshDirtyMarks();
      });
      row.appendChild(inp);
      return row;
    }
    ac.appendChild(textRow("comment", "comment"));
    ac.appendChild(textRow("owner", "owner"));
    var prot = (buf.baseAttrs || {}).protect;
    var prow = BV.el("div", { class: "edattr-row" });
    prow.appendChild(BV.el("label", null, "protect"));
    if (prot === "READ_WRITE" || prot === "READ") {
      prow.appendChild(BV.segmented(
        [{ id: "READ_WRITE", label: "read_write" }, { id: "READ", label: "read" }],
        { value: buf.attrs.protect, onChange: function (id) {
            BV.workspace.setAttr(t, "protect", id);
            updateCounts();
            refreshDirtyMarks();
          } }).el);
    } else {
      /* an unknown value: show it honestly rather than offer switches we
         cannot prove the controller accepts */
      prow.appendChild(BV.el("span", { class: "dim" }, BV.esc(prot || "—")));
    }
    ac.appendChild(prow);
    box.appendChild(ac);

    box.appendChild(positionsCard(t));
    return box;
  }

  /* ------------------------------------------------------------------ *
   * points: the details panel and the lines are ONE list
   *
   * BV.workspace keeps each program's point table (its /POS records, by
   * original number -> the number and comment each has now). This card is
   * that table, in the order the program first uses each point: change a
   * comment or a number here and every line using the point changes with
   * it; change one on a line and, once the caret leaves that line, the
   * table and every other line follow. renumber is the pendant's RENUMBER.
   * Each change is ONE editor undo step, and undo restores the table with
   * the text.
   * ------------------------------------------------------------------ */
  var posCards = {};         /* entry id -> the live positions card, refreshed in place */

  function positionsCard(t) {
    var view = BV.workspace.pointsView(t);
    var n = view.rows.length + view.unused.length;
    if (!n) {
      /* no points yet: an empty slot, so the first one typed can appear */
      posCards[t.id] = BV.el("div");
      return posCards[t.id];
    }
    var pc = BV.el("div", { class: "card edpos" });
    var h = BV.el("h3", null, 'positions <span class="count">' + n + "</span>");
    /* offered only when it would move something (an action with nothing to
       act on vanishes, never greys) */
    var inOrder = view.rows.concat(view.unused).every(function (r, i) { return r.id === i + 1; });
    if (!inOrder) {
      var rn = BV.el("button", { class: "btn edpos-renumber",
        title: "renumber the points 1, 2, 3… in the order the program first uses " +
               "them, like the pendant's RENUMBER: a point used on several lines " +
               "keeps one number, and every point keeps its own position data. " +
               "ctrl+z in the editor undoes it" }, "renumber");
      rn.addEventListener("click", function () { doRenumber(t); });
      h.appendChild(rn);
    }
    pc.appendChild(h);
    view.rows.forEach(function (r) { pointBlock(pc, t, r); });
    if (view.unused.length) {
      pc.appendChild(BV.el("div", { class: "edpos-sec" },
        "not used by any line — kept with the program"));
      view.unused.forEach(function (r) { pointBlock(pc, t, r); });
    }
    posCards[t.id] = pc;
    return pc;
  }

  /* rebuild the card from the table. Never under a field being typed in (a
     commit fired by clicking INTO the card would destroy the very field
     clicked) - it catches up once focus leaves the card. A forced rebuild
     (the user's own change just landed) puts focus back on the same field. */
  function refreshDetails(t, force) {
    var old = t && posCards[t.id];
    if (!old || !old.isConnected) return;
    var focused = old.contains(document.activeElement) ? document.activeElement : null;
    if (focused && !force) {
      if (!old._bvStale) {
        old._bvStale = true;
        old.addEventListener("focusout", function once() {
          setTimeout(function () {
            if (!old.isConnected || old.contains(document.activeElement)) return;
            old.removeEventListener("focusout", once);
            refreshDetails(t, true);
          }, 0);
        });
      }
      return;
    }
    var key = focused && focused.getAttribute("data-f");
    var fresh = positionsCard(t);
    old.parentNode.replaceChild(fresh, old);
    if (key) {
      var back = fresh.querySelector('[data-f="' + key + '"]');
      if (back) try { back.focus(); } catch (x) {}
    }
  }

  /* a point change landed in the buffer: hand the new text to the editor as
     one undoable step (or re-pair the current step when only the table moved) */
  function applyPointResult(t, res) {
    var ed = editors[keyOf(t)];
    if (res && res.text !== null && res.text !== undefined) {
      if (ed) ed.applyText(res.text);
    } else if (ed) {
      ed.touchMeta();
    }
    updateCounts();
    refreshDirtyMarks();
    refreshDetails(t, true);
    if (activeTab() && keyOf(activeTab()) === keyOf(t)) renderNav();
  }

  function doRenumber(t) {
    var res = BV.workspace.renumberPoints(t);
    if (res.error) { BV.toast(res.error, 3500); return; }
    if (!res.moved) { BV.toast("the points are already numbered in order"); return; }
    applyPointResult(t, res);
    BV.toast("renumbered " + res.moved + " point" + (res.moved === 1 ? "" : "s") +
             " — each kept its position data · ctrl+z undoes it", 3500);
  }

  /* one point: its number and comment (both write through to every line),
     then its /POS data - addressed by the ORIGINAL number, which is what
     the export's value splices key on - or an honest "no data yet" */
  function pointBlock(pc, t, r) {
    /* resolved at EVENT time: a point with data is known by its original
       number (stable through renames); a data-less one only by its number */
    var key = r.pid !== null ? "p" + r.pid : "d" + r.id;
    function current() {
      var n = r.pid !== null ? BV.workspace.currentPointId(t, r.pid) : null;
      return n !== null ? n : r.id;
    }
    var head = BV.el("div", { class: "edpos-p" + (r.pos ? "" : " nodata") });
    var num = BV.el("input", { type: "text", class: "edpos-num", spellcheck: "false",
      "data-f": "n" + key,
      title: "this point's number - change it and every line using the point " +
             "follows, its position data with it" });
    num.value = String(r.id);
    num.addEventListener("change", function () {
      var res = BV.workspace.renumberPoint(t, current(), num.value.trim());
      if (res.error) {
        num.classList.add("err");
        BV.toast(res.error, 4000);
        return;
      }
      applyPointResult(t, res);
    });
    head.appendChild(BV.el("span", { class: "pid" }, "P["));
    head.appendChild(num);
    head.appendChild(BV.el("span", { class: "pid" }, "]"));
    var cmt = BV.el("input", { type: "text", placeholder: "comment", spellcheck: "false",
      "data-f": "c" + key,
      title: "this point's comment - every line using the point carries it" });
    cmt.value = r.comment || "";
    cmt.addEventListener("change", function () {
      var res = BV.workspace.setPointComment(t, current(), cmt.value);
      if (res.error) {
        cmt.classList.add("err");
        BV.toast(res.error, 4000);
        return;
      }
      applyPointResult(t, res);
    });
    head.appendChild(cmt);
    var meta = BV.el("span", { class: "uses" },
      r.uses ? r.uses + (r.uses === 1 ? " line" : " lines") : "");
    if (r.disagree) {
      meta.innerHTML += ' <span class="pill warn" title="the lines using this point carry ' +
        'different comments - the details show the one its data will be saved under">' +
        "comments differ</span>";
    }
    head.appendChild(meta);
    pc.appendChild(head);
    if (!r.pos) {
      pc.appendChild(BV.el("div", { class: "edpos-none" },
        "no position data — a new point; the pendant shows it uninitialized"));
      return;
    }
    positionFields(pc, t, r.pos);
  }

  function positionFields(pc, t, pos) {
    var isNum = function (v) { return /^-?\d+(\.\d+)?$/.test(v); };
    var isUfUt = function (v) { return /^(\d+|F)$/i.test(v); };
    function field(id, gp, name, current, masked, check) {
      var cell = BV.el("div", { class: "cell" });
      cell.appendChild(BV.el("span", null, BV.esc(name)));
      var inp = BV.el("input", { type: "text" });
      var edited = BV.workspace.getPos(t, id, gp, name);
      inp.value = edited !== null ? edited
        : (masked ? "" : (current === null || current === undefined ? "" : current));
      if (masked) inp.placeholder = "********";
      inp.addEventListener("change", function () {
        var v = inp.value.trim();
        if (v === "" || (!masked && String(current) === v)) {
          inp.classList.remove("err");
          BV.workspace.setPos(t, { id: id, gp: gp, field: name, value: null });
          if (!masked && v === "") inp.value = current === null ? "" : current;
        } else if (check(v)) {
          inp.classList.remove("err");
          BV.workspace.setPos(t, { id: id, gp: gp, field: name, value: v });
        } else {
          inp.classList.add("err");
          BV.workspace.setPos(t, { id: id, gp: gp, field: name, value: null });
        }
        updateCounts();
        refreshDirtyMarks();
      });
      cell.appendChild(inp);
      return cell;
    }
    /* value edits key on pos.id - the record's ORIGINAL number - so a point
       renumbered in the table still edits the right /POS record */
    (pos.groups || []).forEach(function (g) {
      if ((pos.groups || []).length > 1) {
        pc.appendChild(BV.el("div", { class: "dim",
          style: "margin-left:.4rem;font-size:.72rem" }, "gp" + g.gp));
      }
      var grid = BV.el("div", { class: "edpos-grid" });
      if (g.kind === "joint") {
        (g.joints || []).forEach(function (jv, ji) {
          grid.appendChild(field(pos.id, g.gp, "j" + (ji + 1), jv,
            g.masked && jv === null, isNum));
        });
      } else {
        ["x", "y", "z", "w", "p", "r"].forEach(function (ax) {
          grid.appendChild(field(pos.id, g.gp, ax, g[ax],
            g.masked && (g[ax] === null || g[ax] === undefined), isNum));
        });
      }
      grid.appendChild(field(pos.id, g.gp, "uf", g.uf, false, isUfUt));
      grid.appendChild(field(pos.id, g.gp, "ut", g.ut, false, isUfUt));
      var cfg = BV.el("div", { class: "cell", style: "grid-column:1/-1" });
      cfg.appendChild(BV.el("span", null, "cfg"));
      var cin = BV.el("input", { type: "text" });
      var cfe = BV.workspace.getPos(t, pos.id, g.gp, "config");
      cin.value = cfe !== null ? cfe : (g.config || "");
      cin.addEventListener("change", function () {
        if (cin.value.indexOf("'") >= 0) { cin.classList.add("err"); return; }
        cin.classList.remove("err");
        BV.workspace.setPos(t, { id: pos.id, gp: g.gp, field: "config",
          value: cin.value === (g.config || "") ? null : cin.value });
        updateCounts();
      });
      cfg.appendChild(cin);
      grid.appendChild(cfg);
      pc.appendChild(grid);
    });
  }

  /* ---- committing points typed on a line ----
     A line is committed when the caret LEAVES it: only then is "P[3] became
     P[8]" a decision rather than a keystroke on the way to P[38] - folding
     each keystroke in would rename the real P[3] to P[3], then P[38]... */
  var caretAt = { k: null, line: null };
  function commitEntry(e) {
    if (!e) return;
    var ed = editors[keyOf(e)];
    var nt = BV.workspace.commitPoints(e);
    if (nt !== null && ed) ed.applyText(nt);
    else if (ed) ed.touchMeta();
    refreshDetails(e);
  }
  /* before anything reads the working set whole (export, save, review) */
  function commitAll() {
    BV.workspace.entries().forEach(function (e) {
      if (BV.workspace.peek(e)) commitEntry(e);
    });
  }
  document.addEventListener("selectionchange", function () {
    if (location.hash.split("/")[0] !== "#edit") return;
    var hit = null, line = null;
    Object.keys(editors).some(function (k) {
      var ln = editors[k].caretLine();
      if (ln === null) return false;
      hit = k;
      line = ln;
      return true;
    });
    if (caretAt.k && (caretAt.k !== hit || caretAt.line !== line)) {
      commitEntry(BV.workspace.byId(caretAt.k));
    }
    caretAt = { k: hit, line: line };
  });

  /* ------------------------------------------------------------------ *
   * find / replace
   * ------------------------------------------------------------------ */
  var REF = /^([A-Z]+)\[(\d+)\]$/i;

  function multiline(needle) { return (needle || "").indexOf("\n") >= 0; }

  function buildRx(needle) {
    needle = needle || "";
    /* a needle spanning lines is always a literal block: identity and
       whole-word are single-line ideas (their options hide with them) */
    var m = multiline(needle) ? null : REF.exec(needle.trim());
    var src;
    if (m && fr.ignoreComment) {
      /* an IO/register reference matches with or WITHOUT its comment - and the
         pendant's IO-status view adds a THIRD field (DO[495:OFF:Name]), so the
         optional tail is everything up to the closing bracket */
      src = "\\b" + m[1] + "\\[" + m[2] + "(?::[^\\]]*)?\\]";
    } else {
      src = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (fr.wholeWord && !multiline(needle)) src = "\\b" + src + "\\b";
    }
    return new RegExp(src, fr.matchCase ? "g" : "gi");
  }

  /* a multi-line needle searches the WHOLE text: a hit is a char span that
     may start and end mid-line. The remark filter does not apply - a block
     that includes remark lines was asked for verbatim. */
  function findBlockHits(text, needle) {
    var rx = buildRx(needle);
    var hits = [], mm;
    var lineBreaks = needle.split("\n").length - 1;
    while ((mm = rx.exec(text)) !== null) {
      var startLine = text.slice(0, mm.index).split("\n").length - 1;
      hits.push({ block: true, start: mm.index, end: mm.index + mm[0].length,
                  line: startLine, endLine: startLine + lineBreaks });
      if (mm.index === rx.lastIndex) rx.lastIndex++;
    }
    return hits;
  }

  function findHits(text, needle) {
    var hits = [];
    if (!needle) return hits;
    if (multiline(needle)) return findBlockHits(text, needle);
    var rx = buildRx(needle);
    text.split("\n").forEach(function (line, i) {
      if (fr.excludeRemarks && isRemark(line)) return;
      rx.lastIndex = 0;
      var mm, spans = [];
      while ((mm = rx.exec(line)) !== null) {
        spans.push([mm.index, mm.index + mm[0].length, mm[0]]);
        if (mm.index === rx.lastIndex) rx.lastIndex++;
      }
      if (spans.length) hits.push({ line: i, text: line, spans: spans });
    });
    return hits;
  }

  /* checkbox identity for one hit: line hits key by line, block hits by char
     start (two blocks CAN start on one line when the needle starts mid-line) */
  function hitKey(e, h) {
    return keyOf(e) + (h.block ? "|b" + h.start : "|" + h.line);
  }
  function nameMatches(name, needle) {
    if (!needle) return false;
    var rx = buildRx(needle);
    rx.lastIndex = 0;
    return rx.test(name);
  }
  function applyHit(line, spans, repl) {
    var out = "", last = 0;
    spans.forEach(function (s) { out += line.slice(last, s[0]) + repl; last = s[1]; });
    return out + line.slice(last);
  }
  function snipHtml(line, spans) {
    var lead = line.length - line.replace(/^\s+/, "").length;
    var t = line.trim(), out = "", last = 0;
    spans.forEach(function (s) {
      out += BV.esc(t.slice(last, s[0] - lead)) + "<mark>" + BV.esc(s[2]) + "</mark>";
      last = s[1] - lead;
    });
    return out + BV.esc(t.slice(last));
  }
  /* a block hit's one-row summary: the first matched line (marked from where
     the match starts) plus how many lines the block spans */
  function blockSnipHtml(text, h) {
    var first = text.split("\n")[h.line] || "";
    var col = h.start - (text.lastIndexOf("\n", h.start - 1) + 1);
    var lead = first.length - first.replace(/^\s+/, "").length;
    var t = first.trim();
    var c = Math.max(0, Math.min(t.length, col - lead));
    return BV.esc(t.slice(0, c)) + "<mark>" + BV.esc(t.slice(c)) + "</mark>" +
      '<span class="dim"> ⋯ ' + (h.endLine - h.line + 1) + " lines</span>";
  }

  function renderFind(prefill) {
    el.railHead.innerHTML = "";
    el.railHead.appendChild(BV.el("span", null, "scoped to the working set"));
    el.railBody.innerHTML = "";

    if (!BV.workspace.count()) {
      el.railBody.appendChild(BV.el("div", { class: "ws-empty" },
        '<div class="hint">add programs first — find/replace works over the working set</div>'));
      return;
    }

    var panel = BV.el("div", { class: "fp" });
    el.railBody.appendChild(panel);

    /* the inputs are STAPLED at the top (the results list is the scroller):
       a textarea, not an input, because find/replace takes whole BLOCKS -
       paste (or Enter) a second line and the search goes multi-line */
    var inputs = BV.el("div", { class: "fp-inputs" });
    var frow = BV.el("div", { class: "fp-findrow" });
    var fIn = BV.el("textarea", { class: "fp-find", rows: "1", wrap: "off",
      placeholder: "find (paste a block for multi-line)", spellcheck: "false" });
    var more = BV.el("button", { class: "fp-more",
      title: "search options + replace" }, fr.optsOpen ? "▾" : "▸");
    frow.appendChild(fIn);
    frow.appendChild(more);
    inputs.appendChild(frow);

    /* options + the replace box fold behind the caret, closed by default -
       most visits are searches, and rail height is the scarce thing */
    var xtra = BV.el("div", { class: "fp-xtra" + (fr.optsOpen ? " open" : "") });
    var rIn = BV.el("textarea", { class: "fp-repl", rows: "1", wrap: "off",
      placeholder: "replace with", spellcheck: "false" });
    xtra.appendChild(rIn);
    if (prefill !== undefined) fr.find = prefill;
    fIn.value = fr.find;
    rIn.value = fr.repl;

    /* textareas grow with their content (capped), never drag-resized */
    function autoGrow(ta) {
      ta.rows = Math.max(1, Math.min(6, ta.value.split("\n").length));
    }
    autoGrow(fIn);
    autoGrow(rIn);

    function openXtra() {
      fr.optsOpen = true;
      xtra.classList.add("open");
      more.textContent = "▾";
    }
    more.addEventListener("click", function () {
      fr.optsOpen = !fr.optsOpen;
      xtra.classList.toggle("open", fr.optsOpen);
      more.textContent = fr.optsOpen ? "▾" : "▸";
    });

    var opts = BV.el("div", { class: "fp-opts" });
    function opt(label, flag, title) {
      var l = BV.el("label", { class: "fp-opt", title: title || "" });
      var cb = BV.el("input", { type: "checkbox", class: "lf-check" });
      cb.checked = fr[flag];
      cb.addEventListener("change", function () { fr[flag] = cb.checked; paint(true); });
      l.appendChild(cb);
      l.appendChild(BV.el("span", null, label));
      opts.appendChild(l);
      return l;
    }
    opt("match case", "matchCase");
    var wordOpt = opt("whole word", "wholeWord");
    var remOpt = opt("exclude ! // remarks", "excludeRemarks",
      "hide hits on remarked-out lines (both remark spellings). Off by " +
      "default: everything is shown");
    var refOpt = opt("with or without comment", "ignoreComment",
      "R[21] also matches R[21:SERVO GUN WORK] and the pendant's status form");
    xtra.appendChild(opts);
    inputs.appendChild(xtra);
    panel.appendChild(inputs);

    var results = BV.el("div", { class: "fp-results" });
    panel.appendChild(results);
    var foot = BV.el("div", { class: "fp-foot" });
    panel.appendChild(foot);

    var picks = BV.checklist({ onChange: function () { updateFoot(); } });
    var lastSig = null, lastTotal = 0;

    function ensureBuffers() {
      var missing = BV.workspace.entries().filter(function (e) {
        var b = BV.workspace.peek(e);
        return !b || b.base === null;
      });
      if (!missing.length) return Promise.resolve();
      results.innerHTML = '<div class="dim" style="padding:1rem;font-size:.78rem">reading ' +
        missing.length + " program" + (missing.length === 1 ? "" : "s") + "…</div>";
      return Promise.all(missing.map(function (e) {
        return BV.workspace.buffer(e).catch(function () { return null; });
      }));
    }

    /* reset===true re-seeds "everything selected"; a plain repaint (folding a
       group) must PRESERVE the selection - BV.checklist keeps its state across
       re-binds, so we simply do not clear it */
    function paint(force) {
      /* textarea values are \n in Chromium, but normalize anyway - a \r that
         sneaked in would silently un-match every buffer */
      fr.find = fIn.value.replace(/\r\n?/g, "\n");
      fr.repl = rIn.value.replace(/\r\n?/g, "\n");
      var sig = JSON.stringify([fr.find, fr.matchCase, fr.wholeWord,
                                fr.ignoreComment, fr.excludeRemarks]);
      var reset = !!force || sig !== lastSig;
      lastSig = sig;
      if (reset) picks.clear();

      /* options that cannot apply vanish with their meaning: identity and
         whole-word are single-line ideas, and a multi-line block includes
         its remark lines by definition */
      var multi = multiline(fr.find);
      refOpt.style.display = (!multi && REF.test(fr.find.trim())) ? "" : "none";
      wordOpt.style.display = multi ? "none" : "";
      remOpt.style.display = multi ? "none" : "";
      results.innerHTML = "";
      var fresh = [], total = 0;

      BV.workspace.byRobot().forEach(function (g) {
        var per = [];
        g.programs.forEach(function (e) {
          var b = BV.workspace.peek(e);
          if (!b || b.base === null) return;
          var hits = findHits(b.text, fr.find);
          /* a NAME match is replaceable too: applying it renames the program on
             export (renaming is a real job - style kits are exactly this) */
          var named = nameMatches(baseName(e), fr.find);
          if (hits.length || named) per.push({ e: e, hits: hits, named: named, text: b.text });
        });
        var n = per.reduce(function (a, x) { return a + x.hits.length; }, 0);
        var names = per.filter(function (x) { return x.named; }).length;
        if (!n && !names) return;
        total += n;

        var rbKeys = [];
        per.forEach(function (rec) {
          if (rec.named) rbKeys.push(keyOf(rec.e) + "|name");
          rec.hits.forEach(function (h) { rbKeys.push(hitKey(rec.e, h)); });
        });
        rbKeys.forEach(function (k) { fresh.push(k); });

        var folded = !!st.frFolds[g.root];
        var rh = BV.el("div", { class: "fp-rb" });
        /* ONE box per level, and only where it does something: a group with a
           single hit would otherwise stack three checkboxes for one result */
        if (rbKeys.length > 1) {
          rh.appendChild(picks.group(BV.el("input", { type: "checkbox", class: "lf-check" }),
            function () { return rbKeys; }, "rb:" + g.root));
        }
        var caret = BV.el("span", { class: "caret" }, folded ? "▸" : "▾");
        rh.appendChild(caret);
        rh.appendChild(BV.el("span", { class: "nm" }, BV.esc(g.label)));
        rh.appendChild(BV.el("span", { class: "dim", style: "font-size:.7rem;margin-left:auto" },
          n + (names ? " +" + names + " name" : "")));
        /* the caret must fold WITHOUT touching the selection */
        rh.addEventListener("click", function (ev) {
          if (ev.target.tagName === "INPUT") return;
          st.frFolds[g.root] = !folded;
          paint(false);
        });
        results.appendChild(rh);
        if (folded) return;

        per.forEach(function (rec) {
          var pgKey = keyOf(rec.e);
          var pgKeys = rec.hits.map(function (h) { return hitKey(rec.e, h); });
          if (rec.named) pgKeys.unshift(pgKey + "|name");
          var pgFolded = !!st.frFolds[pgKey];
          var ph = BV.el("div", { class: "fp-pg" });
          if (pgKeys.length > 1) {
            ph.appendChild(picks.group(BV.el("input", { type: "checkbox", class: "lf-check" }),
              function () { return pgKeys; }, "pg:" + pgKey));
          } else if (rec.named && !rec.hits.length) {
            /* a name-only match is the single actionable thing here, so it gets
               the one checkbox - ticking it renames the program on export */
            var ncb = picks.bind(BV.el("input", { type: "checkbox", class: "lf-check" }), pgKey + "|name");
            ncb.addEventListener("click", function (ev) { ev.stopPropagation(); });
            ph.appendChild(ncb);
          }
          ph.appendChild(BV.el("span", { class: "caret" }, pgFolded ? "▸" : "▾"));
          ph.appendChild(BV.el("span", { class: "nm" },
            BV.esc(BV.workspace.displayName(rec.e))));
          if (rec.named) {
            ph.appendChild(BV.el("span", { class: "pill acc",
              title: "the program NAME matches - replacing renames it on export" }, "name"));
          }
          ph.appendChild(BV.el("span", { class: "dim", style: "font-size:.7rem;margin-left:auto" },
            String(rec.hits.length)));
          ph.addEventListener("click", function (ev) {
            if (ev.target.tagName === "INPUT") return;
            if (!rec.hits.length) { openTab(rec.e); return; }
            st.frFolds[pgKey] = !pgFolded;
            paint(false);
          });
          results.appendChild(ph);
          if (pgFolded) return;

          rec.hits.forEach(function (h) {
            var k = hitKey(rec.e, h);
            var row = BV.el("div", { class: "fp-ln" });
            var cb = picks.bind(BV.el("input", { type: "checkbox", class: "lf-check" }), k);
            cb.addEventListener("click", function (ev) { ev.stopPropagation(); });
            row.appendChild(cb);
            row.appendChild(BV.el("span", { class: "n" },
              h.block ? (h.line + 1) + "–" + (h.endLine + 1) : String(h.line + 1)));
            var snip = BV.el("span", { class: "snip" });
            snip.innerHTML = h.block ? blockSnipHtml(rec.text, h)
                                     : snipHtml(h.text, h.spans);
            row.appendChild(snip);
            row.addEventListener("click", function () { revealLine(rec.e, h.line); });
            results.appendChild(row);
          });
        });
      });

      if (reset) fresh.forEach(function (k) { picks.set(k, true); });
      picks.sync();
      if (!results.childNodes.length) {
        results.innerHTML = '<div class="dim" style="padding:1rem;font-size:.78rem">no matches</div>';
      }
      lastTotal = total;
      updateFoot();
    }

    function updateFoot() {
      foot.innerHTML = "";
      var sel = picks.size();
      var info = BV.el("span", { class: "dim", style: "font-size:.72rem;flex:1" });
      info.textContent = sel + " selected / " + lastTotal + " found";
      foot.appendChild(info);
      var b = BV.el("button", { class: "btn primary",
        style: "padding:.15rem .5rem;font-size:.75rem" }, "replace " + sel);
      b.disabled = !sel;
      b.addEventListener("click", function () {
        /* the replace box is folded away AND empty: replacing now would
           silently DELETE every ticked match - reveal the box instead and
           let the second click mean it */
        if (!fr.optsOpen && !fr.repl) {
          openXtra();
          try { rIn.focus(); } catch (e) {}
          return;
        }
        doReplace();
      });
      foot.appendChild(b);
    }

    function doReplace() {
      var chosen = {};
      picks.selected().forEach(function (k) { chosen[k] = true; });
      var changed = 0, renamed = 0, refused = [], touched = [];
      BV.workspace.entries().forEach(function (e) {
        /* a ticked NAME match renames the program (export-time; the backup is
           never touched). Done first so the rail/tab label updates once. */
        if (chosen[keyOf(e) + "|name"]) {
          var want = baseName(e).replace(buildRx(fr.find), fr.repl);
          if (want && want !== baseName(e)) {
            if (BV.workspace.rename(e.id, want)) { renamed++; changed++; }
            else refused.push(BV.workspace.displayName(e) + " → " + want);
          }
        }
        var b = BV.workspace.peek(e);
        if (!b || b.base === null) return;
        var hit = false;
        if (multiline(fr.find)) {
          /* block hits are char spans on the whole text: splice bottom-up so
             earlier offsets stay true while later ones are rewritten */
          var text = b.text;
          var hits = findHits(text, fr.find);
          for (var i = hits.length - 1; i >= 0; i--) {
            if (!chosen[hitKey(e, hits[i])]) continue;
            text = text.slice(0, hits[i].start) + fr.repl + text.slice(hits[i].end);
            hit = true; changed++;
          }
          if (hit) {
            BV.workspace.setBody(e, text);
            touched.push(e);
          }
        } else {
          var lines = b.text.split("\n");
          findHits(b.text, fr.find).forEach(function (h) {
            if (!chosen[hitKey(e, h)]) return;
            lines[h.line] = applyHit(h.text, h.spans, fr.repl);
            hit = true; changed++;
          });
          if (hit) {
            BV.workspace.setBody(e, lines.join("\n"));
            touched.push(e);
          }
        }
      });
      if (refused.length) {
        /* say which renames could not happen rather than silently skip them */
        BV.toast("could not rename (name already used): " + refused.join(", "), 5000);
      }
      /* an open editor holds its own DOM copy of the text - push the new text
         into it (and reset its undo baseline) rather than leave it stale */
      touched.forEach(function (e) {
        var ed = editors[keyOf(e)];
        var b = BV.workspace.peek(e);
        if (ed && b) ed.setText(b.text);
      });
      BV.toast("replaced " + changed + " occurrence" + (changed === 1 ? "" : "s"));
      updateCounts();
      refreshDirtyMarks();
      renderNav();
      paint(true);
    }

    fIn.addEventListener("input", function () { autoGrow(fIn); paint(false); });
    rIn.addEventListener("input", function () {
      autoGrow(rIn);
      fr.repl = rIn.value.replace(/\r\n?/g, "\n");
      updateFoot();
    });
    ensureBuffers().then(function () {
      if (!document.body.contains(panel)) return;
      paint(true);
      try { fIn.focus(); fIn.select(); } catch (e) {}
    });
  }

  /* flash (and center) one line of an OPEN program's editor without stealing
     focus or moving the caret - the diff strip's click is inspection, not
     editing. scroll=false leaves the viewport alone (revealLine already
     centered via focusLine). */
  function flashInPane(entry, lineIdx, scroll) {
    var ed = editors[keyOf(entry)];
    if (!ed || !ed.el.parentNode) return;
    var scroller = ed.el.querySelector(".lsed-scroll");
    if (!scroller) return;
    var lh = parseFloat(getComputedStyle(ed.code).lineHeight) || 16;
    var top = ed.lineTop(lineIdx + 1);   /* gap-aware: diff gaps are real pixels */
    if (scroll !== false) {
      scroller.scrollTop = Math.max(0, top - scroller.clientHeight / 2);
    }
    var bar = BV.el("div", { class: "flashbar" });
    bar.style.top = top + "px";
    bar.style.height = lh + "px";
    scroller.appendChild(bar);
    setTimeout(function () { if (bar.parentNode) bar.parentNode.removeChild(bar); }, 1600);
  }

  /* open a program in a pane and flash one line. The editor for a program
     opened for the FIRST time mounts asynchronously (its text has to be read),
     so wait for the instance instead of assuming one frame is enough. */
  function revealLine(entry, lineIdx) {
    openTab(entry);          /* placeTab focuses an existing home on its own */
    var tries = 0;
    (function waitForEditor() {
      var ed = editors[keyOf(entry)];
      if (!ed || !ed.el.parentNode) {
        if (tries++ > 40) return;              /* ~2s, then give up quietly */
        setTimeout(waitForEditor, 50);
        return;
      }
      ed.focusLine(lineIdx + 1);
      flashInPane(entry, lineIdx, false);
    })();
  }

  /* ------------------------------------------------------------------ *
   * quick copy: highlight-to-copy, highlight-elsewhere-to-paste
   *
   * A toggled mode for shuttling code between open programs without the
   * ctrl+c/ctrl+v dance. While it is on, highlighting in an editor ARMS the
   * clip (mirrored to the system clipboard where the runtime allows); the
   * next highlight in a DIFFERENT program replaces that highlight with the
   * clip, and a double-click on an empty spot pastes at the caret. The clip
   * clears itself on every paste, so a stray gesture can never paste twice -
   * and because arming is just "highlight anywhere", the flow is symmetric:
   * A->B and B->A are the same two gestures. Esc drops an armed clip;
   * highlighting again in the SOURCE program re-copies instead of pasting.
   * ------------------------------------------------------------------ */
  var qc = { on: false, text: null, srcKey: null };

  /* which cached editor the CURRENT selection lives in (each editor is its
     own contenteditable island, so a selection never spans two) */
  function editorAtSelection() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var n = sel.getRangeAt(0).commonAncestorContainer;
    var ks = Object.keys(editors);
    for (var i = 0; i < ks.length; i++) {
      var ed = editors[ks[i]];
      if (ed && ed.el.parentNode && ed.code.contains(n)) return { key: ks[i], ed: ed };
    }
    return null;
  }

  function qcPreview() {
    var t = (qc.text || "").replace(/\s+/g, " ").trim();
    return t.length > 24 ? t.slice(0, 24) + "…" : t;
  }

  function syncQcUi() {
    if (!el.qcBtn) return;
    el.qcBtn.textContent = qc.on ? "quick copy ✕" : "quick copy";
    el.qcBtn.classList.toggle("on", qc.on);
    el.qcHint.textContent = !qc.on ? ""
      : qc.text === null
        ? "highlight code to copy it"
        : "✂ " + qcPreview() + " — highlight in another program to paste (esc drops)";
  }

  function qcArm(text, key) {
    qc.text = text;
    qc.srcKey = key;
    /* best-effort mirror; the paste gesture uses the internal clip either
       way, and clearing on paste only ever clears the internal one */
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () {});
      }
    } catch (e) { /* clipboard denied */ }
    syncQcUi();
  }

  function qcPaste(hit) {
    hit.ed.replaceSelection(qc.text);
    qc.text = null;
    qc.srcKey = null;
    syncQcUi();
  }

  /* the selection is final at mouseup (a drag-highlight, a double-click's
     word). A modal overlaying the panes keeps the old editor selection
     alive underneath, so gestures on it must not re-arm - hence modalOpen. */
  document.addEventListener("mouseup", function () {
    if (!qc.on || location.hash.split("/")[0] !== "#edit" || BV.modalOpen()) return;
    var hit = editorAtSelection();
    if (!hit) return;
    var s = String(window.getSelection() || "");
    if (!s) return;
    if (qc.text !== null && hit.key !== qc.srcKey) qcPaste(hit);
    else qcArm(s, hit.key);
  });

  /* double-click on an EMPTY spot (blank line, past the text): paste at the
     caret. A double-click on a word selects it first, so the mouseup path
     above has already pasted over it - and cleared the clip - by now. */
  document.addEventListener("dblclick", function () {
    if (!qc.on || qc.text === null || location.hash.split("/")[0] !== "#edit" ||
        BV.modalOpen()) return;
    var hit = editorAtSelection();
    if (!hit || hit.key === qc.srcKey) return;
    if (String(window.getSelection() || "")) return;
    qcPaste(hit);
  });

  /* ------------------------------------------------------------------ *
   * review-your-edits: original vs edited, before anything leaves the tool
   *
   * The honesty screen for the whole editing lane: EVERY kind of change an
   * entry can carry is shown - body lines (the shared aligned diff, raw mode:
   * same source, same save-time state, so byte differences are real),
   * attribute edits, position/point edits, and a rename. A clean program says
   * "no changes" plainly instead of rendering an empty table. Originals are
   * the PRISTINE buffer base - exports re-apply to pristine, so what this
   * screen shows is exactly what the export writes.
   * ------------------------------------------------------------------ */
  function stemOf(name) { return String(name || "").replace(/\.[Ll][Ss]$/, ""); }

  function attrChangeRows(buf) {
    var out = [];
    if (!buf || !buf.baseAttrs) return out;
    ["comment", "owner", "protect"].forEach(function (k) {
      if ((buf.attrs[k] || "") !== (buf.baseAttrs[k] || "")) {
        out.push({ what: k, a: buf.baseAttrs[k] || "—", b: buf.attrs[k] || "—" });
      }
    });
    return out;
  }

  /* the pristine value a position edit replaces; masked fields show their
     ******** honestly - a point placed logically but never initialized */
  function posOriginal(buf, ed) {
    var p = (buf.positions || []).filter(function (x) { return x.id === ed.id; })[0];
    if (!p) return "—";
    if (ed.field === "comment") return p.comment || "—";
    var g = (p.groups || []).filter(function (x) { return x.gp === ed.gp; })[0];
    if (!g) return "—";
    if (ed.field === "config") return g.config || "—";
    if (ed.field === "uf" || ed.field === "ut") {
      return g[ed.field] === undefined ? "—" : String(g[ed.field]);
    }
    var v = /^j\d$/.test(ed.field)
      ? (g.joints || [])[+ed.field.slice(1) - 1]
      : g[ed.field];
    if (v === null || v === undefined) return g.masked ? "********" : "—";
    return String(v);
  }

  function posChangeRows(buf, e) {
    var keys = Object.keys((buf && buf.posEdits) || {});
    keys.sort();
    var rows = keys.map(function (k) {
      var ed = buf.posEdits[k];
      return { what: "P[" + ed.id + "] gp" + ed.gp + " " + ed.field,
               a: posOriginal(buf, ed), b: String(ed.value) };
    });
    /* the point table: renumbered and re-commented records (named by the
       number they carry in the original) */
    BV.workspace.pointChanges(e).forEach(function (p) {
      if (p.id !== p.from) {
        rows.push({ what: "P[" + p.from + "] number", a: "P[" + p.from + "]", b: "P[" + p.id + "]" });
      }
      if (p.comment !== p.was) {
        rows.push({ what: "P[" + p.from + "] comment", a: p.was || "—", b: p.comment || "—" });
      }
    });
    return rows;
  }

  var CHANGE_COLS = [
    { key: "what", label: "", dim: true },
    { key: "a", label: "original" },
    { key: "b", label: "edited", accent: true },
  ];

  /* one program's section (borderless - the diff table is the only box);
     .changed says whether anything is in it */
  function reviewCard(e, bodyDiff) {
    var sect = BV.el("div", { class: "rv-sect" });
    var buf = BV.workspace.peek(e);
    var renamed = !!e.saveAs && e.saveAs.toUpperCase() !== stemOf(e.name).toUpperCase();

    var rows = [];
    if (renamed) rows.push({ what: "program name", a: stemOf(e.name), b: e.saveAs });
    var attrRows = buf ? attrChangeRows(buf) : [];
    var posRows = buf ? posChangeRows(buf, e) : [];
    rows = rows.concat(attrRows, posRows);

    var bodyChanged = bodyDiff &&
      (bodyDiff.stats.change + bodyDiff.stats.a_only + bodyDiff.stats.b_only) > 0;

    /* the header says WHAT KIND of change at a glance */
    var kinds = [];
    if (bodyChanged) kinds.push("body");
    if (attrRows.length) kinds.push(attrRows.length + " attribute" + (attrRows.length === 1 ? "" : "s"));
    if (posRows.length) kinds.push(posRows.length + " point" + (posRows.length === 1 ? "" : "s"));
    if (renamed) kinds.push(kinds.length ? "rename" : "rename only");
    var head = BV.el("div", { class: "rv-prog-h" });
    head.appendChild(BV.el("span", { class: "nm" }, BV.esc(BV.workspace.displayName(e))));
    head.appendChild(BV.el("span", { class: "kind" },
      BV.esc(kinds.length ? kinds.join(" + ") : "unchanged")));
    sect.appendChild(head);

    if (renamed) {
      sect.appendChild(BV.el("div", { class: "dim", style: "font-size:.76rem;margin:0 0 .3rem" },
        "exports as " + BV.esc(e.saveAs) + ".LS with its /PROG header repointed — " +
        "the source file is never touched"));
    }
    if (rows.length) sect.appendChild(BV.table(CHANGE_COLS, rows));

    if (bodyChanged) {
      var pd2 = BV.pdiffView(sect, { heads: ["original (" + originWord(e.root, true) + ")", "edited"],
                                     data: bodyDiff });
      var pills = BV.el("span", { class: "pills" });
      pills.appendChild(pd2.stats);
      var prev = BV.el("button", { class: "btn", title: "previous difference" }, "↑");
      var next = BV.el("button", { class: "btn", title: "next difference" }, "↓");
      prev.addEventListener("click", function () { pd2.jump(-1); });
      next.addEventListener("click", function () { pd2.jump(1); });
      pills.appendChild(prev);
      pills.appendChild(next);
      head.appendChild(pills);
    }

    var changed = rows.length > 0 || bodyChanged;
    if (buf && buf.base === null) {
      /* a restored draft whose pristine source could not be re-read: saying
         "no changes" here would be a lie - say what is actually known */
      sect.appendChild(BV.el("div", { style: "color:var(--warn);font-size:.8rem" },
        "the original could not be read — body and attribute changes cannot be shown"));
      changed = true;
    } else if (!changed) {
      sect.appendChild(BV.el("div", { class: "dim", style: "font-size:.8rem" },
        "no changes — matches " + BV.esc(originWord(e.root, false))));
    }
    return { el: sect, changed: changed };
  }

  /* list defaults to the whole working set (the export…-sibling button);
     the rail's ⋯ menu passes one entry. Sections group per ROBOT, unchanged
     programs fold behind a per-robot toggle - listed, never silently dropped. */
  function showReview(list) {
    list = (list || BV.workspace.entries()).slice();
    if (!list.length) { BV.toast("the workspace is empty"); return; }
    var body = BV.el("div", { class: "rv-body" });
    body.innerHTML = '<div class="dim" style="padding:1rem">reading originals…</div>';
    var m = BV.modal("review edits — original vs edited", body);
    m.el.classList.add("rv-modal");
    var sumEl = BV.el("span", { class: "meta rv-sum" });
    m.el.querySelector("h2").appendChild(sumEl);   /* the summary rides the title row */

    /* a draft restored from settings has base=null and is unsaved by
       definition - seed pristine first so "original" is real, never a guess;
       and learn what each source IS, so "original" is named honestly */
    var roots = [];
    list.forEach(function (e) { if (roots.indexOf(e.root) < 0) roots.push(e.root); });
    Promise.all(list.map(function (e) {
      var b = BV.workspace.peek(e);
      return b && b.base === null
        ? BV.workspace.buffer(e).catch(function () { return null; })
        : Promise.resolve(null);
    }).concat([BV.workspace.fetchSources(roots)])).then(function () {
      commitAll();          /* a point renamed on a line the caret never left */
      return Promise.all(list.map(function (e) {
        var b = BV.workspace.peek(e);
        if (b && b.base !== null && b.text !== b.base) {
          return BV.api.call("ws_diff_texts", b.base, b.text, false)
            .catch(function () { return null; });
        }
        return Promise.resolve(null);
      }));
    }).then(function (diffs) {
      if (!document.body.contains(body)) return;    /* closed mid-load */
      body.innerHTML = "";
      var byIdx = {};
      list.forEach(function (e, i) { byIdx[e.id] = i; });
      var changedN = 0;
      BV.workspace.byRobot().forEach(function (g) {
        var here = g.programs.filter(function (e) { return byIdx[e.id] !== undefined; });
        if (!here.length) return;
        var built = here.map(function (e) { return reviewCard(e, diffs[byIdx[e.id]]); });
        var chg = [];
        var clean = [];
        here.forEach(function (e, i) {
          (built[i].changed ? chg : clean).push({ e: e, card: built[i] });
        });
        changedN += chg.length;
        body.appendChild(BV.el("div", { class: "rv-robot-h" },
          '<span class="rb">' + BV.esc(g.label) + "</span>" +
          '<span class="meta">' + chg.length + " changed · " + clean.length + " unchanged</span>"));
        chg.forEach(function (c) { body.appendChild(c.card.el); });
        if (list.length === 1 && clean.length) {
          /* the rail's single-program review: the plain answer, not a fold */
          clean.forEach(function (c) { body.appendChild(c.card.el); });
        } else if (clean.length) {
          var det = BV.el("details", { class: "rv-unchanged" });
          det.innerHTML = "<summary>" + clean.length + " unchanged program" +
            (clean.length === 1 ? "" : "s") + "</summary>" +
            '<div class="names">' + clean.map(function (c) {
              return BV.esc(BV.workspace.displayName(c.e));
            }).join("<br>") + "</div>";
          body.appendChild(det);
        }
      });
      var nRobots = BV.workspace.byRobot().filter(function (g) {
        return g.programs.some(function (e) { return byIdx[e.id] !== undefined; });
      }).length;
      sumEl.textContent = list.length === 1
        ? BV.workspace.displayName(list[0])
        : changedN + " of " + list.length + " programs changed · " +
          nRobots + (nRobots === 1 ? " robot" : " robots");
    });
  }

  /* ------------------------------------------------------------------ *
   * save: the edit history
   *
   * Records the workspace's unsaved sources into their robots' HISTORY in
   * the library (ws_record -> edits.py): one new "edited" entry per source,
   * beside that robot's backups, never inside one. Every changed program of
   * such a source goes in - an entry is complete against its backup, so one
   * folder always holds everything that differs. A source that cannot keep
   * history (an import, a folder outside the library) is shown with its
   * reason BEFORE anything is tried, and still exports as before.
   * ------------------------------------------------------------------ */
  function noteInput() {
    return BV.el("input", { type: "text", class: "ws-note", spellcheck: "false",
      maxlength: "400",
      placeholder: "note for the history (optional) — what changed and why" });
  }

  function showSave() {
    settle().then(openSave);
  }

  function openSave() {
    var roots = BV.workspace.unsavedRoots();
    if (!roots.length) { BV.toast("nothing new to save"); return; }
    BV.api.call("ws_source_info", roots).then(function (info) {
      var body = BV.el("div", { class: "ws-save" });
      var ok = roots.filter(function (r) { return info[r] && info[r].recordable; });
      body.appendChild(BV.el("div", { class: "dim", style: "font-size:.8rem;margin-bottom:.5rem" },
        "each robot gets an <b>edited</b> entry in its history, beside its backups — " +
        "nothing is written to a robot or into a backup"));
      roots.forEach(function (r) {
        var si = info[r] || {};
        var n = BV.workspace.edits([r]).length;
        var row = BV.el("div", { class: "ws-save-row" + (si.recordable ? "" : " off") });
        row.innerHTML = '<span class="nm">' + BV.esc(labelFor(r)) + "</span>" +
          '<span class="n">' + n + " program" + (n === 1 ? "" : "s") + "</span>" +
          '<span class="why">' + BV.esc(si.recordable ? "→ its history"
                                                        : (si.why || "cannot be saved")) + "</span>";
        body.appendChild(row);
      });
      var note = noteInput();
      if (ok.length) body.appendChild(note);
      var acts = BV.el("div", { style: "display:flex;gap:.5rem;justify-content:flex-end;margin-top:.9rem" });
      var cancel = BV.el("button", { class: "btn" }, "cancel");
      var go = BV.el("button", { class: "btn primary" }, "save");
      go.disabled = !ok.length;
      acts.appendChild(cancel);
      acts.appendChild(go);
      body.appendChild(acts);
      var m = BV.modal("save to history", body, {
        onKey: function (e) {
          if (e.key === "Enter") { submit(); return true; }
          return false;
        },
      });
      function submit() {
        if (go.disabled) return;
        m.close(true);
        doSave(ok, note.value);
      }
      cancel.addEventListener("click", function () { m.close(true); });
      go.addEventListener("click", submit);
      if (ok.length) setTimeout(function () { try { note.focus(); } catch (x) {} }, 0);
    }).catch(function (e) { BV.toast("save failed: " + (e.message || e), 4500); });
  }

  /* record these roots; stamps clean exactly the entries whose source was
     saved (the backend echoes our own spelling of each root) */
  function doSave(roots, note) {
    var payload = BV.workspace.edits(roots);
    if (!payload.length) { BV.toast("nothing differs from its source"); return Promise.resolve(null); }
    return BV.api.call("ws_record", payload, note || "").then(function (res) {
      var done = [];
      (res.recorded || []).forEach(function (r) { done = done.concat(r.roots || []); });
      /* "already in the history" means it IS saved - clean it too */
      (res.skipped || []).forEach(function (s) {
        if (/already in the history/.test(s.reason || "")) done = done.concat(s.roots || []);
      });
      if (done.length) BV.workspace.markSaved(done);
      afterChange();
      refreshDirtyMarks();
      BV.toast(historySummary(res), 4500);
      return res;
    }).catch(function (e) {
      BV.toast("save failed: " + (e.message || e), 4500);
      return null;
    });
  }

  function historySummary(res) {
    var rec = (res && res.recorded) || [], skip = (res && res.skipped) || [];
    var parts = [];
    if (rec.length) {
      parts.push("saved to history: " + rec.map(function (r) {
        return r.robot + " (" + r.programs.length + " program" +
          (r.programs.length === 1 ? "" : "s") + ")";
      }).join(", "));
    }
    skip.forEach(function (s) { parts.push("not saved: " + s.label + " — " + s.reason); });
    return parts.join(" · ") || "nothing saved";
  }

  /* ------------------------------------------------------------------ *
   * export
   * ------------------------------------------------------------------ */
  /* before anything reads the working set WHOLE: every restored draft
     re-read from its source (until then edits() cannot see its changes),
     and every line's typed point edits folded into the point tables */
  function settle() {
    return BV.workspace.ensureSeeded().then(function () { commitAll(); });
  }

  function showExport() {
    settle().then(openExport);
  }

  function openExport() {
    var edits = BV.workspace.edits();
    if (!edits.length) { BV.toast("no edits to export"); return; }
    var body = BV.el("div");
    var byRoot = {};
    edits.forEach(function (e) { (byRoot[e.root] = byRoot[e.root] || []).push(e); });
    var html = '<div class="dim" style="font-size:.8rem;margin-bottom:.4rem">' +
      "one folder per robot — program names repeat across robots</div>";
    Object.keys(byRoot).forEach(function (root) {
      html += '<div style="margin:.5rem 0 .2rem;font-family:var(--font-mono);color:var(--accent)">' +
        BV.esc(labelFor(root)) + "/</div>";
      byRoot[root].forEach(function (e) {
        html += '<div style="padding-left:1.2rem;font-family:var(--font-mono);font-size:.82rem">' +
          BV.esc((e.save_as ? e.save_as + ".LS" : e.file.split("/").pop())) + "</div>";
      });
    });
    body.innerHTML = html;
    /* autosave: the export also keeps these edits in each robot's history,
       so a program put on a stick can be found and edited again later
       (remembered; on unless turned off) */
    var s = BV.state.settings || {};
    var auto = BV.el("label", { class: "ws-autosave",
      title: "also keep these edits in each robot's history in the library - an " +
             "\"edited\" entry beside its backups (imported programs have no robot " +
             "history and simply export)" });
    var cb = BV.el("input", { type: "checkbox", class: "lf-check" });
    cb.checked = s.ws_autosave !== false;
    auto.appendChild(cb);
    auto.appendChild(BV.el("span", null, "autosave"));
    body.appendChild(auto);
    var note = noteInput();
    note.style.display = cb.checked ? "" : "none";
    body.appendChild(note);
    cb.addEventListener("change", function () {
      note.style.display = cb.checked ? "" : "none";
      if (BV.state.settings) BV.state.settings.ws_autosave = cb.checked;
      BV.api.call("set_setting", "ws_autosave", cb.checked).catch(function () {});
    });
    var acts = BV.el("div",
      { style: "display:flex;gap:.5rem;justify-content:flex-end;margin-top:1rem" });
    var cancel = BV.el("button", { class: "btn" }, "cancel");
    var go = BV.el("button", { class: "btn primary" }, "choose folder…");
    acts.appendChild(cancel);
    acts.appendChild(go);
    body.appendChild(acts);
    var m = BV.modal("export edited programs", body);
    cancel.addEventListener("click", function () { m.close(true); });
    go.addEventListener("click", function () {
      var keep = cb.checked, noteText = note.value;
      m.close(true);
      BV.api.call("pick_export_folder").then(function (dest) {
        if (!dest) return;
        return BV.api.call("ws_export", edits, dest).then(function (res) {
          /* the files are on the stick; the history is a second, separate
             write - its failure is reported, never allowed to undo the export */
          var hist = keep
            ? BV.api.call("ws_record", edits, noteText).catch(function (e) {
                return { error: e.message || String(e) };
              })
            : Promise.resolve(null);
          return hist.then(function (rec) {
            BV.workspace.markSaved();
            afterChange();
            refreshDirtyMarks();
            showExported(res, rec);
          });
        });
      }).catch(function (e) { BV.toast("export failed: " + (e.message || e), 4500); });
    });
  }

  function showExported(res, rec) {
    var body = BV.el("div");
    var replaced = res.replaced || [];
    var html = "<p>exported <b>" + res.count + "</b> file" +
      (res.count === 1 ? "" : "s") + " to</p>" +
      '<p style="font-family:var(--font-mono);font-size:.8rem;word-break:break-all">' +
      BV.esc(res.dest) + "</p>" +
      '<ul class="dim" style="margin:.3rem 0 0 1.1rem;font-size:.82rem">' +
      (res.files || []).map(function (f) {
        return "<li>" + BV.esc(f) + (replaced.indexOf(f) >= 0
          ? ' <span class="pill warn" title="a file of this name was already there and was replaced">replaced</span>'
          : "") + "</li>";
      }).join("") +
      "</ul>";
    /* what autosave did - said per robot, including what it did NOT keep */
    if (rec && rec.error) {
      html += '<p class="ws-hist err">not saved to history: ' + BV.esc(rec.error) + "</p>";
    } else if (rec) {
      (rec.recorded || []).forEach(function (r) {
        html += '<p class="ws-hist">saved to history: <b>' + BV.esc(r.robot) + "</b> · " +
          r.programs.length + " program" + (r.programs.length === 1 ? "" : "s") + "</p>";
      });
      (rec.skipped || []).forEach(function (sk) {
        html += '<p class="ws-hist dim">not in history: ' + BV.esc(sk.label) + " — " +
          BV.esc(sk.reason) + "</p>";
      });
    }
    body.innerHTML = html;
    var acts = BV.el("div",
      { style: "display:flex;gap:.6rem;justify-content:flex-end;margin-top:1rem" });
    var reveal = BV.el("button", { class: "btn" }, "reveal in explorer");
    var done = BV.el("button", { class: "btn primary" }, "done");
    acts.appendChild(reveal);
    acts.appendChild(done);
    body.appendChild(acts);
    var m = BV.modal("exported", body);
    reveal.addEventListener("click", function () {
      BV.api.call("reveal_export_folder", res.dest).catch(function () {});
    });
    done.addEventListener("click", function () { m.close(true); });
  }

  /* ------------------------------------------------------------------ *
   * keys (workspace-local; the global map lives in keys.js)
   * ------------------------------------------------------------------ */
  document.addEventListener("keydown", function (e) {
    if (location.hash.split("/")[0] !== "#edit") return;
    if (BV.modalOpen()) return;
    if (e.ctrlKey && e.key === "Tab") {
      /* inside the workspace ctrl+tab means "next program tab"; stop it here so
         keys.js's app-wide backup cycling does not also fire */
      e.preventDefault();
      e.stopPropagation();
      cycleTab(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.ctrlKey && (e.key === "f" || e.key === "F")) {
      e.preventDefault();
      var sel = "";
      try { sel = String(window.getSelection()); } catch (x) {}
      /* a multi-line selection prefills a BLOCK search, where the first
         line's leading spaces are part of the match - only trim one-liners */
      if (sel.indexOf("\n") < 0) sel = sel.trim();
      if (!st.railOpen) { st.railOpen = true; persistPanels(); renderShell(); }
      st.railTab = "find";
      renderRail(sel || undefined);
      return;
    }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === "s" || e.key === "S")) {
      /* save to history - and swallow the browser's own "save page as" */
      e.preventDefault();
      e.stopPropagation();
      showSave();
      return;
    }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === "w" || e.key === "W")) {
      /* close the active tab - and swallow the browser accelerator, which
         would close the whole window */
      e.preventDefault();
      e.stopPropagation();
      var leafW = activeLeafObj();
      if (leafW.tabs.length) closeTab(leafW, leafW.active);
      return;
    }
    if (e.ctrlKey && e.shiftKey && (e.key === "t" || e.key === "T")) {
      e.preventDefault();
      e.stopPropagation();
      reopenClosedTab();
      return;
    }
    if (e.key === "Delete" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      /* Delete belongs to whatever is being typed in first - an editor, a find
         box, a rename field. It only reaches the rail when nothing is, the
         working set is the rail tab on show, and rows are actually lit (the
         head says how many, so this can never fire blind). */
      var a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable)) return;
      if (st.railTab !== "set" || !st.railOpen || !selCount()) return;
      e.preventDefault();
      e.stopPropagation();
      removeEntries(selEntries());
      return;
    }
    if (e.key === "Escape" && qc.on && qc.text !== null) {
      /* an armed clip is the most transient state on screen: esc drops it
         before it means anything else */
      qc.text = null;
      qc.srcKey = null;
      syncQcUi();
      return;
    }
    if (e.key === "Escape" && pd.armed) {
      pd.armed = false;
      pd.picked = [];
      renderPanes();
      if (st.railTab === "set" && st.railOpen) renderWorkingSet();
      return;
    }
    if (e.key === "Escape" && st.railTab === "find") {
      st.railTab = "set";
      renderRail();
    }
  }, true);

  BV.state.on("workspace", function () {
    if (el.counts) updateCounts();
    schedulePaneDiff();          /* every buffer mutation funnels through here */
  });

  BV.openWorkspace = function () {
    if (location.hash === "#edit") BV.route();
    else location.hash = "#edit";
  };

  /* files or a folder dropped anywhere on the workspace import like the
     import… button (home.js's drop dispatcher routes by screen) */
  BV.dropHandlers = BV.dropHandlers || {};
  BV.dropHandlers["#edit"] = importPaths;

  BV.tabs = BV.tabs || [];
  BV.tabs.push({ id: "edit", label: "edit", render: render,
                 hidden: true, always: true, shell: true });
})();
