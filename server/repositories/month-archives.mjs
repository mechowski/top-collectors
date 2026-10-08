import {createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {gzip, gunzip} from 'node:zlib';
import {migrate} from './migrations.mjs';

const compress = promisify(gzip), decompress = promisify(gunzip);
const MiB = 1024 * 1024;
const checksum = value => createHash('sha256').update(value).digest('hex');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// JSONB can reorder object keys. Canonical JSON keeps archive integrity checks
// and the generation stable across PostgreSQL drivers and process restarts.
function serialized(value) {
  const sort = input => Array.isArray(input) ? input.map(sort) : object(input)
    ? Object.fromEntries(Object.keys(input).sort().map(key => [key, sort(input[key])])) : input;
  const normalized = sort(JSON.parse(JSON.stringify(value)));
  return {value: normalized, json: JSON.stringify(normalized)};
}
const canonical = value => serialized(value).json;

function sourceId(value) {
  const source = String(value || '').trim();
  const match = source.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/);
  return match ? match[1] : source;
}

// A changed URL fragment or new weights must not select another closed-month
// archive. Changing either actual spreadsheet does select a different source.
export function sourceIdentity(config = {}) {
  return checksum(canonical([sourceId(config.sheetUrl), sourceId(config.wholesaleSheetUrl)]));
}

export class ArchiveIntegrityError extends Error {
  constructor(message, cause) {
    super(message, cause ? {cause} : undefined);
    this.name = 'ArchiveIntegrityError';
    this.code = 'ARCHIVE_INTEGRITY';
  }
}

function validateKey(sourceKey, month) {
  if (typeof sourceKey !== 'string' || !sourceKey || sourceKey.length > 512) throw new TypeError('Invalid archive source');
  if (typeof month !== 'string' || !/^(20\d{2}|2100)-(0[1-9]|1[0-2])$/.test(month)) throw new TypeError('Invalid archive month');
}

function validateReport({settings, version, result}) {
  if (!object(settings) || typeof version !== 'string' || !version) throw new TypeError('Missing archive settings or version');
  if (!object(result) || !object(result.dashboard) || !Array.isArray(result.errors) || result.errors.length || result.stale
    || !Number.isInteger(result.reportOrders?.version) || result.reportOrders.version < 1) {
    throw new TypeError('Only a successful report can be archived');
  }
}

function validateSnapshots(snapshots) {
  if (!Array.isArray(snapshots)) throw new TypeError('Missing archive source snapshots');
  const keys = new Set();
  for (const entry of snapshots) {
    if (!object(entry) || typeof entry.key !== 'string' || !entry.key || keys.has(entry.key)) throw new TypeError('Invalid or duplicate archive snapshot key');
    keys.add(entry.key);
    if (entry.value && !entry.error) {
      if (!object(entry.value) || typeof entry.value.body !== 'string' || entry.value.stale
        || ![200, 400, 404].includes(entry.value.status ?? 200)) throw new TypeError('Invalid archive snapshot');
    } else if (entry.error && !entry.value) {
      if (!object(entry.error) || ![400, 404].includes(entry.error.status) || typeof entry.error.message !== 'string') {
        throw new TypeError('Only absent source sheets can be archived as errors');
      }
    } else throw new TypeError('Missing archive snapshot value');
  }
}

function validatePayload(archive) {
  validateReport(archive);
  validateSnapshots(archive.snapshots);
}

function generationFor(sourceKey, month, settings, version, resultChecksum, snapshotsChecksum) {
  return checksum(canonical({format: 1, sourceKey, month, settings, version, resultChecksum, snapshotsChecksum}));
}

async function encode(json, limit) {
  const bytes = Buffer.from(json);
  if (bytes.length > limit) throw new RangeError('Archive exceeds the configured size limit');
  return {body: await compress(bytes), checksum: checksum(bytes), bytes: bytes.length};
}

async function decode(body, expectedChecksum, limit) {
  try {
    const bytes = await decompress(Buffer.from(body), {maxOutputLength: limit});
    if (checksum(bytes) !== expectedChecksum) throw new Error('Checksum mismatch');
    return {value: JSON.parse(bytes.toString('utf8')), bytes: bytes.length};
  } catch (error) {
    throw new ArchiveIntegrityError('Monthly archive is damaged or exceeds its configured size limit', error);
  }
}

export class MonthArchives {
  constructor(db, {maxResultBytes = 64 * MiB, maxSnapshotBytes = 384 * MiB} = {}) {
    for (const limit of [maxResultBytes, maxSnapshotBytes]) {
      if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError('Invalid archive size limit');
    }
    this.db = db;
    this.maxResultBytes = maxResultBytes;
    this.maxSnapshotBytes = maxSnapshotBytes;
  }

  async initialize() {
    await migrate(this.db, 'month-archives-v1', `CREATE TABLE IF NOT EXISTS month_archives(
      source_key text NOT NULL,
      month text NOT NULL,
      settings jsonb NOT NULL,
      revision text NOT NULL,
      generation text NOT NULL,
      result bytea NOT NULL,
      result_checksum text NOT NULL,
      snapshots bytea NOT NULL,
      snapshots_checksum text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(source_key,month)
    );`);
  }

  async get(sourceKey, month, {includeSnapshots = true} = {}) {
    validateKey(sourceKey, month);
    const columns = 'source_key,month,settings,revision,generation,result,result_checksum,snapshots_checksum,updated_at' + (includeSnapshots ? ',snapshots' : '');
    const row = (await this.db.query(`SELECT ${columns} FROM month_archives WHERE source_key=$1 AND month=$2`, [sourceKey, month])).rows[0];
    return row ? this.unpack(row, {includeSnapshots}) : undefined;
  }

  async unpack(row, {includeSnapshots = true} = {}) {
    const [result, snapshots] = await Promise.all([
      decode(row.result, row.result_checksum, this.maxResultBytes),
      includeSnapshots ? decode(row.snapshots, row.snapshots_checksum, this.maxSnapshotBytes) : undefined
    ]);
    const archive = {settings: row.settings, version: row.revision, result: result.value, snapshots: snapshots?.value};
    try {
      validateReport(archive);
      if (includeSnapshots) validateSnapshots(archive.snapshots);
      if (generationFor(row.source_key, row.month, archive.settings, archive.version, row.result_checksum, row.snapshots_checksum) !== row.generation) {
        throw new Error('Archive metadata checksum mismatch');
      }
    } catch (error) {
      throw new ArchiveIntegrityError('Monthly archive metadata is damaged', error);
    }
    // A result-only read verifies result+metadata, including the recorded raw
    // checksum, but does not read or verify the raw blob itself. Derived reports
    // and restoration must request the default full read.
    return {...archive, generation: row.generation, updatedAt: new Date(row.updated_at).getTime(), integrity: {
      result: true, snapshots: includeSnapshots
    }, stats: {
      resultBytes: result.bytes, compressedResultBytes: row.result.byteLength,
      ...(includeSnapshots ? {snapshotsBytes: snapshots.bytes, compressedSnapshotsBytes: row.snapshots.byteLength} : {})
    }};
  }

  async save(sourceKey, month, archive, {replace = false} = {}) {
    validateKey(sourceKey, month);
    // Check an existing record before publishing anything. Neither a failed
    // decode nor a failed new compression can overwrite the verified archive.
    const existing = await this.get(sourceKey, month);
    if (existing && !replace) return existing;
    validatePayload(archive);
    const settings = serialized(archive.settings), report = serialized(archive.result), sources = serialized(archive.snapshots);
    const version = archive.version;
    // JSON serialization can invoke toJSON or omit unsupported values. Validate
    // exactly the representation that will be stored before publishing it.
    validatePayload({settings: settings.value, version, result: report.value, snapshots: sources.value});
    const [result, snapshots] = await Promise.all([
      encode(report.json, this.maxResultBytes), encode(sources.json, this.maxSnapshotBytes)
    ]);
    const generation = generationFor(sourceKey, month, settings.value, version, result.checksum, snapshots.checksum);
    const conflict = replace ? `DO UPDATE SET settings=EXCLUDED.settings,revision=EXCLUDED.revision,
      generation=EXCLUDED.generation,result=EXCLUDED.result,result_checksum=EXCLUDED.result_checksum,
      snapshots=EXCLUDED.snapshots,snapshots_checksum=EXCLUDED.snapshots_checksum,updated_at=now()` : 'DO NOTHING';
    // Both compressed blobs and their metadata become visible in one atomic
    // statement. Concurrent first writers cannot create a mixed generation.
    const row = (await this.db.query(`INSERT INTO month_archives
      (source_key,month,settings,revision,generation,result,result_checksum,snapshots,snapshots_checksum)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(source_key,month) ${conflict} RETURNING *`,
    [sourceKey, month, settings.json, version, generation, result.body, result.checksum, snapshots.body, snapshots.checksum])).rows[0];
    return row ? this.unpack(row) : this.get(sourceKey, month);
  }
}
