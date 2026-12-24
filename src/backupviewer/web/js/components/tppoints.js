/* components/tppoints.js - BV.tpPoints: the position references in a TP
   program BODY, as the edit workspace holds it (display text: one statement
   per line, no line numbers, no ';').

   A point is referenced as P[n] or P[n:comment]: motion lines, both points
   of a circular move, and remarked (//) motion lines too - a remarked line
   keeps its point, and un-remarking it must find the same one. A `!`
   comment line is free text: a "P[3]" written in one is not a reference.
   PR[n], LPOS and $POS never match (the character before the P may not be
   part of a word).

   Pure text in, text out. This is the live-editing half of the editor's
   point tracking; the file half - renumbering and re-commenting the /POS
   records a program carries - is parsers/ls_edit.apply_point_map, run by
   the export in Python. It sits client-side for the same reason the
   navigator's LBL/JMP index and find/replace's identity matcher do: it runs
   while you edit, and a bridge round trip per commit would race the typing. */
(function () {
  "use strict";

  var REF = /(?<![A-Za-z0-9_$\]])P\[(\d+)(?::([^\]\n]*))?\]/g;

  function isComment(line) { return /^\s*!/.test(line); }

  function lineRefs(ln, i) {
    var out = [];
    if (isComment(ln)) return out;
    REF.lastIndex = 0;
    var m;
    while ((m = REF.exec(ln))) {
      out.push({ line: i, at: m.index, len: m[0].length, id: +m[1],
                 comment: m[2] === undefined ? null : m[2] });
    }
    return out;
  }

  /* every reference, top to bottom */
  function refs(text) {
    var out = [];
    String(text || "").split("\n").forEach(function (ln, i) {
      out.push.apply(out, lineRefs(ln, i));
    });
    return out;
  }

  /* each point number once, in order of first appearance - RENUMBER's order */
  function order(text) {
    var seen = {}, out = [];
    refs(text).forEach(function (r) {
      if (!seen[r.id]) { seen[r.id] = true; out.push(r.id); }
    });
    return out;
  }

  function fmt(id, comment) {
    return comment ? "P[" + id + ":" + comment + "]" : "P[" + id + "]";
  }

  /* rewrite references through fn(ref) -> {id, comment} (null = leave that
     one byte-for-byte as it is) */
  function rewrite(text, fn) {
    return String(text || "").split("\n").map(function (ln) {
      if (isComment(ln)) return ln;
      return ln.replace(REF, function (whole, id, c) {
        var r = fn({ id: +id, comment: c === undefined ? null : c });
        return r ? fmt(r.id, r.comment) : whole;
      });
    }).join("\n");
  }

  /* The edit between two texts, when it is ONE line edited in place (the
     caret left a line it had changed) and the references on it still line
     up one for one: [{from, to}] per reference. [] when nothing changed,
     null for anything bigger - a paste, a moved block, an inserted line -
     where pairing references by position would be a guess (two swapped
     lines would read as two renames). */
  function editedLinePairs(oldText, newText) {
    var a = String(oldText || "").split("\n"), b = String(newText || "").split("\n");
    if (a.length !== b.length) return null;
    var p = 0;
    while (p < a.length && a[p] === b[p]) p++;
    if (p === a.length) return [];
    var s = 0;
    while (s < a.length - p - 1 && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    if (a.length - p - s !== 1) return null;
    var ra = lineRefs(a[p], p), rb = lineRefs(b[p], p);
    if (!ra.length || ra.length !== rb.length) return null;
    return ra.map(function (x, i) { return { from: x, to: rb[i] }; });
  }

  /* a comment the body can carry: no ']' (it ends the reference), no '"'
     (the /POS record quotes it), no line break */
  function commentOk(c) { return !/[\]"\r\n]/.test(String(c || "")); }

  BV.tpPoints = {
    refs: refs,
    order: order,
    fmt: fmt,
    rewrite: rewrite,
    editedLinePairs: editedLinePairs,
    commentOk: commentOk,
  };
})();
