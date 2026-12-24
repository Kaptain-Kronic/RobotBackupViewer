/* components/backuptabs.js - the browser-style backup tabs (#sessionbar) and
   BV.session, the frontend's view of the server session registry.

   One tab per open backup, riding the topbar like a browser: click to
   switch, ✕ / middle-click to close, drag to rearrange (BV.dragReorder,
   axis "x"), right-click for [pop out · close], and TEAR OFF a tab into its
   own OS window by dragging it down out of the strip (or right out of the
   window, which still works). The context menu is the guaranteed path; the
   drags are forgiving enhancements. The strip stays visible on the home
   screen - home is just a screen, the tabs persist - with no tab highlighted
   there.

   State model: BV.state.manifest stays "what THIS window is showing";
   switching tabs re-points it (per-backup UI memory lives in state.js's
   buckets, so every tab restores exactly how you left it). */
(function () {
  "use strict";

  var bar = document.getElementById("sessionbar");
  var onShell = false;      /* router tells us; shell routes highlight no tab */
  var screenLabel = null;   /* breadcrumb segment on the active tab ("io") */

  function find(sid) {
    return BV.session.list.find(function (t) { return t.sid === sid; });
  }

  function labelOf(m) {
    return m.robot_name || m.camera_name || m.name || m.path || "backup";
  }

  BV.session = {
    list: [],          /* {sid, robotId, label, edited, lastHash} in display order */
    currentSid: null,

    /* adopt a freshly opened backup's manifest into the strip (the server
       already made it active). Dedupe by sid: re-opening lands on the
       existing tab. Callers still setManifest + route themselves. */
    open: function (m) {
      if (!m || !m.sid) return;
      var t = find(m.sid);
      if (!t) {
        t = { sid: m.sid, robotId: m.robot_id || null, label: labelOf(m),
              edited: !!m.edit, lastHash: null };
        BV.session.list.push(t);
      } else {
        t.robotId = m.robot_id || t.robotId;
        t.label = labelOf(m);
        t.edited = !!m.edit;
      }
      BV.session.currentSid = m.sid;
      render();
    },

    /* a dated-backup switch: the SAME tab now shows a different snapshot -
       keep its slot and remembered route, swap its identity */
    retarget: function (oldSid, m) {
      var t = find(oldSid);
      if (!t) { BV.session.open(m); return; }
      t.sid = m.sid;
      t.robotId = m.robot_id || t.robotId;
      t.label = labelOf(m);
      t.edited = !!m.edit;
      BV.session.currentSid = m.sid;
      render();
    },

    /* re-seed the strip from the server registry (list_open_sessions rows)
       after a page refresh: the JS rebooted empty while the server kept every
       session open — without this the lost tabs are invisible, unclosable,
       and still count against the session cap. Registry order is open order,
       and a row the strip already shows keeps its entry (and its lastHash).
       Pop-outs own their windows and never ride the strip. Never steals
       currentSid — boot's get_state names the active one via open(). */
    adopt: function (rows) {
      var tabs = (rows || []).filter(function (r) {
        return r && r.sid && r.owner === "tab";
      });
      if (!tabs.length) return;
      var merged = [], seen = {};
      tabs.forEach(function (r) {
        var t = find(r.sid) || { sid: r.sid, robotId: r.robot_id || null,
          label: r.label || "backup", edited: !!r.edited, lastHash: null };
        merged.push(t);
        seen[t.sid] = 1;
      });
      /* anything the strip shows that the registry list missed stays (a tab
         opened in the gap between the two boot calls) */
      BV.session.list.forEach(function (t) { if (!seen[t.sid]) merged.push(t); });
      BV.session.list = merged;
      render();
    },

    /* browser dedupe for library opens: a robot already on a tab gets
       focused instead of rebuilt. Returns true when it handled the open. */
    focusRobot: function (robotId) {
      if (!robotId) return false;
      var t = BV.session.list.find(function (x) { return x.robotId === robotId; });
      if (!t) return false;
      BV.session.switchTo(t.sid);
      return true;
    },

    switchTo: function (sid) {
      BV.api.call("switch_session", sid).then(function (r) {
        if (r.owner === "popout") return;   /* server fronted its window */
        BV.session.currentSid = sid;
        BV.state.compare = r.compare || null;
        BV.state.setManifest(r.manifest);
        var t = find(sid);
        var want = (t && t.lastHash) || "#overview";
        if (location.hash === want) BV.route();
        else location.hash = want;
        render();
      }).catch(function (e) { BV.toast(e.message); });
    },

    close: function (sid) {
      var t = find(sid);
      if (!t) return;
      BV.api.call("close_session", sid).catch(function () {}).then(function () {
        dropTab(sid, true);
      });
    },

    /* ownership TRANSFERS to the pop-out: the tab leaves the strip without
       closing the session; the pop-out window's close drops it. */
    popOut: function (sid) {
      var t = find(sid);
      if (!t) return;
      BV.api.call("pop_out_backup", sid).then(function () {
        dropTab(sid, false);
      }).catch(function (e) { BV.toast(e.message); });
    },
  };

  /* ---- remote-view chips (BV.remotes) ----
     Live camera remotes (the CV-X mirror, the MTX web UI) ride the same
     strip as the backup tabs: a chip with the monitor icon, click to bring
     the view up, ✕ / middle-click to disconnect. Esc and any navigation
     HIDE the view instead (the session stays connected, the chip stays) -
     router.route() calls hideVisible, so going anywhere parks the remote.
     One remote is visible at a time. The remote modules own their overlays
     and register {show, hide, destroy} here; this file only owns the chips.
     (Solo pop-outs have no strip - remotes stay takeover-style there.) */
  BV.remotes = {
    list: [],           /* {key, kind "cvx"|"mtx", label, ctl:{show,hide,destroy}} */
    visibleKey: null,

    find: function (key) {
      return BV.remotes.list.find(function (r) { return r.key === key; }) || null;
    },
    add: function (r) {
      if (BV.remotes.visibleKey && BV.remotes.visibleKey !== r.key) {
        var v = BV.remotes.find(BV.remotes.visibleKey);
        if (v) v.ctl.hide();
      }
      BV.remotes.list.push(r);
      BV.remotes.visibleKey = r.key;    /* a remote opens showing */
      render();
    },
    /* the module's teardown calls this - never call ctl.destroy from here */
    drop: function (key) {
      var i = BV.remotes.list.findIndex(function (r) { return r.key === key; });
      if (i < 0) return;
      BV.remotes.list.splice(i, 1);
      if (BV.remotes.visibleKey === key) BV.remotes.visibleKey = null;
      render();
    },
    /* bring a known remote up (hiding whichever other one was). False for an
       unknown key, so openers fall through to dialling fresh. */
    focus: function (key) {
      var r = BV.remotes.find(key);
      if (!r) return false;
      if (BV.remotes.visibleKey && BV.remotes.visibleKey !== key) {
        var v = BV.remotes.find(BV.remotes.visibleKey);
        if (v) v.ctl.hide();
      }
      r.ctl.show();
      BV.remotes.visibleKey = key;
      render();
      return true;
    },
    /* leaving for the app (esc, any route): connected, parked on its chip */
    hideVisible: function () {
      var v = BV.remotes.find(BV.remotes.visibleKey);
      if (!v) return;
      v.ctl.hide();
      BV.remotes.visibleKey = null;
      render();
    },
  };

  /* remove a tab from the strip; killBucket also forgets its UI memory
     (close = end of the backup's lifetime here; pop-out keeps nothing local
     either - the new window builds its own state) */
  function dropTab(sid, killBucket) {
    var t = find(sid);
    if (!t) return;
    var i = BV.session.list.indexOf(t);
    BV.session.list.splice(i, 1);
    if (killBucket !== false) BV.state.dropBucket(sid);
    if (BV.session.currentSid === sid) {
      var next = BV.session.list[i] || BV.session.list[i - 1];
      if (next) { BV.session.switchTo(next.sid); return; }
      BV.session.currentSid = null;
      BV.state.compare = null;
      BV.state.setManifest(null);
      BV.goHome();
    }
    render();
  }

  /* the router notes each non-shell hash so a tab switch lands where you left */
  BV.session.noteHash = function (hash) {
    var t = find(BV.session.currentSid);
    if (t) t.lastHash = hash;
  };
  /* the active tab is a BREADCRUMB: "DD… · io ▾". The router feeds the
     screen name per route (null on shell screens - the segment vanishes,
     tabs read as pure robot names there). Clicking the active tab opens
     the screens menu; every other click still switches tabs. */
  BV.session.setScreen = function (label) {
    if (screenLabel === label) return;
    screenLabel = label;
    render();
  };
  BV.session.setShell = function (shell) {
    if (onShell === shell) return;
    onShell = shell;
    render();
  };

  /* a relocate/merge released sessions server-side: their tabs go quietly */
  BV.state.on("sessions-released", function (sids) {
    var hit = false;
    (sids || []).forEach(function (sid) {
      if (find(sid)) { hit = true; dropTab(sid, true); }
    });
    if (hit) BV.toast("backup moved — tab closed");
  });

  var _dr = BV.dragReorder({
    zones: [bar],
    axis: "x",
    itemSelector: ".stab",
    onDrop: function () {
      var order = Array.prototype.map.call(
        bar.querySelectorAll(".stab"), function (el) { return el.dataset.sid; });
      BV.session.list.sort(function (a, b) {
        return order.indexOf(a.sid) - order.indexOf(b.sid);
      });
    },
  });

  /* where the drag started, in SCREEN coords. A tear-off is judged on the
     DELTA rather than an absolute position, which avoids having to work out
     where the strip sits inside the window chrome - and is the whole reason
     this works when the window is maximized. */
  var dragFromY = null;
  bar.addEventListener("dragstart", function (e) {
    var item = e.target && e.target.closest ? e.target.closest(".stab") : null;
    dragFromY = item ? (e.screenY || 0) : null;
  });

  /* pop out: released outside the window (with margin), OR torn straight DOWN
     out of the strip. Releasing outside is impossible when the window is
     maximized, which is most of the time on a plant PC. Either way the drag
     must not have been dropped on anything - ambiguity is a no-op, never a
     surprise window. */
  var TEAR_DOWN = 60;   /* px below where the drag started */
  bar.addEventListener("dragend", function (e) {
    var item = e.target && e.target.closest ? e.target.closest(".stab") : null;
    var from = dragFromY; dragFromY = null;
    if (!item) return;
    if (e.dataTransfer && e.dataTransfer.dropEffect !== "none") return;
    var M = 40;
    var out = e.screenX < window.screenX - M
      || e.screenX > window.screenX + window.outerWidth + M
      || e.screenY < window.screenY - M
      || e.screenY > window.screenY + window.outerHeight + M;
    /* dragReorder owns horizontal motion inside the strip and accepts those
       drops, so a reorder never reaches here with dropEffect "none" */
    var torn = from !== null && (e.screenY - from) > TEAR_DOWN;
    if ((out || torn) && (e.screenX || e.screenY)) BV.session.popOut(item.dataset.sid);
  });

  function render() {
    if (!bar) return;
    bar.innerHTML = "";
    var remoteUp = !!BV.remotes.visibleKey;
    BV.session.list.forEach(function (t) {
      /* a visible remote holds the strip's highlight - the backup underneath
         is not what the window is showing */
      var active = !onShell && !remoteUp && t.sid === BV.session.currentSid;
      var el = BV.el("div", { class: "stab" + (active ? " active" : ""), title: t.sid });
      el.dataset.sid = t.sid;
      el.appendChild(BV.el("span", { class: "stab-label" }, BV.esc(t.label)));
      /* an edited copy from the robot's history, never a pulled backup - the
         strip says so on every tab that shows one */
      if (t.edited) {
        var ed = BV.pill.node("edited", "acc");
        ed.classList.add("stab-edited");
        ed.title = "an edited copy from this robot's history - not a backup";
        el.appendChild(ed);
      }
      if (active && screenLabel) {
        el.appendChild(BV.el("span", { class: "stab-screen",
          title: "screens (1-9, 0, -, =)" }, "· " + BV.esc(screenLabel) + " ▾"));
      }
      var x = BV.el("button", { class: "stab-x", title: "close" }, "✕");
      x.addEventListener("click", function (e) {
        e.stopPropagation();
        BV.session.close(t.sid);
      });
      el.appendChild(x);
      el.addEventListener("click", function () {
        if (_dr.isRecentDrag()) return;
        /* with a remote up, clicking ANY backup tab returns to the app -
           the current one included (that click must not open the screens
           menu under the remote it just left) */
        if (BV.remotes.visibleKey) {
          BV.remotes.hideVisible();
          if (onShell || t.sid !== BV.session.currentSid) BV.session.switchTo(t.sid);
          return;
        }
        if (onShell || t.sid !== BV.session.currentSid) BV.session.switchTo(t.sid);
        /* clicking the tab you are already ON asks "where within?" */
        else if (screenLabel && BV.screensMenu) BV.screensMenu(el);
      });
      el.addEventListener("auxclick", function (e) {
        if (e.button === 1) BV.session.close(t.sid);
      });
      /* right-click = everything you can do with this backup: the ROBOT's own
         actions (whatever the library row offers it — home.js owns them, this
         strip only asks) above the two that belong to the tab itself. A robot
         is reachable from wherever it is open, so sending one to the edit
         workspace no longer means routing back to the listing first.

         The items arrive through a promise (the listing may not be loaded
         yet); it is already settled in the normal case, so the menu still
         opens under the cursor. A backup with no library entry behind it —
         and a window that can't reach the listing at all — keeps the plain
         two-item menu rather than showing actions that would do nothing. */
      el.addEventListener("contextmenu", function (e) {
        e.preventDefault();
        var at = { x: e.clientX, y: e.clientY };
        var own = [
          { label: "pop out", onClick: function () { BV.session.popOut(t.sid); } },
          { label: "close", onClick: function () { BV.session.close(t.sid); } },
        ];
        var ask = (BV.libActions && BV.libActions.robotMenu)
          ? BV.libActions.robotMenu(t.robotId) : Promise.resolve([]);
        ask.then(function (items) {
          BV.menu(at, items.length ? items.concat([{ sep: true }], own) : own);
        });
      });
      _dr.wire(el);
      bar.appendChild(el);
    });
    BV.remotes.list.forEach(function (r) {
      var active = BV.remotes.visibleKey === r.key;
      var el = BV.el("div", { class: "stab remote" + (active ? " active" : ""),
        title: (r.kind === "cvx" ? "CV-X remote · " : "MTX remote · ") + r.label });
      el.appendChild(BV.el("span", { class: "stab-ico" }, BV.icon("remote")));
      el.appendChild(BV.el("span", { class: "stab-label" }, BV.esc(r.label)));
      var x = BV.el("button", { class: "stab-x", title: "disconnect" }, "✕");
      x.addEventListener("click", function (e) {
        e.stopPropagation();
        r.ctl.destroy();
      });
      el.appendChild(x);
      el.addEventListener("click", function () {
        if (!active) BV.remotes.focus(r.key);
      });
      el.addEventListener("auxclick", function (e) {
        if (e.button === 1) r.ctl.destroy();
      });
      el.addEventListener("contextmenu", function (e) {
        e.preventDefault();
        BV.menu({ x: e.clientX, y: e.clientY }, [
          { label: "disconnect", onClick: function () { r.ctl.destroy(); } },
        ]);
      });
      bar.appendChild(el);
    });
    bar.classList.toggle("hidden", !BV.session.list.length && !BV.remotes.list.length);
  }
})();
