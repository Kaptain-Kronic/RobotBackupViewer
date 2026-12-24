/* workspace.js - BV.workspace: the multi-robot edit working set.

   State is MODULE-LEVEL on purpose. BV.tabState is per-backup (state.js
   re-points tabData on every setManifest and dropBucket deletes it when a
   backup tab closes), so a working set kept there would vanish the moment you
   switched robots - and would read empty with no backup open at all, which is
   exactly when the workspace still has to work.

   Every entry has a STABLE id. It is not derived from the rename, so renaming
   a program keeps its open tabs and its undo history; and two entries may share
   one source file with different names, which is what a duplicate IS. The id
   embeds root + relative path (never the basename - every robot has a MAIN.LS)
   plus a per-source sequence number.

   Programs are read and exported through the path-addressed ws_* endpoints, so
   the workspace never opens a session and is not bound by MAX_OPEN_SESSIONS.
   A root is whatever the programs came from: a library backup, an EDITED COPY
   from a robot's history (edits.py - its programs resolve through the copy's
   layered view), or an IMPORT batch copied in from a stick (origin "import").

   The working set and every buffer that differs from its source persist to
   %APPDATA% via set_setting (never localStorage), so closing the app does not
   lose your edits - saved or exported ones included.

   Two words, kept apart on purpose:
     changed = the buffer differs from its SOURCE file. What export and save
               carry, and what survives a restart.
     dirty   = changed since it was last saved or exported (the dots, and the
               discard guards). A saved buffer is clean but still changed. */
(function () {
  "use strict";

  var MAX_DRAFT_BYTES = 4 * 1024 * 1024;   /* keep settings.json sane */

  /* [{id, root, file, name, label, saveAs, exportedAs, origin?, source?,
      sha1?}] in insertion order (origin/source/sha1: an imported program's
      provenance - where on the stick it came from) */
  var entries = [];
  var bufs = {};       /* id -> {text, base, attrs, baseAttrs, positions, posEdits, exported} */
  var loaded = false;

  function byId(id) {
    for (var i = 0; i < entries.length; i++) if (entries[i].id === id) return entries[i];
    return null;
  }
  function idFor(root, file, seq) {
    return root + BV.KEYSEP + file + BV.KEYSEP + seq;
  }
  function nextSeq(root, file) {
    var n = 0;
    entries.forEach(function (e) {
      if (e.root === root && e.file === file) n++;
    });
    return n;
  }
  function changed() {
    BV.state.emit("workspace", entries.length);
    save();
  }

  /* ---- persistence ---- */
  var saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      var drafts = {}, bytes = 0, dropped = 0;
      /* every buffer that differs from its source is remembered - saved and
         exported ones too, flagged x. Only DIRTY ones used to be kept, so an
         export dropped its buffers here and the next launch quietly re-read
         each program from the backup: the edits looked gone. Unsaved work
         goes first, so a tight budget never trades it for a saved copy. */
      var ids = Object.keys(bufs).filter(function (id) { return changedBuf(bufs[id]); });
      ids.sort(function (a, b) { return (isDirtyBuf(bufs[b]) ? 1 : 0) - (isDirtyBuf(bufs[a]) ? 1 : 0); });
      ids.forEach(function (id) {
        var b = bufs[id];
        var d = { t: b.text, a: b.attrs, p: b.posEdits };
        /* the point table travels with its text: a renumbered body restored
           without it would hand the export numbers no /POS record answers to */
        if (b.pm) d.m = b.pm;
        if (!isDirtyBuf(b)) d.x = 1;
        var blob = JSON.stringify(d);
        if (bytes + blob.length > MAX_DRAFT_BYTES) { dropped++; return; }
        bytes += blob.length;
        drafts[id] = d;
      });
      if (dropped) BV.toast(dropped + " draft(s) too large to remember", 3000);
      BV.api.call("set_setting", "ws_entries", entries).catch(function () {});
      BV.api.call("set_setting", "ws_drafts", drafts).catch(function () {});
    }, 400);
  }

  function isDirtyBuf(b) {
    if (!b) return false;
    /* exported === null means never stamped - a draft restored from settings,
       which is unsaved work by definition */
    if (b.exported === null) return true;
    return snap(b) !== b.exported;
  }
  function snap(b) { return JSON.stringify([b.text, b.attrs, b.posEdits, b.pm || null]); }
  function stamp(b) { b.exported = snap(b); }
  /* does the buffer differ from its SOURCE file? (see the header: changed,
     not dirty). A restored draft whose source has not been re-read yet
     counts - it was only persisted because it did. */
  function changedBuf(b) {
    if (!b) return false;
    if (b.base === null) return true;
    if (b.text !== b.base) return true;
    if (attrDiff(b.attrs, b.baseAttrs)) return true;
    if (pointEdits(b).length) return true;
    return Object.keys(b.posEdits || {}).length > 0;
  }

  BV.workspace = {
    load: function () {
      if (loaded) return;
      loaded = true;
      var s = BV.state.settings || {};
      var saved = s.ws_entries, drafts = s.ws_drafts || {};
      if (Object.prototype.toString.call(saved) === "[object Array]") {
        saved.forEach(function (e) {
          if (!e || !e.root || !e.file) return;
          entries.push(provenance({
            id: e.id || idFor(e.root, e.file, nextSeq(e.root, e.file)),
            root: e.root, file: e.file,
            name: e.name || e.file.split("/").pop(),
            label: e.label || "", saveAs: e.saveAs || "",
            exportedAs: e.exportedAs || "",
          }, e));
        });
      }
      Object.keys(drafts).forEach(function (id) {
        var d = drafts[id];
        if (!d) return;
        /* keep the text; base/baseAttrs fill in on the first buffer() call */
        var b = { text: d.t, base: null, attrs: d.a || {}, baseAttrs: null,
                  positions: [], posEdits: d.p || {}, exported: null,
                  pm: d.m || null, pmText: d.t };
        /* x: it had been saved or exported when the app closed - it comes
           back as the edit it is, clean, not as unsaved work */
        if (d.x) stamp(b);
        bufs[id] = b;
      });
      if (entries.length) BV.state.emit("workspace", entries.length);
    },

    entries: function () { return entries.slice(); },
    count: function () { return entries.length; },
    byId: byId,
    /* what the tabs and rail show: the rename if there is one */
    displayName: function (e) {
      if (!e) return "";
      return e.saveAs ? e.saveAs + ".LS" : e.name;
    },
    /* is this SOURCE already in the set (ignoring duplicates' names)? */
    hasSource: function (root, file) {
      return entries.some(function (e) { return e.root === root && e.file === file; });
    },

    /* is this exact stick file (same path, same bytes) already imported? A
       second import of it would only add a twin of what is open. */
    hasImport: function (source, sha1) {
      return entries.some(function (e) {
        return e.origin === "import" && e.source === source && e.sha1 === sha1;
      });
    },

    /* add: {root, file, name?, label?, origin?, source?, sha1?}. A source
       already present is not added again - use duplicate() for a second copy
       under a new name. */
    add: function (e) {
      if (!e || !e.root || !e.file) return null;
      if (this.hasSource(e.root, e.file)) return null;
      var entry = provenance({
        id: idFor(e.root, e.file, nextSeq(e.root, e.file)),
        root: e.root, file: e.file,
        name: e.name || e.file.split("/").pop(),
        label: e.label || "", saveAs: "", exportedAs: "",
      }, e);
      entries.push(entry);
      changed();
      return entry;
    },
    addMany: function (list) {
      var n = 0;
      (list || []).forEach(function (e) { if (BV.workspace.add(e)) n++; });
      return n;
    },

    /* a second entry on the same source under a new name, with its OWN buffer.
       emptyBody starts it blank - the cheapest honest "new program", since the
       header it clones is one a real controller already accepted. */
    duplicate: function (id, newName, emptyBody) {
      var src = byId(id);
      if (!src) return null;
      var base = String(newName || "").replace(/\.[Ll][Ss]$/, "");
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(base)) return null;
      if (this.nameTaken(src.root, base, null)) return null;
      var entry = provenance({
        id: idFor(src.root, src.file, nextSeq(src.root, src.file)),
        root: src.root, file: src.file, name: src.name,
        label: src.label, saveAs: base, exportedAs: "",
      }, src);
      entries.push(entry);
      var from = bufs[id];
      if (from && from.base !== null) {
        var text = emptyBody ? "" : from.text;
        bufs[entry.id] = {
          text: text, base: from.base,
          attrs: copy(from.attrs), baseAttrs: from.baseAttrs,
          positions: from.positions || [], posEdits: {}, exported: null,
          /* a copy's body names the points the way its source's does now,
             so it takes the source's point table with it */
          pm: emptyBody ? pmFromPositions(from.positions) : JSON.parse(JSON.stringify(from.pm || null)),
          pmText: text,
        };
      } else if (emptyBody) {
        /* seed lazily but remember it must come up empty */
        bufs[entry.id] = { text: "", base: null, attrs: {}, baseAttrs: null,
                           positions: [], posEdits: {}, exported: null,
                           pm: null, pmText: "" };
      }
      changed();
      return entry;
    },

    /* is a program name already used for this robot in the workspace? */
    nameTaken: function (root, base, exceptId) {
      var want = String(base || "").toUpperCase();
      return entries.some(function (e) {
        if (e.root !== root || e.id === exceptId) return false;
        var n = (e.saveAs ? e.saveAs : e.name.replace(/\.[Ll][Ss]$/, "")).toUpperCase();
        return n === want;
      });
    },

    /* "" clears the rename (export under the source's own name) */
    rename: function (id, newName) {
      var e = byId(id);
      if (!e) return false;
      var base = String(newName || "").replace(/\.[Ll][Ss]$/, "");
      if (base && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(base)) return false;
      if (base && this.nameTaken(e.root, base, id)) return false;
      /* clearing a rename must not collide with the source name either */
      e.saveAs = base;
      changed();
      return true;
    },

    remove: function (id) {
      var i = -1;
      entries.forEach(function (e, k) { if (e.id === id) i = k; });
      if (i < 0) return false;
      entries.splice(i, 1);
      delete bufs[id];
      changed();
      return true;
    },
    clear: function () { entries = []; bufs = {}; changed(); },

    /* grouped for the rail: [{label, root, programs:[entry]}] in insertion order */
    byRobot: function () {
      var order = [], groups = {};
      entries.forEach(function (e) {
        var g = groups[e.root];
        if (!g) {
          g = groups[e.root] = { root: e.root,
                                 label: e.label || e.root.split(/[\\/]/).pop(),
                                 programs: [] };
          order.push(g);
        }
        g.programs.push(e);
      });
      return order;
    },

    /* promise of the buffer for an ENTRY, seeded from PRISTINE bytes on first use */
    buffer: function (e) {
      if (!e) return Promise.reject(new Error("no entry"));
      var b = bufs[e.id];
      if (b && b.base !== null) return Promise.resolve(b);
      return BV.api.call("ws_get_program", e.root, e.file).then(function (res) {
        var cur = bufs[e.id];
        if (cur) {
          cur.base = res.body;
          cur.baseAttrs = res.attrs;
          cur.positions = res.positions || [];
          if (!cur.attrs || !Object.keys(cur.attrs).length) cur.attrs = copy(res.attrs);
          /* a draft from before point tracking: start from the file's own
             table (it cannot have renumbered anything) */
          if (!cur.pm) cur.pm = pmFromPositions(cur.positions);
          if (cur.pmText === undefined || cur.pmText === null) cur.pmText = cur.text;
          return cur;
        }
        b = bufs[e.id] = {
          text: res.body, base: res.body,
          attrs: copy(res.attrs), baseAttrs: res.attrs,
          positions: res.positions || [], posEdits: {}, exported: null,
          pm: pmFromPositions(res.positions), pmText: res.body,
        };
        stamp(b);
        return b;
      });
    },
    peek: function (e) { return (e && bufs[e.id]) || null; },

    setBody: function (e, text) {
      var b = e && bufs[e.id];
      if (!b) return;
      b.text = text;
      changed();
    },
    setAttr: function (e, name, value) {
      var b = e && bufs[e.id];
      if (!b) return;
      b.attrs[name] = value;
      changed();
    },
    setPos: function (e, edit) {
      var b = e && bufs[e.id];
      if (!b) return;
      var pk = edit.id + "|" + edit.gp + "|" + edit.field;
      if (edit.value === null || edit.value === "") delete b.posEdits[pk];
      else b.posEdits[pk] = edit;
      changed();
    },
    getPos: function (e, id, gp, field) {
      var b = e && bufs[e.id];
      var x = b && b.posEdits[id + "|" + gp + "|" + field];
      return x ? x.value : null;
    },

    dirty: function (e) { return isDirtyBuf(e && bufs[e.id]); },
    dirtyCount: function () {
      return Object.keys(bufs).filter(function (id) { return isDirtyBuf(bufs[id]); }).length;
    },
    anyDirty: function () { return this.dirtyCount() > 0; },

    /* differs from its source (see the header), or carries a rename - what
       an export or a save of this entry would write */
    changed: function (e) {
      return !!e && (!!e.saveAs || changedBuf(bufs[e.id]));
    },
    changedCount: function () {
      var self = this;
      return entries.filter(function (e) { return self.changed(e); }).length;
    },
    /* the roots holding anything not yet saved or exported - the sources a
       save should record (each with ALL its changed entries: a save is
       complete against its backup, not just the latest keystrokes) */
    unsavedRoots: function () {
      var self = this, out = [];
      entries.forEach(function (e) {
        if (out.indexOf(e.root) < 0 && self.pending(e)) out.push(e.root);
      });
      return out;
    },

    /* "pending" = anything not yet exported: buffer edits (dirty) OR a rename
       the export hasn't written yet. A rename IS a change even with no edits -
       gating the export button on buffer dirt alone made a rename-only
       workspace unexportable. Dots/discard guards stay on dirty(): a rename is
       visible in the entry's own name and cheap to redo, unlike typed work. */
    pending: function (e) {
      if (!e) return false;
      return this.dirty(e) || (e.saveAs || "") !== (e.exportedAs || "");
    },
    pendingCount: function () {
      var self = this;
      return entries.filter(function (e) { return self.pending(e); }).length;
    },

    /* ws_export / ws_record payload: every entry whose buffer differs from
       PRISTINE, plus every entry carrying a rename (a rename IS a change even
       with no edits). `roots`, when given, keeps only entries from those. */
    edits: function (roots) {
      var out = [];
      entries.forEach(function (e) {
        if (roots && roots.indexOf(e.root) < 0) return;
        var b = bufs[e.id];
        if (!b || b.base === null) {
          /* never opened: only a rename is worth exporting */
          if (e.saveAs) {
            out.push({ root: e.root, file: e.file, label: e.label,
                       save_as: e.saveAs, body: null, attrs: null, positions: null });
          }
          return;
        }
        var body = b.text === b.base ? null : tokens(b.base.split("\n"), b.text.split("\n"));
        var attrs = attrDiff(b.attrs, b.baseAttrs);
        var pos = Object.keys(b.posEdits).map(function (k) { return b.posEdits[k]; });
        var pts = pointEdits(b);
        if (!body && !attrs && !pos.length && !pts.length && !e.saveAs) return;
        out.push({ root: e.root, file: e.file, label: e.label,
                   save_as: e.saveAs || "", body: body, attrs: attrs,
                   positions: pos.length ? pos : null,
                   points: pts.length ? pts : null });
      });
      return out;
    },

    /* stamp buffers clean after an export or a save. `roots`, when given,
       stamps only entries from those sources - a save that recorded one
       robot's history leaves an imported program's edits honestly unsaved */
    markSaved: function (roots) {
      entries.forEach(function (e) {
        if (roots && roots.indexOf(e.root) < 0) return;
        if (bufs[e.id]) stamp(bufs[e.id]);
        e.exportedAs = e.saveAs || "";
      });
      changed();
    },

    /* ---- points: one truth for a program's position numbers + comments ----
       A program names its points twice: every line that uses one says
       P[n:comment], and its /POS record carries the taught data under
       P[n:"comment"]. The buffer's point table (pm) ties the two together:
       ORIGINAL /POS number -> the number and comment that point has now.
       Every change below rewrites BOTH - the lines and the table - so a
       comment or number changed anywhere is changed everywhere, and the
       export renames the /POS records to match (ls_edit.apply_point_map).
       Each returns the new body text when the lines changed (the caller
       hands it to a mounted editor as one undoable step), else null. */

    /* fold what was TYPED since the last commit into the table - called when
       the caret leaves a line, and before anything reads the buffer as a
       whole (export, save, review, diff, renumber). One line edited in place:
       a reference renumbered to a number no other point has renames that
       point everywhere (its data follows); onto an existing point it just
       points that line there, as on the pendant; a comment changed is
       changed on every line using the point. Anything bigger (a paste, moved
       lines) guesses no renames - but a comment every reference of a point
       now agrees on is adopted. */
    commitPoints: function (e) {
      var b = e && bufs[e.id];
      if (!b || b.base === null || !b.pm || b.pmText === b.text) return null;
      var tp = BV.tpPoints, text = b.text, before = b.pmText;
      var pairs = tp.editedLinePairs(before, text);
      if (pairs === null) {
        var said = {};
        tp.refs(text).forEach(function (r) { (said[r.id] = said[r.id] || []).push(r.comment || ""); });
        Object.keys(b.pm).forEach(function (pid) {
          var p = b.pm[pid], cs = said[p.id];
          if (cs && cs.every(function (c) { return c === cs[0]; }) && cs[0] !== p.c) p.c = cs[0];
        });
      } else {
        var used = {};
        tp.refs(before).forEach(function (r) { used[r.id] = true; });
        pairs.forEach(function (pr) {
          var a = pr.from.id, n = pr.to.id;
          if (a !== n) {
            /* n already a point (with data, or used on another line): the
               line now points at IT - nothing else moves */
            if (used[n] || pidAt(b, n) !== null) return;
            var pid = pidAt(b, a);
            if (pid !== null) b.pm[pid].id = n;          /* the data follows */
            text = tp.rewrite(text, function (r) {
              return r.id === a ? { id: n, comment: r.comment } : null;
            });
            used[n] = true;
          } else if ((pr.from.comment || "") !== (pr.to.comment || "")) {
            var c = pr.to.comment || "", pid2 = pidAt(b, n);
            if (pid2 !== null) b.pm[pid2].c = c;
            text = tp.rewrite(text, function (r) {
              return r.id === n && (r.comment || "") !== c ? { id: n, comment: c } : null;
            });
          }
        });
      }
      b.pmText = text;
      if (text !== b.text) { b.text = text; changed(); return text; }
      changed();
      return null;
    },

    /* the details panel's comment field: every line using point n, and the
       point's /POS record, carry the new comment */
    setPointComment: function (e, n, comment) {
      var b = e && bufs[e.id];
      if (!b || !b.pm) return { error: "the program is not loaded yet" };
      var c = String(comment || "");
      if (!BV.tpPoints.commentOk(c)) return { error: "a point comment cannot contain ] or \"" };
      this.commitPoints(e);
      var pid = pidAt(b, n);
      if (pid !== null) b.pm[pid].c = c;
      var text = BV.tpPoints.rewrite(b.text, function (r) {
        return r.id === n && (r.comment || "") !== c ? { id: n, comment: c } : null;
      });
      return finish(b, text);
    },

    /* the details panel's number field: point n becomes point m on every
       line, and its data goes with it. Refused onto a number that already
       holds OTHER position data - two points never collapse into one; lines
       that already name m with no data behind it simply gain this point's. */
    renumberPoint: function (e, n, m) {
      var b = e && bufs[e.id];
      if (!b || !b.pm) return { error: "the program is not loaded yet" };
      m = parseInt(m, 10);
      if (!(m >= 1 && m <= 99999)) return { error: "a position number is 1 or more" };
      this.commitPoints(e);
      if (m === n) return { text: null };
      var other = pidAt(b, m), mine = pidAt(b, n);
      if (other !== null && other !== mine) {
        return { error: "P[" + m + "] already holds another point's position — pick a free number, or renumber" };
      }
      if (mine !== null) b.pm[mine].id = m;
      var text = BV.tpPoints.rewrite(b.text, function (r) {
        return r.id === n ? { id: m, comment: r.comment } : null;
      });
      return finish(b, text);
    },

    /* RENUMBER, as the pendant does it: points numbered 1..n in the order
       they are first used, top to bottom; lines sharing a point keep sharing
       one number; every point keeps its own data. Points no line uses keep
       their data too, numbered after the used ones. */
    renumberPoints: function (e) {
      var b = e && bufs[e.id];
      if (!b || !b.pm) return { error: "the program is not loaded yet" };
      this.commitPoints(e);
      var ord = BV.tpPoints.order(b.text), map = {}, k = 0;
      ord.forEach(function (n) { map[n] = ++k; });
      Object.keys(b.pm).map(function (pid) { return b.pm[pid].id; })
        .filter(function (n) { return !(n in map); })
        .sort(function (x, y) { return x - y; })
        .forEach(function (n) { map[n] = ++k; });
      var moved = Object.keys(map).filter(function (n) { return +n !== map[n]; }).length;
      if (!moved) return { text: null, count: ord.length, moved: 0 };
      Object.keys(b.pm).forEach(function (pid) { b.pm[pid].id = map[b.pm[pid].id]; });
      var text = BV.tpPoints.rewrite(b.text, function (r) {
        return map[r.id] !== r.id ? { id: map[r.id], comment: r.comment } : null;
      });
      var res = finish(b, text);
      res.count = ord.length;
      res.moved = moved;
      return res;
    },

    /* what the details panel lists: every point the lines use, in the order
       they first use it, then the /POS records no line uses (kept, never
       dropped). {rows:[{id, comment, pos (its /POS data or null), pid,
       uses, disagree}], unused:[...same]} */
    pointsView: function (e) {
      var b = e && bufs[e.id];
      if (!b || !b.pm) return { rows: [], unused: [] };
      var posBy = {};
      (b.positions || []).forEach(function (p) { posBy[String(p.id)] = p; });
      var uses = {}, first = {}, order = [], seen = {};
      BV.tpPoints.refs(b.text).forEach(function (r) {
        if (!(r.id in uses)) { uses[r.id] = 0; first[r.id] = r.comment || ""; order.push(r.id); }
        uses[r.id]++;
        (seen[r.id] = seen[r.id] || {})[r.comment || ""] = true;
      });
      function row(n, pid) {
        return { id: n, pid: pid, pos: pid !== null ? posBy[pid] || null : null,
                 comment: pid !== null ? b.pm[pid].c : first[n],
                 uses: uses[n] || 0,
                 disagree: !!seen[n] && Object.keys(seen[n]).length > 1 };
      }
      var rows = order.map(function (n) { return row(n, pidAt(b, n)); });
      var unused = Object.keys(b.pm)
        .filter(function (pid) { return !(b.pm[pid].id in uses); })
        .sort(function (x, y) { return b.pm[x].id - b.pm[y].id; })
        .map(function (pid) { return row(b.pm[pid].id, pid); });
      return { rows: rows, unused: unused };
    },

    /* the number a /POS record (by ORIGINAL number) carries now, or null */
    currentPointId: function (e, pid) {
      var b = e && bufs[e.id];
      var p = b && b.pm && b.pm[String(pid)];
      return p ? p.id : null;
    },
    /* for the review: [{from, id, comment, was}] - every point renumbered or
       re-commented against its own /POS record */
    pointChanges: function (e) {
      var b = e && bufs[e.id];
      if (!b) return [];
      var was = {};
      (b.positions || []).forEach(function (p) { was[String(p.id)] = p.comment || ""; });
      return pointEdits(b).map(function (x) {
        return { from: x.from, id: x.id, comment: x.comment, was: was[String(x.from)] || "" };
      });
    },

    /* undo/redo pairing (lsEditor meta): the table as it stood with a text */
    pmSnapshot: function (e) {
      var b = e && bufs[e.id];
      return b && b.pm ? JSON.stringify(b.pm) : null;
    },
    pmRestore: function (e, s, text) {
      var b = e && bufs[e.id];
      if (!b || !s) return;
      b.pm = JSON.parse(s);
      b.pmText = text;
    },

    /* what each root IS (ws_source_info: backup / edit / import / folder /
       missing, and whether a save can record it). Cached per root for the
       app's life; fetchSources asks once per unknown root and resolves true
       when anything new arrived, so a caller repaints only then. */
    sourceInfo: function (root) { return srcInfo[root] || null; },
    fetchSources: function (roots) {
      var need = (roots || []).filter(function (r) { return r && !srcAsked[r]; });
      if (!need.length) return Promise.resolve(false);
      need.forEach(function (r) { srcAsked[r] = true; });
      return BV.api.call("ws_source_info", need).then(function (res) {
        Object.keys(res || {}).forEach(function (r) { srcInfo[r] = res[r]; });
        return true;
      }).catch(function () {
        need.forEach(function (r) { delete srcAsked[r]; });
        return false;
      });
    },
  };
  var srcInfo = {};    /* root -> ws_source_info record */
  var srcAsked = {};   /* root -> true once requested */

  /* every buffer re-read from its source before anything reads the whole
     working set (export, save): a draft restored after a restart has no
     pristine yet, and until it does, edits() cannot say what changed - an
     export straight after launch used to leave those edits out */
  BV.workspace.ensureSeeded = function () {
    return Promise.all(entries.filter(function (e) {
      return bufs[e.id] && bufs[e.id].base === null;
    }).map(function (e) {
      return BV.workspace.buffer(e).catch(function () { return null; });
    }));
  };

  /* ORIGINAL /POS number -> {id: its number now, c: its comment now} */
  function pmFromPositions(positions) {
    var pm = {};
    (positions || []).forEach(function (p) {
      pm[String(p.id)] = { id: p.id, c: p.comment || "" };
    });
    return pm;
  }
  /* the table row (an original number) whose point is numbered n now */
  function pidAt(b, n) {
    var hit = null;
    Object.keys(b.pm || {}).forEach(function (pid) { if (b.pm[pid].id === n) hit = pid; });
    return hit;
  }
  /* a point operation lands: the lines and the table move together */
  function finish(b, text) {
    b.pmText = text;
    if (text === b.text) { changed(); return { text: null }; }
    b.text = text;
    changed();
    return { text: text };
  }
  /* the export's view of the table: every point whose number or comment
     now differs from its own /POS record's */
  function pointEdits(b) {
    var out = [];
    if (!b || !b.pm) return out;
    var orig = {};
    (b.positions || []).forEach(function (p) { orig[String(p.id)] = p.comment || ""; });
    Object.keys(b.pm).forEach(function (pid) {
      if (!(pid in orig)) return;               /* not seeded yet */
      var p = b.pm[pid];
      if (p.id !== +pid || p.c !== orig[pid]) out.push({ from: +pid, id: p.id, comment: p.c });
    });
    return out;
  }

  /* an import's provenance rides the entry (persisted with the working set):
     where the program came from, and its bytes' sha1 for the twin check */
  function provenance(entry, from) {
    if (from && from.origin) entry.origin = from.origin;
    if (from && from.source) entry.source = from.source;
    if (from && from.sha1) entry.sha1 = from.sha1;
    return entry;
  }

  /* ---- shared affordance ----
     One button used by the programs list, the program detail view and both
     sides of a compare, so "add to workspace" behaves identically everywhere. */
  BV.workspace.button = function (opts) {
    var b = BV.el("button", { class: "btn", title: opts.title || "add to the edit workspace" },
                   opts.label || "+ workspace");
    b.addEventListener("click", function () {
      var list = (opts.entries() || []).filter(function (e) { return e && e.root && e.file; });
      if (!list.length) { BV.toast("nothing to add"); return; }
      var n = BV.workspace.addMany(list);
      var already = list.length - n;
      if (n) {
        BV.toast(n + " program" + (n === 1 ? "" : "s") + " added to the workspace" +
                 (already ? " (" + already + " already there)" : ""));
      } else {
        BV.toast(already === 1 ? "already in the workspace"
                               : "all " + already + " already in the workspace");
      }
      if (opts.jump) BV.openWorkspace();
    });
    return b;
  };

  /* the current backup as a workspace source: {root, label} or null.
     root_key, not path: `path` is the session id and carries whatever spelling
     opened it (8.3 short name, mapped drive), so keying on it would file the
     same backup under two roots when it is also reached from the library. */
  BV.workspace.currentSource = function () {
    var m = BV.state.manifest;
    if (!m || !(m.root_key || m.path)) return null;
    return { root: m.root_key || m.path, label: m.robot_name || m.name || "" };
  };

  function copy(o) {
    var out = {};
    Object.keys(o || {}).forEach(function (k) { out[k] = o[k]; });
    return out;
  }
  function attrDiff(cur, base) {
    if (!base) return null;
    var out = null;
    ["owner", "comment", "protect"].forEach(function (k) {
      if (cur[k] !== base[k]) (out = out || {})[k] = cur[k];
    });
    return out;
  }
  /* base/current line lists -> body tokens via common prefix/suffix trim, so
     untouched lines stay byte-exact in the export */
  function tokens(baseLines, curLines) {
    var p = 0;
    while (p < baseLines.length && p < curLines.length && baseLines[p] === curLines[p]) p++;
    var s = 0;
    while (s < baseLines.length - p && s < curLines.length - p &&
           baseLines[baseLines.length - 1 - s] === curLines[curLines.length - 1 - s]) s++;
    var out = [];
    for (var i = 0; i < p; i++) out.push({ ref: i });
    for (var j = p; j < curLines.length - s; j++) out.push({ text: curLines[j] });
    for (var k = baseLines.length - s; k < baseLines.length; k++) out.push({ ref: k });
    return out;
  }
})();
