#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Save a private tape or restore a verified copy. Only explicit s3:// targets use Boto3."""
import argparse
from contextlib import closing, nullcontext
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile
from urllib.parse import urlsplit

BLOCK = 1024 * 1024
MAX_FILES = 4096
MAX_FILE = 4 * 1024**3
MAX_TOTAL = 16 * 1024**3
INVENTORY = 'inventory.json'
PLAN = 'planned-inventory.sha256'
SCHEMA = 'tapedeck.storage/1'


class TapeError(ValueError):
    """Only static, safe messages are shown to the operator."""


def require(condition, message='Invalid or incomplete TapeDeck archive.'):
    if not condition:
        raise TapeError(message)


def name(value):
    require(isinstance(value, str) and 0 < len(value.encode()) <= 1024)
    parts = value.split('/')
    require(len(parts) <= 32 and all(part and not part.startswith('.') and
            not re.search(r'[\\:\x00-\x1f\x7f]', part) for part in parts),
            'Use ordinary relative names without hidden files, links or traversal.')
    return value


def sources(root):
    """Select regular files only. Never follow links to neighboring folders."""
    def visit(path, relative):
        if relative:
            name(relative)
        info = path.lstat()
        if stat.S_ISREG(info.st_mode):
            yield name(relative or path.name), path, info
        elif stat.S_ISDIR(info.st_mode):
            for child in sorted(path.iterdir()):
                if child.name != '.DS_Store':
                    yield from visit(child, relative + '/' + child.name if relative else child.name)
        else:
            raise TapeError('Links, devices and pipes cannot be archived.')

    seen, total, files = set(), 0, []
    for rel, path, info in visit(root, ''):
        total += info.st_size
        require(rel.casefold() not in seen, 'Duplicate tape member name.')
        require(len(files) < MAX_FILES and info.st_size <= MAX_FILE and total <= MAX_TOTAL,
                'Tape exceeds the file count or byte limit.')
        seen.add(rel.casefold())
        files.append((rel, path, info))
    require(files, 'Choose a recording or a nonempty tape folder.')
    return files


def regular(path):
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise TapeError('Expected a regular file.')
    return os.fdopen(fd, 'rb')


class Local:
    def __init__(self, root):
        self.root = Path(root)

    def begin(self):
        self.root.mkdir(mode=0o700)

    def put(self, key, stream):
        with (self.root / key).open('xb') as target:
            os.fchmod(target.fileno(), 0o600)
            shutil.copyfileobj(stream, target, BLOCK)
            target.flush()
            os.fsync(target.fileno())

    def get(self, key):
        require(not self.root.is_symlink())
        return regular(self.root / key)


class Bucket:
    """No delete, list, website publishing or remote source discovery."""
    def __init__(self, client, bucket, prefix):
        self.client, self.bucket, self.prefix = client, bucket, prefix

    def begin(self):
        pass  # Every PUT requires a new key, including the inventory.

    def put(self, key, stream):
        self.client.put_object(Bucket=self.bucket, Key=self.prefix + '/' + key,
                               Body=stream, IfNoneMatch='*')

    def get(self, key):
        return self.client.get_object(Bucket=self.bucket, Key=self.prefix + '/' + key)['Body']

    def existing(self, key):
        """Treat only an explicit S3 missing key as absent. Fail closed on access errors."""
        try:
            return closing(self.get(key))
        except Exception as exc:
            response = getattr(exc, 'response', {})
            status = response.get('ResponseMetadata', {}).get('HTTPStatusCode')
            if response.get('Error', {}).get('Code') == 'NoSuchKey' and status == 404:
                return nullcontext()
            if status == 403:
                raise TapeError('Cannot verify saved files. Check read access and missing-key permissions '
                                'or use an ordinary save under a new tape name.') from None
            raise


def store(location, endpoint=None, s3=False):
    if not location.startswith('s3://'):
        require('://' not in location and not endpoint and not s3, 'Choose a local path or an explicit S3 target.')
        return Local(location)
    require(s3, 'Add --s3 to confirm remote access.')
    match = re.fullmatch(r's3://([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])/([A-Za-z0-9._/-]{1,768})', location)
    require(match, 'Use s3://bucket/new-prefix without credentials or query parameters.')
    prefix = name(match[2])
    if endpoint:
        url = urlsplit(endpoint)
        require(url.scheme == 'https' and url.hostname and url.username is None and not url.query and
                not url.fragment and url.path in ('', '/') and not url.netloc.endswith(':') and
                (url.port is None or url.port > 0), 'Use an HTTPS service origin without credentials.')
    try:
        import boto3
        from botocore.config import Config
    except ImportError:
        raise TapeError('Install Boto3 for optional S3 storage.') from None
    config = Config(connect_timeout=5, read_timeout=30, retries={'mode': 'standard', 'total_max_attempts': 3},
                    ignore_configured_endpoint_urls=True,
                    s3={'addressing_style': 'path' if endpoint else 'auto'})
    return Bucket(boto3.client('s3', endpoint_url=endpoint, config=config), match[1], prefix)


def transfer(source, output, expected):
    digest = hashlib.sha256()
    left = expected
    while left:
        data = source.read(min(left, BLOCK))
        require(data and len(data) <= left, 'Truncated tape member.')
        digest.update(data)
        if output is not None:
            output.write(data)
        left -= len(data)
    require(not source.read(1), 'Oversize tape member.')
    return digest.hexdigest()


def describe(member, snapshot=None):
    rel, path, before = member
    with regular(path) as f:
        require(os.path.samestat(before, os.fstat(f.fileno())), 'Source changed during save.')
        digest = transfer(f, snapshot, before.st_size)
        require(os.fstat(f.fileno()).st_ctime_ns == before.st_ctime_ns, 'Source changed during save.')
    return dict(path=rel, bytes=before.st_size, sha256=digest)


def inventory(records):
    raw = json.dumps(dict(schema=SCHEMA, members=records), separators=(',', ':'), ensure_ascii=False).encode()
    require(len(raw) <= 8 * BLOCK, 'Inventory exceeds 8 MiB.')
    return raw


def resume_plan(storage, records):
    """Bind a new prefix to the full source before uploading any members."""
    raw = inventory(records)
    pin = hashlib.sha256(raw).hexdigest().encode()
    with storage.existing(INVENTORY) as saved:
        if saved is not None:
            require(saved.read(len(raw)+1) == raw, 'This tape is already saved with different contents.')
            return True
    with storage.existing(PLAN) as plan:
        if plan is None:
            with storage.existing('member-0000') as first:
                require(first is None, 'This upload has no recovery plan. Choose a new tape name.')
            storage.put(PLAN, io.BytesIO(pin))
        else:
            require(plan.read(len(pin)+1) == pin, 'The original tape changed. Retry with the same files or a new name.')
    return False


def save(source, storage, resumable=False):
    require(not resumable or isinstance(storage, Bucket), 'Resumable saves require MinIO or S3.')
    members = sources(Path(source))
    storage.begin()
    records = [describe(member) for member in members] if resumable else []
    complete = resumable and resume_plan(storage, records)
    reused = 0
    for i, member in enumerate(members):
        key = f'member-{i:04}'
        if resumable:
            with storage.existing(key) as saved:
                if saved is not None:
                    require(transfer(saved, None, records[i]['bytes']) == records[i]['sha256'],
                            'An archived file differs. Use a new tape name.')
                    reused += 1
                    continue
                require(not complete, 'A completed tape is missing a file. Use a new tape name.')
        # Hash and upload the same private snapshot, one member at a time.
        with tempfile.TemporaryFile() as snapshot:
            record = describe(member, snapshot)
            if resumable:
                require(record == records[i], 'Source changed during save.')
            else:
                records.append(record)
            snapshot.seek(0)
            storage.put(key, snapshot)
    raw = inventory(records)
    if not complete:
        storage.put(INVENTORY, io.BytesIO(raw))
    receipt = dict(files=len(records), inventory_sha256=hashlib.sha256(raw).hexdigest())
    if resumable:
        receipt.update(reused=reused, uploaded=len(records) - reused)
    return receipt


def restore(storage, destination, pin=None):
    target = Path(destination)
    require(not os.path.lexists(target), 'Choose a new restore folder.')
    with closing(storage.get(INVENTORY)) as stream:
        raw = stream.read(8 * BLOCK + 1)
    digest = hashlib.sha256(raw).hexdigest()
    require(len(raw) <= 8 * BLOCK and (pin is None or digest == pin), 'Inventory size or SHA-256 mismatch.')
    data = json.loads(raw)
    require(isinstance(data, dict) and data.get('schema') == SCHEMA)
    members = data.get('members')
    require(isinstance(members, list) and 0 < len(members) <= MAX_FILES)
    seen, total = set(), 0
    for member in members:
        require(isinstance(member, dict) and set(member) == {'bytes', 'path', 'sha256'})
        rel = name(member['path']).casefold()
        size = member['bytes']
        require(rel not in seen and type(size) is int and 0 <= size <= MAX_FILE)
        require(isinstance(member['sha256'], str) and re.fullmatch('[0-9a-f]{64}', member['sha256']))
        seen.add(rel)
        total += size
    require(total <= MAX_TOTAL and total <= shutil.disk_usage(target.parent).free, 'Insufficient restore space.')
    with tempfile.TemporaryDirectory(dir=target.parent, prefix='.tapedeck-') as tmp:
        stage = Path(tmp) / 'verified'
        stage.mkdir(mode=0o700)
        for i, member in enumerate(members):
            dest = stage / member['path']
            dest.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            with closing(storage.get(f'member-{i:04}')) as src, dest.open('xb') as f:
                os.fchmod(f.fileno(), 0o600)
                require(transfer(src, f, member['bytes']) == member['sha256'], 'Tape member SHA-256 mismatch.')
        # Reserve the new name exclusively, then publish the complete directory.
        target.mkdir(mode=0o700)
        stage.rename(target)
    return dict(files=len(members), bytes=total, inventory_sha256=digest)


def cue(playlist, start_ms, end_ms):
    """Report a seek plan without decoding, trimming or opening any segment."""
    require(0 <= start_ms < end_ms, 'Choose an increasing interval in milliseconds.')
    with regular(Path(playlist)) as f:
        raw = f.read(BLOCK + 1)
    require(len(raw) <= BLOCK)
    lines = raw.decode().splitlines()
    require(lines and lines[0] == '#EXTM3U')
    independent = '#EXT-X-INDEPENDENT-SEGMENTS' in lines
    epoch, at, anchor, duration = 0, 0, None, None
    windows = []
    for line in lines[1:]:
        if line.startswith('#EXT-X-DISCONTINUITY-SEQUENCE:'):
            require(at == 0)
            epoch = int(line.split(':')[1])
        elif line == '#EXT-X-DISCONTINUITY':
            epoch += 1
            anchor = None
        elif line.startswith('#EXTINF:'):
            match = re.fullmatch(r'#EXTINF:(\d{1,6})(?:\.(\d{1,6}))?,.*', line)
            require(match and duration is None)
            duration = int(match[1])*1_000_000 + int((match[2] or '').ljust(6, '0'))
        elif line and not line.startswith('#'):
            require(duration and name(line).lower().endswith('.ts'))
            if independent or anchor is None:
                anchor = dict(from_segment=line, from_us=at, discontinuity=epoch)
            if at < end_ms * 1000 and at + duration > start_ms * 1000:
                if not windows or windows[-1]['discontinuity'] != epoch:
                    windows.append(dict(anchor, requested_us=max(at, start_ms*1000)))
            at += duration
            duration = None
        elif line.startswith('#EXT-X-'):
            require(line.split(':')[0] in {'#EXT-X-VERSION', '#EXT-X-INDEPENDENT-SEGMENTS',
                '#EXT-X-MEDIA-SEQUENCE', '#EXT-X-TARGETDURATION', '#EXT-X-PROGRAM-DATE-TIME',
                '#EXT-X-PLAYLIST-TYPE', '#EXT-X-ENDLIST'}, 'Use a simple unencrypted local TS media playlist.')
    require(windows and duration is None and at >= end_ms * 1000, 'Requested interval is outside the playlist.')
    return dict(independence_declared=independent, windows=windows, end_us=end_ms*1000)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True, dest='action')
    for action in ('save', 'restore'):
        cmd = commands.add_parser(action)
        cmd.add_argument('source')
        cmd.add_argument('destination')
        cmd.add_argument('--s3', action='store_true', help='Confirm access to an explicit s3://bucket/prefix')
        cmd.add_argument('--endpoint', help='Optional HTTPS origin for an S3-compatible provider')
        if action == 'restore':
            cmd.add_argument('--inventory-sha256')
        else:
            cmd.add_argument('--resumable', action='store_true', help='Verify and reuse matching MinIO/S3 files on retry')
    cmd = commands.add_parser('cue')
    cmd.add_argument('playlist')
    cmd.add_argument('start_ms', type=int)
    cmd.add_argument('end_ms', type=int)
    args = parser.parse_args()
    try:
        if args.action == 'save':
            result = save(args.source, store(args.destination, args.endpoint, args.s3), args.resumable)
        elif args.action == 'restore':
            result = restore(store(args.source, args.endpoint, args.s3), args.destination, args.inventory_sha256)
        else:
            result = cue(args.playlist, args.start_ms, args.end_ms)
        print(json.dumps(result))
    except TapeError as e:
        parser.exit(1, str(e)+'\n')
    except Exception:
        parser.exit(1, 'Tape operation failed. Check the new location, permissions and storage limits.\n')


if __name__ == '__main__':
    main()
