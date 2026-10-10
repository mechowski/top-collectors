import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {access, cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const sources = JSON.parse(await readFile(join(projectRoot, '.agents/tool-sources.json'), 'utf8'));
const packages = Object.entries(sources.plugins.packages);
const expectedMarker = {schemaVersion: 1, ...sources.plugins};
const markerName = '.top-collectors-tools.json';
let cacheRoot = join(projectRoot, '.agents/plugin-cache');
let checkOnly = false, prepareOnly = false;
for (let i = 2; i < process.argv.length; i++) {
  const argument = process.argv[i];
  if (argument === '--cache') {
    const directory = process.argv[i + 1];
    if (!directory || directory.startsWith('--')) throw new Error('--cache requires a directory.');
    cacheRoot = resolve(process.argv[++i]);
  }
  else if (argument === '--check') checkOnly = true;
  else if (argument === '--prepare-only') prepareOnly = true;
  else if (argument === '--help') {
    console.log('Usage: node scripts/install-codex-tools.mjs [--cache DIRECTORY] [--check | --prepare-only]');
    console.log('Installs the pinned ready-made plugins. --check verifies an existing installation; --prepare-only downloads the catalog without activating plugins.');
    process.exit(0);
  } else throw new Error('Unknown or incomplete option: ' + argument);
}
if (checkOnly && prepareOnly) throw new Error('Choose either --check or --prepare-only.');

function run(command, args, cwd = projectRoot) {
  const result = spawnSync(command, args, {cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024});
  if (result.error) throw new Error(`${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} failed (${result.status}): ${(result.stderr || '').trim()}`);
  return result.stdout;
}
async function exists(path) {
  try { await access(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
async function verifyFrontend() {
  for (const [name, expected] of Object.entries(sources.frontendDesign.files)) {
    const bytes = await readFile(join(projectRoot, '.agents/skills/frontend-design', name));
    if (createHash('sha256').update(bytes).digest('hex') !== expected) {
      throw new Error(`frontend-design/${name} differs from the pinned source; the file was preserved.`);
    }
  }
  console.log('frontend-design: source and license verified.');
}
async function verifyCatalog() {
  const marker = JSON.parse(await readFile(join(cacheRoot, markerName), 'utf8'));
  if (JSON.stringify(marker) !== JSON.stringify(expectedMarker)) throw new Error('The existing catalog uses a different source. Choose another --cache directory.');
  const catalog = JSON.parse(await readFile(join(cacheRoot, '.agents/plugins/marketplace.json'), 'utf8'));
  if (catalog.name !== sources.plugins.marketplace) throw new Error('Unexpected marketplace name.');
  for (const [name, version] of packages) {
    const manifest = JSON.parse(await readFile(join(cacheRoot, 'plugins', name, '.codex-plugin/plugin.json'), 'utf8'));
    if (manifest.name !== name || manifest.version !== version) throw new Error(`Unexpected ${name} package version.`);
    const entry = catalog.plugins.find(plugin => plugin.name === name);
    if (entry?.source?.source !== 'local' || entry.source.path !== './plugins/' + name) throw new Error(`Invalid catalog entry for ${name}.`);
  }
}
async function prepareCatalog() {
  if (await exists(cacheRoot)) {
    if ((await lstat(cacheRoot)).isSymbolicLink()) throw new Error('The catalog directory must not be a symlink.');
    if (!await exists(join(cacheRoot, markerName))) throw new Error('The existing catalog directory has no source marker; it was preserved. Choose another --cache directory.');
    await verifyCatalog();
    return;
  }
  const temporary = await mkdtemp(join(tmpdir(), 'top-collectors-codex-tools-'));
  let createdCache = false;
  try {
    const upstream = join(temporary, 'upstream');
    await mkdir(upstream);
    run('git', ['init', '--quiet'], upstream);
    run('git', ['remote', 'add', 'origin', sources.plugins.repository], upstream);
    run('git', ['fetch', '--quiet', '--depth=1', 'origin', sources.plugins.commit], upstream);
    run('git', ['checkout', '--quiet', '--detach', 'FETCH_HEAD'], upstream);
    if (run('git', ['rev-parse', 'HEAD'], upstream).trim() !== sources.plugins.commit) throw new Error('The downloaded source does not match the pinned commit.');
    const catalog = JSON.parse(await readFile(join(upstream, '.agents/plugins/marketplace.json'), 'utf8'));
    catalog.name = sources.plugins.marketplace;
    catalog.interface = {displayName: 'Top Collectors — ready plugins'};
    catalog.plugins = catalog.plugins.filter(plugin => Object.hasOwn(sources.plugins.packages, plugin.name));
    await mkdir(dirname(cacheRoot), {recursive: true});
    await mkdir(cacheRoot);
    createdCache = true;
    for (const [name] of packages) await cp(join(upstream, 'plugins', name), join(cacheRoot, 'plugins', name), {recursive: true, force: false, errorOnExist: true});
    const catalogPath = join(cacheRoot, '.agents/plugins/marketplace.json');
    await mkdir(dirname(catalogPath), {recursive: true});
    await writeFile(catalogPath, JSON.stringify(catalog, null, 2) + '\n');
    await writeFile(join(cacheRoot, markerName), JSON.stringify(expectedMarker, null, 2) + '\n');
    await verifyCatalog();
  } catch (error) {
    if (createdCache) await rm(cacheRoot, {recursive: true, force: true});
    throw error;
  } finally {
    await rm(temporary, {recursive: true, force: true});
  }
}
function verifyInstallation() {
  const result = JSON.parse(run('codex', ['plugin', 'list', '--marketplace', sources.plugins.marketplace, '--json']));
  for (const [name, version] of packages) {
    const plugin = result.installed.find(item => item.name === name && item.marketplaceName === sources.plugins.marketplace);
    if (!plugin?.installed || !plugin.enabled || plugin.version !== version) throw new Error(`${name} ${version} is not installed and enabled.`);
    console.log(`${name} ${version}: installed and enabled.`);
  }
  console.log('Start a new Codex session to load these tools. GitHub account authorization is a separate step.');
}

await verifyFrontend();
if (checkOnly) verifyInstallation();
else {
  if (!prepareOnly) run('codex', ['plugin', 'add', '--help']);
  await prepareCatalog();
  if (prepareOnly) console.log('Catalog prepared: ' + cacheRoot);
  else {
    run('codex', ['plugin', 'marketplace', 'add', cacheRoot, '--json']);
    for (const [name] of packages) run('codex', ['plugin', 'add', `${name}@${sources.plugins.marketplace}`, '--json']);
    verifyInstallation();
  }
}
