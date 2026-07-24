#!/usr/bin/env python3
"""Queue and atomically import finalized MediaMTX recordings into media/Live."""

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import sys

from live_common import atomic_write_json, iso_utc, load_json, resolve_within, safe_text


REQUEST_ID_RE = re.compile(r"^[0-9a-f]{24}$")
VIDEO_ID_RE = re.compile(r"^[0-9a-f]{18}$")
RECORDING_EXTENSIONS = {".mp4", ".ts"}


def fsync_directory(path):
    descriptor = os.open(str(path), os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def regular_nofollow(path):
    details = os.lstat(str(path))
    if not stat.S_ISREG(details.st_mode):
        raise ValueError("recording is not a regular file")
    return details


def relative_recording(source, spool):
    source_path = Path(source)
    if not source_path.is_absolute():
        raise ValueError("recording path must be absolute")
    if source_path.is_symlink():
        raise ValueError("recording cannot be a symlink")
    resolved = resolve_within(source_path, spool, must_exist=True)
    details = regular_nofollow(resolved)
    if resolved.suffix.lower() not in RECORDING_EXTENSIONS:
        raise ValueError("recording extension is not supported")
    if details.st_size <= 0:
        raise ValueError("recording is empty")
    return resolved.relative_to(Path(spool).resolve(strict=True)), details


def request_identity(relative, details):
    material = "{}\0{}\0{}\0{}\0{}".format(
        relative.as_posix(),
        details.st_dev,
        details.st_ino,
        details.st_size,
        details.st_mtime_ns,
    ).encode("utf-8")
    return hashlib.sha256(material).hexdigest()[:24]


def enqueue(spool, queue, source, duration=""):
    spool_input = Path(spool)
    queue_input = Path(queue)
    if spool_input.is_symlink() or queue_input.is_symlink():
        raise ValueError("archive directories cannot be symlinks")
    spool_path = spool_input.resolve(strict=True)
    queue_path = queue_input.resolve(strict=True)
    relative, details = relative_recording(source, spool_path)
    request_id = request_identity(relative, details)
    payload = {
        "schema_version": 1,
        "request_id": request_id,
        "source_relative": relative.as_posix(),
        "source_device": details.st_dev,
        "source_inode": details.st_ino,
        "source_size": details.st_size,
        "source_mtime_ns": details.st_mtime_ns,
        "duration": safe_text(duration, 32),
        "queued_at": iso_utc(),
    }
    destination = queue_path / (request_id + ".json")
    if destination.exists():
        existing = load_json(destination)
        identity_fields = (
            "schema_version",
            "request_id",
            "source_relative",
            "source_device",
            "source_inode",
            "source_size",
            "source_mtime_ns",
        )
        if isinstance(existing, dict) and all(
            existing.get(field) == payload.get(field) for field in identity_fields
        ):
            return destination
    atomic_write_json(destination, payload, mode=0o640)
    return destination


def load_request(path):
    record = load_json(path)
    if not record or record.get("schema_version") != 1:
        raise ValueError("invalid archive request")
    request_id = str(record.get("request_id") or "")
    if not REQUEST_ID_RE.fullmatch(request_id) or path.name != request_id + ".json":
        raise ValueError("invalid archive request ID")
    relative_text = str(record.get("source_relative") or "")
    relative = PurePosixPath(relative_text)
    if relative.is_absolute() or not relative.parts or any(part in {"", ".", ".."} for part in relative.parts):
        raise ValueError("invalid archive source path")
    try:
        source_device = int(record.get("source_device"))
        source_inode = int(record.get("source_inode"))
        source_size = int(record.get("source_size"))
        source_mtime_ns = int(record.get("source_mtime_ns"))
    except (TypeError, ValueError, OverflowError):
        raise ValueError("invalid archive source identity")
    if source_device < 0 or source_inode <= 0 or source_size <= 0 or source_mtime_ns <= 0:
        raise ValueError("invalid archive source identity")
    return (
        record,
        request_id,
        relative,
        source_device,
        source_inode,
        source_size,
        source_mtime_ns,
    )


def gallery_video_id(relative):
    return hashlib.sha256(relative.as_posix().encode("utf-8")).hexdigest()[:18]


def destination_name(request_id, queued_at, extension):
    timestamp = str(queued_at or "").replace("Z", "").replace("T", " ")
    timestamp = re.sub(r"[^0-9 :-]", "", timestamp)[:19]
    try:
        date, clock = timestamp.split(" ", 1)
        safe_clock = clock.replace(":", "-")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date) or not re.fullmatch(r"\d{2}-\d{2}-\d{2}", safe_clock):
            raise ValueError
        prefix = "{} {}".format(date, safe_clock)
    except ValueError:
        prefix = "recording"
    return "Live {} {}{}".format(prefix, request_id[:8], extension.lower())


def copy_atomic(
    source,
    destination,
    expected_device,
    expected_inode,
    expected_size,
    expected_mtime_ns,
):
    temporary = destination.with_name(".partial-" + destination.name)
    source_flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    destination_flags = (
        os.O_WRONLY
        | os.O_CREAT
        | os.O_EXCL
        | getattr(os, "O_NOFOLLOW", 0)
    )
    source_descriptor = os.open(str(source), source_flags)
    try:
        def verify_open_source():
            opened = os.fstat(source_descriptor)
            if not stat.S_ISREG(opened.st_mode):
                raise ValueError("recording is not a regular file")
            if (
                opened.st_dev != expected_device
                or opened.st_ino != expected_inode
                or opened.st_size != expected_size
                or opened.st_mtime_ns != expected_mtime_ns
            ):
                raise ValueError("recording changed while it was being imported")

        verify_open_source()
        destination_descriptor = os.open(str(temporary), destination_flags, 0o644)
        try:
            with os.fdopen(os.dup(source_descriptor), "rb") as input_file:
                with os.fdopen(os.dup(destination_descriptor), "wb") as output_file:
                    shutil.copyfileobj(input_file, output_file, length=4 * 1024 * 1024)
                    output_file.flush()
                    os.fsync(output_file.fileno())
            verify_open_source()
            os.fchmod(destination_descriptor, 0o644)
        finally:
            os.close(destination_descriptor)
        os.replace(str(temporary), str(destination))
        os.chmod(str(destination), 0o644)
        fsync_directory(destination.parent)
    except BaseException:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass
        raise
    finally:
        os.close(source_descriptor)


def archive_status(root, state, video_id="", error=False):
    payload = {
        "schema_version": 1,
        "state": state,
        "updated_at": iso_utc(),
    }
    if VIDEO_ID_RE.fullmatch(video_id):
        payload["video_id"] = video_id
    if error:
        payload["error"] = "Replay preparation needs attention."
    atomic_write_json(root / "data" / "live-archive-status.json", payload, mode=0o600)


def quarantine_request(path, queue, request_id):
    rejected = queue / "rejected"
    rejected.mkdir(mode=0o770, exist_ok=True)
    if rejected.is_symlink() or not rejected.is_dir():
        raise ValueError("archive rejection directory is not a real directory")
    os.chmod(str(rejected), 0o770)
    destination = rejected / (request_id + ".json")
    if destination.exists():
        destination.unlink()
    os.replace(str(path), str(destination))
    fsync_directory(rejected)
    fsync_directory(queue)


def process_request(path, root, spool, queue, remove_source=True):
    (
        record,
        request_id,
        relative,
        expected_device,
        expected_inode,
        expected_size,
        expected_mtime_ns,
    ) = load_request(path)
    source = resolve_within(spool / Path(*relative.parts), spool, must_exist=True)
    if source.is_symlink():
        raise ValueError("recording cannot be a symlink")
    details = regular_nofollow(source)
    if (
        details.st_dev != expected_device
        or details.st_ino != expected_inode
        or details.st_size != expected_size
        or details.st_mtime_ns != expected_mtime_ns
    ):
        raise ValueError("recording changed after it was queued")
    if request_identity(relative, details) != request_id:
        raise ValueError("archive request identity does not match the recording")
    extension = source.suffix.lower()
    if extension not in RECORDING_EXTENSIONS:
        raise ValueError("recording extension is not supported")

    live_directory = root / "media" / "Live"
    live_directory.mkdir(mode=0o755, parents=True, exist_ok=True)
    if live_directory.is_symlink() or not live_directory.is_dir():
        raise ValueError("media/Live is not a real directory")
    os.chmod(str(live_directory), 0o755)
    filename = destination_name(request_id, record.get("queued_at"), extension)
    destination = live_directory / filename
    relative_destination = destination.relative_to(root / "media")
    video_id = gallery_video_id(relative_destination)

    archive_status(root, "saving", video_id)
    if destination.exists():
        existing = regular_nofollow(destination)
        if existing.st_size != expected_size:
            raise ValueError("archive destination already exists with a different size")
    else:
        copy_atomic(
            source,
            destination,
            expected_device,
            expected_inode,
            expected_size,
            expected_mtime_ns,
        )
    if remove_source:
        source.unlink()
        fsync_directory(source.parent)
    path.unlink()
    fsync_directory(queue)
    archive_status(root, "queued", video_id)
    return destination, video_id


def drain(root, spool, queue, remove_source=True):
    root_path = Path(root).resolve(strict=True)
    if not (root_path / ".hls-video-gallery").is_file():
        raise ValueError("document root is not an installed HLS Video Gallery")
    media_path = (root_path / "media").resolve(strict=True)
    if not media_path.is_dir():
        raise ValueError("media directory is missing")
    spool_input = Path(spool)
    queue_input = Path(queue)
    if spool_input.is_symlink() or queue_input.is_symlink():
        raise ValueError("archive directories cannot be symlinks")
    spool_path = spool_input.resolve(strict=True)
    queue_path = queue_input.resolve(strict=True)
    processed = []
    failures = 0
    for request_path in sorted(queue_path.glob("*.json")):
        request_id = request_path.stem if REQUEST_ID_RE.fullmatch(request_path.stem) else hashlib.sha256(
            request_path.name.encode("utf-8")
        ).hexdigest()[:24]
        try:
            destination, video_id = process_request(
                request_path,
                root_path,
                spool_path,
                queue_path,
                remove_source=remove_source,
            )
            processed.append((destination, video_id))
        except (OSError, ValueError, json.JSONDecodeError):
            failures += 1
            try:
                quarantine_request(request_path, queue_path, request_id)
            except OSError:
                pass
            archive_status(root_path, "error", error=True)
    return processed, failures


def parser():
    command = argparse.ArgumentParser(description=__doc__)
    actions = command.add_subparsers(dest="action", required=True)

    enqueue_parser = actions.add_parser("enqueue", help="Queue one finalized MediaMTX recording")
    enqueue_parser.add_argument("--spool", required=True)
    enqueue_parser.add_argument("--queue", required=True)
    enqueue_parser.add_argument("--source", required=True)
    enqueue_parser.add_argument("--duration", default="")

    drain_parser = actions.add_parser("drain", help="Copy all queued recordings into media/Live")
    drain_parser.add_argument("--root", required=True)
    drain_parser.add_argument("--spool", required=True)
    drain_parser.add_argument("--queue", required=True)
    drain_parser.add_argument("--keep-source", action="store_true")
    return command


def main():
    arguments = parser().parse_args()
    try:
        if arguments.action == "enqueue":
            request = enqueue(arguments.spool, arguments.queue, arguments.source, arguments.duration)
            print("Queued finalized live recording: {}".format(request.name))
            return 0
        processed, failures = drain(
            arguments.root,
            arguments.spool,
            arguments.queue,
            remove_source=not arguments.keep_source,
        )
        print("Live archive: {} imported, {} rejected".format(len(processed), failures))
        return 1 if failures else 0
    except (OSError, ValueError) as error:
        print("Live archive error: {}".format(error), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
