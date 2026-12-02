// Stamps the deploy-ready HTML and module imports. Cloudflare still serves public/
// directly; the checked-in output makes missing or stale fingerprints a CI failure.
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const assets = join(publicDir, 'assets');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const output = new Map();
const digests = new Map();
const visiting = new Set();
const jsNames = readdirSync(assets).filter(name => name.endsWith('.js'));
const file = name => join(assets, name);
const modules = /\b(from\s+|import\s*(?:\(\s*)?)(['"])(\.\/([\w.-]+\.js))(?:\?v=[\w]+)?\2/g;
const versions = new Map();

function asset(name) {
  if (digests.has(name)) return digests.get(name);
  if (visiting.has(name)) throw new Error('Asset imports form a cycle: ' + name);
  visiting.add(name);
  let contents = readFileSync(file(name));
  if (name.endsWith('.js')) {
    const source = contents.toString('utf8').replace(modules, (_, prefix, quote, path, dependency) =>
      prefix + quote + path + '?v=' + version(dependency) + quote);
    output.set(file(name), source);
    contents = source;
  } else if (name.endsWith('.css')) {
    const source = contents.toString('utf8').replace(/url\((['"])(\.\/([\w./-]+))(?:\?v=[\w]+)?\1\)/g,
      (_, quote, path, dependency) => 'url(' + quote + path + '?v=' + version(dependency) + quote + ')');
    output.set(file(name), source);
    contents = source;
  }
  const digest = hash(contents);
  digests.set(name, digest);
  visiting.delete(name);
  return digest;
}

function version(name) {
  if (!versions.has(name)) versions.set(name, 'h' + asset(name).slice(0, 24));
  return versions.get(name);
}

for (const name of jsNames) asset(name);
const page = join(publicDir, 'index.html');
const oldPage = readFileSync(page, 'utf8');
const manifest = new Map();
let html = oldPage.replace(/((?:href|src)=")\.\/assets\/([^"?]+)(?:\?v=[\w]+)?"/g, (_, before, name) => {
  const path = './assets/' + name + '?v=' + version(name);
  manifest.set(path, asset(name));
  return before + path + '"';
});
const meta = '  <meta name="hot-asset-integrity" content="' +
  [...manifest].map(([path, digest]) => path + '=' + digest).join(' ') + '">\n';
html = html.replace(/^  <meta name="hot-asset-integrity" content="[^"]*">\n/m, '');
html = html.replace('  <meta charset="utf-8">\n', '  <meta charset="utf-8">\n' + meta);
output.set(page, html);
const stale = [...output].filter(([path, contents]) => readFileSync(path, 'utf8') !== contents);
if (process.argv.includes('--check')) {
  if (stale.length) {
    console.error('Asset fingerprints are stale. Run node tools/stamp-assets.mjs.');
    process.exitCode = 1;
  }
} else {
  for (const [path, contents] of stale) writeFileSync(path, contents);
}
