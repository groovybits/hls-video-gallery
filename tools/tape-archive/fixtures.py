"""Fetch just the three fixed, public HLS fixtures. Never accepts a network address."""
import hashlib
import re
import sys
import urllib.request
from pathlib import Path

def fetch(out):
    names = {f'media/{clip}/{name}' for clip in ('alpine','current','orbit')
             for name in ['master.m3u8','180p.m3u8','360p.m3u8'] +
             [f'{h}p-{i:02}.ts' for h in (180,360) for i in range(4)]}
    files = {}
    for line in Path(__file__).with_name('inputs.sha256').read_text().splitlines():
        digest, name = line.split()
        if name not in names or not re.fullmatch('[0-9a-f]{64}',digest):
            raise ValueError('Unknown file')
        files[name] = digest
    if set(files)!=names:
        raise ValueError('Missing fixture hashes')
    out.mkdir()
    class Direct(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args):
            return None
    client = urllib.request.build_opener(Direct)
    for name, digest in files.items():
        with client.open('https://ensomnia.net/hls-video-gallery/'+name,timeout=20) as r:
            data=r.read(8*1024*1024)
        if hashlib.sha256(data).hexdigest()!=digest:
            raise ValueError('Changed fixture '+name)
        file = out/name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(data)

if __name__ == '__main__':
    fetch(Path(sys.argv[1]))
