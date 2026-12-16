// PDF dokumenti iz ERP-a u zajedničke mape na Z: (od 2026-12). ERP je na internetu i ne vidi Z:, pa aplikacija u trenutku kad dokument
// postane službeno izdan (ponuda "Poslana", upit poslan, narudžbenica "Poslano", otpremnica izdana, CMR "Izdan") izradi PDF i pošalje ga
// ovamo; poslužitelj ga čuva u tablici dokumenti_z dok ga most (most/lib/dokumenti-z.js) ne preuzme i ne upiše na Z:.
//
// IME I MAPU ODREĐUJE POSLUŽITELJ iz zapisa u bazi (ne aplikacija), po pravilima koja se na Z: već ručno koriste:
//   ponuda HR / INO     Econ_<god>_Ponude\ECON_Ponude_<god>_HR|INO\PON-2026-040.pdf   (revizija: PON-2026-032_rev1.pdf — broj iz ERP-a)
//   ponuda za laser     Econ_<god>_Ponude\ECON_Ponude_<god>_LASER\LAS-2026-042.pdf
//   upit materijala     Econ_<god>_Upiti\Upit 26-132.pdf
//   upit za transport   Econ_<god>_Upiti\Upiti za transport\UPIT ZA TRANSPORT TU-2026-027.pdf   (isto ime kao dosadašnji ručni ispis)
//   narudžbenica        Econ_<god>_Nabava\Narudžba NAR-2026-076.pdf
//   otpremnica          Econ_<god>_Podloge\Otpremnice\<god>\OTP-30-11-2_26.pdf
//   CMR                 Econ_<god>_Podloge\CMR-ispunjeno\261130_CMR_RN_170-298.pdf   (više projekata: RN_170-317+RN_170-314)
//   A-Konto Rechnung    Econ_<god>_Fakture\ECON_Fakture-RzP_<god>\PREDUJAM\Econ_10-1-3_170-330_2026_RzP.pdf   (kao dosadašnji Word; izmjena: _rev1)
// Most dobiva samo oznaku mape (npr. "ponudeINO"), godinu i naziv datoteke — stvarne putanje zna samo most, pa ERP ne može narediti
// pisanje bilo gdje drugdje. Postojeća datoteka se nikad ne prepisuje: automatsko spremanje je preskače ("postoji"), a ručno
// "Spremi izmjenu na Z:" (narudžbenica, otpremnica, CMR) sprema sljedeću slobodnu reviziju _rev1, _rev2… Ponude imaju vlastite
// revizije u ERP-u (broj s _revN), pa za njih ručno spremanje samo ponovi pokušaj.
const crypto = require("crypto");

const MAX_PDF = 3_500_000; // bajtova nakon dekodiranja (zahtjev je JSON do 5 MB)
const ZADRZI_PDF_DANA = 14; // PDF se iz baze briše toliko dana nakon što ga most spremi (datoteka je na Z:)
const MAX_POKUSAJA = 12; // most pokušava svakih 10 minuta; nakon toliko neuspjeha čeka se novi pokušaj iz aplikacije
const ID_OBLIK = /^[A-Za-z0-9_-]{1,80}$/;

// vrsta dokumenta → ključ u bazi (ovlast za pisanje tog ključa = smije slati PDF na Z:)
const VRSTE = {
  ponuda: { kljuc: "ponude", opis: "Ponuda" },
  ponudaLaser: { kljuc: "ponudeLasera", opis: "Ponuda za laser" },
  upit: { kljuc: "upitiNabave", opis: "Upit materijala" },
  upitTransport: { kljuc: "upitiTransporta", opis: "Upit za transport" },
  narudzbenica: { kljuc: "narudzbenice", opis: "Narudžbenica" },
  otpremnica: { kljuc: "otpremnice", opis: "Otpremnica" },
  cmr: { kljuc: "cmr", opis: "CMR" },
  // A3 "Plan proizvodnje – po datumima isporuke" (kupaonice-plan.js): zapis je plan u tablici kupaonice_datoteke, ne u app_data.
  planKupaonica: { kljuc: "projekti", opis: "Plan kupaonica", tablica: true },
  // A-Konto Rechnung (avansni račun N/1/3, akonto.js): zapis je avans u obračunu projekta (tablica obracun_projekta), dokumentId = id avansa.
  akonto: { kljuc: "projekti", opis: "A-Konto Rechnung", obracun: true },
};
// Oznake mapa (most ih prevodi u putanje) — za prikaz u aplikaciji.
const OPIS_MAPE = {
  ponudeHR: "Ponude HR", ponudeINO: "Ponude INO", ponudeLaser: "Ponude LASER", upiti: "Upiti", upitiTransport: "Upiti\\Upiti za transport", nabava: "Nabava",
  otpremnice: "Podloge\\Otpremnice", cmr: "Podloge\\CMR-ispunjeno", planKupaonica: "Projekti\\RN 180 - termini isporuke",
  predujam: "Fakture\\ECON_Fakture-RzP\\PREDUJAM",
};
// Vrste koje nemaju vlastite revizije u ERP-u — za njih ručno spremanje izmjene dobiva sljedeći slobodni _revN na Z:.
const S_REVIZIJOM_NA_Z = new Set(["narudzbenica", "otpremnica", "cmr", "planKupaonica", "akonto"]);

const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u001F]/g, "").trim().slice(0, max);
const jePdf = (b) => Buffer.isBuffer(b) && b.length > 8 && b.subarray(0, 5).toString("latin1") === "%PDF-";
const dekodirajPdf = (v) => {
  if (typeof v !== "string" || v.length < 12) return null;
  if (v.length > Math.ceil(MAX_PDF * 1.4) + 8) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(v)) return null;
  const b = Buffer.from(v, "base64");
  return b.length <= MAX_PDF && jePdf(b) ? b : null;
};

// Šifra projekta u nazivu CMR-a: "RN 170-298" → "RN_170-298" (samo slova, brojke, - i _).
const sifraZaNaziv = (s) => String(s || "").trim().replace(/\s+/g, "_").replace(/[^A-Za-z0-9_.-]/g, "");

// Ime datoteke, oznaka mape i godina za zapis iz baze. Baca grešku 400 s porukom za korisnika kad pravilo ne može vrijediti.
function odrediDokument(vrsta, zapis, { projekti = [] } = {}) {
  const broj = String(zapis?.broj || "").trim();
  const nijeBroj = () => greska(400, `${VRSTE[vrsta]?.opis || "Dokument"} nema ispravan broj (${broj || "prazno"}) — PDF se ne može spremiti na Z:.`);
  let m;
  switch (vrsta) {
    case "ponuda": {
      if (!(m = broj.match(/^PON-(\d{4})-\d{1,4}(?:_rev\d{1,2})?$/))) throw nijeBroj();
      if (zapis.trziste !== "HR" && zapis.trziste !== "INO") throw greska(400, `Na ponudi ${broj} nije odabrano HR ili INO — odaberite u ponudi, pa ponovno spremite na Z:.`);
      return { naziv: `${broj}.pdf`, mapa: zapis.trziste === "INO" ? "ponudeINO" : "ponudeHR", godina: Number(m[1]) };
    }
    case "ponudaLaser":
      if (!(m = broj.match(/^LAS-(\d{4})-\d{1,4}(?:_rev\d{1,2})?$/))) throw nijeBroj();
      return { naziv: `${broj}.pdf`, mapa: "ponudeLaser", godina: Number(m[1]) };
    case "upit":
      if (!(m = broj.match(/^(\d{2})-\d{1,4}$/))) throw nijeBroj();
      return { naziv: `Upit ${broj}.pdf`, mapa: "upiti", godina: 2000 + Number(m[1]) };
    case "upitTransport":
      if (!(m = broj.match(/^TU-(\d{4})-\d{1,4}$/))) throw nijeBroj();
      return { naziv: `UPIT ZA TRANSPORT ${broj}.pdf`, mapa: "upitiTransport", godina: Number(m[1]) };
    case "narudzbenica":
      if (!(m = broj.match(/^NAR-(\d{4})-\d{1,4}$/))) throw nijeBroj();
      return { naziv: `Narudžba ${broj}.pdf`, mapa: "nabava", godina: Number(m[1]) };
    case "otpremnica":
      if (!(m = broj.match(/^OTP-\d{2}-\d{2}-\d{1,3}\/(\d{2})$/))) throw nijeBroj();
      return { naziv: `${broj.replace("/", "_")}.pdf`, mapa: "otpremnice", godina: 2000 + Number(m[1]) };
    case "cmr": {
      const datum = String(zapis?.datum || "");
      if (!(m = datum.match(/^(\d{4})-(\d{2})-(\d{2})$/))) throw greska(400, `CMR ${broj || ""} nema ispravan datum — PDF se ne može spremiti na Z:.`);
      const ids = Array.isArray(zapis.projektIds) && zapis.projektIds.length ? zapis.projektIds : zapis.projektId ? [zapis.projektId] : [];
      const sifre = [...new Set(ids.map((id) => sifraZaNaziv(projekti.find((p) => p.id === id)?.sifra)).filter(Boolean))];
      const oznaka = sifre.length ? sifre.join("+") : sifraZaNaziv(broj.replace(/\//g, "-"));
      if (!oznaka) throw nijeBroj();
      return { naziv: `${m[1].slice(2)}${m[2]}${m[3]}_CMR_${oznaka}.pdf`.slice(0, 150), mapa: "cmr", godina: Number(m[1]) };
    }
    case "planKupaonica": {
      // naziv kao dosadašnji ručni A3 (Plan_Proizvodnje_08_12_2026_A3.pdf); godina = godina mape u kojoj je plan pronađen, inače godina plana
      if (!(m = String(zapis?.datum || "").match(/^(\d{4})-(\d{2})-(\d{2})$/))) throw greska(400, "Plan nema ispravan datum — PDF se ne može spremiti na Z:.");
      const g = String(zapis?.putanja || "").match(/ECON_(\d{4})/i);
      return { naziv: `Plan_Proizvodnje_${m[3]}_${m[2]}_${m[1]}_A3.pdf`, mapa: "planKupaonica", godina: Number(g ? g[1] : m[1]) };
    }
    case "akonto": {
      // "10/1/3" → Econ_10-1-3_170-330_2026_RzP.pdf (šifra projekta bez "RN "), godina = godina datuma izdavanja avansa.
      if (!(m = broj.replace(/\s*[-/]\s*/g, "/").match(/^(\d{1,6})\/1\/3$/))) throw greska(400, `A-Konto Rechnung nema ispravan broj avansnog računa (${broj || "prazno"}, treba N/1/3) — PDF se ne može spremiti na Z:.`);
      const d = String(zapis?.datum || "").match(/^(\d{4})-\d{2}-\d{2}$/);
      if (!d) throw greska(400, `A-Konto Rechnung ${broj} nema datum izdavanja — PDF se ne može spremiti na Z:.`);
      const rn = String(zapis?.sifra || "").trim().replace(/^RN\s*/i, "").replace(/[^0-9A-Za-z-]/g, "");
      if (!rn) throw greska(400, `A-Konto Rechnung ${broj}: projekt nema šifru — PDF se ne može spremiti na Z:.`);
      return { naziv: `Econ_${m[1]}-1-3_${rn}_${d[1]}_RzP.pdf`, mapa: "predujam", godina: Number(d[1]) };
    }
    default:
      throw greska(400, "Nepoznata vrsta dokumenta.");
  }
}

const SQL = {
  ukloniCekajuce: "DELETE FROM dokumenti_z WHERE vrsta = $1 AND dokument_id = $2 AND spremljeno_z IS NULL",
  planKupaonica: "SELECT id, naziv AS broj, datum, putanja FROM kupaonice_datoteke WHERE vrsta = 'plan' AND id = $1",
  obracuni: "SELECT projekt_id, podaci, verzija FROM obracun_projekta",
  unos: "INSERT INTO dokumenti_z (id, vrsta, dokument_id, broj, naziv, mapa, godina, nacin, kreirao, kreirao_ime, velicina, pdf) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
  stanje: `SELECT DISTINCT ON (dokument_id) dokument_id, id, naziv, mapa, kreirano, kreirao_ime, spremljeno_z, z_putanja, z_greska, z_status, pokusaja
           FROM dokumenti_z WHERE vrsta = $1 AND kreirano > now() - interval '400 days' ORDER BY dokument_id, kreirano DESC`,
  mostCekaju: `SELECT id, vrsta, naziv, mapa, godina, nacin, velicina FROM dokumenti_z
               WHERE spremljeno_z IS NULL AND pdf IS NOT NULL AND pokusaja < ${MAX_POKUSAJA} AND (z_pokusaj IS NULL OR z_pokusaj < now() - interval '10 minutes')
               ORDER BY kreirano LIMIT 20`,
  jedan: "SELECT id, pdf FROM dokumenti_z WHERE id = $1",
  mostSpremljeno: "UPDATE dokumenti_z SET spremljeno_z = now(), z_putanja = $2, z_status = $3, z_greska = $4, z_pokusaj = now() WHERE id = $1",
  mostGreska: "UPDATE dokumenti_z SET z_greska = $2, z_status = 'greska', z_pokusaj = now(), pokusaja = pokusaja + 1 WHERE id = $1",
  ocisti: `UPDATE dokumenti_z SET pdf = NULL WHERE pdf IS NOT NULL AND spremljeno_z IS NOT NULL AND spremljeno_z < now() - interval '${ZADRZI_PDF_DANA} days'`,
};

function registrirajDokumenteZ(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, ucitajKljuc, mostAutentikacija } = d;

  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS dokumenti_z (
        id text PRIMARY KEY, vrsta text NOT NULL, dokument_id text NOT NULL, broj text NOT NULL DEFAULT '', naziv text NOT NULL, mapa text NOT NULL,
        godina integer NOT NULL, nacin text NOT NULL DEFAULT 'novi', kreirano timestamptz NOT NULL DEFAULT now(), kreirao text, kreirao_ime text NOT NULL DEFAULT '',
        velicina integer NOT NULL DEFAULT 0, pdf bytea,
        spremljeno_z timestamptz, z_putanja text NOT NULL DEFAULT '', z_status text NOT NULL DEFAULT '', z_greska text NOT NULL DEFAULT '',
        z_pokusaj timestamptz, pokusaja integer NOT NULL DEFAULT 0)`);
      await pool.query("CREATE INDEX IF NOT EXISTS idx_dokumenti_z_dokument ON dokumenti_z (vrsta, dokument_id, kreirano DESC)");
      await pool.query("CREATE INDEX IF NOT EXISTS idx_dokumenti_z_cekaju ON dokumenti_z (kreirano) WHERE spremljeno_z IS NULL");
      await pool.query("ALTER TABLE dokumenti_z ENABLE ROW LEVEL SECURITY");
      await pool.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON dokumenti_z FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON dokumenti_z FROM authenticated; END IF; END $$");
      const ocisti = () => pool.query(SQL.ocisti).catch(() => {});
      await ocisti();
      setInterval(ocisti, 6 * 60 * 60 * 1000).unref();
    } catch (e) {
      console.error("Greška kod pripreme tablice dokumenata za Z:", e);
    }
  };

  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      console.error("Greška dokumenata za Z:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  const dozvole = async (req) => izracunajDozvoljeneKljuceve(await ucitajPozicijuZaposlenika(req.zaposlenikId));
  // Avans (A-Konto) po id-u u obračunima projekata → { broj, datum, sifra } za naziv datoteke.
  const avansIzObracuna = async (avansId, projekti) => {
    for (const r of (await pool.query(SQL.obracuni)).rows) {
      const a = (r.podaci?.vorauszahlungen || []).find((x) => x?.id === avansId);
      if (a) return { id: a.id, broj: a.racunBroj || "", datum: a.datum || "", sifra: ((projekti || []).find((p) => p.id === r.projekt_id) || {}).sifra || "" };
    }
    return null;
  };
  const javniRed = (r) => ({
    id: r.id, naziv: r.naziv, mapa: OPIS_MAPE[r.mapa] || r.mapa, kreirano: r.kreirano, kreiraoIme: r.kreirao_ime || "",
    status: r.spremljeno_z ? (r.z_status || "spremljeno") : r.z_greska ? "greska" : "ceka", putanja: r.z_putanja || "", greska: r.z_greska || "",
    odustao: !r.spremljeno_z && Number(r.pokusaja) >= MAX_POKUSAJA,
  });

  // ---------------- Aplikacija ----------------
  // Prima PDF dokumenta: { vrsta, dokumentId, pdf (base64), revizija (true = ručno spremanje izmjene) }.
  app.post("/api/dokumenti-z", autentikacija, obradi(async (req, res) => {
    const b = req.body || {};
    const v = VRSTE[b.vrsta];
    if (!v) throw greska(400, "Nepoznata vrsta dokumenta.");
    if (!ID_OBLIK.test(String(b.dokumentId || ""))) throw greska(400, "Neispravan dokument.");
    if (!(await dozvole(req)).pisivo.has(v.kljuc)) throw greska(403, `Vaša pozicija nema ovlaštenje za ${v.opis.toLowerCase()}.`);
    const pdf = dekodirajPdf(b.pdf);
    if (!pdf) throw greska(400, "PDF nije ispravan ili je prevelik (najviše 3,5 MB).");
    const [zapisi, projekti, zaposlenici] = await Promise.all([v.tablica || v.obracun ? null : ucitajKljuc(v.kljuc), b.vrsta === "cmr" || v.obracun ? ucitajKljuc("projekti") : null, ucitajKljuc("zaposlenici")]);
    const zapis = v.tablica
      ? (await pool.query(SQL.planKupaonica, [b.dokumentId])).rows[0]
      : v.obracun ? await avansIzObracuna(b.dokumentId, projekti)
      : (Array.isArray(zapisi) ? zapisi : []).find((x) => x?.id === b.dokumentId);
    if (!zapis) throw greska(404, `${v.opis} nije pronađen(a) u bazi — spremite dokument pa pokušajte ponovno.`);
    const { naziv, mapa, godina } = odrediDokument(b.vrsta, zapis, { projekti: projekti || [] });
    const nacin = b.revizija === true && S_REVIZIJOM_NA_Z.has(b.vrsta) ? "revizija" : "novi";
    const ja = (zaposlenici || []).find((z) => z.id === req.zaposlenikId);
    const id = crypto.randomUUID();
    // Novi PDF istog dokumenta zamjenjuje onaj koji još čeka most (npr. dvaput promijenjen status u minuti).
    await pool.query(SQL.ukloniCekajuce, [b.vrsta, b.dokumentId]);
    await pool.query(SQL.unos, [id, b.vrsta, b.dokumentId, tekst(zapis.broj, 60), naziv, mapa, godina, nacin, req.zaposlenikId || null, ja ? `${ja.ime} ${ja.prezime}` : "", pdf.length, pdf]);
    res.json({ ok: true, id, naziv, mapa: OPIS_MAPE[mapa], nacin });
  }));

  // Zadnje stanje spremanja za svaki dokument jedne vrste: { stanje: { <dokumentId>: { status, naziv, putanja, greska, … } } }.
  app.get("/api/dokumenti-z/stanje", autentikacija, obradi(async (req, res) => {
    const v = VRSTE[req.query.vrsta];
    if (!v) throw greska(400, "Nepoznata vrsta dokumenta.");
    if (!(await dozvole(req)).citljivo.has(v.kljuc)) throw greska(403, `Vaša pozicija nema pristup za ${v.opis.toLowerCase()}.`);
    const r = await pool.query(SQL.stanje, [req.query.vrsta]);
    res.json({ stanje: Object.fromEntries(r.rows.map((x) => [x.dokument_id, javniRed(x)])) });
  }));

  // ---------------- Most (X-Most-Token) ----------------
  app.get("/api/most/dokumenti-z/cekaju", mostAutentikacija, obradi(async (req, res) => {
    const r = await pool.query(SQL.mostCekaju);
    res.json({ dokumenti: r.rows.map((x) => ({ id: x.id, vrsta: x.vrsta, naziv: x.naziv, mapa: x.mapa, godina: Number(x.godina), nacin: x.nacin === "revizija" ? "revizija" : "novi", velicina: Number(x.velicina) || 0 })) });
  }));
  app.get("/api/most/dokumenti-z/:id", mostAutentikacija, obradi(async (req, res) => {
    if (!ID_OBLIK.test(req.params.id)) throw greska(400, "Neispravan dokument.");
    const red = (await pool.query(SQL.jedan, [req.params.id])).rows[0];
    if (!red || !red.pdf) throw greska(404, "Dokument nije pronađen.");
    res.set({ "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff" });
    res.send(red.pdf);
  }));
  // Rezultat mosta: spremljeno (nova datoteka), postoji (datoteka istog imena već je bila na Z: — nije prepisana) ili greska.
  app.post("/api/most/dokumenti-z/:id/rezultat", mostAutentikacija, obradi(async (req, res) => {
    if (!ID_OBLIK.test(req.params.id)) throw greska(400, "Neispravan dokument.");
    const b = req.body || {};
    const r = b.status === "spremljeno" || b.status === "postoji"
      ? await pool.query(SQL.mostSpremljeno, [req.params.id, tekst(b.putanja, 500), b.status, tekst(b.poruka, 300)])
      : await pool.query(SQL.mostGreska, [req.params.id, tekst(b.poruka, 300) || "Nepoznata greška."]);
    if (!r.rowCount) throw greska(404, "Dokument nije pronađen.");
    res.json({ ok: true });
  }));

  return { pripremi };
}

module.exports = { registrirajDokumenteZ, odrediDokument, dekodirajPdf, VRSTE, OPIS_MAPE, MAX_PDF, MAX_POKUSAJA };
