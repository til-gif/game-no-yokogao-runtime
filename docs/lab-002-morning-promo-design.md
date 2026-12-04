# LAB-002 — Morning promotion package research design

## Intent

Help a publicity editor introduce one already-published synthetic morning edition as a single social post. The exhibit compares the whole package: an image card, the editor's short issue-specific comment, the post copy, the full included-headline list, and a call to read the edition.

## Scope and boundaries

- Produce three treatments from the same normalized edition: a lead-story cover, an equal-weight headline list, and a hybrid led by one story with a shorter list of the rest.
- Exercise synthetic editions with 5, 7, and 10 articles, absent illustration, and long titles.
- Let a human choose a synthetic editorial voice and enter the short comment. The tool formats the supplied words; it does not invent editorial claims.
- Preview the post at a smartphone-sized timeline width and export each card as PNG.
- Keep the generator a separate static LAB page. It reads only a local synthetic fixture and uses browser Canvas; it has no publishing, CMS, ledger, deployment, or network integration.

## Approaches considered

1. **Canvas PNG generation in the browser — selected.** It produces the image format requested for a social post, supports live comment and edition changes, uses the repository's existing static HTML/CSS/JavaScript stack, and needs no runtime dependency. Text wrapping, fallback artwork, and font measurement must be handled in the generator.
2. **SVG-first generation.** Vector output would remain sharp and compact, but a directly usable PNG would still need rasterization and text fitting would remain browser-specific. It would also make the image-only deliverable less like the eventual post asset.
3. **Python Pillow generation.** This would suit unattended batch rendering, but adds dependency and Japanese-font setup to a runtime that is deliberately static and dependency-free. It is better evaluated later if a human selects a design and the operations team asks for a batch tool.

## Design calls for this research

- Canvas size: 1200 × 1500 pixels (4:5 portrait), previewed at about 350 CSS pixels wide so list density can be judged on a phone.
- All three treatments share the same edition, ten synthetic stories, comment, editor persona, date, and CTA. The selected scenario controls whether 5, 7, or 10 stories are included.
- The cover gives the first story the strongest scale and reserves a compact index for the remaining stories. The list treatment gives every title equal visual weight. The hybrid gives the first story a clear lead and arranges the rest in a balanced secondary list.
- Every card displays all included headlines. Long titles wrap within a bounded area; the full unabridged list remains visible in the post package preview. Missing story artwork uses original geometric Canvas decoration and a labeled fallback, never an empty frame.
- Synthetic editor profiles describe broad fictional voices (observation, systems thinking, reader empathy). Their user-supplied comment appears in the post copy and package preview; it does not interrupt article publication because it is an independent, manual post-draft step.
- A generation report shows render time, encoded PNG size, story count, and whether fallback art was used. This is a small browser-side research measure, not a throughput claim about production infrastructure.

## Non-goals and anti-goals

- Do not change or copy STABLE, the reader runtime, real feed schemas, official editions, private publishing paths, Cloudflare, scheduled tasks, Buffer, or X.
- Do not include real articles, project logos, official editor portraits, third-party game images, or production URLs. The exhibit is plainly labeled as synthetic research.
- Do not publish or schedule a post. Human design choice remains the gate after the comparative exhibit.

## Future connection point

The renderer accepts a normalized edition object and a human-authored promotion object (voice ID and comment). That boundary can later receive already-published data and a manually approved comment without coupling the rendering step to publication. This task will not implement that adapter or automation.
