// Static site generator: content/site.json -> dist/
import fs from 'fs';
import path from 'path';

const site = JSON.parse(fs.readFileSync('content/site.json', 'utf8'));
const DIST = path.resolve(process.env.OUT_DIR || 'dist');
const BASE_URL = process.env.SITE_URL || site.url || '';
// NOINDEX=1 builds a copy search engines should skip (e.g. the back-up-page snapshot).
const NOINDEX = !!process.env.NOINDEX;
// Where videos are served from (folder holding <id>/video.mp4). Overridable for external hosting.
const VIDEO_BASE = process.env.VIDEO_BASE || site.videoBase || '/video';
// Sub-path the site is served from (e.g. /seoyoungkong-art on github.io). Empty for a custom domain.
const BASE_PATH = (process.env.BASE_PATH || '').replace(/\/$/, '');
const withBase = html => !BASE_PATH ? html : html
  .replace(/((?:href|src|poster|action|data-full)=")\/(?!\/)/g, `$1${BASE_PATH}/`)
  .replace(/((?:srcset="|, ))\/(?!\/)/g, `$1${BASE_PATH}/`);

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const span = area => { // "r1/c1/r2/c2" -> column span (of 24) for sizes attr
  const [, c1, , c2] = String(area).split('/').map(Number);
  return Math.max(1, (c2 || 26) - (c1 || 2));
};

function youtubeId(u) {
  const m = String(u).match(/(?:youtube\.com\/(?:embed\/|watch\?v=)|youtu\.be\/)([\w-]{11})/);
  return m && m[1];
}

// ---------- responsive images ----------
// Every photo is published as name.webp (≤2000px wide) and name-800.webp. The build adds a ladder of smaller and
// in-between widths (~10–20% apart) so each phone and tile size downloads a file close to the pixels it shows.
const SMALL_WIDTHS = [160, 200, 240, 280, 320, 360, 400, 440, 480, 560, 640, 720];   // made from name-800.webp
const LARGE_WIDTHS = [960, 1200, 1600];                                             // made from name.webp
const VARIANTS = new Map();   // dist path -> { from: source file, width }
function srcsetFor(src, w) {
  if (!/^\/media\/.+\.webp$/.test(src)) return `${src} 2000w`;
  const W = w || 2000, full = Math.min(2000, W), base = src.replace(/\.webp$/, '');
  const list = [];
  const add = (file, width, from) => { if (from) VARIANTS.set(file, { from, width }); list.push(`${file} ${width}w`); };
  const mid = Math.min(800, W);
  for (const x of SMALL_WIDTHS) if (x < mid * 0.92) add(`${base}-${x}.webp`, x, `public${base}-800.webp`);
  add(`${base}-800.webp`, mid);
  for (const x of LARGE_WIDTHS) if (x > 800 && x < full * 0.92) add(`${base}-${x}.webp`, x, `public${src}`);
  if (full > 800) add(src, full);
  return list.join(', ');
}
// The first pictures on a page are what people see first: fetch them right away, the rest when scrolled near.
let imgOnPage = 0;
const loadAttrs = () => (++imgOnPage <= 2 ? ` loading="eager"${imgOnPage === 1 ? ' fetchpriority="high"' : ''}` : ' loading="lazy"');

// Embeds (Canva, Google, Miro, …) load when scrolled within a screen of view (site.js), not with the page.
const lazyFrame = (src, title, allow) => `<iframe data-src="${esc(src)}" title="${esc(title)}" allow="${allow}" allowfullscreen></iframe><noscript><iframe src="${esc(src)}" title="${esc(title)}" allowfullscreen></iframe></noscript>`;
const embedTitle = u => { try { const h = new URL(u).hostname.replace(/^www\./, ''); return /canva/.test(h) ? 'Canva presentation' : /docs\.google/.test(h) ? 'Google document' : /miro/.test(h) ? 'Miro board' : /vimeo/.test(h) ? 'Vimeo video' : 'Embedded content from ' + h; } catch { return 'Embedded content'; } };

// Accessible name for a linked picture: its alt text, else the page or site it opens.
function linkName(b) {
  if (b.alt) return b.alt;
  const href = String(b.href || '');
  const nav = site.nav.find(n => href.replace(/\/$/, '') === n.href.replace(/\/$/, ''));
  if (nav) return nav.label;
  if (href === '/' || href === '') return 'Home';
  const pg = site.pages.find(p => p.slug && href.replace(/^\/|\/$/g, '') === p.slug);
  if (pg) return pg.title;
  try { const u = new URL(href); return 'Open ' + u.hostname.replace(/^www\./, '') + (b.target === '_blank' ? ' (new tab)' : ''); } catch { return 'Open link'; }
}
// Headings in page order never skip a level (h1 → h4 becomes h1 → h2) for screen readers; the original level
// stays as a class so it looks the same.
function fixHeadingOrder(html) {
  let prev = 0;
  return html.replace(/<h([1-6])(\s[^>]*)?>([\s\S]*?)<\/h\1>/g, (m, lvl, attrs = '', inner) => {
    lvl = +lvl;
    const want = prev === 0 ? Math.min(lvl, 2) : Math.min(lvl, prev + 1);   // the first heading may be an h1 or h2
    prev = want;
    if (want === lvl) return m;
    const cls = /class="/.test(attrs) ? attrs.replace(/class="/, `class="hd-h${lvl} `) : `${attrs} class="hd-h${lvl}"`;
    return `<h${want}${cls}>${inner}</h${want}>`;
  });
}
function renderBlock(b, clusterArea, opts = {}) {
  const vars = [
    `--am:${clusterArea || b.m.area}`, `--ad:${b.d.area}`, `--zm:${b.m.z}`, `--zd:${b.d.z}`,
    `--jm:${b.m.justify || "flex-start"}`, `--jd:${b.d.justify || "flex-start"}`,
  ].join(';') + (b.fxVars || '');
  let cls = 'sqs-block', inner = '';
  switch (b.type) {
    case 'text':
      cls += ' html-block' + (b.scaled ? ' scaled' : '');
      inner = `<div class="sqs-text-block-container"><div class="sqs-html-content" data-edit="${b.id}">${b.html}</div></div>`;
      break;
    case 'image': {
      cls += ' image-block';
      // Squarespace "container-fit": with object-fit contain the frame shrinks to the image's aspect and is
      // centred in the cell, so the focal point never shifts the picture. Centre it the same way here.
      if (/object-fit:\s*contain/.test(b.css || '')) cls += ' fit-contain';
      if (!b.src) { // image missing on Squarespace too (404): it shows the browser's empty broken-image frame
        inner = `<div class="img-missing" data-edit="${b.id}"></div>`;
        break;
      }
      const isGif = b.src.endsWith('.gif');
      const [w, h] = (b.dims || '').split('x').map(Number);
      const cols = span(b.d.area);
      // phones: the share of the screen this picture gets in the phone layout (set by renderBlocksMobileOrdered)
      const sizes = `(max-width: 767px) ${Math.max(10, Math.round((opts.mvw || 100) * 0.88))}vw, ${Math.round((cols / 24) * 100)}vw`;
      const img = `<img src="${b.src}"${isGif ? '' : ` srcset="${srcsetFor(b.src, w)}" sizes="${sizes}"`}${w ? ` width="${w}" height="${h}"` : ''} alt="${esc(b.alt)}"${loadAttrs()} decoding="async" data-edit="${b.id}">`;
      const wrapped = b.href
        ? `<a class="content-fill" href="${esc(b.href)}"${b.target ? ` target="${b.target}" rel="noopener"` : ''} aria-label="${esc(linkName(b))}">${img}</a>`
        : b.lightbox
          ? `<button type="button" class="content-fill lb-trigger" data-full="${b.src}" data-theme-lb="${b.lightbox}" aria-label="View fullsize${b.alt ? ': ' + esc(b.alt) : ''}">${img}</button>`
          : `<div class="content-fill">${img}</div>`;
      inner = `<div class="fluid-image-component-root"><div class="fluid-image-animation-wrapper sqs-image sqs-block-alignment-wrapper"><div class="fluid-image-container sqs-image-content visitor-mode"><div class="js-content-mode-element-wrapper js-content-mode-element-system_desktop">${wrapped}<div class="fluidImageOverlay"></div></div></div></div></div>${b.caption ? `<div class="image-caption sqs-html-content">${b.caption}</div>` : ''}`;
      break;
    }
    case 'shape':
      cls += ' shape-block';
      if (b.radius) { inner = `<div class="sqs-shape-rect" style="border-radius:${b.radius.map(r => r + 'px').join(' ')}"></div>`; break; }
      inner = `<div class="sqs-shape-block-outer-container"><div class="sqs-shape-block-container sqs-block-alignment-wrapper sqs-shape-block-container-system_desktop"><svg class="sqs-shape" viewBox="${b.viewBox}" aria-hidden="true">${b.svg}</svg></div></div>`;
      break;
    case 'button':
      cls += ' button-block';
      inner = `<div class="sqs-block-button-container ${b.alignClass || ''}"><a class="btn btn--${b.style} btn--${b.size}" href="${esc(b.href)}"${b.target ? ` target="${b.target}" rel="noopener"` : ''} data-edit="${b.id}">${esc(b.text)}</a></div>`;
      break;
    case 'video': {
      cls += ' video-block';
      const v = b.video;
      // Squarespace sizes video blocks by width (intrinsic aspect box), top-aligned in the cell
      const ratio = v.kind === 'native' ? 16 / 9 : (v.aspect || 16 / 9);
      if (v.kind === 'native') {
        // site.js swaps the browser controls for a Squarespace-style player (centre play button, time, mute, fullscreen)
        inner = `<div class="media-frame vp" style="aspect-ratio:${+ratio.toFixed(5)}"><video controls playsinline preload="none" src="${VIDEO_BASE}/${v.id}/video.mp4" poster="${b.poster || `${VIDEO_BASE}/${v.id}/poster.webp`}"${v.duration ? ` data-duration="${v.duration}"` : ''}></video></div>`;
      } else {
        const yt = youtubeId(v.url);
        const src = yt ? `https://www.youtube-nocookie.com/embed/${yt}` : v.url;
        // YouTube: a thumbnail + play button until clicked, so the ~1.5 MB player only loads for people who watch
        inner = yt
          ? `<div class="media-frame yt-lite" style="aspect-ratio:${+ratio.toFixed(5)}" data-src="${esc(src)}?autoplay=1"><img src="https://i.ytimg.com/vi/${yt}/hqdefault.jpg" alt="" loading="lazy" decoding="async"><button type="button" class="yt-play" aria-label="Play video${b.title ? ': ' + esc(b.title) : ''}"><svg viewBox="0 0 68 48" width="68" height="48" aria-hidden="true"><path d="M66.5 7.7A8.5 8.5 0 0 0 60.5 1.7C55.2.3 34 .3 34 .3S12.8.3 7.5 1.7A8.5 8.5 0 0 0 1.5 7.7C.1 13 .1 24 .1 24s0 11 1.4 16.3a8.5 8.5 0 0 0 6 6C12.8 47.7 34 47.7 34 47.7s21.2 0 26.5-1.4a8.5 8.5 0 0 0 6-6C67.9 35 67.9 24 67.9 24s0-11-1.4-16.3z" fill="#f00"/><path d="M45 24 27 14v20z" fill="#fff"/></svg></button></div>`
          : `<div class="media-frame" style="aspect-ratio:${+ratio.toFixed(5)}">${lazyFrame(src, 'Video', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share')}</div>`;
      }
      break;
    }
    case 'embed':
      cls += ' embed-block';
      inner = b.url
        ? (b.poster && b.posterFor === b.url
          // Canva slideshows: a still of the first slide until clicked (the player is ~1.3 MB and sets cookies)
          ? `<div class="embed-frame lite-embed"${b.ratio ? ` style="aspect-ratio:${+(100 / b.ratio).toFixed(5)}"` : ''} data-src="${esc(b.url)}" data-title="${esc(embedTitle(b.url))}"><img src="${b.poster}" srcset="${b.poster.replace(/\.webp$/, '-800.webp')} 640w, ${b.poster} 1280w" sizes="(max-width: 767px) 88vw, 60vw" alt="" ${loadAttrs().trim()} decoding="async"><button type="button" class="lite-play" aria-label="View slides: ${esc(embedTitle(b.url))}"><span aria-hidden="true">▶</span> View slides</button></div>`
          : `<div class="embed-frame"${b.ratio ? ` style="aspect-ratio:${+(100 / b.ratio).toFixed(5)}"` : ''}>${lazyFrame(b.url, embedTitle(b.url), 'fullscreen')}</div>`)
        : `<div class="embed-frame">${b.html || ''}</div>`;
      break;
    case 'accordion':
      cls += ' accordion-block';
      // Squarespace's "allow multiple open items" is off unless the block says so: opening one item closes the others
      inner = `<div class="acc sqs-html-content"${b.multiple ? ' data-multiple' : ''}>${b.items.map(i => `<details><summary>${esc(i.title)}<span class="acc-ic" aria-hidden="true"><i></i><i></i></span></summary><div>${i.html}</div></details>`).join('')}</div>`;
      break;
    default:
      return '';
  }
  // A shape or text with a link covers its whole box with it (a bubble and its words click through together).
  // Shapes carry the link for the mouse only; the text keeps the single keyboard stop and accessible name.
  const linkTag = extra => `<a class="block-link" href="${esc(b.href)}"${b.target ? ` target="${b.target}" rel="noopener"` : ''}${extra}></a>`;
  const isLinked = b.href && (b.type === 'shape' || b.type === 'text');
  const mouseOnly = ' tabindex="-1" aria-hidden="true"';
  // Text boxes from Figma are often shorter than their words (they overflow the box), so the text carries a second
  // link inside its content that grows with the words; the box-sized one keeps the rest of the box clickable.
  const cover = isLinked ? linkTag(mouseOnly) : '';
  const inContent = isLinked && b.type === 'text' ? linkTag(` aria-label="${esc(linkName(b))}"`) : '';
  return `<div class="fe-block fe-block-${b.id}" style="${vars}"><div class="${cls}" id="block-${b.id}"><div class="sqs-block-content${inContent ? ' has-link' : ''}">${inner}${inContent}</div></div>${cover}</div>`;
}

// Squarespace "gallery strips" section: justified rows of images, all of one row the same height.
// Desktop rows are grouped once at build time for the 1440px reference frame (Squarespace's rule as observed:
// take the images that fit at rowHeight, then keep one more if that lands the row height closer to rowHeight).
// Each row then scales fluidly with CSS (flex-grow = aspect ratio). Phones show one image per row.
const aspectOf = it => { const [w, h] = String(it.dims || '').split('x').map(Number); return w && h ? w / h : 1; };
function stripRows(items, { gutter = 20, rowHeight = 300, frame = 1440, gutterVw = 3 } = {}) {
  const W = frame * (1 - 2 * gutterVw / 100), rows = [];
  for (let i = 0; i < items.length;) {
    let k = 1, sum = aspectOf(items[i]);
    while (i + k < items.length && (sum + aspectOf(items[i + k])) * rowHeight + gutter * k <= W) sum += aspectOf(items[i + k++]);
    if (i + k < items.length) {
      const h = (W - gutter * (k - 1)) / sum, h2 = (W - gutter * k) / (sum + aspectOf(items[i + k]));
      if (Math.abs(h2 - rowHeight) < Math.abs(h - rowHeight)) k++;
    }
    rows.push(items.slice(i, i + k)); i += k;
  }
  return rows;
}
function renderGallery(s, b, i) {
  const rows = b.rows ? b.rows.reduce((a, n) => (a.out.push(b.items.slice(a.i, a.i + n)), a.i += n, a), { out: [], i: 0 }).out : stripRows(b.items, b);
  const fig = it => {
    const ar = aspectOf(it), [w, h] = String(it.dims || '').split('x');
    return `<figure class="gal-item" style="--ar:${+ar.toFixed(5)}"><img src="${it.src}" srcset="${srcsetFor(it.src, +w)}" sizes="(max-width: 767px) 100vw, ${Math.min(100, Math.round(ar / rows.find(r => r.includes(it)).reduce((n, x) => n + aspectOf(x), 0) * 100))}vw"${w ? ` width="${w}" height="${h}"` : ''} alt="${esc(it.alt)}" loading="lazy" decoding="async"></figure>`;
  };
  // mobilePadTop: Squarespace adds 20px above some galleries on phones only (gutter-sized, as measured)
  const secStyle = b.mobilePadTop ? ` style="--gal-pt-m:${b.mobilePadTop}"` : '';
  return `<section class="sec sec-gallery" data-theme="${s.theme || 'white'}" data-section="${i}"${secStyle}><div class="gal gal-strips fe-block-${b.id}" id="block-${b.id}" style="--gal-gap:${b.gutter ?? 20}px">${rows.map(r => `<div class="gal-row">${r.map(fig).join('')}</div>`).join('')}</div></section>`;
}

// ---------- phone layout, generated from the desktop layout ----------
// Phones show the blocks in desktop reading order with even spacing: top to bottom, and blocks that sit side by
// side on desktop (their rows mostly overlap) left to right. Blocks laid over a picture on desktop (a photo with a
// shape and a label on it) stay together as one unit that keeps its desktop arrangement. Small pictures that sit
// side by side on desktop (logos, sketches) stay side by side. Desktop is untouched: the wrappers are
// display: contents there.
const GRID = JSON.parse(fs.readFileSync('src/theme.json', 'utf8')).grid;
const area4 = a => String(a).split('/').map(Number);
const PICTURE = ['image', 'shape', 'video', 'embed'];
function mobilePlan(s) {
  const container = Math.min(GRID.maxWidth, GRID.frameWidth - 2 * GRID.gutter);
  const colW = (container - GRID.gap * 23) / 24, rowH = container * (s.rowScale || GRID.rowScale);
  const pxW = (c1, c2) => (c2 - c1) * (colW + GRID.gap) - GRID.gap;
  const pxH = (r1, r2) => (r2 - r1) * (rowH + GRID.gap) - GRID.gap;
  const items = s.blocks.map((b, i) => { const [r1, c1, r2, c2] = area4(b.d.area); return { b, i, r1, c1, r2, c2 }; });
  // clusters: blocks laid over a picture
  const parent = items.map((_, i) => i);
  const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  // Real overlays only: at least 30% of the smaller block covered, and at least one of the two is a picture the
  // other sits on. Text, buttons and text next to each other are loose boxes, never one unit (their text would
  // overflow a fixed-shape unit on a phone).
  const hit = (a, b) => {
    if (!PICTURE.includes(a.b.type) && !PICTURE.includes(b.b.type)) return false;
    const ov = Math.max(0, Math.min(a.r2, b.r2) - Math.max(a.r1, b.r1)) * Math.max(0, Math.min(a.c2, b.c2) - Math.max(a.c1, b.c1));
    const small = Math.min((a.r2 - a.r1) * (a.c2 - a.c1), (b.r2 - b.r1) * (b.c2 - b.c1));
    return ov > 0 && ov / small >= 0.3;
  };
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) if (hit(items[i], items[j])) parent[find(i)] = find(j);
  const groups = new Map();
  items.forEach((it, i) => { const k = find(i); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); });
  const clusters = [...groups.values()].map(m => ({
    m: m.sort((a, b) => a.i - b.i),
    r1: Math.min(...m.map(x => x.r1)), r2: Math.max(...m.map(x => x.r2)),
    c1: Math.min(...m.map(x => x.c1)), c2: Math.max(...m.map(x => x.c2)),
  })).sort((a, b) => a.r1 - b.r1 || a.c1 - b.c1);
  // lines: units side by side on desktop, read left to right. A unit joins the current line only when, for every
  // unit already in it, the rows overlap by at least half the shorter one and it starts in that unit's top third,
  // so a tall picture beside a stack of shorter ones never pulls the stack into its line, and a picture that
  // starts lower down reads after it. Text never shares a line with pictures: a label beside a photo grid reads
  // before it, not inside it.
  const isText = x => x.m.every(y => !PICTURE.includes(y.b.type));
  const side = (a, b) => Math.min(a.r2, b.r2) - Math.max(a.r1, b.r1) >= 0.5 * Math.min(a.r2 - a.r1, b.r2 - b.r1)
    && b.r1 - a.r1 < (a.r2 - a.r1) / 3;
  const lines = [];
  for (const c of clusters) {
    const last = lines[lines.length - 1];
    if (last && isText(c) === isText(last[0]) && last.every(x => side(x, c))) last.push(c); else lines.push([c]);
  }
  for (const ln of lines) ln.sort((a, b) => a.c1 - b.c1 || a.r1 - b.r1);
  const isPic = c => c.m.every(x => ['image', 'shape'].includes(x.b.type));
  return lines.map(ln => {
    // small pictures side by side stay in a row, everything else stacks
    const row = ln.length > 1 && ln.length <= 9 && ln.every(c => isPic(c) && c.c2 - c.c1 <= 8);
    return { row, clusters: ln.map(c => {
      const w = pxW(c.c1, c.c2), h = pxH(c.r1, c.r2), span = c.c2 - c.c1;
      const text = isText(c);
      // a picture stacked on its own is full width, except a small, short one (a logo), which is centred
      const logo = !row && !text && c.m.length === 1 && isPic(c) && span < 9 && c.r2 - c.r1 <= 6;
      const width = logo ? Math.max(40, Math.round(span / 24 * 200)) : 100;
      // one contained picture: the unit takes the picture's own shape, so no empty band shows around it
      let ar = +(w / h).toFixed(4);
      const b = c.m[0].b, [iw, ih] = String(b.dims || '').split('x').map(Number);
      if (c.m.length === 1 && b.type === 'image' && iw && ih && /object-fit:\s*contain/.test(b.css || '')) ar = +(iw / ih).toFixed(4);
      // a photo with shapes and labels on it: place them by their own phone positions (relative to the phone box they
      // share), so a label sits where it was set on the phone, not where the desktop's wider grid put it
      let mob = null;
      if (c.m.length > 1) {
        const ma = c.m.map(x => ({ x, a: area4(x.b.m?.area) }));
        const pic = ma.filter(y => y.x.b.type === 'image').sort((p, q) => (q.a[2] - q.a[0]) * (q.a[3] - q.a[1]) - (p.a[2] - p.a[0]) * (p.a[3] - p.a[1]))[0];
        const onPic = y => { const a = y.a, q = pic.a, ov = Math.max(0, Math.min(a[2], q[2]) - Math.max(a[0], q[0])) * Math.max(0, Math.min(a[3], q[3]) - Math.max(a[1], q[1])); return y === pic || ov / Math.min((a[2] - a[0]) * (a[3] - a[1]), (q[2] - q[0]) * (q[3] - q[1])) >= 0.3; };
        // only when the phone positions agree with the desktop pairing (every label still sits on its photo)
        if (pic && ma.every(y => y.a.length === 4 && y.a.every(Number.isFinite) && onPic(y))) {
          const R1 = Math.min(...ma.map(y => y.a[0])), R2 = Math.max(...ma.map(y => y.a[2]));
          const C1 = Math.min(...ma.map(y => y.a[1])), C2 = Math.max(...ma.map(y => y.a[3]));
          const [pr1, pc1, pr2, pc2] = pic.a;
          const imgAr = (pic.x.c2 - pic.x.c1 > 0) ? pxW(pic.x.c1, pic.x.c2) / pxH(pic.x.r1, pic.x.r2) : 1;
          const unit = imgAr * (pr2 - pr1) / (pc2 - pc1);   // phone column width / row height
          mob = { cols: C2 - C1, rows: R2 - R1, ar: +(((C2 - C1) * unit) / (R2 - R1)).toFixed(4), area: x => { const a = ma.find(y => y.x === x).a; return `${a[0] - R1 + 1}/${a[1] - C1 + 1}/${a[2] - R1 + 1}/${a[3] - C1 + 1}`; } };
        }
      }
      return { ...c, text, ar: mob ? mob.ar : ar, width, align: logo ? 'center' : 'stretch', span, cols: mob ? mob.cols : c.c2 - c.c1, rows: mob ? mob.rows : c.r2 - c.r1, mob };
    }) };
  });
}
function renderBlocksMobileOrdered(s) {
  const plan = mobilePlan(s);
  return plan.map(line => {
    // percent of the phone screen width one unit of this line gets (for image sizes)
    const total = line.clusters.reduce((n, c) => n + c.span, 0);
    const rowShare = c => !line.row ? c.width : line.clusters.length === 4 ? 48 : line.clusters.length > 4 ? 31 : 100 * c.span / total;
    const html = line.clusters.map(c => {
      const st = [`--mw:${c.width}%`, `--mal:${c.align}`, `--mspan:${c.span}`];
      if (c.m.length === 1) {
        const b = c.m[0].b;
        const ar = c.text ? null : c.ar;
        return `<div class="mcl one${c.text ? ' txt' : ''}" style="${st.join(';')}${ar ? `;--mar:${ar}` : ''}">${renderBlock(b, null, { mvw: rowShare(c) })}</div>`;
      }
      // overlapping blocks: a small grid in the cluster's own desktop coordinates
      st.push(`--mar:${c.ar}`, `--mcols:${c.cols}`, `--mrows:${c.rows}`);
      const inner = c.m.map(x => renderBlock(x.b, c.mob ? c.mob.area(x) : `${x.r1 - c.r1 + 1}/${x.c1 - c.c1 + 1}/${x.r2 - c.r1 + 1}/${x.c2 - c.c1 + 1}`, { mvw: rowShare(c) * Math.min(1, (x.c2 - x.c1) / Math.max(1, c.c2 - c.c1)) })).join('');
      return `<div class="mcl many" style="${st.join(';')}">${inner}</div>`;
    }).join('');
    return line.row ? `<div class="mrow${line.clusters.length === 4 ? ' n4' : line.clusters.length > 4 ? ' n3' : ''}">${html}</div>` : html;
  }).join('');
}

function renderSection(s, i) {
  const gal = s.blocks.length === 1 && s.blocks[0].type === 'gallery' && s.blocks[0];
  if (gal) return renderGallery(s, gal, i);
  const vars = [`--rows-m:${s.rowsMobile}`, `--rows-d:${s.rowsDesktop}`, `--row-scale:${s.rowScale}`];
  const pad = [s.padTop && `--pt:${s.padTop}`, s.padBottom && `--pb:${s.padBottom}`].filter(Boolean);
  // "Exact" sections (Figma-placed): on desktop every block sits where it is in the Figma frame, scaled with the width.
  const exact = s.exact && s.fx && s.blocks.every(x => x.fx);
  const pc = v => +(v * 100).toFixed(3) + '%';
  for (const x of s.blocks) x.fxVars = exact ? `;--fl:${pc(x.fx.x / s.fx.w)};--ft:${pc(x.fx.y / s.fx.h)};--fw:${pc(x.fx.w / s.fx.w)};--fh:${pc(x.fx.h / s.fx.h)}${x.fx.fs ? `;--ffs:${x.fx.fs}` : ''}` : '';
  if (exact) vars.push(`--fxw:${s.fx.w}`, `--fxar:${s.fx.w}/${s.fx.h}`);
  const bg = s.bgImage ? `<div class="sec-bg"><img src="${s.bgImage}" alt="" loading="lazy"></div>` : '';
  return `<section class="sec h-${s.height || 'custom'}${exact ? ' exact' : ''}" data-theme="${s.theme || 'white'}" data-section="${i}">${bg}<div class="sec-in" style="${pad.join(';')}"><div class="fe" style="${vars.join(';')}">${renderBlocksMobileOrdered(s)}</div></div></section>`;
}

const blockCss = sections => sections.flatMap(s => s.blocks.map(b => b.css || '')).join('\n')
  .replace(/\n\s*\n/g, '\n');

// Internal page links point at the final address (/art/, not /art): GitHub Pages would redirect, costing ~0.8 s.
const PAGE_SLUGS = new Set(['home', ...site.pages.map(p => p.slug).filter(Boolean)]);
const slashLinks = html => html.replace(/href="\/([a-z0-9-]+)(#[^"]*)?"/g, (m, slug, hash = '') => PAGE_SLUGS.has(slug) ? `href="/${slug}/${hash}"` : m);
function renderPage(page) {
  imgOnPage = 0;
  const first = page.sections[0]?.theme || 'white';
  const url = '/' + page.slug;
  const title = page.slug ? `${page.title} — ${site.title}` : site.title;
  const desc = page.description || site.description;
  const navLink = n => `<a href="${n.href}"${n.href === url ? ' aria-current="page"' : ''}>${esc(n.label)}</a>`;
  const navLinks = site.nav.map(navLink).join('');
  const caret = (n, ctl) => `<button type="button" class="nav-caret" aria-expanded="false" aria-controls="${ctl}" aria-label="${esc(n.label)} sections"><svg viewBox="0 0 10 6" width="10" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
  const navItems = site.nav.map((n, i) => { const d = navDrop(n, `nd-${i}`); return `<div class="nav-item${d ? ' has-drop' : ''}">${navLink(n)}${d ? caret(n, `nd-${i}`) : ''}${d}</div>`; }).join('');
  const mobileItems = site.nav.map((n, i) => { const d = navDrop(n, `md-${i}`, 'm-drop'); return `<div class="m-item${d ? ' has-drop' : ''}">${navLink(n)}${d ? caret(n, `md-${i}`) : ''}${d}</div>`; }).join('');
  const footer = site.footer ? site.footer.sections.map((s, i) => renderSection(s, 'f' + i)).join('') : '';
  const hasVideo = page.sections.some(s => s.blocks.some(b => b.video?.kind === 'native'));
  const sections = page.sections.map(renderSection).join('\n');
  const hasScaled = /class="[^"]*\bscaled\b/.test(sections + footer);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
${BASE_URL ? `<link rel="canonical" href="${BASE_URL}${url}">` : ''}
${page.hidden || NOINDEX ? '<meta name="robots" content="noindex">' : ''}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/archivo-black-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/space-grotesk-600.woff2" as="font" type="font/woff2" crossorigin>
<style>${SITE_CSS}</style>
<style>${blockCss([...page.sections, ...(site.footer?.sections || [])])}</style>
</head>
<body>
<header class="hdr" data-theme="${first}">
  <a class="skip" href="#main">Skip to Content</a>
  <div class="hdr-in">
    <a class="hdr-title" href="/">${esc(site.title)}</a>
    <nav class="hdr-nav" aria-label="Main">${navItems}</nav>
    <button class="hdr-burger" aria-label="Open menu" aria-expanded="false"><span class="burger-box"><span class="burger-inner"><span class="top-bun"></span><span class="bottom-bun"></span></span></span></button>
  </div>
</header>
<nav class="menu" data-theme="${first}" aria-label="Mobile">${mobileItems}</nav>
${fixHeadingOrder(`<main id="main">
${sections}
</main>
<footer>${footer}</footer>`)}
${hasScaled ? `<script>${FIT_JS}</script>` : ''}
<script src="/site.js?v=${BUILD_ID}" defer></script>
</body>
</html>`;
}

const BUILD_ID = Date.now().toString(36);
// The stylesheet is small: inlined into every page so nothing blocks the first paint.
// Scaled-text sizing runs inline, before the first paint, so it never shifts the page (see src/fit.js)
const FIT_JS = fs.readFileSync('src/fit.js', 'utf8').replace(/^\/\/.*\n/gm, '').replace(/\s*\n\s*/g, '');
const SITE_CSS = fs.readFileSync('src/styles.css', 'utf8').replace(/url\(fonts\//g, 'url(/fonts/').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '\n');

// ---------- nav dropdowns ----------
// site.nav[].menu: [{ label, at: block id to jump to, img: image block id (null = none), logo: true for brand logos } | { heading }]
// Each menu image gets a small webp made here so the dropdown doesn't load full-size photos.
const NAV_TILE = { w: 320, h: 200 }; // 2x the 160x100 tile
const blockById = new Map();
for (const pg of site.pages) for (const sec of pg.sections) for (const b of sec.blocks) blockById.set(b.id, { block: b, page: pg });
const navThumbs = new Map();
const key = it => JSON.stringify([it.file || it.img, !!it.logo, !!it.trim, it.crop || null]);
{
  const { default: sharp } = await import('sharp');
  fs.mkdirSync(path.join(DIST, 'media/nav'), { recursive: true });
  for (const n of site.nav) for (const it of n.menu || []) {
    const src = it.file || (it.img && blockById.get(it.img)?.block.src);   // it.file: image uploaded to public/ just for the tile
    if (!src || navThumbs.has(key(it))) continue;
    const name = path.basename(src).replace(/\.\w+$/, '') + (it.logo ? '-logo' : it.crop ? '-crop' : '-thumb') + '.webp';
    let img = sharp(path.join('public', src)).rotate();
    if (it.crop) img = sharp(await img.extract(it.crop).toBuffer());          // {left, top, width, height} in source px
    // Logos on a plain white margin: trim it so the mark fills the tile (only where flagged; coloured banners keep theirs).
    if (it.logo && it.trim) img = sharp(await img.trim({ threshold: 24 }).toBuffer());
    // Uploaded tile image: keep it whole, fill the spare edge with its own corner colour.
    let edge = null;
    if (it.file) { const { data } = await img.clone().extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true }); edge = { r: data[0], g: data[1], b: data[2], alpha: 1 }; }
    await (it.file
      ? img.resize({ width: NAV_TILE.w, height: NAV_TILE.h, fit: 'contain', background: edge })
      : it.logo
      ? img.resize({ width: NAV_TILE.w - 32, height: NAV_TILE.h - 32, fit: 'inside', withoutEnlargement: true })
      : img.resize({ width: NAV_TILE.w, height: NAV_TILE.h, fit: 'cover', position: 'attention' })
    ).webp({ quality: 80 }).toFile(path.join(DIST, 'media/nav', name));
    navThumbs.set(key(it), '/media/nav/' + name);
  }
}
const navDrop = (n, id, cls = 'nav-drop') => {
  const pageSlug = n.href.replace(/^\//, '');
  // Dropdown entries follow the page order: sorted by where their target sits (section, then row, then column),
  // so moving or reordering sections in Figma reorders the menu too. Entries without a target stay after the one before.
  const where = new Map();
  for (const pg of site.pages) pg.sections.forEach((sec, si) => sec.blocks.forEach(b => { const [r, c] = String(b.d.area).split('/').map(Number); where.set(b.id, [si, r, c]); }));
  let last = [-1, 0, 0];
  const ordered = (n.menu || []).map((it, i) => { const p = where.get(it.at) || [...last.slice(0, 2), last[2] + 0.001]; last = p; return { it, p, i }; })
    .sort((a, b) => a.p[0] - b.p[0] || a.p[1] - b.p[1] || a.p[2] - b.p[2] || a.i - b.i).map(x => x.it);
  const items = ordered.map(it => {
    // Labels and headings follow the page: when the menu item points at a text block, its current text is used,
    // so renaming a heading in Figma renames the dropdown entry too.
    const liveText = id => { const b = blockById.get(id)?.block; return b && b.type === 'text' ? b.html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() : ''; };
    if (it.heading) return `<li class="nav-head">${esc((it.at && liveText(it.at)) || it.heading)}</li>`;
    const target = blockById.get(it.at);
    if (target) it = { ...it, label: liveText(it.at) || it.label };
    if (!target || target.page.slug !== pageSlug) { console.warn(`nav menu: "${it.label}" points at missing block ${it.at} — skipped`); return ''; }
    const thumb = navThumbs.get(key(it));
    const href = `${n.href}#block-${it.at}`;
    if (thumb && (it.logo || it.nolabel)) return `<li><a class="nav-tile ${it.logo ? 'is-logo' : 'is-photo'}" href="${href}" aria-label="${esc(it.label)}"><img src="${thumb}" alt="" loading="lazy" decoding="async"></a></li>`;
    return `<li><a class="nav-tile${thumb ? '' : ' no-img'}" href="${href}">${thumb ? `<img src="${thumb}" alt="" loading="lazy" decoding="async">` : '<i aria-hidden="true">Aa</i>'}<span>${esc(it.label)}</span></a></li>`;
  }).join('');
  return items ? `<div class="${cls}" id="${id}"><ul class="nav-grid" aria-label="${esc(n.label)} sections">${items}</ul></div>` : '';
};
// content.json: lets the Figma plugin read the current site


for (const page of site.pages) {
  const dir = path.join(DIST, page.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), withBase(slashLinks(renderPage(page))));
}
// /home was the same as the homepage on Squarespace (same title "Seoyoung (Elly) Kong", canonical to /)
fs.mkdirSync(path.join(DIST, 'home'), { recursive: true });
fs.writeFileSync(path.join(DIST, 'home', 'index.html'), withBase(slashLinks(renderPage(site.pages[0]))));
// 404
fs.writeFileSync(path.join(DIST, '404.html'), withBase(renderPage({
  slug: '404', title: 'Page not found', hidden: true,
  sections: [{ theme: 'bright-inverse', rowsMobile: 8, rowsDesktop: 10, rowScale: 0.0215, padTop: '4vw', padBottom: '4vw', blocks: [{
    id: 'nf', type: 'text', m: { area: '2/2/8/10', z: 1, align: 'flex-start' }, d: { area: '2/2/10/20', z: 1, align: 'flex-start' },
    html: '<h1>Oops!</h1><p>That page does not exist. <a href="/">Back to the homepage</a>.</p>' }] }],
})));

// static assets
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.cpSync(from, to, { recursive: true }); };
copy('src/styles.css', path.join(DIST, 'styles.css'));
copy('src/site.js', path.join(DIST, 'site.js'));
copy('src/favicon.svg', path.join(DIST, 'favicon.svg'));
copy('public/media', path.join(DIST, 'media'));
if (fs.existsSync('public/video')) copy('public/video', path.join(DIST, 'video'));
// smaller photo sizes (see srcsetFor), kept in .cache/img between builds so only new photos are resized
{
  const { default: sharp } = await import('sharp');
  const CACHE = '.cache/img';
  fs.mkdirSync(CACHE, { recursive: true });
  let made = 0;
  for (const [file, { from, width }] of VARIANTS) {
    const cached = path.join(CACHE, path.basename(file)), out = path.join(DIST, file);
    if (!fs.existsSync(from)) continue;
    if (!fs.existsSync(cached)) { await sharp(from).resize({ width, withoutEnlargement: true }).webp({ quality: width <= 480 ? 72 : 78 }).toFile(cached); made++; }
    fs.copyFileSync(cached, out);
  }
  if (made) console.log(`made ${made} smaller photo sizes`);
}
// Repeat visits: a service worker keeps photos, fonts and posters (GitHub Pages only lets browsers cache 10 min)
fs.writeFileSync(path.join(DIST, 'sw.js'), `// ${BUILD_ID}
const C = 'media-v1';
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !/^\\/(media|fonts)\\/|^\\/video\\/[^/]+\\/poster\\./.test(u.pathname)) return;
  // Photo names carry their content hash, so a saved copy is never out of date: use it without asking the server.
  // Menu thumbnails can be re-cropped under the same name: show the saved one, refresh it in the background.
  const refresh = u.pathname.startsWith('/media/nav/');
  e.respondWith(caches.open(C).then(async c => {
    const hit = await c.match(e.request);
    if (hit && !refresh) return hit;
    const net = fetch(e.request).then(r => { if (r.ok && r.status === 200) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
`);
const fsrc = 'node_modules/@fontsource';
copy(`${fsrc}/archivo-black/files/archivo-black-latin-400-normal.woff2`, path.join(DIST, 'fonts/archivo-black-400.woff2'));
for (const w of [400, 500, 600, 700]) copy(`${fsrc}/space-grotesk/files/space-grotesk-latin-${w}-normal.woff2`, path.join(DIST, `fonts/space-grotesk-${w}.woff2`));
fs.writeFileSync(path.join(DIST, '.nojekyll'), '');
// Figma plugin needs the gallery row grouping the site uses (desktop, 1440px frame)
const withRowSizes = secs => secs.map(s => ({ ...s, blocks: s.blocks.map(b => b.type !== 'gallery' ? b : { ...b, rowSizes: b.rows || stripRows(b.items, b).map(r => r.length) }) }));
const pagesOut = site.pages.map(p => ({ ...p, sections: withRowSizes(p.sections) }));
if (fs.existsSync('content/publish-status.json')) fs.copyFileSync('content/publish-status.json', path.join(DIST, 'publish-status.json'));
fs.writeFileSync(path.join(DIST, 'content.json'), JSON.stringify({ ...site, pages: pagesOut, basePath: BASE_PATH, theme: JSON.parse(fs.readFileSync('src/theme.json', 'utf8')) }));
if (site.domain) fs.writeFileSync(path.join(DIST, 'CNAME'), site.domain + '\n');

// sitemap + robots
if (BASE_URL) {
  const urls = site.pages.filter(p => !p.hidden).map(p => `<url><loc>${BASE_URL}/${p.slug}</loc></url>`).join('');
  fs.writeFileSync(path.join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
  fs.writeFileSync(path.join(DIST, 'robots.txt'), NOINDEX ? 'User-agent: *\nDisallow: /\n' : `User-agent: *\nAllow: /\nSitemap: ${BASE_URL}/sitemap.xml\n`);
}
console.log('built', site.pages.length + 2, 'pages →', DIST);
