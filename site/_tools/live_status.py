#!/usr/bin/env python3
"""Publish a small, atomic, secret-free heartbeat for the live player."""

import argparse
import base64
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import re
import secrets
import signal
import stat
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen

from live_common import (
    SESSION_ID_RE,
    STREAM_PATH_RE,
    atomic_write_json,
    iso_utc,
    load_json,
    parse_bool,
    safe_text,
    utc_now,
)


VALID_ARCHIVE_STATES = {"idle", "recording", "queued", "saving", "finalizing", "ready", "error"}
SESSION_DIRECTORY_MODE = 0o755
SESSION_MARKER_MODE = 0o600
API_USER = "gallery-api"
USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def prepare_session_directory(root):
    data_directory = Path(root) / "data"
    if data_directory.is_symlink() or not data_directory.is_dir():
        raise ValueError("data directory is not a real directory")
    directory = data_directory / "live-sessions"
    directory.mkdir(mode=SESSION_DIRECTORY_MODE, exist_ok=True)
    if directory.is_symlink():
        raise ValueError("live session directory cannot be a symlink")
    details = os.lstat(str(directory))
    if not stat.S_ISDIR(details.st_mode):
        raise ValueError("live session directory is not a real directory")
    os.chmod(str(directory), SESSION_DIRECTORY_MODE)
    return directory


def sync_session_marker(directory, current_session=""):
    current = str(current_session or "")
    if current and not SESSION_ID_RE.fullmatch(current):
        raise ValueError("invalid live session marker")
    directory_path = Path(directory)
    directory_flags = (
        os.O_RDONLY
        | getattr(os, "O_DIRECTORY", 0)
        | getattr(os, "O_NOFOLLOW", 0)
    )
    directory_descriptor = os.open(str(directory_path), directory_flags)
    try:
        current_exists = False
        for name in os.listdir(directory_descriptor):
            if not SESSION_ID_RE.fullmatch(name):
                continue
            try:
                details = os.stat(
                    name,
                    dir_fd=directory_descriptor,
                    follow_symlinks=False,
                )
            except FileNotFoundError:
                continue
            if name == current and stat.S_ISREG(details.st_mode):
                marker_descriptor = os.open(
                    name,
                    os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0),
                    dir_fd=directory_descriptor,
                )
                try:
                    opened = os.fstat(marker_descriptor)
                    if not stat.S_ISREG(opened.st_mode):
                        raise ValueError("live session marker is not a regular file")
                    os.fchmod(marker_descriptor, SESSION_MARKER_MODE)
                finally:
                    os.close(marker_descriptor)
                current_exists = True
                continue
            if stat.S_ISDIR(details.st_mode):
                os.rmdir(name, dir_fd=directory_descriptor)
            else:
                os.unlink(name, dir_fd=directory_descriptor)
        if current and not current_exists:
            marker_flags = (
                os.O_WRONLY
                | os.O_CREAT
                | os.O_EXCL
                | getattr(os, "O_NOFOLLOW", 0)
            )
            marker_descriptor = os.open(
                current,
                marker_flags,
                SESSION_MARKER_MODE,
                dir_fd=directory_descriptor,
            )
            try:
                os.fchmod(marker_descriptor, SESSION_MARKER_MODE)
                os.write(marker_descriptor, b"current\n")
                os.fsync(marker_descriptor)
            finally:
                os.close(marker_descriptor)
        os.fsync(directory_descriptor)
    finally:
        os.close(directory_descriptor)


def normalize_api_base(value):
    parsed = urlsplit(str(value or "").strip())
    if (
        parsed.scheme != "http"
        or parsed.hostname not in {"127.0.0.1", "::1", "localhost"}
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path not in {"", "/"}
        or parsed.port is None
    ):
        raise ValueError("API URL must be a loopback http://host:port address")
    host = "[{}]".format(parsed.hostname) if ":" in parsed.hostname else parsed.hostname
    return "http://{}:{}".format(host, parsed.port)


def load_api_authorization(path):
    credentials_path = Path(str(path or ""))
    if not credentials_path.is_absolute():
        raise ValueError("API credentials path must be absolute")
    details = os.lstat(str(credentials_path))
    if not stat.S_ISREG(details.st_mode) or credentials_path.is_symlink():
        raise ValueError("API credentials must be a regular file")
    if stat.S_IMODE(details.st_mode) & 0o027:
        raise ValueError("API credentials must not be group-writable or accessible to others")
    values = {}
    with credentials_path.open("r", encoding="utf-8") as handle:
        for raw_line in handle:
            line = raw_line.rstrip("\r\n")
            if not line or line.lstrip().startswith("#"):
                continue
            if "=" not in line:
                raise ValueError("API credentials contain an invalid line")
            key, value = line.split("=", 1)
            if key not in {"LIVE_API_USER", "LIVE_API_PASSWORD"} or key in values:
                raise ValueError("API credentials contain an unexpected key")
            values[key] = value
    username = values.get("LIVE_API_USER", "")
    password = values.get("LIVE_API_PASSWORD", "")
    if username != API_USER or not USERNAME_RE.fullmatch(username):
        raise ValueError("API credentials contain an invalid username")
    if len(password) < 20 or any(ord(character) < 32 for character in password):
        raise ValueError("API credentials contain an invalid password")
    token = base64.b64encode(
        "{}:{}".format(username, password).encode("utf-8")
    ).decode("ascii")
    return "Basic " + token


def normalized_timestamp(value):
    text = str(value or "").strip()
    if not text:
        return None
    candidate = text[:-1] + "+00:00" if text.endswith("Z") else text
    try:
        parsed = datetime.fromisoformat(candidate)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return iso_utc(parsed)


def finite_nonnegative(value, maximum=10**15):
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if not math.isfinite(number) or number < 0:
        return None
    return min(number, maximum)


def path_is_live(payload):
    if not isinstance(payload, dict):
        return False
    if "online" in payload:
        return payload.get("online") is True
    if "ready" in payload:
        return payload.get("ready") is True
    return payload.get("available") is True


def path_started_at(payload):
    if not isinstance(payload, dict):
        return None
    for key in ("onlineTime", "readyTime", "availableTime"):
        normalized = normalized_timestamp(payload.get(key))
        if normalized:
            return normalized
    return None


def fetch_json(url, timeout, authorization):
    request = Request(url, headers={
        "Accept": "application/json",
        "Authorization": authorization,
        "User-Agent": "hls-gallery-live-status/1",
    })
    with urlopen(request, timeout=timeout) as response:
        if response.status != 200:
            raise HTTPError(url, response.status, "unexpected status", response.headers, None)
        raw = response.read(2 * 1024 * 1024 + 1)
    if len(raw) > 2 * 1024 * 1024:
        raise ValueError("API response is too large")
    value = json.loads(raw.decode("utf-8"))
    if not isinstance(value, dict):
        raise ValueError("API response is not an object")
    return value


def archive_projection(root, archive_enabled, live):
    if not archive_enabled:
        return {"enabled": False, "state": "idle"}
    if live:
        return {"enabled": True, "state": "recording"}
    record = load_json(root / "data" / "live-archive-status.json")
    if not record:
        return {"enabled": True, "state": "idle"}
    state = str(record.get("state") or "idle")
    if state not in VALID_ARCHIVE_STATES:
        state = "error"
    projected = {"enabled": True, "state": state}
    video_id = str(record.get("video_id") or "")
    if len(video_id) == 18 and all(character in "0123456789abcdef" for character in video_id):
        catalog = load_json(root / "data" / "catalog.json") or {}
        items = catalog.get("items") if isinstance(catalog.get("items"), list) else []
        if any(isinstance(item, dict) and item.get("id") == video_id for item in items):
            state = "ready"
            projected["state"] = state
        projected["video_id"] = video_id
    if state == "error":
        projected["error"] = "Replay preparation needs attention."
    return projected


class LiveStatusMonitor:
    def __init__(
        self,
        root,
        api_base,
        api_credentials,
        stream_path,
        interval,
        timeout,
        archive_enabled,
        stale_after=15,
        title="",
    ):
        self.root = Path(root).resolve(strict=True)
        if not (self.root / ".hls-video-gallery").is_file():
            raise ValueError("document root is not an installed HLS Video Gallery")
        if not STREAM_PATH_RE.fullmatch(stream_path):
            raise ValueError("stream path must be one lowercase URL segment")
        self.api_base = normalize_api_base(api_base)
        self.api_authorization = load_api_authorization(api_credentials)
        self.stream_path = stream_path
        self.interval = min(15.0, max(0.5, float(interval)))
        self.timeout = min(10.0, max(0.2, float(timeout)))
        self.stale_after = int(stale_after)
        if not 5 <= self.stale_after <= 300 or self.stale_after < self.interval * 2:
            raise ValueError("stale-after must be 5-300 seconds and at least twice the interval")
        self.archive_enabled = bool(archive_enabled)
        self.title = safe_text(title, 120)
        self.status_path = self.root / "data" / "live-status.json"
        self.session_directory = prepare_session_directory(self.root)
        sync_session_marker(self.session_directory)
        self.stop_requested = False
        self.session_id = ""
        self.started_at = None
        self.last_bytes = None
        self.last_bytes_time = None
        self.consecutive_errors = 0
        self.restore_session()

    @property
    def path_url(self):
        return "{}/v3/paths/get/{}".format(self.api_base, quote(self.stream_path, safe=""))

    def restore_session(self):
        previous = load_json(self.status_path)
        if not previous or previous.get("state") != "live":
            return
        session_id = str(previous.get("session_id") or "")
        started_at = normalized_timestamp(previous.get("started_at"))
        if SESSION_ID_RE.fullmatch(session_id) and started_at:
            self.session_id = session_id
            self.started_at = started_at

    def request_stop(self, _signum, _frame):
        self.stop_requested = True

    def new_session(self, started_at):
        self.session_id = secrets.token_hex(12)
        self.started_at = started_at or iso_utc()
        self.last_bytes = None
        self.last_bytes_time = None

    def bitrate(self, payload, now_monotonic):
        current = finite_nonnegative(payload.get("bytesReceived"))
        bitrate = 0
        if (
            current is not None
            and self.last_bytes is not None
            and self.last_bytes_time is not None
            and current >= self.last_bytes
        ):
            elapsed = now_monotonic - self.last_bytes_time
            if elapsed > 0:
                bitrate = int(min(1_000_000_000, (current - self.last_bytes) * 8 / elapsed))
        if current is not None:
            self.last_bytes = current
            self.last_bytes_time = now_monotonic
        return bitrate

    def payload(self, state, now=None, note="", bitrate=0):
        current_time = now or utc_now()
        live = state == "live"
        result = {
            "schema_version": 1,
            "enabled": True,
            "state": state,
            "session_id": self.session_id if live else "",
            "hls_url": "live/{}/index.m3u8".format(self.session_id) if live else "",
            "started_at": self.started_at if live else None,
            "updated_at": iso_utc(current_time),
            "heartbeat_timeout_seconds": self.stale_after,
            "archive": archive_projection(self.root, self.archive_enabled, live),
        }
        if self.title:
            result["title"] = self.title
        if live and bitrate > 0:
            result["ingest_bitrate_bps"] = int(bitrate)
        if note:
            result["note"] = safe_text(note, 120)
        return result

    def write(self, payload):
        session_id = (
            str(payload.get("session_id") or "")
            if payload.get("state") == "live"
            else ""
        )
        sync_session_marker(self.session_directory, session_id)
        atomic_write_json(self.status_path, payload, mode=0o600)

    def poll(self):
        now_monotonic = time.monotonic()
        try:
            response = fetch_json(
                self.path_url, self.timeout, self.api_authorization
            )
        except HTTPError as error:
            if error.code == 404:
                response = None
            else:
                raise
        if not path_is_live(response):
            self.session_id = ""
            self.started_at = None
            self.last_bytes = None
            self.last_bytes_time = None
            return self.payload("offline", note="Waiting for the live broadcast.")
        started_at = path_started_at(response) or self.started_at or iso_utc()
        if not self.session_id or self.started_at != started_at:
            self.new_session(started_at)
        self.consecutive_errors = 0
        return self.payload("live", bitrate=self.bitrate(response, now_monotonic))

    def run(self):
        signal.signal(signal.SIGTERM, self.request_stop)
        signal.signal(signal.SIGINT, self.request_stop)
        self.write(self.payload("starting", note="Starting the live service."))
        try:
            while not self.stop_requested:
                started = time.monotonic()
                try:
                    payload = self.poll()
                except (HTTPError, URLError, OSError, ValueError, json.JSONDecodeError):
                    self.consecutive_errors += 1
                    state = "starting" if self.consecutive_errors < 3 else "error"
                    note = "Starting the live service." if state == "starting" else "The live service is temporarily unavailable."
                    payload = self.payload(state, note=note)
                self.write(payload)
                remaining = self.interval - (time.monotonic() - started)
                deadline = time.monotonic() + max(0, remaining)
                while not self.stop_requested and time.monotonic() < deadline:
                    delay = max(0.0, min(0.2, deadline - time.monotonic()))
                    if delay == 0:
                        break
                    time.sleep(delay)
        finally:
            try:
                self.write(self.payload("offline", note="Waiting for the live broadcast."))
            except OSError:
                pass
        return 0


def parser():
    command = argparse.ArgumentParser(description=__doc__)
    command.add_argument("--root", required=True)
    command.add_argument("--api-url", required=True)
    command.add_argument("--api-credentials", required=True)
    command.add_argument("--path", required=True)
    command.add_argument("--interval", default="2")
    command.add_argument("--timeout", default="2")
    command.add_argument("--archive-enabled", default="false")
    command.add_argument("--stale-after", default="15")
    command.add_argument("--title", default="")
    command.add_argument("--once", action="store_true")
    return command


def render_terminal(payload):
    state = str(payload.get("state") or "unknown").upper()
    lines = [
        "HLS Video Gallery live stream",
        "=" * 64,
        "Status       {}".format(state),
        "Updated      {}".format(payload.get("updated_at") or "unknown"),
    ]
    if payload.get("state") == "live":
        lines.extend([
            "Started      {}".format(payload.get("started_at") or "unknown"),
            "Session      {}".format(payload.get("session_id") or "unknown"),
        ])
        bitrate = finite_nonnegative(payload.get("ingest_bitrate_bps"))
        if bitrate:
            lines.append("Ingest       {:.2f} Mb/s".format(bitrate / 1_000_000))
    archive = payload.get("archive")
    if isinstance(archive, dict) and archive.get("enabled"):
        lines.append("Archive      {}".format(str(archive.get("state") or "idle").replace("_", " ")))
        video_id = str(archive.get("video_id") or "")
        if len(video_id) == 18 and all(character in "0123456789abcdef" for character in video_id):
            lines.append("Replay ID    {}".format(video_id))
    if payload.get("note"):
        lines.extend(["", safe_text(payload.get("note"), 160)])
    return "\n".join(lines)


def status_cli_main():
    command = argparse.ArgumentParser(description="Show the current live-stream status.")
    default_root = Path(__file__).resolve().parent.parent
    command.add_argument("--root", default=str(default_root))
    command.add_argument("--watch", action="store_true")
    command.add_argument("--interval", type=float, default=2.0)
    command.add_argument("--json", action="store_true")
    arguments = command.parse_args()
    status_path = Path(arguments.root).expanduser().resolve() / "data" / "live-status.json"
    while True:
        payload = load_json(status_path) or {
            "schema_version": 1,
            "enabled": False,
            "state": "error",
            "updated_at": None,
            "note": "Live status has not been published yet.",
        }
        output = (
            json.dumps(payload, ensure_ascii=False, indent=2)
            if arguments.json
            else render_terminal(payload)
        )
        if arguments.watch:
            sys.stdout.write("\033[2J\033[H")
        print(output, flush=True)
        if not arguments.watch:
            return 0
        time.sleep(max(0.5, arguments.interval))


def main():
    if Path(sys.argv[0]).name.startswith("hls-gallery-live-status-"):
        return status_cli_main()
    arguments = parser().parse_args()
    try:
        monitor = LiveStatusMonitor(
            root=arguments.root,
            api_base=arguments.api_url,
            api_credentials=arguments.api_credentials,
            stream_path=str(arguments.path).strip().lower(),
            interval=arguments.interval,
            timeout=arguments.timeout,
            archive_enabled=parse_bool(arguments.archive_enabled),
            stale_after=arguments.stale_after,
            title=arguments.title,
        )
        if arguments.once:
            monitor.write(monitor.poll())
            return 0
        return monitor.run()
    except (OSError, ValueError) as error:
        print("Live status error: {}".format(error), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
