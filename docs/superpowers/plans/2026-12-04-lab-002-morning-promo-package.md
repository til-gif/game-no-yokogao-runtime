# LAB-002 Morning Promotion Package Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a synthetic-only, browser-native comparison exhibit that generates three complete morning-edition social-post packages as Canvas PNGs and previews them at smartphone timeline size.

**Architecture:** Add an isolated LAB page and a local 10-story synthetic edition fixture, leaving the reader runtime entry point untouched. A focused Canvas module normalizes the selected 5/7/10 stories, lays out one of three templates, incorporates a human-supplied synthetic editor comment into the post copy, and produces PNG blobs plus render metrics. The existing closed-world candidate checker and browser test are extended only for these declared synthetic files.

**Tech Stack:** Existing static HTML/CSS/JavaScript, Canvas 2D API, local JSON, existing Playwright 1.56.1/Chromium browser test; no new dependency.

**Spec:** `docs/lab-002-morning-promo-design.md`

## Global Constraints

- Base the branch on STABLE `962550cc4903e4762e792d36979072a478faaa15`.
- Store only generic code and synthetic data/assets in the public LAB branch.
- Do not modify STABLE, production CMS, official ledger, Cloudflare, scheduled tasks, Buffer, or X publishing.
- Generate 1200 × 1500 pixel cards and preview at approximately 350 CSS pixels wide.
- Keep every generated card local to the browser; do not commit binary PNG/JPEG assets or fetch external resources.
- Human design selection remains pending after the exhibit is delivered.

## Review Focus

- **No illustration:** every template renders labeled original geometric fallback art without broken/empty image space; browser coverage asserts this for the 5/7/10 scenarios.
- **Long Japanese title:** wrapping and bounded line count preserve the story index and prevent card or mobile horizontal overflow; browser coverage measures canvas bounds and page scroll width.
- **Ten stories:** all titles remain in the image and package index, with no story silently dropped; browser coverage checks IDs and rendered count.
- **Comment text:** empty, long, and markup-like input is safely handled as text, trimmed or bounded visibly, and cannot inject DOM; browser coverage checks the post copy and DOM.
- **Unsupported image encoding or Canvas export:** failed export disables only that card's download and reports a local generation error without touching article publication; browser coverage exercises normal PNG output and a forced export failure.

---

### Task 1: Synthetic morning edition and browser acceptance contract

**Files:**
- Create: `data/lab-002-morning.json`
- Create: `tests/lab-002-browser.cjs`
- Modify: `tests/browser-runtime.cjs`
- Modify: `.github/workflows/runtime-fixture-ci.yml`

**Interfaces:**
- Fixture: `{edition_date, edition_label, articles:[{id,title,dek,artwork,lead}]}` with 10 wholly synthetic entries, mixed `artwork` availability, and one long title.
- Browser API expected from `labs/lab-002-morning-promo.js`: `window.LabMorningPromo.normalizeEdition`, `renderCard`, `buildPostText`, and `TEMPLATES`.
- Each render result: `{blob, elapsedMs, pngBytes, includedCount, fallbackCount}`.

- [ ] **Step 1: Write browser acceptance assertions** for the three templates, every article ID at counts 5/7/10, voice/comment inclusion, PNG signature/dimensions, missing-art fallback, long-title overflow, escaping, render metrics, and blocked external requests.
- [ ] **Step 2: Run the LAB browser test against the absent page** and confirm it fails because the expected gallery/API does not exist, rather than because of browser setup.
- [ ] **Step 3: Add the synthetic 10-article fixture** with dates and names clearly marked synthetic; do not use real URLs, logos, portraits, or game art.
- [ ] **Step 4: Run JSON/synthetic safety assertions** and confirm schema, 10 IDs, mixed illustration availability, and long-title fixture.

### Task 2: Canvas renderer and three post packages

**Files:**
- Create: `labs/lab-002-morning-promo.html`
- Create: `labs/lab-002-morning-promo.css`
- Create: `labs/lab-002-morning-promo.js`
- Test: `tests/lab-002-browser.cjs`

**Interfaces:**
- `normalizeEdition(rawEdition, count) -> Edition` takes a local fixture and returns the first 5, 7, or 10 stories plus date and label.
- `buildPostText(edition, voice, comment) -> {text, headlineList, cta}` builds one caption/package without contacting a platform.
- `renderCard(canvas, templateId, edition, voice, comment) -> Promise<RenderResult>` paints a 1200×1500 Canvas and returns a PNG blob and timing/byte/count metrics.
- Template IDs: `cover`, `list`, `hybrid`.

- [ ] **Step 1: Implement the renderer with three visually distinct layouts** sharing date, edition label, all included titles, synthetic visual language, CTA, and bounded title wrapping.
- [ ] **Step 2: Add the responsive comparison exhibit** with a 5/7/10 selector, template comparisons, fictional editor voice selector, human comment input, included-story lists, post text, image preview, PNG download, and local generation metrics.
- [ ] **Step 3: Wire the acceptance test to the local JSON and run it**; adjust only the generator and LAB page until all stated assertions pass.
- [ ] **Step 4: Verify the phone preview at 390×844 and desktop comparison at 1440×1000**; save browser screenshots/cards to the test artifact directory, never to the repository.

### Task 3: Closed-world candidate checks and documentation

**Files:**
- Modify: `scripts/check_runtime_candidate.py`
- Modify: `tests/browser-runtime.cjs`
- Modify: `.github/workflows/runtime-fixture-ci.yml`
- Modify: `README.md`
- Modify: `SHA256SUMS`

- [ ] **Step 1: Extend the checker allowlist with only the LAB-002 design, plan, fixture, gallery, generator, and test files.** Keep bans on binaries, external URLs, private data, credentials, network imports, and licenses.
- [ ] **Step 2: Add LAB-002 browser resources to the isolated fixture server** and assert the page renders without external requests; preserve all LAB-001 runtime checks.
- [ ] **Step 3: Upload only synthetic generated screenshots/cards as a short-lived CI artifact** using the workflow's existing upload-artifact pin and retention pattern.
- [ ] **Step 4: Recompute `SHA256SUMS` and run the candidate checker, JavaScript syntax checks, and browser suite.** Confirm repository inventory matches exactly and no binary output is tracked.
- [ ] **Step 5: Update `README.md` with the LAB-only preview URL, local start command, export controls, and synthetic-data boundary.**

### Task 4: Research evidence and LAB branch save

**Files:**
- Evidence: CI browser artifact for the three card PNGs and smartphone timeline screenshots.
- Remote: `lab/lab-002-morning-promo-package` only.

- [ ] **Step 1: Run scenario matrix at 5, 7, and 10 articles** for all 3 templates, missing illustration, and long title; record render duration, PNG bytes, fallback count, and mobile readability observations.
- [ ] **Step 2: Compare the three package previews under identical edition, editor comment, and CTA.** Do not select a winning design; leave that choice to the human.
- [ ] **Step 3: Commit the research page, tests, synthetic fixture, docs, and checksum update to the dedicated LAB branch.**
- [ ] **Step 4: Save the branch remotely and read back the branch head and changed text files.** Do not merge or deploy.
- [ ] **Step 5: Confirm fixture CI success and report artifact links, measured generation characteristics, and any remaining limitations.** Stop before a human design selection or any production connection.
