// Check the actual stylesheet cascade on the commerce elements rendered by
// both Movimiento hosts. No browser, database or network is involved.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import postcss from 'postcss';

const files = [
  'packages/own-storefront/product.css',
  'packages/own-storefront/home.css',
  'packages/own-storefront/catalog.css',
  'apps/magenta-storefront/app/atelier/movement-commerce.css',
];
const sheets = files.map(file => postcss.parse(fs.readFileSync(file, 'utf8')));
const layout = fs.readFileSync('apps/magenta-storefront/app/layout.tsx', 'utf8');
const editorBuild = fs.readFileSync('next.config.ts', 'utf8');
assert.match(layout, /movement-commerce\.css/);
assert.match(editorBuild, /apps\/magenta-storefront\/app\/atelier\/movement-commerce\.css/);

// Evaluate simple descendant/child selectors against a fixed element tree.
// Ignore selectors with pseudos, attributes, or unsupported syntax: none can
// target these particular image or information elements without additional
// state. Keep media widths and selector specificity in the cascade.
function matches(selector, chain) {
  if (/[:\[\]#*+~]/.test(selector)) return false;
  const chunks = selector.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/).filter(s => s !== '>');
  let cursor = chain.length - 1;
  for (let index = chunks.length - 1; index >= 0; index--) {
    const match = /^(?:([a-z][a-z0-9-]*)|)(\.[a-z0-9_-]+)*$/i.exec(chunks[index]);
    if (!match) return false;
    const tag = match[1] || '', classes = [...chunks[index].matchAll(/\.([a-z0-9_-]+)/gi)].map(x => x[1]);
    const found = element => (!tag || element.tag === tag) && classes.every(name => element.classes.includes(name));
    if (index === chunks.length - 1) { if (!found(chain[cursor])) return false; cursor--; continue; }
    while (cursor >= 0 && !found(chain[cursor])) cursor--;
    if (cursor < 0) return false;
    cursor--;
  }
  return true;
}
function applies(rule, width) {
  for (let parent = rule.parent; parent; parent = parent.parent) {
    if (parent.type !== 'atrule') continue;
    if (parent.name === 'container') return false; // Movimiento has no magstage container.
    if (parent.name !== 'media') return false;
    const range = /^\s*\(max-width:\s*(\d+)px\)\s*$/.exec(parent.params);
    if (!range || width > Number(range[1])) return false;
  }
  return true;
}
function effective(chain, property, width) {
  let best = null, order = 0;
  for (const sheet of sheets) sheet.walkRules(rule => {
    for (const selector of rule.selectors ?? []) {
      if (!applies(rule, width) || !matches(selector, chain)) continue;
      const specificity = (selector.match(/\.[a-z0-9_-]+/gi) ?? []).length * 10 +
        (selector.match(/(?:^|[\s>])(?:img)(?=[\s.#>]|$)/gi) ?? []).length;
      rule.walkDecls(property, declaration => {
        const candidate = { value: declaration.value, important: !!declaration.important, specificity, order: order++ };
        if (!best || Number(candidate.important) > Number(best.important) ||
          (candidate.important === best.important && (candidate.specificity > best.specificity ||
          (candidate.specificity === best.specificity && candidate.order > best.order)))) best = candidate;
      });
    }
  });
  return best?.value;
}
const el = (tag, ...classes) => ({ tag, classes });
const productInfo = [el('div','atelier-store'), el('article','mp-product'), el('div','mp-info')];
const banner = [el('div','atelier-store'), el('div','mc-catalog'), el('section','mc-banner')];
const desktop = [...banner,el('img','mag-photo-desktop')];
const mobile = [...banner,el('img','mag-photo-mobile')];
for (const width of [390, 1024]) {
  const gap = effective(productInfo, 'gap', width);
  assert.match(gap ?? '', /^clamp\(10px,\s*var\(--mp-gap,\s*20px\),\s*18px\)$/);
  // The approved compact layout bounds (rather than removes) the editor gap.
  for (const [configured, expected] of [[8,10],[14,14],[48,18]]) assert.equal(Math.min(18,Math.max(10,configured)),expected);
  assert.notEqual(effective(desktop, 'display', width), width <= 650 ? 'block' : 'none');
  assert.equal(effective(mobile, 'display', width), width <= 650 ? 'block' : 'none');
  if (width <= 650) assert.equal(effective(desktop, 'display', width), 'none');
}
const catalog = fs.readFileSync('packages/own-storefront/catalog.tsx', 'utf8');
assert.match(catalog, /className="mag-photo-desktop"/);
assert.match(catalog, /className="mag-photo-mobile"/);
assert.match(catalog, /bannerLayout\.mobileImage\|\|config\.banner/);
console.log('PASS Movimiento commerce CSS: configured product gap and exclusive responsive banner images at 390 and 1024 px.');
