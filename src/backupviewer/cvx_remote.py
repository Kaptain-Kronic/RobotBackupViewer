"""Keyence CV-X live remote-desktop (screen mirror + mouse control).

Reverse-engineered from packet captures of Keyence's Terminal software. The C#
reference client this was ported from is GONE (not in the tree, not in git
history); the surviving record is this file, the cvx_handshake/ blobs, one test
file, and docs/subsystems/remote-mobile.md. Separate from keyencebackup.py; keep both.

How it works (all detail below, and in the subsystem doc):
  - 3 TCP sockets to the controller: 8502 control/mouse, 8503 aux, 8504 video.
  - Every message = a 32-byte LE header [seq, ctx, type, opcode, method, 0, 0,
    bodyLen] + body.
  - The controller assigns a `ctx` per service `type` (0x18 login, 7 remote-
    desktop, 6 video); the client must LEARN it from replies and echo it back in
    every later message of that type. The captured client handshake
    (cvx_handshake/chan850x_tx.bin) is replayed in global-seq order, lockstep
    (wait for the op1 ack after an OPEN, the op6 response after a REQUEST), with
    the ctx fields patched in and the type7/method0x17 body pointed at the video
    ctx so frames get routed to 8504.
  - Video: full 1024x768 JPEGs pushed on change on 8504 (accumulate the
    op7/meth4 chunk + op5/meth5 end-of-frame bodies minus their 40-byte
    sub-header - see _VIDEO_SUBHDR - then scan FFD8..FFD9). Reply to the
    op5/method5 "please-ack" with the frame-ack "16" message to keep frames
    flowing.
  - Mouse: 8502 type7 op5 method0x34, body [7, h1, h2, eventId, X, Y, h3].
    eventId is Keyence's VapiMouseEventId (see the EV_* constants) - wheel
    rotation and the middle button ride the same message, no extra fields.

One session per controller (don't connect while the Keyence Terminal or an
operator is on it). `_connect` is injectable so the framing/handshake logic is
unit-testable offline against a fake socket.
"""
from __future__ import annotations

import itertools
import logging
import re
import socket
import struct
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

log = logging.getLogger(__name__)

CTRL_PORT, AUX_PORT, VIDEO_PORT = 8502, 8503, 8504
PORTS = (CTRL_PORT, AUX_PORT, VIDEO_PORT)
# controller service "type" ids (field[2]) whose ctx the client must learn+echo:
# 7 = remote-desktop (mouse), 6 = video stream. The video ctx is keyed by TYPE 6,
# NOT the port number - it's what routes frames to 8504 and stamps the frame-ack.
RD_TYPE, VIDEO_TYPE = 7, 6
SCREEN_W, SCREEN_H = 1024, 768
CONNECT_TIMEOUT = 6.0
_NONE_CTX = 0xFFFFFFFF

# mouse handles - client-side constants the controller just echoes (reuse as-is)
_H1, _H2, _H3 = 0x244DF81C, 0x117A79E7, 0xA54AC70B
# VapiMouseEventId - the eventId field's values. Ground truth: reflected out of
# Keyence's own Vapi.Net.dll (Keyence.Ve.Interop.VapiMouseEventId, CV-X Terminal
# install); 0-4 additionally proven live in the original capture. 5/6 are the
# wheel BUTTON (middle), 10/11 are wheel rotation (zoom). Moving with a button
# held is NOT a MOVE to the controller: it only pans on the dedicated drag ids
# (14 for left/right, 15 for the wheel button) - plain MOVEs while pressed are
# ignored and the viewport just snaps at release. The enum also defines
# long-press (7-9) and click/double-click (12/13) variants the viewer doesn't
# send.
EV_MOVE, EV_LDOWN, EV_LUP, EV_RDOWN, EV_RUP = 0, 1, 2, 3, 4
EV_MDOWN, EV_MUP = 5, 6
EV_WHEEL_UP, EV_WHEEL_DOWN = 10, 11
EV_DRAGGED, EV_WHEEL_DRAGGED = 14, 15

# op5/meth5 frame-ack "16" message (header + 20-byte body); [0:4]=seq, [4:8]=ctx[6]
_FRAME_ACK = bytes.fromhex(
    "160000000a0000000600000006000000050000000000000000000000140000"
    "0048e1526988c403600000000038110000" "01000100")

# Video-data bodies (the op7/meth4 frame chunks and the op5/meth5 end-of-frame)
# carry a 40-byte sub-header between the outer 32-byte header and the JPEG
# bytes: [0:8] client handles (the _FRAME_ACK pair), [8:12] 0, [12:16] payload
# len (bodyLen-16), [16:18]/[18:20] u16 not-first/last flags, [20:24] stream id,
# [24:28] 3, [28:32] 0, [32:36] u16 width + u16 height, [36:40] chunk data len
# (0 on the final chunk, so it can't be trusted - strip the fixed 40 and let
# the SOI/EOI scan trim the final chunk's 8-byte zero trailer). Ground truth:
# the 8504 rx stream in the capture behind CVX_REMOTE_HANDOFF.md - 13 op7/meth4
# chunks + 1 op5/meth5, this exact layout byte-for-byte on every one.
_VIDEO_SUBHDR = 40


def _u32(b, o):
    return struct.unpack_from("<I", b, o)[0]


def _put_u32(b, o, v):
    struct.pack_into("<I", b, o, v & 0xFFFFFFFF)


def _handshake_dir() -> Path:
    # PyInstaller re-roots this module's __file__ under _MEIPASS, so this resolves
    # in both dev and frozen builds (the spec bundles cvx_handshake/).
    return Path(__file__).resolve().parent / "cvx_handshake"


# The captured channel-open advertises the capture-time address in a NUL-padded
# ASCII "TCP:<ip>" field; rewrite it to the controller we're actually dialing.
# The replacement keeps the exact byte length (string + NUL padding), so the
# 32-byte-header framing around it is untouched.
_ADDR_RE = re.compile(rb"TCP:[0-9.]{7,15}\x00+")


def _patch_addr(blob: bytes, ip: str) -> bytes:
    def _sub(m):
        new = b"TCP:" + ip.encode("ascii")
        pad = len(m.group(0)) - len(new)
        if pad < 0:
            # a re-captured blob whose address field can't hold this ip must fail
            # LOUDLY - silently replaying the capture-time address is exactly the
            # regression this rewrite exists to prevent
            raise ValueError(
                f"handshake addr field ({len(m.group(0))} bytes) too small for {ip}")
        return new + b"\x00" * pad
    return _ADDR_RE.sub(_sub, blob)


def parse_messages(port: int, blob: bytes) -> list[dict]:
    """Split a channel blob into logical messages via the 32-byte header +
    bodyLen. Each: {port, seq, type, opcode, method, bytes}."""
    out = []
    off = 0
    n = len(blob)
    while off + 32 <= n:
        body_len = _u32(blob, off + 28)
        total = 32 + body_len
        if off + total > n:
            log.warning("cvx parse %d: truncated at %d (need %d)", port, off, total)
            break
        out.append({
            "port": port, "seq": _u32(blob, off), "type": _u32(blob, off + 8),
            "opcode": _u32(blob, off + 12), "method": _u32(blob, off + 16),
            "bytes": bytearray(blob[off:off + total]),
        })
        off += total
    return out


def _port_priority(port: int) -> int:
    return {CTRL_PORT: 0, AUX_PORT: 1, VIDEO_PORT: 2}.get(port, 3)


# Far past any real frame (a 1024x768 screen JPEG is ~100-300 KB). A start
# marker with no end inside this many bytes is not a frame that is still
# arriving - it is a stream out of step, and holding it grew without bound.
MAX_JPEG_BYTES = 8 * 1024 * 1024


def extract_jpegs(buf: bytearray) -> list[bytes]:
    """Pull complete JPEGs (SOI FFD8 .. EOI FFD9) out of an accumulating body
    buffer, removing consumed bytes. The buffer must hold raw JPEG bytes only:
    callers strip each chunk's sub-header (_VIDEO_SUBHDR) before appending -
    stray bytes land inside the entropy-coded scan and decode as garbage
    patches, and a sub-header that happens to contain FFD8/FFD9 tears the
    frame.

    Never grows without bound (audit 2026-11-18): bytes ahead of a frame start
    can never be part of a frame and are dropped at once (only a trailing 0xFF
    is kept - the first half of a start marker split across two reads), and a
    start that has not ended within MAX_JPEG_BYTES is abandoned for the next."""
    frames = []
    while True:
        soi = buf.find(b"\xff\xd8")
        if soi < 0:
            keep = 1 if buf[-1:] == b"\xff" else 0
            del buf[:len(buf) - keep]
            break
        if soi:
            del buf[:soi]
        eoi = buf.find(b"\xff\xd9", 2)
        if eoi < 0:
            if len(buf) > MAX_JPEG_BYTES:
                del buf[:2]                  # give this start up; resync on the next
                continue
            break
        frames.append(bytes(buf[:eoi + 2]))
        del buf[:eoi + 2]
    return frames


def _default_connect(ip: str, port: int):
    s = socket.create_connection((ip, port), timeout=CONNECT_TIMEOUT)
    s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    s.settimeout(None)
    return s


class CvxRemoteSession:
    """One live remote-desktop session to a CV-X controller. start() connects +
    replays the handshake on background threads; poll latest_frame()/frames and
    drive send_mouse(); stop() tears down. `connect` is injectable for tests."""

    def __init__(self, ip: str, *, connect=_default_connect, handshake_dir=None):
        self.ip = ip
        self._connect = connect
        self._hs_dir = Path(handshake_dir) if handshake_dir else _handshake_dir()
        self._socks: dict[int, object] = {}
        self._ctx: dict[int, int] = {}          # service type -> controller ctx
        self._ctx_lock = threading.Lock()
        self._acks = {p: 0 for p in PORTS}       # op1 count per channel
        self._resp6 = {p: 0 for p in PORTS}      # op6 count per channel
        self._imgbuf = bytearray()
        self._img_lock = threading.Lock()
        self._latest: bytes | None = None
        self.frames = 0
        self._frame_cond = threading.Condition()  # signals every self.frames bump (and stop())
        self._ctrl_seq = itertools.count(0x51)   # mouse seq
        self._ack_seq = itertools.count(0x101)   # frame-ack seq
        self._mouse_next = 0                     # next client seq to put on the wire
        self._mouse_buf: dict[int, tuple] = {}   # out-of-order arrivals, seq -> (ev, x, y)
        self._mouse_gap_t0 = 0.0                 # when we first stalled on a missing seq
        self._mouse_lock = threading.Lock()
        self._mouse_timer: threading.Timer | None = None   # flushes a stalled event
        self._stop = threading.Event()
        self._alive = False
        self.error = ""
        self.handshake_done = False
        self._threads: list[threading.Thread] = []

    # -- lifecycle -----------------------------------------------------------

    def _load_handshake(self) -> list[dict]:
        msgs = []
        for p in PORTS:
            blob = _patch_addr((self._hs_dir / f"chan{p}_tx.bin").read_bytes(), self.ip)
            msgs.extend(parse_messages(p, blob))
        msgs.sort(key=lambda m: (m["seq"], _port_priority(m["port"])))
        return msgs

    def start(self) -> bool:
        """Connect the 3 sockets + start reader/replay threads. Returns False (and
        sets .error) if the controller can't be reached / is busy."""
        try:
            messages = self._load_handshake()
        except (OSError, ValueError) as e:   # missing blobs / addr field too small
            self.error = f"handshake blobs missing/unusable: {e}"
            return False
        try:
            for p in PORTS:
                self._socks[p] = self._connect(self.ip, p)
        except OSError as e:
            self.error = f"connect failed (camera off, or Terminal/operator already on it?): {e}"
            self._teardown()
            return False
        self._alive = True
        for p in PORTS:
            t = threading.Thread(target=self._reader, args=(p,), name=f"cvx-rx-{p}", daemon=True)
            t.start()
            self._threads.append(t)
        t = threading.Thread(target=self._replay, args=(messages,), name="cvx-replay", daemon=True)
        t.start()
        self._threads.append(t)
        return True

    @property
    def alive(self) -> bool:
        return self._alive and not self._stop.is_set()

    def latest_frame(self) -> bytes | None:
        return self._latest

    def wait_frame(self, last: int, timeout: float) -> bool:
        """Block until self.frames != last or timeout; True if a new frame arrived.
        Comparing the counter (not an event flag) makes lost wakeups harmless and
        lets any number of stream consumers wait on the same session."""
        with self._frame_cond:
            if self.frames != last:
                return True
            self._frame_cond.wait(timeout)
        return self.frames != last

    def stop(self):
        self._stop.set()
        self._alive = False
        with self._mouse_lock:
            if self._mouse_timer is not None:
                self._mouse_timer.cancel()
                self._mouse_timer = None
        self._teardown()
        with self._frame_cond:            # wake blocked stream consumers so they see dead
            self._frame_cond.notify_all()

    def _teardown(self):
        for s in self._socks.values():
            try:
                s.close()
            except Exception:  # noqa: BLE001
                pass
        self._socks.clear()

    # -- readers -------------------------------------------------------------

    def _reader(self, port: int):
        s = self._socks[port]
        buf = bytearray()
        try:
            while not self._stop.is_set():
                data = s.recv(65536)
                if not data:
                    break
                buf += data
                if port == VIDEO_PORT:
                    self._parse_video(buf)
                else:
                    self._parse_ctrl(port, buf)
        except OSError:
            pass
        finally:
            if port == CTRL_PORT:      # control channel dropped -> session is done
                self._alive = False

    def _learn_ctx(self, type_, ctx):
        if ctx != _NONE_CTX and type_ != _NONE_CTX and type_ < 1000:
            with self._ctx_lock:
                self._ctx[type_] = ctx

    def _parse_ctrl(self, port: int, buf: bytearray):
        while len(buf) >= 32:
            body_len = _u32(buf, 28)
            if body_len > 10_000_000:            # desync -> resync one byte at a time
                del buf[:1]                      # (as _parse_video does) - waiting for a
                continue                         # 4 GB "body" grew the buffer forever
            total = 32 + body_len
            if len(buf) < total:
                return
            ctx = _u32(buf, 4); type_ = _u32(buf, 8); op = _u32(buf, 12)
            self._learn_ctx(type_, ctx)
            if op == 1:
                self._acks[port] += 1
            elif op == 6:
                self._resp6[port] += 1
            del buf[:total]

    def _parse_video(self, buf: bytearray):
        need_ack = False
        while len(buf) >= 32:
            body_len = _u32(buf, 28)
            if body_len > 10_000_000:            # desync -> resync one byte at a time
                del buf[:1]
                continue
            total = 32 + body_len
            if len(buf) < total:
                break
            ctx = _u32(buf, 4); type_ = _u32(buf, 8); op = _u32(buf, 12); meth = _u32(buf, 16)
            self._learn_ctx(type_, ctx)
            if op == 1:
                self._acks[VIDEO_PORT] += 1
            elif op == 6:
                self._resp6[VIDEO_PORT] += 1
            if op == 5 and meth == 5:            # end-of-frame: controller wants an ack
                need_ack = True
            # only actual video-data bodies join the frame - op7/meth4 chunks
            # and the op5/meth5 final chunk - minus their sub-header. Control
            # traffic on 8504 (op1 acks, op6 responses) carries no image bytes;
            # appending it corrupted the scan data (the old patchy artifacting).
            if (op == 7 and meth == 4) or (op == 5 and meth == 5):
                if body_len > _VIDEO_SUBHDR:
                    with self._img_lock:
                        self._imgbuf += buf[32 + _VIDEO_SUBHDR:total]
            del buf[:total]
        got_frame = False
        with self._img_lock:
            for jpg in extract_jpegs(self._imgbuf):
                self._latest = jpg
                self.frames += 1
                got_frame = True
        if got_frame:
            with self._frame_cond:
                self._frame_cond.notify_all()
        if need_ack:
            self._send_frame_ack()

    # -- replay (the handshake) ---------------------------------------------

    def _prepare(self, m: dict) -> bytearray:
        """Patch a replayed handshake message before sending: echo the
        controller-assigned ctx for this service type (except OPEN/channel-open,
        opcodes 0/2, which carry no ctx yet), and point the video-route message
        (type7 / method0x17) at the learned video-service (type 6) ctx so frames
        get pushed to 8504."""
        b = bytearray(m["bytes"])
        if m["opcode"] not in (0, 2):
            with self._ctx_lock:
                ctx = self._ctx.get(m["type"])
            if ctx is not None:
                _put_u32(b, 4, ctx)
        if m["type"] == RD_TYPE and m["method"] == 0x17 and len(b) >= 36:
            with self._ctx_lock:
                vctx = self._ctx.get(VIDEO_TYPE)
            if vctx is not None:
                _put_u32(b, 32, vctx)
        return b

    def _replay(self, messages: list[dict]):
        try:
            for m in messages:
                if self._stop.is_set() or not self._alive:
                    return
                port = m["port"]
                # the 8504 op6/meth5 frame-ack "prime" is sent reactively, not replayed
                if port == VIDEO_PORT and m["opcode"] == 6 and m["method"] == 5:
                    continue
                b = self._prepare(m)
                a0, r0 = self._acks[port], self._resp6[port]
                try:
                    self._socks[port].sendall(b)
                except OSError as e:
                    self.error = f"handshake send failed: {e}"
                    self._alive = False
                    return
                if m["opcode"] == 0:
                    self._wait(lambda: self._acks[port] > a0, 1.5)
                elif m["opcode"] == 5:
                    self._wait(lambda: self._resp6[port] > r0, 1.5)
                else:
                    time.sleep(0.25 if m["seq"] == 0 else 0.06)
            self.handshake_done = True
            log.info("cvx %s handshake replayed", self.ip)
        except Exception as e:  # noqa: BLE001 - never let the worker crash silently
            log.exception("cvx replay failed")
            self.error = f"{type(e).__name__}: {e}"
            self._alive = False

    def _wait(self, pred, timeout: float):
        end = time.time() + timeout
        while time.time() < end:
            if self._stop.is_set() or pred():
                return
            time.sleep(0.005)

    # -- outbound: mouse + frame-ack ----------------------------------------

    def _send_frame_ack(self):
        s = self._socks.get(VIDEO_PORT)
        if s is None:
            return
        with self._ctx_lock:
            ctx = self._ctx.get(VIDEO_TYPE, _NONE_CTX)
        b = bytearray(_FRAME_ACK)
        _put_u32(b, 0, next(self._ack_seq))
        _put_u32(b, 4, ctx)
        try:
            s.sendall(b)
        except OSError:
            pass

    def send_mouse(self, event_id: int, x: int, y: int):
        """Send one mouse event (0=move,1=down,2=up,3=rdown,4=rup) at controller
        pixel (x,y) in the 1024x768 screen space."""
        s = self._socks.get(CTRL_PORT)
        if s is None or not self.alive:
            return
        x = max(0, min(SCREEN_W - 1, int(x)))   # last valid pixel, not one past it
        y = max(0, min(SCREEN_H - 1, int(y)))
        with self._ctx_lock:
            ctx = self._ctx.get(RD_TYPE, _NONE_CTX)
        b = bytearray(60)
        _put_u32(b, 0, next(self._ctrl_seq)); _put_u32(b, 4, ctx)
        _put_u32(b, 8, RD_TYPE); _put_u32(b, 12, 5); _put_u32(b, 16, 0x34); _put_u32(b, 28, 28)
        _put_u32(b, 32, 7); _put_u32(b, 36, _H1); _put_u32(b, 40, _H2)
        _put_u32(b, 44, event_id); _put_u32(b, 48, x); _put_u32(b, 52, y); _put_u32(b, 56, _H3)
        try:
            s.sendall(b)
        except OSError:
            pass

    def queue_mouse(self, seq: int, event_id: int, x: int, y: int):
        """Put a client-sequenced mouse event on the wire in seq order. The
        frontend fires events without awaiting (chaining input on bridge
        promises stalls under a continuous drag), but pywebview runs each
        bridge call on its own thread, so calls can arrive here out of order -
        buffer the early ones and drain contiguously. Sends happen inside the
        lock: draining on two threads at once could re-scramble the order the
        buffer just restored. A hole normally fills in milliseconds (the
        missing call is mid-flight on another thread); one older than 150ms
        means that call died - skip it, a frozen mouse is worse than one lost
        event."""
        with self._mouse_lock:
            if seq < self._mouse_next:
                # a call that arrives after its hole was skipped is stale: sending
                # it now would replay an old position out of order, and keeping it
                # rewound the stream to it (min of the buffer) and stalled again.
                # (a NEW view on this live session starts above every number the
                # old one used - cvxmouse.js - so it is never caught here)
                return
            self._mouse_buf[seq] = (event_id, x, y)
            now = time.monotonic()
            if self._mouse_next not in self._mouse_buf:
                if self._mouse_gap_t0 == 0.0:
                    self._mouse_gap_t0 = now
                elif now - self._mouse_gap_t0 > 0.15:
                    self._mouse_next = min(self._mouse_buf)
                    self._mouse_gap_t0 = 0.0
            while self._mouse_next in self._mouse_buf:
                ev, sx, sy = self._mouse_buf.pop(self._mouse_next)
                self._mouse_next += 1
                self._mouse_gap_t0 = 0.0
                self.send_mouse(ev, sx, sy)
            if self._mouse_buf and self._mouse_gap_t0 == 0.0:
                self._mouse_gap_t0 = now
            if self._mouse_buf:
                self._arm_mouse_flush()

    MOUSE_FLUSH_S = 0.2

    def _arm_mouse_flush(self):
        """(lock held) Make sure a held-back event is released even if no
        further mouse event ever arrives. Skipping a dead hole used to happen
        only when the NEXT event came in - so a lost call just before a
        button-up left the button held on the controller until the mouse moved
        again (audit 2026-11-18)."""
        if self._mouse_timer is None:
            self._mouse_timer = threading.Timer(self.MOUSE_FLUSH_S, self._flush_mouse)
            self._mouse_timer.daemon = True
            self._mouse_timer.start()

    def _flush_mouse(self):
        with self._mouse_lock:
            self._mouse_timer = None
            if not self._mouse_buf or not self.alive:
                return
            if self._mouse_next not in self._mouse_buf:
                self._mouse_next = min(self._mouse_buf)     # the hole is dead
                self._mouse_gap_t0 = 0.0
            while self._mouse_next in self._mouse_buf:
                ev, sx, sy = self._mouse_buf.pop(self._mouse_next)
                self._mouse_next += 1
                self.send_mouse(ev, sx, sy)
            if self._mouse_buf:                          # another hole behind it
                self._mouse_gap_t0 = time.monotonic()
                self._arm_mouse_flush()

    def click(self, x: int, y: int):
        """A left click = move, down, up at the same point (spaced like the real client)."""
        self.send_mouse(EV_MOVE, x, y); time.sleep(0.13)
        self.send_mouse(EV_LDOWN, x, y); time.sleep(0.12)
        self.send_mouse(EV_LUP, x, y)


# -- MJPEG frame server ----------------------------------------------------------
# A tiny localhost HTTP server that streams a session's JPEG frames as
# multipart/x-mixed-replace, so a plain <img src="http://127.0.0.1:PORT/cvx/<id>">
# in the (file://, no-CSP) frontend renders the live screen with zero JS decoding.

# Chromium's multipart/x-mixed-replace parser is boundary-driven: it hands part N
# to the image decoder only when part N+1's delimiter arrives (Content-Length is
# ignored). The CV-X pushes frames on change only, so a stream that goes
# byte-silent after a burst never paints its final frame - the picture hangs
# until something (historically, a mouse wiggle) makes the controller push
# another one. After this idle window with no new frame, the settled JPEG is
# re-sent once as a fresh part: the duplicate becomes the held part, and what's
# on screen is always current. One dup per burst, loopback-only bandwidth.
IDLE_RESEND_S = 0.15

# The two routes the frame server answers, and the reason there are two.
#
# A stream is right for ONE viewer (the remote overlay) and wrong for a wall.
# A multipart/x-mixed-replace response never completes, so each streaming
# <img> holds one of the browser's SIX-connections-per-origin open for as long
# as it is on screen - and every session streams from this one host:port. Put
# eight cameras on the cam lens and the seventh onward simply never connects:
# no bytes, so no load event and not even an error event, just a tile that sits
# dark forever. That cap is invisible with one camera and fatal with eight.
#
# So a tile asks for a STILL instead: a plain finite JPEG that releases its
# socket the moment it lands, polled on the grid's own 2 s beat. The camera
# pushes on change only, so a poll loses nothing a stream would have shown.
STREAM_PATH = "/cvx/"        # the overlay: one live viewer, many frames
SHOT_PATH = "/cvxshot/"      # a cam-lens tile: one frame, one finite response


class _MjpegHandler(BaseHTTPRequestHandler):
    disable_nagle_algorithm = True   # tail bytes of a part must not wait out delayed-ACK

    def do_GET(self):
        path = self.path.split("?")[0]
        sid = path.rsplit("/", 1)[-1]
        sess = self.server.registry.get(sid)  # type: ignore[attr-defined]
        if sess is None:
            self.send_error(404, "no such session")
            return
        if path.startswith(SHOT_PATH):
            self._shot(sess)
        else:
            self._stream(sess)

    def _shot(self, sess):
        """One frame, one finite response - a cam-lens tile's picture."""
        jpg = sess.latest_frame()
        if not jpg:
            # Alive but nothing pushed yet. 404 rather than an empty 200: the
            # tile turns this into "connected - no picture yet", which is a
            # different and honester thing to say than "not answering".
            self.send_error(404, "no frame yet")
            return
        self.send_response(200)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(jpg)))
        self.send_header("Cache-Control", "no-cache, no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            self.wfile.write(jpg)
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass

    def _stream(self, sess):
        self.send_response(200)
        self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
        self.send_header("Cache-Control", "no-cache, no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        # Framing: the stream opens with one boundary, then every part is
        # [headers, jpeg, closing boundary] - the boundary that ENDS a part is
        # written EAGERLY, with the part, not lazily as the start of the next
        # one. Chromium only renders a part once the boundary that ends it
        # arrives, so lazy framing showed every frame one part LATE - on an
        # on-change stream that meant the newest screen (exactly the one a
        # click was waiting on) sat invisible until the next change, which in
        # practice was the user bumping the mouse ("frozen until I wiggle").
        last = -1
        sent_at = 0.0
        try:
            self.wfile.write(b"--frame\r\n")
            while sess.alive:
                if sess.frames != last:
                    last = sess.frames
                    jpg = sess.latest_frame()
                    if jpg:
                        self._part(jpg)
                        sent_at = time.time()
                    continue
                # Nothing new. Wait on the session rather than polling, so a
                # frame still paints the instant it lands; when the window
                # closes with the stream still quiet, repeat the newest frame
                # about once a second. Belt to the eager boundary's braces -
                # the picture can never sit stale behind any client-side part
                # buffering, and the connection stays provably alive while the
                # controller has nothing new to say.
                if (not sess.wait_frame(last, IDLE_RESEND_S)
                        and time.time() - sent_at > 1.0):
                    jpg = sess.latest_frame()
                    if jpg:
                        self._part(jpg)
                        sent_at = time.time()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass

    def _part(self, jpg: bytes):
        # one write per part: with Nagle off, three writes would be three
        # packets. The boundary that ENDS this part goes out WITH it, never
        # lazily as the start of the next one - see the framing note in
        # _stream for what lazy framing cost.
        self.wfile.write(b"Content-Type: image/jpeg\r\nContent-Length: "
                         + str(len(jpg)).encode() + b"\r\n\r\n" + jpg
                         + b"\r\n--frame\r\n")

    def log_message(self, *a):  # silence per-request logging
        pass


def start_frame_server(registry: dict) -> ThreadingHTTPServer:
    """Start the MJPEG server on a free localhost port; returns the server (its
    .server_address[1] is the port). `registry` maps session_id -> CvxRemoteSession."""
    srv = ThreadingHTTPServer(("127.0.0.1", 0), _MjpegHandler)
    srv.registry = registry  # type: ignore[attr-defined]
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, name="cvx-mjpeg", daemon=True).start()
    return srv
