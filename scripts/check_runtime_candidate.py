import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXPECTED = {
    "README.md", "about.html", "index.html", "SHA256SUMS", "assets/app.js",
    "assets/styles.css", "assets/synthetic-artwork.svg", "assets/synthetic-video.webm",
    "assets/synthetic-avatar-a.svg", "assets/synthetic-avatar-b.svg", "assets/synthetic-avatar-c.svg",
    "data/feed.json", "data/site-config.json", "scripts/check_runtime_candidate.py",
    "tests/browser-runtime.cjs", ".github/workflows/runtime-fixture-ci.yml",
    "docs/lab-002-morning-promo-design.md",
    "docs/lab-002-research-results.md",
    "docs/superpowers/plans/2026-12-04-lab-002-morning-promo-package.md",
    "data/lab-002-morning.json", "labs/lab-002-morning-promo.html",
    "labs/lab-002-morning-promo.css", "labs/lab-002-morning-promo.js",
    "tests/lab-002-browser.cjs",
}

def fail(message):
    raise SystemExit(f"FAIL: {message}")

files = {p.relative_to(ROOT).as_posix() for p in ROOT.rglob("*") if p.is_file() and ".git" not in p.parts}
if files != EXPECTED:
    fail(f"file set differs: missing={sorted(EXPECTED-files)} extra={sorted(files-EXPECTED)}")
if any(p.is_symlink() for p in ROOT.rglob("*")):
    fail("symlink present")
if any(p.suffix.lower() in {".woff", ".woff2", ".ttf", ".otf", ".png", ".jpg", ".jpeg", ".zip"} for p in ROOT.rglob("*")):
    fail("unapproved binary/third-party asset present")

feed = json.loads((ROOT / "data/feed.json").read_text(encoding="utf-8"))
config = json.loads((ROOT / "data/site-config.json").read_text(encoding="utf-8"))
lab_feed = json.loads((ROOT / "data/lab-002-morning.json").read_text(encoding="utf-8"))
if feed.get("is_sample") is not True or feed.get("publication_state") != "demo" or feed.get("writers") is not None:
    fail("feed is not synthetic or still embeds site-person settings")
if config.get("video", {}).get("mode") != "mock" or len(config.get("writers", [])) != 3:
    fail("fixture site config is not isolated or synthetic")
if any(not w.get("portrait") for w in config["writers"]) or "writerAvatar" not in (ROOT / "assets/app.js").read_text(encoding="utf-8"):
    fail("writer portrait configuration is not separated from the renderer")
if len(feed.get("articles", [])) != 3 or any(a.get("sources") or a.get("quotes") for a in feed["articles"]):
    fail("fixture contains real-source fields or unexpected article count")
lab_articles = lab_feed.get("articles", [])
if len(lab_articles) != 10 or len({a.get("id") for a in lab_articles}) != 10:
    fail("LAB-002 fixture must contain ten uniquely identified synthetic stories")
if "架空" not in lab_feed.get("data_notice", "") or sum(not a.get("artwork") for a in lab_articles) < 2:
    fail("LAB-002 fixture needs a synthetic data notice and missing-art cases")
if max((len(a.get("title", "")) for a in lab_articles), default=0) < 60:
    fail("LAB-002 fixture needs a long headline case")
if any(a.get("artwork") not in {"", "geometric"} for a in lab_articles):
    fail("LAB-002 fixture contains an unapproved artwork source")
for article in feed["articles"]:
    media = article.get("media")
    if media and (not media.startswith("./assets/") or not (ROOT / media[2:]).is_file()):
        fail(f"nonlocal media path: {media}")
if not (ROOT / config["video"]["source"][2:]).is_file() or not (ROOT / config["video"]["poster"][2:]).is_file():
    fail("synthetic video mock assets missing")
for writer in config["writers"]:
    if not writer["portrait"].startswith("./assets/") or not (ROOT / writer["portrait"][2:]).is_file():
        fail("synthetic writer portrait missing or not local")

text_files = [p for p in ROOT.rglob("*") if p.is_file() and p != Path(__file__) and p.suffix.lower() in {".md", ".html", ".js", ".css", ".json", ".py", ".yml"}]
all_text = "\n".join(p.read_text(encoding="utf-8") for p in text_files)
for pattern in [
    r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b",
    r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----",
    r"gh[pousr]_[A-Za-z0-9]{20,}", r"github[_]pat_[A-Za-z0-9_]{20,}",
    r"AKIA[0-9A-Z]{16}", r"(?:API[_-]?KEY|ACCESS[_-]?TOKEN|CLIENT[_-]?SECRET)\s*[:=]\s*[^\s,]+",
]:
    if re.search(pattern, all_text, re.IGNORECASE):
        fail(f"sensitive identity/credential pattern matched: {pattern}")
if re.search(r"https?://(?!(?:www\.youtube-nocookie\.com|www\.youtube\.com|127\.0\.0\.1|localhost|www\.w3\.org))[^\s\"')]+", all_text, re.I):
    fail("non-fixture external URL found")
if (ROOT / "LICENSE").exists() or (ROOT / "LICENSE.md").exists():
    fail("unapproved license notice present")

lines = (ROOT / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
listed = {}
for line in lines:
    digest, name = line.split("  ", 1)
    if name in listed:
        fail(f"duplicate checksum path: {name}")
    listed[name] = digest
expected_checks = files - {"SHA256SUMS"}
if set(listed) != expected_checks:
    fail(f"checksum file set differs: missing={sorted(expected_checks-set(listed))} extra={sorted(set(listed)-expected_checks)}")
for name, digest in listed.items():
    actual = hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
    if actual != digest:
        fail(f"checksum mismatch: {name}")
print(f"PASS {len(files)} candidate files; synthetic content, local assets, no license, safety patterns, and SHA-256 verified")
