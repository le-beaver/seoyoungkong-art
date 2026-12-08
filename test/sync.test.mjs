// Offline test for scripts/figma-sync.mjs: fakes a Figma REST document shaped like the plugin's output,
// applies edits, runs the sync in a temp copy of the repo and checks site.json.
import fs from 'fs'; import os from 'os'; import path from 'path'; import { execFileSync } from 'child_process';
import { createRequire } from 'module'; import sharp from 'sharp';
const require = createRequire(import.meta.url);
const RichText = require('../src/richtext.cjs');
const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-test-'));
for (const d of ['content', 'src', 'scripts']) fs.cpSync(path.join(repo, d), path.join(tmp, d), { recursive: true });
fs.symlinkSync(path.join(repo, 'node_modules'), path.join(tmp, 'node_modules'));
fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}');
const site = JSON.parse(fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8'));
const theme = JSON.parse(fs.readFileSync(path.join(tmp, 'src/theme.json'), 'utf8'));
const g = theme.grid, container = Math.min(g.maxWidth, g.frameWidth - 2 * g.gutter), colW = (container - g.gap * 23) / 24, rowH = container * g.rowScale;
const X = l => l <= 1 ? 0 : g.gutter + (l - 2) * (colW + g.gap);
const box = (area, pt) => { const [r1, c1, r2, c2] = area.split('/').map(Number); const x = X(c1); const right = c2 >= 27 ? 1440 : X(c2) - g.gap; return { x, y: pt + (r1 - 1) * (rowH + g.gap), width: right - x, height: (r2 - r1) * (rowH + g.gap) - g.gap }; };
const hexToRgb = h => { const n = parseInt(h.slice(1), 16); return { r: (n >> 16 & 255) / 255, g: (n >> 8 & 255) / 255, b: (n & 255) / 255, a: 1 }; };

// Build a REST-like text node from html the way the plugin would.
function textNode(b, themeName) {
  const paras = RichText.htmlToParas(b.html);
  const th = theme.themes[themeName];
  let chars = '', over = [], table = {}, nextId = 1; const ids = {};
  paras.forEach((p, pi) => {
    const ty = theme.type[p.type];
    for (const r of p.runs) {
      const color = r.color ? (r.color[0] === '#' ? r.color : theme.palette[r.color]) : th[/^h/.test(p.type) ? 'h' : p.type];
      const st = { fontFamily: ty.font, fontSize: (b.fx && b.fx.fs) || ty.size, fontWeight: r.bold ? 700 : 600, fills: [{ type: 'SOLID', color: hexToRgb(color) }], ...(r.href ? { hyperlink: { type: 'URL', url: r.href.startsWith('/') ? 'https://le-beaver.github.io/seoyoungkong-art' + r.href : r.href } } : {}) };
      const k = JSON.stringify(st); if (!ids[k]) { ids[k] = nextId++; table[ids[k]] = st; }
      chars += r.text; over.push(...Array(r.text.length).fill(ids[k]));
    }
    if (pi < paras.length - 1) { chars += '\n'; over.push(0); }
  });
  return { type: 'TEXT', characters: chars, characterStyleOverrides: over, styleOverrideTable: table, style: { fontFamily: 'Space Grotesk', fontSize: 18, fontWeight: 600, textAlignHorizontal: (paras.find(p => p.align) || {}).align === 'center' ? 'CENTER' : 'LEFT' }, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }], lineTypes: paras.map(() => 'NONE') };
}

let nid = 1; const seed = '111';
const pages = [];
for (const page of site.pages) {
  const sections = []; let y = 0;
  page.sections.forEach((sec, si) => {
    const pt = 0; const h = sec.exact && sec.fx ? sec.fx.h : sec.rowsDesktop * (rowH + g.gap);
    const children = sec.blocks.map(b => {
      const bx = sec.exact && b.fx ? { x: b.fx.x, y: b.fx.y, width: b.fx.w, height: b.fx.h } : box(b.d.area, pt); const abs = { x: bx.x, y: y + bx.y, width: bx.width, height: bx.height };
      const base = { id: `${nid++}:1`, name: b.type, absoluteBoundingBox: abs };
      const data = { kind: 'block', id: b.id, type: b.type, seed, area: b.d.area, box: JSON.stringify([bx.x, bx.y, bx.width, bx.height]) };
      if (b.type === 'text') { const t = textNode(b, sec.theme); data.chars = t.characters; return { ...base, ...t, sharedPluginData: { sqsite: data } }; }
      if (b.type === 'image') { data.img = 'hash-' + b.id; return { ...base, type: 'RECTANGLE', fills: [{ type: 'IMAGE', imageRef: 'hash-' + b.id }], sharedPluginData: { sqsite: data } }; }
      return { ...base, type: 'FRAME', children: [], sharedPluginData: { sqsite: data } };
    });
    sections.push({ id: `s${nid++}`, type: 'FRAME', absoluteBoundingBox: { x: 0, y, width: 1440, height: h }, sharedPluginData: { sqsite: { kind: 'section', index: String(si), padTop: '0', slug: '/' + page.slug } }, children });
    y += h;
  });
  // the plugin's locked header: site title + menu labels (older drawings store no title/nav data)
  const header = { id: `h${nid++}`, type: 'FRAME', name: 'Header (automatic — not editable here)', sharedPluginData: { sqsite: { kind: 'chrome' } }, absoluteBoundingBox: { x: 0, y: -61, width: 1440, height: 61 },
    children: [{ id: `h${nid++}`, type: 'TEXT', name: site.title, characters: site.title.toUpperCase() }, { id: `h${nid++}`, type: 'TEXT', name: 'nav', characters: site.nav.map(n => n.label).join('     ') }] };
  pages.push({ id: `p${nid++}`, type: 'FRAME', name: page.title, sharedPluginData: { sqsite: { kind: 'page', slug: '/' + page.slug } }, children: [header, ...sections] });
}
const doc = { version: 'v1', document: { id: '0:0', type: 'DOCUMENT', children: [{ id: '0:1', type: 'CANVAS', children: pages }] } };
const write = (name, d) => { fs.writeFileSync(path.join(tmp, name), JSON.stringify(d)); return path.join(tmp, name); };
const run = (fixture, extra = {}) => execFileSync('node', ['scripts/figma-sync.mjs'], { cwd: tmp, env: { ...process.env, FIGMA_FIXTURE: fixture, FIGMA_IMAGES_FIXTURE: path.join(tmp, 'imgs'), ...extra }, encoding: 'utf8' });
const load = () => JSON.parse(fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8'));
const skippedNow = () => JSON.parse(fs.readFileSync(path.join(tmp, 'content/publish-status.json'), 'utf8')).skipped;
const sections = p => p.children.filter(c => pd(c).kind !== 'chrome');
const results = []; const check = (name, ok, info = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ' — ' + info : ''}`); };

// 1) Untouched file -> no changes
const before = fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8');
let o = run(write('f1.json', doc));
check('untouched Figma file makes no content changes', fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8') === before, o.trim().split('\n').pop());
check('untouched Figma file (header included) lists nothing as not published', skippedNow().length === 0, skippedNow().join(' | '));

// 2) Edits
const about = pages.find(p => pd(p).slug === '/about-me');
function pd(n) { return n.sharedPluginData.sqsite; }
const aboutSec = sections(about)[0];
const bio = aboutSec.children.find(c => c.type === 'TEXT' && c.characters.startsWith('My name is'));
bio.characters = bio.characters.replace('I love anything art.', 'I love anything art and design.');
bio.characterStyleOverrides = Array(bio.characters.length).fill(bio.characterStyleOverrides[0]);
const photo = aboutSec.children.find(c => c.type === 'RECTANGLE');
photo.fills = [{ type: 'IMAGE', imageRef: 'newphoto123' }];
fs.mkdirSync(path.join(tmp, 'imgs'), { recursive: true });
await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#3366ff' } }).png().toFile(path.join(tmp, 'imgs/newphoto123.png'));
await sharp({ create: { width: 600, height: 600, channels: 3, background: '#ff6633' } }).png().toFile(path.join(tmp, 'imgs/brandnew456.png'));
const home = sections(pages.find(p => pd(p).slug === '/'))[0];
const shape = home.children.find(c => pd(c).type === 'shape');
shape.absoluteBoundingBox = { ...shape.absoluteBoundingBox, x: shape.absoluteBoundingBox.x + 150 };
const art = sections(pages.find(p => pd(p).slug === '/art'))[1];
const removed = art.children.splice(art.children.findIndex(c => c.type === 'RECTANGLE'), 1)[0];
art.children.push({ id: '999:9', name: 'my new painting', type: 'RECTANGLE', fills: [{ type: 'IMAGE', imageRef: 'brandnew456' }], absoluteBoundingBox: { x: 100, y: art.absoluteBoundingBox.y + 400, width: 500, height: 500 } });
art.children.push({ id: '999:10', name: 'caption', ...textNode({ html: '<p>Hello from Figma</p>' }, 'white'), absoluteBoundingBox: { x: 700, y: art.absoluteBoundingBox.y + 400, width: 400, height: 30 } });
doc.version = 'v2';
o = run(write('f2.json', doc));
console.log(o.split('\n').filter(l => l.startsWith('•')).join('\n'));
const s2 = load();
const p2 = s2.pages.find(p => p.slug === 'about-me').sections[0];
check('text edit lands in html', p2.blocks.some(b => b.type === 'text' && /anything art and design\./.test(b.html)));
const img2 = p2.blocks.find(b => b.id === pd(photo).id);
check('image swap writes new media file', img2.src.includes('newphoto') && fs.existsSync(path.join(tmp, 'public', img2.src)), img2.src);
const sh2 = s2.pages[0].sections[0].blocks.find(b => b.id === pd(shape).id);
const shOld = site.pages[0].sections[0].blocks.find(b => b.id === pd(shape).id);
check('moving a layer changes desktop grid area only', sh2.d.area !== shOld.d.area && sh2.m.area === shOld.m.area, `${shOld.d.area} -> ${sh2.d.area}`);
const art2 = s2.pages.find(p => p.slug === 'art').sections[1];
check('deleting a layer removes the block', !art2.blocks.some(b => b.id === pd(removed).id));
check('new image layer becomes an image block', art2.blocks.some(b => b.id === 'fig9999' && b.type === 'image'));
check('new text layer becomes a text block', art2.blocks.some(b => b.id === 'fig99910' && /Hello from Figma/.test(b.html)));
const untouched = s2.pages.find(p => p.slug === 'ad-work');
check('other pages untouched', JSON.stringify(untouched) === JSON.stringify(site.pages.find(p => p.slug === 'ad-work')));

// 2b) Galleries are read-only in Figma: dragging the locked gallery frame changes nothing
const galPage = pages.find(p => pd(p).slug === '/art-1');
const galLayer = galPage && sections(galPage).flatMap(s => s.children).find(c => pd(c).type === 'gallery');
if (galLayer) {
  const before2b = fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8');
  galLayer.absoluteBoundingBox = { ...galLayer.absoluteBoundingBox, x: galLayer.absoluteBoundingBox.x + 200, y: galLayer.absoluteBoundingBox.y + 300 };
  doc.version = 'v2b'; run(write('f2b.json', doc));
  check('moving a gallery layer is ignored', fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8') === before2b);
  galLayer.absoluteBoundingBox = { ...galLayer.absoluteBoundingBox, x: galLayer.absoluteBoundingBox.x - 200, y: galLayer.absoluteBoundingBox.y - 300 };
} else console.log('SKIP  gallery tests: no gallery pages left on the site');

// 2c) A Figma file built before galleries existed has no gallery layers: syncing it keeps the galleries
if (galLayer) {
  const galParents = sections(galPage).filter(s => s.children.some(c => pd(c).type === 'gallery'));
  const saved = galParents.map(s => s.children);
  galParents.forEach(s => { s.children = s.children.filter(c => pd(c).type !== 'gallery'); });
  const before2c = fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8');
  doc.version = 'v2c'; run(write('f2c.json', doc));
  const gals = j => JSON.parse(j).pages.find(p => p.slug === 'art-1').sections.flatMap(s => s.blocks).filter(b => b.type === 'gallery').length;
  const after2c = fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8');
  check('missing gallery layers do not delete galleries', gals(after2c) === gals(before2c) && gals(before2c) > 0, `${gals(before2c)} -> ${gals(after2c)}`);
  galParents.forEach((s, i) => { s.children = saved[i]; });
}

// 3) Re-running with no further edits is a no-op
const after2 = fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8');
doc.version = 'v3'; run(write('f3.json', doc));
check('second sync with same Figma content is a no-op', fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8') === after2);

// 3b) Moving the layer back restores the original area
shape.absoluteBoundingBox = { ...shape.absoluteBoundingBox, x: shape.absoluteBoundingBox.x - 150 }; doc.version = 'v3b';
run(write('f3b.json', doc));
check('moving a layer back restores its original area', load().pages[0].sections[0].blocks.find(b => b.id === pd(shape).id).d.area === shOld.d.area);

// 3c) Copy/paste of a layer in Figma (same block id on a second layer) becomes a new block, not a clash
{
  const homeSec = sections(pages[0])[0];
  const srcLayer = homeSec.children.find(c => pd(c).kind === 'block' && pd(c).type === 'text');
  const srcId = pd(srcLayer).id;
  const homeBlocks = () => load().pages[0].sections[0].blocks;
  const nBefore = homeBlocks().length, htmlBefore = homeBlocks().find(b => b.id === srcId).html;
  const abs = srcLayer.absoluteBoundingBox;
  const copy = JSON.parse(JSON.stringify(srcLayer));
  copy.id = '900:1'; copy.absoluteBoundingBox = { ...abs, y: abs.y + 400 };
  copy.characters = 'Copied layer'; copy.characterStyleOverrides = Array(copy.characters.length).fill(0);
  homeSec.children.push(copy); doc.version = 'v3c';
  run(write('f3c.json', doc));
  const after = homeBlocks();
  const clone = after.find(b => b.id === 'fig9001');
  check('a copied layer becomes a new block', after.length === nBefore + 1 && !!clone && /Copied layer/.test(clone.html), `${nBefore} -> ${after.length}`);
  check('the original block of a copied layer is untouched', after.find(b => b.id === srcId).html === htmlBefore);
  homeSec.children.pop();
}

// 3d) Sections reordered / deleted in Figma follow on the site (art page: swap last two, drop the second)
{
  const art = pages.find(p => pd(p).slug === '/art');
  const ids = () => load().pages.find(p => p.slug === 'art').sections.map(s => s.sid);
  run(write('f3d0.json', doc));   // snapshot sids
  const all = ids(), n = all.length;
  const fr = sections(art), hdr = art.children.filter(c => !fr.includes(c));
  const a = fr[n - 2], b = fr[n - 1], ya = a.absoluteBoundingBox.y, yb = b.absoluteBoundingBox.y;
  a.absoluteBoundingBox = { ...a.absoluteBoundingBox, y: yb }; b.absoluteBoundingBox = { ...b.absoluteBoundingBox, y: ya };
  const saved = art.children; art.children = [...hdr, ...fr.filter((_, i) => i !== 1)]; doc.version = 'v3d';
  const want = all.filter((_, i) => i !== 1); want.push(want.splice(want.length - 2, 1)[0]);
  run(write('f3d.json', doc));
  check('deleted section frame removes the section', ids().length === n - 1 && !ids().includes(all[1]), `${n} -> ${ids().length}`);
  check('swapped section frames reorder the sections', ids().join() === want.join(), ids().join());
  run(write('f3d2.json', doc));   // same drawing again: must stay stable
  check('re-running the same drawing keeps the order', ids().join() === want.join());
  art.children = saved; doc.version = 'v3d3';
}

// 3e) A section copied to another page, and a layer copied from another section, both go live; later edits follow
{
  const pgs = () => load().pages;
  const adPage = pages.find(p => pd(p).slug === '/ad-work');
  const funPage = pages.find(p => pd(p).slug === '/fun-things-and-hobbies');
  const adBlocks = new Map(site.pages.find(p => p.slug === 'ad-work').sections.flatMap(s => s.blocks).map(b => [b.id, b]));
  const isHead = c => c.type === 'TEXT' && /^<h[1-3]/.test((adBlocks.get(pd(c).id) || {}).html || '');
  const srcSec = sections(adPage).find(s => s.children.some(isHead));
  const copySec = JSON.parse(JSON.stringify(srcSec));
  copySec.id = '777:1';
  const lastY = Math.max(...sections(funPage).map(s => s.absoluteBoundingBox.y + s.absoluteBoundingBox.height));
  const dy = lastY - copySec.absoluteBoundingBox.y;
  copySec.absoluteBoundingBox = { ...copySec.absoluteBoundingBox, y: lastY };
  copySec.children.forEach((c, i) => { c.id = `777:${i + 10}`; c.absoluteBoundingBox = { ...c.absoluteBoundingBox, y: c.absoluteBoundingBox.y + dy }; });
  const heading = copySec.children.find(isHead);
  heading.characters = 'Brand New Heading'; heading.characterStyleOverrides = Array(heading.characters.length).fill(0);
  heading.style = { ...heading.style, fontFamily: 'Archivo Black', fontSize: 64 };
  funPage.children.push(copySec);
  // a text layer copied from Fun's first section into its second
  const fromSec = sections(funPage).find(s => s.children.some(c => c.type === 'TEXT'));
  const toSec = sections(funPage).find(s => s !== fromSec && s !== copySec);
  const crossCopy = JSON.parse(JSON.stringify(fromSec.children.find(c => c.type === 'TEXT')));
  crossCopy.id = '778:1'; crossCopy.characters = 'Cross copy'; crossCopy.characterStyleOverrides = Array(10).fill(0);
  crossCopy.absoluteBoundingBox = { ...crossCopy.absoluteBoundingBox, y: toSec.absoluteBoundingBox.y + 20 };
  toSec.children.push(crossCopy);
  doc.version = 'v3e'; run(write('f3e.json', doc));
  const fun = () => pgs().find(p => p.slug === 'fun-things-and-hobbies');
  const newSec = () => fun().sections.find(s => s.sid === 'fig7771');
  check('section copied from another page goes live there', !!newSec() && newSec().blocks.length === copySec.children.length && fun().sections.at(-1).sid === 'fig7771', `${newSec() && newSec().blocks.length}/${copySec.children.length} blocks, last ${fun().sections.at(-1).sid}`);
  check('copied section keeps its edited text', newSec() && newSec().blocks.some(b => /Brand New Heading/.test(b.html)));
  check('layer copied from another section goes live', fun().sections.some(s => s.blocks.some(b => b.id === 'fig7781' && /Cross copy/.test(b.html))));
  check('source page keeps its section', JSON.stringify(pgs().find(p => p.slug === 'ad-work')) === JSON.stringify(load().pages.find(p => p.slug === 'ad-work')));
  const funNav = load().nav.find(n => n.href === '/fun-things-and-hobbies');
  if (funNav && funNav.menu) check('new section heading joins the header dropdown', funNav.menu.some(m => /Brand New Heading/.test(m.label)));
  const snap = fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8');
  doc.version = 'v3e2'; run(write('f3e2.json', doc));
  check('re-publishing the copies changes nothing', fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8') === snap);
  crossCopy.characters = 'Cross edit'; doc.version = 'v3e3'; run(write('f3e3.json', doc));
  check('later edits on a Figma-added layer go live', fun().sections.some(s => s.blocks.some(b => b.id === 'fig7781' && /Cross edit/.test(b.html))));
  crossCopy.absoluteBoundingBox = { ...crossCopy.absoluteBoundingBox, x: crossCopy.absoluteBoundingBox.x + 300 }; doc.version = 'v3e4';
  const areaBefore = fun().sections.flatMap(s => s.blocks).find(b => b.id === 'fig7781').d.area;
  run(write('f3e4.json', doc));
  check('moving a Figma-added layer moves it on the site', fun().sections.flatMap(s => s.blocks).find(b => b.id === 'fig7781').d.area !== areaBefore);
  funPage.children.pop(); toSec.children.pop(); doc.version = 'v3e5'; run(write('f3e5.json', doc));
  check('deleting the copies in Figma removes them', !fun().sections.some(s => s.sid === 'fig7771') && !fun().sections.some(s => s.blocks.some(b => b.id === 'fig7781')));
}

// 3f) Things the sync cannot apply are listed, never dropped silently
{
  const snap = () => fs.readFileSync(path.join(tmp, 'content/site.json'), 'utf8');
  const aboutPage = pages.find(p => pd(p).slug === '/about-me');
  // earlier steps leave some items listed (photos the fixture never sends); only count what each edit adds
  doc.version = 'v3f0'; run(write('f3f0.json', doc));
  const base = new Set(skippedNow());
  const added = () => skippedNow().filter(x => !base.has(x));
  // a layer placed straight on the page frame, outside every section
  aboutPage.children.push({ id: '880:1', name: 'Stray note', ...textNode({ html: '<p>Loose text</p>' }, 'white'), absoluteBoundingBox: { x: 50, y: 10, width: 300, height: 30 } });
  aboutPage.children.push({ id: '880:2', name: 'Hidden rect', type: 'RECTANGLE', visible: false, fills: [], absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 } });
  let s0 = snap(); doc.version = 'v3f'; run(write('f3f.json', doc));
  check('a layer outside every section is listed as not published', added().some(x => /About.*“Stray note” is outside every section/.test(x)) && !added().some(x => /Hidden rect/.test(x)), added().join(' | '));
  check('a layer outside every section changes nothing', snap() === s0);
  aboutPage.children.splice(-2, 2);
  // a frame on the canvas outside every page frame (REST shape) and the plugin's strays list
  const canvas = doc.document.children[0];
  canvas.children.push({ id: '881:1', type: 'FRAME', name: 'Draft section', children: [], absoluteBoundingBox: { x: 3000, y: 0, width: 1440, height: 400 } });
  doc.document.strays = [{ page: 'Site · Art', name: 'Loose frame' }];
  doc.version = 'v3f2'; run(write('f3f2.json', doc));
  check('frames outside every page frame are listed as not published', added().some(x => /“Draft section” is outside the page frame/.test(x)) && added().some(x => /Site · Art: “Loose frame”/.test(x)), added().join(' | '));
  canvas.children.pop(); delete doc.document.strays;
  // text typed into the locked header
  const navText = pages[0].children.find(c => pd(c).kind === 'chrome').children[1];
  const navWas = navText.characters; navText.characters = navWas + '     Shop';
  s0 = snap(); doc.version = 'v3f3'; run(write('f3f3.json', doc));
  check('a header edit is listed as not published', added().some(x => /^Header \(Home\): edits to the header aren't published/.test(x)) && snap() === s0, added().join(' | '));
  navText.characters = navWas; doc.version = 'v3f4'; run(write('f3f4.json', doc));
  check('an unedited file lists nothing new as not published', added().length === 0, added().join(' | '));
  // shape colour: a site colour goes live, an off-palette one is listed
  const shapeColor = () => load().pages[0].sections[0].blocks.find(b => b.id === pd(shape).id).css.match(/--shape-block-background-color:\s*hsla\(var\(--(\w+)-hsl/g).map(m => m.match(/--(\w+)-hsl/)[1]);
  const origName = shapeColor()[0];
  const newName = Object.keys(theme.palette).find(k => k !== origName && theme.palette[k] !== theme.palette[origName]);
  shape.fills = [{ type: 'SOLID', color: hexToRgb(theme.palette[newName]), visible: true }];
  doc.version = 'v3f5'; o = run(write('f3f5.json', doc));
  check('a shape colour change goes live', shapeColor().length === 2 && shapeColor().every(c => c === newName) && /colour → /.test(o), `${origName} -> ${shapeColor().join(',')}`);
  s0 = snap(); doc.version = 'v3f6'; run(write('f3f6.json', doc));
  check('re-publishing the same shape colour changes nothing', snap() === s0 && added().length === 0, added().join(' | '));
  shape.fills = [{ type: 'SOLID', color: hexToRgb('#123456'), visible: true }];
  doc.version = 'v3f7'; run(write('f3f7.json', doc));
  check('an off-palette shape colour is listed as not published', added().some(x => /shape colour #123456 is not one of the site's colours/.test(x)) && snap() === s0, added().join(' | '));
  shape.fills = [{ type: 'SOLID', color: hexToRgb(theme.palette[origName]), visible: true }];
  doc.version = 'v3f8'; run(write('f3f8.json', doc));
  check('setting the shape colour back restores it', shapeColor().every(c => c === origName));
  delete shape.fills;
}

// 3x) Exact (Figma-placed) home section: moving a layer updates its exact box, and nothing else
{
  const home = pages.find(p => pd(p).slug === '/');
  const hs = sections(home)[0];
  const homeSec = () => load().pages.find(p => p.slug === '').sections[0];
  if (homeSec().exact) {
    const lyr = hs.children.find(c => pd(c).type === 'shape');
    const id = pd(lyr).id, before = homeSec().blocks.find(b => b.id === id).fx;
    lyr.absoluteBoundingBox = { ...lyr.absoluteBoundingBox, x: lyr.absoluteBoundingBox.x + 20 };
    doc.version = 'v3x'; const o3x = run(write('f3x.json', doc));
    check('exact section: a move-only publish is listed in the summary', o3x.includes(`moved shape ${id}`) && !o3x.includes('No content changes'), o3x.split('\n').filter(l => l.startsWith('•')).join(' | '));
    const after = homeSec().blocks.find(b => b.id === id).fx;
    check('exact section: moving a shape in Figma moves it on the site', after.x === Math.round((before.x + 20) * 10) / 10 && after.y === before.y, JSON.stringify([before, after]));
    lyr.absoluteBoundingBox = { ...lyr.absoluteBoundingBox, x: lyr.absoluteBoundingBox.x - 20 };
    doc.version = 'v3y'; run(write('f3y.json', doc));
    check('exact section: moving it back restores it', JSON.stringify(homeSec().blocks.find(b => b.id === id).fx) === JSON.stringify(before));
  } else check('home section is exact', false);
}

// 4) Safety: wiping a page in Figma does not wipe the site
const adw = pages.find(p => pd(p).slug === '/ad-work'); sections(adw).forEach(s => (s.children = [])); doc.version = 'v4';
o = run(write('f4.json', doc));
check('mass deletion is refused', load().pages.find(p => p.slug === 'ad-work').sections.reduce((n, s) => n + s.blocks.length, 0) > 50, o.match(/⚠.*/)?.[0] || '');

// 5) Stability on the real Figma export: re-publishing an unchanged file (new version number) keeps every exact box
{
  const real = path.join(repo, 'figma-inbox/export.json');
  if (fs.existsSync(real)) {
    const t2 = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-test-real-'));
    for (const d of ['content', 'src', 'scripts']) fs.cpSync(path.join(repo, d), path.join(t2, d), { recursive: true });
    fs.symlinkSync(path.join(repo, 'node_modules'), path.join(t2, 'node_modules'));
    fs.writeFileSync(path.join(t2, 'package.json'), '{"type":"module"}');
    const runReal = v => { const d = JSON.parse(fs.readFileSync(real, 'utf8')); d.version = v; fs.writeFileSync(path.join(t2, 'f.json'), JSON.stringify(d)); return execFileSync('node', ['scripts/figma-sync.mjs'], { cwd: t2, env: { ...process.env, FIGMA_FIXTURE: path.join(t2, 'f.json'), FIGMA_IMAGES_FIXTURE: path.join(t2, 'imgs') }, encoding: 'utf8' }); };
    const exactFx = () => JSON.stringify(JSON.parse(fs.readFileSync(path.join(t2, 'content/site.json'), 'utf8')).pages.flatMap(p => p.sections).filter(s => s.exact).map(s => [s.fx, s.blocks.map(b => [b.id, b.fx])]));
    runReal('real-1'); const fx1 = exactFx(), site1 = fs.readFileSync(path.join(t2, 'content/site.json'), 'utf8');
    const o5 = runReal('real-2');
    check('real export: re-running the sync keeps exact boxes unchanged', exactFx() === fx1 && fs.readFileSync(path.join(t2, 'content/site.json'), 'utf8') === site1, o5.trim().split('\n').filter(l => l.startsWith('•')).join(' | '));
    check('real export: committed site.json is what the sync produces', exactFx() === JSON.stringify(site.pages.flatMap(p => p.sections).filter(s => s.exact).map(s => [s.fx, s.blocks.map(b => [b.id, b.fx])])));
    fs.rmSync(t2, { recursive: true, force: true });
  } else console.log('SKIP  real export tests: figma-inbox/export.json missing');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(results.every(Boolean) ? '\nALL PASS' : '\nSOME FAILED'); process.exit(results.every(Boolean) ? 0 : 1);
