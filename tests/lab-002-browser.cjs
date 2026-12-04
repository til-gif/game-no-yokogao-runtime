const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function runLab002({ context, origin, screenshots }) {
  const page = await context.newPage();
  const externalRequests = [];
  page.on('request', request => {
    if (!request.url().startsWith(origin)) externalRequests.push(request.url());
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(origin + '/labs/lab-002-morning-promo.html');
  await page.getByRole('heading', { name: /LAB-002/ }).waitFor();
  await page.waitForFunction(() => window.LabMorningPromo?.renderCard);
  await page.waitForFunction(() => window.LAB_MORNING_FIXTURE?.articles?.length === 10);

  const api = await page.evaluate(() => ({
    templates: Object.keys(window.LabMorningPromo.TEMPLATES),
    fixture: window.LAB_MORNING_FIXTURE,
    articleIds: window.LabMorningPromo.normalizeEdition(window.LAB_MORNING_FIXTURE, 10).articles.map(article => article.id)
  }));
  assert.deepEqual(api.templates.sort(), ['cover', 'hybrid', 'list']);
  assert.equal(api.fixture.articles.length, 10);
  assert.equal(new Set(api.articleIds).size, 10);

  const comment = '朝の小さな工夫から、いつもの景色が見えてきました。';
  await page.getByLabel('編集部のひとこと').fill(comment);
  const voice = page.locator('#editorVoice');
  const generated = [];
  for (const count of [5, 7, 10]) {
    await page.locator('#articleCount').selectOption(String(count));
    for (const template of ['cover', 'list', 'hybrid']) {
      const result = await page.evaluate(async ({ template, count }) => {
        const edition = LabMorningPromo.normalizeEdition(LAB_MORNING_FIXTURE, count);
        const voice = LabMorningPromo.VOICES[document.querySelector('#editorVoice').value];
        const comment = document.querySelector('#editorComment').value;
        const canvas = document.createElement('canvas');
        const rendered = await LabMorningPromo.renderCard(canvas, template, edition, voice, comment);
        const post = LabMorningPromo.buildPostText(edition, voice, comment);
        const pngDataUrl = await new Promise(resolve => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(rendered.blob);
        });
        return {
          ...rendered,
          pngDataUrl,
          blobSize: rendered.blob.size,
          pngHeader: Array.from(new Uint8Array(await rendered.blob.slice(0, 8).arrayBuffer())),
          articleIds: edition.articles.map(article => article.id),
          headlines: post.headlineList,
          text: post.text,
          canvasWidth: canvas.width,
          canvasHeight: canvas.height
        };
      }, { template, count });
      assert.equal(result.includedCount, count, `${template} includes all ${count} stories`);
      assert.equal(result.articleIds.length, count);
      const expectedCardIds = template === 'hybrid' ? result.articleIds.slice(0, 5) : result.articleIds;
      assert.deepEqual(result.renderedArticleIds, expectedCardIds, `${template} keeps the intended visual story hierarchy`);
      if (template === 'hybrid') {
        assert.equal(result.moreCount, Math.max(0, count - 5), 'hybrid card signals stories omitted from the teaser list');
        assert.equal(result.shownHeadlineCount, Math.min(count, 5));
      }
      assert.equal(result.overflowCount, 0, `long Japanese title fits in ${template} at ${count} stories`);
      assert.equal(result.headlines.length, count, 'package list includes every selected story');
      if (template === 'hybrid') {
        assert.ok(result.text.startsWith(`「${comment}」`), 'editor comment leads the X post text');
        assert.ok(result.text.includes(result.headlines[0]), 'post text names the lead story');
        assert.ok(result.text.endsWith('朝刊を読む →'), 'post copy ends with the edition CTA');
      } else {
        assert.ok(result.text.includes(comment), 'post copy includes the editor comment');
      }
      assert.ok(result.text.includes('朝刊を読む'), 'post copy contains a read-the-edition CTA');
      assert.ok(result.blobSize > 1000, 'Canvas produces a non-empty PNG');
      assert.deepEqual([result.canvasWidth, result.canvasHeight], [1200, 1500]);
      assert.ok(result.elapsedMs >= 0 && Number.isInteger(result.pngBytes));
      assert.equal(result.pngBytes, result.blobSize);
      assert.deepEqual(result.pngHeader, [137, 80, 78, 71, 13, 10, 26, 10], 'export is PNG encoded');
      generated.push({ count, template, bytes: result.pngBytes, elapsedMs: result.elapsedMs, fallbackCount: result.fallbackCount });
      fs.writeFileSync(path.join(screenshots, `lab002-card-${template}-${count}.png`), Buffer.from(result.pngDataUrl.split(',')[1], 'base64'));
    }
    await page.waitForFunction(() => {
      const metrics = [...document.querySelectorAll('.package .metrics')];
      return metrics.length === 3 && metrics.every(item => item.textContent.includes('KB'));
    }, null, { timeout: 8000 }).catch(async failure => {
      console.error('LAB UI debug:', JSON.stringify({ cards: await page.locator('#cards').innerText(), error: await page.locator('#generationError').innerText() }));
      throw failure;
    });
    for (const template of ['cover', 'list', 'hybrid']) {
      assert.equal(await page.locator(`[data-template="${template}"] .story-index li`).count(), count, `${template} package list contains all ${count} stories`);
    }
    assert.ok(await page.locator('[data-template="hybrid"] .candidate-label').isVisible(), 'intermediate candidate is visibly distinguished');
    assert.ok((await page.locator('[data-template="hybrid"] .metrics').innerText()).includes(`全${count}件`));
    await page.screenshot({ path: path.join(screenshots, `lab002-desktop-${count}.png`), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `${count}-story mobile page has no horizontal overflow`);
    await page.screenshot({ path: path.join(screenshots, `lab002-mobile-${count}.png`), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
  }

  const safeText = await page.locator('.post-copy').first().innerText();
  assert.ok(safeText.includes(comment));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(screenshots, 'lab002-mobile-comparison.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('#editorComment').fill('<img src=x onerror=alert(1)>');
  await page.waitForTimeout(300);
  assert.ok((await page.locator('.post-copy').first().innerText()).includes('<img src=x onerror=alert(1)>'));
  assert.equal(await page.locator('.post-copy img').count(), 0, 'comment is rendered as text, not markup');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'desktop exhibit has no horizontal overflow');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'phone exhibit has no horizontal overflow');

  const fallback = generated.find(item => item.fallbackCount > 0);
  assert.ok(fallback, 'missing illustration uses a fallback');
  const nextEditionCheck = await page.evaluate(async () => {
    const nextDay = structuredClone(LAB_MORNING_FIXTURE);
    nextDay.edition_date = '2026-12-05';
    nextDay.edition_label = '翌朝の見どころ';
    nextDay.articles = nextDay.articles.map((article, index) => ({
      ...article,
      id: `next-day-${index + 1}`,
      title: `翌朝の架空ニュース${index + 1}：入れ替わった記事見出し`,
      dek: '別の日の合成記事です。'
    }));
    const edition = LabMorningPromo.normalizeEdition(nextDay, 5);
    const voice = LabMorningPromo.VOICES.observer;
    const outcomes = [];
    for (const template of Object.keys(LabMorningPromo.TEMPLATES)) {
      const canvas = document.createElement('canvas');
      const rendered = await LabMorningPromo.renderCard(canvas, template, edition, voice, '次号の架空コメント');
      const post = LabMorningPromo.buildPostText(edition, voice, '次号の架空コメント', template);
      outcomes.push({ template, ids: rendered.renderedArticleIds, titlePresent: post.headlineList[0] === edition.articles[0].title && (post.text.includes('翌朝の架空ニュース') || post.text.includes('翌朝の見どころ')) });
    }
    return outcomes;
  });
  assert.equal(nextEditionCheck.length, 3, 'different-edition content generates all three templates');
  for (const outcome of nextEditionCheck) {
    assert.ok(outcome.titlePresent, `${outcome.template} consumes changed next-day titles`);
    assert.deepEqual(outcome.ids, ['next-day-1', 'next-day-2', 'next-day-3', 'next-day-4', 'next-day-5']);
  }
  const report = await page.evaluate(() => window.LabMorningPromo.lastRenderReport);
  assert.ok(report && report.pngBytes > 0, 'generation metrics are visible');
  assert.deepEqual(await page.evaluate(() => window.__unexpectedRequests), [], 'LAB data loader requested only the approved local synthetic fixture');
  assert.deepEqual(externalRequests, [], 'LAB exhibit fetches no external resources');

  const brokenExport = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.toBlob = callback => callback(null);
    try {
      await LabMorningPromo.renderCard(canvas, 'cover', LabMorningPromo.normalizeEdition(LAB_MORNING_FIXTURE, 5), LabMorningPromo.VOICES.observer, '');
      return false;
    } catch (error) { return error.message.includes('PNG'); }
  });
  assert.equal(brokenExport, true, 'failed Canvas export reports a local generation error');
  fs.writeFileSync(path.join(screenshots, 'lab002-generation-metrics.json'), JSON.stringify(generated, null, 2) + '\n');
  console.log(`PASS LAB-002 3 templates × 5/7/10 stories; comments, fallback, PNG, phone and desktop; external requests: 0`);
}

module.exports = { runLab002 };
