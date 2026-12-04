// Starts a new edition in the database: removes all films, ratings and codes,
// then adds this edition's films and fresh attendee + admin codes.
//
//   node scripts/reset-edition.js scripts/films-icc8.json            (dry run: shows what it would do)
//   node scripts/reset-edition.js scripts/films-icc8.json --confirm  (does it)
//
// Options: --codes 2000 (attendee codes, default 2000) --out backups/icc-8th-edition
// Films get ids 1..N in list order, so posters go in frontend/public/posters/<id>.jpg.
// The new codes are written to <out>/codes.csv and the admin code to
// <out>/ADMIN_CODE.txt (backups/ is gitignored). Uses DATABASE_URL from backend/.env.
// Take a backup first: everything removed here is gone for good.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
require(path.join(__dirname, '../backend/node_modules/dotenv')).config({ path: path.join(__dirname, '../backend/.env') });
const { Client } = require(path.join(__dirname, '../backend/node_modules/pg'));

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'; // same as UsersService
const randomCode = () => Array.from({ length: 6 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
}

(async () => {
  const filmsFile = process.argv[2];
  if (!filmsFile || filmsFile.startsWith('--')) throw new Error('Usage: node scripts/reset-edition.js <films.json> [--confirm]');
  const films = JSON.parse(fs.readFileSync(filmsFile, 'utf8')).map(t => String(t).trim()).filter(Boolean);
  const codeCount = parseInt(arg('--codes', '2000'), 10);
  const outDir = path.resolve(arg('--out', path.join(__dirname, '../backups/icc-8th-edition')));
  const confirm = process.argv.includes('--confirm');

  const codes = new Set();
  while (codes.size < codeCount + 1) codes.add(randomCode());
  const [adminCode, ...attendeeCodes] = [...codes];

  const db = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await db.connect();
  try {
    const before = (await db.query(`SELECT (SELECT count(*) FROM movie)::int movies,
      (SELECT count(*) FROM rating)::int ratings, (SELECT count(*) FROM user_code)::int codes`)).rows[0];
    console.log(`Now in the database: ${before.movies} films, ${before.ratings} ratings, ${before.codes} codes`);
    console.log(`Will replace them with ${films.length} films, ${attendeeCodes.length} attendee codes and 1 admin code:`);
    films.forEach((t, i) => console.log(`  ${String(i + 1).padStart(2)}. ${t}`));
    if (!confirm) {
      console.log('\nDry run: nothing changed. Add --confirm to do it.');
      return;
    }

    await db.query('BEGIN');
    await db.query('TRUNCATE rating, movie, user_code RESTART IDENTITY');
    for (const title of films) {
      await db.query('INSERT INTO movie (title) VALUES ($1)', [title]); // ids 1..N in order
    }
    await db.query(
      `INSERT INTO user_code (code, "isAdmin", "ratedMovies")
       SELECT c, c = $2, '' FROM unnest($1::varchar[]) AS c`,
      [[adminCode, ...attendeeCodes], adminCode],
    );
    await db.query('COMMIT');

    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'codes.csv'), 'number,code\n' + attendeeCodes.map((c, i) => `${i + 1},${c}`).join('\n') + '\n');
    fs.writeFileSync(path.join(outDir, 'ADMIN_CODE.txt'), adminCode + '\n');
    fs.writeFileSync(path.join(outDir, 'films.csv'), 'id,title\n' + films.map((t, i) => `${i + 1},"${t.replace(/"/g, '""')}"`).join('\n') + '\n');

    const after = (await db.query(`SELECT (SELECT count(*) FROM movie)::int movies,
      (SELECT count(*) FROM rating)::int ratings, (SELECT count(*) FROM user_code)::int codes,
      (SELECT count(*) FROM user_code WHERE "isAdmin")::int admins`)).rows[0];
    console.log(`\nDone: ${after.movies} films, ${after.ratings} ratings, ${after.codes} codes (${after.admins} admin).`);
    console.log(`Codes, admin code and film list saved in ${outDir}`);
    console.log('\nNext: the running backend remembers the old film/rating state in memory.');
    console.log('Log in to the admin dashboard with the new admin code and press idle (or restart the backend).');
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await db.end();
  }
})().catch(e => { console.error(e.message); process.exit(1); });
