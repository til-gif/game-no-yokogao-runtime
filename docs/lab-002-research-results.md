# LAB-002 — Morning promotion package research results

## Exhibit

The browser exhibit renders all three packages from the same synthetic edition,
editor voice, and comment. At desktop width it presents the three options side
by side. At a 390 × 844 CSS-pixel viewport it stacks them for a phone-sized
review. The cards themselves use a 1200 × 1500 Canvas, displayed at about 350
CSS pixels wide. Each package shows the post text, all included headlines, a
read-the-edition prompt, PNG download, and local generation metrics.

| Treatment | Visual hierarchy | What stands out in the comparison |
| --- | --- | --- |
| Cover | One large lead story above a compact two-column index | Strong issue identity and a clear first read; secondary headlines get less space. |
| Equal list | All stories in a two-column grid at matching weight | Quick breadth scan; ten-story cards have denser headline text. |
| Hybrid | Large lead followed by a balanced two-column index | Keeps a clear entry point while retaining a visible overview. |

## Hybrid candidate refinement

The intermediate treatment is the human-selected LAB-002 adoption. Its priority
is consistent across the card and the post text:

1. **Editor comment:** a human-authored line, capped at 48 characters, opens the
   post text and appears in a short quote band on the image.
2. **Lead story:** the first marked lead title receives the largest headline
   area and appears immediately after the comment in the post text.
3. **Daily overview:** four additional readable headlines appear in a two by
   two card index. At 7 and 10 stories, the image also states how many more
   stories are in the issue.
4. **Issue size:** the full article count stays visible in the card masthead and
   post text.
5. **Call to action:** “朝刊を読む →” closes the post text and the card.

The complete five, seven, or ten headline list remains below each package in
the reviewer exhibit. The X-ready caption stays short enough to scan; it does
not repeat every headline. At five stories all headlines fit in the card. At
seven and ten, the card keeps its five-item visual limit and the package list
retains the complete issue. No real destination URL is used in this synthetic
preview.

## Human adoption decision

**Decision recorded 2026-12-04:** the human selected the hybrid treatment as
LAB-002's adopted standard candidate. The choice balances timeline presence,
lead-story prominence, whole-issue overview, and fit with the editor's comment;
its five-, seven-, and ten-story cases were verified in the browser exhibit.

This adoption closes the LAB-002 design selection. It records the research
choice only; it does not authorize a production integration or change any
runtime, CMS, publishing, or social-posting path.

## Scenario and generation check

The browser run covered all 9 combinations of 5, 7, and 10 synthetic stories
with the three treatments, including missing artwork and a long Japanese title.
For the intermediate candidate it also checked the visible five-story card
limit, remaining-story badge, comment-first post order, all-count display, and
CTA-last order. It replaced the fixture with a second synthetic issue and
changed every headline and ID; all three renderers used that new content.
Assertions confirmed the selected visible IDs, complete package headline lists,
PNG signatures and 1200 × 1500 dimensions, bounded long-title layout, a stable
three-card comparison after rapid selector changes, and zero external requests.

On the selected Chromium environment, the refined nine-card comparison measured
Canvas-to-PNG times of **22.6 to 206 ms** with PNG sizes of **162 to 266 KB**.
The intermediate candidate itself measured **22.6 to 52.1 ms** and **194 to 200
KB**. It draws two geometric fallback illustrations in each scenario; illustrations
for full-list-only stories do not add image weight. These are local browser
observations, and device, browser, font, and rendering load can change them.
They are not a production throughput estimate.

The comment is inserted as text, including markup-like characters, and cannot
create DOM elements. A simulated Canvas export failure reports a local image
generation error. The reader runtime remains available and its existing
desktop/mobile tests still pass. The LAB route reads only its local synthetic
fixture and has no CMS, account, platform, publishing, scheduling, or public
network connection.

## Next connection point

The tested rendering boundary is a normalized edition plus a selected fictional
editor voice and an editor-authored comment. A future adapter could pass the
already-published issue into this boundary and request a render without any
manual image editing. This research keeps the voice and comment as explicit
human-authored inputs and implements no production feed adapter or automatic
publishing. The human design choice is recorded; future production connection
remains a separate decision and implementation stage.
