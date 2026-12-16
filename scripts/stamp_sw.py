#!/usr/bin/env python3
"""Put a fresh version into web/sw.js so installed copies update.
Run before each release:  python scripts/stamp_sw.py
The version is a hash of every app file except the word lists (web/data/) and sw.js itself."""
import hashlib, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
h = hashlib.sha1()
for dp, dn, fns in os.walk(WEB):
    dn[:] = sorted(d for d in dn if d != "data")
    for fn in sorted(fns):
        if fn == "sw.js":
            continue
        path = os.path.join(dp, fn)
        h.update(os.path.relpath(path, WEB).encode())
        with open(path, "rb") as f:
            h.update(f.read())
version = h.hexdigest()[:10]
p = os.path.join(WEB, "sw.js")
s = open(p, encoding="utf-8").read()
s = re.sub(r'const VERSION = "[^"]*";', f'const VERSION = "{version}";', s)
open(p, "w", encoding="utf-8").write(s)
print("sw.js version", version)
