// Strojevi i alat (modul "oprema", kartice Strojevi i Alati): registar s inventarnim brojem, statusom (ispravan / prijavljen kvar / interni servis /
// vanjski servis / rashodovan), zaduženjem (radnik i/ili mjesto) i poviješću promjena.
//  • podaci su u vlastitim tablicama (oprema, oprema_dogadaji), ne u app_data: više ljudi uređuje, a zastarjeli preglednik ne smije prepisati tuđe —
//    svaka izmjena nosi verziju retka i odbija se (409) ako ju je netko u međuvremenu promijenio
//  • pravo: modul "oprema"; čitanje = pristup kartici (strojevi / alati), izmjena = izmjene te kartice
//  • logika provjere je u oprema-logika.js; jednokratni uvoz iz Excela radi uvoz-oprema.js
//  • Održavanje (kartica "odrzavanje"): zahvati na stroju / alatu u tablici oprema_servisi — radnik održavanja ih upisuje na kiosku karticom
//    (/api/kiosk/odrzavanje/*, ako njegova pozicija ima modul i karticu Održavanje), a skladištar / voditelj i u ERP-u (i vanjski servis s troškom).
//    Stanje nakon zahvata mijenja status stavke (s događajem u povijesti); storno zahvata status ne vraća.
//  • Mapa i dokumenti na Z: (faza 3): svaki stroj dobiva mapu Z:\ECON_TRAJNO\Econ_Alat\Inventar\<inv> <naziv> (alat tek kod prvog dokumenta).
//    Mape stvara most (most/lib/inventar.js) i javlja putanju (oprema.mapa_z). Dokumenti (garancija, računi, zapisnici) se učitavaju u ERP-u
//    (tablica oprema_prilozi, PDF/JPG/PNG do 15 MB) i čekaju dok ih most ne prepiše u mapu stavke — do tada se ništa ne gubi.
const L = require("./oprema-logika");

const KARTICA = { stroj: "strojevi", alat: "alati" };
const { napraviProvjeruKartice } = require("./kiosk-kartica");
const STUPCI = "id, inv, vrsta, status, podaci, verzija, izmijenjeno, mapa_z, mapa_greska";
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
  prilozi: "SELECT id, oprema_id, vrsta, naziv, mime, velicina, dodano, dodao, z_status, z_putanja, z_greska FROM oprema_prilozi WHERE oprema_id = $1 ORDER BY dodano DESC",
  prilog: "SELECT id, oprema_id, vrsta, naziv, mime, sadrzaj, z_status FROM oprema_prilozi WHERE id = $1",
  prilogUnos: "INSERT INTO oprema_prilozi (id, oprema_id, vrsta, naziv, mime, velicina, sadrzaj, dodao) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
  prilogBrisi: "DELETE FROM oprema_prilozi WHERE id = $1",
  prilogPonovi: "UPDATE oprema_prilozi SET z_status = 'ceka', z_pokusaja = 0, z_pokusaj = NULL, z_greska = '' WHERE id = $1 AND z_status = 'greska'",
  mapeCekaju: "SELECT o.id, o.inv, o.vrsta, o.podaci->>'naziv' AS naziv FROM oprema o WHERE o.mapa_z = '' AND ((o.vrsta = 'stroj' AND o.status <> 'rashodovan') OR EXISTS (SELECT 1 FROM oprema_prilozi p WHERE p.oprema_id = o.id AND p.z_status = 'ceka')) AND (o.mapa_pokusaj IS NULL OR o.mapa_pokusaj < now() - interval '30 minutes') ORDER BY o.inv_kljuc LIMIT 50",
  mapaUpis: "UPDATE oprema SET mapa_z = $2, mapa_greska = '', mapa_pokusaj = now() WHERE id = $1",
  mapaGreska: "UPDATE oprema SET mapa_greska = $2, mapa_pokusaj = now() WHERE id = $1 AND mapa_z = ''",
  priloziCekaju: "SELECT p.id, p.naziv, p.velicina, o.mapa_z FROM oprema_prilozi p JOIN oprema o ON o.id = p.oprema_id WHERE p.z_status = 'ceka' AND o.mapa_z <> '' AND (p.z_pokusaj IS NULL OR p.z_pokusaj < now() - interval '10 minutes') ORDER BY p.dodano LIMIT 20",
  prilogSpremljen: "UPDATE oprema_prilozi SET z_status = 'spremljeno', z_putanja = $2, z_greska = '', spremljeno_z = now() WHERE id = $1",
  prilogGreskaZ: `UPDATE oprema_prilozi SET z_pokusaja = z_pokusaja + 1, z_pokusaj = now(), z_greska = $2, z_status = CASE WHEN z_pokusaja + 1 >= 12 THEN 'greska' ELSE z_status END WHERE id = $1`,
  servisiStavke: "SELECT id, oprema_id, vrijeme, datum::text AS datum, zaposlenik_id, zaposlenik, vrsta, sati, dijelovi, dijelovi_opis, opis, stanje_nakon, izvor, trosak, dobavljac, racun, storno, korisnik FROM oprema_servisi WHERE oprema_id = $1 ORDER BY datum DESC, vrijeme DESC LIMIT 500",
};
const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const noviId = (p) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const javno = (r) => ({ id: r.id, inv: r.inv, vrsta: r.vrsta, status: r.status, podaci: r.podaci || {}, verzija: Number(r.verzija), izmijenjeno: r.izmijenjeno, mapaZ: r.mapa_z || "", mapaGreska: r.mapa_greska || "" });

// ---- Dokumenti stavke (oprema_prilozi) ----
const VRSTE_PRILOGA = { garancija: "Garancija", racun_nabave: "Račun nabave", racun_servisa: "Račun popravka", zapisnik: "Servisni zapisnik", uputa: "Uputa, atest, CE", ostalo: "Ostalo" };
const NAJVISE_PRILOG = 15 * 1024 * 1024;
// Vrsta datoteke samo po sadržaju (ne po imenu ni zaglavlju): PDF, JPEG, PNG.
const mimePriloga = (b) => (b.length > 8 && b.subarray(0, 5).toString("latin1") === "%PDF-" ? "application/pdf"
  : b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg"
  : b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? "image/png" : "");
const NASTAVAK = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };
// Naziv datoteke za Z:: "2026-12-24 Račun popravka - <izvorni naziv>.pdf" (bez znakova koje Windows ne dopušta, najviše ~130 znakova).
function nazivPriloga(izvorni, vrsta, datum, mime) {
  const cist = (s) => String(s || "").normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001F]+/g, "-").replace(/\s+/g, " ").trim();
  const osnova = cist(izvorni).replace(/\.(pdf|jpe?g|png)$/i, "").replace(/^\.+/, "").slice(0, 90).replace(/[. ]+$/, "");
  return `${datum} ${VRSTE_PRILOGA[vrsta]}${osnova ? ` - ${osnova}` : ""}.${NASTAVAK[mime]}`;
}
const PUTANJA_Z = /^[A-Za-z]:\\[^\u0000-\u001F]{1,400}$/;
const prilogJavno = (r) => ({ id: r.id, opremaId: r.oprema_id, vrsta: r.vrsta, naziv: r.naziv, mime: r.mime, velicina: Number(r.velicina) || 0, dodano: r.dodano, dodao: r.dodao || "",
  zStatus: r.z_status, zPutanja: r.z_putanja || "", zGreska: r.z_greska || "" });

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
  await pool.query("ALTER TABLE oprema ADD COLUMN IF NOT EXISTS mapa_z text NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE oprema ADD COLUMN IF NOT EXISTS mapa_greska text NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE oprema ADD COLUMN IF NOT EXISTS mapa_pokusaj timestamptz");
  await pool.query(`CREATE TABLE IF NOT EXISTS oprema_prilozi (
    id text PRIMARY KEY, oprema_id text NOT NULL, vrsta text NOT NULL, naziv text NOT NULL, mime text NOT NULL, velicina integer NOT NULL, sadrzaj bytea NOT NULL,
    dodano timestamptz NOT NULL DEFAULT now(), dodao text NOT NULL DEFAULT '',
    z_status text NOT NULL DEFAULT 'ceka', z_putanja text NOT NULL DEFAULT '', z_greska text NOT NULL DEFAULT '', z_pokusaja integer NOT NULL DEFAULT 0, z_pokusaj timestamptz, spremljeno_z timestamptz)`);
  await pool.query("CREATE INDEX IF NOT EXISTS idx_oprema_prilozi_stavka ON oprema_prilozi (oprema_id, dodano DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS idx_oprema_prilozi_z ON oprema_prilozi (z_status) WHERE z_status = 'ceka'");
  for (const t of ["oprema", "oprema_dogadaji", "oprema_servisi", "oprema_prilozi"]) {
    await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
    await pool.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${t} FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${t} FROM authenticated; END IF; END $$`);
  }
}

function registrirajOpremu(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, ucitajKljuc, klijentIp, neuspjeliKiosk, express, mostAutentikacija } = d;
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

  // ---------------- Mapa i dokumenti na Z: ----------------
  // Dokumente stavke vidi tko vidi stavku (njezina kartica) ili održavanje; učitava i briše tko je smije mijenjati ili upisuje održavanje.
  const pravoNaDokumente = async (req, opremaId, izmjene) => {
    const p = prava(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    const s = (await pool.query(`SELECT ${STUPCI} FROM oprema WHERE id = $1`, [String(opremaId)])).rows[0];
    const k = izmjene ? "izmjene" : "pristup";
    if (!s || (!p[s.vrsta]?.pristup && !p.odrzavanje.pristup)) throw greska(404, "Stavka nije pronađena.");
    if (!p[s.vrsta]?.[k] && !p.odrzavanje[k]) throw greska(403, "Vaša pozicija ne može mijenjati dokumente ove stavke.");
    return s;
  };
  const prilozi = async (opremaId) => (await pool.query(SQL.prilozi, [opremaId])).rows.map(prilogJavno);

  app.get("/api/oprema/:id/prilozi", autentikacija, obradi(async (req, res) => {
    const s = await pravoNaDokumente(req, req.params.id, false);
    res.json({ prilozi: await prilozi(s.id), mapaZ: s.mapa_z || "", mapaGreska: s.mapa_greska || "" });
  }));

  // Učitavanje: tijelo zahtjeva je sama datoteka; vrsta i izvorni naziv su u adresi (?vrsta=&naziv=).
  app.put("/api/oprema/:id/prilog", autentikacija, express.raw({ type: () => true, limit: NAJVISE_PRILOG }), obradi(async (req, res) => {
    const s = await pravoNaDokumente(req, req.params.id, true);
    const vrsta = String(req.query.vrsta || "");
    if (!Object.prototype.hasOwnProperty.call(VRSTE_PRILOGA, vrsta)) return res.status(400).json({ error: "Odaberite vrstu dokumenta." });
    const bajtovi = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!bajtovi.length) return res.status(400).json({ error: "Datoteka je prazna." });
    const mime = mimePriloga(bajtovi);
    if (!mime) return res.status(400).json({ error: "Dopušteni su samo PDF, JPG i PNG." });
    const naziv = nazivPriloga(String(req.query.naziv || "").slice(0, 200), vrsta, danas(), mime);
    const korisnik = await korisnikIme(req.zaposlenikId);
    await uTransakciji(async (client) => {
      await client.query(SQL.prilogUnos, [noviId("opp"), s.id, vrsta, naziv, mime, bajtovi.length, bajtovi, korisnik]);
      await upisiDogadaje(client, s.id, [{ vrsta: "dokument", opis: `Dodan dokument: ${naziv}` }], req.zaposlenikId, korisnik);
    });
    res.json({ ok: true, prilozi: await prilozi(s.id) });
  }));

  app.get("/api/oprema/:id/prilog/:pid", autentikacija, obradi(async (req, res) => {
    const s = await pravoNaDokumente(req, req.params.id, false);
    const p = (await pool.query(SQL.prilog, [String(req.params.pid)])).rows[0];
    if (!p || p.oprema_id !== s.id) return res.status(404).json({ error: "Dokument nije pronađen." });
    res.setHeader("Content-Type", p.mime);
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(p.naziv)}`);
    res.send(Buffer.from(p.sadrzaj));
  }));

  // Brisanje iz ERP-a; ako je dokument već na Z:, ondje ostaje (most ne briše ništa na Z:).
  app.delete("/api/oprema/:id/prilog/:pid", autentikacija, obradi(async (req, res) => {
    const s = await pravoNaDokumente(req, req.params.id, true);
    const p = (await pool.query(SQL.prilog, [String(req.params.pid)])).rows[0];
    if (!p || p.oprema_id !== s.id) return res.status(404).json({ error: "Dokument nije pronađen." });
    const korisnik = await korisnikIme(req.zaposlenikId);
    await uTransakciji(async (client) => {
      await client.query(SQL.prilogBrisi, [p.id]);
      await upisiDogadaje(client, s.id, [{ vrsta: "dokument", opis: `Obrisan dokument: ${p.naziv}${p.z_status === "spremljeno" ? " (na Z: ostaje)" : ""}` }], req.zaposlenikId, korisnik);
    });
    res.json({ ok: true, prilozi: await prilozi(s.id) });
  }));

  app.post("/api/oprema/:id/prilog/:pid/ponovi", autentikacija, obradi(async (req, res) => {
    const s = await pravoNaDokumente(req, req.params.id, true);
    const p = (await pool.query(SQL.prilog, [String(req.params.pid)])).rows[0];
    if (!p || p.oprema_id !== s.id) return res.status(404).json({ error: "Dokument nije pronađen." });
    await pool.query(SQL.prilogPonovi, [p.id]);
    res.json({ ok: true, prilozi: await prilozi(s.id) });
  }));

  // Most: stavke kojima treba mapa (strojevi odmah, ostale kad imaju dokument koji čeka) i javljanje rezultata.
  app.get("/api/most/oprema/mape", mostAutentikacija, obradi(async (req, res) => {
    const r = await pool.query(SQL.mapeCekaju);
    res.json({ stavke: r.rows.map((x) => ({ id: x.id, inv: x.inv, vrsta: x.vrsta, naziv: x.naziv || "" })) });
  }));
  app.post("/api/most/oprema/mape", mostAutentikacija, obradi(async (req, res) => {
    const rezultati = Array.isArray(req.body?.rezultati) ? req.body.rezultati.slice(0, 200) : [];
    let upisano = 0;
    for (const x of rezultati) {
      const id = String(x?.id || "").slice(0, 80);
      if (!id) continue;
      if (typeof x.mapa === "string" && PUTANJA_Z.test(x.mapa) && !x.mapa.split(/[\\/]/).includes("..")) { await pool.query(SQL.mapaUpis, [id, x.mapa]); upisano++; }
      else await pool.query(SQL.mapaGreska, [id, String(x?.greska || "Mapa nije stvorena.").replace(/[\u0000-\u001F]/g, " ").slice(0, 300)]);
    }
    res.json({ ok: true, upisano });
  }));
  app.get("/api/most/oprema/prilozi-cekaju", mostAutentikacija, obradi(async (req, res) => {
    const r = await pool.query(SQL.priloziCekaju);
    res.json({ prilozi: r.rows.map((x) => ({ id: x.id, naziv: x.naziv, velicina: Number(x.velicina) || 0, mapa: x.mapa_z })) });
  }));
  app.get("/api/most/oprema/prilog/:pid", mostAutentikacija, obradi(async (req, res) => {
    const p = (await pool.query(SQL.prilog, [String(req.params.pid)])).rows[0];
    if (!p) return res.status(404).json({ error: "Dokument nije pronađen." });
    res.setHeader("Content-Type", "application/octet-stream");
    res.send(Buffer.from(p.sadrzaj));
  }));
  app.post("/api/most/oprema/prilog/:pid/rezultat", mostAutentikacija, obradi(async (req, res) => {
    const id = String(req.params.pid);
    const status = String(req.body?.status || "");
    const putanja = String(req.body?.putanja || "");
    if ((status === "spremljeno" || status === "postoji") && PUTANJA_Z.test(putanja)) await pool.query(SQL.prilogSpremljen, [id, putanja]);
    else await pool.query(SQL.prilogGreskaZ, [id, String(req.body?.poruka || "Nije spremljeno na Z:.").replace(/[\u0000-\u001F]/g, " ").slice(0, 300)]);
    res.json({ ok: true });
  }));

  return { pripremi };
}

module.exports = { registrirajOpremu, pripremiTablice, SQL, nazivPriloga, mimePriloga, VRSTE_PRILOGA };
