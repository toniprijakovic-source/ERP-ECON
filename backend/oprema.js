// Strojevi i alat (modul "oprema", kartice Strojevi i Alati): registar s inventarnim brojem, statusom (ispravan / prijavljen kvar / interni servis /
// vanjski servis / rashodovan), zaduženjem (radnik i/ili mjesto) i poviješću promjena.
//  • podaci su u vlastitim tablicama (oprema, oprema_dogadaji), ne u app_data: više ljudi uređuje, a zastarjeli preglednik ne smije prepisati tuđe —
//    svaka izmjena nosi verziju retka i odbija se (409) ako ju je netko u međuvremenu promijenio
//  • pravo: modul "oprema"; čitanje = pristup kartici (strojevi / alati), izmjena = izmjene te kartice
//  • logika provjere je u oprema-logika.js; jednokratni uvoz iz Excela radi uvoz-oprema.js
//  • Održavanje (kartica "odrzavanje"): zahvati na stroju / alatu u tablici oprema_servisi — radnik održavanja ih upisuje na kiosku karticom
//    (/api/kiosk/odrzavanje/*, ako njegova pozicija ima modul i karticu Održavanje), a skladištar / voditelj i u ERP-u (i vanjski servis s troškom).
//    Stanje nakon zahvata mijenja status stavke (s događajem u povijesti); storno zahvata status ne vraća.
const L = require("./oprema-logika");

const KARTICA = { stroj: "strojevi", alat: "alati" };
const { napraviProvjeruKartice } = require("./kiosk-kartica");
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
  poKljucuCijela: `SELECT ${STUPCI} FROM oprema WHERE inv_kljuc = $1`,
  status: `UPDATE oprema SET status = $2, verzija = verzija + 1, izmijenjeno = now(), izmijenio = $3 WHERE id = $1 RETURNING ${STUPCI}`,
  servisUnos: "INSERT INTO oprema_servisi (id, oprema_id, datum, zaposlenik_id, zaposlenik, vrsta, sati, dijelovi, dijelovi_opis, opis, stanje_nakon, izvor, zahtjev_id, trosak, dobavljac, racun, korisnik_id, korisnik) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)",
  servisPoZahtjevu: "SELECT id, oprema_id, sati FROM oprema_servisi WHERE zahtjev_id = $1",
  servisJedan: "SELECT id, oprema_id, vrsta, sati, dobavljac, zaposlenik, storno FROM oprema_servisi WHERE id = $1 FOR UPDATE",
  servisStorno: "UPDATE oprema_servisi SET storno = true, storno_vrijeme = now(), storno_korisnik = $2 WHERE id = $1 AND storno = false",
  servisiRazdoblje: "SELECT s.id, s.oprema_id, s.vrijeme, s.datum::text AS datum, s.zaposlenik_id, s.zaposlenik, s.vrsta, s.sati, s.dijelovi, s.dijelovi_opis, s.opis, s.stanje_nakon, s.izvor, s.trosak, s.dobavljac, s.racun, s.storno, s.korisnik, o.inv, o.vrsta AS oprema_vrsta, o.podaci->>'naziv' AS naziv FROM oprema_servisi s JOIN oprema o ON o.id = s.oprema_id WHERE s.datum >= $1 AND s.datum <= $2 ORDER BY s.datum DESC, s.vrijeme DESC LIMIT 5000",
  servisiStavke: "SELECT id, oprema_id, vrijeme, datum::text AS datum, zaposlenik_id, zaposlenik, vrsta, sati, dijelovi, dijelovi_opis, opis, stanje_nakon, izvor, trosak, dobavljac, racun, storno, korisnik FROM oprema_servisi WHERE oprema_id = $1 ORDER BY datum DESC, vrijeme DESC LIMIT 500",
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
  await pool.query(`CREATE TABLE IF NOT EXISTS oprema_servisi (
    id text PRIMARY KEY, oprema_id text NOT NULL, vrijeme timestamptz NOT NULL DEFAULT now(), datum date NOT NULL,
    zaposlenik_id text, zaposlenik text NOT NULL DEFAULT '', vrsta text NOT NULL, sati numeric NOT NULL DEFAULT 0,
    dijelovi boolean NOT NULL DEFAULT false, dijelovi_opis text NOT NULL DEFAULT '', opis text NOT NULL DEFAULT '', stanje_nakon text NOT NULL DEFAULT '',
    izvor text NOT NULL DEFAULT 'erp', zahtjev_id text, trosak numeric, dobavljac text NOT NULL DEFAULT '', racun text NOT NULL DEFAULT '',
    storno boolean NOT NULL DEFAULT false, storno_vrijeme timestamptz, storno_korisnik text, korisnik_id text, korisnik text NOT NULL DEFAULT '')`);
  await pool.query("CREATE INDEX IF NOT EXISTS idx_oprema_servisi_stavka ON oprema_servisi (oprema_id, datum DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS idx_oprema_servisi_datum ON oprema_servisi (datum DESC)");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_oprema_servisi_zahtjev ON oprema_servisi (zahtjev_id) WHERE zahtjev_id IS NOT NULL");
  for (const t of ["oprema", "oprema_dogadaji", "oprema_servisi"]) {
    await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
    await pool.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${t} FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${t} FROM authenticated; END IF; END $$`);
  }
}

function registrirajOpremu(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, ucitajKljuc, klijentIp, neuspjeliKiosk } = d;
  const kartica = napraviProvjeruKartice({ pool, klijentIp, neuspjeliKiosk });
  const danas = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });

  const pripremi = async () => {
    try { await pripremiTablice(pool); } catch (e) { console.error("Greška kod pripreme tablica strojeva i alata:", e); }
  };

  const prava = (pozicija) => {
    const imaModul = (pozicija?.moduli || []).includes("oprema");
    const kartica = (k) => {
      if (!imaModul) return { pristup: false, izmjene: false };
      const dz = dozvolaZaKarticu(pozicija, "oprema", k);
      return { pristup: dz.pristup, izmjene: dz.pristup && dz.izmjene };
    };
    return { stroj: kartica(KARTICA.stroj), alat: kartica(KARTICA.alat), odrzavanje: kartica("odrzavanje") };
  };
  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      if (/idx_oprema_servisi_zahtjev/.test(String(e.message) + String(e.constraint || ""))) return res.status(409).json({ error: "Ovaj upis je već zabilježen." });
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

  // ---------------- Održavanje ----------------
  const servisJavno = (r) => ({
    id: r.id, opremaId: r.oprema_id, vrijeme: r.vrijeme, datum: r.datum instanceof Date ? r.datum.toLocaleDateString("sv-SE") : String(r.datum || "").slice(0, 10),
    zaposlenikId: r.zaposlenik_id || "", zaposlenik: r.zaposlenik || "", vrsta: r.vrsta, sati: Number(r.sati) || 0, dijelovi: !!r.dijelovi, dijeloviOpis: r.dijelovi_opis || "",
    opis: r.opis || "", stanjeNakon: r.stanje_nakon || "", izvor: r.izvor || "erp", trosak: r.trosak == null ? null : Number(r.trosak), dobavljac: r.dobavljac || "", racun: r.racun || "",
    storno: !!r.storno, korisnik: r.korisnik || "",
    ...(r.inv !== undefined ? { inv: r.inv, opremaVrsta: r.oprema_vrsta, naziv: r.naziv || "" } : {}),
  });
  // Upis zahvata u otvorenoj transakciji nad zaključanom stavkom: redak zahvata, događaj u povijesti i (ako se stanje mijenja) novi status.
  const upisiServis = async (client, staro, s, o) => {
    if (staro.status === "rashodovan") throw greska(400, "Stavka je rashodovana — zahvat se ne upisuje.");
    await client.query(SQL.servisUnos, [noviId("os"), staro.id, s.datum, o.zaposlenikId || null, o.zaposlenik || "", s.vrsta, s.sati, s.dijelovi, s.dijeloviOpis, s.opis, s.stanjeNakon, o.izvor, o.zahtjevId || null, s.trosak, s.dobavljac, s.racun, o.korisnikId || null, o.korisnik || ""]);
    const dog = [{ vrsta: "servis", opis: L.opisServisa(s, o.zaposlenik, o.izvor), podaci: { vrsta: s.vrsta, sati: s.sati, stanjeNakon: s.stanjeNakon } }];
    const novi = L.STATUS_NAKON[s.stanjeNakon];
    let red = staro;
    if (novi && novi !== staro.status) {
      red = (await client.query(SQL.status, [staro.id, novi, o.korisnik || ""])).rows[0] || staro;
      dog.push({ vrsta: "status", opis: `Status: ${L.NAZIV_STATUSA[staro.status] || staro.status} → ${L.NAZIV_STATUSA[novi]} — održavanje${s.stanjeNakon === "treba_vanjski" ? ": treba vanjski servis" : ""}`, podaci: { od: staro.status, na: novi, napomena: "održavanje" } });
    }
    await upisiDogadaje(client, staro.id, dog, o.korisnikId, o.korisnik);
    return red;
  };
  const ime = (z) => (z ? `${z.ime} ${z.prezime}`.trim() : "");

  // Kiosk: radnik smije upisivati održavanje ako je aktivan i njegova pozicija ima modul i karticu Održavanje s izmjenama.
  const radnikOdrzavanja = async (req, res) => {
    const z = await kartica(req, res);
    if (!z) return null;
    if (!prava(await ucitajPozicijuZaposlenika(z.id)).odrzavanje.izmjene) { res.status(403).json({ error: "Nemaš pravo upisa održavanja — javi se voditelju." }); return null; }
    return z;
  };
  const stavkaKiosk = (r) => ({ id: r.id, inv: r.inv, naziv: r.podaci?.naziv || "", vrsta: r.vrsta, status: r.status });

  app.post("/api/kiosk/odrzavanje/prijava", obradi(async (req, res) => {
    const z = await radnikOdrzavanja(req, res);
    if (!z) return;
    res.json({ ime: z.ime, prezime: z.prezime });
  }));

  app.post("/api/kiosk/odrzavanje/stavka", obradi(async (req, res) => {
    const z = await radnikOdrzavanja(req, res);
    if (!z) return;
    const kljuc = L.kljucInv(req.body?.inv);
    if (!kljuc || kljuc.length > L.MAX_INV) return res.status(400).json({ error: "Upiši inventarni broj." });
    const r = (await pool.query(SQL.poKljucuCijela, [kljuc])).rows[0];
    if (!r) return res.status(404).json({ error: `Inventarni broj ${L.normInv(req.body.inv)} ne postoji.` });
    if (r.status === "rashodovan") return res.status(400).json({ error: `${r.podaci?.naziv || r.inv} je rashodovan.` });
    res.json({ stavka: stavkaKiosk(r) });
  }));

  app.post("/api/kiosk/odrzavanje/upis", obradi(async (req, res) => {
    const z = await radnikOdrzavanja(req, res);
    if (!z) return;
    const zahtjevId = String(req.body?.zahtjevId ?? "").trim().slice(0, 60);
    if (!/^[\w-]{6,60}$/.test(zahtjevId)) return res.status(400).json({ error: "Neispravan zahtjev — pokušaj ponovno." });
    const v = L.provjeriServis(req.body, { kiosk: true, danas: danas() });
    if (v.greska) return res.status(400).json({ error: v.greska });
    const opremaId = String(req.body?.opremaId ?? "");
    const odgovor = await uTransakciji(async (client) => {
      const staro = (await client.query(SQL.jedan, [opremaId])).rows[0];
      if (!staro) throw greska(404, "Stavka nije pronađena.");
      // isti zahtjev (ponovljeno slanje nakon prekida veze) se ne upisuje dvaput
      const vec = (await client.query(SQL.servisPoZahtjevu, [zahtjevId])).rows[0];
      if (vec && vec.oprema_id !== staro.id) throw greska(409, "Prethodni upis je već zabilježen na drugom stroju — potvrdi ponovno.");
      if (vec) return { vecZabiljezeno: true, stavka: stavkaKiosk(staro), sati: Number(vec.sati) };
      const red = await upisiServis(client, staro, v.servis, { izvor: "kiosk", zahtjevId, zaposlenikId: z.id, zaposlenik: ime(z), korisnikId: z.id, korisnik: ime(z) });
      return { vecZabiljezeno: false, stavka: stavkaKiosk(red), sati: v.servis.sati };
    });
    res.json({ ok: true, ime: z.ime, prezime: z.prezime, ...odgovor });
  }));

  // ERP: popis zahvata u razdoblju (kartica Održavanje) i zahvati jedne stavke (detalj stavke).
  app.get("/api/oprema/servisi", autentikacija, obradi(async (req, res) => {
    const p = prava(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    if (!p.odrzavanje.pristup) return res.status(403).json({ error: "Vaša pozicija nema pristup održavanju." });
    const od = String(req.query.od || ""), do_ = String(req.query.do || "");
    if (!L.jeDatum(od) || !L.jeDatum(do_) || od > do_) return res.status(400).json({ error: "Neispravno razdoblje." });
    const r = await pool.query(SQL.servisiRazdoblje, [od, do_]);
    res.json({ servisi: r.rows.map(servisJavno), prava: p });
  }));

  // Popis stavki za odabir u upisu zahvata (i za poziciju koja ima samo karticu Održavanje): bez rashodovanih, samo broj, naziv, vrsta i status.
  app.get("/api/oprema/izbor", autentikacija, obradi(async (req, res) => {
    const p = prava(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    if (!p.odrzavanje.izmjene) return res.status(403).json({ error: "Vaša pozicija ne može upisivati održavanje." });
    const r = await pool.query(SQL.popis);
    res.json({ stavke: r.rows.filter((x) => x.status !== "rashodovan").map((x) => ({ id: x.id, inv: x.inv, vrsta: x.vrsta, status: x.status, naziv: x.podaci?.naziv || "" })) });
  }));

  app.get("/api/oprema/:id/servisi", autentikacija, obradi(async (req, res) => {
    const p = prava(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    const s = (await pool.query(`SELECT ${STUPCI} FROM oprema WHERE id = $1`, [String(req.params.id)])).rows[0];
    if (!s || (!p[s.vrsta]?.pristup && !p.odrzavanje.pristup)) return res.status(404).json({ error: "Stavka nije pronađena." });
    const r = await pool.query(SQL.servisiStavke, [s.id]);
    res.json({ servisi: r.rows.map(servisJavno) });
  }));

  app.post("/api/oprema/servisi", autentikacija, obradi(async (req, res) => {
    const p = prava(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    if (!p.odrzavanje.izmjene) return res.status(403).json({ error: "Vaša pozicija ne može upisivati održavanje." });
    const v = L.provjeriServis(req.body, { kiosk: false, danas: danas() });
    if (v.greska) return res.status(400).json({ error: v.greska });
    const zaposlenici = (await ucitajKljuc("zaposlenici")) || [];
    let radnik = null;
    if (v.servis.zaposlenikId) {
      radnik = zaposlenici.find((x) => x.id === v.servis.zaposlenikId);
      if (!radnik || radnik.status === "Stanica") return res.status(400).json({ error: "Radnik nije pronađen." });
    }
    const korisnik = ime(zaposlenici.find((x) => x.id === req.zaposlenikId));
    const red = await uTransakciji(async (client) => {
      const staro = (await client.query(SQL.jedan, [String(req.body?.opremaId ?? "")])).rows[0];
      if (!staro) throw greska(404, "Stavka nije pronađena.");
      return upisiServis(client, staro, v.servis, { izvor: "erp", zaposlenikId: radnik?.id || "", zaposlenik: ime(radnik), korisnikId: req.zaposlenikId, korisnik });
    });
    res.json({ ok: true, stavka: javno(red) });
  }));

  app.post("/api/oprema/servisi/:id/storno", autentikacija, obradi(async (req, res) => {
    const p = prava(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    if (!p.odrzavanje.izmjene) return res.status(403).json({ error: "Vaša pozicija ne može stornirati održavanje." });
    const korisnik = await korisnikIme(req.zaposlenikId);
    await uTransakciji(async (client) => {
      const s = (await client.query(SQL.servisJedan, [String(req.params.id)])).rows[0];
      if (!s) throw greska(404, "Zahvat nije pronađen.");
      if (s.storno) throw greska(409, "Zahvat je već storniran.");
      await client.query(SQL.servisStorno, [s.id, korisnik]);
      const tko = s.vrsta === "vanjski" ? s.dobavljac : s.zaposlenik;
      await upisiDogadaje(client, s.oprema_id, [{ vrsta: "servis", opis: `Storniran zahvat: ${L.NAZIV_VRSTE_SERVISA[s.vrsta] || s.vrsta}${Number(s.sati) > 0 ? ` ${String(Number(s.sati)).replace(".", ",")} h` : ""}${tko ? ` — ${tko}` : ""}`, podaci: { servisId: s.id, storno: true } }], req.zaposlenikId, korisnik);
    });
    res.json({ ok: true });
  }));

  return { pripremi };
}

module.exports = { registrirajOpremu, pripremiTablice, SQL };
