#!/usr/bin/env python3
"""Small, dependency-free helpers shared by the live-stream workers."""

import json
import os
from pathlib import Path
import re
import tempfile
from datetime import datetime, timezone


SESSION_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{23,63}$")
STREAM_PATH_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")


def utc_now():
    return datetime.now(timezone.utc)


def iso_utc(value=None):
    moment = value or utc_now()
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_bool(value, default=False):
    if value is None:
        return bool(default)
    normalized = str(value).strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    raise ValueError("expected true or false")


def safe_text(value, maximum=160):
    text = " ".join(str(value or "").split())
    text = "".join(character for character in text if ord(character) >= 32 and ord(character) != 127)
    return text[:maximum]


def resolve_within(path, parent, must_exist=True):
    parent_resolved = Path(parent).resolve(strict=True)
    candidate = Path(path)
    resolved = candidate.resolve(strict=must_exist)
    try:
        resolved.relative_to(parent_resolved)
    except ValueError:
        raise ValueError("path escapes its allowed directory")
    return resolved


def atomic_write_json(path, payload, mode=0o600):
    """Atomically replace a JSON file and durably flush both file and directory."""
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.parent.is_symlink():
        raise RuntimeError("refusing to write through a symlinked directory")
    encoded = (json.dumps(payload, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode("utf-8")
    descriptor, temporary_name = tempfile.mkstemp(
        prefix="." + destination.name + ".",
        suffix=".tmp",
        dir=str(destination.parent),
    )
    temporary = Path(temporary_name)
    try:
        os.fchmod(descriptor, mode)
        with os.fdopen(descriptor, "wb", closefd=True) as output:
            output.write(encoded)
            output.flush()
            os.fsync(output.fileno())
        os.replace(str(temporary), str(destination))
        os.chmod(str(destination), mode)
        directory_descriptor = os.open(
            str(destination.parent),
            os.O_RDONLY | getattr(os, "O_DIRECTORY", 0),
        )
        try:
            os.fsync(directory_descriptor)
        finally:
            os.close(directory_descriptor)
    finally:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass


def load_json(path):
    try:
        with Path(path).open("r", encoding="utf-8") as source:
            value = json.load(source)
    except (FileNotFoundError, OSError, ValueError):
        return None
    return value if isinstance(value, dict) else None
