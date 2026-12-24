#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Exercise the actual TapeDeck adapter against a disposable TLS MinIO on loopback."""
import importlib.util
import json
from pathlib import Path
import subprocess as sp
import sys
import tempfile

SCRIPT = Path(__file__).resolve().parents[1] / 'tools/tape-archive/local_minio.py'
spec = importlib.util.spec_from_file_location('local_minio', SCRIPT)
local = importlib.util.module_from_spec(spec)
spec.loader.exec_module(local)
storage = local.storage


def verify_retry(endpoint, tmp):
    backend = local.backend(endpoint, 'retry', create=True)
    source = tmp/'retry-source'
    source.mkdir()
    for i in range(4):
        (source/f'{i}.ts').write_bytes(b'\x47'+bytes([i])*187)

    class Interrupted(storage.Bucket):
        def put(self, key, stream):
            if key == 'member-0002':
                raise ConnectionError
            super().put(key, stream)

    try:
        storage.save(source, Interrupted(backend.client, backend.bucket, backend.prefix), resumable=True)
        raise AssertionError('Expected interrupted upload')
    except ConnectionError:
        pass
    with backend.existing(storage.INVENTORY) as inventory:
        assert inventory is None
    receipt = storage.save(source, local.backend(endpoint, 'retry', create=False), resumable=True)
    assert receipt['reused'] == receipt['uploaded'] == 2
    out = tmp/'retry-restored'
    storage.restore(backend, out, receipt['inventory_sha256'])
    assert all(item.read_bytes() == (out/item.name).read_bytes() for item in source.iterdir())
    again = storage.save(source, backend, resumable=True)
    assert again['uploaded'] == 0 and again['inventory_sha256'] == receipt['inventory_sha256']
    print('PASS MinIO HTTPS interrupted save, two files reused, two uploaded, verified restore and receipt replay')


def verify(endpoint, tmp):
    import boto3
    from botocore.exceptions import ClientError
    backend = local.backend(endpoint, 'roundtrip', create=True)

    source = tmp/'source'
    source.mkdir()
    media = source/'sample.ts'
    sp.run(['ffmpeg', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
            'testsrc2=s=160x96:r=25:d=1', '-c:v', 'mpeg2video', '-threads', '1',
            '-g', '8', '-f', 'mpegts', media], check=True, timeout=15)
    (source/'events.json').write_text('{"start":123456}')
    (source/'media.m3u8').write_text('#EXTM3U\n#EXTINF:1,\nsample.ts\n#EXT-X-ENDLIST\n')
    result = storage.save(source, backend)
    assert result['files'] == 3
    try:
        storage.save(source, backend)
        raise AssertionError('Duplicate object write was accepted')
    except ClientError as exc:
        assert exc.response['ResponseMetadata']['HTTPStatusCode'] == 412
    out = tmp/'restored'
    receipt = storage.restore(local.backend(endpoint, 'roundtrip', create=False), out, result['inventory_sha256'])
    for member in source.iterdir():
        assert member.read_bytes() == (out/member.name).read_bytes()

    def packets(path):
        return json.loads(sp.check_output(['ffprobe', '-v', 'error', '-f', 'mpegts', '-show_entries',
            'packet=pts,dts,duration,flags', '-of', 'json', path], timeout=15))['packets']

    before = packets(media)
    assert before == packets(out/media.name) and len(before) == 25
    print('PASS MinIO HTTPS, Boto3', boto3.__version__, 'three files,', receipt['bytes'],
          'bytes, 25 packet clocks and flags, duplicate write refused with HTTP 412')


if __name__ == '__main__':
    if len(sys.argv) != 2 and sys.argv[2:] != ['--retry-only']:
        raise SystemExit('Pass the path to a trusted local MinIO binary and optionally --retry-only.')
    with tempfile.TemporaryDirectory() as folder:
        try:
            root = Path(folder).resolve()
            volume = root/'store'
            volume.mkdir()
            with local.volume(volume, create=True) as data:
                with local.server(Path(sys.argv[1]).resolve(strict=True), root, data) as endpoint:
                    verify_retry(endpoint, root)
                    if len(sys.argv) == 2:
                        verify(endpoint, root)
        except Exception as exc:
            # Suppress arbitrary SDK details and service logs.
            status = getattr(exc, 'response', {}).get('ResponseMetadata', {}).get('HTTPStatusCode')
            print('MinIO test stopped', type(exc).__name__, status or '', file=sys.stderr)
            raise SystemExit(1) from None
