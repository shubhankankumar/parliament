"""Slim a GLB: images no used material needs become a 1x1 PNG, the rest are resized and re-encoded as JPEG.
Usage: python -I slim_glb.py in.glb out.glb MAXSIZE 'MatA:base,normal;MatB:base' """
import io, json, struct, sys
from PIL import Image

src, dst, maxsize, keep = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
b = open(src, 'rb').read()
jlen = struct.unpack('<I', b[12:16])[0]
j = json.loads(b[20:20 + jlen])
bin_start = 20 + jlen + 8
binb = b[bin_start:bin_start + struct.unpack('<I', b[20 + jlen:24 + jlen])[0]]

want = {}  # image index -> 'base' | 'normal'
for spec in keep.split(';'):
    name, kinds = spec.split(':')
    mat = next(m for m in j['materials'] if m['name'] == name)
    for kind in kinds.split(','):
        ref = mat['pbrMetallicRoughness'].get('baseColorTexture') if kind == 'base' else mat.get('normalTexture')
        if ref is not None:
            want[j['textures'][ref['index']]['source']] = kind

tiny = io.BytesIO(); Image.new('RGB', (1, 1), (128, 128, 255)).save(tiny, 'PNG'); tiny = tiny.getvalue()
new_view = {}
# animations are never played (members are posed bone by bone): drop them, and empty the views only they used
anim_views = set()
for an in j.pop('animations', []):
    for smp in an['samplers']:
        for acc in (smp['input'], smp['output']):
            anim_views.add(j['accessors'][acc]['bufferView'])
for v in anim_views: new_view[v] = bytes(4)
for k, im in enumerate(j['images']):
    bv = j['bufferViews'][im['bufferView']]
    data = binb[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']]
    if k not in want:
        new_view[im['bufferView']] = tiny; im['mimeType'] = 'image/png'; continue
    img = Image.open(io.BytesIO(data)).convert('RGB')
    img.thumbnail((maxsize, maxsize), Image.LANCZOS)
    out = io.BytesIO(); img.save(out, 'JPEG', quality=84 if want[k] == 'base' else 90, optimize=True)
    new_view[im['bufferView']] = out.getvalue(); im['mimeType'] = 'image/jpeg'

parts, off = [], 0
for i, bv in enumerate(j['bufferViews']):
    data = new_view.get(i, binb[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']])
    pad = (-off) % 4
    parts.append(b'\0' * pad); off += pad
    bv['byteOffset'] = off; bv['byteLength'] = len(data)
    parts.append(data); off += len(data)
newbin = b''.join(parts); newbin += b'\0' * ((-len(newbin)) % 4)
j['buffers'][0]['byteLength'] = len(newbin)
js = json.dumps(j, separators=(',', ':')).encode(); js += b' ' * ((-len(js)) % 4)
glb = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(newbin)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(newbin), 0x004E4942) + newbin
open(dst, 'wb').write(glb)
print(dst, len(b) // 1024, 'KB ->', len(glb) // 1024, 'KB; kept', sorted(want.items()))
