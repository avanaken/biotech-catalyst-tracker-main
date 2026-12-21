// The check that stops a deploy when the page and the folder disagree: scripts/page-check.cjs, run by scripts/build-site.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { problems, loaded } = require('../scripts/page-check.cjs');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const dirs = ['css', 'js', 'data', 'icons'];
const files = ['index.html', 'manifest.webmanifest', 'sw.js', ...dirs.flatMap((d) => fs.readdirSync(path.join(root, d)).map((n) => d + '/' + n))];
// The page with the lines that load these files taken out, as a merge that keeps one side leaves it.
const without = (...names) => html.split('\n').filter((line) => !names.some((n) => line.includes('"' + n + '"') || line.includes('"' + n + '?'))).join('\n');
const page = (body) => '<!doctype html><html><head><link rel="stylesheet" href="css/a.css"></head><body>' + body + '</body></html>';
const small = ['index.html', 'css/a.css', 'data/d.js', 'js/view.js', 'js/app.js'];
const whole = '<script src="data/d.js"></script><script src="js/view.js?v=3"></script><script src="js/app.js"></script>';

test('the page as it stands loads every stylesheet, script and data file in the folder', () => {
  assert.deepEqual(problems(html, files), []);
  const scripts = loaded(html).filter((t) => t.kind === 'script').map((t) => t.path);
  assert.equal(scripts[scripts.length - 1], 'js/app.js');
});

test('the two merges of 21 Dec 2026 that blanked the site are stopped', () => {
  const first = ['css/coverage.css', 'data/coverage.js', 'js/coverage.js', 'js/coverage-view.js'];
  const second = ['css/checks.css', 'data/pace.js', 'data/trial-changes.js', 'data/owners.js', 'js/pace.js', 'js/pace-view.js', 'js/trial-changes-view.js', 'js/owners-view.js'];
  for (const dropped of [first, second]) {
    assert.deepEqual(problems(without(...dropped), files).sort(), dropped.map((f) => 'index.html does not load ' + f).sort());
  }
  // One line is enough: the view's script is in the folder and the page never runs it.
  assert.deepEqual(problems(without('js/pace-view.js'), files), ['index.html does not load js/pace-view.js']);
});

test('a line that is commented out counts as dropped, and text inside a script is not a line', () => {
  assert.deepEqual(problems(page(whole), small), []);
  assert.deepEqual(problems(page(whole.replace('<script src="js/view.js?v=3"></script>', '<!-- <script src="js/view.js?v=3"></script> -->')), small),
    ['index.html does not load js/view.js']);
  const inside = '<script>var later = \'<script src="js/ghost.js"><link href="css/ghost.css">\';</script>';
  assert.deepEqual(problems(page(inside + whole), small), []);
});

test('a file that is not there, a file loaded twice and a script after the app script are reported', () => {
  assert.deepEqual(problems(page('<script src="js/gone.js"></script>' + whole), small), ['index.html loads js/gone.js, which is not in the folder']);
  assert.deepEqual(problems(page('<script src="js/view.js"></script>' + whole), small), ['index.html loads js/view.js twice']);
  assert.deepEqual(problems(page('<script src="data/d.js"></script><script src="js/app.js"></script><script src="js/view.js"></script>'), small),
    ['index.html loads js/view.js after js/app.js, which starts the app before js/view.js has run']);
  assert.deepEqual(problems(page('<script src="data/d.js"></script><script src="js/view.js"></script>'), small), ['index.html does not load js/app.js']);
  assert.deepEqual(problems(page('<script src="data/d.js"></script><script src="js/view.js"></script>'), small.filter((f) => f !== 'js/app.js')),
    ['index.html does not load js/app.js, which starts the app']);
});

test('other sites, the manifest and icons, and files loaded another way are left alone', () => {
  const head = '<link rel="preconnect" href="https://fonts.example"><link rel="manifest" href="manifest.webmanifest"><link rel="icon" href="icons/i.png"><link rel="apple-touch-icon" href="icons/i.png">'
    + '<script src="https://cdn.example/lib.js"></script><script src="//cdn.example/other.js"></script><script>var inline = 1;</script>';
  const all = small.concat(['manifest.webmanifest', 'icons/i.png', 'icons/unused.png', 'data/late.js']);
  assert.deepEqual(problems(page(head + whole), all), ['index.html does not load data/late.js']);
  assert.deepEqual(problems(page(head + whole), all, { loadedElsewhere: ['data/late.js'] }), []);
  assert.deepEqual(problems(page(head + whole), all.filter((f) => f !== 'manifest.webmanifest'), { loadedElsewhere: ['data/late.js'] }),
    ['index.html loads manifest.webmanifest, which is not in the folder']);
});

test('the build stops, and leaves the site it built before alone, when the page has lost a line', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  for (const d of dirs) fs.symlinkSync(path.join(root, d), path.join(dir, d));
  for (const f of ['manifest.webmanifest', 'sw.js']) fs.copyFileSync(path.join(root, f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'scripts'));
  for (const f of ['build-site.mjs', 'page-check.cjs']) fs.copyFileSync(path.join(root, 'scripts', f), path.join(dir, 'scripts', f));
  fs.mkdirSync(path.join(dir, 'public'));
  fs.writeFileSync(path.join(dir, 'public', 'index.html'), 'the site built before');
  fs.writeFileSync(path.join(dir, 'index.html'), without('js/pace-view.js', 'data/owners.js'));
  const run = spawnSync(process.execPath, [path.join(dir, 'scripts', 'build-site.mjs')], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /stopped before building/);
  assert.match(run.stderr, /index\.html does not load js\/pace-view\.js/);
  assert.match(run.stderr, /index\.html does not load data\/owners\.js/);
  assert.equal(fs.readFileSync(path.join(dir, 'public', 'index.html'), 'utf8'), 'the site built before');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'public')), ['index.html']);
  for (const d of dirs) fs.unlinkSync(path.join(dir, d));   // the links only, never the folders they point at
  fs.rmSync(dir, { recursive: true, force: true });
});
