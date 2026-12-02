# Synthetic Reader static runtime fixture

履歴なしの初期候補です。合成feedだけを表示する静的UIサンプルで、実ニュース・本番サイト・本番データではありません。

## Local use

Run `python3 -m http.server 8000` from this directory and open `http://127.0.0.1:8000/`. The feed and site settings are local JSON. The fixture settings include three original synthetic avatar SVGs, an original synthetic SVG illustration, and a one-second synthetic WebM clip; it makes no asset or feed requests outside this directory.

## Browser regression

Run `node tests/browser-runtime.cjs` with Playwright 1.56.1 and its Chromium
installed, as in the fixture workflow. The test starts its own HTTP server on
a temporary port bound to 127.0.0.1, serves only allowlisted fixture files, and
blocks and fails on unexpected requests. Set `RUNTIME_SCREENSHOT_DIR` to keep
screenshots at a specific path. The server closes with the test.

## Scope

This snapshot has no deployment workflow, CMS connection, credentials, article ledger, real contact address, project logo, portrait, or third-party media. The demo illustration and video are generated synthetic assets. It has no software license. Public visibility and an open-source license are separate decisions; this candidate does not grant reuse permission.

Private review only. Do not publish or deploy this snapshot.
