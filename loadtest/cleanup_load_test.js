// Removes what event_load_test.py leaves in the database:
//   node loadtest/cleanup_load_test.js <filmIds comma-separated> [codesFile]
// - deletes the LOADTEST films and their ratings (only films titled "LOADTEST ...")
// - clears issuedAt/claimedAt on the codes the test logged in with
// Run from the repo root; uses DATABASE_URL from backend/.env.
const path = require('path');
const fs = require('fs');
require(path.join(__dirname, '../backend/node_modules/dotenv')).config({ path: path.join(__dirname, '../backend/.env') });
const { Client } = require(path.join(__dirname, '../backend/node_modules/pg'));

(async () => {
  const ids = (process.argv[2] || '').split(',').map(Number).filter(Boolean);
  const codesFile = process.argv[3];
  const db = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await db.connect();
  try {
    await db.query('BEGIN');
    const films = (await db.query(`SELECT id FROM movie WHERE id = ANY($1) AND title LIKE 'LOADTEST %'`, [ids])).rows.map(r => r.id);
    const r = await db.query('DELETE FROM rating WHERE "movieId" = ANY($1)', [films]);
    const m = await db.query('DELETE FROM movie WHERE id = ANY($1)', [films]);
    let c = { rowCount: 0 };
    if (codesFile) {
      const codes = fs.readFileSync(codesFile, 'utf8').split(/\s+/).filter(Boolean);
      c = await db.query('UPDATE user_code SET "issuedAt" = NULL, "claimedAt" = NULL WHERE code = ANY($1)', [codes]);
    }
    await db.query('COMMIT');
    console.log(`deleted ${m.rowCount} test films, ${r.rowCount} test ratings; reset ${c.rowCount} codes`);
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    await db.end();
  }
})().catch(e => { console.error(e.message); process.exit(1); });
