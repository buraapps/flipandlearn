// Printable sheet pages. Run from the web folder: node --test tests/printables.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const P = require('../build-printables.js');
const { S } = require('../printables-strings.js');

const registry = () => P.loadRegistry(ROOT);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'printables-'));
const APP_TITLES = {
  en: 'Flip & Learn: Kids Vocabulary',
  de: 'Flip & Learn: Kinder-Vokabeln',
  ro: 'Flip & Learn: Vocabular copii',
  es: 'Flip & Learn: Vocabulario',
};
// What is live: the pilot (animals, numbers in en and de) plus batch 2 (fruits, vegetables,
// nature in en and de; every category but Halloween in es). Halloween and RO stay unpublished.
const REGULAR_CATEGORIES = ['animals', 'fruits', 'vegetables', 'nature', 'numbers'];
const PUBLISHED_CATEGORIES = { en: REGULAR_CATEGORIES, de: REGULAR_CATEGORIES, ro: [], es: REGULAR_CATEGORIES };
const COPY_LOCALES = ['en', 'de', 'es'];
const isPublished = (row, locale) => PUBLISHED_CATEGORIES[locale].includes(row.category);
const publishedLocales = (row) => P.LOCALE_ORDER.filter((l) => isPublished(row, l));
const SAMPLE_COPY = { intro: 'First paragraph.', tracingTips: 'Second paragraph.', activityIdeas: ['One idea.', 'Another idea.'] };
const COUNTS = { animals: 5, fruits: 5, vegetables: 5, nature: 5, numbers: 10, halloween: 5 };

function decode(s) {
  return s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function visibleText(html) {
  return decode(html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' '));
}
function canonical(html) {
  return /<link rel="canonical" href="([^"]+)">/.exec(html)[1];
}
function hreflangs(html) {
  return [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map((m) => ({ lang: m[1], href: m[2] }));
}
function jsonLd(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
}
// Reads every generated page of a preview build into { relPath: html }.
function readPreview(opts) {
  const out = tmp();
  const written = P.buildPreview({ root: ROOT, outRoot: out, ...opts });
  const pages = {};
  for (const rel of written) pages[rel] = fs.readFileSync(path.join(out, rel), 'utf8');
  return { out, pages };
}
function sheetPages(pages) {
  return Object.entries(pages).filter(([rel]) => rel !== `${P.PREVIEW_DIR}/index.html`);
}
function treeHash(dir) {
  const hash = require('crypto').createHash('sha256');
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else { hash.update(path.relative(dir, p)); hash.update(fs.readFileSync(p)); }
    }
  };
  walk(dir);
  return hash.digest('hex');
}

const ALL_PILOT = () => readPreview({ locales: ['en', 'de'], categories: P.CATEGORY_ORDER });
const ALL_LOCALES = () => readPreview({ locales: P.LOCALE_ORDER, categories: P.CATEGORY_ORDER });

// ---------------------------------------------------------------- registry

test('registry: 35 concepts with the expected categories and indices', () => {
  const rows = registry();
  assert.equal(rows.length, 35);
  for (const [category, count] of Object.entries(COUNTS)) {
    const inCat = rows.filter((r) => r.category === category);
    assert.equal(inCat.length, count, category);
    assert.deepEqual(inCat.map((r) => r.index), Array.from({ length: count }, (_, i) => i + 1), category);
  }
  assert.equal(new Set(rows.map((r) => r.id)).size, 35);
});

test('registry: every pdf and thumb exists, and folders hold nothing unregistered', () => {
  const seen = new Set();
  for (const row of registry()) {
    for (const locale of P.LOCALE_ORDER) {
      const e = row.locales[locale];
      assert.ok(fs.existsSync(path.join(ROOT, e.pdf)), e.pdf);
      assert.ok(fs.existsSync(path.join(ROOT, e.thumb)), e.thumb);
      seen.add(e.pdf);
    }
  }
  assert.equal(seen.size, 105);
  for (const dir of ['printables', 'printables/ro-de', 'printables/es-en']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir)).filter((n) => n.endsWith('.pdf'))) {
      assert.ok(seen.has(`/${dir}/${f}`), `unregistered ${dir}/${f}`);
    }
  }
});

test('registry: sets align by category and index, and EN and DE share files', () => {
  for (const row of registry()) {
    const idx = String(row.index).padStart(2, '0');
    for (const locale of P.LOCALE_ORDER) {
      assert.match(path.basename(row.locales[locale].pdf), new RegExp(`^flipandlearn_[a-z]+_${idx}_`), `${row.id} ${locale}`);
    }
    assert.equal(row.locales.en.pdf, row.locales.de.pdf, row.id);
    assert.equal(row.locales.en.thumb, row.locales.de.thumb, row.id);
    assert.equal(row.locales.en.words[0], row.locales.de.words[1], row.id);
    assert.equal(row.locales.de.words[0], row.locales.en.words[1], row.id);
  }
});

test('registry: words match the text each hub shows for that PDF', () => {
  for (const locale of P.LOCALE_ORDER) {
    const html = fs.readFileSync(path.join(ROOT, P.HUB_PATHS[locale].slice(1), 'index.html'), 'utf8');
    for (const row of registry()) {
      const e = row.locales[locale];
      const re = new RegExp(`<img src="${e.thumb}"[^>]*>\\s*<span class="sheet-word">([^<]*)</span>`);
      const m = re.exec(html);
      assert.ok(m, `${e.pdf} not on the ${locale} hub`);
      assert.equal(m[1], e.words.join(' / '), `${row.id} ${locale}`);
    }
  }
});

test('registry: published set is exactly the 90 pages (no Halloween, no RO), and copy exists only for them', () => {
  let count = 0;
  for (const row of registry()) {
    for (const locale of P.LOCALE_ORDER) {
      assert.equal(row.locales[locale].published, isPublished(row, locale), `${row.id} ${locale}`);
      if (isPublished(row, locale)) { count++; assert.ok(P.hasCopy(row.locales[locale]), `${row.id} ${locale}`); }
      else assert.equal(row.locales[locale].copy, '', `${row.id} ${locale}`);
    }
  }
  assert.equal(count, 90);
});

test('hub paths match PRINTABLES_PATHS in build-locales.js', () => {
  const src = fs.readFileSync(path.join(ROOT, 'build-locales.js'), 'utf8');
  const m = /const PRINTABLES_PATHS = (\{[^}]+\});/.exec(src);
  assert.ok(m);
  assert.deepEqual(eval(`(${m[1]})`), P.HUB_PATHS);
});

// ---------------------------------------------------------------- slugs

test('slugs: ASCII only, unique per locale, and match the URL scheme', () => {
  const suffix = { en: 'coloring-page', de: 'ausmalbild', ro: 'fisa-de-colorat', es: 'ficha-para-colorear' };
  for (const locale of P.LOCALE_ORDER) {
    const slugs = registry().map((r) => r.locales[locale].slug);
    assert.equal(new Set(slugs).size, 35, locale);
    for (const row of registry()) {
      const e = row.locales[locale];
      assert.match(e.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/, e.slug);
      assert.ok(e.slug.endsWith(`-${suffix[locale]}`), e.slug);
      assert.equal(e.slug, P.slugFor(locale, e.words[0]));
    }
  }
});

test('slugs: transliteration rules', () => {
  const cases = { Kürbis: 'kuerbis', Fünf: 'fuenf', Größe: 'groesse', Äpfel: 'aepfel', Mătură: 'matura', Lămâie: 'lamaie', Șase: 'sase', Rață: 'rata', Araña: 'arana', Árbol: 'arbol', Maíz: 'maiz', Înger: 'inger' };
  for (const [word, slug] of Object.entries(cases)) assert.equal(P.transliterate(word), slug);
});

// ---------------------------------------------------------------- publishing gate

function allUnpublished() {
  const rows = registry();
  for (const row of rows) for (const locale of P.LOCALE_ORDER) row.locales[locale].published = false;
  return rows;
}

function withPublished(id, locale, copy) {
  const rows = allUnpublished();
  const e = rows.find((r) => r.id === id).locales[locale];
  e.published = true;
  e.copy = copy;
  return rows;
}

test('published build refuses a page with empty copy and writes nothing', () => {
  for (const copy of ['', '   \n ', {}, { intro: 'x', tracingTips: ' ', activityIdeas: ['y'] }, { intro: 'x', tracingTips: 'y', activityIdeas: [] }, { intro: 'x', tracingTips: 'y', activityIdeas: [''] }]) {
    const out = tmp();
    assert.throws(
      () => P.buildPublished({ root: ROOT, outRoot: out, registry: withPublished('animals-01', 'en', copy) }),
      /animals-01\/en is published but its copy slot is empty/
    );
    assert.deepEqual(fs.readdirSync(out), []);
  }
});

test('published build writes an indexable page once copy exists', () => {
  const out = tmp();
  const written = P.buildPublished({ root: ROOT, outRoot: out, registry: withPublished('animals-01', 'en', SAMPLE_COPY) });
  assert.deepEqual(written, ['en/printables/cat-coloring-page/index.html']);
  const html = fs.readFileSync(path.join(out, written[0]), 'utf8');
  assert.match(html, /<meta name="robots" content="index,follow">/);
  assert.ok(html.includes('<p>First paragraph.</p>') && html.includes('<p>Second paragraph.</p>'));
  assert.ok(html.includes('<li>One idea.</li>') && html.includes('<li>Another idea.</li>'));
  assert.ok(!html.includes('COPY PENDING') && !html.includes('PREVIEW'));
  assert.ok(html.includes('cloudflareinsights'), 'published pages keep the hub analytics tag');
  // Nothing else is published: no hreflang or link to an unbuilt page.
  assert.deepEqual(hreflangs(html).map((h) => h.lang), ['en', 'x-default']);
  assert.ok(!html.includes('dog-coloring-page'));
});

test('zero published rows: normal build writes nothing, sitemap hook is empty', () => {
  const out = tmp();
  assert.deepEqual(P.buildPublished({ root: ROOT, outRoot: out, registry: allUnpublished() }), []);
  assert.deepEqual(fs.readdirSync(out), []);
  assert.deepEqual(P.printableSheetSitemapEntries(allUnpublished()), []);
});

// ---------------------------------------------------------------- preview

test('preview: pilot writes 30 pages plus a contact sheet that links them all', () => {
  const { pages } = readPreview({ locales: ['en', 'de'], categories: ['animals', 'numbers'] });
  const sheets = sheetPages(pages);
  assert.equal(sheets.length, 30);
  const contact = pages[`${P.PREVIEW_DIR}/index.html`];
  for (const [rel] of sheets) {
    const href = `/${rel.replace(/index\.html$/, '')}`;
    assert.ok(contact.includes(`href="${href}"`), href);
  }
  assert.match(contact, /noindex,nofollow/);
});

test('preview: rows without copy show a visible COPY PENDING, published rows do not', () => {
  const pending = sheetPages(readPreview({ locales: COPY_LOCALES, categories: ['halloween'] }).pages);
  assert.equal(pending.length, 15);
  for (const [rel, html] of pending) assert.ok(visibleText(html).includes('COPY PENDING'), rel);
  const written = sheetPages(readPreview({ locales: COPY_LOCALES, categories: REGULAR_CATEGORIES }).pages);
  assert.equal(written.length, 90);
  for (const [rel, html] of written) assert.ok(!html.includes('COPY PENDING'), rel);
});

test('preview: noindex, no analytics beacon, links stay real', () => {
  const { pages, out } = readPreview({ locales: ['en', 'de'], categories: ['animals', 'numbers'] });
  for (const [rel, html] of sheetPages(pages)) {
    assert.match(html, /<meta name="robots" content="noindex,nofollow">/, rel);
    assert.ok(!html.includes('cloudflareinsights'), rel);
    // Sibling links resolve inside the preview tree; local assets exist in the site root.
    for (const m of html.matchAll(/<a class="sheet" href="([^"]+)"/g)) {
      assert.ok(m[1].startsWith(`/${P.PREVIEW_DIR}/`), m[1]);
      assert.ok(fs.existsSync(path.join(out, m[1], 'index.html')), m[1]);
    }
    for (const m of html.matchAll(/(?:src|href)="(\/[^"]*\.(?:webp|pdf|png|svg))"/g)) {
      assert.ok(fs.existsSync(path.join(ROOT, m[1])), m[1]);
    }
    assert.ok(/href="\/(en\/printables|de\/ausmalbilder)\/"/.test(html), `${rel} hub link`);
  }
});

test('preview: a build does not touch the published tree', () => {
  const { out } = readPreview({ locales: ['en'], categories: ['animals'] });
  assert.deepEqual(fs.readdirSync(out), [P.PREVIEW_DIR]);
});

test('preview: rejects an unknown locale or category', () => {
  assert.throws(() => P.buildPreview({ root: ROOT, outRoot: tmp(), locales: ['fr'], categories: ['animals'] }), /unknown locale/);
  assert.throws(() => P.buildPreview({ root: ROOT, outRoot: tmp(), locales: ['en'], categories: ['pets'] }), /unknown category/);
});

test('determinism: two preview builds are byte-identical', () => {
  const opts = { locales: ['en', 'de'], categories: P.CATEGORY_ORDER };
  assert.equal(treeHash(readPreview(opts).out), treeHash(readPreview(opts).out));
});

// ---------------------------------------------------------------- page content

test('banned terms are absent from every page and URL (en+de, all 35)', () => {
  const { pages } = ALL_PILOT();
  const banned = [/memory/i, /gedächtnis/i, /completely free/i, /komplett kostenlos/i, /völlig kostenlos/i];
  const sheets = sheetPages(pages);
  assert.equal(sheets.length, 70);
  for (const [rel, html] of Object.entries(pages)) {
    for (const re of banned) {
      assert.ok(!re.test(rel), `${re} in URL ${rel}`);
      assert.ok(!re.test(html), `${re} in ${rel}`);
    }
  }
});

test('RO and ES strings are also free of the local trademark terms', () => {
  const { pages } = readPreview({ locales: ['ro', 'es'], categories: P.CATEGORY_ORDER });
  for (const [rel, html] of Object.entries(pages)) {
    assert.ok(!/memor/i.test(html), rel);
  }
});

test('app name: exact Play title appears and no variant does', () => {
  const { pages } = ALL_LOCALES();
  for (const [rel, html] of sheetPages(pages)) {
    const locale = rel.split('/')[1];
    const text = decode(html);
    assert.ok(visibleText(html).includes(APP_TITLES[locale]), `${rel} is missing the title`);
    // Any "Flip & Learn:" must be this locale's title.
    for (const m of text.matchAll(/Flip & Learn: [^.,<"]*/g)) {
      assert.ok(m[0].startsWith(APP_TITLES[locale]), `${rel}: ${m[0]}`);
    }
    assert.ok(!/Flip (&|and) Learn (Words?|ABC|123|app|App|Wort)/.test(text), `${rel} has a variant`);
    assert.ok(!/Flip and Learn/.test(text), `${rel} has a variant`);
  }
});

test('campaign values match the scheme, and URLs otherwise equal the hub', () => {
  const { pages } = ALL_LOCALES();
  for (const [rel, html] of sheetPages(pages)) {
    const locale = rel.split('/')[1];
    const row = registry().find((r) => rel.includes(`/${r.locales[locale].slug}/`));
    const campaign = `web-printables-${locale}-${row.category}`;
    const store = (host) => {
      const m = new RegExp(`href="(https://${host}[^"]+)"`).exec(html);
      assert.ok(m, `${rel} no ${host} link`);
      return decode(m[1]);
    };
    const apple = new URL(store('apps.apple.com'));
    assert.equal(apple.searchParams.get('pt'), '128736959', rel);
    assert.equal(apple.searchParams.get('ct'), campaign, rel);
    const play = new URL(store('play.google.com'));
    const ref = new URLSearchParams(play.searchParams.get('referrer'));
    assert.equal(ref.get('utm_source'), 'flipandlearn.app', rel);
    assert.equal(ref.get('utm_medium'), 'web', rel);
    assert.equal(ref.get('utm_campaign'), campaign, rel);

    const hub = fs.readFileSync(path.join(ROOT, P.HUB_PATHS[locale].slice(1), 'index.html'), 'utf8');
    const badges = /<div class="badges"[\s\S]*?<\/div>/.exec(html)[0];
    const hubBadges = /<div class="badges"[\s\S]*?<\/div>/.exec(hub)[0];
    assert.equal(badges.split(campaign).join(`web-printables-${locale}`), hubBadges, `${rel} badge markup`);
  }
});

test('hreflang is reciprocal and points only at generated pages; canonical is self', () => {
  for (const build of [ALL_PILOT(), ALL_LOCALES()]) {
    const sheets = sheetPages(build.pages);
    const byUrl = new Map();
    for (const [rel, html] of sheets) {
      const expected = `https://flipandlearn.app/${rel.replace(`${P.PREVIEW_DIR}/`, '').replace(/index\.html$/, '')}`;
      assert.equal(canonical(html), expected, rel);
      byUrl.set(expected, html);
    }
    for (const [url, html] of byUrl) {
      const links = hreflangs(html);
      assert.ok(links.some((l) => l.href === url), `${url} has no self hreflang`);
      const xd = links.find((l) => l.lang === 'x-default');
      const en = links.find((l) => l.lang === 'en');
      assert.equal(xd.href, en.href, url);
      for (const l of links) {
        assert.ok(byUrl.has(l.href), `${url} points at ungenerated ${l.href}`);
        assert.ok(hreflangs(byUrl.get(l.href)).some((b) => b.href === url), `${l.href} does not point back at ${url}`);
      }
    }
  }
});

test('an en+de preview build references en and de only', () => {
  const { pages } = ALL_PILOT();
  for (const [rel, html] of sheetPages(pages)) {
    assert.deepEqual(hreflangs(html).map((l) => l.lang), ['en', 'de', 'x-default'], rel);
  }
});

test('JSON-LD parses, with the breadcrumb and LearningResource the brief asks for', () => {
  const { pages } = ALL_LOCALES();
  for (const [rel, html] of sheetPages(pages)) {
    const blocks = jsonLd(html);
    assert.equal(blocks.length, 1, rel);
    const graph = blocks[0]['@graph'];
    const crumbs = graph.find((g) => g['@type'] === 'BreadcrumbList');
    const res = graph.find((g) => g['@type'] === 'LearningResource');
    assert.deepEqual(crumbs.itemListElement.map((c) => c.position), [1, 2, 3], rel);
    assert.equal(crumbs.itemListElement[2].item, canonical(html), rel);
    assert.equal(res.typicalAgeRange, '4-7', rel);
    assert.equal(res.inLanguage, rel.split('/')[1], rel);
    assert.equal(res.encoding.encodingFormat, 'application/pdf', rel);
    for (const u of [res.encoding.contentUrl, res.image]) {
      assert.ok(fs.existsSync(path.join(ROOT, new URL(u).pathname)), `${rel}: ${u}`);
    }
  }
});

test('title and H1 follow the brief for the sample sheets', () => {
  const { pages } = ALL_PILOT();
  const get = (p) => pages[`${P.PREVIEW_DIR}/${p}/index.html`];
  const cat = get('en/printables/cat-coloring-page');
  assert.ok(cat.includes('<title>Cat Coloring Page and Letter Tracing Worksheet (PDF) | Flip &amp; Learn</title>'));
  assert.ok(cat.includes('<h1>Cat coloring page with letter tracing</h1>'));
  const katze = get('de/ausmalbilder/katze-ausmalbild');
  assert.ok(katze.includes('<title>Katze Ausmalbild mit Schreibübung (PDF) | Flip &amp; Learn</title>'));
  assert.ok(katze.includes('<h1>Katze: Ausmalbild mit Schreibübung</h1>'));
  assert.ok(get('de/ausmalbilder/kuerbis-ausmalbild').includes('<h1>Kürbis: Ausmalbild mit Schreibübung</h1>'));
  assert.ok(get('en/printables/three-coloring-page').includes('<h1>Number Three coloring page with letter tracing</h1>'));
});

test('every img has width and height, and sized content images get height:auto', () => {
  const { pages } = ALL_LOCALES();
  for (const [rel, html] of Object.entries(pages)) {
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)[1].replace(/\s+/g, '');
    for (const m of html.matchAll(/<img\b[^>]*>/g)) {
      const tag = m[0];
      assert.match(tag, /\bwidth="\d+"/, `${rel}: ${tag}`);
      assert.match(tag, /\bheight="\d+"/, `${rel}: ${tag}`);
      if (tag.includes('class="nav-icon"')) continue; // Fixed 32x32 square in CSS, ratio kept.
      if (/style="height:\d+px;width:auto/.test(tag)) continue; // Hub badges: fixed height, width:auto.
      if (tag.includes('class="sheet-preview-img"')) {
        assert.match(css, /\.sheet-preview-img\{[^}]*max-width:[^}]*height:auto/, rel);
      } else if (rel === `${P.PREVIEW_DIR}/index.html`) {
        assert.match(css, /\.gridimg\{[^}]*height:auto/, rel);
      } else {
        assert.match(html.slice(Math.max(0, m.index - 120), m.index), /<a class="sheet"/, `${rel}: ${tag}`);
        assert.match(css, /\.sheetimg\{[^}]*height:auto/, rel);
      }
    }
  }
});

test('visible website URLs are written www.flipandlearn.app', () => {
  const { pages } = ALL_LOCALES();
  for (const [rel, html] of Object.entries(pages)) {
    for (const m of visibleText(html).matchAll(/(\S*)flipandlearn\.app/g)) {
      assert.ok(m[1] === 'www.' || m[1] === 'support@', `${rel}: ${m[0]}`);
    }
  }
});

test('pages carry the hub chrome: consent gate and store_click', () => {
  const { pages } = ALL_LOCALES();
  for (const [rel, html] of sheetPages(pages)) {
    for (const needle of ['__flLoadGtag', 'id="ccBanner"', "'store_click'", 'id="cookiePrefs"']) {
      assert.ok(html.includes(needle), `${rel}: ${needle}`);
    }
  }
});

test('all S locales have the same keys, and appName is the Play title', () => {
  const keys = Object.keys(S.en).sort();
  for (const locale of P.LOCALE_ORDER) {
    assert.deepEqual(Object.keys(S[locale]).sort(), keys, locale);
    assert.equal(S[locale].appName, APP_TITLES[locale], locale);
    for (const k of keys) assert.ok(S[locale][k], `${locale}.${k}`);
  }
});

// ---------------------------------------------------------------- per-sheet copy

// Every written copy: the pilot and batch 2, in en, de and es.
function publishedCopies() {
  const out = [];
  for (const row of registry()) {
    for (const locale of COPY_LOCALES) {
      if (!isPublished(row, locale)) continue;
      const c = row.locales[locale].copy;
      out.push({ row, locale, copy: c, text: [c.intro, c.tracingTips, ...c.activityIdeas].join(' ') });
    }
  }
  return out;
}

test('copy: 90 pages within 100 to 220 words, with 2 or 3 ideas each', () => {
  const copies = publishedCopies();
  assert.equal(copies.length, 90);
  for (const { row, locale, copy, text } of copies) {
    const n = P.copyWordCount(copy);
    assert.equal(n, text.trim().split(/\s+/).length);
    assert.ok(n >= 100 && n <= 220, `${row.id} ${locale}: ${n} words`);
    assert.ok(copy.activityIdeas.length >= 2 && copy.activityIdeas.length <= 3, `${row.id} ${locale}`);
  }
});

test('copy: names both of the sheet\'s own words as whole words', () => {
  for (const { row, locale, text } of publishedCopies()) {
    for (const word of row.locales[locale].words) {
      const re = new RegExp(`(?<!\\p{L})${word}(?!\\p{L})`, 'iu');
      assert.match(text, re, `${row.id} ${locale}: ${word}`);
    }
  }
});

test('copy: near-duplicate guard, word 3-gram Jaccard below 0.35 in each locale', () => {
  const grams = (text) => {
    const w = text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu);
    const s = new Set();
    for (let i = 0; i + 2 < w.length; i++) s.add(w.slice(i, i + 3).join(' '));
    return s;
  };
  for (const locale of COPY_LOCALES) {
    const items = publishedCopies().filter((c) => c.locale === locale).map((c) => ({ id: c.row.id, g: grams(c.text) }));
    assert.equal(items.length, 30);
    let top = { v: 0 };
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const shared = [...items[i].g].filter((x) => items[j].g.has(x)).length;
        const v = shared / (items[i].g.size + items[j].g.size - shared);
        if (v > top.v) top = { v, a: items[i].id, b: items[j].id };
        assert.ok(v < 0.35, `${locale} ${items[i].id} vs ${items[j].id}: ${v}`);
      }
    }
    console.log(`highest 3-gram Jaccard ${locale}: ${top.v.toFixed(4)} (${top.a} vs ${top.b})`);
  }
});

test('copy: no banned terms, efficacy claims or emoji; app named at most once', () => {
  const banned = [/memory/i, /memor/i, /gedächtnis/i, /completely free/i, /komplett kostenlos/i, /völlig kostenlos/i, /completamente gratis/i, /totalmente gratis/i, /completamente gratuit/i, /totalmente gratuit/i, /will learn/i, /wird lernen/i, /lernt schnell/i, /aprender[áa]n?\b/i, /master/i, /guarantee/i, /garantiert/i, /garantiza/i, /improve/i, /verbesser/i, /mejora/i, /beherrsch/i, /domina/i, /\p{Extended_Pictographic}/u];
  for (const { row, locale, text } of publishedCopies()) {
    for (const re of banned) assert.ok(!re.test(text), `${row.id} ${locale}: ${re}`);
    assert.ok(text.split('Flip & Learn').length - 1 <= 1, `${row.id} ${locale}: app named more than once`);
    if (text.includes('Flip & Learn')) assert.ok(text.includes(APP_TITLES[locale]), `${row.id} ${locale}`);
  }
});

test('copy: German register is Sie, with no du forms', () => {
  const du = /(?<!\p{L})(du|dein|deine|deinem|deinen|deiner|dir|dich)(?!\p{L})/iu;
  for (const { row, locale, text } of publishedCopies()) {
    if (locale === 'de') assert.ok(!du.test(text), `${row.id}: ${du.exec(text)}`);
  }
});

test('copy: Spanish register is tú, as on the ES hub, with no usted forms', () => {
  const usted = /(?<!\p{L})(usted|ustedes|su hijo|su hija|sus hijos|imprima|descargue|coloree|cuente|busque|repase|dibuje)(?!\p{L})/iu;
  const es = publishedCopies().filter((c) => c.locale === 'es');
  assert.equal(es.length, 30);
  for (const { row, text } of es) assert.ok(!usted.test(text), `${row.id}: ${usted.exec(text)}`);
  assert.ok(/tu hijo/i.test(readHub('es')), 'the ES hub itself uses tú');
});

test('copy review lists all 90 copies grouped by sheet, EN, DE and ES side by side', () => {
  const md = P.renderCopyReview(registry(), { locales: COPY_LOCALES, categories: REGULAR_CATEGORIES });
  assert.equal((md.match(/^## /gm) || []).length, 30);
  assert.equal((md.match(/^\| \| EN \(\d+ words\) \| DE \(\d+ words\) \| ES \(\d+ words\) \|$/gm) || []).length, 30);
  for (const { copy } of publishedCopies()) assert.ok(md.includes(copy.intro));
});

test('copy: no German-style respellings of English words on DE pages', () => {
  const words = 'faiw|äit|nain|wann|tu|tri|for|siks|sewen|tän|dack';
  const re = new RegExp('(?:„|klingt[^.]{0,40}?\\s|ausgesprochen[^.]{0,40}?\\s|wie\\s+)(?:' + words + ')(?!\\p{L})', 'iu');
  for (const { row, locale, text } of publishedCopies()) {
    if (locale === 'de') assert.ok(!re.test(text), row.id + ': ' + re.exec(text));
  }
});

test('copy: no quoted respellings of German words on EN pages', () => {
  const hyphenated = /\p{L}+-\p{L}+/u; // Checked inside each quoted pair, so "High-five" outside quotes is fine.
  const known = /"(hoont|shvine|ines|tsvy|tsayn|dry|feer|zeks|noyn)"/i;
  for (const { row, locale, text } of publishedCopies()) {
    if (locale !== 'en') continue;
    for (const [quoted] of text.matchAll(/"[^"]*"/g)) assert.ok(!hyphenated.test(quoted), row.id + ': ' + quoted);
    assert.ok(!known.test(text), row.id + ': ' + known.exec(text));
  }
});

test('copy: no unsourced generalisations about children', () => {
  const re = /viele kinder|vielen kindern|kinder lieben|die meisten kinder|most kids|most children|many kids|many children|children love|kids love|muchos niños|la mayoría de los niños|todos los niños|a los niños les encanta|los niños suelen/i;
  for (const { row, locale, text } of publishedCopies()) assert.ok(!re.test(text), row.id + ' ' + locale + ': ' + re.exec(text));
});

// ---------------------------------------------------------------- live pilot

const SITE = 'https://flipandlearn.app';
const SHEET_URL = /-(coloring-page|ausmalbild|fisa-de-colorat|ficha-para-colorear)\/$/;
const pagePath = (locale, entry) => P.HUB_PATHS[locale] + entry.slug + '/';
const readRoot = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const readHub = (locale) => readRoot(P.HUB_PATHS[locale].slice(1) + 'index.html');
function publishedPages() {
  const out = [];
  for (const row of registry()) {
    for (const locale of P.LOCALE_ORDER) {
      if (row.locales[locale].published) out.push({ row, locale, entry: row.locales[locale], path: pagePath(locale, row.locales[locale]) });
    }
  }
  return out;
}

test('live pages: one at the real path for every published page, and no orphans', () => {
  const published = publishedPages().map((p) => p.path).sort();
  assert.equal(published.length, 90);
  const found = [];
  for (const locale of P.LOCALE_ORDER) {
    const hubDir = path.join(ROOT, P.HUB_PATHS[locale]);
    for (const name of fs.readdirSync(hubDir, { withFileTypes: true })) {
      if (name.isDirectory()) found.push(P.HUB_PATHS[locale] + name.name + '/');
    }
  }
  assert.deepEqual(found.sort(), published);
  for (const p of published) assert.ok(fs.existsSync(path.join(ROOT, p, 'index.html')), p);
});

test('live pages: indexable, with beacon, consent, hreflang, self canonical and real links', () => {
  for (const { row, locale, entry, path: p } of publishedPages()) {
    const html = readRoot(p.slice(1) + 'index.html');
    assert.match(html, /<meta name="robots" content="index,follow">/, p);
    assert.ok(html.includes('cloudflareinsights'), p + ' beacon');
    assert.ok(html.includes('__flLoadGtag') && html.includes("'store_click'"), p + ' consent');
    assert.ok(!html.includes('COPY PENDING') && !html.includes('PREVIEW'), p);
    assert.ok(!html.includes(P.PREVIEW_DIR), p + ' preview path');
    assert.equal(canonical(html), SITE + p);
    assert.deepEqual(hreflangs(html), [
      ...publishedLocales(row).map((l) => ({ lang: l, href: SITE + pagePath(l, row.locales[l]) })),
      { lang: 'x-default', href: SITE + pagePath('en', row.locales.en) },
    ], p);
    assert.ok(html.includes('href="' + entry.pdf + '"'), p + ' pdf');
    for (const m of html.matchAll(/<a class="sheet" href="([^"]+)"/g)) {
      assert.ok(fs.existsSync(path.join(ROOT, m[1], 'index.html')), p + ' sibling ' + m[1]);
    }
    assert.equal((html.match(/<a class="sheet" href=/g) || []).length, COUNTS[row.category] - 1, p);
  }
});

test('sitemap: exactly the 90 sheet URLs, with reciprocal alternates and x-default', () => {
  const blocks = readRoot('sitemap.xml').match(/<url>[\s\S]*?<\/url>/g);
  const sheets = new Map();
  for (const b of blocks) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(b)[1];
    if (SHEET_URL.test(loc)) sheets.set(loc, b);
  }
  const pages = publishedPages();
  assert.equal(pages.length, 90);
  assert.deepEqual([...sheets.keys()].sort(), pages.map((p) => SITE + p.path).sort());
  const alternates = (b) => [...b.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]);
  for (const { row, path: p } of pages) {
    const b = sheets.get(SITE + p);
    assert.match(b, /<changefreq>monthly<\/changefreq>\s*<priority>0\.6<\/priority>/, p);
    const en = SITE + pagePath('en', row.locales.en);
    const expected = publishedLocales(row).map((l) => [l, SITE + pagePath(l, row.locales[l])]);
    assert.deepEqual(alternates(b), [...expected, ['x-default', en]], p);
  }
  for (const row of registry()) {
    for (const locale of P.LOCALE_ORDER) {
      if (!row.locales[locale].published) assert.ok(!sheets.has(SITE + pagePath(locale, row.locales[locale])), row.id + ' ' + locale);
    }
  }
});

// ---------------------------------------------------------------- pronunciation respellings

// Pages never spell out a sound ("ee", "ch", KAT-seh). A quoted segment may only be one of the
// sheet's own words, alone or as a comma list (Say "vier, four"), or a reviewed exception below.
const QUOTE_PAIRS = /"([^"]*)"|„([^“”"]*)[“”"]|“([^”]*)”|«([^»]*)»|‘([^’]*)’/g;
const QUOTE_EXCEPTIONS = {
  'animals-01 en': ['across, slant, across'], // The stroke path of Z, not a sound.
  'animals-04 de': ['quak'], // The duck's call, said while waddling; not a respelling of a word.
};
function quotedSoundSpellings(text, words, exceptions = []) {
  const allowed = new Set(words.map((w) => w.toLowerCase()));
  const bad = [];
  for (const m of text.matchAll(QUOTE_PAIRS)) {
    const inner = m.slice(1).find((g) => g !== undefined).trim();
    if (exceptions.includes(inner)) continue;
    const parts = inner.toLowerCase().split(/\s*,\s*/);
    if (!parts.every((part) => allowed.has(part))) bad.push(m[0]);
  }
  return bad;
}

test('respellings: the checker catches quoted sound spellings and allows quoted sheet words', () => {
  const words = ['Acht', 'Eight'];
  for (const text of ['Say "ee" with rounded lips.', 'The German "ch" sound.', 'It sounds like "KAT-seh".', 'Sag „oo“ dazu.', 'Di «ei».', 'Say "aht".']) {
    assert.ok(quotedSoundSpellings(text, words).length > 0, text);
  }
  for (const text of ['Say "acht" and "eight".', 'Dabei „acht, eight“ sagen.', 'No quotes at all.']) {
    assert.deepEqual(quotedSoundSpellings(text, words), [], text);
  }
});

test('respellings: no page copy, cta override or shared string spells out a sound', () => {
  let checked = 0;
  for (const row of registry()) {
    for (const locale of COPY_LOCALES) {
      const e = row.locales[locale];
      if (!e.published) continue;
      const words = [...row.locales.en.words, ...row.locales.de.words, ...row.locales.es.words];
      const parts = [e.copy.intro, e.copy.tracingTips, ...e.copy.activityIdeas];
      if (e.cta) parts.push(e.cta.heading, e.cta.text);
      for (const text of parts) {
        checked++;
        assert.deepEqual(quotedSoundSpellings(text, words, QUOTE_EXCEPTIONS[`${row.id} ${locale}`] || []), [], `${row.id} ${locale}: ${text}`);
      }
    }
  }
  assert.ok(checked > 90 * 4, String(checked));
  for (const locale of COPY_LOCALES) {
    for (const [k, v] of Object.entries(S[locale])) {
      if (typeof v === 'string') assert.deepEqual(quotedSoundSpellings(v, []), [], `${locale}.${k}`);
    }
  }
});

// ---------------------------------------------------------------- pictures that differ

// Checked against 300 dpi renders of every published sheet: on these the two pictures are not
// an identical pair. The cloud sheets show a plain cloud and a rain cloud; the number sheets show
// a digit and that many apples. Listed here so the flag in sheets.json cannot drift silently.
const DIFFERENT_PICTURES = ['nature-04', ...Array.from({ length: 10 }, (_, i) => `numbers-${String(i + 1).padStart(2, '0')}`)];

test('pictures: picturesIdentical:false marks exactly the sheets whose two pictures differ', () => {
  const marked = [];
  for (const row of registry()) {
    for (const locale of P.LOCALE_ORDER) {
      const e = row.locales[locale];
      if ('picturesIdentical' in e) {
        assert.equal(e.picturesIdentical, false, `${row.id} ${locale}: only false is used; absent means identical`);
        marked.push(`${row.id} ${locale}`);
      }
      if ('cta' in e) assert.equal(e.picturesIdentical, false, `${row.id} ${locale}: a cta override belongs to a marked sheet`);
    }
  }
  const expected = DIFFERENT_PICTURES.flatMap((id) => COPY_LOCALES.map((l) => `${id} ${l}`));
  assert.deepEqual(marked.sort(), expected.sort());
  assert.equal(marked.length, 33);
});

test('pictures: a sheet whose pictures differ never uses the shared same-pictures text', () => {
  let flagged = 0;
  let shared = 0;
  for (const { row, locale, entry, path: p } of publishedPages()) {
    const text = visibleText(readRoot(p.slice(1) + 'index.html'));
    const sharedText = S[locale].ctaText.replace('{app}', APP_TITLES[locale]);
    if (entry.picturesIdentical === false) {
      flagged++;
      assert.ok(P.hasOwnCta(entry), `${row.id} ${locale} has no cta override`);
      assert.ok(!text.includes(sharedText), `${row.id} ${locale} uses the shared ctaText`);
      assert.ok(!text.includes(S[locale].ctaHeading), `${row.id} ${locale} uses the shared ctaHeading`);
      assert.ok(text.includes(entry.cta.heading) && text.includes(entry.cta.text.replace('{app}', APP_TITLES[locale])), `${row.id} ${locale}`);
    } else {
      shared++;
      assert.ok(text.includes(sharedText), `${row.id} ${locale} lost the shared ctaText`);
    }
  }
  assert.deepEqual([flagged, shared], [33, 57]);
});

test('pictures: the build refuses a marked sheet without its own cta', () => {
  const rows = withPublished('nature-04', 'en', SAMPLE_COPY);
  const e = rows.find((r) => r.id === 'nature-04').locales.en;
  const cta = e.cta;
  delete e.cta;
  assert.throws(() => P.buildPublished({ root: ROOT, outRoot: tmp(), registry: rows }), /nature-04\/en is marked picturesIdentical:false but has no cta override/);
  e.cta = cta;
  const out = tmp();
  const [rel] = P.buildPublished({ root: ROOT, outRoot: out, registry: rows });
  assert.ok(visibleText(fs.readFileSync(path.join(out, rel), 'utf8')).includes(cta.heading));
});

test('pictures: override copy keeps the register and the rules', () => {
  const du = /(?<!\p{L})(du|dein|deine|deinem|deinen|deiner|dir|dich)(?!\p{L})/iu;
  const usted = /(?<!\p{L})(usted|ustedes|su hijo|su hija|sus hijos|imprima|descargue|coloree|busque)(?!\p{L})/iu;
  for (const row of registry()) {
    for (const locale of COPY_LOCALES) {
      const c = row.locales[locale].cta;
      if (!c) continue;
      const text = `${c.heading} ${c.text}`;
      assert.ok(c.text.includes('{app}'), `${row.id} ${locale}`);
      assert.ok(!/memor|gedächtnis|completely free|komplett kostenlos|völlig kostenlos|completamente gratis|totalmente gratis/i.test(text), `${row.id} ${locale}`);
      if (locale === 'de') assert.ok(!du.test(text), `${row.id}: ${du.exec(text)}`);
      if (locale === 'es') assert.ok(!usted.test(text), `${row.id}: ${usted.exec(text)}`);
    }
  }
});

test('hubs: published cards link to existing sheet pages and keep the PDF download', () => {
  for (const locale of COPY_LOCALES) {
    const html = readHub(locale);
    for (const row of registry()) {
      const e = row.locales[locale];
      if (e.published) {
        const card = new RegExp('<div class="sheet">\\s*<a class="sheet-link" href="' + pagePath(locale, e) + '">\\s*<img src="' + e.thumb + '"[^>]*>\\s*<span class="sheet-word">[^<]*</span>\\s*</a>\\s*<span class="sheet-meta">[^<]*</span>\\s*<a class="sheet-dl" href="' + e.pdf + '" download type="application/pdf"');
        assert.match(html, card, row.id + ' ' + locale);
        assert.ok(fs.existsSync(path.join(ROOT, pagePath(locale, e), 'index.html')), row.id);
      } else {
        assert.match(html, new RegExp('<a class="sheet" href="' + e.pdf + '" download type="application/pdf">'), row.id + ' ' + locale);
      }
    }
    assert.ok(!/<a\b[^>]*>(?:(?!<\/a>)[\s\S])*<a\b/.test(html.slice(html.indexOf('<main>'), html.indexOf('</main>'))), locale + ': nested links');
  }
});

test('hubs: ItemList uses sheet URLs for the 30 published sheets, PDFs for the 5 Halloween ones, and the count matches', () => {
  for (const locale of COPY_LOCALES) {
    const list = jsonLd(readHub(locale))[0].mainEntity;
    assert.equal(list.numberOfItems, 35);
    assert.equal(list.itemListElement.length, 35);
    const urls = list.itemListElement.map((i) => i.url);
    for (const row of registry()) {
      const e = row.locales[locale];
      assert.ok(urls.includes(SITE + (isPublished(row, locale) ? pagePath(locale, e) : e.pdf)), row.id + ' ' + locale);
    }
    assert.equal(urls.filter((u) => u.endsWith('.pdf')).length, 5, locale);
    assert.equal(urls.filter((u) => SHEET_URL.test(u)).length, 30, locale);
    for (const u of urls.filter((v) => SHEET_URL.test(v))) {
      assert.ok(fs.existsSync(path.join(ROOT, new URL(u).pathname, 'index.html')), u);
    }
  }
});

test('RO hub has no sheet links and keeps all 35 PDF URLs', () => {
  for (const locale of ['ro']) {
    const html = readHub(locale);
    assert.ok(!html.includes('class="sheet-link"'), locale);
    const list = jsonLd(html)[0].mainEntity;
    assert.equal(list.numberOfItems, list.itemListElement.length, locale);
    assert.ok(list.itemListElement.every((i) => i.url.endsWith('.pdf')), locale);
  }
});

test('CI workflow runs the build, the drift comparison and these tests', () => {
  const yml = readRoot('.github/workflows/build-drift.yml');
  const order = ['node build-locales.js', 'git diff --quiet', 'node --test tests/printables.test.js'].map((c) => yml.indexOf(c));
  assert.ok(order.every((n) => n >= 0), order.join());
  assert.ok(order[0] < order[1] && order[1] < order[2], order.join());
});

// ---------------------------------------------------------------- drift

test('drift: node build-locales.js leaves git diff and status byte-identical', () => {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  const before = git('diff') + git('status', '--porcelain');
  execFileSync(process.execPath, ['build-locales.js'], { cwd: ROOT, stdio: 'ignore' });
  assert.equal(git('diff') + git('status', '--porcelain'), before);
});

test('every printables PDF carries a non-empty /Title and /Lang, reachable from the last trailer', () => {
  // The artwork has no text layer, so the Info dictionary is the only on-document signal
  // (Search Console shows "Untitled" without /Title). Trailer keys are not inherited through
  // /Prev, so the LAST trailer (classic or xref stream) must itself point at /Info and /Root.
  // Fix a failure with: python3 scripts/printables_metadata.py apply <pdf>
  const pdfs = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.pdf')) pdfs.push(p);
    }
  };
  walk(path.join(ROOT, 'printables'));
  assert.ok(pdfs.length >= 105, `found only ${pdfs.length} PDFs`);
  const nonEmpty = (key) => new RegExp(`/${key}\\s*(\\((?!\\))|<(?!>))`);
  const problems = [];
  for (const p of pdfs) {
    const s = fs.readFileSync(p).toString('latin1');
    const rel = path.relative(ROOT, p);
    if (!nonEmpty('Title').test(s)) problems.push(`${rel}: no /Title`);
    if (!nonEmpty('Lang').test(s)) problems.push(`${rel}: no /Lang`);
    const last = Math.max(s.lastIndexOf('trailer'), s.lastIndexOf('/Type /XRef'));
    const tail = s.slice(last, s.indexOf('startxref', last));
    if (!/\/Info\s+\d+\s+\d+\s+R/.test(tail) || !/\/Root\s+\d+\s+\d+\s+R/.test(tail)) {
      problems.push(`${rel}: last trailer lacks /Info or /Root`);
    }
  }
  assert.deepEqual(problems, []);
});
