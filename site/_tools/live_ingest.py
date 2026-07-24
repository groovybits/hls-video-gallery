#!/usr/bin/env python3
"""Generate a locked-down MediaMTX configuration and exec the live ingest."""

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import stat
import sys
from urllib.parse import urlsplit

from live_common import STREAM_PATH_RE, parse_bool


DURATION_RE = re.compile(r"^[1-9][0-9]*(?:ms|s|m|h)$")
SIZE_RE = re.compile(r"^[1-9][0-9]*(?:K|M|G)$")
USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
HLS_READER_USER = "gallery-hls"
API_USER = "gallery-api"


def json_scalar(value):
    return json.dumps(str(value), ensure_ascii=True)


def sha256_credential(value):
    digest = hashlib.sha256(value.encode("utf-8")).digest()
    return "sha256:" + base64.b64encode(digest).decode("ascii")


def required_password(name):
    value = str(os.environ.get(name, ""))
    if len(value) < 20 or any(ord(character) < 32 for character in value):
        raise ValueError("{} must contain at least 20 printable characters".format(name))
    return value


def validate_port(value, label):
    try:
        port = int(value)
    except (TypeError, ValueError, OverflowError):
        raise ValueError("{} must be a port number".format(label))
    if not 1 <= port <= 65535:
        raise ValueError("{} must be between 1 and 65535".format(label))
    return port


def validate_duration(value, label):
    text = str(value or "").strip()
    if not DURATION_RE.fullmatch(text):
        raise ValueError("{} must look like 200ms, 1s, 5m, or 12h".format(label))
    return text


def validate_public_origin(value):
    parsed = urlsplit(str(value or "").strip())
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path not in {"", "/"}
    ):
        raise ValueError("public origin must be an https:// origin without a path")
    port = ":{}".format(parsed.port) if parsed.port else ""
    return "https://{}{}".format(parsed.hostname.lower(), port)


def require_secret_path(value, label, document_root):
    configured = Path(str(value or ""))
    if not configured.is_absolute():
        raise ValueError("{} must be an absolute path".format(label))
    resolved = configured.resolve(strict=True)
    if not resolved.is_file() or not os.access(str(resolved), os.R_OK):
        raise ValueError("{} must be a readable regular file".format(label))
    try:
        resolved.relative_to(document_root.resolve(strict=True))
    except ValueError:
        return resolved
    raise ValueError("{} must be outside the document root".format(label))


def require_directory(path, mode):
    directory = Path(path)
    directory.mkdir(parents=True, exist_ok=True)
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("runtime directory is not a real directory: {}".format(directory))
    # systemd exposes ReadWritePaths as bind-mount roots. Their contents are
    # writable, but changing the mount-point inode itself can return EPERM.
    # The installer already creates these directories with the exact mode, so
    # avoid a redundant chmod when the secure mode is already in place.
    current_mode = stat.S_IMODE(os.lstat(str(directory)).st_mode)
    if current_mode != mode:
        os.chmod(str(directory), mode)
    return directory.resolve(strict=True)


def build_archive_hook(document_root, recordings_dir, queue_dir):
    arguments = [
        "/usr/bin/python3",
        str(document_root / "_tools" / "live_archive.py"),
        "enqueue",
        "--spool",
        str(recordings_dir),
        "--queue",
        str(queue_dir),
    ]
    command = " ".join(shlex.quote(argument) for argument in arguments)
    return (
        command
        + ' --source "$MTX_SEGMENT_PATH"'
        + ' --duration "$MTX_SEGMENT_DURATION"'
    )


def build_mediamtx_config(settings):
    user_hash = sha256_credential(settings["publish_user"])
    password_hash = sha256_credential(settings["publish_password"])
    hls_user_hash = sha256_credential(settings["hls_user"])
    hls_password_hash = sha256_credential(settings["hls_password"])
    api_user_hash = sha256_credential(settings["api_user"])
    api_password_hash = sha256_credential(settings["api_password"])
    hls_origin = settings["public_origin"]
    stream_path = settings["stream_path"]
    lines = [
        "logLevel: info",
        "logDestinations: [stdout]",
        "logStructured: false",
        "readTimeout: 10s",
        "writeTimeout: 10s",
        "writeQueueSize: 512",
        "authMethod: internal",
        "authInternalUsers:",
        "  - user: {}".format(json_scalar(user_hash)),
        "    pass: {}".format(json_scalar(password_hash)),
        "    ips: []",
        "    permissions:",
        "      - action: publish",
        "        path: {}".format(json_scalar(stream_path)),
        "  - user: {}".format(json_scalar(hls_user_hash)),
        "    pass: {}".format(json_scalar(hls_password_hash)),
        '    ips: ["127.0.0.1", "::1"]',
        "    permissions:",
        "      - action: read",
        "        path: {}".format(json_scalar(stream_path)),
        "  - user: {}".format(json_scalar(api_user_hash)),
        "    pass: {}".format(json_scalar(api_password_hash)),
        '    ips: ["127.0.0.1", "::1"]',
        "    permissions:",
        "      - action: api",
        "api: true",
        "apiAddress: {}".format(json_scalar("127.0.0.1:{}".format(settings["api_port"]))),
        "apiEncryption: false",
        "apiAllowOrigins: []",
        "apiTrustedProxies: []",
        "metrics: false",
        "pprof: false",
        "playback: false",
        "rtsp: false",
        "rtmp: true",
        'rtmpEncryption: "strict"',
        "rtmpsAddress: {}".format(json_scalar(":{}".format(settings["rtmps_port"]))),
        "rtmpServerKey: {}".format(json_scalar(settings["tls_key"])),
        "rtmpServerCert: {}".format(json_scalar(settings["tls_cert"])),
        "hls: true",
        "hlsAddress: {}".format(json_scalar("127.0.0.1:{}".format(settings["hls_port"]))),
        "hlsEncryption: false",
        "hlsAllowOrigins: [{}]".format(json_scalar(hls_origin)),
        "hlsTrustedProxies: []",
        "hlsAlwaysRemux: true",
        "hlsVariant: lowLatency",
        "hlsSegmentCount: {}".format(settings["hls_segment_count"]),
        "hlsSegmentDuration: {}".format(settings["hls_segment_duration"]),
        "hlsPartDuration: {}".format(settings["hls_part_duration"]),
        "hlsSegmentMaxSize: {}".format(settings["hls_segment_max_size"]),
        'hlsDirectory: ""',
        "hlsMuxerCloseAfter: 60s",
        "webrtc: false",
        "srt: false",
        "moq: false",
        "pathDefaults:",
        "  source: publisher",
        "  sourceOnDemand: false",
        "  maxReaders: 0",
        "  overridePublisher: false",
        "  record: false",
        "paths:",
        "  {}:".format(json_scalar(stream_path)),
        "    source: publisher",
        "    overridePublisher: false",
    ]
    if settings["archive_enabled"]:
        lines.extend([
            "    record: true",
            "    recordPath: {}".format(json_scalar(
                str(settings["recordings_dir"] / "%path-%Y-%m-%d_%H-%M-%S-%f")
            )),
            "    recordFormat: fmp4",
            "    recordPartDuration: 1s",
            "    recordMaxPartSize: 50M",
            "    recordSegmentDuration: {}".format(settings["record_segment_duration"]),
            "    recordDeleteAfter: 0s",
            "    runOnRecordSegmentComplete: {}".format(json_scalar(settings["archive_hook"])),
        ])
    return "\n".join(lines) + "\n"


def load_settings(arguments):
    document_root = Path(arguments.root).resolve(strict=True)
    if not (document_root / ".hls-video-gallery").is_file():
        raise ValueError("document root is not an installed HLS Video Gallery")
    stream_path = str(arguments.path or "").strip().lower()
    if not STREAM_PATH_RE.fullmatch(stream_path):
        raise ValueError("stream path must be one lowercase URL segment")
    publish_user = str(os.environ.get("LIVE_PUBLISH_USER", "")).strip()
    if not USERNAME_RE.fullmatch(publish_user):
        raise ValueError("LIVE_PUBLISH_USER is missing or invalid")
    if publish_user in {HLS_READER_USER, API_USER}:
        raise ValueError("LIVE_PUBLISH_USER uses a reserved internal username")
    publish_password = required_password("LIVE_PUBLISH_PASSWORD")
    hls_password = required_password("LIVE_HLS_PASSWORD")
    api_password = required_password("LIVE_API_PASSWORD")
    if len({publish_password, hls_password, api_password}) != 3:
        raise ValueError("live publisher, HLS, and API passwords must be different")
    tls_cert = require_secret_path(os.environ.get("LIVE_TLS_CERT"), "LIVE_TLS_CERT", document_root)
    tls_key = require_secret_path(os.environ.get("LIVE_TLS_KEY"), "LIVE_TLS_KEY", document_root)
    archive_enabled = parse_bool(arguments.archive_enabled)
    runtime_dir = require_directory(arguments.runtime_dir, 0o750)
    recordings_dir = require_directory(arguments.recordings_dir, 0o2770)
    queue_dir = require_directory(arguments.queue_dir, 0o2770)
    hls_segment_count = int(arguments.hls_segment_count)
    if not 7 <= hls_segment_count <= 30:
        raise ValueError(
            "HLS segment count must be between 7 and 30 for low-latency HLS"
        )
    hls_segment_max_size = str(arguments.hls_segment_max_size).strip().upper()
    if not SIZE_RE.fullmatch(hls_segment_max_size):
        raise ValueError("HLS maximum segment size must look like 50M")
    settings = {
        "document_root": document_root,
        "runtime_dir": runtime_dir,
        "recordings_dir": recordings_dir,
        "queue_dir": queue_dir,
        "stream_path": stream_path,
        "publish_user": publish_user,
        "publish_password": publish_password,
        "hls_user": HLS_READER_USER,
        "hls_password": hls_password,
        "api_user": API_USER,
        "api_password": api_password,
        "tls_cert": str(tls_cert),
        "tls_key": str(tls_key),
        "rtmps_port": validate_port(arguments.rtmps_port, "RTMPS port"),
        "hls_port": validate_port(arguments.hls_port, "HLS port"),
        "api_port": validate_port(arguments.api_port, "API port"),
        "public_origin": validate_public_origin(arguments.public_origin),
        "archive_enabled": archive_enabled,
        "hls_segment_count": hls_segment_count,
        "hls_segment_duration": validate_duration(arguments.hls_segment_duration, "HLS segment duration"),
        "hls_part_duration": validate_duration(arguments.hls_part_duration, "HLS part duration"),
        "hls_segment_max_size": hls_segment_max_size,
        "record_segment_duration": validate_duration(
            arguments.record_segment_duration, "record segment duration"
        ),
    }
    if len({settings["rtmps_port"], settings["hls_port"], settings["api_port"]}) != 3:
        raise ValueError("RTMPS, HLS, and API ports must be different")
    settings["archive_hook"] = build_archive_hook(document_root, recordings_dir, queue_dir)
    return settings


def write_private_config(path, content):
    destination = Path(path)
    descriptor = os.open(
        str(destination),
        os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0),
        0o600,
    )
    try:
        os.fchmod(descriptor, 0o600)
        encoded = content.encode("utf-8")
        offset = 0
        while offset < len(encoded):
            offset += os.write(descriptor, encoded[offset:])
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def parser():
    command = argparse.ArgumentParser(description=__doc__)
    command.add_argument("--root", required=True)
    command.add_argument("--runtime-dir", required=True)
    command.add_argument("--recordings-dir", required=True)
    command.add_argument("--queue-dir", required=True)
    command.add_argument("--path", required=True)
    command.add_argument("--public-origin", required=True)
    command.add_argument("--rtmps-port", required=True)
    command.add_argument("--hls-port", required=True)
    command.add_argument("--api-port", required=True)
    command.add_argument("--archive-enabled", default="false")
    command.add_argument("--hls-segment-count", default="7")
    command.add_argument("--hls-segment-duration", default="1s")
    command.add_argument("--hls-part-duration", default="200ms")
    command.add_argument("--hls-segment-max-size", default="50M")
    command.add_argument("--record-segment-duration", default="12h")
    command.add_argument(
        "--binary",
        default="/usr/local/libexec/hls-video-gallery/mediamtx",
    )
    command.add_argument("--validate-only", action="store_true")
    return command


def main():
    arguments = parser().parse_args()
    try:
        settings = load_settings(arguments)
        content = build_mediamtx_config(settings)
        config_path = settings["runtime_dir"] / "mediamtx.yml"
        write_private_config(config_path, content)
        if arguments.validate_only:
            print("Live ingest configuration is valid")
            return 0
        binary = Path(arguments.binary)
        binary_stat = binary.stat()
        if not binary.is_absolute() or not stat.S_ISREG(binary_stat.st_mode) or not os.access(str(binary), os.X_OK):
            raise ValueError("MediaMTX binary is not an executable regular file")
        os.execv(str(binary), [str(binary), str(config_path)])
    except (OSError, ValueError) as error:
        print("Live ingest configuration error: {}".format(error), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
