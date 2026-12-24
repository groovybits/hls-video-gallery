# SPDX-License-Identifier: MIT
"""Generated fixtures and an in-memory S3 API double. No credentials or services."""
import importlib.util
import io
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'tools/tape-archive/storage.py'
spec = importlib.util.spec_from_file_location('storage', SCRIPT)
storage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage)


class MemoryBucket:
    def __init__(self):
        self.items = {}

    def put_object(self, *, Bucket, Key, Body, IfNoneMatch):
        assert Bucket == 'lab' and IfNoneMatch == '*'
        if Key in self.items:
            raise FileExistsError
        self.items[Key] = Body.read()

    def get_object(self, *, Bucket, Key):
        assert Bucket == 'lab'
        return {'Body': io.BytesIO(self.items[Key])}


class StorageTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root/'verified'
        self.tape = self.root/'tape'
        self.tape.mkdir()
        self.client = MemoryBucket()
        self.store = storage.Bucket(self.client, 'lab', 'tape')
        self.local = storage.Local(self.root/'archive')
        self.playlist = self.tape/'media.m3u8'
        self.playlist.write_text('#EXTM3U\n#EXT-X-DISCONTINUITY-SEQUENCE:7\n'
                                 '#EXTINF:1,\na.ts\n#EXTINF:1,\nb.ts\n'
                                 '#EXT-X-DISCONTINUITY\n#EXTINF:1,\nc.ts\n')
        for index, segment in enumerate(['a.ts', 'b.ts', 'c.ts']):
            (self.tape/segment).write_bytes(b'\x47'+bytes([index])*187)
        (self.tape/'reports').mkdir()
        (self.tape/'reports'/'events.json').write_text('{"t_us":123456,"clock":90000}')

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg required')
    def test_original_timestamps(self):
        raw = self.root/'Live sample.ts'
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=s=160x96:r=25:d=1', '-c:v', 'mpeg2video', '-threads', '1',
                        '-g', '8', '-f', 'mpegts', str(raw)], check=True, timeout=15)

        def clocks(path):
            data = subprocess.check_output(['ffprobe', '-v', 'error', '-f', 'mpegts', '-show_entries',
                'packet=pts,dts,duration,flags', '-of', 'json', str(path)], timeout=10)
            return json.loads(data)['packets']

        receipt = storage.save(raw, self.local)
        storage.restore(self.local, self.out, receipt['inventory_sha256'])
        copy = self.out/raw.name
        self.assertEqual(raw.read_bytes(), copy.read_bytes())
        times = clocks(raw)
        self.assertEqual(len(times), 25)
        self.assertEqual(clocks(copy), times)
        self.assertEqual(copy.stat().st_mode & 0o777, 0o600)

    def test_remote_contract_and_timing(self):
        receipt = storage.save(self.tape, self.store)
        self.assertEqual(list(self.client.items)[-1], 'tape/inventory.json')
        self.assertEqual(receipt['files'], 5)
        storage.restore(self.store, self.out, receipt['inventory_sha256'])
        for member in self.tape.rglob('*'):
            if member.is_file():
                self.assertEqual(member.read_bytes(), (self.out/member.relative_to(self.tape)).read_bytes())
        plan = storage.cue(self.out/'media.m3u8', 1250, 2250)
        self.assertFalse(plan['independence_declared'])
        self.assertEqual([w['from_segment'] for w in plan['windows']], ['a.ts', 'c.ts'])
        self.assertEqual([w['discontinuity'] for w in plan['windows']], [7, 8])
        self.playlist.write_text(self.playlist.read_text().replace('#EXTM3U', '#EXTM3U\n#EXT-X-INDEPENDENT-SEGMENTS'))
        plan = storage.cue(self.playlist, 1250, 2250)
        self.assertTrue(plan['independence_declared'])
        self.assertEqual(plan['windows'][0]['from_segment'], 'b.ts')
        self.assertEqual(plan['windows'][0]['from_us'], 1000000)
        self.assertEqual(plan['windows'][0]['requested_us'], 1250000)
        with self.assertRaises(FileExistsError):
            storage.save(self.tape, self.store)

    def test_wrong_pin_corrupt_missing_or_malicious_member(self):
        storage.save(self.tape, self.store)
        with self.assertRaises(storage.TapeError):
            storage.restore(self.store, self.out, '0'*64)
        items = self.client.items
        items['tape/member-0001'] = b'x'*188
        with self.assertRaises(storage.TapeError):
            storage.restore(self.store, self.out)
        self.assertFalse(self.out.exists())
        doc = json.loads(items['tape/inventory.json'])
        doc['members'][0]['path'] = '../escaped'
        items['tape/inventory.json'] = json.dumps(doc).encode()
        with self.assertRaises(storage.TapeError):
            storage.restore(self.store, self.out)
        self.assertFalse((self.root/'escaped').exists())
        self.assertFalse(self.out.exists())
        del items['tape/inventory.json']
        with self.assertRaises(KeyError):
            storage.restore(self.store, self.out)

    def test_no_overwrite_or_implicit_network(self):
        for uri, options in [('s3://lab/tape', {}), ('https://example.invalid', {}),
                             ('s3://lab/a/../b', {'s3': True}),
                             ('s3://lab/tape', {'s3': True, 'endpoint': 'https://secret@host'}),
                             ('s3://lab/tape', {'s3': True, 'endpoint': 'http://host'})]:
            with self.assertRaises(storage.TapeError):
                storage.store(uri, **options)
        self.assertIsInstance(storage.store(str(self.root/'local')), storage.Local)
        storage.save(self.tape, self.local)
        self.out.mkdir()
        with self.assertRaises(storage.TapeError):
            storage.restore(self.local, self.out)
        (self.tape/'link').symlink_to(self.root)
        with self.assertRaises(storage.TapeError):
            storage.save(self.tape, self.store)
        self.assertFalse(self.client.items)

    def test_interrupted_save_has_no_inventory(self):
        self.client.items['tape/member-0002'] = b'old'
        with self.assertRaises(FileExistsError):
            storage.save(self.tape, self.store)
        self.assertNotIn('tape/inventory.json', self.client.items)
        self.assertEqual(self.client.items['tape/member-0002'], b'old')


if __name__ == '__main__':
    unittest.main()
