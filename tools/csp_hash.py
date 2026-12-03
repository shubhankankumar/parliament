"""Check that the CSP in _headers allows the inline importmap in index.html. Run: python -I tools/csp_hash.py"""
import base64, hashlib, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
html = open(os.path.join(ROOT, "index.html"), "rb").read().decode().replace("\r\n", "\n")  # served with LF (.gitattributes)
want = "sha256-" + base64.b64encode(hashlib.sha256(re.search(r'<script type="importmap">(.*?)</script>', html, re.S).group(1).encode()).digest()).decode()
ok = f"'{want}'" in open(os.path.join(ROOT, "_headers"), encoding="utf8").read()
print(want, "OK" if ok else "MISSING from _headers")
sys.exit(0 if ok else 1)
