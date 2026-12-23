"""Apply the gallery skin to an existing copy of the public synthetic library."""
import hashlib
from pathlib import Path
import sys
here=Path(__file__).resolve().parent
root=Path(sys.argv[1])
def asset(name,data=None):
    path=root/'assets'/name
    if data is not None:
        path.write_bytes(data)
    return 'assets/'+name+'?v='+hashlib.sha256(path.read_bytes()).hexdigest()[:12]
html=(here/'index.html').read_text()
for name in ['inspect.js','inspect.css','tapes.js']:
    html=html.replace('assets/'+name,asset(name,None if name=='tapes.js' else (here/name).read_bytes()))
(root/'index.html').write_text(html)
