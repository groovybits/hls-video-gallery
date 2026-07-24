#!/usr/bin/env python3
"""Safely refresh the private RTMPS certificate copy used by MediaMTX."""

import argparse
import hashlib
import os
from pathlib import Path
import pwd
import shutil
import subprocess
import sys
import tempfile


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def public_key(command):
    result = subprocess.run(
        command, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    return hashlib.sha256(result.stdout).digest()


def install_if_changed(source, destination, group_id):
    if destination.is_file() and digest(source) == digest(destination):
        return False
    destination.parent.mkdir(mode=0o750, parents=True, exist_ok=True)
    descriptor, temporary_name = tempfile.mkstemp(
        prefix=".{}.".format(destination.name), dir=str(destination.parent),
    )
    try:
        with os.fdopen(descriptor, "wb") as output, source.open("rb") as input_file:
            shutil.copyfileobj(input_file, output)
            output.flush()
            os.fsync(output.fileno())
        os.chmod(temporary_name, 0o640)
        os.chown(temporary_name, 0, group_id)
        os.replace(temporary_name, destination)
    finally:
        try:
            os.unlink(temporary_name)
        except FileNotFoundError:
            pass
    return True


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--certificate", required=True)
    parser.add_argument("--key", required=True)
    parser.add_argument("--destination-dir", required=True)
    parser.add_argument("--owner", required=True)
    parser.add_argument("--restart-unit", default="")
    return parser.parse_args()


def main():
    options = arguments()
    if os.geteuid() != 0:
        print("Certificate synchronization must run as root.", file=sys.stderr)
        return 1
    certificate = Path(options.certificate).resolve()
    private_key = Path(options.key).resolve()
    destination_dir = Path(options.destination_dir).resolve()
    if not certificate.is_file() or not private_key.is_file():
        print("The configured live certificate or private key is missing.", file=sys.stderr)
        return 1
    if certificate == private_key:
        print("The certificate and private key must be different files.", file=sys.stderr)
        return 1
    try:
        account = pwd.getpwnam(options.owner)
    except KeyError:
        print("Configured gallery owner does not exist.", file=sys.stderr)
        return 1

    try:
        certificate_key = public_key(
            ["openssl", "x509", "-in", str(certificate), "-pubkey", "-noout"],
        )
        private_key_key = public_key(
            ["openssl", "pkey", "-in", str(private_key), "-pubout"],
        )
    except (OSError, subprocess.CalledProcessError):
        print("The configured certificate or private key is invalid.", file=sys.stderr)
        return 1
    if certificate_key != private_key_key:
        print("The configured certificate and private key do not match.", file=sys.stderr)
        return 1

    destination_dir.mkdir(mode=0o750, parents=True, exist_ok=True)
    os.chown(destination_dir, 0, account.pw_gid)
    os.chmod(destination_dir, 0o750)
    changed = install_if_changed(
        certificate, destination_dir / "live-server.crt", account.pw_gid,
    )
    changed = install_if_changed(
        private_key, destination_dir / "live-server.key", account.pw_gid,
    ) or changed
    if changed and options.restart_unit:
        subprocess.run(
            ["systemctl", "try-restart", options.restart_unit],
            check=True,
        )
    print("Live RTMPS certificate {}".format("updated" if changed else "unchanged"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
