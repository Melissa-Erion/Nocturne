// Copies the static landing site (landing/) into dist/ next to the app (dist/app/), filling in the site address.
// SITE_URL (default https://regimenfit.ca) is used for canonical links, the sitemap, social previews and llms.txt.
import { cpSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildGuides } from './build-guides.mjs';

const SITE = (process.env.SITE_URL || 'https://regimenfit.ca').replace(/\/$/, '');
const DATE = new Date().toISOString().slice(0, 10);
const src = new URL('../landing/', import.meta.url).pathname;
const out = new URL('../dist/', import.meta.url).pathname;

// Backend address (the same publishable values the app uses), for the visit counter and the unsubscribe page.
const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8').split('\n')
  .map(l => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)).filter(Boolean).map(m => [m[1], m[2]]));
const SB_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const SB_KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY ?? env.EXPO_PUBLIC_SUPABASE_KEY ?? '';
cpSync(src, out, { recursive: true });
const fill = dir => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { if (f !== 'app') fill(p); continue; }
    if (!/\.(html|txt|xml)$/.test(f)) continue;
    writeFileSync(p, readFileSync(p, 'utf8').replaceAll('{{SITE}}', SITE).replaceAll('{{DATE}}', DATE).replaceAll('{{SB_URL}}', SB_URL));
  }
};
fill(out);
// Guides (regimenfit.ca/guides/) from guides/*.md, added to the sitemap.
const guideUrls = buildGuides(out, SITE);
const sm = join(out, 'sitemap.xml');
writeFileSync(sm, readFileSync(sm, 'utf8').replace('</urlset>', guideUrls.map(u => `  <url><loc>${SITE}${u}</loc><lastmod>${DATE}</lastmod><changefreq>monthly</changefreq><priority>${u === '/guides/' ? '0.8' : '0.6'}</priority></url>\n`).join('') + '</urlset>'));
// Visit counter (landing/track.js): fill in the backend address and load it on every site page.
// The app (dist/app) is left alone; it has its own usage events.
const tj = join(out, 'track.js');
writeFileSync(tj, readFileSync(tj, 'utf8').replace('{{SB_URL}}', SB_URL).replace('{{SB_KEY}}', SB_KEY));
const tag = dir => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { if (f !== 'app') tag(p); continue; }
    if (!f.endsWith('.html') || (dir === out && f === '404.html')) continue; // 404.html is the app's deep-link fallback
    const h = readFileSync(p, 'utf8');
    if (!h.includes('/track.js') && h.includes('</body>')) writeFileSync(p, h.replace('</body>', '<script src="/track.js" defer></script>\n</body>'));
  }
};
tag(out);
// Custom domain for GitHub Pages.
const host = new URL(SITE).host;
if (!host.endsWith('github.io')) writeFileSync(join(out, 'CNAME'), host + '\n');
console.log(`Landing site built for ${SITE}`);
