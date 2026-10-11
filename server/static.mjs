import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

export class StaticAssets {
  files = new Map();
  async get(filename) {
    if (!this.files.has(filename)) this.files.set(filename, this.load(filename).catch(error => {this.files.delete(filename); throw error;}));
    return this.files.get(filename);
  }
  async load(filename) {
    let file;
    const binary=filename.endsWith('.woff2');
    try { file = await readFile(new URL('../public/'+filename, import.meta.url), binary?undefined:'utf8'); }
    catch (error) { if (error.code === 'ENOENT') throw Object.assign(Error('Файл не найден'), {status:404}); throw error; }
    if (filename === 'js/app.js') file = file.replace(/loadConfig\(\);\s*loadWeightSettings\(\);\s*updateWeightButtonVisibility\(\);\s*renderCachedDashboard\(loadDashboardData\(\)\);\s*startTimer\(\);\s*loadAll\(\);\s*$/, '');
    if (filename === 'index.html') file = file.replace('<script src="js/portal.js">', '<script src="js/local-client.js"></script><script src="js/portal.js">');
    const type = binary ? 'font/woff2' : filename.endsWith('.html') ? 'text/html; charset=utf-8' : filename.endsWith('.css') ? 'text/css; charset=utf-8' : filename.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript; charset=utf-8';
    return {file, type, etag:'"'+createHash('sha256').update(file).digest('hex')+'"'};
  }
}
