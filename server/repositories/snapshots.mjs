export class Snapshots {
  constructor(db) { this.db = db; }
  async get(key) { return (await this.db.query('SELECT * FROM snapshots WHERE key=$1', [key])).rows[0]; }
  async save(key, body, status = 200) {
    await this.db.query(`INSERT INTO snapshots(key,body,status) VALUES($1,$2,$3)
      ON CONFLICT(key) DO UPDATE SET body=$2,status=$3,fetched_at=now()`, [key, body, status]);
  }
}
