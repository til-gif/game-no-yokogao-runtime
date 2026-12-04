(() => {
  'use strict';
  const W = 1200;
  const H = 1500;
  const COLORS = { ink: '#172c38', paper: '#f7f2e7', green: '#135b5a', mint: '#a9d0c6', orange: '#e5824a', pale: '#e5efec', white: '#fffdf7', line: '#c7d2cc', muted: '#5d6c70' };
  const VOICES = {
    observer: { label: '観察する編集部', descriptor: 'いつもの景色にある、小さな変化を見つけます。' },
    systems: { label: '仕組みを考える編集部', descriptor: '暮らしを支える工夫の背景をたどります。' },
    neighbor: { label: '読者に寄り添う編集部', descriptor: '読んだ人の一日につながる話を届けます。' }
  };
  const TEMPLATES = {
    cover: { title: '表紙型', kind: 'LEAD STORY FIRST', summary: '主役の記事に大きく目を向ける構成。' },
    list: { title: '一覧型', kind: 'EQUAL HEADLINES', summary: '収録ニュースを同じ大きさで並べる構成。' },
    hybrid: { title: '中間型 · 採用候補', kind: 'EDITOR NOTE + LEAD + INDEX', summary: 'ひとことと主役を先に見せ、見どころと全件数を添える構成。' }
  };

  function normalizeEdition(raw, count) {
    if (![5, 7, 10].includes(Number(count))) throw new Error('記事数は5・7・10から選んでください');
    if (!raw || !Array.isArray(raw.articles) || raw.articles.length < Number(count)) throw new Error('号データが足りません');
    const articles = raw.articles.slice(0, Number(count)).map((article, index) => ({
      id: String(article.id), title: String(article.title), dek: String(article.dek || ''),
      category: String(article.category || '朝刊'), lead: Boolean(article.lead) || index === 0,
      hasArtwork: Boolean(article.artwork)
    }));
    const lead = articles.find(article => article.lead) || articles[0];
    return { date: String(raw.edition_date), label: String(raw.edition_label), articles, leadId: lead.id };
  }

  function buildPostText(edition, voice, comment, templateId = 'hybrid') {
    const safeComment = String(comment || '').trim().slice(0, templateId === 'hybrid' ? 48 : 120);
    const headlineList = edition.articles.map(article => article.title);
    const lead = edition.articles.find(article => article.id === edition.leadId) || edition.articles[0];
    const cta = '朝刊を読む →';
    if (templateId === 'hybrid') {
      const hook = safeComment ? `「${safeComment}」` : voice.descriptor;
      const text = [hook, `今朝の主役：${lead.title}`, `全${edition.articles.length}記事を掲載`, cta].join('\n');
      return { text, headlineList, cta, leadTitle: lead.title };
    }
    const text = [
      `【${edition.label}｜${edition.date}】`,
      `${voice.label}から、今朝の見どころをお届けします。`,
      safeComment ? `編集部のひとこと：${safeComment}` : voice.descriptor,
      `収録ニュース ${edition.articles.length}本。`,
      cta
    ].join('\n');
    return { text, headlineList, cta, leadTitle: lead.title };
  }

  function wrapText(ctx, text, x, y, width, lineHeight, maxLines, color) {
    let lines = [];
    let line = '';
    for (const character of Array.from(text)) {
      if (line && ctx.measureText(line + character).width > width) { lines.push(line); line = character; }
      else line += character;
    }
    if (line) lines.push(line);
    const overflow = lines.length > maxLines;
    if (overflow) {
      lines = lines.slice(0, maxLines);
      let finalLine = lines[maxLines - 1];
      while (finalLine && ctx.measureText(finalLine + '…').width > width) finalLine = finalLine.slice(0, -1);
      lines[maxLines - 1] = finalLine + '…';
    }
    ctx.fillStyle = color;
    lines.forEach((part, index) => ctx.fillText(part, x, y + index * lineHeight));
    return { lines, overflow };
  }

  function measuredLineCount(ctx, text, width) {
    let count = 1, line = '';
    for (const character of Array.from(text)) {
      if (line && ctx.measureText(line + character).width > width) { count++; line = character; }
      else line += character;
    }
    return count;
  }

  function prepareCanvas(canvas) {
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.textBaseline = 'top';
    ctx.fillStyle = COLORS.paper;
    ctx.fillRect(0, 0, W, H);
    return ctx;
  }

  function drawBase(ctx, edition, voice, template) {
    ctx.fillStyle = COLORS.ink; ctx.fillRect(0, 0, W, 190);
    ctx.fillStyle = COLORS.orange; ctx.fillRect(0, 0, 18, H);
    ctx.fillStyle = COLORS.mint; ctx.font = '700 21px sans-serif'; ctx.fillText('MORNING EDITION · SYNTHETIC LAB', 62, 42);
    ctx.fillStyle = COLORS.white; ctx.font = '700 48px sans-serif'; ctx.fillText(edition.label, 62, 80);
    ctx.fillStyle = COLORS.mint; ctx.font = '600 25px sans-serif'; ctx.fillText(`${edition.date}　／　${edition.articles.length} STORIES`, 64, 145);
    ctx.fillStyle = COLORS.green; ctx.font = '700 20px sans-serif'; ctx.fillText(template.kind, 64, 218);
    ctx.fillStyle = COLORS.muted; ctx.font = '500 21px sans-serif'; ctx.fillText(voice.label, 64, 252);
    ctx.fillStyle = COLORS.line; ctx.fillRect(64, 292, 1072, 2);
  }

  function drawFallback(ctx, article, x, y, size) {
    ctx.save();
    ctx.fillStyle = article.hasArtwork ? COLORS.pale : '#f2d6c3';
    ctx.beginPath(); ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = article.hasArtwork ? COLORS.green : '#9a4a2a';
    ctx.beginPath(); ctx.arc(x + size * .38, y + size * .42, size * .16, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(x + size * .3, y + size * .63, size * .43, size * .1);
    ctx.restore();
  }

  function drawArticle(ctx, article, options) {
    const { x, y, width, height, index, prominent = false } = options;
    ctx.fillStyle = prominent ? '#e1eee8' : COLORS.white;
    ctx.fillRect(x, y, width, height - 12);
    ctx.fillStyle = prominent ? COLORS.orange : COLORS.green;
    ctx.fillRect(x, y, 8, height - 12);
    const badge = Math.min(52, Math.max(34, height * .34));
    drawFallback(ctx, article, x + 24, y + 20, badge);
    const left = x + 24 + badge + 18;
    const availableWidth = width - (left - x) - 22;
    ctx.fillStyle = COLORS.muted; ctx.font = `700 ${prominent ? 19 : 16}px sans-serif`;
    ctx.fillText(`${String(index + 1).padStart(2, '0')}　${article.category}${article.hasArtwork ? '' : ' · 挿絵なし／図形で代替'}`, left, y + 18);
    let titleFont = prominent ? 32 : Math.max(17, Math.min(25, height * .18));
    let maxLines = Math.max(2, Math.floor((height - 70) / (titleFont * 1.22)));
    ctx.font = `700 ${titleFont}px sans-serif`;
    while (measuredLineCount(ctx, article.title, availableWidth) > maxLines && titleFont > 14) {
      titleFont--;
      ctx.font = `700 ${titleFont}px sans-serif`;
      maxLines = Math.max(2, Math.floor((height - 70) / (titleFont * 1.22)));
    }
    const wrapped = wrapText(ctx, article.title, left, y + 47, availableWidth, titleFont * 1.22, maxLines, COLORS.ink);
    return { overflow: wrapped.overflow, lines: wrapped.lines.length };
  }

  function drawQuote(ctx, comment, voice) {
    ctx.fillStyle = '#e5efec'; ctx.fillRect(64, 600, 1072, 132);
    ctx.fillStyle = COLORS.green; ctx.font = '700 18px sans-serif'; ctx.fillText('編集部のひとこと', 88, 620);
    const quote = String(comment || '').trim().slice(0, 48) || voice.descriptor;
    ctx.font = '700 29px sans-serif';
    wrapText(ctx, `「${quote}」`, 88, 654, 1010, 35, 2, COLORS.ink);
  }

  function drawFooter(ctx) {
    ctx.fillStyle = COLORS.ink; ctx.fillRect(0, 1410, W, 90);
    ctx.fillStyle = COLORS.mint; ctx.font = '700 26px sans-serif'; ctx.fillText('朝刊を読む →', 64, 1439);
    ctx.fillStyle = COLORS.white; ctx.font = '500 16px sans-serif'; ctx.fillText('架空の研究用投稿イメージ', 845, 1446);
  }

  function paint(ctx, templateId, edition, voice, comment) {
    const template = TEMPLATES[templateId];
    if (!template) throw new Error('カードの型が見つかりません');
    drawBase(ctx, edition, voice, template);
    let overflowCount = 0;
    const renderedArticleIds = [];
    if (templateId === 'cover') {
      const lead = edition.articles.find(article => article.id === edition.leadId) || edition.articles[0];
      renderedArticleIds.push(lead.id);
      const leadIndex = edition.articles.indexOf(lead);
      ctx.fillStyle = '#f0d8c6'; ctx.fillRect(64, 320, 1072, 330);
      drawFallback(ctx, lead, 82, 344, 112);
      ctx.fillStyle = '#8a492c'; ctx.font = '700 21px sans-serif'; ctx.fillText('TODAY’S LEAD', 224, 350);
      ctx.fillStyle = COLORS.ink; ctx.font = '700 40px sans-serif';
      const main = wrapText(ctx, lead.title, 224, 396, 875, 47, 4, COLORS.ink); if (main.overflow) overflowCount++;
      ctx.fillStyle = COLORS.muted; ctx.font = '500 21px sans-serif'; ctx.fillText(lead.dek.slice(0, 58), 224, 590);
      const remaining = edition.articles.filter(article => article.id !== lead.id);
      const cols = 2; const gap = 14; const colWidth = (1072 - gap) / 2;
      const rowHeight = Math.min(142, Math.floor((730 - Math.ceil(remaining.length / cols) * gap) / Math.ceil(remaining.length / cols)));
      remaining.forEach((article, idx) => {
        const col = idx % cols, row = Math.floor(idx / cols);
        const result = drawArticle(ctx, article, { x: 64 + col * (colWidth + gap), y: 680 + row * (rowHeight + gap), width: colWidth, height: rowHeight, index: edition.articles.indexOf(article) });
        renderedArticleIds.push(article.id);
        if (result.overflow) overflowCount++;
      });
    } else if (templateId === 'list') {
      const cols = 2; const gapX = 16, gapY = 15; const colWidth = (1072 - gapX) / 2;
      const rows = Math.ceil(edition.articles.length / cols);
      const rowHeight = Math.min(211, Math.floor((1072 - gapY * (rows - 1)) / rows));
      edition.articles.forEach((article, idx) => {
        const result = drawArticle(ctx, article, { x: 64 + (idx % cols) * (colWidth + gapX), y: 322 + Math.floor(idx / cols) * (rowHeight + gapY), width: colWidth, height: rowHeight, index: idx });
        renderedArticleIds.push(article.id);
        if (result.overflow) overflowCount++;
      });
    } else {
      const lead = edition.articles.find(article => article.id === edition.leadId) || edition.articles[0];
      const leadIndex = edition.articles.indexOf(lead);
      renderedArticleIds.push(lead.id);
      const result = drawArticle(ctx, lead, { x: 64, y: 322, width: 1072, height: 250, index: leadIndex, prominent: true });
      if (result.overflow) overflowCount++;
      drawQuote(ctx, comment, voice);
      const remaining = edition.articles.filter(article => article.id !== lead.id);
      const teasers = remaining.slice(0, 4);
      const cols = 2; const gapX = 16, gapY = 14; const colWidth = (1072 - gapX) / 2;
      const rows = Math.ceil(teasers.length / cols);
      const rowHeight = Math.min(290, Math.floor((635 - gapY * Math.max(0, rows - 1)) / rows));
      ctx.fillStyle = COLORS.green; ctx.font = '700 21px sans-serif';
      ctx.fillText('今日の見どころ', 64, 754);
      const moreCount = edition.articles.length - 1 - teasers.length;
      if (moreCount > 0) {
        ctx.textAlign = 'right';
        ctx.fillStyle = COLORS.muted;
        ctx.fillText(`ほか ${moreCount} 記事も掲載`, 1136, 754);
        ctx.textAlign = 'left';
      }
      teasers.forEach((article, idx) => {
        const result = drawArticle(ctx, article, { x: 64 + (idx % cols) * (colWidth + gapX), y: 792 + Math.floor(idx / cols) * (rowHeight + gapY), width: colWidth, height: rowHeight, index: edition.articles.indexOf(article) });
        renderedArticleIds.push(article.id);
        if (result.overflow) overflowCount++;
      });
    }
    drawFooter(ctx);
    const renderedStories = edition.articles.filter(article => renderedArticleIds.includes(article.id));
    const moreCount = templateId === 'hybrid' ? edition.articles.length - renderedArticleIds.length : 0;
    return { overflowCount, renderedArticleIds, shownHeadlineCount: renderedArticleIds.length, moreCount, fallbackCount: renderedStories.filter(article => !article.hasArtwork).length };
  }

  async function renderCard(canvas, templateId, edition, voice, comment) {
    const start = performance.now();
    const ctx = prepareCanvas(canvas);
    const drawn = paint(ctx, templateId, edition, voice, comment);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNGを生成できませんでした');
    const elapsedMs = Math.round((performance.now() - start) * 10) / 10;
    const result = { blob, elapsedMs, pngBytes: blob.size, includedCount: edition.articles.length, shownHeadlineCount: drawn.shownHeadlineCount, moreCount: drawn.moreCount, fallbackCount: drawn.fallbackCount, overflowCount: drawn.overflowCount, renderedArticleIds: drawn.renderedArticleIds };
    window.LabMorningPromo.lastRenderReport = { template: templateId, elapsedMs, pngBytes: blob.size, includedCount: edition.articles.length, shownHeadlineCount: drawn.shownHeadlineCount, moreCount: drawn.moreCount, fallbackCount: drawn.fallbackCount, overflowCount: drawn.overflowCount };
    return result;
  }

  function textElement(tag, className, value) { const element = document.createElement(tag); if (className) element.className = className; element.textContent = value; return element; }
  const fixtureReady = fetch('../data/lab-002-morning.json').then(response => { if (!response.ok) throw new Error('合成記事データを読み込めません'); return response.json(); });
  let updateSequence = 0;

  async function update() {
    const sequence = ++updateSequence;
    const cards = document.querySelector('#cards');
    const error = document.querySelector('#generationError');
    const select = document.querySelector('#articleCount');
    const voice = VOICES[document.querySelector('#editorVoice').value];
    const comment = document.querySelector('#editorComment').value;
    error.hidden = true; cards.replaceChildren();
    try {
      const raw = await fixtureReady;
      if (sequence !== updateSequence) return;
      const edition = normalizeEdition(raw, Number(select.value));
      document.querySelector('#currentCount').textContent = `${edition.articles.length}記事を収録`;
      for (const templateId of Object.keys(TEMPLATES)) {
        const card = document.createElement('article'); card.className = 'package'; card.dataset.template = templateId;
        const info = document.createElement('header'); info.className = 'package-head';
        info.append(textElement('p', 'kind', TEMPLATES[templateId].kind), textElement('h3', '', TEMPLATES[templateId].title), textElement('p', '', TEMPLATES[templateId].summary));
        if (templateId === 'hybrid') info.append(textElement('p', 'candidate-label', '優先順：ひとこと → 主役 → 見どころ → 全件数 → 誘導'));
        const preview = document.createElement('div'); preview.className = 'phone-preview';
        preview.append(textElement('p', 'timeline-label', 'スマートフォンのタイムライン相当 · 350 px'));
        const canvas = document.createElement('canvas'); canvas.className = 'card-image'; canvas.setAttribute('aria-label', `${TEMPLATES[templateId].title} のカード画像`);
        const image = document.createElement('img'); image.className = 'card-image'; image.alt = `${TEMPLATES[templateId].title}。${edition.articles.length}件の架空ニュースを収録。`; image.hidden = true;
        preview.append(canvas, image);
        const copy = document.createElement('div'); copy.className = 'package-copy';
        copy.append(textElement('p', 'post-label', '投稿文 · 編集部の声 · ひとこと'));
        const post = buildPostText(edition, voice, comment, templateId);
        copy.append(textElement('p', 'post-copy', post.text));
        const teaserCount = templateId === 'hybrid' ? Math.min(edition.articles.length, 5) : edition.articles.length;
        copy.append(textElement('p', 'post-label', `画像で ${teaserCount}件を紹介 · 全${post.headlineList.length}件`));
        const list = document.createElement('ol'); list.className = 'story-index';
        post.headlineList.forEach((title, index) => list.append(textElement('li', '', `${String(index + 1).padStart(2, '0')}　${title}`)));
        copy.append(list, textElement('p', 'cta-preview', post.cta));
        const actions = document.createElement('div'); actions.className = 'package-actions';
        const button = textElement('button', 'download', 'PNGを保存'); button.type = 'button';
        const metric = textElement('span', 'metrics', '生成中…');
        actions.append(button, metric); copy.append(actions); card.append(info, preview, copy); cards.append(card);
        const rendered = await renderCard(canvas, templateId, edition, voice, comment);
        if (sequence !== updateSequence) return;
        const objectUrl = URL.createObjectURL(rendered.blob); image.src = objectUrl; image.hidden = false; canvas.hidden = true;
        button.addEventListener('click', () => { const link = document.createElement('a'); link.href = objectUrl; link.download = `lab002-${templateId}-${edition.articles.length}-stories.png`; link.click(); });
        metric.textContent = `${rendered.elapsedMs} ms · ${(rendered.pngBytes / 1024).toFixed(1)} KB · 画像 ${rendered.shownHeadlineCount}件／全${rendered.includedCount}件 · ほか ${rendered.moreCount}件 · 図形代替 ${rendered.fallbackCount}件`;
      }
    } catch (failure) {
      if (sequence !== updateSequence) return;
      error.textContent = `${failure.message}。記事の発行には影響しません。`;
      error.hidden = false;
    }
  }

  document.querySelector('#articleCount').addEventListener('change', update);
  document.querySelector('#editorVoice').addEventListener('change', update);
  let commentTimer;
  document.querySelector('#editorComment').addEventListener('input', () => {
    clearTimeout(commentTimer);
    commentTimer = setTimeout(update, 180);
  });
  window.LAB_MORNING_FIXTURE = null;
  fixtureReady.then(raw => { window.LAB_MORNING_FIXTURE = raw; return update(); }).catch(error => { document.querySelector('#generationError').textContent = error.message; document.querySelector('#generationError').hidden = false; });
  window.LabMorningPromo = { normalizeEdition, buildPostText, renderCard, TEMPLATES, VOICES };
})();
