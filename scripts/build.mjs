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

function renderBlock(b, clusterArea) {
  const vars = [
    `--am:${clusterArea || b.m.area}`, `--ad:${b.d.area}`, `--zm:${b.m.z}`, `--zd:${b.d.z}`,
    `--jm:${b.m.justify || "flex-start"}`, `--jd:${b.d.justify || "flex-start"}`,
  ].join(';');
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
      const small = b.src.replace(/\.webp$/, '-800.webp');
      const [w, h] = (b.dims || '').split('x').map(Number);
      const cols = span(b.d.area);
      const sizes = `(max-width: 767px) 100vw, ${Math.round((cols / 24) * 100)}vw`;
      const img = `<img src="${b.src}"${isGif ? '' : ` srcset="${small} 800w, ${b.src} 2000w" sizes="${sizes}"`}${w ? ` width="${w}" height="${h}"` : ''} alt="${esc(b.alt)}" loading="lazy" decoding="async" data-edit="${b.id}">`;
      const wrapped = b.href
        ? `<a class="content-fill" href="${esc(b.href)}"${b.target ? ` target="${b.target}" rel="noopener"` : ''}>${img}</a>`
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
        inner = `<div class="media-frame" style="aspect-ratio:${+ratio.toFixed(5)}"><iframe src="${esc(src)}" title="Video" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>`;
      }
      break;
    }
    case 'embed':
      cls += ' embed-block';
      inner = b.url
        ? `<div class="embed-frame"${b.ratio ? ` style="aspect-ratio:${+(100 / b.ratio).toFixed(5)}"` : ''}><iframe src="${esc(b.url)}" title="Embedded content" loading="lazy" allowfullscreen allow="fullscreen"></iframe></div>`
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
  return `<div class="fe-block fe-block-${b.id}" style="${vars}"><div class="${cls}" id="block-${b.id}"><div class="sqs-block-content">${inner}</div></div></div>`;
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
    const small = it.src.replace(/\.webp$/, '-800.webp');
    return `<figure class="gal-item" style="--ar:${+ar.toFixed(5)}"><img src="${it.src}" srcset="${small} 800w, ${it.src} 2000w" sizes="(max-width: 767px) 100vw, ${Math.min(100, Math.round(ar / rows.find(r => r.includes(it)).reduce((n, x) => n + aspectOf(x), 0) * 100))}vw"${w ? ` width="${w}" height="${h}"` : ''} alt="${esc(it.alt)}" loading="lazy" decoding="async"></figure>`;
  };
  // mobilePadTop: Squarespace adds 20px above some galleries on phones only (gutter-sized, as measured)
  const secStyle = b.mobilePadTop ? ` style="--gal-pt-m:${b.mobilePadTop}"` : '';
  return `<section class="sec sec-gallery" data-theme="${s.theme || 'white'}" data-section="${i}"${secStyle}><div class="gal gal-strips fe-block-${b.id}" id="block-${b.id}" style="--gal-gap:${b.gutter ?? 20}px">${rows.map(r => `<div class="gal-row">${r.map(fig).join('')}</div>`).join('')}</div></section>`;
}

// ---------- phone layout, generated from the desktop layout ----------
// Phones show the blocks in desktop reading order (top to bottom, then left to right) with even spacing.
// Blocks that overlap on desktop (a photo with a shape and a label on it) stay together as one unit that keeps
// its desktop arrangement. Small pictures that sit side by side on desktop (logos, sketches) stay side by side.
// Desktop is untouched: the wrappers are display: contents there.
const GRID = JSON.parse(fs.readFileSync('src/theme.json', 'utf8')).grid;
const area4 = a => String(a).split('/').map(Number);
function mobilePlan(s) {
  const container = Math.min(GRID.maxWidth, GRID.frameWidth - 2 * GRID.gutter);
  const colW = (container - GRID.gap * 23) / 24, rowH = container * (s.rowScale || GRID.rowScale);
  const pxW = (c1, c2) => (c2 - c1) * (colW + GRID.gap) - GRID.gap;
  const pxH = (r1, r2) => (r2 - r1) * (rowH + GRID.gap) - GRID.gap;
  const items = s.blocks.map((b, i) => { const [r1, c1, r2, c2] = area4(b.d.area); return { b, i, r1, c1, r2, c2 }; });
  // clusters: blocks whose desktop areas overlap
  const parent = items.map((_, i) => i);
  const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  // Real overlays only: at least 30% of the smaller block covered. Two text boxes that touch are just loose
  // boxes, never one unit.
  const hit = (a, b) => {
    if (a.b.type === 'text' && b.b.type === 'text') return false;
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
  // bands: clusters side by side (their rows overlap)
  const bands = [];
  for (const c of clusters) {
    // text never shares a band with pictures: a wide label beside a photo grid reads before it, not inside it
    const isText = x => x.m.length === 1 && x.m[0].b.type === 'text';
    const last = bands[bands.length - 1];
    const band = last && isText(c) === isText(last[0]) && last.some(x => x.r1 < c.r2 && c.r1 < x.r2) ? last : null;
    if (band) band.push(c); else bands.push([c]);
  }
  for (const bd of bands) bd.sort((a, b) => a.c1 - b.c1 || a.r1 - b.r1);
  const isPic = c => c.m.every(x => ['image', 'shape'].includes(x.b.type));
  return bands.map(bd => {
    // small pictures side by side stay in a row (up to 3), everything else stacks
    const row = bd.length > 1 && bd.length <= 9 && bd.every(c => isPic(c) && c.c2 - c.c1 <= 8);
    return { row, clusters: bd.map(c => {
      const w = pxW(c.c1, c.c2), h = pxH(c.r1, c.r2), span = c.c2 - c.c1;
      const text = c.m.length === 1 && ['text', 'button'].includes(c.m[0].b.type);
      const media = c.m.some(x => ['video', 'embed'].includes(x.b.type));
      // width on a phone: full for text, video and anything wider than a third of the page, else twice its desktop share
      const width = text || row || media || c.m.length > 1 || span >= 9 ? 100 : Math.max(40, Math.round(span / 24 * 200));
      const align = text || width === 100 ? 'stretch' : c.c1 <= 4 ? 'flex-start' : c.c2 >= 24 && c.c1 > 12 ? 'flex-end' : 'center';
      return { ...c, text, ar: +(w / h).toFixed(4), width, align, span, cols: c.c2 - c.c1, rows: c.r2 - c.r1 };
    }) };
  });
}
function renderBlocksMobileOrdered(s) {
  const plan = mobilePlan(s);
  return plan.map(band => {
    const html = band.clusters.map(c => {
      const st = [`--mw:${c.width}%`, `--mal:${c.align}`, `--mspan:${c.span}`];
      if (c.m.length === 1) {
        const b = c.m[0].b;
        const ar = c.text || ['button'].includes(b.type) ? null : c.ar;
        return `<div class="mcl one${c.text ? ' txt' : ''}" style="${st.join(';')}${ar ? `;--mar:${ar}` : ''}">${renderBlock(b)}</div>`;
      }
      // overlapping blocks: a small grid in the cluster's own desktop coordinates
      st.push(`--mar:${c.ar}`, `--mcols:${c.cols}`, `--mrows:${c.rows}`);
      const inner = c.m.map(x => renderBlock(x.b, `${x.r1 - c.r1 + 1}/${x.c1 - c.c1 + 1}/${x.r2 - c.r1 + 1}/${x.c2 - c.c1 + 1}`)).join('');
      return `<div class="mcl many" style="${st.join(';')}">${inner}</div>`;
    }).join('');
    return band.row ? `<div class="mrow${band.clusters.length === 4 ? ' n4' : band.clusters.length > 4 ? ' n3' : ''}">${html}</div>` : html;
  }).join('');
}

function renderSection(s, i) {
  const gal = s.blocks.length === 1 && s.blocks[0].type === 'gallery' && s.blocks[0];
  if (gal) return renderGallery(s, gal, i);
  const vars = [`--rows-m:${s.rowsMobile}`, `--rows-d:${s.rowsDesktop}`, `--row-scale:${s.rowScale}`];
  const pad = [s.padTop && `--pt:${s.padTop}`, s.padBottom && `--pb:${s.padBottom}`].filter(Boolean);
  const bg = s.bgImage ? `<div class="sec-bg"><img src="${s.bgImage}" alt="" loading="lazy"></div>` : '';
  return `<section class="sec h-${s.height || 'custom'}" data-theme="${s.theme || 'white'}" data-section="${i}">${bg}<div class="sec-in" style="${pad.join(';')}"><div class="fe" style="${vars.join(';')}">${renderBlocksMobileOrdered(s)}</div></div></section>`;
}

const blockCss = sections => sections.flatMap(s => s.blocks.map(b => b.css || '')).join('\n')
  .replace(/\n\s*\n/g, '\n');

function renderPage(page) {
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
<link rel="stylesheet" href="/styles.css?v=${BUILD_ID}">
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
<main id="main">
${page.sections.map(renderSection).join('\n')}
</main>
<footer>${footer}</footer>
<script src="/site.js?v=${BUILD_ID}" defer></script>
</body>
</html>`;
}

const BUILD_ID = Date.now().toString(36);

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
  fs.writeFileSync(path.join(dir, 'index.html'), withBase(renderPage(page)));
}
// /home was the same as the homepage on Squarespace (same title "Seoyoung (Elly) Kong", canonical to /)
fs.mkdirSync(path.join(DIST, 'home'), { recursive: true });
fs.writeFileSync(path.join(DIST, 'home', 'index.html'), withBase(renderPage(site.pages[0])));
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
