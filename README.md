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

## LAB-002 morning promotion research

The synthetic-only comparison exhibit is available at
`http://127.0.0.1:8000/labs/lab-002-morning-promo.html` when served locally.
It compares cover, equal headline list, and hybrid packages for 5, 7, and 10
fictional stories. The browser Canvas creates local PNG previews and downloads;
no generated image is written into this repository. The comment field accepts
an editor-authored line and the preview includes the complete selected headline
list and a read-the-edition prompt. This LAB page is separate from the reader,
and does not fetch real editions or connect to publishing, a CMS, or an account.
All stories, editor voices, and artwork stand-ins are synthetic.
The intermediate package is the human-selected LAB-002 adoption: its short
editorial comment opens the caption, followed by the lead story, issue count,
and read prompt. The card keeps four additional headlines visible and signals
any remaining stories; the full issue list stays available in the exhibit.
This records a LAB design choice only and does not connect production paths.

## Scope

This snapshot has no deployment workflow, CMS connection, credentials, article ledger, real contact address, project logo, portrait, or third-party media. The demo illustration and video are generated synthetic assets. It has no software license. Public visibility and an open-source license are separate decisions; this candidate does not grant reuse permission.

Private review only. Do not publish or deploy this snapshot.
