import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {MonthArchives, ArchiveIntegrityError, sourceIdentity} from '../../server/repositories/month-archives.mjs';

const pg = new PGlite();
let failPublish = false, lastQuery;
const db = {
  async query(sql, args) {
    lastQuery = sql;
    if (failPublish && sql.startsWith('INSERT INTO month_archives')) throw Error('simulated archive publication failure');
    return !args && sql.split(';').filter(value => value.trim()).length > 1 ? (await pg.exec(sql)).at(-1) : pg.query(sql, args);
  },
  async connect() { return {...this, release() {}}; }
};
const config = {sheetUrl: 'https://docs.google.com/spreadsheets/d/im-table/edit#gid=1', wholesaleSheetUrl: 'https://docs.google.com/spreadsheets/d/opt-table/edit?gid=2'};
const source = sourceIdentity(config), month = '2026-09';
const snapshots = [
  {key: JSON.stringify([config.sheetUrl, '01.09.2026', '', 2026]), value: {body: 'Код,ФИО,Статус\n00017,Иван,Собран\n00017,Иван,Собран\nАБ-18,Иван,Собран\n'.repeat(100), status: 200, fetched_at: '2026-10-01T00:00:00.000Z'}},
  {key: JSON.stringify([config.sheetUrl, '02.09.2026', '', 2026]), error: {status: 404, message: 'Лист отсутствует'}},
  {key: JSON.stringify([config.sheetUrl, '03.09.2026', '', 2026]), value: {body: 'Лист отсутствует', status: 400}},
  {key: JSON.stringify([config.wholesaleSheetUrl, 'Путевой лист Сентябрь', '', 2026]), value: {body: 'ФИО,Дата\nИван,01.09.2026'}}
];
const payload = score => ({
  settings: {config, weights: {multipliers: {кофе: score}}}, version: 'calculation-v4:' + score,
  result: {dashboard: {summary: {month: [{name: 'Иван', total: score}]}}, errors: [], reportOrders: {version: 4, periods: {month: {main: {total: 2, ids: ['00017', 'АБ-18']}}}}},
  snapshots
});
const repo = new MonthArchives(db);

try {
  await repo.initialize();
  await repo.initialize();
  assert.equal(await repo.get(source, month), undefined);
  assert.equal(sourceIdentity({...config, sheetUrl: config.sheetUrl.replace('#gid=1', '?gid=999#gid=555'), weights: {anything: true}}), source, 'URL fragments and weights do not change source identity');
  assert.notEqual(sourceIdentity({...config, wholesaleSheetUrl: 'https://docs.google.com/spreadsheets/d/new-table/edit'}), source);
  assert.equal(sourceIdentity({sheetUrl: ' im '}), sourceIdentity({sheetUrl: 'im'}));

  const initial = await repo.save(source, month, payload(1250));
  assert.deepEqual(initial.result, payload(1250).result);
  assert.deepEqual(initial.snapshots, snapshots, 'Unicode, exact order IDs, absent sheets and reader metadata survive compression');
  assert(initial.stats.compressedSnapshotsBytes < initial.stats.snapshotsBytes / 2);
  assert(initial.updatedAt > 0);
  const cold = await new MonthArchives(db).get(source, month);
  assert.deepEqual(cold, initial, 'restart reads the durable archive');
  const resultOnly = await repo.get(source, month, {includeSnapshots: false});
  assert.deepEqual(resultOnly.result, initial.result);
  assert.equal(resultOnly.snapshots, undefined);
  assert.deepEqual(resultOnly.integrity, {result: true, snapshots: false});
  assert.equal(resultOnly.stats.snapshotsBytes, undefined);
  assert(!lastQuery.split(' FROM ')[0].split('SELECT ')[1].split(',').includes('snapshots'), 'result-only SELECT does not fetch the compressed raw blob');
  assert(!lastQuery.includes('SELECT *'), 'result-only SELECT reads explicit columns');
  const changedWeights = await repo.save(source, month, payload(980));
  assert.deepEqual(changedWeights, initial, 'closed-month archive remains frozen without explicit replacement');
  assert.equal((await pg.query('SELECT count(*)::int AS count FROM month_archives')).rows[0].count, 1);

  const refreshed = await repo.save(source, month, payload(980), {replace: true});
  assert.notEqual(refreshed.generation, initial.generation);
  assert.equal(refreshed.result.dashboard.summary.month[0].total, 980);
  assert.deepEqual(refreshed.snapshots, snapshots);
  const reordered = payload(980);
  reordered.settings = {weights: reordered.settings.weights, config: {wholesaleSheetUrl: config.wholesaleSheetUrl, sheetUrl: config.sheetUrl}};
  assert.equal((await repo.save(source, month, reordered, {replace: true})).generation, refreshed.generation, 'JSONB/object key ordering does not change generation');

  failPublish = true;
  await assert.rejects(repo.save(source, month, payload(999), {replace: true}), /simulated archive publication failure/);
  failPublish = false;
  assert.equal((await repo.get(source, month)).generation, refreshed.generation);
  const invalid = payload(999); invalid.result.errors.push('offline');
  await assert.rejects(repo.save(source, month, invalid, {replace: true}), /successful report/);
  const stale = payload(999); stale.result.stale = true;
  await assert.rejects(repo.save(source, month, stale, {replace: true}), /successful report/);
  const unreadable = payload(999); unreadable.snapshots = [{key: 'source', error: {status: 503, message: 'offline'}}];
  await assert.rejects(repo.save(source, month, unreadable, {replace: true}), /absent source sheets/);
  const circular = payload(999); circular.result.loop = circular.result;
  await assert.rejects(repo.save(source, month, circular, {replace: true}), /circular/i);
  const badSerialization = payload(999); badSerialization.result.toJSON = () => ({errors: []});
  await assert.rejects(repo.save(source, month, badSerialization, {replace: true}), /successful report/);
  assert.equal((await repo.get(source, month)).generation, refreshed.generation, 'validation/encoding/publication failures retain the old generation');

  const limited = new MonthArchives(db, {maxResultBytes: 32, maxSnapshotBytes: 32});
  await assert.rejects(limited.get(source, month), ArchiveIntegrityError, 'bounded gunzip rejects expansion above the configured budget');
  const rawLimited = new MonthArchives(db, {maxSnapshotBytes: 32});
  assert.deepEqual((await rawLimited.get(source, month, {includeSnapshots: false})).result, refreshed.result, 'result-only reads do not decompress snapshots');
  await assert.rejects(limited.save(source, '2026-08', payload(1)), /size limit/);
  assert.equal(await repo.get(source, '2026-08'), undefined);

  const savedRow = (await pg.query('SELECT * FROM month_archives WHERE source_key=$1 AND month=$2', [source, month])).rows[0];
  await pg.query('UPDATE month_archives SET result_checksum=$1 WHERE source_key=$2 AND month=$3', ['0'.repeat(64), source, month]);
  await assert.rejects(repo.get(source, month), ArchiveIntegrityError);
  await assert.rejects(repo.save(source, month, payload(1), {replace: true}), ArchiveIntegrityError, 'damaged existing archive is preserved for diagnosis');
  assert.equal((await pg.query('SELECT result_checksum FROM month_archives')).rows[0].result_checksum, '0'.repeat(64));
  await pg.query('UPDATE month_archives SET result_checksum=$1 WHERE source_key=$2 AND month=$3', [savedRow.result_checksum, source, month]);
  await pg.query('UPDATE month_archives SET settings=$1 WHERE source_key=$2 AND month=$3', [JSON.stringify({config, weights: {tampered: true}}), source, month]);
  await assert.rejects(repo.get(source, month), /metadata is damaged/);
  await pg.query('UPDATE month_archives SET settings=$1 WHERE source_key=$2 AND month=$3', [JSON.stringify(savedRow.settings), source, month]);
  await pg.query('UPDATE month_archives SET snapshots=$1 WHERE source_key=$2 AND month=$3', [Buffer.from(savedRow.snapshots).subarray(0, 12), source, month]);
  const partialDamagedRaw = await repo.get(source, month, {includeSnapshots: false});
  assert.deepEqual(partialDamagedRaw.result, refreshed.result, 'verified result remains readable independently of damaged raw blob');
  assert.equal(partialDamagedRaw.integrity.snapshots, false, 'result-only reads never claim raw integrity verification');
  await assert.rejects(repo.get(source, month), ArchiveIntegrityError, 'truncated compressed source is detected');
  await pg.query('UPDATE month_archives SET snapshots=$1 WHERE source_key=$2 AND month=$3', [savedRow.snapshots, source, month]);
  assert.equal((await repo.get(source, month)).generation, refreshed.generation);

  const concurrent = await Promise.all([repo.save(source, '2026-07', payload(11)), repo.save(source, '2026-07', payload(22))]);
  assert.equal(concurrent[0].generation, concurrent[1].generation, 'concurrent initial publication freezes one coherent generation');
  assert.equal(concurrent[0].version, 'calculation-v4:' + concurrent[0].result.dashboard.summary.month[0].total);
  const noVersion = payload(1); delete noVersion.result.reportOrders;
  await assert.rejects(repo.save(source, '2026-06', noVersion), /successful report/);
  await assert.rejects(repo.get(source, '2026-13'), /Invalid archive month/);
} finally {
  await pg.close();
}

console.log('PASS: compressed monthly archives, frozen generations, exact source preservation, atomic publication, corruption detection and bounded decompression');
