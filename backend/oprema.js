// Strojevi i alat (modul "oprema", kartice Strojevi i Alati): registar s inventarnim brojem, statusom (ispravan / prijavljen kvar / interni servis /
// vanjski servis / rashodovan), zaduženjem (radnik i/ili mjesto) i poviješću promjena.
//  • podaci su u vlastitim tablicama (oprema, oprema_dogadaji), ne u app_data: više ljudi uređuje, a zastarjeli preglednik ne smije prepisati tuđe —
//    svaka izmjena nosi verziju retka i odbija se (409) ako ju je netko u međuvremenu promijenio
//  • pravo: modul "oprema"; čitanje = pristup kartici (strojevi / alati), izmjena = izmjene te kartice
//  • logika provjere je u oprema-logika.js; jednokratni uvoz iz Excela radi uvoz-oprema.js
const L = require("./oprema-logika");

const KARTICA = { stroj: "strojevi", alat: "alati" };
const STUPCI = "id, inv, vrsta, status, podaci, verzija, izmijenjeno";
const SQL = {
  popis: `SELECT ${STUPCI} FROM oprema ORDER BY inv_kljuc`,
  jedan: `SELECT ${STUPCI} FROM oprema WHERE id = $1 FOR UPDATE`,
  poKljucu: "SELECT id FROM oprema WHERE inv_kljuc = $1",
  invovi: "SELECT inv FROM oprema",
  unos: `INSERT INTO oprema (id, inv, inv_kljuc, vrsta, status, podaci, kreirao, izmijenio) VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING ${STUPCI}`,
  izmjena: `UPDATE oprema SET inv = $2, inv_kljuc = $3, vrsta = $4, status = $5, podaci = $6, verzija = verzija + 1, izmijenjeno = now(), izmijenio = $7 WHERE id = $1 AND verzija = $8 RETURNING ${STUPCI}`,
  dogadaj: "INSERT INTO oprema_dogadaji (id, oprema_id, vrsta, opis, podaci, korisnik_id, korisnik) VALUES ($1, $2, $3, $4, $5, $6, $7)",
  dogadaji: "SELECT id, vrijeme, vrsta, opis, podaci, korisnik FROM oprema_dogadaji WHERE oprema_id = $1 ORDER BY vrijeme DESC LIMIT 300",
};
const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const noviId = (p) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const javno = (r) => ({ id: r.id, inv: r.inv, vrsta: r.vrsta, status: r.status, podaci: r.podaci || {}, verzija: Number(r.verzija), izmijenjeno: r.izmijenjeno });

// Tablice (i za uvoz-oprema.js). CREATE … IF NOT EXISTS, RLS uključen i bez prava za anon/authenticated (Supabase REST ih ne vidi).
async function pripremiTablice(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS oprema (
    id text PRIMARY KEY, inv text NOT NULL, inv_kljuc text NOT NULL, vrsta text NOT NULL, status text NOT NULL DEFAULT 'ispravan',
    podaci jsonb NOT NULL DEFAULT '{}'::jsonb, verzija integer NOT NULL DEFAULT 1,
    kreirano timestamptz NOT NULL DEFAULT now(), kreirao text NOT NULL DEFAULT '', izmijenjeno timestamptz NOT NULL DEFAULT now(), izmijenio text NOT NULL DEFAULT '')`);
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_oprema_inv ON oprema (inv_kljuc)");
  await pool.query(`CREATE TABLE IF NOT EXISTS oprema_dogadaji (
    id text PRIMARY KEY, oprema_id text NOT NULL, vrijeme timestamptz NOT NULL DEFAULT now(), vrsta text NOT NULL, opis text NOT NULL DEFAULT '',
    podaci jsonb NOT NULL DEFAULT '{}'::jsonb, korisnik_id text, korisnik text NOT NULL DEFAULT '')`);
  await pool.query("CREATE INDEX IF NOT EXISTS idx_oprema_dogadaji ON oprema_dogadaji (oprema_id, vrijeme DESC)");
  for (const t of ["oprema", "oprema_dogadaji"]) {
    await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
    await pool.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${t} FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${t} FROM authenticated; END IF; END $$`);
  }
}

function registrirajOpremu(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, ucitajKljuc } = d;

  const pripremi = async () => {
    try { await pripremiTablice(pool); } catch (e) { console.error("Greška kod pripreme tablica strojeva i alata:", e); }
  };

  const prava = (pozicija) => {
    const imaModul = (pozicija?.moduli || []).includes("oprema");
    const kartica = (vrsta) => {
      if (!imaModul) return { pristup: false, izmjene: false };
      const dz = dozvolaZaKarticu(pozicija, "oprema", KARTICA[vrsta]);
      return { pristup: dz.pristup, izmjene: dz.pristup && dz.izmjene };
    };
    return { stroj: kartica("stroj"), alat: kartica("alat") };
  };
  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      if (/duplicate key|unique/i.test(String(e.message))) return res.status(409).json({ error: "Taj inventarni broj već postoji." });
      console.error("Greška strojeva i alata:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  const korisnikIme = async (id) => {
    const z = ((await ucitajKljuc("zaposlenici")) || []).find((x) => x.id === id);
    return z ? `${z.ime} ${z.prezime}`.trim() : "";
  };
  const uTransakciji = async (fn) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await fn(client);
      await client.query("COMMIT");
      return r;
    } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; } finally { client.release(); }
  };
  const upisiDogadaje = async (client, opremaId, dogadaji, korisnikId, korisnik) => {
    for (const x of dogadaji) await client.query(SQL.dogadaj, [noviId("od"), opremaId, x.vrsta, x.opis, JSON.stringify(x.podaci || {}), korisnikId || null, korisnik || ""]);
  };
  // Novo zaduženi radnik mora biti aktivan (bivši radnik smije ostati na staroj stavci, ali se ne može novo zadužiti; ni račun stanice).
  const provjeriRadnika = async (staroId, novoId) => {
    if (!novoId || novoId === staroId) return;
    const z = ((await ucitajKljuc("zaposlenici")) || []).find((x) => x.id === novoId);
    if (!z) throw greska(400, "Zaduženi radnik nije pronađen.");
    if (!L.mozeSeZaduziti(z, new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" }))) throw greska(400, `${z.ime} ${z.prezime} nije aktivan radnik — ne može se zadužiti.`);
  };

  app.get("/api/oprema", autentikacija, obradi(async (req, res) => {
    const p = prava(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    if (!p.stroj.pristup && !p.alat.pristup) return res.status(403).json({ error: "Vaša pozicija nema pristup strojevima i alatu." });
    const r = await pool.query(SQL.popis);
    res.json({ stavke: r.rows.filter((x) => p[x.vrsta]?.pristup).map(javno), prava: p });
  }));

  app.get("/api/oprema/sljedeci-broj", autentikacija, obradi(async (req, res) => {
    const p = prava(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    if (!p.stroj.izmjene && !p.alat.izmjene) return res.status(403).json({ error: "Vaša pozicija ne može dodavati strojeve ni alat." });
    const r = await pool.query(SQL.invovi);
    res.json({ inv: L.sljedeciBroj(r.rows.map((x) => x.inv)) });
  }));

  app.get("/api/oprema/:id/povijest", autentikacija, obradi(async (req, res) => {
    const p = prava(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    const s = (await pool.query(`SELECT ${STUPCI} FROM oprema WHERE id = $1`, [String(req.params.id)])).rows[0];
    if (!s || !p[s.vrsta]?.pristup) return res.status(404).json({ error: "Stavka nije pronađena." });
    const r = await pool.query(SQL.dogadaji, [s.id]);
    res.json({ dogadaji: r.rows.map((x) => ({ id: x.id, vrijeme: x.vrijeme, vrsta: x.vrsta, opis: x.opis, podaci: x.podaci || {}, korisnik: x.korisnik || "" })) });
  }));

  app.post("/api/oprema", autentikacija, obradi(async (req, res) => {
    const p = prava(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    const v = L.provjeriStavku(req.body);
    if (v.greska) return res.status(400).json({ error: v.greska });
    if (!p[v.stavka.vrsta].izmjene) return res.status(403).json({ error: "Vaša pozicija ne može dodavati na ovu karticu." });
    await provjeriRadnika("", v.stavka.podaci.zaduzenId);
    const korisnik = await korisnikIme(req.zaposlenikId);
    const s = v.stavka;
    const red = await uTransakciji(async (client) => {
      if ((await client.query(SQL.poKljucu, [L.kljucInv(s.inv)])).rowCount > 0) throw greska(409, "Taj inventarni broj već postoji.");
      const r = (await client.query(SQL.unos, [noviId("op"), s.inv, L.kljucInv(s.inv), s.vrsta, s.status, JSON.stringify(s.podaci), korisnik])).rows[0];
      await upisiDogadaje(client, r.id, [{ vrsta: "novo", opis: `Dodano (${L.NAZIV_STATUSA[s.status]})` }], req.zaposlenikId, korisnik);
      return r;
    });
    res.json({ ok: true, stavka: javno(red) });
  }));

  app.put("/api/oprema/:id", autentikacija, obradi(async (req, res) => {
    const p = prava(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    const verzija = Number(req.body?.verzija);
    if (!Number.isInteger(verzija)) return res.status(400).json({ error: "Neispravan zahtjev." });
    const v = L.provjeriStavku(req.body);
    if (v.greska) return res.status(400).json({ error: v.greska });
    const napomena = String(req.body?.napomenaPromjene ?? "").replace(/[\u0000-\u001F]/g, " ").trim().slice(0, 300);
    const korisnik = await korisnikIme(req.zaposlenikId);
    const zaposlenici = (await ucitajKljuc("zaposlenici")) || [];
    const ime = (id) => { const z = zaposlenici.find((x) => x.id === id); return z ? `${z.ime} ${z.prezime}`.trim() : ""; };
    const red = await uTransakciji(async (client) => {
      const staro = (await client.query(SQL.jedan, [String(req.params.id)])).rows[0];
      if (!staro || !p[staro.vrsta]?.pristup) throw greska(404, "Stavka nije pronađena.");
      if (!p[staro.vrsta].izmjene || !p[v.stavka.vrsta].izmjene) throw greska(403, "Vaša pozicija ne može mijenjati ovu stavku.");
      if (Number(staro.verzija) !== verzija) throw greska(409, "Netko je u međuvremenu promijenio ovu stavku — podaci su osvježeni, pokušajte ponovno.");
      const novo = { ...v.stavka };
      await provjeriRadnika(staro.podaci?.zaduzenId || "", novo.podaci.zaduzenId);
      if (novo.status === "rashodovan" && staro.status !== "rashodovan" && !novo.podaci.rashodovanDatum) novo.podaci.rashodovanDatum = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });
      if (L.kljucInv(novo.inv) !== L.kljucInv(staro.inv)) {
        const isti = (await client.query(SQL.poKljucu, [L.kljucInv(novo.inv)])).rows[0];
        if (isti && isti.id !== staro.id) throw greska(409, "Taj inventarni broj već postoji.");
      }
      const dog = L.dogadajiPromjene({ inv: staro.inv, vrsta: staro.vrsta, status: staro.status, podaci: staro.podaci || {} }, novo, ime, napomena);
      if (!dog.length) return staro;
      const r = (await client.query(SQL.izmjena, [staro.id, novo.inv, L.kljucInv(novo.inv), novo.vrsta, novo.status, JSON.stringify(novo.podaci), korisnik, verzija])).rows[0];
      if (!r) throw greska(409, "Netko je u međuvremenu promijenio ovu stavku — podaci su osvježeni, pokušajte ponovno.");
      await upisiDogadaje(client, staro.id, dog, req.zaposlenikId, korisnik);
      return r;
    });
    res.json({ ok: true, stavka: javno(red) });
  }));

  return { pripremi };
}

module.exports = { registrirajOpremu, pripremiTablice, SQL };
