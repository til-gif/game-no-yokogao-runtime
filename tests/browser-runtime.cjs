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
      executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
      args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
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
    await verifyColumnSources(browser,origin,template,feed,config,digest);
    await verifyImageGeneration(browser,origin,template,feed,config,digest);
    await verifyReadingAids(browser,origin,template,feed,config,digest);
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

async function verifyColumnSources(browser,origin,template,feed,config,digest) {
  const id='synthetic-column-sources';
  const longLabel='SyntheticSourceTitleWithoutAWordBreak'.repeat(4).slice(0,100);
  const first={label:'資料B「星と円」 & "比較メモ"',url:'https://SOURCES.example.invalid:443/b?order=a%2Fb&view=full#section-2'};
  const kept=[first,{label:longLabel,url:'https://sources.example.invalid/a?q=1&mode=2#notes'},first];
  const unicode={label:'🎮'.repeat(2)+'索'.repeat(98),url:'https://sources.example.invalid/unicode'};
  const test=JSON.parse(feed);
  const articleA=test.articles[0], articleB=test.articles[1];
  const legacy={label:'従来の単一出典',url:'https://sources.example.invalid/legacy?q=1'};
  Object.assign(articleA,{sourceName:legacy.label,source:legacy.url});
  articleB.sources=[
    {label:'従来の複数出典 B',url:'https://sources.example.invalid/news-b'},
    {label:'従来の複数出典 A',url:'https://sources.example.invalid/news-a'}
  ];
  const column=(id,title,extra={})=>({
    id,title,kind:'コラム',date:'2030-01-02',writer_id:'writer-a',
    lead:'調べた順に、原典の読みどころをたどります。',
    blocks:[{title:'星と円の見分け方',text:'星に注目してから、円との位置関係を見直します。'}],
    related:[articleB.id],...extra
  });
  test.editorial_letters=[
    column(id,'星を見つけてから、円へ',{
      sources:[{label:'非HTTPS',url:'http://sources.example.invalid/ineligible'},kept[0],
        {label:'相対の参照',url:'./about.html'},kept[1],null,kept[2],unicode,
        {...first,unexpected:true}]}),
    column('synthetic-column-no-sources','出典欄なしの既刊コラム'),
    column('synthetic-column-empty-sources','空の出典欄',{
      sources:[],sourceName:legacy.label,source:legacy.url}),
    column('synthetic-column-invalid-sources','不適格な出典',{
      sources:[
        {label:'別方式',url:'data:text/plain,synthetic'},
        {label:'相対authority',url:'//sources.example.invalid/ineligible'},
        {label:'資格情報あり',url:'https://user@sources.example.invalid/ineligible'},
        {label:'空の資格情報',url:'https://@sources.example.invalid/ineligible'},
        {label:'authorityなし',url:'https:///sources.example.invalid/ineligible'},
        {label:'無効な番号',url:'https://sources.example.invalid:0/ineligible'},
        {label:'制御文字',url:'https://sources.example.invalid/a\nb'},
        {label:'   ',url:'https://sources.example.invalid/ineligible'}
      ],sourceName:legacy.label,source:legacy.url}),
    column('synthetic-column-invalid-whitespace','空白だけの出典',{
      sources:[
        {label:'\u0085',url:'https://sources.example.invalid/ineligible'},
        {label:'空白入りURL',url:'https://sources.example.invalid/a\u0085b'}
      ]})
  ];
  const data=JSON.stringify(test);
  const expected=[...kept,unicode].map(({label,url})=>({
    text:'↗ '+label+' を開く',href:url,target:'_blank',rel:'noopener noreferrer'
  }));
  const readLinks=locator=>locator.evaluateAll(links=>links.map(a=>({
    text:a.textContent,href:a.getAttribute('href'),target:a.target,rel:a.rel
  })));
  const expectedNews=(rows)=>rows.map(({label,url})=>({
    text:'↗ '+label+' を開く',href:new URL(url).href,target:'_blank',rel:'noopener noreferrer'
  }));
  const observations=[];
  for(const width of [1365,390,320]){
    const context=await browser.newContext({viewport:{width,height:width===1365?950:844},serviceWorkers:'block'});
    const errors=[], unexpected=[], syntheticNavigations=[];
    const target=new URL(first.url);
    let permitSyntheticNavigation=false;
    context.on('page',page=>page.on('pageerror',error=>errors.push(String(error))));
    await context.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin===origin&&!url.search){
        if(url.pathname==='/index.html')return route.fulfill({contentType:'text/html; charset=utf-8',body:template.replace(digest(feed),digest(data))});
        if(url.pathname==='/data/feed.json'||url.pathname==='/data/site-config.json')
          return route.fulfill({contentType:'application/json; charset=utf-8',body:url.pathname.endsWith('feed.json')?data:config});
        if(fixtureFiles.has(url.pathname)||emptyIcons.has(url.pathname))return route.continue();
      }
      if(permitSyntheticNavigation&&request.isNavigationRequest()&&url.origin===target.origin&&url.pathname===target.pathname&&url.search===target.search){
        syntheticNavigations.push(url.origin+url.pathname+url.search);
        return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><h1>合成の原典 B</h1>'});
      }
      unexpected.push(request.url());
      return route.abort();
    });
    await context.routeWebSocket(/.*/,socket=>{unexpected.push(socket.url());socket.close();});
    try {
      const page=await context.newPage();
      const dialog=page.getByRole('dialog');
      const detail=dialog.locator('.reader-content');
      const sources=dialog.getByRole('region',{name:'出典・公式リンク'});
      const links=sources.getByRole('link');
      const close=()=>dialog.getByRole('button',{name:'記事を閉じる'}).click();
      const checkColumn=async mode=>{
        await dialog.waitFor();
        assert.deepEqual(await readLinks(links),expected,'LAB-017 E.6 column sources: exact values, order, duplicates, only eligible ('+mode+' '+width+')');
        assert.equal(await sources.getByRole('heading',{name:'出典・公式リンク'}).count(),1);
        assert.equal(await sources.locator('[data-detail]').count(),0,'references are not related-news buttons');
        assert.deepEqual(await dialog.locator('.related [data-detail]').allTextContents(),[articleB.title+' ↗']);
        assert.equal(await dialog.locator('.related a').count(),0,'related news is not a source link');
        assert.equal(await dialog.locator('.letter-intro p').textContent(),test.editorial_letters[0].lead);
        assert.equal(await dialog.locator('.letter-block p').textContent(),test.editorial_letters[0].blocks[0].text);
        assert.match(await dialog.locator('.author-signature').innerText(),/Synthetic Writer A/);
        assert.equal(await dialog.locator('[data-share="letter:'+id+'"]').count(),1);
      };
      await page.goto(origin+'/index.html');
      await page.locator('[data-nav="letters"]:visible').first().click();
      await page.locator('[data-letter="'+id+'"]:visible').first().click();
      await checkColumn('list');
      assert.equal(new URL(page.url()).hash,'#letter/'+id);
      const measure=()=>links.nth(1).evaluate(a=>{
        const range=document.createRange();
        range.selectNodeContents(a);
        return {lines:new Set([...range.getClientRects()].map(r=>r.top)).size,scrollWidth:a.scrollWidth,clientWidth:a.clientWidth};
      });
      let extraLarge=null;
      const standard=await measure();
      if(width!==1365){
        assert.ok(standard.lines>1&&standard.scrollWidth<=standard.clientWidth+1,'100-letter source label wraps at standard width '+width);
        await page.getByRole('button',{name:'文字サイズ：特大'}).click();
        extraLarge=await measure();
        assert.ok(extraLarge.lines>1&&extraLarge.scrollWidth<=extraLarge.clientWidth+1,'100-letter source label wraps at extra large width '+width);
        assert.ok(await detail.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'no horizontal overflow at '+width);
        await page.getByRole('button',{name:'文字サイズ：標準'}).click();
      }
      if(width===390)await sources.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      if(width===1365||width===390)
        await page.screenshot({path:path.join(screenshots,'LAB017E6-'+width+'-column-sources.png')});
      assert.deepEqual(syntheticNavigations,[],'opening an article never fetches source URLs');
      if(width===1365){
        permitSyntheticNavigation=true;
        const [sourcePage]=await Promise.all([page.waitForEvent('popup'),links.first().click()]);
        await sourcePage.getByRole('heading',{name:'合成の原典 B'}).waitFor();
        assert.equal(new URL(sourcePage.url()).hash,target.hash);
        assert.deepEqual(syntheticNavigations,[target.origin+target.pathname+target.search]);
        await sourcePage.close();
        permitSyntheticNavigation=false;
      }
      await page.reload(); // Boot the reader from the direct #letter route.
      await checkColumn('direct');
      for(const [suffix,title] of [['no-sources','出典欄なしの既刊コラム'],['empty-sources','空の出典欄'],['invalid-sources','不適格な出典'],['invalid-whitespace','空白だけの出典']]){
        await page.goto(origin+'/index.html#letter/synthetic-column-'+suffix);
        await dialog.getByRole('heading',{name:title}).waitFor();
        assert.equal(await sources.count(),0,suffix+' has no phantom heading');
        assert.equal(await dialog.locator('a.src').count(),0,suffix+' has no unsafe/dummy/fallback links');
        assert.equal(await dialog.locator('.related [data-detail="'+articleB.id+'"]').count(),1,suffix+' retains related news');
      }
      await page.goto(origin+'/index.html#article/'+articleA.id);
      await dialog.getByRole('heading',{name:articleA.title}).waitFor();
      assert.equal(await sources.count(),0,'legacy news retains its single link');
      assert.deepEqual(await readLinks(dialog.locator('a.src')),expectedNews([legacy]));
      await close();
      await page.goto(origin+'/index.html#article/'+articleB.id);
      await dialog.getByRole('heading',{name:articleB.title}).waitFor();
      assert.deepEqual(await readLinks(sources.getByRole('link')),expectedNews(articleB.sources),'rich news keeps exact existing output');
      assert.deepEqual(errors,[],'browser errors');
      assert.deepEqual(unexpected,[],'unexpected requests');
      observations.push({width,standard,extraLarge,normal:true,direct:true,retainedSources:expected.length,
        linkOpen:width===1365?'intercepted-synthetic':'not-exercised',unexpected:unexpected.length});
    } finally { await context.close(); }
  }
  fs.writeFileSync(path.join(screenshots,'LAB017E6-sources-observed.json'),JSON.stringify(observations,null,2)+'\n');
  console.log('PASS LAB-017 E.6: list and direct routes, ordered/duplicate sources, news/old column compatibility, 3 widths, unexpected requests: 0');
}

async function verifyReadingAids(browser,origin,template,feed,config,digest) {
  const first='左の黄色い星を目印に、視線を右の淡い円へ移します。';
  const second='下の山形は背景です。これは架空の画面で、実ゲームの画面や実測ではありません。';
  const unchanged='既存の ** 記号はそのまま残します。';
  const prose=[first,second,unchanged].join('\n\n');
  const cases=['none','strong','figure','both','stale','unlisted','bad-strong','failed','no-registry'];
  const results=[]; let liveDiagramRequests=0;
  for (const width of [1320,390,320]) {
    const context=await browser.newContext({viewport:{width,height:880}, serviceWorkers:'block'});
    try {
      for (const kind of ['news','letter']) for (const mode of (width===1320?cases:cases.slice(0,4))) {
        const test=JSON.parse(feed);
        for(const item of test.articles){item.media=null; delete item.media_credit; delete item.media_source; delete item.media_rights;}
        const n=test.articles[0], id=kind==='news'?n.id:'synthetic-b1-column', field=kind==='news'?'details':'block:0';
        if(kind==='letter')test.editorial_letters=[{id,writer_id:'writer-a', related:[],title:'星を目印に、円を見つける',kind:'column',date:'2030-01-02',lead:'',blocks:[{title:'架空の画面を読む',text:prose}]}];
        else Object.assign(n,{details:prose,title:'星を目印に、円を見つける',media:'./assets/synthetic-avatar-a.svg',media_credit:'Fixture Press',media_source:'./about.html'});
        const item=kind==='news'?n:test.editorial_letters[0];
        const anchor={field,index:0,paragraph:first};
        const revision=JSON.stringify(kind==='news'?[[field,[first,second,unchanged]]]:[['lead',[]],[field,[first,second,unchanged]]]);
        const strong={...anchor,runs:[{kind:'strong',text:'左の黄色い星'},{kind:'plain',text:first.slice('左の黄色い星'.length)}]};
        if(mode!=='none') item.lab_b1={revision,strong:['strong','both','bad-strong'].includes(mode)?[strong]:[],figure:['figure','both','failed','no-registry','stale','unlisted'].includes(mode)?{...anchor,id:mode==='unlisted'?'unknown':'syn-figure'}:null};
        if(mode==='bad-strong') strong.runs[0].text='別の語';
        const staleSecond=second.replace('山形は背景','山形は判断の対象');
        if(mode==='stale') {
          const revised=[first,staleSecond,unchanged].join('\n\n');
          if(kind==='news')item.details=revised;else item.blocks[0].text=revised;
          item.lab_b1.revision=JSON.stringify(kind==='news'?[[field,[first,staleSecond,unchanged]]]:[['lead',[]],[field,[first,staleSecond,unchanged]]]);
        }
        const registry=mode==='no-registry'?null:{figures:{'syn-figure':{article:id,revision,field,index:0,paragraph:first,asset:'synthetic-artwork',alt:'黄色い星は左、淡い円は右、山形は下。',caption:'星と円の位置関係を示した説明図。',source:'編集部の合成資料',credit:'Fixture Press',basis:'illustration'}}};
        const data=JSON.stringify(test);
        const page=await context.newPage();
        const pending=[]; const errors=[];
        page.on("pageerror",error=>errors.push(String(error)));
        await page.addInitScript(({registry,doc,cfg})=>{
          if(registry)globalThis.__lab018B1Synthetic=registry;
          window.fetch=async input=>{
            const key=typeof input==='string'?input:input.url;
            const value=({'./data/site-config.json':cfg,'./data/feed.json':doc})[key];
            if(value===undefined)throw new Error('unexpected fixture request');
            return new Response(value,{status:200,headers:{'content-type':'application/json'}});
          };
        },{registry,doc:data,cfg:config});
        await page.route('**/*',route=>{
          const url=new URL(route.request().url());
          if(url.origin!==origin){pending.push(url.href);return route.abort();}
          if(url.pathname==='/index.html')return route.fulfill({contentType:'text/html; charset=utf-8',body:template.replace(digest(feed),digest(data))});
          if(url.pathname==='/assets/synthetic-artwork.svg'){
            liveDiagramRequests++;
            if(mode==='failed')return route.fulfill({status:404});
          }
          if(fixtureFiles.has(url.pathname)||emptyIcons.has(url.pathname))return route.continue();
          pending.push(url.href);return route.abort();
        });
        const old=liveDiagramRequests;
        await page.goto(origin+'/index.html#'+(kind==='news'?'article':'letter')+'/'+id);
        const body=page.locator(kind==='news'?'.detail-callout--details':'.letter-block').first();
        await body.waitFor();
        await page.locator('button[data-reader-size="standard"]').click();
        assert.equal(await page.locator('.reader-content').getAttribute('data-reader-size'),'standard');
        assert.deepEqual(await body.locator(':scope > p').allTextContents(),[first,mode==='stale'?staleSecond:second,unchanged],kind+'/'+mode+' exact paragraphs');
        assert.equal(await body.locator(':scope > p strong').count(),['strong','both'].includes(mode)?1:0,kind+'/'+mode+' bold');
        const expectFigure=['figure','both','failed'].includes(mode), figure=body.locator('.body-diagram');
        assert.equal(await figure.count(),Number(expectFigure),kind+'/'+mode+' figure count');
        if(kind==='news')assert.equal(await page.locator('.article-hero img[src$="/assets/synthetic-avatar-a.svg"]').count(),1,mode+' hero unchanged');
        if(expectFigure){
          assert.equal(await figure.evaluate(f=>f.previousElementSibling.textContent),first,kind+'/'+mode+' figure anchor');
          assert.match(await figure.locator('figcaption').innerText(),/説明用の架空図.*星と円.*合成資料/s,kind+'/'+mode+' caption and provenance');
          await figure.locator('img').evaluate(img=>{if(img.complete)return;return new Promise(resolve=>{img.addEventListener('load',resolve,{once:true});img.addEventListener('error',resolve,{once:true});});});
          assert.equal(await figure.locator('img').evaluate(img=>img.naturalWidth>0),mode!=='failed');
          if(mode==='failed'){
            assert.match(await figure.locator('figcaption').innerText(),/星と円の位置関係.*合成資料.*Fixture Press/s,'404 keeps the approved caption, source and credit');
            assert.equal(await figure.locator('img').getAttribute('alt'),'黄色い星は左、淡い円は右、山形は下。');
          }
        } else {
          assert.equal(liveDiagramRequests,old,kind+'/'+mode+' ineligible asset not fetched');
          assert.ok(!(await body.innerText()).includes('星と円の位置関係を示した説明図。'),kind+'/'+mode+' no expired caption');
        }
        assert.deepEqual(pending,[]);
        assert.ok(await page.locator('.reader-content').evaluate(el=>el.scrollWidth<=el.clientWidth+1),kind+'/'+mode+' width '+width);
        if(cases.indexOf(mode)<4){
          const label='LAB018B1-'+width+'-'+kind+'-'+mode;
          await body.screenshot({path:path.join(screenshots,label+'.png')});
          results.push({width,kind,mode,html:await body.innerHTML()});
        }
        if(width!==1320){
          await page.locator('button[data-reader-size="xlarge"]').click();
          assert.equal(await page.locator('.reader-content').getAttribute('data-reader-size'),'xlarge');
          assert.ok(await page.locator('.reader-content').evaluate(el=>el.scrollWidth<=el.clientWidth+1),kind+'/'+mode+' max size '+width);
        }
        assert.deepEqual(errors,[]);
        await page.close();
      }
    } finally {await context.close();}
  }
  fs.writeFileSync(path.join(screenshots,'LAB018B1-rendered.json'),JSON.stringify(results,null,2));
  console.log('PASS LAB-018 B.1: 24 width × kind × variant samples; 10 rejection/failure checks');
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
