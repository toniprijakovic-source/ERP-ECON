// Izlazni računi iz Konplasta → fakturirano i zarada po projektu (od 2026-12). SAMO direktor i glavni administrator (nadzor).
//  • most čita Konplastove mape Kipos_dokumenti\1\<god>\Dokumenti_IFA\IFB i \IFZ\<redni broj>\ (UBL XML) — SAMO čita, u Konplast se nikad
//    ne piše — i šalje ih ovamo (POST /api/most/izlazni-racuni). PDF se ne prenosi (original je u Konplastu).
//  • šifra RN-a čita se iz napomene u zaglavlju računa ("RN 170-298", "Projekt: RN 140-934 — …", "RN 60-15; 60-22"). Stavke često spominju
//    i broj projekta naručitelja (npr. "RN 500-65" kod tipskih kupaonica) — to NIJE naš RN, pa se stavke ne gledaju. Projekt se u aplikaciji traži po šifri,
//    pa račun sam "nađe" projekt i kad se projekt upiše kasnije. Direktor/administrator može račun ručno dodijeliti drugom projektu ili označiti
//    da nije projekt (zakup, otpad…).
//  • uz račune ruta daje i sate po projektu te sate i trošak kooperanata (satnica iz Obračuna plaća) — zarada = fakturirano − materijal −
//    vanjski troškovi − rad vlastitih radnika (sati × trošak sata, zadano 30 €/h) − kooperanti. Satnice kooperanata su osjetljive, zato
//    cijela ruta postoji samo za direktora i glavnog administratora, i vraća samo zbroj po projektu (nikad po osobi).
//  • ODOBRENJA KUPCU (Konplast "Obavijest o knjiženju", mapa Dokumenti_IFA\OKI — samo PDF): most šalje zadnji ispis iz mape (PUT
//    /api/most/izlazni-racuni/oki), ovdje se pročita (konplast-primke.js → procitajOki) i spremi kao izlazni račun vrste "odobrenje" s
//    predznakom iz dokumenta (storno odobrenja je plus). RN se uzima s računa na koji se odobrenje poziva (dopuniOdobrenja), pa umanjuje
//    fakturirano tog projekta i u zaradi i u razduženju.
//  • uz račune ruta daje i Konplastove PRIMKE (materijal po RN-u) sa stanjem njihovih računa u ovjeri i granicom ovjere — vidi konplast-primke.js.
const crypto = require("crypto");
const { procitajOki, primkeZaZaradu } = require("./konplast-primke");

const ID_OBLIK = /^[A-Za-z0-9_-]{1,80}$/;
const DATUM = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const IZVOR_KLJUC = /^\d{4}\/(IFB|IFZ)\/[0-9]{1,12}$/;
const IZVOR_OKI = /^\d{4}\/OKI\/[0-9]{1,12}$/;
const NAZIV_DATOTEKE = /^[^\\/:*?"<>|\u0000-\u001F]{1,160}$/;
const SAZETAK = /^[a-f0-9]{64}$/;
const ZADANO = { trosakSata: 30, od: "2026-01-01" };

const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
const datum = (v) => (DATUM.test(String(v || "")) ? String(v) : "");
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
const oibIz = (v) => { const d = String(v || "").replace(/\D/g, ""); return d.length >= 11 ? d.slice(-11) : ""; };
const imeZaposlenika = (z) => (z ? `${z.ime || ""} ${z.prezime || ""}`.trim() : "");

// ---------- Šifra RN-a iz napomene zaglavlja ----------
// "RN 170-298", "RN 24-11-1", "RN 170-298_2" (nastavak iza _ se zanemaruje), "RN 60-15; 60-22; 60-130", "RN 60-92 RN 60-87".
const KOD = String.raw`\d{1,3}-\d{1,3}(?:-\d{1,3})?`;
const RN_IZRAZ = new RegExp(String.raw`\bRN\s*[-:.]?\s*(${KOD}(?:\s*[;,]\s*${KOD})*)`, "gi");
function rnIzTeksta(t) {
  const out = [];
  for (const m of String(t || "").matchAll(RN_IZRAZ)) {
    m[1].split(/\s*[;,]\s*/).forEach((k) => { if (k && !out.includes(k)) out.push(k); });
  }
  return out.slice(0, 10);
}

// ---------- Storno računa (Konplast: novi IFB s minusom i napomenom "Storno računa br. 38/1/15") ----------
// Storno nema RN u zaglavlju; bez veze bi završio među "Računima bez projekta", a izvorni račun bi projektu i dalje davao prihod (dvaput
// fakturirano). Veza na izvorni račun čita se iz napomene, pa storno preuzima RN i kupca kao odobrenje (dopuniOdobrenja).
const STORNO_IZRAZ = /storno\s+ra[čc]una\s*(?:br(?:oj)?\.?)?\s*:?\s*(\d{1,6}(?:\/\d{1,6}){0,3})/i;
function vezaStorna(napomene) {
  const m = (Array.isArray(napomene) ? napomene : [napomene]).join(" | ").match(STORNO_IZRAZ);
  return m ? { vrsta: "", broj: m[1] } : null;
}

// ---------- Odobrenje (OKI) i storno → RN i kupac s računa na koji se poziva ----------
// redovi = [{ podaci, ... }] iz izlazni_racuni. Odobrenje nosi podaci.vezaRacun { vrsta: "IFB" | "IFZ" | "", broj: "179/1/15" ili "60" };
// storno računa vezu ima samo u napomeni (vezaStorna). Traži se račun iste godine (po izvoru "2026/IFB/…"), inače bilo koje; kratki broj
// "60" = račun "60/…". Vraća nove retke (ulaz se ne mijenja).
function dopuniOdobrenja(redovi) {
  const veza = (r) => r.podaci?.vezaRacun || (r.podaci?.vrsta === "odobrenje" ? vezaStorna(r.podaci?.napomene) : null);
  const racuni = (redovi || []).filter((r) => !veza(r) && r.podaci?.broj);
  const godina = (r) => String(r.podaci?.izvor?.kljuc || "").slice(0, 4);
  const vrstaIzvora = (r) => String(r.podaci?.izvor?.kljuc || "").split("/")[1] || "";
  return (redovi || []).map((r) => {
    const v = veza(r);
    if (!v?.broj) return r;
    const odgovara = (x) => (!v.vrsta || vrstaIzvora(x) === v.vrsta) && (v.broj.includes("/") ? x.podaci.broj === v.broj : String(x.podaci.broj).startsWith(`${v.broj}/`));
    const kandidati = racuni.filter(odgovara);
    const ref = kandidati.find((x) => godina(x) === godina(r)) || kandidati[0];
    if (!ref) return r;
    const rn = rnIzTeksta((ref.podaci.napomene || []).join(" | "));
    const dodatak = `po računu ${ref.podaci.broj}${rn.length ? ` — RN ${rn.join("; ")}` : ""}`;
    return { ...r, podaci: { ...r.podaci, napomene: [...(r.podaci.napomene || []), dodatak], kupac: r.podaci.kupac?.naziv ? r.podaci.kupac : { ...(r.podaci.kupac || {}), naziv: ref.podaci.kupac?.naziv || "" }, vezaRacunId: ref.id || "" } };
  });
}

// ---------- Podaci računa iz mosta → dopušteni oblik ----------
function ocistiIzlazni(u) {
  const napomene = (Array.isArray(u?.napomene) ? u.napomene : [u?.napomena]).map((x) => tekst(x, 600)).filter(Boolean).slice(0, 10);
  return {
    vrsta: u?.vrsta === "odobrenje" ? "odobrenje" : "racun",
    broj: tekst(u?.broj, 80), datum: datum(u?.datum), dospijece: datum(u?.dospijece), valuta: tekst(u?.valuta, 3) || "EUR",
    kupac: { oib: oibIz(u?.kupac?.oib), naziv: tekst(u?.kupac?.naziv, 200) },
    iznosi: { neto: r2(u?.iznosi?.neto), pdv: r2(u?.iznosi?.pdv), ukupno: r2(u?.iznosi?.ukupno) },
    napomene,
    stavke: (Array.isArray(u?.stavke) ? u.stavke : []).slice(0, 150).map((s) => ({ naziv: tekst(s?.naziv, 200), kolicina: r4(s?.kolicina), jm: tekst(s?.jm, 12), iznos: r2(s?.iznos) })),
  };
}

// ---------- Sati po projektu i trošak kooperanata ----------
// Ista raspodjela kao Obračun plaća → Kooperanti → trošak po projektima (server.js, /api/obracun/kooperanti-po-projektima): redak sati ide na
// projekt naloga; stalni posao s upisanim projektom (utovar, prijevozi…) na taj projekt. Kooperant = pozicija nazvana "Kooperant", trošak =
// sati × njegova satnica (satnicaKooperant, ista kao u obračunu). Vraća samo zbroj po projektu.
function satiPoProjektima({ zaposlenici, pozicije, sati, nalozi, projekti }) {
  const pozKoop = new Set((pozicije || []).filter((p) => String(p.naziv || "").trim().toLowerCase() === "kooperant").map((p) => p.id));
  const satnica = new Map((zaposlenici || []).filter((z) => pozKoop.has(z.pozicijaId)).map((z) => [z.id, Number(z.satnicaKooperant) || 0]));
  const projektNaloga = new Map((nalozi || []).map((n) => [n.id, n.projektId || ""]));
  const postoji = new Set((projekti || []).map((p) => p.id));
  const out = {};
  (sati || []).forEach((s) => {
    const h = Number(s.sati) || 0;
    if (!(h > 0)) return;
    const projektId = projektNaloga.has(s.radniNalogId) ? projektNaloga.get(s.radniNalogId) : s.projektId;
    if (!projektId || !postoji.has(projektId)) return;
    const e = out[projektId] || (out[projektId] = { sati: 0, satiKooperanata: 0, trosakKooperanata: 0 });
    e.sati += h;
    if (satnica.has(s.zaposlenikId)) { e.satiKooperanata += h; e.trosakKooperanata += h * satnica.get(s.zaposlenikId); }
  });
  Object.values(out).forEach((e) => { e.sati = r2(e.sati); e.satiKooperanata = r2(e.satiKooperanata); e.trosakKooperanata = r2(e.trosakKooperanata); });
  return out;
}

const SQL = {
  poIzvoru: "SELECT id, sazetak FROM izlazni_racuni WHERE izvor_kljuc = $1",
  unos: "INSERT INTO izlazni_racuni (id, izvor_kljuc, sazetak, vrsta, datum, broj, kupac_oib, podaci) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
  izmjenaIzvora: "UPDATE izlazni_racuni SET sazetak = $2, vrsta = $3, datum = $4, broj = $5, kupac_oib = $6, podaci = $7, izmijenjeno = now() WHERE id = $1",
  popis: "SELECT id, izvor_kljuc, datum, podaci, rucno, primljeno FROM izlazni_racuni WHERE datum >= $1 ORDER BY datum DESC, broj DESC LIMIT 5000",
  sviZaVezu: "SELECT id, izvor_kljuc, datum, podaci FROM izlazni_racuni WHERE vrsta = 'racun' AND datum < $1",
  rucno: "UPDATE izlazni_racuni SET rucno = $2, izmijenjeno = now() WHERE id = $1",
  postavke: "SELECT kljuc, vrijednost FROM izlazni_racuni_postavke",
  spremiPostavku: "INSERT INTO izlazni_racuni_postavke (kljuc, vrijednost) VALUES ($1, $2) ON CONFLICT (kljuc) DO UPDATE SET vrijednost = EXCLUDED.vrijednost",
};

function registrirajIzlazneRacune(app, d) {
  const { pool, express, autentikacija, ucitajPozicijuZaposlenika, ucitajKljuc, mostAutentikacija, tekstPdfa, pozicijeNadzor = [] } = d;

  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS izlazni_racuni (
        id text PRIMARY KEY, izvor_kljuc text NOT NULL, sazetak text NOT NULL DEFAULT '', vrsta text NOT NULL DEFAULT 'racun',
        datum text NOT NULL DEFAULT '', broj text NOT NULL DEFAULT '', kupac_oib text NOT NULL DEFAULT '', podaci jsonb NOT NULL, rucno jsonb,
        primljeno timestamptz NOT NULL DEFAULT now(), izmijenjeno timestamptz NOT NULL DEFAULT now())`);
      await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_izlazni_racuni_izvor ON izlazni_racuni (izvor_kljuc)");
      await pool.query("CREATE INDEX IF NOT EXISTS idx_izlazni_racuni_datum ON izlazni_racuni (datum)");
      await pool.query("CREATE TABLE IF NOT EXISTS izlazni_racuni_postavke (kljuc text PRIMARY KEY, vrijednost jsonb NOT NULL)");
      for (const t of ["izlazni_racuni", "izlazni_racuni_postavke"]) {
        await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
        await pool.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${t} FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${t} FROM authenticated; END IF; END $$`);
      }
    } catch (e) {
      console.error("Greška kod pripreme tablica izlaznih računa:", e);
    }
  };

  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      console.error("Greška izlaznih računa:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };

  const citajPostavke = async () => {
    const m = Object.fromEntries((await pool.query(SQL.postavke)).rows.map((x) => [x.kljuc, x.vrijednost]));
    const t = Number(m.trosakSata);
    return { trosakSata: Number.isFinite(t) && t >= 0 ? t : ZADANO.trosakSata, od: datum(m.od) || ZADANO.od };
  };

  const trazNadzor = async (req) => {
    const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
    if (!pozicijeNadzor.includes(pozicija?.id)) throw greska(403, "Fakturirano i zaradu po projektu vide samo direktor i glavni administrator.");
  };

  // ---------- Aplikacija (samo direktor i glavni administrator) ----------
  app.get("/api/izlazni-racuni", autentikacija, obradi(async (req, res) => {
    await trazNadzor(req);
    const postavke = await citajPostavke();
    const [redovi, starijiZaVezu, zaposlenici, pozicije, sati, nalozi, projekti, primke] = await Promise.all([
      pool.query(SQL.popis, [postavke.od]).then((r) => r.rows), pool.query(SQL.sviZaVezu, [postavke.od]).then((r) => r.rows),
      ...["zaposlenici", "pozicijeZaposlenika", "satiPoNalogu", "radniNalozi", "projekti"].map(ucitajKljuc), primkeZaZaradu(pool),
    ]);
    // Odobrenje se može pozivati na račun prije datuma "od" — taj se račun koristi samo za vezu, ne prikazuje se.
    const sIds = new Set(redovi.map((r) => r.id));
    const dopunjeni = dopuniOdobrenja([...redovi, ...starijiZaVezu.filter((r) => !sIds.has(r.id))]).filter((r) => sIds.has(r.id));
    const racuni = dopunjeni.map((r) => {
      const p = r.podaci || {};
      return {
        id: r.id, izvor: r.izvor_kljuc, vrsta: p.vrsta, dokument: p.dokument || "", datum: r.datum, broj: p.broj, dospijece: p.dospijece, kupac: p.kupac || {}, iznosi: p.iznosi || {},
        napomena: (p.napomene || []).join(" | "), rnovi: rnIzTeksta((p.napomene || []).join(" | ")), stavke: p.stavke || [], rucno: r.rucno || null,
        vezaRacun: p.vezaRacun || null, primljeno: r.primljeno,
      };
    });
    res.json({ racuni, postavke, sati: satiPoProjektima({ zaposlenici, pozicije, sati, nalozi, projekti }), primke: primke.primke, granicaPrimki: primke.granica });
  }));

  app.put("/api/izlazni-racuni/postavke", autentikacija, obradi(async (req, res) => {
    await trazNadzor(req);
    const t = Number(req.body?.trosakSata);
    if (!Number.isFinite(t) || t < 0 || t > 500) throw greska(400, "Trošak sata mora biti broj između 0 i 500 €/h.");
    await pool.query(SQL.spremiPostavku, ["trosakSata", JSON.stringify(r2(t))]);
    res.json({ ok: true, postavke: await citajPostavke() });
  }));

  // Ručna dodjela: { projektId: "<id>" } = taj projekt, { projektId: "" } = nije projekt (ne ulazi u zaradu), { projektId: null } = automatski po RN-u.
  app.put("/api/izlazni-racuni/:id", autentikacija, obradi(async (req, res) => {
    await trazNadzor(req);
    const id = String(req.params.id || "");
    if (!ID_OBLIK.test(id)) throw greska(400, "Neispravan račun.");
    const v = req.body?.projektId;
    let rucno = null;
    if (v !== null && v !== undefined) {
      const projektId = String(v);
      if (projektId && !((await ucitajKljuc("projekti")) || []).some((p) => p.id === projektId)) throw greska(400, "Projekt ne postoji.");
      const ja = ((await ucitajKljuc("zaposlenici")) || []).find((z) => z.id === req.zaposlenikId);
      rucno = { projektId, tko: imeZaposlenika(ja), vrijeme: new Date().toISOString() };
    }
    const r = await pool.query(SQL.rucno, [id, rucno === null ? null : JSON.stringify(rucno)]);
    if (!r.rowCount) throw greska(404, "Račun ne postoji.");
    res.json({ ok: true, rucno });
  }));

  // ---------- Most ----------
  app.get("/api/most/izlazni-racuni/postavke", mostAutentikacija, obradi(async (req, res) => {
    res.json({ od: (await citajPostavke()).od });
  }));

  app.post("/api/most/izlazni-racuni", mostAutentikacija, obradi(async (req, res) => {
    const b = req.body || {};
    const izvorKljuc = String(b.izvorKljuc || "");
    if (!IZVOR_KLJUC.test(izvorKljuc)) throw greska(400, "Neispravan izvor računa.");
    const sazetak = SAZETAK.test(String(b.sazetak || "")) ? String(b.sazetak) : "";
    if (!sazetak) throw greska(400, "Nedostaje sažetak XML-a.");
    const racun = ocistiIzlazni(b.racun);
    if (!racun.datum) throw greska(400, "Račun nema datum.");
    const podaci = { ...racun, izvor: { kljuc: izvorKljuc, xml: tekst(b.xmlNaziv, 120) } };
    const postojeci = (await pool.query(SQL.poIzvoru, [izvorKljuc])).rows[0];
    if (postojeci) {
      if (postojeci.sazetak === sazetak) return res.json({ id: postojeci.id, stanje: "isti" });
      await pool.query(SQL.izmjenaIzvora, [postojeci.id, sazetak, racun.vrsta, racun.datum, racun.broj, racun.kupac.oib, JSON.stringify(podaci)]);
      return res.json({ id: postojeci.id, stanje: "izmijenjen" });
    }
    const id = crypto.randomUUID();
    await pool.query(SQL.unos, [id, izvorKljuc, sazetak, racun.vrsta, racun.datum, racun.broj, racun.kupac.oib, JSON.stringify(podaci)]);
    res.json({ id, stanje: "novi" });
  }));

  // Odobrenje kupcu (OKI, samo PDF): PUT /api/most/izlazni-racuni/oki?kljuc=2026/OKI/000004&naziv=<zadnji ispis>.pdf — tijelo je PDF.
  if (express && tekstPdfa) {
    app.put("/api/most/izlazni-racuni/oki", mostAutentikacija, express.raw({ type: () => true, limit: 10 * 1024 * 1024 }), obradi(async (req, res) => {
      const izvorKljuc = String(req.query.kljuc || "");
      const naziv = String(req.query.naziv || "");
      if (!IZVOR_OKI.test(izvorKljuc)) throw greska(400, "Neispravan izvor obavijesti o knjiženju.");
      if (!NAZIV_DATOTEKE.test(naziv) || !/\.pdf$/i.test(naziv)) throw greska(400, "Neispravan naziv datoteke.");
      const bajtovi = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bajtovi.length < 5 || bajtovi.subarray(0, 5).toString("latin1") !== "%PDF-") throw greska(400, "Obavijest o knjiženju nije PDF.");
      const sazetak = crypto.createHash("sha256").update(bajtovi).digest("hex");
      const postojeci = (await pool.query(SQL.poIzvoru, [izvorKljuc])).rows[0];
      if (postojeci?.sazetak === sazetak) return res.json({ id: postojeci.id, stanje: "isti" });
      const oki = procitajOki(await tekstPdfa(bajtovi));
      if (!oki.datum) throw greska(400, "Obavijest o knjiženju nema datum.");
      const podaci = { ...oki, izvor: { kljuc: izvorKljuc, pdf: naziv } };
      if (postojeci) {
        await pool.query(SQL.izmjenaIzvora, [postojeci.id, sazetak, oki.vrsta, oki.datum, oki.broj, oki.kupac.oib, JSON.stringify(podaci)]);
        return res.json({ id: postojeci.id, stanje: "izmijenjen" });
      }
      const id = crypto.randomUUID();
      await pool.query(SQL.unos, [id, izvorKljuc, sazetak, oki.vrsta, oki.datum, oki.broj, oki.kupac.oib, JSON.stringify(podaci)]);
      res.json({ id, stanje: "novi" });
    }));
  }

  return { pripremi };
}

module.exports = { registrirajIzlazneRacune, rnIzTeksta, ocistiIzlazni, satiPoProjektima, dopuniOdobrenja, vezaStorna, ZADANO };
