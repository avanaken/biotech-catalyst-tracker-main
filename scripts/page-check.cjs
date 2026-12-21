/**
 * Does the page load what the folder holds? scripts/build-site.mjs asks before it builds the site and stops when the
 * answer is no. A stopped build fails the deploy, so the site that is already live stays up.
 *
 * Why: js/app.js builds every view as it starts and stops at the first one whose script has not run. On 21 Dec 2026 two
 * merges dropped lines from index.html. Every file was still in the folder, so the build passed, and the public page
 * was blank until the lines were put back.
 *
 *   problems(html, files, opts)  html: the text of index.html. files: the paths the build publishes ('js/app.js', ...).
 *                                opts.loadedElsewhere: files in css/, js/ or data/ that the page loads without a tag of
 *                                their own. opts.app: the script that starts the app (default 'js/app.js').
 *                                Returns plain sentences, and none when the page is whole.
 *   loaded(html)                 the files of this folder the page loads, in page order: [{ path, kind }].
 *
 * CommonJS, so the build (an ES module) and the tests (require) both load it. No I/O.
 */
'use strict';

// The stylesheets, scripts and data files: each is published to be loaded by the page.
const PAGE_FILE = /^(css\/[^/]+\.css|js\/[^/]+\.js|data\/[^/]+\.js)$/;

// A tag's attribute, whatever its quotes.
function attr(tag, name) {
  const m = new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag);
  return m ? [m[1], m[2], m[3]].find((x) => x !== undefined) : null;
}

// A path in this folder without its ?v= or #part. Null for another site's address, a data: address or none.
function local(url) {
  const u = (url || '').trim();
  if (!u || u[0] === '#' || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(u)) return null;
  return u.replace(/[?#].*$/, '').replace(/^\.\//, '');
}

function loaded(html) {
  const text = String(html)
    .replace(/<!--[\s\S]*?-->/g, '')                               // a line that is commented out loads nothing
    .replace(/(<script\b[^>]*>)[\s\S]*?<\/script\s*>/gi, '$1');    // and the text inside a script is not a tag
  const out = [], re = /<(script|link)\b[^>]*>/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const kind = m[1].toLowerCase(), p = local(attr(m[0], kind === 'script' ? 'src' : 'href'));
    if (p) out.push({ path: p, kind });
  }
  return out;
}

function problems(html, files, opts) {
  const o = opts || {}, app = o.app || 'js/app.js', elsewhere = new Set(o.loadedElsewhere || []);
  const have = new Set(files), tags = loaded(html), seen = new Set(), out = [];
  for (const t of tags) {
    if (!have.has(t.path)) out.push('index.html loads ' + t.path + ', which is not in the folder');
    else if (seen.has(t.path) && PAGE_FILE.test(t.path)) out.push('index.html loads ' + t.path + ' twice');
    seen.add(t.path);
  }
  for (const f of files) if (PAGE_FILE.test(f) && !seen.has(f) && !elsewhere.has(f)) out.push('index.html does not load ' + f);
  // Every other script has to run before the one that starts the app.
  const scripts = tags.filter((t) => t.kind === 'script').map((t) => t.path), at = scripts.indexOf(app);
  if (at < 0) { if (!have.has(app)) out.push('index.html does not load ' + app + ', which starts the app'); }
  else for (const p of new Set(scripts.slice(at + 1))) if (p !== app) out.push('index.html loads ' + p + ' after ' + app + ', which starts the app before ' + p + ' has run');
  return out;
}

module.exports = { problems, loaded };
