// Jednokratni uvoz strojeva i alata u tablicu oprema (kartica Strojevi i alat) iz pripremljene JSON datoteke.
// Podaci NISU u repozitoriju: JSON se priprema izvan njega (razvrstani Excel "Kataloški brojevi" + ISO popisi opreme).
//   node uvoz-oprema.js <putanja.json>            → samo pregled (ništa se ne upisuje)
//   node uvoz-oprema.js <putanja.json> --upisi    → upis u bazu (jedna transakcija)
// Oblik JSON-a: [{ inv, vrsta: "stroj"|"alat", status?, podaci: { naziv, skupina, … } }]. Stavka čiji inventarni broj već postoji preskače se
// (uvoz se smije ponoviti), a svaka upisana dobiva događaj "uvoz" u povijesti.
require("dotenv").config({ quiet: true });
const fs = require("fs");
const { Pool } = require("pg");
const L = require("./oprema-logika");
const { pripremiTablice, SQL } = require("./oprema");

const datoteka = process.argv[2];
const upisi = process.argv.includes("--upisi");
if (!datoteka || !fs.existsSync(datoteka)) { console.error("Navedite putanju do JSON datoteke."); process.exit(1); }

(async () => {
  const ulaz = JSON.parse(fs.readFileSync(datoteka, "utf8"));
  if (!Array.isArray(ulaz)) throw new Error("JSON mora biti popis stavki.");
  const ispravne = [];
  const greske = [];
  const kljucevi = new Set();
  ulaz.forEach((x, i) => {
    const v = L.provjeriStavku(x);
    if (v.greska) return greske.push(`#${i + 1} (${x?.inv}): ${v.greska}`);
    const k = L.kljucInv(v.stavka.inv);
    if (kljucevi.has(k)) return greske.push(`#${i + 1} (${v.stavka.inv}): inventarni broj ponovljen u datoteci`);
    kljucevi.add(k);
    ispravne.push(v.stavka);
  });
  const po = (f) => ispravne.reduce((m, s) => { m[f(s)] = (m[f(s)] || 0) + 1; return m; }, {});
  console.log(`U datoteci: ${ulaz.length}, ispravnih: ${ispravne.length}, s greškom: ${greske.length}`);
  console.log("Po vrsti:", po((s) => s.vrsta));
  console.log("Po statusu:", po((s) => s.status));
  greske.forEach((g) => console.log("  GREŠKA", g));
  if (greske.length) { console.error("Ispravite greške prije uvoza."); process.exit(1); }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL?.includes("supabase") ? { rejectUnauthorized: false } : undefined });
  const client = await pool.connect();
  try {
    if (upisi) await pripremiTablice(client);
    const postoji = upisi || (await client.query("SELECT to_regclass('public.oprema') AS t")).rows[0]?.t
      ? new Set((await client.query("SELECT inv_kljuc FROM oprema")).rows.map((r) => r.inv_kljuc))
      : new Set();
    const nove = ispravne.filter((s) => !postoji.has(L.kljucInv(s.inv)));
    console.log(`Već u bazi (preskače se): ${ispravne.length - nove.length}, za upis: ${nove.length}`);
    if (!upisi) { console.log("Samo pregled — ništa nije upisano. Za upis dodajte --upisi."); return; }
    await client.query("BEGIN");
    for (const s of nove) {
      const id = `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      await client.query(SQL.unos, [id, s.inv, L.kljucInv(s.inv), s.vrsta, s.status, JSON.stringify(s.podaci), "uvoz"]);
      await client.query(SQL.dogadaj, [`od-${id.slice(3)}`, id, "uvoz", "Uvezeno iz Excela Kataloški brojevi", "{}", null, "uvoz"]);
    }
    await client.query("COMMIT");
    console.log(`Upisano: ${nove.length}`);
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
})().catch((e) => { console.error("Greška:", e.message); process.exit(1); });
