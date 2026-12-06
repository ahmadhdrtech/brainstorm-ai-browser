#!/usr/bin/env python3
"""Buat daftar & teks lisensi pihak ketiga untuk Brainstorm AI.

Menghasilkan:
  THIRD_PARTY_LICENSES.md   tabel ringkas (untuk repo)
  THIRD_PARTY_LICENSES.txt  teks lisensi lengkap (ikut dipasang bersama app, lihat tauri.conf.json)

Sumber: `cargo metadata` untuk target Windows x64 dan paket npm produksi (`npm ls --omit=dev`).
Jalankan dari root repo setelah `npm ci` dan `cargo fetch --target x86_64-pc-windows-msvc`:
  python scripts/gen-licenses.py
"""
import glob
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGET = "x86_64-pc-windows-msvc"
LICENSE_GLOBS = ["LICEN[CS]E*", "licen[cs]e*", "COPYING*", "UNLICENSE", "NOTICE*"]

MIT_TEMPLATE = """Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE."""

BSD3_TEMPLATE = """Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE."""


def read(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read().strip()


def license_files(directory):
    found = []
    for pat in LICENSE_GLOBS:
        for p in sorted(glob.glob(os.path.join(directory, pat))):
            if os.path.isfile(p) and p not in found and os.path.getsize(p) < 200_000:
                found.append(p)
    return found


def spdx_ids(expr):
    return {t for t in re.findall(r"[A-Za-z0-9.\-+]+", expr or "") if t not in ("OR", "AND", "WITH")}


def rust_packages():
    out = subprocess.run(
        ["cargo", "metadata", "--format-version", "1", "--filter-platform", TARGET, "--manifest-path", os.path.join(ROOT, "src-tauri", "Cargo.toml")],
        check=True,
        capture_output=True,
        encoding="utf-8",
    ).stdout
    meta = json.loads(out)
    ids = {n["id"] for n in meta["resolve"]["nodes"]}
    members = set(meta["workspace_members"])
    pkgs = []
    for p in meta["packages"]:
        if p["id"] not in ids or p["id"] in members:
            continue
        repo = p.get("repository") or p.get("homepage") or f"https://crates.io/crates/{p['name']}"
        pkgs.append({"name": p["name"], "version": p["version"], "license": p.get("license") or "lihat repo", "url": repo,
                     "dir": os.path.dirname(p["manifest_path"])})
    return sorted(pkgs, key=lambda x: (x["name"], x["version"]))


def npm_packages():
    out = subprocess.run(["npm", "ls", "--omit=dev", "--all", "--json"], cwd=ROOT, capture_output=True, encoding="utf-8", shell=os.name == "nt").stdout
    tree = json.loads(out or "{}")
    seen = {}

    def walk(deps):
        for name, info in (deps or {}).items():
            key = (name, info.get("version", ""))
            if key in seen:
                continue
            d = os.path.join(ROOT, "node_modules", *name.split("/"))
            pj = {}
            if os.path.exists(os.path.join(d, "package.json")):
                pj = json.load(open(os.path.join(d, "package.json"), encoding="utf-8"))
            lic = pj.get("license")
            if isinstance(lic, dict):
                lic = lic.get("type")
            repo = pj.get("repository")
            if isinstance(repo, dict):
                repo = repo.get("url")
            seen[key] = {"name": name, "version": info.get("version", ""), "license": lic or "lihat repo",
                         "url": (repo or pj.get("homepage") or f"https://www.npmjs.com/package/{name}").replace("git+", ""), "dir": d}
            walk(info.get("dependencies"))

    walk(tree.get("dependencies"))
    return sorted(seen.values(), key=lambda x: x["name"])


def main():
    rust = rust_packages()
    npm = npm_packages()
    # Teks kanonik per SPDX id, diambil dari paket lain yang menyertakan file lisensinya.
    canonical = {"MIT": MIT_TEMPLATE, "BSD-3-Clause": BSD3_TEMPLATE}
    for p in rust + npm:
        files = license_files(p["dir"])
        p["files"] = files
        for f in files:
            base = os.path.basename(f).upper()
            for spdx in spdx_ids(p["license"]):
                if spdx.upper().replace("-2.0", "") in base and spdx not in canonical:
                    canonical[spdx] = read(f)
            if len(spdx_ids(p["license"])) == 1 and base in ("LICENSE", "LICENSE.MD", "LICENSE.TXT", "COPYING"):
                canonical.setdefault(next(iter(spdx_ids(p["license"]))), read(f))

    # ---- .md ringkas
    md = [
        "# Lisensi pihak ketiga",
        "",
        "Brainstorm AI (GPL-3.0-or-later) memakai pustaka open source berikut. Semua lisensinya kompatibel dengan GPL-3.0.",
        "",
        "Teks lisensi lengkap ada di `THIRD_PARTY_LICENSES.txt`, yang juga ikut terpasang bersama app (Pengaturan → Tentang → Lisensi pihak ketiga).",
        "",
        f"Dibuat otomatis oleh `scripts/gen-licenses.py` dari `Cargo.lock` (target Windows x64) dan `package-lock.json`. Jalankan ulang setiap kali dependensi berubah.",
        "",
        "Komponen sistem yang **tidak** dibundel: Microsoft Edge WebView2 Runtime (milik Microsoft, sudah terpasang di Windows).",
        "",
        f"## Frontend (npm, {len(npm)} paket)",
        "",
        "| Paket | Versi | Lisensi | Sumber |",
        "|---|---|---|---|",
        *[f"| {p['name']} | {p['version']} | {p['license']} | {p['url']} |" for p in npm],
        "",
        f"## Backend (Rust crates, {len(rust)} paket)",
        "",
        "| Crate | Versi | Lisensi | Sumber |",
        "|---|---|---|---|",
        *[f"| {p['name']} | {p['version']} | {p['license']} | {p['url']} |" for p in rust],
        "",
    ]
    with open(os.path.join(ROOT, "THIRD_PARTY_LICENSES.md"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(md))

    # ---- .txt lengkap
    # Banyak crate memakai teks lisensi yang persis sama (misalnya Apache-2.0). Teks yang muncul
    # lebih dari sekali ditulis sekali di bagian "Teks lisensi bersama" lalu dirujuk.
    norm = lambda t: re.sub(r"\s+", " ", t).strip()
    counts = {}
    for p in rust + npm:
        for f in p["files"]:
            k = norm(read(f))
            counts[k] = counts.get(k, 0) + 1
    shared = {}
    for p in rust + npm:
        for f in p["files"]:
            t = read(f)
            k = norm(t)
            if counts[k] > 1 and k not in shared:
                shared[k] = (f"T{len(shared) + 1}", t)
    sep = "=" * 78
    txt = [
        "BRAINSTORM AI - LISENSI PIHAK KETIGA / THIRD-PARTY LICENSES",
        "",
        "Brainstorm AI dirilis di bawah GNU General Public License v3.0 atau yang lebih baru.",
        "Kode sumber: https://github.com/ahmadhdrtech/brainstorm-ai-browser",
        "",
        "App ini menyertakan komponen open source berikut beserta teks lisensinya.",
        "",
    ]
    missing = []
    for group, pkgs in (("NPM", npm), ("RUST", rust)):
        for p in pkgs:
            txt += [sep, f"{p['name']} {p['version']} ({group})", f"Lisensi: {p['license']}", f"Sumber: {p['url']}", sep, ""]
            if p["files"]:
                for f in p["files"]:
                    t = read(f)
                    ref = shared.get(norm(t))
                    if ref:
                        txt += [f"--- {os.path.basename(f)}: teks sama dengan [{ref[0]}] di bagian TEKS LISENSI BERSAMA ---", ""]
                    else:
                        txt += [f"--- {os.path.basename(f)} ---", t, ""]
            else:
                texts = [(s, canonical[s]) for s in sorted(spdx_ids(p["license"])) if s in canonical]
                if texts:
                    txt.append("(Paket ini tidak menyertakan file lisensi; berikut teks standar lisensinya.)")
                    for s, t in texts:
                        txt += [f"--- {s} ---", t, ""]
                else:
                    missing.append(f"{p['name']} {p['version']} ({p['license']})")
                    txt += ["(Teks lisensi tidak ditemukan di paket; lihat sumber di atas.)", ""]
    txt += [sep, "TEKS LISENSI BERSAMA", sep, ""]
    for label, t in shared.values():
        txt += [f"[{label}]", t, ""]
    with open(os.path.join(ROOT, "THIRD_PARTY_LICENSES.txt"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(txt) + "\n")
    print(f"npm: {len(npm)} paket, rust: {len(rust)} paket, tanpa teks: {len(missing)}")
    for m in missing:
        print("  -", m, file=sys.stderr)


if __name__ == "__main__":
    main()
