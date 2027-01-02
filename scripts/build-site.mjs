#!/usr/bin/env node
/**
 * Builds the standalone site into public/: only what the page loads (index.html, css/*.css, js/*.js and the generated data/*.js).
 * The research sources (data/src), these scripts, the Excel export and the local server are left out. It is the same list the
 * terminal's plugin serves (biotech-plugin.mjs at the repo root). Used when this folder is deployed on its own (vercel.json).
 *
 * It copies data/*.js as they are: run `node scripts/build-data.mjs` first if the research records changed.
 *
 * Before it builds, it checks that the page loads every stylesheet, script and data file it would publish
 * (scripts/page-check.cjs) and stops if not. Nothing in public/ is touched then, and a deploy that runs this fails, so the
 * site that is live stays up.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pageCheck from './page-check.cjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public');
// The install files (the web app manifest, the service worker and the icons) are what lets a phone add the page to its home screen.
const served = (rel) => rel === 'index.html' || rel === 'manifest.webmanifest' || rel === 'sw.js' || /^(css\/[\w-][\w.-]*\.css|js\/[\w-][\w.-]*\.js|data\/[\w-][\w.-]*\.js|icons\/[\w-][\w.-]*\.png)$/.test(rel);

const files = ['index.html', 'manifest.webmanifest', 'sw.js', ...['css', 'js', 'data', 'icons'].flatMap((sub) => (fs.existsSync(path.join(root, sub)) ? fs.readdirSync(path.join(root, sub)) : []).map((name) => `${sub}/${name}`))]
  .filter((rel) => served(rel) && fs.existsSync(path.join(root, rel)));
// what index.html loads: a missing file would publish a page that cannot start
const need = ['index.html', 'css/styles.css', 'css/checks.css', 'js/pace.js', 'js/pace-view.js', 'js/trial-changes-view.js', 'js/owners-view.js', 'data/pace.js', 'data/trial-changes.js', 'data/owners.js', 'data/early.js', 'js/early.js', 'js/early-view.js', 'js/rnpv.js', 'js/pricecheck.js', 'js/charts.js', 'js/app.js', 'data/meta.js', 'data/companies.js', 'data/categories.js', 'data/value.js', 'data/changes.js', 'data/judgment.js', 'data/mechanisms.js', 'data/registry.js', 'data/targets.js', 'data/events.js', 'data/ai.js', 'data/candidates.js', 'data/opportunities.js', 'js/opportunities.js', 'js/opportunity-view.js',
  'js/implied.js', 'js/scenarios.js', 'js/readthrough.js', 'js/readthrough-news.js', 'js/analysis-view.js',
  'css/independent.css', 'data/independent.js', 'js/independent.js', 'js/independent-view.js',
  'css/mispricing.css','js/mispricing.js','js/mispricing-view.js',
  'css/coverage.css','data/coverage.js','js/coverage.js','js/coverage-view.js','css/review.css','js/conviction.js','js/review-view.js','js/forecast.js','data/forecasts.js',
  'css/portfolio.css','css/company-nav.css','css/updates.css','css/research.css','js/portfolio.js','js/portfolio-view.js','js/research-view.js',
  'css/ask.css','js/ask.js','js/ask-view.js','manifest.webmanifest','sw.js','icons/icon-192.png','icons/icon-512.png','icons/icon-maskable-512.png','icons/apple-touch-icon.png'];
const missing = need.filter((f) => !files.includes(f));
if (missing.length) {
  console.error(`build-site: missing ${missing.join(', ')} (run node scripts/build-data.mjs first)`);
  process.exit(1);
}

// Files in css/, js/ or data/ that the page loads without a <link> or <script> line of their own. None today.
const loadedElsewhere = [];
const wrong = pageCheck.problems(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), files, { loadedElsewhere });
if (wrong.length) {
  console.error('build-site: stopped before building. The page would not start:\n' + wrong.map((m) => '  - ' + m).join('\n')
    + '\nA merge can drop lines from index.html: put each line back. A file the page loads another way goes in loadedElsewhere in scripts/build-site.mjs.'
    + '\nUntil this is fixed, the site that is live stays as it is.');
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
let bytes = 0;
for (const rel of files) {
  const to = path.join(out, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(root, rel), to);
  bytes += fs.statSync(to).size;
}
console.log(`build-site: ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB -> public/`);
