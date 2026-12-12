// Pull edits from the Figma file back into content/site.json (+ new images into public/media).
// Env: FIGMA_TOKEN (personal access token, file_content:read), FIGMA_FILE_KEY. Optional FORCE=true, DRY_RUN=true.
// Offline testing: FIGMA_FIXTURE=path/to/file.json (and FIGMA_IMAGES_FIXTURE=dir with <imageRef>.png).
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createRequire } from 'module';
import sharp from 'sharp';
const require = createRequire(import.meta.url);
const RichText = require('../src/richtext.cjs');

const SITE_PATH = 'content/site.json';
const STATE_PATH = 'content/figma-state.json';
const MEDIA = 'public/media';
const NS = 'sqsite';
const { FIGMA_TOKEN, FIGMA_FILE_KEY, FIGMA_FIXTURE, FIGMA_IMAGES_FIXTURE } = process.env;
const FORCE = process.env.FORCE === 'true';
const DRY = process.env.DRY_RUN === 'true';

const site = JSON.parse(fs.readFileSync(SITE_PATH, 'utf8'));
const theme = JSON.parse(fs.readFileSync('src/theme.json', 'utf8'));
const state = fs.existsSync(STATE_PATH) ? JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')) : { version: null, nodes: {} };
const changes = [];
const out = msg => { changes.push(msg); console.log('•', msg); };

async function figma(pathname) {
  const r = await fetch('https://api.figma.com/v1/' + pathname, { headers: { 'X-Figma-Token': FIGMA_TOKEN } });
  if (!r.ok) throw new Error(`Figma API ${r.status} for ${pathname}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

// ---------- grid math (desktop, 1440 frame) ----------
const g = theme.grid;
const container = Math.min(g.maxWidth, g.frameWidth - 2 * g.gutter);
const colW = (container - g.gap * (g.columns - 1)) / g.columns;
const rowH = container * g.rowScale;
const X = line => line <= 1 ? 0 : g.gutter + (line - 2) * (colW + g.gap);
function areaFromBox(b, padTop, keepRowSpan) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  let c1 = b.x <= 2 ? 1 : clamp(Math.round((b.x - g.gutter) / (colW + g.gap)) + 2, 2, 25);
  let c2 = b.x + b.width >= g.frameWidth - 2 ? 27 : clamp(Math.round((b.x + b.width + g.gap - g.gutter) / (colW + g.gap)) + 2, c1 + 1, 26);
  const r1 = Math.max(1, Math.round((b.y - padTop) / (rowH + g.gap)) + 1);
  const span = keepRowSpan || Math.max(1, Math.round((b.height + g.gap) / (rowH + g.gap)));
  return `${r1}/${c1}/${r1 + span}/${c2}`;
}
const parseArea = a => String(a).split('/').map(Number);

// ---------- helpers ----------
const pd = n => (n.sharedPluginData && n.sharedPluginData[NS]) || {};
// Old pinks (before the 2026-12 contrast fix) still drawn in Figma map to today's site colors.
const toHex = c => { const h = '#' + [c.r, c.g, c.b].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase(); return (theme.aliases || {})[h] || h; };
const sig = o => crypto.createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 16);
const relBox = (n, frame) => {
  const a = n.absoluteBoundingBox, f = frame.absoluteBoundingBox;
  return { x: a.x - f.x, y: a.y - f.y, width: a.width, height: a.height };
};
const moved = (box, orig, isText) => {
  if (!orig) return false;
  const [x, y, w, h] = orig;
  const d = Math.max(Math.abs(box.x - x), Math.abs(box.y - y), Math.abs(box.width - w), isText ? 0 : Math.abs(box.height - h));
  return d > 3;
};
const imageFillOf = n => (n.fills || []).find(f => f.type === 'IMAGE' && f.visible !== false && f.imageRef);
// Links pointing at the site itself (Figma needs full URLs) go back to site paths.
const SITE_BASES = ['https://le-beaver.github.io/seoyoungkong-art', 'https://www.seoyoungkong.art', 'https://seoyoungkong.art', 'http://localhost:5302'];
const relHref = h => { if (!h) return h; for (const b of SITE_BASES) if (h === b || h.startsWith(b + '/')) return h.slice(b.length) || '/'; return h; };
const slugify = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'img';

// ---------- text: REST node -> paragraphs ----------
function typeFromStyle(st) {
  const sizes = st.fontFamily === 'Archivo Black' ? ['h1', 'h2', 'h3', 'h4'] : ['large', 'p', 'small'];
  return sizes.reduce((best, k) => Math.abs(theme.type[k].size - st.fontSize) < Math.abs(theme.type[best].size - st.fontSize) ? k : best, sizes[0]);
}
function textToParas(node, themeName, origParas, scaled) {
  const th = theme.themes[themeName] || theme.themes.white;
  const chars = node.characters || '';
  const over = node.characterStyleOverrides || [];
  const table = node.styleOverrideTable || {};
  const base = { ...node.style, fills: node.fills };
  const styleAt = i => { const o = over[i]; return o && table[o] ? { ...base, ...table[o], fills: table[o].fills || base.fills } : base; };
  const lines = chars.split('\n');
  const align = { CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justify' }[node.style?.textAlignHorizontal] || null;
  const paras = []; let i = 0;
  lines.forEach((line, li) => {
    const first = styleAt(i + Math.max(0, line.search(/\S/)));
    const orig = origParas[li] || origParas[origParas.length - 1] || { tag: 'p', type: 'p' };
    let type = scaled ? orig.type : typeFromStyle(first);
    let tag = /^h/.test(type) ? type : (orig.tag === 'pre' ? 'pre' : 'p');
    const lt = (node.lineTypes || [])[li];
    const p = { tag, type, align, list: lt && lt !== 'NONE' ? lt : null, runs: [] };
    for (let k = 0; k < line.length; k++) {
      const st = styleAt(i + k);
      const fill = (st.fills || []).find(f => f.type === 'SOLID' && f.visible !== false);
      let color = fill ? toHex(fill.color) : null;
      const def = th[/^h/.test(type) ? 'h' : type] || th.p;
      if (color === def) color = null;
      else if (color) { const name = Object.entries(theme.palette).find(([, v]) => v === color); if (name) color = name[0]; }
      const href = st.hyperlink && st.hyperlink.type === 'URL' ? relHref(st.hyperlink.url) : null;
      const bold = st.fontFamily !== 'Archivo Black' && (st.fontWeight || 600) >= 700;
      const italic = !!st.italic;
      const last = p.runs[p.runs.length - 1];
      if (last && last.color === color && last.href === href && last.bold === bold && last.italic === italic) last.text += line[k];
      else p.runs.push({ text: line[k], color, href, bold, italic });
    }
    paras.push(p);
    i += line.length + 1;
  });
  return paras;
}

// ---------- images ----------
let imageUrls = null;
async function imageUrl(ref) {
  if (FIGMA_IMAGES_FIXTURE) return 'file://' + path.resolve(FIGMA_IMAGES_FIXTURE, ref + '.png');
  if (!imageUrls) imageUrls = (await figma(`files/${FIGMA_FILE_KEY}/images`)).meta.images;
  return imageUrls[ref];
}
// Figma image hash -> site file, remembered in figma-state.json so a layer whose photo is already on the site
// (an undone delete, a copy) never needs Figma to upload it again.
const media = { ...(state.media || {}) };
async function saveImage(ref, label) {
  const known = media[ref];
  if (known && fs.existsSync(path.join('public', known.src))) return known;
  const url = await imageUrl(ref);
  if (!url) throw new Error('No download URL for image ' + ref);
  if (url.startsWith('file://') && !fs.existsSync(url.slice(7))) throw new Error(`photo “${label}” was not sent by Figma — press Publish again`);
  const buf = url.startsWith('file://') ? fs.readFileSync(url.slice(7)) : Buffer.from(await (await fetch(url)).arrayBuffer());
  const name = `${slugify(label)}-${ref.slice(0, 8)}`;
  const meta = await sharp(buf).metadata();
  if (!DRY) {
    fs.mkdirSync(MEDIA, { recursive: true });
    await sharp(buf).rotate().resize({ width: 2000, withoutEnlargement: true }).webp({ quality: 82 }).toFile(`${MEDIA}/${name}.webp`);
    await sharp(buf).rotate().resize({ width: 800, withoutEnlargement: true }).webp({ quality: 78 }).toFile(`${MEDIA}/${name}-800.webp`);
  }
  return (media[ref] = { src: `/media/${name}.webp`, dims: `${meta.width}x${meta.height}` });
}

// ---------- main ----------
let file;
if (FIGMA_FIXTURE) file = JSON.parse(fs.readFileSync(FIGMA_FIXTURE, 'utf8'));
else {
  if (!FIGMA_TOKEN || !FIGMA_FILE_KEY) { console.log('FIGMA_TOKEN / FIGMA_FILE_KEY not set — nothing to sync.'); process.exit(0); }
  const head = await figma(`files/${FIGMA_FILE_KEY}?depth=1`);
  if (!FORCE && head.version === state.version) { console.log('Figma file unchanged (version ' + head.version + ').'); process.exit(0); }
  file = await figma(`files/${FIGMA_FILE_KEY}?plugin_data=shared`);
}

const pageFrames = [];
const strays = [];   // top-level layers on a Site canvas outside every page frame: never published
(function walk(n) {
  if (pd(n).kind === 'page') { pageFrames.push(n); return; }
  const kids = n.children || [];
  if (n.type === 'CANVAS' && kids.some(c => pd(c).kind === 'page')) {
    for (const c of kids) if (pd(c).kind !== 'page' && c.visible !== false) strays.push({ page: n.name || 'Site page', name: c.name });
  }
  for (const c of kids) walk(c);
})(file.document);
// The plugin's export only carries page frames, so it lists the other top-level layers of Site canvases separately.
for (const s of file.document.strays || []) strays.push(s);
if (!pageFrames.length) { console.log('No "Site · …" pages in this Figma file yet. Run the plugin once.'); process.exit(0); }

const newState = { version: file.version, nodes: { ...state.nodes }, seeds: { ...(state.seeds || {}) }, media };
let sidsAdded = false;

// Lookups across the whole site, so layers and sections copied between pages/sections can be cloned.
const allSections = () => [...site.pages.flatMap(p => p.sections), ...site.footer.sections];
const findBlockAnywhere = id => { for (const s of allSections()) { const b = s.blocks.find(x => x.id === id); if (b) return { block: b, section: s }; } return null; };
function findSectionBySeed(slugPath, index) {
  const slug = (slugPath || '').replace(/^\//, '');
  const page = slug === '__footer' ? { sections: site.footer.sections } : site.pages.find(p => p.slug === slug);
  const snap = state.seeds && state.seeds[slug];
  const order = snap ? snap.order : page && page.sections.map(s => s.sid);
  return page && order ? page.sections.find(s => s.sid === order[+index]) : null;
}
const figId = n => 'fig' + n.id.replace(/[^0-9a-z]/gi, '');
const fxJobs = [];
// A layer's box in its section frame, plus its biggest font size for text (Figma px, 1440-wide frame).
const fxOf = (n, box) => {
  const r = v => Math.round(v * 10) / 10;
  const fx = { x: r(box.x), y: r(box.y), w: r(box.width), h: r(box.height) };
  if (n.type === 'TEXT') {
    const over = Object.values(n.styleOverrideTable || {}).map(o => o.fontSize).filter(Boolean);
    const sizes = over.length ? over : [n.style && n.style.fontSize].filter(Boolean);
    if (sizes.length) fx.fs = r(Math.max(...sizes));
  }
  return fx;
};
const clone = o => JSON.parse(JSON.stringify(o));
const notes = [];     // harmless things worth mentioning (scratch Figma pages)
const skipped = [];   // things in Figma the sync could not apply; listed in the summary so nothing is lost silently
const newSections = [];   // sections added from Figma; their headings join the page's header dropdown
for (const s of strays) skipped.push(`${s.page}: “${s.name}” is outside the page frame — move it inside a Section frame`);
// Header chrome is drawn by the plugin and locked; edits to it are not published (the menu lives in content/site.json).
const norm = t => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();
const headerEdited = [];
function checkHeader(pageTitle, hdr) {
  const d = pd(hdr);
  const want = [d.title != null ? d.title : site.title, d.nav != null ? d.nav : site.nav.map(n => n.label).join('     ')].map(norm).sort();
  const texts = [];
  (function walk(n) { for (const c of n.children || []) { if (c.visible === false) continue; if (c.type === 'TEXT') texts.push(norm(c.characters)); walk(c); } })(hdr);
  if (texts.sort().join('\n') !== want.join('\n')) headerEdited.push(pageTitle);
}
// Shape colours: Figma fill hex -> palette name, written into the block's --shape-block-background-color.
const shapeColorOf = b => { const m = (b.css || '').match(/--shape-block-background-color:\s*hsla\(var\(--([A-Za-z]+)-hsl\)/); return m ? theme.palette[m[1]] : null; };
function figmaShapeColor(n) {
  let hit = null;
  (function walk(x) {
    if (hit) return;
    const f = (x.fills || []).find(p => p.type === 'SOLID' && p.visible !== false);
    if (f) { hit = toHex(f.color); return; }
    for (const c of x.children || []) if (c.visible !== false) walk(c);
  })(n);
  return hit;
}

for (const pf of pageFrames) {
  const slug = (pd(pf).slug || '').replace(/^\//, '');
  const page = slug === '__footer' ? { title: 'Footer', sections: site.footer.sections } : site.pages.find(p => p.slug === slug);
  if (!page) { console.log('Skipping unknown page', slug); notes.push(`Figma page “${pf.name}” is not on the site (scratch copy; new site pages are added by Claude)`); continue; }
  const isFooter = slug === '__footer';
  // Section frames: the plugin's own, plus plain frames the user drew straight on the page (new sections).
  const sectionFrames = (pf.children || []).filter(c => pd(c).kind === 'section' || (!isFooter && c.type === 'FRAME' && !pd(c).kind && c.visible !== false));
  // Anything else placed straight on the page frame belongs to no section, so it cannot be published.
  for (const c of pf.children || []) {
    if (pd(c).kind === 'chrome') { checkHeader(page.title, c); continue; }
    if (c.visible === false || sectionFrames.includes(c)) continue;
    skipped.push(`${page.title}: “${c.name}” is outside every section — move it inside a Section frame`);
  }
  // Sections carry a stable sid. Figma frames carry the index they were drawn with; the order list for that
  // drawing (its seed) is remembered so reordering sections here never scrambles later syncs.
  let sidN = Math.max(-1, ...page.sections.map(s => +String(s.sid || '').replace(/\D/g, '') || -1));
  for (const s of page.sections) if (!s.sid) { s.sid = 's' + (++sidN); sidsAdded = true; }
  const own = sectionFrames.filter(sf => pd(sf).kind === 'section' && pd(sf).slug === pd(pf).slug);
  const seed = own.length ? pd(own[0]).seed : '';
  const snap = state.seeds && state.seeds[slug];
  const drawOrder = snap && snap.seed === seed ? snap.order : page.sections.map(s => s.sid);
  newState.seeds[slug] = { seed, order: drawOrder };
  const kept = new Map();   // sid -> frame y
  // Galleries are read-only in Figma (and older Figma files don't draw them at all), so they never count or get deleted.
  let seen = 0, total = 0;
  const pending = [];
  fxJobs.length = 0;

  for (const sf of sectionFrames) {
    const sd = pd(sf);
    // 1) a section added in Figma earlier (copied from another page, duplicated, or drawn new) keeps its frame id
    let sec = page.sections.find(x => x.sid === figId(sf));
    // 2) the plugin's own frame for this page
    if (!sec && sd.kind === 'section' && sd.slug === pd(pf).slug) {
      const cand = page.sections.find(x => x.sid === drawOrder[+sd.index]);
      if (cand && !kept.has(cand.sid)) sec = cand;
    }
    // 3) otherwise it is new here: a copy of a section from this or another page, or a frame drawn from scratch
    if (!sec) {
      const src = sd.kind === 'section' ? findSectionBySeed(sd.slug, sd.index) : null;
      sec = src ? { ...clone(src), blocks: [] } : { theme: 'white', padTop: 'calc(0vmax / 10)', padBottom: 'calc(0vmax / 10)', height: 'custom', width: 'full-bleed', rowsMobile: 2, rowsDesktop: 2, rowScale: g.rowScale || 0.0215, gap: 11, blocks: [] };
      sec.sid = figId(sf);
      sec.rowsMobile = 2;
      sec.rowsDesktop = Math.max(1, Math.round(sf.absoluteBoundingBox.height / (rowH + g.gap)));
      const newSec = sec;
      pending.push(async () => { page.sections.push(newSec); newSections.push({ page, sec: newSec }); out(`${page.title}: new section “${sf.name}”${src ? ' (copied)' : ''}`); });
    }
    // Background color changed in Figma: switch to the site theme with that background, picking the one whose
    // text colors match the section's text layers. Text in the section is then re-read against the new theme.
    let themeChanged = false;
    const frameFill = (sf.fills || []).find(f => f.type === 'SOLID' && f.visible !== false);
    const bgNow = frameFill && toHex(frameFill.color);
    if (bgNow && !isFooter && (theme.themes[sec.theme] || {}).bg !== bgNow) {
      const textColors = (sf.children || []).filter(c => c.type === 'TEXT').map(c => { const f = (c.fills || []).find(x => x.type === 'SOLID'); return f && toHex(f.color); }).filter(Boolean);
      const cands = Object.entries(theme.themes).filter(([, t]) => t.bg === bgNow);
      if (cands.length) {
        const score = ([, t]) => textColors.filter(c => c === t.h || c === t.p).length;
        const best = cands.reduce((a, b) => score(b) > score(a) ? b : a)[0];
        const was = sec.theme; sec.theme = best; themeChanged = true;
        if (page.sections.includes(sec)) out(`${page.title}: section “${sf.name}” background → ${bgNow} (${was} → ${best})`);
      } else skipped.push(`${page.title} / ${sf.name}: background ${bgNow} is not one of the site's section colors`);
    }
    kept.set(sec.sid, sf.absoluteBoundingBox ? sf.absoluteBoundingBox.y : 0);
    if (sec.exact && sf.absoluteBoundingBox) { const fx = { w: Math.round(sf.absoluteBoundingBox.width * 10) / 10, h: Math.round(sf.absoluteBoundingBox.height * 10) / 10 }; if (JSON.stringify(sec.fx) !== JSON.stringify(fx)) { if (sec.fx) out(`${page.title}: resized section “${sf.name}”`); sec.fx = fx; sidsAdded = true; } }
    total += sec.blocks.filter(b => b.type !== 'gallery').length;
    const padTop = +sd.padTop || 0;
    const present = new Set();
    const seenIds = new Set();   // block ids already used by an earlier layer in this section
    let cloneShift = null;       // mobile rows to push copies below the existing layout
    let nextMobileRow = Math.max(1, ...sec.blocks.map(b => parseArea(b.m.area)[2]));

    for (const n of sf.children || []) {
      const d = pd(n);
      const box = relBox(n, sf);
      // A layer is this section's own block only the first time its id shows up here. Copies/duplicates of it,
      // and layers copied in from another section or page, become new blocks cloned from their source.
      const isOwn = d.kind === 'block' && !seenIds.has(d.id) && sec.blocks.some(b => b.id === d.id);
      if (d.kind === 'block') seenIds.add(d.id);
      if (sec.exact && n.visible !== false) fxJobs.push([sec, isOwn ? d.id : figId(n), fxOf(n, box)]);
      if (!isOwn) {
        if (n.visible === false) continue;
        const img = imageFillOf(n);
        const id = figId(n);
        const existing = sec.blocks.find(b => b.id === id);
        present.add(id);
        if (existing) {
          // A block that was added in Figma: keep following its edits.
          if (existing.type === 'text' && n.type === 'TEXT') {
            const html = RichText.parasToHtml(textToParas(n, sec.theme, RichText.htmlToParas(existing.html || ''), existing.scaled));
            if (html !== existing.html) pending.push(async () => { existing.html = html; out(`${page.title}: text → “${(n.characters || '').slice(0, 50).replace(/\n/g, ' / ')}”`); });
          } else if (existing.type === 'image' && img && img.imageRef !== existing.figImg) {
            if (!existing.figImg) { existing.figImg = img.imageRef; sidsAdded = true; }   // blocks added before this was tracked
            else pending.push(async () => {
              const saved = await saveImage(img.imageRef, n.name.replace(/^Image:\s*/, '') || 'image');
              existing.src = saved.src; existing.dims = saved.dims; existing.figImg = img.imageRef;
              existing.css = (existing.css || '').replace(/--image-component-native-aspect-ratio:[^;]*;/, `--image-component-native-aspect-ratio: ${saved.dims.replace('x', '/')};`);
              out(`${page.title}: image replaced (${n.name})`);
            });
          }
          // Position: follow the layer only when it moved since the last publish (a hand-tuned area stays otherwise).
          const nb = [box.x, box.y, box.width, box.height].map(v => Math.round(v * 10) / 10);
          if (!existing.figBox) { existing.figBox = nb; sidsAdded = true; }
          else if (moved(box, existing.figBox, n.type === 'TEXT')) {
            const [x0, y0] = existing.figBox;
            const [or1, oc1, or2, oc2] = parseArea(existing.d.area);
            const sameCols = Math.abs(box.x - x0) <= 3 && Math.abs(box.width - existing.figBox[2]) <= 3;
            const fresh = parseArea(areaFromBox(box, padTop));
            const r1 = Math.max(1, or1 + Math.round((box.y - y0) / (rowH + g.gap)));
            const span = n.type === 'TEXT' || Math.abs(box.height - existing.figBox[3]) <= 3 ? or2 - or1 : fresh[2] - fresh[0];
            const area = `${r1}/${sameCols ? oc1 : fresh[1]}/${r1 + span}/${sameCols ? oc2 : fresh[3]}`;
            pending.push(async () => { existing.figBox = nb; if (area !== existing.d.area) { existing.d.area = area; sec.rowsDesktop = Math.max(sec.rowsDesktop, r1 + span - 1); out(`${page.title}: moved/resized ${existing.type} ${id}`); } });
          }
          continue;
        }
        // New layer: a copy of an existing block (from anywhere on the site) or drawn from scratch.
        const found = d.kind === 'block' ? findBlockAnywhere(d.id) : null;
        const src = found && found.block;
        const area = areaFromBox(box, padTop);
        const [r1, , r2, ] = parseArea(area);
        const mSpan = Math.max(2, Math.round((r2 - r1) * 1.4));
        let m = { area: `${nextMobileRow}/2/${nextMobileRow + mSpan}/10`, z: 20, justify: 'flex-start', align: 'flex-start' };
        if (src && found.section === sec) {
          // keep the copy's mobile layout the same shape as its source, pushed below everything else
          const [sr1, sc1, sr2, sc2] = parseArea(src.m.area);
          if (cloneShift === null) cloneShift = nextMobileRow + 2 - sr1;
          m = { ...src.m, area: `${sr1 + cloneShift}/${sc1}/${sr2 + cloneShift}/${sc2}` };
          nextMobileRow = Math.max(nextMobileRow, sr2 + cloneShift);
        } else nextMobileRow += mSpan;
        const rowsM = nextMobileRow + 1;
        const figBox = [box.x, box.y, box.width, box.height].map(v => Math.round(v * 10) / 10);
        const grow = () => { sec.rowsMobile = Math.max(sec.rowsMobile, rowsM); sec.rowsDesktop = Math.max(sec.rowsDesktop, parseArea(area)[2] - 1); };
        const cloneCss = (dims) => { let c = (src.css || '').split(src.id).join(id); if (dims) c = c.replace(/--image-component-native-aspect-ratio:[^;]*;/, `--image-component-native-aspect-ratio: ${dims.replace('x', '/')};`); return c; };
        if (src && n.type === 'TEXT' && src.type === 'text') {
          const paras = textToParas(n, sec.theme, RichText.htmlToParas(src.html || ''), src.scaled);
          const block = { ...clone(src), id, m, d: { ...src.d, area }, css: cloneCss(), html: RichText.parasToHtml(paras), figBox };
          pending.push(async () => { sec.blocks.push(block); grow(); out(`${page.title}: copied text “${(n.characters || '').slice(0, 40)}”`); });
        } else if (src && src.type === 'image' && img) {
          pending.push(async () => {
            const same = img.imageRef === d.img;
            const saved = same ? { src: src.src, dims: src.dims } : await saveImage(img.imageRef, n.name.replace(/^Image:\s*/, '') || 'image');
            sec.blocks.push({ ...clone(src), id, m, d: { ...src.d, area }, css: cloneCss(saved.dims), src: saved.src, dims: saved.dims, figImg: img.imageRef, figBox });
            grow(); out(`${page.title}: copied image “${n.name}”`);
          });
        } else if (src && src.type !== 'text' && src.type !== 'image' && src.type !== 'gallery') {
          // shapes, buttons, videos, embeds, …: same content, new place
          const block = { ...clone(src), id, m, d: { ...src.d, area }, css: cloneCss(), figBox };
          pending.push(async () => { sec.blocks.push(block); grow(); out(`${page.title}: copied ${src.type}`); });
        } else if (n.type === 'TEXT') {
          const paras = textToParas(n, sec.theme, [], false);
          const block = { id, type: 'text', m, d: { area, z: 20, justify: 'flex-start', align: 'flex-start' }, scaled: false, html: RichText.parasToHtml(paras), figBox };
          pending.push(async () => { sec.blocks.push(block); grow(); out(`${page.title}: new text “${(n.characters || '').slice(0, 40)}”`); });
        } else if (img) {
          pending.push(async () => {
            const saved = await saveImage(img.imageRef, n.name || 'image');
            sec.blocks.push({ id, type: 'image', m, d: { area, z: 20, justify: 'center', align: 'center' }, css: `#block-${id} { --image-component-object-fit: cover; }`, src: saved.src, alt: '', dims: saved.dims, lightbox: 'dark', figImg: img.imageRef, figBox });
            grow(); out(`${page.title}: new image “${n.name}”`);
          });
        } else {
          present.delete(id);
          skipped.push(`${page.title} / ${sf.name}: “${n.name}” (${n.type.toLowerCase()}) — only text, images and copies of site blocks can be published`);
        }
        continue;
      }

      const block = sec.blocks.find(b => b.id === d.id);
      present.add(d.id);
      // Galleries are drawn read-only (locked) in Figma; they are edited in content/site.json only.
      if (block.type === 'gallery') continue;
      seen++;
      const key = `${slug}/${d.id}`;
      const prev = newState.nodes[key];
      const fresh = !prev || prev.seed !== d.seed;
      const isText = n.type === 'TEXT';

      // A link set in Figma on a bubble or its words (Prototype → Open link, or a whole-text link) makes the block clickable.
      if (block.type === 'shape' || block.type === 'text') {
        const ov = n.characterStyleOverrides || [];
        const wholeLink = isText && ov.length && ov.length === (n.characters || '').length && ov.every(i => n.styleOverrideTable?.[i]?.hyperlink?.url)
          ? n.styleOverrideTable[ov[0]].hyperlink.url : null;
        const raw = n.openUrl || wholeLink;
        const linkTo = raw && relHref(raw);
        if (linkTo && linkTo !== block.href) pending.push(async () => { block.href = linkTo; out(`${page.title}: ${block.type} link → ${linkTo}`); });
      }

      // position / size: work out the grid area from where the layer is now, relative to where the
      // plugin put it (orig box + orig area). Applies on any move since the last sync, including moving back.
      let orig; try { orig = JSON.parse(d.box || 'null'); } catch { orig = null; }
      const lastBox = prev && prev.box;
      const changedSinceLast = lastBox ? moved(box, lastBox, isText) : moved(box, orig, isText);
      if (orig && changedSinceLast) {
        const base = d.area || block.d.area;
        const [or1, oc1, or2, oc2] = parseArea(base);
        const dRows = Math.round((box.y - orig[1]) / (rowH + g.gap));
        const sameCols = Math.abs(box.x - orig[0]) <= 3 && Math.abs(box.width - orig[2]) <= 3;
        const sameH = isText || Math.abs(box.height - orig[3]) <= 3;
        const span = sameH ? (or2 - or1) : Math.max(1, Math.round((box.height + g.gap) / (rowH + g.gap)));
        const cols = sameCols ? [oc1, oc2] : areaFromBox(box, padTop).split('/').filter((_, i) => i % 2 === 1).map(Number);
        const r1 = Math.max(1, or1 + dRows);
        const area = `${r1}/${cols[0]}/${r1 + span}/${cols[1]}`;
        if (area !== block.d.area) {
          pending.push(async () => { block.d.area = area; sec.rowsDesktop = Math.max(sec.rowsDesktop, r1 + span - 1); out(`${page.title}: moved/resized ${block.type} ${d.id}`); });
        }
      }

      const entry = { seed: d.seed, box: [box.x, box.y, box.width, box.height] };
      if (isText && block.type === 'text') {
        const origParas = RichText.htmlToParas(block.html || '');
        const s = sig([n.characters, n.characterStyleOverrides, n.styleOverrideTable, n.style, n.fills, n.lineTypes]);
        entry.sig = s;
        const charsChanged = n.characters !== d.chars;
        const styleChanged = !fresh && prev.sig && prev.sig !== s;
        if (themeChanged || (fresh && charsChanged) || (!fresh && prev.sig !== s && (charsChanged || styleChanged))) {
          const html = RichText.parasToHtml(textToParas(n, sec.theme, origParas, block.scaled));
          if (RichText.plain(RichText.htmlToParas(html)) !== RichText.plain(origParas) || html !== RichText.parasToHtml(origParas)) {
            pending.push(async () => { block.html = html; out(`${page.title}: text → “${n.characters.slice(0, 50).replace(/\n/g, ' / ')}”`); });
          }
        }
      } else if (block.type === 'image') {
        const img = imageFillOf(n);
        entry.img = img && img.imageRef;
        if (img && img.imageRef === d.img && block.src) media[img.imageRef] = media[img.imageRef] || { src: block.src, dims: block.dims };
        if (img && img.imageRef !== d.img && (!prev || prev.img !== img.imageRef || fresh)) {
          pending.push(async () => {
            const saved = await saveImage(img.imageRef, n.name.replace(/^Image:\s*/, '') || 'image');
            block.src = saved.src; block.dims = saved.dims;
            block.css = (block.css || '').replace(/--image-component-native-aspect-ratio:[^;]*;/, `--image-component-native-aspect-ratio: ${saved.dims.replace('x', '/')};`);
            out(`${page.title}: image replaced (${n.name})`);
          });
        }
      } else if (block.type === 'shape') {
        // Colour: follow the Figma fill only when it changed since it was drawn / last published.
        const now = figmaShapeColor(n), site0 = shapeColorOf(block);
        const ref = (!fresh && prev.color) || d.color || site0;
        entry.color = now || ref;
        if (now && !site0 && ref && now !== ref) skipped.push(`${page.title} / ${sf.name}: shape colour change to ${now} can't be published for this shape — ask Claude`);
        if (now && site0 && now !== ref && now !== site0) {
          const name = Object.entries(theme.palette).find(([, v]) => v === now);
          if (name) pending.push(async () => {
            block.css = block.css.replace(/(--shape-block-background-color:\s*hsla\(var\(--)[A-Za-z]+(-hsl\))/g, `$1${name[0]}$2`);
            out(`${page.title}: shape ${d.id} colour → ${name[0]} (${now})`);
          });
          else { entry.color = ref; skipped.push(`${page.title} / ${sf.name}: shape colour ${now} is not one of the site's colours (${Object.values(theme.palette).join(', ')})`); }
        }
      } else if (block.type === 'button') {
        const t = (n.children || []).find(c => c.type === 'TEXT');
        if (t) {
          const href = relHref((t.style && t.style.hyperlink && t.style.hyperlink.url) || Object.values(t.styleOverrideTable || {}).map(s => s.hyperlink && s.hyperlink.url).find(Boolean)) || block.href;
          const label = t.characters.trim();
          if (label !== d.label || href !== block.href) {
            pending.push(async () => { block.text = label; block.href = href; out(`${page.title}: button → “${label}” ${href}`); });
          }
        }
      } else if (block.type === 'video' || block.type === 'embed') {
        const t = (n.children || []).find(c => c.type === 'TEXT' && c.name === 'Link') || (n.children || []).find(c => c.type === 'TEXT');
        const url = t && t.characters.trim();
        if (url && url !== d.url && /^https?:\/\//.test(url)) {
          pending.push(async () => {
            if (block.type === 'video') block.video = { kind: 'embed', url, aspect: 16 / 9 };
            else block.url = url;
            out(`${page.title}: ${block.type} link → ${url}`);
          });
        }
      }
      newState.nodes[key] = entry;
    }

    // deletions
    for (const b of sec.blocks) {
      if (!present.has(b.id) && b.type !== 'gallery') pending.push(async () => { sec.blocks = sec.blocks.filter(x => x.id !== b.id); out(`${page.title}: removed ${b.type} ${b.id}`); });
    }
  }

  // Safety: if most of a page's layers are missing, the Figma page was probably damaged — don't wipe the site.
  const deletions = total - seen;
  if (total > 4 && deletions / total > 0.4) {
    console.log(`⚠ ${page.title}: ${deletions} of ${total} layers missing in Figma — skipping this page to be safe.`);
    skipped.push(`${page.title}: NOT published — ${deletions} of ${total} layers are missing in Figma (looks like an accident). Undo in Figma, or ask Claude to force it.`);
    continue;
  }
  for (const fn of pending) {
    try { await fn(); } catch (e) { skipped.push(`${page.title}: ${e.message}`); }
  }
  // Exact Figma boxes (used by sections marked "exact" to place blocks like the Figma frame on desktop).
  for (const [sec, id, fx] of fxJobs.splice(0)) {
    const blk = sec.blocks.find(x => x.id === id);
    if (!blk || JSON.stringify(blk.fx) === JSON.stringify(fx)) continue;
    // a box seen for the first time is bookkeeping; a box that changed is a visible move/resize, so list it
    if (blk.fx) out(`${page.title}: moved ${blk.type} ${id}`);
    blk.fx = fx; sidsAdded = true;
  }

  // Sections deleted or moved in Figma. Needs at least one section frame, never touches the footer.
  if (!isFooter && kept.size) {
    const gone = page.sections.filter(x => !kept.has(x.sid));
    for (const g of gone) out(`${page.title}: removed section ${g.sid} (${g.blocks.length} blocks)`);
    const rest = page.sections.filter(x => kept.has(x.sid));
    rest.sort((a, b) => kept.get(a.sid) - kept.get(b.sid));
    if (rest.some((x, i) => x !== page.sections.filter(y => kept.has(y.sid))[i])) out(`${page.title}: sections reordered`);
    page.sections.splice(0, page.sections.length, ...rest);
  }
}

if (headerEdited.length) skipped.push(`Header (${headerEdited.join(', ')}): edits to the header aren't published — ask Claude to change the menu`);

// Header dropdown: a new section with a heading gets its own entry (build.mjs sorts entries into page order).
for (const { page, sec } of newSections) {
  const nav = site.nav.find(n => n.href === '/' + page.slug);
  if (!nav || !nav.menu || !page.sections.includes(sec)) continue;
  const byPos = bl => bl.slice().sort((a, b) => parseArea(a.d.area)[0] - parseArea(b.d.area)[0] || parseArea(a.d.area)[1] - parseArea(b.d.area)[1]);
  const head = byPos(sec.blocks.filter(b => b.type === 'text' && /^<h[1-3]/.test(b.html || '')))[0];
  if (!head || nav.menu.some(it => it.at === head.id)) continue;
  const img = byPos(sec.blocks.filter(b => b.type === 'image'))[0];
  const label = RichText.plain(RichText.htmlToParas(head.html)).trim();
  nav.menu.push({ label, at: head.id, img: img ? img.id : null });
  out(`${nav.label} menu: added “${label}”`);
}

// What this publish did, served at /publish-status.json so the Figma plugin can say when it is live.
if (!DRY && FIGMA_FIXTURE) fs.writeFileSync('content/publish-status.json', JSON.stringify({ version: String(file.version), at: new Date().toISOString(), changes, skipped, notes }, null, 2) + '\n');

if (!DRY) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(newState, null, 2) + '\n');
  if (changes.length || sidsAdded) fs.writeFileSync(SITE_PATH, JSON.stringify(site, null, 2));
}
let summary = changes.length ? `Figma edits: ${changes.length} change(s)\n\n- ${changes.join('\n- ')}` : 'No content changes.';
if (notes.length) summary += `\n\nNotes:\n- ${notes.join('\n- ')}`;
if (skipped.length) { summary += `\n\nNot published (${skipped.length}):\n- ${skipped.join('\n- ')}`; console.log('⚠ ' + skipped.join('\n⚠ ')); }
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `skipped=${skipped.length}\n`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changes.length ? 'true' : 'false'}\n`);
fs.writeFileSync(process.env.SYNC_SUMMARY || '/dev/null', summary);
console.log(summary);
