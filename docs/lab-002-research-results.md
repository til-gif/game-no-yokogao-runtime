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

## Scenario and generation check

The browser run covered all 9 combinations of 5, 7, and 10 synthetic stories
with the three treatments, including missing artwork and a long Japanese title.
It also replaced the fixture with a second synthetic issue and changed every
headline and ID; all three renderers used that new content. Assertions confirmed
all selected IDs remained in each Canvas render, all headlines remained in the
package list, PNG signatures and 1200 × 1500 dimensions were correct, the long
headline had no measured overflow, and no external requests occurred.

On the selected Chromium environment, the measured Canvas-to-PNG generation
times ranged from **32.7 to 170.7 ms** and PNG sizes ranged from **162 to 266
KB** across the nine baseline combinations. Five-story cards used two geometric
fallback illustrations; the seven- and ten-story cards used three. These are
single-run local browser observations; device, browser, font, and rendering
load can change them. They are not a production throughput estimate.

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
publishing. Card design choice remains with the human reviewer.
