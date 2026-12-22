
'use strict';
function sameFeedData(a,b){
 if(a===b)return true;
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 const keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameFeedData(a[key],b[key]));
}
function withoutImage(article){
 const {media,media_credit,media_source,media_rights,...rest}=article;
 return {...rest,media:null};
}
const protectedImageFeeds=new WeakSet();
// HTML pins the post-build reader (SRI), style and exact feed bytes.
// A changed image-only field must invalidate the pair, even if projections match.
async function matchesFeed(bytes,pin){
 if(!/^[0-9a-f]{64}$/.test(pin))return false;
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')===pin;
}
function decodeFeed(bytes){
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
async function selectImageFeed(fallback,bytes,signal){
 const textOnly=()=>({...fallback,articles:fallback.articles.map(withoutImage)});
 try{
  const pins=document.querySelectorAll('meta[name="yokogao-runtime-image-scope"]');
  const validSRI=node=>/^sha256-[A-Za-z0-9+/]{43}=$/.test(node?.integrity);
  if(pins.length!==1||pins[0].content!=='v2'||
     !validSRI(document.querySelector('script[src][defer]'))||
     !validSRI(document.querySelector('link[rel="stylesheet"]'))||
     getComputedStyle(document.documentElement).getPropertyValue('--image-scope-runtime').trim()!=='v2'||
     !await matchesFeed(bytes,pins[0].dataset.feed))return textOnly();
  const scoped=pins[0].dataset.scoped;
  // Legacy readers may only receive a separately vetted compatibility projection.
  if(fallback.articles.some(a=>a.media_rights?.display_scope!==undefined))return textOnly();
  if(scoped==='none')return Object.hasOwn(fallback,'image_scope_sha256')?textOnly():fallback;
  if(!/^[0-9a-f]{64}$/.test(scoped)||fallback.image_scope_sha256!==scoped)return textOnly();
  const response=await fetch('./data/feed-image-scope-v1.json',{cache:'no-store',redirect:'error',signal});
  if(!response.ok)return textOnly();
  const raw=await response.arrayBuffer();
  if(!await matchesFeed(raw,scoped))return textOnly();
  const feed=decodeFeed(raw);
  if(!Array.isArray(feed.articles)||Object.hasOwn(feed,'image_scope_sha256'))return textOnly();
  let restricted=0;
  const articles=feed.articles.map(a=>{
   if(a.media_rights?.display_scope===undefined)return a;
   if(a.media_rights.display_scope!=='article_only')throw new Error('invalid image scope');
   restricted++;
   return withoutImage(a);
  });
  if(!restricted||!sameFeedData(fallback,{...feed,articles,image_scope_sha256:scoped}))return textOnly();
  protectedImageFeeds.add(feed);
  return feed;
 }catch{return textOnly();}
}
async function loadFeed(){
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),12000);
 try{
  const noticeMode=document.querySelector('meta[name="runtime-lab-correction-notices"]')?.content||'optional';
  if(noticeMode!=='optional'&&noticeMode!=='required')throw new Error('correction notice mode invalid');
  const [configResponse,response,noticeResponse]=await Promise.all([
   fetch('./data/site-config.json',{cache:'no-store',signal:controller.signal}),
   fetch('./data/feed.json',{cache:'no-store',signal:controller.signal}),
   noticeMode==='required'?fetch('./data/correction-notices.json',{cache:'no-store',signal:controller.signal}):Promise.resolve(null)
  ]);
  if(!configResponse.ok)throw new Error('site config HTTP '+configResponse.status);
  if(!response.ok)throw new Error('feed HTTP '+response.status);
  const config=await configResponse.json();
  const bytes=await response.arrayBuffer();
  const fallback=decodeFeed(bytes);
  if(config.schema_version!=='1.0'||typeof config.brand?.name!=='string'||!config.brand.name.trim()||!Array.isArray(config.writers)||!['mock','youtube'].includes(config.video?.mode)||typeof config.storage_namespace!=='string'||!/^[-a-z0-9]+$/.test(config.storage_namespace))throw new Error('site config format invalid');
  if(fallback.schema_version!=='1.0'||!Array.isArray(fallback.articles)||!Array.isArray(fallback.editorial_letters))throw new Error('記事データの形式が不正です');
  const notices=noticeResponse?await readCorrectionNotices(noticeResponse,noticeMode,fallback.articles):[];
  const data=await selectImageFeed(fallback,bytes,controller.signal);
  if(new Set(data.articles.map(x=>x.id)).size!==data.articles.length)throw new Error('記事IDが重複しています');
  data.correction_notices=notices;
  launchSite(data,config);
 }catch(error){
  console.error('Runtime load failed',error);
  document.getElementById('main').innerHTML='<div class="loadscreen" role="alert"><h2>記事を読み込めませんでした</h2><p>通信環境をご確認ください。</p><button id="retryLoad">もう一度試す</button></div>';
  document.getElementById('retryLoad').addEventListener('click',loadFeed);
 }finally{clearTimeout(timeout)}
}
async function readCorrectionNotices(response,mode,articles){
 const required=mode==='required';
 if(mode!=='optional'&&!required)throw new Error('correction notice mode invalid');
 const contentType=(response.headers.get('content-type')||'').split(';',1)[0].trim().toLowerCase();
 let notices;
 if(!response.ok){
  if(response.status===404&&!required)notices=[];
  else throw new Error('correction notices HTTP '+response.status);
 }else if(contentType==='application/json')notices=await response.json();
 else if(contentType==='text/html'&&!required)notices=[]; // Cloudflare Pages SPA fallback for older sites.
 else throw new Error('correction notices content type invalid');
 if(!Array.isArray(notices)||notices.some(n=>!n||Object.keys(n).sort().join(',')!=='article_id,corrected_at,summary'||!articles.some(a=>a.id===n.article_id)||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/.test(n.corrected_at)||typeof n.summary!=='string'||!n.summary.trim()||Array.from(n.summary).length>240))throw new Error('訂正表示データの形式が不正です');
 if(required&&!notices.length)throw new Error('required correction notice missing');
 return notices;
}
function launchSite(DATA,SITE){

'use strict';
const articles=DATA.articles,letters=DATA.editorial_letters,writers=SITE.writers;
const liveReaderEdition=DATA.publication_state==='live'&&DATA.is_sample===false;
const state={view:'home',home:'flash',filter:'all',query:'',day:'all',writer:'all',saved:new Set(),read:new Set(),readerSize:'standard'};
function storageGet(k,defaultValue){try{return JSON.parse(localStorage.getItem(k))??defaultValue}catch(e){return defaultValue}}
function storagePut(k,value){try{localStorage.setItem(k,JSON.stringify(value))}catch(e){}}
const storageKey=(kind,version)=>SITE.storage_keys?.[kind]||`${SITE.storage_namespace}-${kind}-v${version}`;
 state.saved=new Set(storageGet(storageKey('saved','01'),[]));state.read=new Set(storageGet(storageKey('read','03'),[]));
const readerSizes=['small','standard','large','xlarge'];
const readerLabels={small:'小',standard:'標準',large:'大',xlarge:'特大'};
const readerScale={small:.9,standard:1,large:1.2,xlarge:1.4};
const readerTextBaseline=new WeakMap();
const storedReaderSize=storageGet(storageKey('reader-size','01'),'standard');
state.readerSize=readerSizes.includes(storedReaderSize)?storedReaderSize:'standard';
document.documentElement.classList.toggle('light',storageGet(storageKey('palette','03'),'light')!=='dark');document.title=SITE.brand.title||SITE.brand.name;document.querySelector('.logo').textContent=SITE.brand.name;document.querySelector('meta[name=description]')?.setAttribute('content',SITE.brand.description||'')
const safeUrl=u=>{try{const value=String(u);const x=new URL(value,location.href);return (x.origin===location.origin&&/^\.\.?\//.test(value))||x.protocol==='https:'?x.href:'#'}catch{return '#'}};
const brandPicture=document.getElementById('brandPicture');const brandImage=document.getElementById('brandImage');
if(SITE.brand.logo&&brandPicture&&brandImage&&safeUrl(SITE.brand.logo)!=='#'){brandImage.src=safeUrl(SITE.brand.logo);brandImage.alt=SITE.brand.name;brandPicture.hidden=false;document.querySelector('.logo').hidden=true}
if(SITE.footer?.disclaimer)document.querySelector('[data-site-disclaimer]').textContent=SITE.footer.disclaimer;
if(SITE.footer?.about_label)document.querySelector('[data-about-link]').textContent=SITE.footer.about_label;
if(SITE.footer?.about_href)document.querySelector('[data-about-link]').setAttribute('href',safeUrl(SITE.footer.about_href));
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const item=id=>articles.find(x=>x.id===id)||letters.find(x=>x.id===id);
const isLetter=x=>!!x.blocks;
const writerFor=x=>writers.find(w=>w.id===x.writer_id);
const writerStyle=w=>/^writer-[a-z]$/.test(w?.style_slot||w?.id||'')?(w.style_slot||w.id):'writer-desk';
function writerAvatar(w){return w?.portrait?`<img class="writer-symbol writer-avatar" src="${esc(safeUrl(w.portrait))}" alt="" aria-hidden="true">`:'<span class="writer-symbol" aria-hidden="true">✦</span>'}
function writerBadge(x,clickable=false){const w=writerFor(x);if(!w){if(x?.writer_id==='desk')return '<span class="writer-byline writer-desk"><span>編集部</span></span>';return '';}const text=`${writerAvatar(w)}<span>${esc(w.name)}</span><small>${esc(w.beat)}</small>`;const col=clickable?writerColumnFor(w.id,x.id):null;return col?`<button class="writer-byline writer-${esc(writerStyle(w))}" data-letter="${esc(col.id)}" aria-label="${esc(w.name)}のコラムを読む">${text}<span aria-hidden="true">↗</span></button>`:`<span class="writer-byline writer-${esc(writerStyle(w))}">${text}</span>`}

/* Guides are fact-oriented editorial work with an explicitly attributed explainer. */
function guideIcon(kind){
 const base='<svg class="guide-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
 return kind==='book'
 ?base+'<path d="M12 6.6c-2.5-1.6-5.3-1.9-9-1v13c3.7-.9 6.5-.6 9 1 2.5-1.6 5.3-1.9 9-1v-13c-3.7-.9-6.5-.6-9 1Z"/><path d="M12 6.6v13"/></svg>'
 :base+'<path d="M8 3.5h8l4 4v13H4v-13Z"/><path d="M8 12h8M8 16h5M16 3.5v4h4"/></svg>';
}
function guideOwner(explanation){
 const w=writers.find(w=>w.id===explanation?.writer_id);
 return '<span class="guide-owner">案内：'+(w?writerBadge({writer_id:w.id}):'編集部')+'</span>';
}
function shortGuideHeading(a){
 return '<div class="guide-section-head">'+guideIcon('brief')+'<span>ここだけ知ればOK</span>'+guideOwner(a.explain)+'</div><strong class="guide-question">'+esc(a.explain.question)+'</strong>';
}

function writerFilters(){return `<div class="writer-filters" aria-label="書き手で絞る">${[['all','全員'],...writers.map(w=>[w.id,w.name+' · '+w.beat])].map(([k,label])=>`<button class="writer-filter ${state.writer===k?'on':''}" data-writer="${esc(k)}" aria-pressed="${state.writer===k}">${esc(label)}</button>`).join('')}</div>`}
function writerProfiles(){return `<div class="writer-profiles">${writers.map(w=>`<button class="writer-profile writer-${esc(writerStyle(w))}" data-writer="${esc(w.id)}"><span>${writerAvatar(w)} ${esc(w.name)} <small>${esc(w.beat)}</small></span><strong>${esc(w.short)}</strong><small>${esc(w.personality)}</small></button>`).join('')}</div>`}
function savedControl(x,small=false){return `<button type="button" class="${small?'':'btn '}${state.saved.has(x.id)?'saved mark':''}" data-save="${esc(x.id)}" aria-pressed="${state.saved.has(x.id)}">${state.saved.has(x.id)?'♥ 保存済み':'♡ あとで見る'}</button>`}
function safePictureUrl(value){
 const result=safeUrl(value);
 if(result==='#')return result;
 const url=new URL(result);
 return url.username||url.password||url.origin==='null'?'#':result;
}
function allowPicture(x,where){
 if(typeof x?.media!=='string'||!x.media.trim()||safePictureUrl(x.media)==='#'||typeof x.media_credit!=='string'||!x.media_credit.trim()||typeof x.media_source!=='string'||!x.media_source.trim()||safePictureUrl(x.media_source)==='#')return false;
 if(x.media_rights===undefined)return true; // legacy public row only; C intake must enforce provenance
 if(!x.media_rights||typeof x.media_rights!=='object'||Array.isArray(x.media_rights)||x.media_rights.evidence!==x.media_source)return false;
 const scope=x.media_rights.display_scope;
 return scope===undefined||(scope==='article_only'&&where==='detail'&&protectedImageFeeds.has(DATA));
}
function mediaCredit(x){return x.media&&x.media_credit&&x.media_source?`<div class="media-credit">画像：<a href="${esc(safeUrl(x.media_source))}" target="_blank" rel="noopener noreferrer">${esc(x.media_credit)}（出典）↗</a></div>`:''}
/* A missing/held screenshot uses a generic editorial backdrop, never fake gameplay. */
function mediaFallback(x,placement='cover'){
 const where=['cover','compact','detail'].includes(placement)?placement:'cover';
 const author=writerStyle(writerFor(x));
 const mark='<span class="editorial-fallback-mark editorial-fallback-star" aria-hidden="true">✦</span>';
 const type=({'tech':'TECH / GAME','rpg':'RPG / GAME','release':'RELEASE / GAME','news':'NEWS / GAME'})[x.genre]||'GAME NEWS';
 return '<div class="editorial-fallback editorial-fallback--'+where+' editorial-fallback--'+author+'" role="img" aria-label="'+esc(SITE.brand.name)+'の編集部デザイン背景（記事写真ではありません）">'
  +'<span class="editorial-fallback-brand">'+esc(SITE.brand.name)+'</span>'+mark
  +'<span class="editorial-fallback-type">'+esc(type)+'</span></div>';
}
function thumb(x){
 return x.media
  ?'<div class="thumb" data-article-id="'+esc(x.id)+'"><img src="'+esc(safeUrl(x.media))+'" alt="" loading="lazy" referrerpolicy="no-referrer"></div>'
  :mediaFallback(x,'compact');
}
function cover(x){
 if(!x.media){
  const backdrop=mediaFallback(x,'cover');
  const reviewNote=!liveReaderEdition?'<div class="unlicensed-media"><span>ニュース画像は掲載確認待ち</span></div>':'';
  return '<div class="editorial-fallback-shell">'+backdrop
    +(x.video?'<button class="play fallback-play" data-play="'+esc(x.id)+'"><i>▶</i>公式動画を見る</button>':'')
    +'</div>'+reviewNote;
 }
 return '<div class="visual" data-article-id="'+esc(x.id)+'"><img src="'+esc(safeUrl(x.media))+'" loading="lazy" referrerpolicy="no-referrer" alt="'+esc(x.title)+'の関連画像">'
  +'<span class="placeholder">'+esc(x.title)+'</span>'
  +(x.video?'<button class="play" data-play="'+esc(x.id)+'"><i>▶</i>公式動画を見る</button>':'')+'</div>';
}
document.addEventListener('error',event=>{
 const el=event.target;
 if(!(el instanceof HTMLImageElement))return;
 if(el.closest('#imageLightbox')){
  closeZoom();
  return;
 }
 const small=el.closest('.thumb');
 if(small){
  const a=articles.find(x=>x.id===small.dataset.articleId);
  small.insertAdjacentHTML('afterend',mediaFallback(a||{},'compact'));
  small.closest('article')?.querySelector('.media-credit')?.remove();small.remove();
  return;
 }
 const hero=el.closest('.article-hero');
 if(hero){
  const a=articles.find(x=>x.id===hero.dataset.articleId);
  hero.insertAdjacentHTML('afterend',mediaFallback(a||{},'detail'));
  hero.remove();
  return;
 }
 const visual=el.closest('.visual');
 if(visual){
  const another=el.getAttribute('data-fallback');
  if(another&&!el.dataset.tried){el.dataset.tried='1';el.src=another;return;}
  const a=articles.find(x=>x.id===visual.dataset.articleId);
  const block=visual.closest('.photo-block');
  (block||visual).insertAdjacentHTML('afterend',a?cover({...a,media:null}):mediaFallback({},'cover'));
  (block||visual).remove();
 }
},true);
function featureCard(x,first){if(!allowPicture(x,"feature"))x={...x,media:null};return `<article class="story ${first?'featured':''} ${!x.media?'image-free':''}">${x.media?`<div class="photo-block">${cover(x)}${mediaCredit(x)}</div>`:cover(x)}<div class="body"><div class="eyebrow"><span class="dot ${x.genre==='tech'?'tech':''}"></span>${esc(x.badge)} · ${esc(x.date)} ${state.read.has(x.id)?'<span class="readmark">既読</span>':''}</div><h2>${esc(x.title)}</h2><div class="summary">${proseParagraphs(x.short)}</div>${x.series_guide?'<div class="guide-tag">'+guideIcon('book')+'<span>はじめてのシリーズ案内あり</span></div>':''}${x.editorial?`<div class="card-perspective writer-${esc(writerStyle(writerFor(x)))}"><span class="card-perspective-label">✦ 編集部より</span>${writerBadge(x,true)}<div class="card-perspective-copy">${proseParagraphs(x.editorial.teaser)}</div></div>`:writerBadge(x,false)}<div class="pills"><span class="pill hot">${esc(x.badge)}</span><span class="pill">${esc(x.platform)}</span></div><div class="actions"><button class="btn primary" data-detail="${esc(x.id)}">記事を見る ↗</button>${savedControl(x)}</div></div></article>`}
function listCard(x){if(!allowPicture(x,"list"))x={...x,media:null};return `<article class="compact">${thumb(x)}<div class="compactmain"><div class="eyebrow">${esc(x.badge)} · ${esc(x.date)} ${state.read.has(x.id)?'<span class="readmark">既読</span>':''}</div><h3>${esc(x.title)}</h3><div class="compact-byline">${writerBadge(x,false)}</div>${mediaCredit(x)}<div class="mini">${proseParagraphs(x.editorial?.teaser??x.short)}</div><div class="small-actions"><button data-detail="${esc(x.id)}">記事を開く</button>${savedControl(x,true)}</div></div></article>`}

function writerColumnFor(writerId,excludeId=null){return letters.find(l=>l.writer_id===writerId&&l.id!==excludeId)||null}
function relatedColumnForArticle(article){return letters.find(l=>Array.isArray(l.related)&&l.related.includes(article?.id))||null}
function letterHero(l,detail=false){
 const w=writerFor(l);
 return `<div class="letter-hero ${writerStyle(w)}"><div class="letter-hero-meta"><div class="desktag">${esc(l.kind)}<br>${esc(l.date)}${DATA.is_sample?' · デモ':''}</div>${writerBadge(l,detail)}</div><h2 class="letter-hero-heading"${detail?' id="sheetTitle"':''}>${esc(l.title)}</h2></div>`;
}
function authorSignature(x){
 const w=writerFor(x);const column=w?(isLetter(x)?writerColumnFor(w.id,x.id):relatedColumnForArticle(x)):null;const columnWriter=column?writerFor(column):null;
 return `<footer class="author-signature ${writerStyle(w)}" aria-label="この記事を書いた人">${w?`<span class="signature-avatar">${writerAvatar(w)}</span>`:''}<div><div class="signature-label">この記事を書いた人</div><strong>${esc(w?.name||'編集部')}</strong><span class="signature-role">${w?'AIライター · '+esc(w.beat):'編集部によるニュース整理'}</span>${w?`<p>${esc(w.personality)}</p>${column&&columnWriter?`<button type="button" data-letter="${esc(column.id)}">${esc(columnWriter.name)}のコラムを読む →</button>`:""}`:''}</div></footer>`;
}
function perspectivePanel(a){
 if(!a.editorial)return '';
 const w=writerFor(a);const column=relatedColumnForArticle(a);const columnWriter=column?writerFor(column):null;
 if(!w)return `<section class="perspective-panel writer-desk" aria-label="編集部の視点"><div class="perspective-heading"><div><span class="perspective-label">編集部の視点</span><h3>${esc(a.editorial.angle)}</h3></div></div><div class="perspective-copy">${proseParagraphs(a.editorial.comment)}</div></section>`;
 return `<section class="perspective-panel writer-${esc(writerStyle(w))}" aria-label="${esc(w.name)}の視点"><div class="perspective-heading">${writerAvatar(w)}<div><span class="perspective-label">編集部の視点 · ${esc(w.name)}</span><h3>${esc(a.editorial.angle)}</h3></div></div><div class="perspective-copy">${proseParagraphs(a.editorial.comment)}</div>${column&&columnWriter?`<button type="button" data-letter="${esc(column.id)}">${esc(columnWriter.name)}のコラムを読む →</button>`:""}</section>`;
}
function headerFeature(){
 const b=document.getElementById('headFeature');if(!b)return;
 const l=letters[0];if(!l){b.hidden=true;b.removeAttribute('data-letter');return}
 b.hidden=false;b.dataset.letter=l.id;
 b.setAttribute('aria-label','最新の編集部たより：'+l.title);
 b.innerHTML='<span class="header-feature-label">✦ 編集部の寄り道</span><span class="header-feature-mobile">✦ たより</span><span class="header-feature-title">'+esc(l.title)+'</span>';
}

function letterCard(l,first=false){return `<article class="${first?'deskhero':'letter-tile'}">${letterHero(l)}<div class="deskbody"><div class="deskbody-lead">${proseParagraphs(l.lead)}</div><div class="actions"><button class="btn primary" data-letter="${esc(l.id)}">${first?'たよりを読む':'続きを読む'} →</button>${savedControl(l)}</div></div></article>`}
function matching(x){const q=state.query.trim().toLocaleLowerCase();if(!q)return true;return [x.title,x.short,x.badge,x.platform,x.editorial?.teaser,x.explain?.question,x.series_guide?.heading,x.series_guide?.lead,x.lead,x.kind].join(' ').toLocaleLowerCase().includes(q)}
function byFilter(x){if(state.filter==='video')return !!x.video;if(state.filter==='release')return x.genre==='release';if(state.filter==='tech')return x.genre==='tech';if(state.filter==='rpg')return x.genre==='rpg';return true}
function searchUI(){return `<label class="search"><span aria-hidden="true">⌕</span><input id="search" type="search" placeholder="作品名・ジャンルで探す" aria-label="ニュースの検索" value="${esc(state.query)}"></label>`}
function filters(){return `<div class="chips" aria-label="絞り込み">${[['all','すべて'],['video','▶ 動画あり'],['release','🎮 発売'],['tech','🧪 新技術'],['rpg','⚔ RPG']].map(([k,v])=>`<button class="chip ${state.filter===k?'on':''}" data-filter="${k}">${v}</button>`).join('')}</div>`}
function sampleNote(){const warning=DATA.is_sample?'🧪 デモ記事を表示中です。これは最新ニュースではありません。実際の掲載前に情報の再確認が必要です。':`記事更新 ${esc(DATA.updated_at||'日時未設定')} · 保存・既読はこのブラウザに記録されます。`;return `<div class="sample-note">${warning} 保存・既読は別の端末へ同期しません。</div>`}

function homeRail(candidates){
 const ids=new Set(candidates.map(a=>a.id));
 const others=articles.filter(a=>!ids.has(a.id)).sort((a,b)=>b.date.localeCompare(a.date)||a.rank-b.rank).slice(0,4);
 const related=letters.slice(0,2);
 return '<aside class="home-rail" aria-label="編集部の発見とほかのニュース">'+
 '<section class="rail-panel"><h2>編集部の寄り道</h2>'+
 (related.length?related.map(l=>'<button type="button" class="rail-letter" data-letter="'+esc(l.id)+'">'+writerBadge(l,false,'small')+'<strong>'+esc(l.title)+'</strong><small>'+esc(l.kind)+'</small></button>').join(''):'<p>編集部たよりは準備中です。</p>')+
 '</section><section class="rail-panel"><h2>もうひとつのニュース</h2>'+
 (others.length?others.map(a=>'<button type="button" class="rail-article" data-detail="'+esc(a.id)+'"><small>'+esc(a.date)+' · '+esc(a.badge)+'</small><strong>'+esc(a.title)+'</strong></button>').join(''):'<p>新しい発見をお待ちください。</p>')+
 '</section><p class="rail-note">'+(writers.map(w=>w.name).filter(Boolean).join('・')||'編集部')+'が気になった話題を、記事と寄り道から探せます。</p></aside>';
}

function compareHomeRank(a,b,home){if(home==='daily'&&a.group!==b.group)return a.group==='daily'?-1:1;return a.rank-b.rank;}
function homeContent(){const candidates=articles.filter(x=>state.home==='flash'?(x.group==='flash'||x.group==='both'):(x.group==='daily'||x.group==='both'));const newest=DATA.is_sample?'':candidates.reduce((d,a)=>a.date>d?a.date:d,'');let found=candidates.filter(x=>(!newest||x.date===newest)&&byFilter(x)&&matching(x));found.sort((a,b)=>compareHomeRank(a,b,state.home));let cards=found.map((x,i)=>featureCard(x,i===0&&!state.query&&state.filter==='all'));
if(cards.length>0&&letters.length>0&&letters[0].date===articles.reduce((d,a)=>a.date>d?a.date:d,'')&&!state.query&&state.filter==='all'){cards.splice(1,0,`<div class="editorial-invite"><div><span>✦ 編集部たより</span><strong>${esc(letters[0].title)}</strong><small>ニュースの先を読む · 約1分</small></div><button data-nav="letters">読む →</button></div>`)}
return `<div class="top-meta"><div class="kicker">${state.home==='flash'?'BREAKING / 号外':'DAILY / 朝刊'}</div><span class="dateline">${esc(DATA.is_sample?(DATA.edition_date||'').replaceAll('-','.'):(newest||'更新待ち'))} ${DATA.is_sample?'· デモ':''}</span></div>${searchUI()}${filters()}<div class="home-layout" data-search-results><section class="gridfeed">${cards.length?cards.join(''):'<div class="empty">条件に合うニュースがありません。検索・絞り込みを変えてみてください。</div>'}</section>${homeRail(candidates)}</div>${sampleNote()}`}
function archiveContent(){const days=[...new Set(articles.map(a=>a.date))].sort((a,b)=>b.localeCompare(a));const dayButtons=[['all','すべての期間'],...days.map(x=>[x,x.slice(5)])];const found=articles.filter(x=>(state.day==='all'||x.date===state.day)&&byFilter(x)&&matching(x)).sort((a,b)=>b.date.localeCompare(a.date)||a.rank-b.rank);const groups=[...new Set(found.map(x=>x.date))].map(day=>`<section class="date-group"><div class="date-group-header"><strong>${esc(day.replaceAll('.',' / '))}</strong><span>${found.filter(x=>x.date===day).length}件</span></div>${found.filter(x=>x.date===day).map(listCard).join('')}</section>`).join('');return `<div class="top-meta"><span class="kicker">ARCHIVE / 過去の記事</span><span class="dateline">${articles.length}件 ${DATA.is_sample?"· デモ":""}</span></div><h1 class="page-title">アーカイブ</h1><p class="page-copy">過去に拾った記事を日付とジャンルから探す場所。</p>${searchUI()}<div class="chips">${dayButtons.map(([day,label])=>`<button class="chip ${state.day===day?'on':''}" data-day="${esc(day)}">${esc(label)}</button>`).join('')}</div>${filters()}<div data-search-results>${groups||'<div class="empty">記事がありません。</div>'}</div>${sampleNote()}`}
function savedContent(){const found=articles.filter(a=>state.saved.has(a.id)&&matching(a)&&byFilter(a));const savedLetters=letters.filter(l=>state.saved.has(l.id));return `<div class="top-meta"><span class="kicker">BOOKMARKS / あとで見る</span><span class="dateline">${found.length+savedLetters.length}件</span></div><h1 class="page-title">保存したもの</h1><p class="page-copy">気になったニュースも「編集部たより」もここに残せます。</p>${searchUI()}${filters()}<div data-search-results>${found.length?found.map(listCard).join(''):'<div class="empty">保存したニュースはまだありません。<br>ホームの記事で「♡ あとで見る」を押してみてください。</div>'}${savedLetters.length?`<div class="top-meta"><span class="kicker">✦ 保存した編集部たより</span></div><div class="letter-list">${savedLetters.map(l=>letterCard(l)).join('')}</div>`:''}</div>${sampleNote()}`}
function lettersContent(){const selected=letters.filter(l=>state.writer==='all'||l.writer_id===state.writer);return `<div class="top-meta"><span class="kicker">EDITOR'S DESK / 書き手たちの寄り道</span><span class="dateline">不定期 · 編集部たより</span></div><h1 class="page-title">編集部たより <span class="letter-star">✦</span></h1><p class="page-copy">同じゲームでも、面白がる場所は人それぞれ。3人のAIライターが、ニュースの向こう側をのぞいてみます。書きたい発見があるときだけ、不定期に更新します。</p>${selected.length?letterCard(selected[0],true):''}<div class="top-meta writers-meta"><span class="kicker">WRITERS / 書き手で選ぶ</span><span class="dateline">${selected.length}本</span></div>${writerFilters()}<div class="letter-list">${selected.slice(1).map(l=>letterCard(l)).join('')}</div><div class="top-meta"><span class="kicker">OUR WRITERS / この人たちが書いています</span></div>${writerProfiles()}<div class="sample-note">✦ AIライターは実在の記者ではなく、視点と文体を分けた編集担当です。掲載記事では確認できた事実と考察を分け、取材・実機プレイ経験を装いません。</div>`}

function render(keepFocus=false){headerFeature();let el=document.activeElement;const searchFocused=keepFocus&&el&&el.id==='search',pos=searchFocused?el.selectionStart:0;const content=state.view==='home'?homeContent():state.view==='archive'?archiveContent():state.view==='saved'?savedContent():lettersContent();document.getElementById('main').innerHTML=content;document.getElementById('subtabs').hidden=state.view!=='home';document.querySelectorAll('[data-hometab]').forEach(b=>{b.classList.toggle('on',b.dataset.hometab===state.home);b.setAttribute('aria-current',b.dataset.hometab===state.home?'page':'false')});document.querySelectorAll('.navbtn,.desktop-link').forEach(b=>{b.classList.toggle('on',b.dataset.nav===state.view);b.setAttribute('aria-current',b.dataset.nav===state.view?'page':'false')});if(searchFocused){const input=document.getElementById('search');if(input){input.focus();input.setSelectionRange(pos,pos)}}}
function saveToggle(id){if(state.saved.has(id))state.saved.delete(id);else state.saved.add(id);storagePut(storageKey('saved','01'),[...state.saved]);render()}
function stampRead(id){state.read.add(id);storagePut(storageKey('read','03'),[...state.read]);render()}
function readerSizeControl(){return `<div class="reader-size-control" role="group" aria-label="文字サイズ"><span>文字サイズ</span><div class="reader-size-options">${readerSizes.map(size=>`<button type="button" data-reader-size="${size}" aria-pressed="${state.readerSize===size}" aria-label="文字サイズ：${readerLabels[size]}">${readerLabels[size]}</button>`).join('')}</div></div>`}
function applyReaderTextScale(content,size){
 if(!content||!readerSizes.includes(size))return;
 const factor=readerScale[size];
 const textElements=[...content.querySelectorAll('p,li,figcaption,.article-sources .src')];
 textElements.forEach(el=>{if(readerTextBaseline.has(el))return;const style=getComputedStyle(el);readerTextBaseline.set(el,{fontSize:style.fontSize,lineHeight:style.lineHeight})});
 textElements.forEach(el=>{const base=readerTextBaseline.get(el);if(factor===1){el.style.removeProperty('font-size');el.style.removeProperty('line-height');return}el.style.fontSize=(parseFloat(base.fontSize)*factor)+'px';if(base.lineHeight!=='normal')el.style.lineHeight=(parseFloat(base.lineHeight)*factor)+'px'});
}
function showModal(html,reader=false){document.getElementById('modalMount').innerHTML=`<div class="scrim"><section class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheetTitle"><div class="sheetbar"><span>${esc(SITE.brand.name)} · 読む</span><button class="xclose" data-close aria-label="記事を閉じる">← 戻る</button></div>${reader?readerSizeControl():''}<div class="sheetinner ${reader?'reader-content':''}" ${reader?`data-reader-size="${state.readerSize}"`:''}>${html}</div></section></div>`;if(reader)applyReaderTextScale(document.querySelector('.reader-content'),state.readerSize);document.body.classList.add('modal-open');document.querySelector('.xclose').focus()}
function seriesGuide(x){if(!x.series_guide)return '';const g=x.series_guide;return `<section class="series-guide" aria-label="シリーズ入門"><div class="series-overline">${guideIcon('book')}<span>はじめてのシリーズ案内</span>${guideOwner(g)}</div><h3>${esc(g.heading)}</h3><div class="series-lead">${proseParagraphs(g.lead)}</div>${g.notes.map(n=>`<div class="series-note"><strong>${esc(n.heading)}</strong><div class="series-note-copy">${proseParagraphs(n.text)}</div></div>`).join('')}<div class="series-sources">${(g.sources||[]).map(s=>`<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">↗ ${esc(s.label)}</a>`).join('')}</div></section>`}

function articleCorrectionNotices(a){
 const notices=(DATA.correction_notices||[]).filter(n=>n.article_id===a.id);
 if(!notices.length)return '';
 const fmt=new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit'});
 return '<section class="correction-notices" aria-label="記事の訂正">'+notices.map(n=>'<div class="correction-notice"><strong>訂正</strong><time datetime="'+esc(n.corrected_at)+'">'+esc(fmt.format(new Date(n.corrected_at))+'（日本時間）')+'</time><p>'+esc(n.summary)+'</p></div>').join('')+'</section>';
}

/* Detail-only media: the list-card thumbnail never replaces the article image. */
function articleHero(a){
 if(!allowPicture(a,"detail"))return mediaFallback(a,'detail');
 const src=safeUrl(a.media);if(src==='#')return mediaFallback(a,'detail');
 if(!allowPicture(a,'zoom'))return `<figure class="article-hero" data-article-id="${esc(a.id)}"><img src="${esc(src)}" alt="${esc(a.title)}の関連画像" loading="lazy" referrerpolicy="no-referrer"><figcaption>${mediaCredit(a)}</figcaption></figure>`;
 return '<figure class="article-hero" data-article-id="'+esc(a.id)+'"><button class="article-hero-open" type="button" data-zoom="'+esc(a.id)+'" aria-label="'+esc(a.title)+'の画像を拡大する"><img src="'+esc(src)+'" alt="'+esc(a.title)+'の関連画像" loading="lazy" referrerpolicy="no-referrer" decoding="async"></button><figcaption>'+mediaCredit(a)+'</figcaption></figure>';
}
function openZoom(id){
 const a=item(id);if(!allowPicture(a,"zoom"))return;
 const src=safeUrl(a.media);if(src==='#')return;
 closeZoom(false);
 const overlay=document.createElement('div');overlay.className='image-lightbox';overlay.id='imageLightbox';
 overlay.innerHTML='<div class="lightbox-panel" role="dialog" aria-modal="true" aria-label="拡大画像"><button type="button" class="lightbox-close" data-zoom-close>✕ 画像を閉じる</button><img src="'+esc(src)+'" alt="'+esc(a.title)+'の関連画像" referrerpolicy="no-referrer"><p>'+esc(a.title)+'</p>'+mediaCredit(a)+'</div>';
 document.body.appendChild(overlay);
 overlay.querySelector('.lightbox-close').focus();
}
function closeZoom(restoreFocus=true){
 const el=document.getElementById('imageLightbox');if(!el)return false;
 el.remove();
 if(restoreFocus)document.querySelector('.article-hero-open')?.focus();
 return true;
}
function inlineVideoSection(a){
 if(!a.video)return '';
 if(SITE.video.mode==='mock')return '<section class="article-video" aria-label="合成動画"><h3>合成動画</h3><div class="article-video-slot"><video class="video" data-runtime-mock="true" controls muted playsinline poster="'+esc(SITE.video.poster)+'"><source src="'+esc(SITE.video.source)+'" type="video/webm"></video></div><p class="article-video-note">自作の合成動画fixtureです。外部通信は行いません。</p></section>';
 if(!/^[A-Za-z0-9_-]{11}$/.test(a.video))return '';
 const id=encodeURIComponent(a.video);
 const watch='https://www.youtube.com/watch?v='+id;
 return '<section class="article-video" aria-label="公式動画"><h3>公式動画</h3><div class="article-video-slot"><iframe class="video" loading="lazy" src="https://www.youtube-nocookie.com/embed/'+id+'?rel=0" title="'+esc(a.videoName||a.title)+'" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; encrypted-media; picture-in-picture; web-share" allowfullscreen></iframe></div><p class="article-video-note">YouTubeの公式埋め込みプレーヤーです。表示時にYouTubeへの通信が発生する場合があります。</p><a class="article-video-link" href="'+esc(watch)+'" target="_blank" rel="noopener noreferrer">↗ YouTubeで見る</a></section>';
}

/* Direct-source excerpts are editorial evidence, never decorative filler. */
function quoteBlocks(a){
 if(!Array.isArray(a.quotes)||!a.quotes.length)return '';
 return '<section class="article-quotations" aria-label="原文の引用">'+
  a.quotes.map(q=>'<figure class="article-quotation"><blockquote><p>「'+esc(q.text)+'」</p></blockquote><figcaption><span>出典：</span><a href="'+esc(safeUrl(q.source_url))+'" target="_blank" rel="noopener noreferrer">'+esc(q.attribution)+'</a></figcaption></figure>').join('')+
  '</section>';
}

function sourceList(sources,column=false){
 return '<section class="article-sources'+(column?' column-sources':'')+'" aria-label="出典・公式リンク"><h3>出典・公式リンク</h3>'+
  sources.map(s=>'<a class="src" href="'+esc(column?s.url:safeUrl(s.url))+'" target="_blank" rel="noopener noreferrer">↗ '+esc(s.label)+' を開く</a>').join('')+
  '</section>';
}
function sourceLinks(a){
 // Legacy single-link articles stay unchanged; rich drafts display each source.
 if(!Array.isArray(a.sources)||!a.sources.length){
  return '<a class="src" href="'+esc(safeUrl(a.source))+'" target="_blank" rel="noopener noreferrer">↗ '+esc(a.sourceName)+' を開く</a>';
 }
 return sourceList(a.sources);
}
function eligibleColumnSource(s){
 if(!aidShape(s,['label','url'])||typeof s.label!=='string'||!/[^\s\u0085]/u.test(s.label)||
    Array.from(s.label).length>100||/[\x00-\x08\x0a-\x1f\x7f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/u.test(s.label)||
    typeof s.url!=='string'||!s.url.startsWith('https://')||Array.from(s.url).length>3000||
    /[\s\x00-\x1f\x7f\u0085\u202a-\u202e\u2066-\u2069\uD800-\uDFFF<>"\\]/u.test(s.url))return false;
 const authority=s.url.slice(8).split(/[/?#]/,1)[0];
 if(!authority||authority.includes('@')||authority.endsWith(':'))return false;
 try{
  const parsed=new URL(s.url);
  return parsed.protocol==='https:'&&!!parsed.hostname&&!parsed.username&&!parsed.password&&(!parsed.port||Number(parsed.port)>0);
 }catch{return false;}
}
function columnSourceLinks(l){
 if(!Array.isArray(l.sources)||l.sources.length>8)return '';
 // Validate for navigation, but keep the reviewed label and literal href.
 const sources=l.sources.filter(eligibleColumnSource);
 return sources.length?sourceList(sources,true):'';
}
function openArticle(id,fromRoute=false){const a=item(id);if(!a||isLetter(a))return;const body=bodyWithFixtureAids(a);stampRead(id);if(!fromRoute)setRoute('article',id);showModal(`<div class="eyebrow">${esc(a.badge)} · ${esc(a.date)}</div><h2 id="sheetTitle">${esc(a.title)}</h2>${articleCorrectionNotices(a)}<div class="pills"><span class="pill">${esc(a.platform)}</span></div>${articleHero(a)}<div class="sheetlabel">ニュースの要点</div><div class="article-overview">${proseParagraphs(a.short)}</div><section class="detail-callout detail-callout--point" aria-label="ここがポイント"><h3 class="detail-callout-title"><svg class="detail-section-icon" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect x="2" y="2" width="28" height="28" rx="9" fill="#D95494"/><path d="M16 5 20.1 12 27 16l-6.9 4L16 27l-4.1-7L5 16l6.9-4Z" fill="white"/><circle cx="16" cy="16" r="3" fill="#D95494"/></svg>ここがポイント</h3>${proseParagraphs(a.why)}</section>${a.explain?`<div class="explainbox">${shortGuideHeading(a)}${proseParagraphs(a.explain.simple)}<div class="explain-watch"><small>補足：</small>${proseParagraphs(a.explain.watch, supplementalLink)}</div></div>`:''}${seriesGuide(a)}${perspectivePanel(a)}<section class="detail-callout detail-callout--details" aria-label="もう少し詳しく"><h3 class="detail-callout-title"><svg class="detail-section-icon" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect x="2" y="2" width="28" height="28" rx="9" fill="#307AC4"/><path d="M9 7.5h10l4.5 4.5v12.5H9Z" fill="none" stroke="white" stroke-width="2.5" stroke-linejoin="round"/><path d="M18 7.5V13h5.5M12.5 17.5h7M12.5 21h6" fill="none" stroke="white" stroke-width="2" stroke-linecap="round"/></svg>もう少し詳しく</h3>${body('details',a.details)}</section>${quoteBlocks(a)}${inlineVideoSection(a)}${sourceLinks(a)}<button class="btn" data-share="article:${esc(a.id)}">↗ この記事を共有</button>${authorSignature(a)}<p class="sample-disclaimer">${DATA.is_sample?"※ デモ記事です。公開前に情報を再確認します。":"※ 編集部の見解と、確認できた事実を区別してお読みください。"}</p>`,true)}
/* Editorial paragraph layout: legacy ideographic paragraph seams and explicit
   blank lines become real paragraphs; never split after every sentence.
   Each fragment passes through esc() (no feed-provided HTML is trusted). */
function supplementalLink(text,rawParagraph){
 if(/[\p{Cc}\p{Cf}]/u.test(rawParagraph)||!/^https:\/\/[^\s<>"\\]+$/i.test(text))return esc(text);
 try{
  const url=new URL(text);
  const authority=text.slice(text.indexOf('//')+2).split(/[/?#]/,1)[0];
  if(url.protocol!=='https:'||!url.hostname||url.username||url.password||authority.includes('@'))return esc(text);
  return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
 }catch{return esc(text)}
}
function visibleParagraphs(value){
 const text=String(value??'').replace(/\r\n?/g,'\n');
 if(!text)return [];
 return text.replace(/([。！？])\u3000+(?=\S)/gu,'$1\n\n')
  .split(/\n\s*\n/u).map(raw=>({raw,text:raw.trim().replace(/\n/g,' ')})).filter(p=>p.text);
}
function proseParagraphs(value,renderText=esc){
 return visibleParagraphs(value).map(p=>`<p>${renderText(p.text,p.raw)}</p>`).join('');
}
// Lab 018 B.1: no live resolver, extra feed route, or source URL. The local
// synthetic harness provides an independent, fixed asset/credit record.
const aidShape=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const aidText=(s,max)=>typeof s==='string'&&s.length<=max&&s.trim()!==''&&!/[\uD800-\uDFFF]/u.test(s);
function bodyWithFixtureAids(item){
 const plain=(_,value)=>proseParagraphs(value);
 const fixture=globalThis.__lab018B1Synthetic;
 const aids=item.lab_b1;
 if(DATA.is_sample!==true||DATA.publication_state!=='demo'||!aidShape(fixture,['figures'])||
    !aidShape(aids,['revision','strong','figure'])||!Array.isArray(aids.strong)||aids.strong.length>4)return plain;
 const slots=new Map((isLetter(item)?[['lead',item.lead],...item.blocks.map((b,i)=>['block:'+i,b.text])]:[['details',item.details]])
  .map(([key,value])=>[key,visibleParagraphs(value)]));
 const revision=JSON.stringify([...slots].map(([key,parts])=>[key,parts.map(p=>p.text)]));
 if(aids.revision!==revision)return plain;
 const matching=a=>typeof a.field==='string'&&Number.isSafeInteger(a.index)&&a.index>=0&&
  aidText(a.paragraph,12000)&&slots.get(a.field)?.[a.index]?.text===a.paragraph;
 const marks=new Map();
 for(const a of aids.strong){
  if(!aidShape(a,['field','index','paragraph','runs'])||!matching(a)||!Array.isArray(a.runs)||
     a.runs.length<2||a.runs.length>9||typeof Intl.Segmenter!=='function')return plain;
  const key=a.field+':'+a.index;
  if(marks.has(key))return plain;
  const checkpoints=new Set([...new Intl.Segmenter('ja',{granularity:'grapheme'}).segment(a.paragraph)].map(o=>o.index));
  let used=0,combined='',emphasis=false;
  for(const run of a.runs){
   if(!aidShape(run,['kind','text'])||!['plain','strong'].includes(run.kind)||
      typeof run.text!=='string'||!run.text.length||run.text.length>12000||/[\uD800-\uDFFF]/u.test(run.text)||!checkpoints.has(used))return plain;
   used+=run.text.length;combined+=run.text;emphasis||=run.kind==='strong';
  }
  if(!emphasis||combined!==a.paragraph)return plain;
  marks.set(key,a.runs);
 }
 let diagram=null;
 if(aids.figure!==null){
  const a=aids.figure;
  if(!aidShape(a,['field','index','paragraph','id'])||!matching(a)||a.id!=='syn-figure'||
     !aidShape(fixture.figures,['syn-figure']))return plain;
  const e=fixture.figures[a.id];
  if(!aidShape(e,['article','revision','field','index','paragraph','asset','alt','caption','source','credit','basis'])||
     e.article!==item.id||e.revision!==revision||e.field!==a.field||e.index!==a.index||e.paragraph!==a.paragraph||
     e.asset!=='synthetic-artwork'||e.basis!=='illustration'||![e.alt,e.caption,e.source,e.credit].every(x=>aidText(x,400)))return plain;
  diagram={key:a.field+':'+a.index,record:e};
 }
 return (field,value)=>{
  const parts=slots.get(field);
  if(!parts)return proseParagraphs(value);
  return parts.map((p,i)=>{
   const key=field+':'+i, runs=marks.get(key);
   const copy=runs?runs.map(r=>r.kind==='strong'?`<strong>${esc(r.text)}</strong>`:esc(r.text)).join(''):esc(p.text);
   const e=diagram?.key===key?diagram.record:null;
   return `<p>${copy}</p>`+(e?`<figure class="body-diagram"><img src="./assets/synthetic-artwork.svg" alt="${esc(e.alt)}" referrerpolicy="no-referrer"><figcaption><strong>説明用の架空図</strong>　${esc(e.caption)}<br>出典：${esc(e.source)} ／ 制作：${esc(e.credit)}</figcaption></figure>`:'');
  }).join('');
 };
}
function openLetter(id,fromRoute=false){const l=item(id);if(!l||!isLetter(l))return;const body=bodyWithFixtureAids(l);stampRead(id);if(!fromRoute)setRoute('letter',id);showModal(`${letterHero(l,true)}<div class="letter-intro">${body('lead',l.lead)}</div>${l.blocks.map((b,i)=>`<section class="letter-block"><h3>${esc(b.title)}</h3>${body('block:'+i,b.text)}</section>`).join('')}${columnSourceLinks(l)}<div class="sheetlabel">この記事とつながるニュース</div><div class="related">${l.related.map(id=>{const a=item(id);return a?`<button data-detail="${esc(a.id)}">${esc(a.title)} ↗</button>`:''}).join('')}</div><button class="btn" data-share="letter:${esc(l.id)}">↗ このコラムを共有</button>${authorSignature(l)}<p class="sample-disclaimer">${DATA.is_sample?"※ デモ用コラムです。":"※ 編集部の見解と事実は区別しています。"}</p>`,true)}
function openVideo(id){const a=item(id);if(!a||!a.video)return;if(SITE.video.mode==='mock'){showModal(`<div class="kicker">SYNTHETIC VIDEO / 合成動画</div><h2 id="sheetTitle">${esc(a.videoName||a.title)}</h2><video class="video" data-runtime-mock="true" controls muted playsinline poster="${esc(SITE.video.poster)}"><source src="${esc(SITE.video.source)}" type="video/webm"></video><p>自作の合成動画fixtureです。外部通信は行いません。</p>`);return}if(!/^[A-Za-z0-9_-]{11}$/.test(a.video))return;const u=`https://www.youtube.com/watch?v=${encodeURIComponent(a.video)}`;showModal(`<div class="kicker">OFFICIAL VIDEO / 外部動画</div><h2 id="sheetTitle">${esc(a.videoName||a.title)}</h2><iframe class="video" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(a.video)}?autoplay=1&rel=0" title="${esc(a.videoName||a.title)}" allow="autoplay;encrypted-media;picture-in-picture;web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe><p>端末によって埋め込み再生できない場合があります。</p><a class="src" href="${esc(u)}" rel="noopener noreferrer" target="_blank">▶ YouTubeで開く ↗</a>`)}
function closeModal(fromHistory=false){document.getElementById('modalMount').innerHTML='';document.body.classList.remove('modal-open');if(!fromHistory&&/^#(article|letter)\//.test(location.hash))history.replaceState(null,'',location.href.split('#')[0])}
function setRoute(kind,id){const slug=`#${kind}/${encodeURIComponent(id)}`;if(location.hash!==slug)history.pushState(null,'',slug)}
function routeFromUrl(){const m=location.hash.match(/^#(article|letter)\/([a-z0-9_-]+)$/);if(!m){if(document.querySelector('.scrim'))closeModal(true);return}if(m[1]==='article')openArticle(m[2],true);else openLetter(m[2],true)}
function shareArticle(kind,id,button){const url=new URL(location.href);url.hash=`${kind}/${encodeURIComponent(id)}`;const link=url.href;try{if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(link).then(()=>{button.textContent='✓ リンクをコピーしました'},()=>window.prompt('記事のURLをコピー',link));return}}catch(e){}window.prompt('記事のURLをコピー',link)}
document.addEventListener('click',e=>{const t=e.target.closest('[data-reader-size],[data-nav],[data-hometab],[data-filter],[data-day],[data-writer],[data-save],[data-detail],[data-letter],[data-play],[data-close],[data-share],[data-zoom],[data-zoom-close],[data-search-open]');if(!t){if(e.target.id==='imageLightbox'){closeZoom();return}return}if(t.dataset.readerSize){if(!readerSizes.includes(t.dataset.readerSize))return;state.readerSize=t.dataset.readerSize;const content=document.querySelector('.reader-content');if(content){content.dataset.readerSize=state.readerSize;applyReaderTextScale(content,state.readerSize)}document.querySelectorAll('[data-reader-size]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.readerSize===state.readerSize)));storagePut(storageKey('reader-size','01'),state.readerSize);return}if(t.dataset.searchOpen!==undefined){closeZoom(false);closeModal();state.view='home';state.query='';state.filter='all';window.scrollTo(0,0);render();document.getElementById('search')?.focus();return}if(t.dataset.zoomClose!==undefined){closeZoom();return}if(t.dataset.zoom){openZoom(t.dataset.zoom);return}if(t.dataset.close!==undefined){closeModal();return}if(t.dataset.share){const [kind,id]=t.dataset.share.split(':');shareArticle(kind,id,t);return}if(t.dataset.play){openVideo(t.dataset.play);return}if(t.dataset.detail){openArticle(t.dataset.detail);return}if(t.dataset.letter){openLetter(t.dataset.letter);return}if(t.dataset.save){saveToggle(t.dataset.save);return}if(t.dataset.writer){const w=t.dataset.writer;if(!writers.some(v=>v.id===w)&&w!=='all')return;closeModal();state.view='letters';state.writer=w;state.query='';render();window.scrollTo({top:0,behavior:"instant"});return}if(t.dataset.hometab){state.home=t.dataset.hometab;state.view='home';state.filter='all';state.query='';render();window.scrollTo({top:0,behavior:"instant"});return}if(t.dataset.nav){state.view=t.dataset.nav;state.writer='all';state.filter='all';state.query='';state.day='all';render();window.scrollTo({top:0,behavior:"instant"});return}if(t.dataset.day){state.day=t.dataset.day;render();return}if(t.dataset.filter){state.filter=t.dataset.filter;render()}});
// Never recreate the search input on keystrokes: it breaks Japanese IME and
// mobile composition even on platforms that omit composition events.
function updateSearchResults(){
 const main=document.getElementById('main');
 const previous=main.querySelector('[data-search-results]');
 if(!previous)return;
 const markup=state.view==='home'?homeContent():state.view==='archive'?archiveContent():savedContent();
 const scratch=document.createElement('div');
 scratch.innerHTML=markup;
 const next=scratch.querySelector('[data-search-results]');
 if(!next)return;
 previous.replaceWith(next); // #search stays mounted and retains IME state.
 if(state.view==='saved'){
  const oldCount=main.querySelector('.top-meta .dateline');
  const newCount=scratch.querySelector('.top-meta .dateline');
  if(oldCount&&newCount)oldCount.textContent=newCount.textContent;
 }
}
let searchImeComposing=false;
document.addEventListener('compositionstart',e=>{
 if(e.target.id==='search')searchImeComposing=true;
});
document.addEventListener('compositionend',e=>{
 if(e.target.id!=='search')return;
 searchImeComposing=false;
 state.query=e.target.value;
 updateSearchResults();
});
document.addEventListener('input',e=>{
 if(e.target.id!=='search')return;
 state.query=e.target.value;
 if(searchImeComposing||e.isComposing)return;
 updateSearchResults();
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!closeZoom())closeModal()});
window.addEventListener('popstate',routeFromUrl);window.addEventListener('hashchange',routeFromUrl);
document.getElementById('theme').addEventListener('click',()=>{document.documentElement.classList.toggle('light');storagePut(storageKey('palette','03'),document.documentElement.classList.contains('light')?'light':'dark');document.querySelector('meta[name="theme-color"]')?.setAttribute('content',document.documentElement.classList.contains('light')?'#f7f7ff':'#11142b')});
render();routeFromUrl();

}
loadFeed();
