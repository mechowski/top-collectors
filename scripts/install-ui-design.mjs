import {spawnSync} from 'node:child_process';
import {access, cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const {uiDesign: source} = JSON.parse(await readFile(join(projectRoot, '.agents/tool-sources.json'), 'utf8'));
const expectedMarker = {schemaVersion: 1, ...source};
const markerName = '.top-collectors-ui-design.json';
const expectedSkills = ['accessibility-compliance', 'design-system-patterns', 'interaction-design', 'mobile-android-design', 'mobile-ios-design', 'react-native-design', 'responsive-design', 'visual-design-foundations', 'web-component-design'];
let cacheRoot = join(projectRoot, '.agents/ui-design-cache');
let checkOnly = false, prepareOnly = false;
for (let i = 2; i < process.argv.length; i++) {
  const argument = process.argv[i];
  if (argument === '--cache') {
    const directory = process.argv[i + 1];
    if (!directory || directory.startsWith('--')) throw new Error('--cache requires a directory.');
    cacheRoot = resolve(process.argv[++i]);
  } else if (argument === '--check') checkOnly = true;
  else if (argument === '--prepare-only') prepareOnly = true;
  else if (argument === '--help') {
    console.log('Usage: node scripts/install-ui-design.mjs [--cache DIRECTORY] [--check | --prepare-only]');
    console.log('Installs the pinned ready-made UI Design plugin. --check verifies the installed plugin; --prepare-only downloads the catalog without activating it.');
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
async function verifyCatalog() {
  const marker = JSON.parse(await readFile(join(cacheRoot, markerName), 'utf8'));
  if (JSON.stringify(marker) !== JSON.stringify(expectedMarker)) throw new Error('The existing catalog uses a different source. Choose another --cache directory.');
  const catalog = JSON.parse(await readFile(join(cacheRoot, '.agents/plugins/marketplace.json'), 'utf8'));
  const entry = catalog.plugins?.find(plugin => plugin.name === 'ui-design');
  if (catalog.name !== source.marketplace || entry?.source?.source !== 'local' || entry.source.path !== './plugins/ui-design') throw new Error('Invalid UI Design catalog.');
  const pluginRoot = join(cacheRoot, 'plugins/ui-design');
  const manifest = JSON.parse(await readFile(join(pluginRoot, '.codex-plugin/plugin.json'), 'utf8'));
  if (manifest.name !== 'ui-design' || manifest.version !== source.version || manifest.skills !== './skills/' || manifest.license !== 'MIT') throw new Error('Unexpected UI Design plugin metadata.');
  const skills = (await readdir(join(pluginRoot, 'skills'), {withFileTypes: true})).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  if (JSON.stringify(skills) !== JSON.stringify(expectedSkills)) throw new Error('The UI Design skills are incomplete.');
  for (const name of skills) {
    await access(join(pluginRoot, 'skills', name, 'SKILL.md'));
    const references = await readdir(join(pluginRoot, 'skills', name, 'references'));
    if (!references.some(file => file.endsWith('.md'))) throw new Error(`${name}: reference files are missing.`);
  }
  const license = await readFile(join(pluginRoot, 'LICENSE'), 'utf8');
  if (!license.includes('MIT License') || !license.includes('Copyright (c) 2024 Seth Hobson')) throw new Error('The original MIT license is missing.');
}
async function prepareCatalog() {
  if (await exists(cacheRoot)) {
    if ((await lstat(cacheRoot)).isSymbolicLink()) throw new Error('The catalog directory must not be a symlink.');
    if (!await exists(join(cacheRoot, markerName))) throw new Error('The existing catalog directory has no source marker; it was preserved. Choose another --cache directory.');
    await verifyCatalog();
    return;
  }
  const temporary = await mkdtemp(join(tmpdir(), 'top-collectors-ui-design-'));
  let createdCache = false;
  try {
    const upstream = join(temporary, 'upstream');
    await mkdir(upstream);
    run('git', ['init', '--quiet'], upstream);
    run('git', ['remote', 'add', 'origin', source.repository], upstream);
    run('git', ['fetch', '--quiet', '--depth=1', 'origin', source.commit], upstream);
    run('git', ['checkout', '--quiet', '--detach', 'FETCH_HEAD'], upstream);
    if (run('git', ['rev-parse', 'HEAD'], upstream).trim() !== source.commit) throw new Error('The downloaded source does not match the pinned commit.');
    const originalRoot = join(upstream, source.path);
    const originalManifest = JSON.parse(await readFile(join(originalRoot, '.claude-plugin/plugin.json'), 'utf8'));
    if (originalManifest.name !== 'ui-design' || originalManifest.version !== source.version || originalManifest.license !== 'MIT') throw new Error('Unexpected upstream UI Design version or license.');
    await mkdir(dirname(cacheRoot), {recursive: true});
    await mkdir(cacheRoot);
    createdCache = true;
    const pluginRoot = join(cacheRoot, 'plugins/ui-design');
    await cp(originalRoot, pluginRoot, {recursive: true, force: false, errorOnExist: true});
    await cp(join(upstream, 'LICENSE'), join(pluginRoot, 'LICENSE'), {force: false, errorOnExist: true});
    const catalog = {
      name: source.marketplace,
      interface: {displayName: 'UI Design — ready skills'},
      plugins: [{name: 'ui-design', source: {source: 'local', path: './plugins/ui-design'}, policy: {installation: 'AVAILABLE', authentication: 'ON_USE'}, category: 'Developer Tools'}]
    };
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
  const result = JSON.parse(run('codex', ['plugin', 'list', '--marketplace', source.marketplace, '--json']));
  const plugin = result.installed.find(item => item.name === 'ui-design' && item.marketplaceName === source.marketplace);
  if (!plugin?.installed || !plugin.enabled || plugin.version !== source.version) throw new Error(`ui-design ${source.version} is not installed and enabled.`);
  console.log(`ui-design ${source.version}: installed and enabled. Start a new Codex session to load its nine skills.`);
}

if (checkOnly) verifyInstallation();
else {
  if (!prepareOnly) run('codex', ['plugin', 'add', '--help']);
  await prepareCatalog();
  if (prepareOnly) console.log('UI Design catalog prepared: ' + cacheRoot);
  else {
    run('codex', ['plugin', 'marketplace', 'add', cacheRoot, '--json']);
    run('codex', ['plugin', 'add', `ui-design@${source.marketplace}`, '--json']);
    verifyInstallation();
  }
}
