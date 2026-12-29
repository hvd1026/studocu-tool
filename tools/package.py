"""Package the Chrome sidebar extension."""
import json
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
output = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / 'Downloads'
output.mkdir(exist_ok=True, parents=True)
files = ['manifest.json', 'sidebar.html', 'sidebar.css', 'sidebar.js', 'download.js',
         'scribd.js', 'background.js', 'print.js']
manifest = json.loads((root / 'manifest.json').read_text())
filename = output / f"studocu-sidebar-{manifest['version']}.zip"
with ZipFile(filename, 'w', ZIP_DEFLATED) as archive:
    for file in files + list(manifest['icons'].values()):
        archive.write(root / file, file)
print(filename)
