// Financije → "Računi naplata" (izlazni) i "Računi ulazni" (od 2026-12). Izračun: racuni-izracun.js.
//  • Most svakih 5 min provjerava dvije tablice na Z: (samo čita) i kad se promijene šalje njihove retke (prvih 14 stupaca):
//      izlazni = Fakture_Specifikacija_<god>.xls (vodi knjigovodstvo naplate), list "<god>";  ulazni = Econ_Racuni_<god>.xlsx (vodi knjigovodstvo ulaznih), prvi list.
//    Spremaju se u knjige_izvori (zadnja inačica po vrsti i godini). Pravila tumačenja žive u racuni-izracun.js — mijenjaju se bez restarta mosta.
//  • Uz to: izlazni računi iz ERP-a (izlazni_racuni) i stavke bankovnih izvoda (bankovni_izvodi): priljevi za naplatu, odljevi za ulazne.
//  • Pristup: popis po osobi (racuni_postavke "pristup"); prazan popis = glavni administrator, koji se pri prvom otvaranju upisuje na popis
//    (pristup tada ne ovisi o poziciji). Podaci i izmjena pristupa traže i otključanu Banku (šifra Banke, token X-Banka-Token, izvodi.js) —
//    kartice pokazuju stavke bankovnih izvoda (odluka vlasnika 22.12.2026.).
//    Odluka vlasnika 22.12.2026.: za sada samo on; kasnije knjigovodstvo (naplata, ulazni).
//  • Od 30.12.2026. (Financije → Novac, jedan popis): pristup = popis pristupa kartice Banka (izvodi.js smije, d.smijeNovac). Popis u
//    racuni_postavke "pristup" se više ne koristi ni ne mijenja (PUT /api/racuni/pristup → 410).
const { procitajSpecifikaciju, izracunNaplate, procitajKnjiguUlaznih, izracunUlaznih, procitajPlaceKnjige } = require("./racuni-izracun");

const ADMIN_POZICIJA = "poz-administrator";
const VRSTE = ["izlazni", "ulazni"];
const ID_OBLIK = /^[A-Za-z0-9_-]{1,80}$/;
const NAJVISE_REDAKA = 30000, NAJVISE_STUPACA = 16;
const POCETAK_IZVODA_RBA = "2026-08-07"; // prvi XML izvod RBA — prije toga plaćanja samo iz specifikacije / knjige

const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ").trim().slice(0, max);
const imeZaposlenika = (z) => (z ? `${z.ime || ""} ${z.prezime || ""}`.trim() : "");
const normIme = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toUpperCase().replace(/[^A-Z0-9]+/g, "");
const danasZagreb = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zagreb", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

// Retci iz mosta → samo brojevi i kratki tekstovi, najviše 16 stupaca.
function ocistiRetke(redovi) {
  if (!Array.isArray(redovi) || redovi.length > NAJVISE_REDAKA) throw greska(400, "Neispravni retci tablice.");
  return redovi.map((z) => (Array.isArray(z) ? z.slice(0, NAJVISE_STUPACA).map((v) => (typeof v === "number" && Number.isFinite(v) ? v : tekst(v, 200))) : []));
}

const SQL = {
  spremiIzvor: `INSERT INTO knjige_izvori (vrsta, godina, datoteka, izmijenjeno_datoteke, sazetak, redovi, primljeno) VALUES ($1,$2,$3,$4,$5,$6, now())
    ON CONFLICT (vrsta, godina) DO UPDATE SET datoteka = EXCLUDED.datoteka, izmijenjeno_datoteke = EXCLUDED.izmijenjeno_datoteke, sazetak = EXCLUDED.sazetak, redovi = EXCLUDED.redovi, primljeno = now()`,
  sazetakIzvora: "SELECT sazetak FROM knjige_izvori WHERE vrsta = $1 AND godina = $2",
  izvori: "SELECT godina, datoteka, izmijenjeno_datoteke, redovi, primljeno FROM knjige_izvori WHERE vrsta = $1 ORDER BY godina DESC LIMIT 2",
  izlazni: "SELECT podaci FROM izlazni_racuni WHERE datum >= $1",
  izvodi: "SELECT racun, podaci FROM bankovni_izvodi WHERE datum >= $1",
  postavka: "SELECT vrijednost FROM racuni_postavke WHERE kljuc = $1",
  spremiPostavku: "INSERT INTO racuni_postavke (kljuc, vrijednost) VALUES ($1, $2) ON CONFLICT (kljuc) DO UPDATE SET vrijednost = EXCLUDED.vrijednost",
};

function registrirajRacuneKnjige(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, ucitajKljuc, mostAutentikacija, smijeNovac } = d;
  // bez funkcije za šifru Banke (npr. stari poziv) kartice se ne otvaraju — sigurnija strana
  const trazOtkljucanuBanku = d.trazOtkljucanuBanku || (() => { throw Object.assign(greska(423, "Banka je zaključana — upišite šifru."), { zakljucano: true }); });

  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS knjige_izvori (
        vrsta text NOT NULL, godina int NOT NULL, datoteka text NOT NULL DEFAULT '', izmijenjeno_datoteke text NOT NULL DEFAULT '',
        sazetak text NOT NULL DEFAULT '', redovi jsonb NOT NULL, primljeno timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (vrsta, godina))`);
      await pool.query("CREATE TABLE IF NOT EXISTS racuni_postavke (kljuc text PRIMARY KEY, vrijednost jsonb NOT NULL)");
      for (const t of ["knjige_izvori", "racuni_postavke"]) {
        await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
        await pool.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${t} FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${t} FROM authenticated; END IF; END $$`);
      }
    } catch (e) { console.error("Greška kod pripreme tablica računa (knjige):", e); }
  };

  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message, ...(e.zakljucano ? { zakljucano: true } : {}) });
      console.error("Greška računa (naplata/ulazni):", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };

  const citajPristup = async () => {
    const v = (await pool.query(SQL.postavka, ["pristup"])).rows[0]?.vrijednost;
    return { ids: Array.isArray(v?.ids) ? v.ids.filter((x) => ID_OBLIK.test(String(x))) : [], tko: v?.tko || "", vrijeme: v?.vrijeme || "" };
  };
  const smije = async (id) => {
    if (smijeNovac) return smijeNovac(id);
    const p = await citajPristup();
    if (p.ids.length) return p.ids.includes(id);
    return (await ucitajPozicijuZaposlenika(id))?.id === ADMIN_POZICIJA;
  };
  const trazPristup = async (req) => {
    if (!(await smije(req.zaposlenikId))) throw greska(403, "Kartice Novca (kupci i dobavljači) nisu vam dostupne.");
    if (!smijeNovac && !(await citajPristup()).ids.length) {
      const zap = (await ucitajKljuc("zaposlenici")) || [];
      const v = { ids: [req.zaposlenikId], tko: `${imeZaposlenika(zap.find((z) => z.id === req.zaposlenikId))} (automatski, prvo otvaranje)`, vrijeme: new Date().toISOString() };
      await pool.query(SQL.spremiPostavku, ["pristup", JSON.stringify(v)]);
    }
  };
  // Najnovija godina i (ako postoji) prethodna: na prijelazu godine otvoreni računi prošle godine ne smiju nestati dok se ne prenesu.
  const ucitajIzvore = async (vrsta) => {
    const rows = (await pool.query(SQL.izvori, [vrsta])).rows;
    const novi = rows[0] || null;
    const stari = novi && rows[1] && rows[1].godina === novi.godina - 1 ? rows[1] : null;
    return { novi, stari, godina: novi?.godina || Number(danasZagreb().slice(0, 4)) };
  };
  const opisIzvora = (row) => (row ? { godina: row.godina, datoteka: row.datoteka, izmijenjenoDatoteke: row.izmijenjeno_datoteke, primljeno: row.primljeno, redaka: (row.redovi || []).length } : null);
  const stavkeIzvoda = async (od) => (await pool.query(SQL.izvodi, [od])).rows.flatMap((x) => (x.podaci?.stavke || []).map((s) => ({ ...s, racun: x.racun })));
  const podaciPristupa = async (req) => {
    const p = await citajPristup();
    const zap = (await ucitajKljuc("zaposlenici")) || [];
    return {
      osobe: p.ids.map((id) => ({ id, ime: imeZaposlenika(zap.find((z) => z.id === id)) || id })), tko: p.tko, vrijeme: p.vrijeme,
      kandidati: zap.filter((z) => z.status === "Aktivan" && z.prijavaUAplikaciju).map((z) => ({ id: z.id, ime: imeZaposlenika(z) })).sort((a, b) => a.ime.localeCompare(b.ime, "hr")),
      ja: req.zaposlenikId,
    };
  };

  // ---------- Aplikacija ----------
  app.get("/api/racuni/smijem", autentikacija, obradi(async (req, res) => { res.json({ smije: await smije(req.zaposlenikId) }); }));

  // Naplata i ulazni računi kao na karticama — i za Kto stanje (kto-stanje.js), koje samo provjerava pristup.
  const ucitajNaplatu = async () => {
    const { novi, stari, godina } = await ucitajIzvore("izlazni");
    const odGodine = stari ? godina - 1 : godina;
    const [izlazni, stavke] = await Promise.all([
      pool.query(SQL.izlazni, [`${odGodine}-01-01`]).then((r) => r.rows.map((x) => x.podaci)), stavkeIzvoda(`${godina - 1}-01-01`),
    ]);
    // Specifikacija: najnovija godina; računi iz prethodne godine koji u novoj nisu preneseni ostaju iz stare tablice.
    const specNova = procitajSpecifikaciju(novi?.redovi || [], godina);
    const spec = { ...specNova, racuni: [...specNova.racuni] };
    if (stari) {
      // isti broj i godina = prenesen račun (vrijedi nova tablica); prenesen redak bez datuma dobije godinu nove tablice, pa se tada
      // prepoznaje po broju i kupcu
      const kljucevi = new Set(specNova.racuni.map((r) => `${r.broj}|${r.godina}`));
      const bezDatuma = new Set(specNova.racuni.filter((r) => !r.datum).map((r) => `${r.broj}|${normIme(r.kupac)}`));
      spec.racuni.push(...procitajSpecifikaciju(stari.redovi || [], stari.godina).racuni.filter((r) => !kljucevi.has(`${r.broj}|${r.godina}`) && !bezDatuma.has(`${r.broj}|${normIme(r.kupac)}`)));
    }
    const n = izracunNaplate({ izlazni, spec, uplate: stavke.filter((s) => s.iznos > 0), danas: danasZagreb(), pocetakIzvoda: POCETAK_IZVODA_RBA });
    return { ...n, specifikacija: opisIzvora(novi), prethodnaSpecifikacija: opisIzvora(stari), pocetakIzvoda: POCETAK_IZVODA_RBA };
  };
  const ucitajUlazne = async () => {
    const { novi, stari, godina } = await ucitajIzvore("ulazni");
    const stavke = await stavkeIzvoda(`${stari ? godina - 1 : godina}-01-01`);
    // Knjiga nove godine + računi prethodne godine (isti dobavljač i broj: vrijedi nova knjiga).
    const racuni = procitajKnjiguUlaznih(novi?.redovi || []);
    if (stari) {
      const k = (r) => `${normIme(r.dobavljac)}|${String(r.broj).toUpperCase().replace(/\s+/g, "")}|${(r.datumRacuna || "").slice(0, 4)}`;
      const kljucevi = new Set(racuni.map(k));
      racuni.push(...procitajKnjiguUlaznih(stari.redovi || []).filter((r) => !kljucevi.has(k(r))));
    }
    const u = izracunUlaznih({ racuni, isplate: stavke.filter((s) => s.iznos < 0 && s.racun === "rba"), danas: danasZagreb(), pocetakIzvoda: POCETAK_IZVODA_RBA });
    // plaće iz knjige (retci bez broja računa) — nova i prethodna godina; isti mjesec obračuna vrijedi iz nove
    const place = procitajPlaceKnjige(novi?.redovi || []);
    if (stari) { const mj = new Set(place.map((p) => p.mjesec)); place.unshift(...procitajPlaceKnjige(stari.redovi || []).filter((p) => !mj.has(p.mjesec))); }
    return { ...u, place, knjiga: opisIzvora(novi), prethodnaKnjiga: opisIzvora(stari), pocetakIzvoda: POCETAK_IZVODA_RBA };
  };

  app.get("/api/racuni/naplata", autentikacija, obradi(async (req, res) => {
    await trazPristup(req);
    trazOtkljucanuBanku(req);
    res.json({ ...(await ucitajNaplatu()), ...(smijeNovac ? { pristupNovca: true } : { pristup: await podaciPristupa(req) }) });
  }));

  app.get("/api/racuni/ulazni", autentikacija, obradi(async (req, res) => {
    await trazPristup(req);
    trazOtkljucanuBanku(req);
    const u = await ucitajUlazne();
    delete u.place;
    res.json(u);
  }));

  app.put("/api/racuni/pristup", autentikacija, obradi(async (req, res) => {
    if (smijeNovac) throw greska(410, "Pristup Novcu uređuje se na kartici Banka – izvodi (jedan popis za sve kartice Novca).");
    await trazPristup(req);
    trazOtkljucanuBanku(req);
    if ((await ucitajPozicijuZaposlenika(req.zaposlenikId))?.samoPregled === true) throw greska(403, "Vaša pozicija ima samo pregled — izmjene nisu moguće.");
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))];
    if (!ids.length || ids.length > 20 || ids.some((x) => !ID_OBLIK.test(x))) throw greska(400, "Odaberite od 1 do 20 osoba.");
    if (!ids.includes(req.zaposlenikId)) throw greska(400, "Sebe ne možete maknuti s popisa.");
    const zap = (await ucitajKljuc("zaposlenici")) || [];
    if (ids.some((id) => !zap.some((z) => z.id === id && z.status === "Aktivan" && z.prijavaUAplikaciju))) throw greska(400, "Pristup se može dati samo aktivnim osobama s prijavom u aplikaciju.");
    await pool.query(SQL.spremiPostavku, ["pristup", JSON.stringify({ ids, tko: imeZaposlenika(zap.find((z) => z.id === req.zaposlenikId)), vrijeme: new Date().toISOString() })]);
    res.json({ ok: true });
  }));

  // ---------- Most ----------
  app.get("/api/most/knjige/postavke", mostAutentikacija, obradi(async (req, res) => { res.json({ vrste: VRSTE }); }));

  // { vrsta, godina, datoteka, izmijenjeno, sazetak, redovi } — sprema se samo kad se sažetak promijeni.
  app.post("/api/most/knjige", mostAutentikacija, obradi(async (req, res) => {
    const b = req.body || {};
    const vrsta = String(b.vrsta || "");
    const godina = Number(b.godina);
    if (!VRSTE.includes(vrsta)) throw greska(400, "Nepoznata vrsta tablice.");
    if (!Number.isInteger(godina) || godina < 2020 || godina > 2100) throw greska(400, "Neispravna godina.");
    const sazetak = /^[a-f0-9]{64}$/.test(String(b.sazetak || "")) ? String(b.sazetak) : "";
    if (!sazetak) throw greska(400, "Nedostaje sažetak datoteke.");
    const postojeci = (await pool.query(SQL.sazetakIzvora, [vrsta, godina])).rows[0];
    if (postojeci?.sazetak === sazetak) return res.json({ stanje: "isti" });
    const redovi = ocistiRetke(b.redovi);
    await pool.query(SQL.spremiIzvor, [vrsta, godina, tekst(b.datoteka, 300), tekst(b.izmijenjeno, 40), sazetak, JSON.stringify(redovi)]);
    res.json({ stanje: postojeci ? "izmijenjen" : "novi", redaka: redovi.length });
  }));

  return { pripremi, ucitajNaplatu, ucitajUlazne };
}

module.exports = { registrirajRacuneKnjige, ocistiRetke };
