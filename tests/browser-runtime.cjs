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

function serveFixture(request, response, testIndex) {
  const contentType = fixtureFiles.get(request.url);
  if (request.method !== 'GET' || !contentType) {
    response.writeHead(request.method === 'GET' && emptyIcons.has(request.url) ? 204 : 404).end();
    return;
  }
  const body = request.url === '/index.html' ? testIndex : fs.readFileSync(path.join(root, request.url.slice(1)));
  response.writeHead(200, { 'content-type': contentType, 'content-length': body.length });
  response.end(body);
}

async function main() {
  fs.mkdirSync(screenshots, { recursive: true });
  const config = fs.readFileSync(path.join(root, 'data/site-config.json'), 'utf8');
  const feed = fs.readFileSync(path.join(root, 'data/feed.json'), 'utf8');
  const syntheticFeed = JSON.parse(feed);
  syntheticFeed.editorial_letters = [
    { id: 'synthetic-unrelated-column', writer_id: 'writer-a', related: [], title: '無関係な合成コラム', kind: 'column', date: '2030-01-02', blocks: [] },
    { id: 'synthetic-related-column', writer_id: 'writer-c', related: ['synthetic-runtime-lab-writer-b'], title: '関連記事のある合成コラム', kind: 'column', date: '2030-01-02', blocks: [] }
  ];
  const testFeedBody = JSON.stringify(syntheticFeed);
  const digest = data => require('node:crypto').createHash('sha256').update(data).digest('hex');
  const template = fs.readFileSync(path.join(root,'index.html'),'utf8');
  assert.ok(template.includes('data-feed="'+digest(feed)+'"'), 'packaged fixture feed is pinned');
  // The extra test letters change the feed bytes; emulate the final HTML build.
  const testIndex = Buffer.from(template.replace(digest(feed),digest(testFeedBody)));
  const server = http.createServer((req,res)=>serveFixture(req,res,testIndex));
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
      if (window.location.hash === '#configured-logo') {
        siteConfig.brand.logo = './assets/synthetic-artwork.svg';
      }
      const allowed = new Map([
        ['./data/site-config.json', JSON.stringify(siteConfig)],
        ['./data/feed.json', feedBody]
      ]);
      window.fetch = async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        if (!allowed.has(url)) { window.__unexpectedRequests.push(url); throw new Error('Unexpected request: ' + url); }
        return new Response(allowed.get(url), { status: 200, headers: { 'content-type': 'application/json' } });
      };
      window.__unexpectedRequests = [];
    }, { configBody: config, feedBody: testFeedBody });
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
    await verifyImageGeneration(browser,origin,template,feed,config,digest);
    await page.goto(origin + '/index.html');

    await page.locator('.story').first().waitFor();
    // Preserve the existing full-size card interaction checks in the morning view.
    await page.locator('[data-hometab="daily"]').click();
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
    await page.locator('[data-hometab="daily"]').click();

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
    await verifyFlashWindow(browser,origin,template,feed,config,digest);
  } finally {
    try { await browser?.close(); } finally { server.close(); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

// Exercise raw release boundaries over isolated responses, not direct calls to reader helpers.
async function verifyImageGeneration(browser,origin,template,feed,config,digest) {
  for (const width of [390,1365]) {
    const context = await browser.newContext({ viewport: {width,height:844}, serviceWorkers:'block' });
    for (const scenario of ['normal','restricted','withdrawn','staleScoped','staleCompatOnly','missing','invalid','noCSS','noJS','noHTML','broken']) {
      const page = await context.newPage();
      page.setDefaultTimeout(4000);
      const canonical = JSON.parse(feed);
      const article = canonical.articles[1];
      article.media='./assets/test-portrait.svg';
      article.media_rights={evidence:article.media_source,display_scope:'article_only'};
      canonical.articles=[article];
      canonical.editorial_letters=[];
      if (scenario==='invalid') article.media_rights.display_scope='not-recognised';
      const scoped=JSON.stringify(canonical);
      const compat=structuredClone(canonical);
      const item=compat.articles[0];
      delete item.media_rights;
      const ordinary=JSON.stringify(compat);
      delete item.media_source;
      delete item.media_credit;
      item.media=null;
      const withdrawn=JSON.stringify(compat);
      compat.image_scope_sha256=digest(scoped);
      const projected=JSON.stringify(compat);
      const expectsPair=['restricted','staleScoped','missing','invalid','staleCompatOnly'].includes(scenario);
      const current=expectsPair?projected:scenario==='withdrawn'?withdrawn:ordinary;
      const html=template.replace(digest(feed),digest(current))
        .replace('data-scoped="none"','data-scoped="'+(expectsPair?digest(scoped):'none')+'"')
        .replace('content="v2"',scenario==='noHTML'?'content="v1"':'content="v2"');
      const images=[],errors=[],unexpected=[];
      let sidecars=0;
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        const path=url.pathname;
        if(url.origin!==origin){unexpected.push(url.href);return route.abort();}
        const send=body=>route.fulfill({body,contentType:'application/json'});
        if(path==='/index.html')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
        if(path==='/data/site-config.json')return send(config);
        if(path==='/data/feed.json')return send(scenario==='staleCompatOnly'?ordinary:current);
        if(path==='/data/feed-image-scope-v1.json'){
          sidecars++;
          if(['missing','staleCompatOnly'].includes(scenario))return route.fulfill({status:404});
          return send(scenario==='staleScoped'?scoped.replace('test-portrait','withdrawn'):scoped);
        }
        if(path==='/assets/app.js'&&scenario==='noJS')return route.fulfill({body:'window.oldReaderRan=true;',contentType:'application/javascript'});
        if(path==='/assets/styles.css'&&scenario==='noCSS')return route.fulfill({body:'img {object-fit:cover}',contentType:'text/css'});
        if(path==='/assets/test-portrait.svg'||path==='/assets/withdrawn.svg'){
          images.push(path);
          if(scenario==='broken')return route.fulfill({status:404});
          return route.fulfill({body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="800"><rect width="320" height="800" fill="orange" stroke="red" stroke-width="24"/></svg>',contentType:'image/svg+xml'});
        }
        if(fixtureFiles.has(path)||emptyIcons.has(path))return route.continue();
        unexpected.push(path);return route.abort();
      });
      await page.goto(origin+'/index.html');
      if(scenario==='noJS'){
        assert.equal(await page.evaluate(()=>window.oldReaderRan),undefined);
        assert.ok(await page.locator('#main a').isVisible());
      }else{
        const card=page.locator('article.story').first();
        await card.waitFor({state:'attached'});
        if(scenario==='normal'){
          assert.equal(await card.locator('.media-credit a').count(),1);
          assert.equal(await card.locator('img[src*="test-portrait"]').evaluate(i=>getComputedStyle(i).objectFit),'contain');
        }
        if(scenario==='restricted')assert.equal(images.length,0);
        await card.locator('[data-detail]').first().evaluate(el=>el.click());
        await page.locator('.sheet').waitFor({state:'attached'});
        assert.equal(await page.locator('button[data-reader-size]').count(),4);
        if(scenario==='normal'||scenario==='restricted'){
          const picture=page.locator('.article-hero img');
          await picture.scrollIntoViewIfNeeded();
          await picture.evaluate(i=>i.decode());
          assert.equal(await page.locator('.sheet .media-credit a').count(),1);
          assert.equal(await page.locator('[data-zoom]').count(),scenario==='normal'?1:0);
          assert.ok(images.length>0);
        }else{
          if(scenario==='broken')await page.waitForFunction(()=>!document.querySelector('.article-hero img'));
          assert.equal(await page.locator('.sheet .media-credit a').count(),0);
          assert.equal(await page.locator('.article-hero img').count(),0);
        }
      }
      if(!['normal','restricted','broken'].includes(scenario))assert.deepEqual(images,[],scenario);
      if(scenario==='withdrawn')assert.equal(sidecars,0);
      if(scenario==='staleScoped')assert.equal(sidecars,1);
      assert.deepEqual(errors,[],scenario);
      assert.deepEqual(unexpected,[],scenario);
      console.log('PASS',width,scenario,'image requests:',images.length,'sidecars:',sidecars);
      await page.close();
    }
    await context.close();
  }
}

// Verify the live-shaped date window with entirely synthetic loopback responses.
async function verifyFlashWindow(browser,origin,template,feed,config,digest) {
  const base=JSON.parse(feed);
  const story=(id,date,rank,extra={})=>({
    ...base.articles[0], id, date, rank, group:'flash', title:'合成速報：'+id, ...extra
  });
  const normalImage=base.articles[1];
  const restrictedAsset='/assets/synthetic-article-only.svg';
  const restrictedCredit='合成本文用クレジット';
  const rows=[
    story('earlier','2030-01-02',1),
    story('rank-three','2030-01-04',3),
    story('restricted','2030-01-04',1,{
      media:'.'+restrictedAsset, media_credit:restrictedCredit, media_source:'./about.html',
      media_rights:{evidence:'./about.html',display_scope:'article_only'}
    }),
    story('archive-sixth','2030-01-01',0,{genre:'tech'}),
    story('ordinary-photo','2030-01-04',1,{
      media:normalImage.media, media_credit:normalImage.media_credit, media_source:normalImage.media_source
    }),
    story('newest','2030-01-06',9,{group:'both'}),
    story('archive-seventh','2029-12-30',0)
  ];
  const order=['newest','restricted','ordinary-photo','rank-three','earlier','archive-sixth'];
  const daily=Array.from({length:5},(_,i)=>story('morning-'+(5-i),'2030-01-06',5-i,{
    group:'daily',title:'合成朝刊 '+(5-i)
  }));
  daily.push(story('morning-old','2030-01-04',0,{group:'daily',title:'古い合成朝刊'}));
  const cases=[
    {label:'0', rows:[], want:[]},
    {label:'1', rows:rows.filter(a=>a.id==='newest'), want:['newest']},
    {label:'5', rows:rows.filter(a=>order.slice(0,5).includes(a.id)), want:order.slice(0,5)},
    {label:'6', rows:rows.filter(a=>order.includes(a.id)), want:order.slice(0,5)},
    {label:'new-date', rows:[...rows,story('new-date','2030-01-07',99)], want:['new-date',...order.slice(0,4)]}
  ];
  for(const width of [1365,390]){
    const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
    try{
      for(const sample of cases){
        const page=await context.newPage();
        page.setDefaultTimeout(5000);
        const errors=[],unexpected=[],restrictedRequests=[];
        page.on('pageerror',error=>errors.push(error.message));
        await page.routeWebSocket(/.*/,socket=>{ unexpected.push(socket.url()); socket.close(); });
        const canonical={...base,is_sample:false,updated_at:'SYNTHETIC FIXTURE ONLY',
          articles:[...sample.rows,...daily]};
        const compat=structuredClone(canonical);
        const hasRestricted=compat.articles.some(a=>a.id==='restricted');
        const scoped=hasRestricted?JSON.stringify(canonical):null;
        if(hasRestricted){
          const image=compat.articles.find(a=>a.id==='restricted');
          delete image.media_rights;
          delete image.media_credit;
          delete image.media_source;
          image.media=null;
          compat.image_scope_sha256=digest(scoped);
        }
        const publicFeed=JSON.stringify(compat);
        const html=template.replace(digest(feed),digest(publicFeed))
          .replace('data-scoped="none"','data-scoped="'+(hasRestricted?digest(scoped):'none')+'"');
        await page.route('**/*',route=>{
          const req=route.request();
          const url=new URL(req.url());
          if(url.origin!==origin||url.search||req.method()!=='GET'){
            unexpected.push(req.url());return route.abort();
          }
          const pathname=url.pathname;
          if(pathname==='/index.html')return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
          const json=body=>route.fulfill({body,contentType:'application/json'});
          if(pathname==='/data/site-config.json')return json(config);
          if(pathname==='/data/feed.json')return json(publicFeed);
          if(pathname==='/data/feed-image-scope-v1.json'&&hasRestricted)return json(scoped);
          if(pathname===restrictedAsset&&hasRestricted){
            restrictedRequests.push(pathname);
            return route.fulfill({path:path.join(root,normalImage.media),contentType:'image/svg+xml'});
          }
          if(fixtureFiles.has(pathname)||emptyIcons.has(pathname))return route.continue();
          unexpected.push(req.url());return route.abort();
        });
        await page.goto(origin+'/index.html');
        const grid=page.locator('.gridfeed');
        await grid.waitFor();
        const ids=loc=>loc.locator('[data-detail]').evaluateAll(els=>els.map(el=>el.dataset.detail));
        const noRestrictedImage=async()=>{
          assert.doesNotMatch(await page.locator('#main').innerHTML(),/synthetic-article-only\.svg|合成本文用クレジット/);
          assert.deepEqual(restrictedRequests,[]);
        };
        assert.deepEqual(await ids(grid),sample.want,'date first, then rank and stable feed order: '+sample.label);
        assert.equal(await grid.locator(':scope > .story.featured').count(),sample.want.length?1:0);
        assert.equal(await grid.locator(':scope > .compact').count(),Math.max(0,sample.want.length-1));
        assert.equal(await grid.locator('.empty').count(),sample.want.length?0:1);
        const prior=grid.locator('.flash-prior-heading');
        if(sample.want.length>1){
          assert.equal(await prior.innerText(),'前の速報 · '+(sample.want.length-1)+'件');
          assert.equal(await prior.evaluate(el=>getComputedStyle(el).gridColumn),'1 / -1');
        }else assert.equal(await prior.count(),0);

        if(sample.label==='6'){
          assert.equal(await page.locator('#main [data-detail="archive-sixth"]').count(),0);
          const ordinary=grid.locator('.compact').filter({has:page.locator('[data-detail="ordinary-photo"]')});
          const ordinaryImg=ordinary.locator('.thumb img');
          await ordinaryImg.scrollIntoViewIfNeeded();
          assert.ok(await ordinaryImg.evaluate(async img=>{await img.decode();return img.naturalWidth>0;}));
          const credit=ordinary.locator('.media-credit a');
          assert.ok((await credit.innerText()).includes(normalImage.media_credit));
          assert.equal(await credit.getAttribute('href'),origin+'/about.html');
          await noRestrictedImage();
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
          await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
          await page.screenshot({path:path.join(screenshots,'flash-window-'+width+'.png'),fullPage:true});

          const search=page.getByRole('searchbox',{name:'ニュースの検索'});
          await search.fill('archive-sixth');
          assert.deepEqual(await ids(grid),['archive-sixth'],'search applies before the cap');
          await search.fill('restricted');
          assert.deepEqual(await ids(grid),['restricted'],'restricted story can itself become the featured result');
          await noRestrictedImage();
          await search.fill('');
          await page.locator('[data-filter="tech"]').click();
          assert.deepEqual(await ids(grid),['archive-sixth'],'genre filter applies before the cap');
          await page.locator('[data-nav="archive"]:visible').click();
          await noRestrictedImage();
          await page.locator('[data-day="2030-01-01"]').click();
          const archive=page.locator('[data-search-results]');
          assert.deepEqual(await ids(archive),['archive-sixth']);
          await archive.locator('[data-detail="archive-sixth"]').click();
          assert.equal(await page.locator('#sheetTitle').innerText(),'合成速報：archive-sixth');
          await page.getByRole('button',{name:'記事を閉じる'}).click();

          await page.locator('[data-nav="home"]:visible').click();
          await grid.locator('[data-save="restricted"]').click();
          await page.locator('[data-nav="saved"]:visible').click();
          assert.deepEqual(await ids(page.locator('[data-search-results]')),['restricted']);
          await noRestrictedImage();
          await page.locator('[data-nav="home"]:visible').click();
          await page.locator('[data-hometab="daily"]').click();
          assert.deepEqual(await ids(grid),['morning-1','morning-2','morning-3','morning-4','morning-5','newest'],
            'morning stays on its latest date, daily before shared, and is not capped at five');
          await search.fill('合成朝刊 4');
          assert.deepEqual(await ids(grid),['morning-4']);
          await search.fill('古い合成朝刊');
          assert.deepEqual(await ids(grid),[],'morning search does not pull in older editions');
          await noRestrictedImage();

          await page.locator('[data-hometab="flash"]').click();
          await grid.locator('[data-detail="restricted"]').click();
          const picture=page.locator('.sheet .article-hero img');
          await picture.scrollIntoViewIfNeeded();
          assert.ok(await picture.evaluate(async img=>{await img.decode();return img.naturalWidth>0;}));
          assert.ok((await page.locator('.sheet figcaption').innerText()).includes(restrictedCredit));
          assert.equal(await page.locator('.sheet [data-zoom]').count(),0);
          assert.ok(restrictedRequests.length>0);
          await page.screenshot({path:path.join(screenshots,'flash-article-only-'+width+'.png')});
        }else if(sample.label==='new-date'){
          assert.equal(await page.locator('#main [data-detail="archive-seventh"]').count(),0);
          await page.locator('[data-nav="archive"]:visible').click();
          await page.locator('[data-day="2029-12-30"]').click();
          assert.deepEqual(await ids(page.locator('[data-search-results]')),['archive-seventh']);
        }

        assert.deepEqual(errors,[]);
        assert.deepEqual(unexpected,[]);
        console.log('PASS flash',width,sample.label,sample.want.length,'cards; unexpected requests:',unexpected.length);
        await page.close();
      }
    }finally{await context.close();}
  }
}
