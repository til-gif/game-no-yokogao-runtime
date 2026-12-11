const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const { once } = require('node:events');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const screenshots = process.env.RUNTIME_SCREENSHOT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-screenshots-'));

const fixtureFiles = new Map([
  ['/index.html', 'text/html; charset=utf-8'],
  ['/assets/app.js', 'text/javascript; charset=utf-8'],
  ['/assets/styles.css', 'text/css; charset=utf-8'],
  ['/assets/synthetic-artwork.svg', 'image/svg+xml'],
  ['/assets/synthetic-avatar-a.svg', 'image/svg+xml'],
  ['/assets/synthetic-avatar-b.svg', 'image/svg+xml'],
  ['/assets/synthetic-avatar-c.svg', 'image/svg+xml'],
  ['/assets/synthetic-video.webm', 'video/webm']
]);

// The shared HTML declares private site icons. The synthetic fixture has no icons.
const emptyIcons = new Set(['/favicon.ico', '/assets/favicon.svg', '/assets/favicon-32.png']);

function serveFixture(request, response) {
  const contentType = fixtureFiles.get(request.url);
  if (request.method !== 'GET' || !contentType) {
    response.writeHead(request.method === 'GET' && emptyIcons.has(request.url) ? 204 : 404).end();
    return;
  }
  const body = fs.readFileSync(path.join(root, request.url.slice(1)));
  response.writeHead(200, { 'content-type': contentType, 'content-length': body.length });
  response.end(body);
}

async function main() {
  fs.mkdirSync(screenshots, { recursive: true });
  const config = fs.readFileSync(path.join(root, 'data/site-config.json'), 'utf8');
  const feed = fs.readFileSync(path.join(root, 'data/feed.json'), 'utf8');
  const server = http.createServer(serveFixture);
  let browser;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const unexpectedRequests = [];
    await context.addInitScript(({ configBody, feedBody }) => {
      const siteConfig = JSON.parse(configBody);
      const syntheticFeed = JSON.parse(feedBody);
      syntheticFeed.editorial_letters = [
        { id: 'synthetic-unrelated-column', writer_id: 'writer-a', related: [], title: '無関係な合成コラム', kind: 'column', date: '2030-01-02', blocks: [] },
        { id: 'synthetic-related-column', writer_id: 'writer-c', related: ['synthetic-runtime-lab-writer-b'], title: '関連記事のある合成コラム', kind: 'column', date: '2030-01-02', blocks: [] }
      ];
      const testFeedBody = JSON.stringify(syntheticFeed);
      if (window.location.hash === '#configured-logo') {
        siteConfig.brand.logo = './assets/synthetic-artwork.svg';
      }
      const allowed = new Map([
        ['./data/site-config.json', JSON.stringify(siteConfig)],
        ['./data/feed.json', testFeedBody]
      ]);
      window.fetch = async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (!allowed.has(url)) { window.__unexpectedRequests.push(url); throw new Error('Unexpected request: ' + url); }
        return new Response(allowed.get(url), { status: 200, headers: { 'content-type': 'application/json' } });
      };
      window.__unexpectedRequests = [];
    }, { configBody: config, feedBody: feed });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin && !url.search && (fixtureFiles.has(url.pathname) || emptyIcons.has(url.pathname))) {
        return route.continue();
      }
      unexpectedRequests.push(url.href);
      return route.abort();
    });
    await context.routeWebSocket(/.*/, socket => {
      unexpectedRequests.push(socket.url());
      socket.close();
    });
    await page.goto(origin + '/index.html');

    await page.locator('.story').first().waitFor();
    assert.equal(await page.locator('#brandPicture').isVisible(), false, 'logo image frame stays hidden without a configured logo');
    assert.equal(await page.locator('.logo').isVisible(), true, 'text logo is visible without a configured logo');
    assert.equal(await page.locator('.story').count(), 3, 'synthetic article list renders');
    assert.equal(await page.locator('.story h2').first().innerText(), '合成記事 A', 'fixture title is displayed');
    assert.ok(await page.locator('.logo').innerText().then(t => t.includes('Fixture Press')), 'brand comes from site config');
    assert.equal((await page.locator('.rail-note').innerText()).trim(), 'Synthetic Writer A・Synthetic Writer B・Synthetic Writer Cが気になった話題を、記事と寄り道から探せます。', 'reader-facing writer names come from synthetic site configuration');
    await page.screenshot({ path: path.join(screenshots, 'desktop-list.png'), fullPage: true });

    const search = page.getByRole('searchbox', { name: 'ニュースの検索' }).first();
    await search.fill('合成記事 B');
    assert.equal(await page.locator('.story').count(), 1, 'search filters the fixture list');
    await search.fill('');

    await page.locator('[data-detail="synthetic-runtime-lab-writer-b"]:visible').first().click();
    await page.getByRole('dialog').waitFor();
    const dialog = page.getByRole('dialog');
    const sheetBox = await page.locator('.sheet').boundingBox();
    await page.mouse.click(1, Math.max(100, sheetBox.y + sheetBox.height / 2));
    assert.equal(await dialog.isVisible(), true, 'left desktop margin does not close the article');
    await page.mouse.click(1439, Math.max(100, sheetBox.y + sheetBox.height / 2));
    assert.equal(await dialog.isVisible(), true, 'right desktop margin does not close the article');
    assert.ok(await page.locator('.article-hero img').count() || await page.locator('.visual img').count(), 'local synthetic image is shown');
    assert.ok((await page.locator('.author-signature').innerText()).includes('Synthetic Writer B'), 'configured writer signature is shown');
    const portrait = page.locator('.author-signature .writer-avatar');
    assert.ok(await portrait.count(), 'portrait is supplied by site configuration');
    assert.ok(await portrait.isVisible() && await portrait.evaluate(async img => {
      await img.decode();
      return img.naturalWidth > 0;
    }), 'a visible portrait decodes successfully');
    assert.equal(await page.locator('.author-signature [data-letter="synthetic-related-column"]').count(), 1, 'explicit relation links from the signature');
    assert.equal((await page.locator('.author-signature [data-letter="synthetic-related-column"]').innerText()).trim(), 'Synthetic Writer Cのコラムを読む →', 'signature names the linked column author across writers');
    assert.equal(await page.locator('.perspective-panel [data-letter="synthetic-related-column"]').count(), 1, 'explicit relation links from the perspective panel');
    assert.equal((await page.locator('.perspective-panel [data-letter="synthetic-related-column"]').innerText()).trim(), 'Synthetic Writer Cのコラムを読む →', 'perspective link names the linked column author across writers');
    const sizeGroup = page.getByRole('group', { name: '文字サイズ' });
    const standardSize = sizeGroup.getByRole('button', { name: '文字サイズ：標準' });
    assert.equal(await standardSize.getAttribute('aria-pressed'), 'true', 'reader opens in the existing standard size');
    const textParagraph = page.locator('.detail-callout p').first();
    const standardTextSize = await textParagraph.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize));
    const fixedGeometry = await page.evaluate(() => {
      const rect = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return [r.width, r.height]; };
      return { image: rect('.article-hero img'), heading: rect('#sheetTitle'), readerControl: rect('[data-reader-size="large"]') };
    });
    const assertFixedGeometry = async message => {
      const actual = await page.evaluate(() => {
        const rect = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return [r.width, r.height]; };
        return { image: rect('.article-hero img'), heading: rect('#sheetTitle'), readerControl: rect('[data-reader-size="large"]') };
      });
      assert.deepEqual(actual, fixedGeometry, message);
    };
    assert.equal(await page.locator('.reader-content').evaluate(el => getComputedStyle(el).zoom), '1', 'reader content does not apply a page-wide zoom');
    await page.screenshot({ path: path.join(screenshots, 'desktop-detail-standard.png') });
    await sizeGroup.getByRole('button', { name: '文字サイズ：小' }).click();
    const smallTextSize = await textParagraph.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize));
    assert.ok(Math.abs(smallTextSize / standardTextSize - 0.9) < 0.01, 'small size scales paragraph text to 90%');
    await assertFixedGeometry('small size preserves image, heading, and control dimensions');
    await sizeGroup.getByRole('button', { name: '文字サイズ：標準' }).click();
    assert.equal(await textParagraph.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize)), standardTextSize, 'returning to standard restores original text sizing');
    await assertFixedGeometry('standard size preserves image, heading, and control dimensions');
    await sizeGroup.getByRole('button', { name: '文字サイズ：大' }).click();
    const largeTextSize = await textParagraph.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize));
    assert.ok(Math.abs(largeTextSize / standardTextSize - 1.2) < 0.01, 'large size scales paragraph text to 120%');
    await assertFixedGeometry('large size preserves image, heading, and control dimensions');
    await sizeGroup.getByRole('button', { name: '文字サイズ：特大' }).click();
    const extraLargeTextSize = await textParagraph.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize));
    assert.ok(Math.abs(extraLargeTextSize / standardTextSize - 1.4) < 0.01, 'extra large size scales paragraph text to 140%');
    await assertFixedGeometry('extra large size preserves image, heading, and control dimensions');
    assert.equal(await page.evaluate(() => localStorage.getItem('fixture-press-reader-size-v01')), '"xlarge"', 'reader size persists in the site storage namespace');
    await page.screenshot({ path: path.join(screenshots, 'desktop-detail-extra-large.png') });
    await page.reload();
    await page.locator('[role="dialog"]').waitFor();
    assert.equal(await page.locator('.reader-content').getAttribute('data-reader-size'), 'xlarge', 'selected size persists after reload');
    await sizeGroup.getByRole('button', { name: '文字サイズ：標準' }).click();
    await page.getByRole('button', { name: '記事を閉じる' }).click();

    await page.locator('[data-detail="synthetic-runtime-lab-writer-b"]:visible').first().click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.readerSize), 'small', 'size buttons are reachable by keyboard');
    await page.keyboard.press('Space');
    assert.equal(await page.locator('.reader-content').getAttribute('data-reader-size'), 'small', 'keyboard activation changes reader size');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.reader-content').getAttribute('data-reader-size'), 'large', 'keyboard Enter selects a size');
    assert.equal(await page.evaluate(() => { const event = new KeyboardEvent('keydown', { key: '=', code: 'Equal', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }); document.dispatchEvent(event); return event.defaultPrevented; }), false, 'reader does not cancel the browser-standard zoom shortcut');
    await page.keyboard.press('Control+0');
    await page.getByRole('button', { name: '記事を閉じる' }).click();

    await page.locator('[data-letter="synthetic-related-column"]:visible').first().click();
    await page.getByRole('dialog').waitFor();
    assert.equal(await page.getByRole('group', { name: '文字サイズ' }).count(), 1, 'column reading view has the same size control');
    await page.getByRole('button', { name: '記事を閉じる' }).click();

    await page.locator('[data-detail="synthetic-runtime-lab-writer-c"]:visible').first().click();
    await page.getByRole('dialog').waitFor();
    assert.equal(await page.locator('video[data-runtime-mock="true"]').count(), 1, 'video is a local mock, not a remote embed');
    assert.ok(await page.locator('video source[src^="./assets/"]').count(), 'video source is a repository-local synthetic asset');
    await page.getByRole('button', { name: '文字サイズ：標準' }).click();
    const videoSize = await page.locator('.article-video video').evaluate(el => { const r=el.getBoundingClientRect(); return [r.width,r.height]; });
    const videoText = page.locator('.article-video-note');
    const videoTextStandard = await videoText.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize));
    await page.getByRole('button', { name: '文字サイズ：特大' }).click();
    const videoTextLarge = await videoText.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize));
    assert.ok(Math.abs(videoTextLarge/videoTextStandard-1.4)<0.01, 'video article prose scales to 140%');
    assert.deepEqual(await page.locator('.article-video video').evaluate(el => { const r=el.getBoundingClientRect(); return [r.width,r.height]; }),videoSize,'video dimensions remain unchanged at extra large text size');
    await page.getByRole('button', { name: '文字サイズ：標準' }).click();
    await page.locator('video[data-runtime-mock="true"]').evaluate(video => video.play());
    await page.waitForFunction(() => document.querySelector('video[data-runtime-mock="true"]').currentTime > 0);
    await page.locator('video[data-runtime-mock="true"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(screenshots, 'desktop-video.png'), fullPage: true });
    await page.getByRole('button', { name: '記事を閉じる' }).click();
    await page.locator('[data-play="synthetic-runtime-lab-writer-c"]:visible').click();
    assert.equal(await page.locator('[role="dialog"] video[data-runtime-mock="true"]').count(), 1, 'video play control opens the local video mock');
    await page.getByRole('button', { name: '記事を閉じる' }).click();

    await page.locator('[data-save="synthetic-runtime-lab-writer-a"]:visible').first().click();
    await page.locator('[data-nav="saved"]:visible').first().click();
    assert.ok((await page.locator('#main').innerText()).includes('合成記事 A'), 'saved article is visible in saved view');
    assert.equal(await page.evaluate(() => localStorage.getItem('fixture-press-saved-v01') !== null), true, 'storage namespace comes from site config');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('[data-nav="home"]:visible').first().click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'mobile layout has no horizontal overflow');
    assert.equal(await page.locator('#brandPicture').isVisible(), false, 'mobile logo image frame stays hidden without a configured logo');
    assert.equal(await page.locator('.logo').isVisible(), true, 'mobile text logo is visible without a configured logo');
    await page.screenshot({ path: path.join(screenshots, 'mobile-list.png'), fullPage: true });
    await page.locator('[data-detail="synthetic-runtime-lab-writer-a"]:visible').first().click();
    await page.getByRole('dialog').waitFor();
    assert.equal(await page.locator('.author-signature [data-letter]').count(), 0, 'writer-only match does not recommend a column');
    assert.equal(await page.locator('.perspective-panel [data-letter]').count(), 0, 'writer-only match does not add an editorial link');
    assert.ok(await page.locator('.author-signature').isVisible(), 'mobile article detail and author signature render');
    assert.equal(await page.locator('.reader-size-control').isVisible(), true, 'size controls are usable on mobile');
    await page.getByRole('button', { name: '文字サイズ：特大' }).click();
    assert.equal(await page.locator('.reader-content').getAttribute('data-reader-size'), 'xlarge', 'mobile can select extra large text');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'extra large reader has no horizontal overflow');
    await page.screenshot({ path: path.join(screenshots, 'mobile-detail-extra-large.png') });
    await page.getByRole('button', { name: '文字サイズ：標準' }).click();
    await page.screenshot({ path: path.join(screenshots, 'mobile-detail-standard.png') });
    await page.screenshot({ path: path.join(screenshots, 'mobile-detail.png'), fullPage: true });
    await page.goBack();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => location.hash), '', 'browser back closes the article sheet');

    const logoPage = await context.newPage();
    await logoPage.goto(origin + '/index.html#configured-logo');
    await logoPage.locator('#brandImage').waitFor({ state: 'visible' });
    assert.equal(await logoPage.locator('.logo').isVisible(), false, 'configured image logo replaces the text logo');
    assert.ok(await logoPage.locator('#brandImage').evaluate(async img => {
      await img.decode();
      return img.naturalWidth > 0;
    }), 'configured image logo loads successfully');
    await logoPage.setViewportSize({ width: 390, height: 844 });
    assert.ok(await logoPage.locator('#brandPicture').isVisible(), 'configured image logo remains visible on mobile');

    assert.deepEqual(unexpectedRequests, [], 'runtime made no network requests outside the synthetic fixture across all scenarios');
    assert.deepEqual(await page.evaluate(() => window.__unexpectedRequests), [], 'main page data loader only requested fixture files');
    assert.deepEqual(await logoPage.evaluate(() => window.__unexpectedRequests), [], 'configured-logo page data loader only requested fixture files');
    console.log('PASS list/detail/search/save/signature/image/video/desktop+mobile; unexpected requests: 0');
  } finally {
    try { await browser?.close(); } finally { server.close(); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
