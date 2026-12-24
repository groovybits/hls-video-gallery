#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Run a private MinIO for one operation on a dedicated TapeDeck volume."""
import argparse
from contextlib import contextmanager
import fcntl
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import socket
import ssl
import subprocess as sp
import sys
import tempfile
import time

HOST = '127.0.0.1'
STORE = Path('/store')
BUCKET = 'tapedeck'
MARKER = '.tapedeck-minio-v1'
IDENTITY = b'tapedeck.minio/1 tapedeck\n'
spec = importlib.util.spec_from_file_location('storage', Path(__file__).resolve().with_name('storage.py'))
storage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage)


@contextmanager
def volume(folder, create):
    """Lock before inspecting. Never add files to an unrelated volume."""
    fd = os.open(folder, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise storage.TapeError('The TapeDeck volume is busy. Try again shortly.') from None
        entries = set(os.listdir(fd))
        marker, data = folder/MARKER, folder/'data'
        if not entries and create:
            with marker.open('xb') as f:
                os.fchmod(f.fileno(), 0o600)
                f.write(IDENTITY)
                f.flush()
                os.fsync(f.fileno())
            data.mkdir(mode=0o700)
        else:
            invalid = 'Use an empty volume for a new tape or the original TapeDeck volume.'
            storage.require(entries == {MARKER, 'data'} and not data.is_symlink() and data.is_dir(), invalid)
            with storage.regular(marker) as f:
                storage.require(f.read(len(IDENTITY)+1) == IDENTITY and os.fstat(f.fileno()).st_nlink == 1, invalid)
            storage.require(all(p.name in (BUCKET, '.minio.sys') and not p.is_symlink()
                                and p.is_dir() for p in data.iterdir()), invalid)
        yield data
    finally:
        os.close(fd)


@contextmanager
def server(executable, root, data):
    # There is no external endpoint option. Ignore inherited AWS, proxy,
    # MinIO and profile settings, including development account credentials.
    path = os.environ['PATH']
    os.environ.clear()
    os.environ.update(PATH=path, HOME=str(root), TMPDIR=str(root), LC_ALL='C')
    certs = root/'certs'
    certs.mkdir(mode=0o700)
    certificate = certs/'public.crt'
    sp.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
            '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1',
            '-keyout', certs/'private.key', '-out', certificate],
           check=True, stdout=sp.DEVNULL, stderr=sp.DEVNULL, timeout=15)
    tls = ssl.create_default_context(cafile=str(certificate))
    username, password = secrets.token_hex(8), secrets.token_hex(24)
    with socket.socket() as reservation:
        reservation.bind((HOST, 0))
        port = reservation.getsockname()[1]
    server = sp.Popen([executable, 'server', '--address', f'{HOST}:{port}',
                       '--certs-dir', certs, '--quiet', data], cwd=root,
                      env=dict(os.environ, MINIO_ROOT_USER=username, MINIO_ROOT_PASSWORD=password,
                               MINIO_BROWSER='off', MINIO_UPDATE='off'),
                      stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
    try:
        os.environ.update(AWS_ACCESS_KEY_ID=username, AWS_SECRET_ACCESS_KEY=password,
                          AWS_CA_BUNDLE=str(certificate), AWS_DEFAULT_REGION='us-east-1',
                          AWS_CONFIG_FILE=os.devnull, AWS_SHARED_CREDENTIALS_FILE=os.devnull,
                          AWS_EC2_METADATA_DISABLED='true')
        for _ in range(100):
            if server.poll() is not None:
                raise storage.TapeError('Private MinIO exited during startup.')
            conn = http.client.HTTPSConnection(HOST, port, context=tls, timeout=1)
            try:
                conn.request('GET', '/minio/health/ready')
                if conn.getresponse().status == 200:
                    break
            except OSError:
                pass
            finally:
                conn.close()
            time.sleep(.1)
        else:
            raise storage.TapeError('Private MinIO did not become ready.')
        yield f'https://{HOST}:{port}'
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except sp.TimeoutExpired:
            server.kill()
            server.wait()


def backend(endpoint, tape, create):
    from botocore.exceptions import ClientError
    target = storage.store(f's3://{BUCKET}/{tape}', endpoint, s3=True)
    storage.require(target.client.meta.endpoint_url == endpoint)
    try:
        target.client.head_bucket(Bucket=BUCKET)
    except ClientError as exc:
        if exc.response['ResponseMetadata']['HTTPStatusCode'] != 404 or not create:
            raise
        target.client.create_bucket(Bucket=BUCKET)
        target.client.head_bucket(Bucket=BUCKET)
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(required=True, dest='action')
    save = actions.add_parser('save', help='Save a completed recording or folder under a new tape name')
    save.add_argument('source', type=Path)
    save.add_argument('tape')
    save.add_argument('--resumable', action='store_true', help='Verify and reuse matching files on retry')
    restore = actions.add_parser('restore', help='Verify the tape before publishing a new local folder')
    restore.add_argument('tape')
    restore.add_argument('destination', type=Path)
    restore.add_argument('--inventory-sha256')
    args = parser.parse_args()
    create = args.action == 'save'
    path = args.source if create else args.destination
    if not re.fullmatch('[A-Za-z0-9][A-Za-z0-9._-]{0,127}', args.tape):
        parser.error('Use a short tape name with letters, numbers, dots, dashes or underscores.')
    if path.resolve().is_relative_to(STORE) or STORE.is_relative_to(path.resolve()):
        parser.error('Choose an input or restore path outside /store.')
    executable = shutil.which('minio')
    if not executable or not shutil.which('openssl'):
        parser.error('Install MinIO and OpenSSL 3 in the TapeDeck container.')

    def interrupted(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupted)
    try:
        with volume(STORE, create) as data, tempfile.TemporaryDirectory(dir='/tmp') as tmp:
            with server(Path(executable).resolve(strict=True), Path(tmp).resolve(), data) as endpoint:
                target = backend(endpoint, args.tape, create)
                if create:
                    result = storage.save(path, target, args.resumable)
                else:
                    result = storage.restore(target, path, args.inventory_sha256)
                print(json.dumps(result))
    except KeyboardInterrupt:
        parser.exit(130, 'Tape operation cancelled.\n')
    except storage.TapeError as exc:
        parser.exit(1, str(exc)+'\n')
    except Exception as exc:
        status = getattr(exc, 'response', {}).get('ResponseMetadata', {}).get('HTTPStatusCode')
        if status == 412:
            parser.exit(1, 'This tape name is already in use. Choose a new name.\n')
        if status == 404:
            parser.exit(1, 'Tape missing or incomplete. Check the volume and tape name.\n')
        parser.exit(1, 'Tape operation failed. Check the volume, storage space and local permissions.\n')


if __name__ == '__main__':
    main()
