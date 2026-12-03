"""Pull sitting MPs of both houses from sansad.in and pack their cut-out faces into one atlas per house,
with skin, hair and clothing colours read from each official photo.

Sharper portraits: the official photos are about 156 x 201 px, so where Wikidata links a member of the house to a
larger portrait on Wikimedia Commons, that one is used instead, provided a frontal face is found in it and it is
clearly sharper. Every face is cropped around a detected face (OpenCV), saved at 256 x 320 for close-ups
(data/faces/<id>.webp) and at 128 x 160 in the atlas the chamber uses. Commons photos carry a credit link.

Run:  python -I tools/build_data.py   (needs Pillow and opencv-python-headless; writes data/*.json, data/*-people.webp, data/faces/)
Only public fields are kept: no phone numbers, emails or addresses.
"""
import io, json, os, re, sys, threading, time, urllib.error, urllib.parse, urllib.request
import cv2
import numpy as np
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps, ImageStat

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data")
CACHE = os.environ.get("PHOTO_CACHE", os.path.join(ROOT, ".cache", "photos"))
CW, CH = 128, 160  # px per face cell in the atlas (4:5); 32 columns keep the atlas at 4096 px wide
SW, SH = 384, 480  # working size for finding the head in the official photo
COLS = 32
AW, AH = 64, 80  # px per cell in the atlas the 3D desk frames use; the card and screens load faces/<id>.webp
HW, HH = 256, 320  # px per close-up face
UA = {"User-Agent": "Mozilla/5.0 parliament-explorer"}
WIKI_UA = {"User-Agent": "parliament-explorer/1.0 (static site build script)"}
WIKI_POSITION = {"ls": "Q125498038", "rs": "Q17324844"}  # member of the 18th Lok Sabha, member of the Rajya Sabha
WIKI_LIST = {"ls": "List of members of the 18th Lok Sabha", "rs": "List of current members of the Rajya Sabha"}
LOCAL = threading.local()  # a CascadeClassifier is not thread-safe: one per worker thread
TITLES = {"shri", "smt", "dr", "ms", "kumari", "prof", "adv", "sri", "mr", "mrs", "km"}


def get(url, timeout=60, headers=UA):
    for attempt in range(8):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code != 429 or attempt == 7:
                raise
            time.sleep(int(e.headers.get("Retry-After") or 0) or 5 * (attempt + 1))  # rate limited: wait as asked, then try again


def lok_sabha():
    d = json.loads(get("https://sansad.in/api_ls/member?loksabha=18&page=1&size=700"))
    out = []
    for m in d["membersDtoList"]:
        if m.get("status") != "Sitting":
            continue
        out.append({
            "id": f"ls{m['mpsno']}",
            "name": f"{m['firstName']} {m['lastName']}".strip(),
            "title": (m.get("initial") or "").strip(),
            "party": (m.get("partySname") or "").strip(),
            "partyName": (m.get("partyFname") or "").strip(),
            "state": (m.get("stateName") or "").strip(),
            "seat": ((m.get("constName") or "").strip() + " " + (m.get("categoryCode") or "").strip()).strip(),
            "gender": m.get("gender") or "",
            "terms": m.get("noOfTerms") or 1,
            "photo": m.get("imageUrl") or "",
        })
    return out


def rajya_sabha():
    d = json.loads(get("https://sansad.in/api_rs/member/sitting-members?mpFlag=1&page=1&size=400&locale=en"))
    out = []
    for m in d["records"]:
        last, _, first = (m.get("name") or "").partition(",")
        first = first.strip()
        title = ""
        for t in ("Shri", "Smt.", "Smt", "Dr.", "Ms.", "Kumari", "Prof."):
            if first.startswith(t + " ") or first == t:
                title, first = t, first[len(t):].strip()
                break
        out.append({
            "id": f"rs{m['mpsno']}",
            "name": f"{first} {last.strip()}".strip(),
            "title": title,
            "party": (m.get("partyCode") or "").strip(),
            "partyName": (m.get("party") or "").strip(),
            "state": (m.get("state") or "").strip(),
            "seat": "",
            "gender": m.get("gender") or "",
            "terms": m.get("termCount") or 1,
            "term": (m.get("term") or "").strip(),
            "minister": bool(m.get("currentMinister")),
            "photo": m.get("imageUrl") or "",
        })
    return out


def name_key(name):
    """Name as a set of words, without titles and initials, for matching sansad.in names to Wikidata labels."""
    return frozenset(w for w in re.findall(r"[a-z]+", name.lower()) if len(w) > 1 and w not in TITLES)


def wiki_portraits(house):
    """{name key: (image url, credit page)} for members of the house with a portrait on Wikidata; ambiguous names dropped."""
    q = ("SELECT ?p ?pLabel ?img WHERE { ?p p:P39/ps:P39 wd:%s ; wdt:P18 ?img . "
         "SERVICE wikibase:label { bd:serviceParam wikibase:language \"en\". } }" % WIKI_POSITION[house])
    try:
        rows = json.loads(get("https://query.wikidata.org/sparql?format=json&query=" + urllib.parse.quote(q), 120, WIKI_UA))["results"]["bindings"]
    except Exception as e:  # Wikidata down: official photos only
        print("  wikidata unavailable:", e, file=sys.stderr)
        return {}
    found, seen = {}, {}
    for r in rows:
        k = name_key(r["pLabel"]["value"])
        if len(k) < 2:
            continue
        seen.setdefault(k, set()).add(r["p"]["value"])
        file = r["img"]["value"].rsplit("/", 1)[-1]
        found[k] = (r["img"]["value"].replace("http://", "https://") + "?width=800", "https://commons.wikimedia.org/wiki/File:" + file)
    found = {k: v for k, v in found.items() if len(seen[k]) == 1}
    # most members are linked from the house's member list on Wikipedia, with their article's lead portrait
    params = {"action": "query", "format": "json", "generator": "links", "titles": WIKI_LIST[house], "gplnamespace": 0, "gpllimit": "max",
              "prop": "pageimages", "piprop": "thumbnail|name", "pithumbsize": 800, "pilimit": "max", "redirects": 1}
    names = {}
    while True:
        try:
            d = json.loads(get("https://en.wikipedia.org/w/api.php?" + urllib.parse.urlencode(params), 60, WIKI_UA))
        except Exception as e:
            print("  wikipedia list unavailable:", e, file=sys.stderr)
            break
        for pg in d.get("query", {}).get("pages", {}).values():
            if "thumbnail" in pg and pg.get("pageimage", "").lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
                k = name_key(re.sub(r"\s*\(.*\)$", "", pg["title"]))  # "Name (politician)" -> Name
                if len(k) >= 2:
                    names.setdefault(k, []).append((pg["thumbnail"]["source"], "https://commons.wikimedia.org/wiki/File:" + urllib.parse.quote(pg["pageimage"])))
        if "continue" not in d:
            break
        params.update(d["continue"])
    for k, v in names.items():
        if len(v) == 1 and k not in found:
            found[k] = v[0]
    return found


IMAGE_HOSTS = {"sansad.in", "commons.wikimedia.org", "upload.wikimedia.org"}


def load(path, url, headers=UA):
    if not os.path.exists(path):
        p = urllib.parse.urlsplit(url)
        if p.scheme != "https" or p.hostname not in IMAGE_HOSTS or p.port:  # image URLs come from Wikidata/Wikipedia: fetch only known hosts
            raise ValueError(f"refusing image URL {url!r}")
        data = get(url, 60, headers)
        with open(path, "wb") as f:
            f.write(data)
    return ImageOps.exif_transpose(Image.open(path)).convert("RGB")


def find_face(im):
    """The largest frontal face (x, y, w, h), or None."""
    if not hasattr(LOCAL, "faces"):
        LOCAL.faces = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    gray = cv2.cvtColor(np.asarray(im), cv2.COLOR_RGB2GRAY)
    found = LOCAL.faces.detectMultiScale(gray, scaleFactor=1.08, minNeighbors=6, minSize=(max(36, im.width // 10),) * 2)
    return max(found, key=lambda f: f[2] * f[3]) if len(found) else None


def portrait(member, wiki):
    """Return (close-up face RGBA, info) or (None, {}). Prefers a sharper Commons portrait when one is found."""
    try:
        official = load(os.path.join(CACHE, member["id"] + ".img"), member["photo"])
    except Exception as e:
        print("  no photo:", member["name"], e, file=sys.stderr)
        official = None
    best, credit, alpha = official, "", None
    box = find_face(official) if official else None
    if official is not None:  # the studio backdrop of the official photo comes off cleanly
        alpha = cut_out(official.copy()).getchannel("A")
    hit = wiki.get(name_key(member["name"]))
    if hit:
        try:
            im = load(os.path.join(CACHE, member["id"] + ".wiki"), hit[0], WIKI_UA)
            wbox = find_face(im)
            if wbox is not None and wbox[2] >= 1.5 * (box[2] if box is not None else 60):
                best, box, credit, alpha = im, wbox, hit[1], None
        except Exception as e:
            print("  commons photo failed:", member["name"], e, file=sys.stderr)
    if best is None:
        return None, {}
    if box is None:  # no face found: the silhouette method on the official photo
        cell, info = face(cut_out(ImageOps.fit(best, (SW, SH), Image.LANCZOS, centering=(0.5, 0.0))), (HW, HH))
    else:
        cell, info = face_crop(best, box, alpha)
    if credit:
        info["credit"] = credit
    return cell, info


def face_crop(im, box, alpha=None):
    """Crop the head around a detected face: the face box runs brow to chin, the head is about 1.45 boxes tall
    and 1.25 wide. A soft oval keeps the face and drops the background, whatever it was."""
    x, y, w, h = (float(v) for v in box)
    W, H = im.size
    cx, top, chin, head_w = x + w / 2, y - 0.42 * h, y + 1.05 * h, 1.25 * w
    hh = chin - top
    ch = hh / 0.88
    cw = ch * HW / HH
    x0, y0 = cx - cw / 2, top - ch * 0.04
    cell = im.crop(tuple(int(round(v)) for v in (x0, y0, x0 + cw, y0 + ch))).resize((HW, HH), Image.LANCZOS)
    oval = Image.new("L", (HW, HH), 0)
    rx, ry, ox, oy = head_w / cw * HW / 2, hh / ch * HH / 2, HW / 2, (top + hh / 2 - y0) / ch * HH
    ImageDraw.Draw(oval).ellipse((ox - rx, oy - ry, ox + rx, oy + ry), fill=255)
    oval = oval.filter(ImageFilter.GaussianBlur(HW * 0.02))
    if alpha is not None:
        cut = alpha.crop(tuple(int(round(v)) for v in (x0, y0, x0 + cw, y0 + ch))).resize((HW, HH), Image.LANCZOS)
        oval = ImageChops.multiply(oval, cut)
    cell.putalpha(oval)
    rgb = im
    mask = Image.new("L", im.size, 255)
    info = sample_colours(rgb, mask, cx, top, hh, head_w, chin, W, H, cheeks=[(x + 0.27 * w, y + 0.62 * h), (x + 0.73 * w, y + 0.62 * h)], fw=w)
    info["fw"] = round(min(1.0, head_w / cw), 3)
    return cell, info


def sample_colours(rgb, alpha, cx, top, hh, head_w, chin, W, H, cheeks=None, fw=None):
    def colour(boxes, fallback):
        acc, n = [0, 0, 0], 0
        for (bx, by, bw, bh) in boxes:
            b = tuple(int(v) for v in (max(0, bx - bw / 2), max(0, by - bh / 2), min(W, bx + bw / 2), min(H, by + bh / 2)))
            if b[2] - b[0] < 2 or b[3] - b[1] < 2:
                continue
            st = ImageStat.Stat(rgb.crop(b), alpha.crop(b))
            if st.count[0] > 8:
                acc = [a + m * st.count[0] for a, m in zip(acc, st.mean)]
                n += st.count[0]
        return "#%02x%02x%02x" % tuple(round(a / n) for a in acc) if n else fallback
    size = fw or head_w
    cheeks = cheeks or [(cx - head_w * 0.2, top + hh * 0.62), (cx + head_w * 0.2, top + hh * 0.62)]
    info = {
        "skin": colour([(px, py, size * 0.08, size * 0.06) for px, py in cheeks], "#a57458"),
        "hair": colour([(cx, top + hh * 0.06, size * 0.15, hh * 0.03)], "#1c1714"),
    }
    # a sample that looks like skin, beard or hair is not clothing; the white kurta most members wear is the fallback
    rgb_of = lambda h: tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))
    far = lambda a, b: sum((x - y) ** 2 for x, y in zip(rgb_of(a), rgb_of(b))) ** 0.5 > 70
    def clothing(boxes, fallback):
        picks = [c for c in (colour([b], None) for b in boxes) if c and far(c, info["skin"]) and far(c, info["hair"])]
        return picks[0] if picks else fallback
    below = min(H - 2, chin + hh * 0.45)
    info["cloth"] = clothing([(cx, below, size * 0.3, hh * 0.08), (cx, H * 0.975, W * 0.14, H * 0.04)], "#eeeae2")
    info["sleeve"] = clothing([(cx - head_w * 1.0, min(H - 2, chin + hh * 0.7), size * 0.2, hh * 0.1), (cx + head_w * 1.0, min(H - 2, chin + hh * 0.7), size * 0.2, hh * 0.1)], info["cloth"])
    return info


def head_box(alpha):
    """Find top of head, chin, head width and centre from the cut-out mask.
    The official photos are tight head shots whose shirt often melts into the backdrop, so the chin is placed
    by head proportion (top to chin is about 1.2 times the width across the ears), not by finding the neck.
    shortcut: silhouette heuristic, not face detection; falls back to typical framing when the mask is unusable."""
    W, H = alpha.size
    rows = [alpha.crop((0, y, W, y + 1)).getbbox() for y in range(H)]
    width = lambda y: (rows[y][2] - rows[y][0]) if rows[y] else 0
    top = next((y for y in range(H) if width(y) > W * 0.08), None)
    if top is not None and top < H * 0.3:
        band = [y for y in range(top, min(int(H * 0.6), top + int(H * 0.45))) if rows[y]]  # above the forced shoulder shape
        head_w = max(width(y) for y in band)
        mid = band[len(band) // 3:]
        cx = sum((rows[y][0] + rows[y][2]) / 2 for y in mid) / len(mid)
        chin = min(H * 0.88, top + head_w * 1.2)
        if W * 0.3 < head_w < W * 0.9:
            return top, chin, head_w, cx
    return H * 0.08, H * 0.8, W * 0.66, W / 2


def face(im, size=(CW, CH)):
    W, H = im.size
    alpha = im.getchannel("A").point(lambda v: 255 if v > 128 else 0)
    top, chin, head_w, cx = head_box(alpha)
    hh = chin - top
    info = sample_colours(im.convert("RGB"), alpha, cx, top, hh, head_w, chin, W, H)
    ch = hh / 0.88  # the head fills 4% to 92% of the cell height, so the shader knows where top of head and chin are
    cw = ch * size[0] / size[1]
    x0, y0 = cx - cw / 2, top - ch * 0.04
    cell = im.crop(tuple(int(round(v)) for v in (x0, y0, x0 + cw, y0 + ch))).resize(size, Image.LANCZOS)
    info["fw"] = round(min(1.0, head_w / cw), 3)  # head width as a share of the cell width
    return cell, info


def cut_out(im):
    """Remove a plain studio backdrop by flood-filling it from the top and upper sides.
    shortcut: colour-key, not segmentation; a person whose clothes match the backdrop is saved
    only by the shoulder shape below. Upgrade to a segmentation model (rembg) for cleaner edges."""
    w, h = im.size
    key = (255, 0, 255)
    work = im.copy()
    seeds = [(x, 0) for x in range(0, w, 5)] + [(e, y) for y in range(0, int(h * 0.62), 5) for e in (0, w - 1)]
    for xy in seeds:
        if work.getpixel(xy) != key:
            ImageDraw.floodfill(work, xy, key, thresh=26)
    alpha = Image.eval(ImageChops.difference(work, Image.new("RGB", (w, h), key)).convert("L"), lambda d: 255 if d > 6 else 0)
    # shoulders and chest stay solid even when a white kurta meets a white wall
    shoulders = Image.new("L", (w, h), 0)
    ImageDraw.Draw(shoulders).polygon([(0, h), (0, h * 0.86), (w * 0.12, h * 0.76), (w * 0.3, h * 0.7), (w * 0.38, h * 0.64),
                                       (w * 0.62, h * 0.64), (w * 0.7, h * 0.7), (w * 0.88, h * 0.76), (w, h * 0.86), (w, h)], fill=255)
    alpha = ImageChops.lighter(alpha, shoulders).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(1.1))
    im.putalpha(alpha)
    return im


def safe(house, m):
    """API data is untrusted: the id becomes a file name and the photo URL ends up in the page."""
    if not re.fullmatch(house + r"\d{1,8}", m["id"]):
        raise ValueError(f"unexpected member id {m['id']!r}")
    p = urllib.parse.urlsplit(m["photo"])
    if m["photo"] and (p.scheme != "https" or p.hostname != "sansad.in"):
        print("  dropping off-site photo URL:", m["name"], file=sys.stderr)
        m["photo"] = ""
    return m


def build(house, members):
    members = [safe(house, m) for m in members]
    os.makedirs(CACHE, exist_ok=True)
    os.makedirs(os.path.join(OUT, "faces"), exist_ok=True)
    wiki = wiki_portraits(house)
    with ThreadPoolExecutor(3) as ex:  # a few at a time: Commons asks scripts to go gently
        cuts = list(ex.map(lambda m: portrait(m, wiki), members))
    n = len(members) + 1  # the last cell stays empty: anyone without a photo gets a plain head
    rows = (n + COLS - 1) // COLS
    atlas = Image.new("RGBA", (COLS * AW, rows * AH), (0, 0, 0, 0))
    blank = len(members)
    for i, (m, (c, info)) in enumerate(zip(members, cuts)):
        m["cell"] = i if c else blank
        m.update(info)
        if c:
            c.save(os.path.join(OUT, "faces", m["id"] + ".webp"), quality=88, method=6)
            atlas.paste(c.resize((AW, AH), Image.LANCZOS), ((i % COLS) * AW, (i // COLS) * AH))
    atlas.save(os.path.join(OUT, f"{house}-people.webp"), quality=80, method=6)
    with open(os.path.join(OUT, f"{house}.json"), "w", encoding="utf8") as f:
        json.dump({"cols": COLS, "rows": rows, "blank": blank, "members": members}, f, ensure_ascii=False, separators=(",", ":"))
    got = sum(1 for c, _ in cuts if c)
    sharp = sum(1 for _, info in cuts if info.get("credit"))
    print(f"{house}: {len(members)} members, {got} portraits, {sharp} from sharper Commons photos")
    assert len(members) > 200 and got > len(members) * 0.8, "too few members or photos, check the API"


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    build("ls", lok_sabha())
    build("rs", rajya_sabha())
