// Financije → "Kto stanje" (od 2027-01): stanje računa po danu kao Excel knjigovodstva "ECON_Kto stanje" + plan novca unaprijed.
// Odluka vlasnika 30.12.2026.: vidi samo on (popis pristupa kartice Banka + šifra Banke), RBA i Deutsche Bank odvojeno, kreće 1.1.2027.
// s donosom stanja izvoda; povijest iz Excela (listovi ECON_2021…2026, RBA) uvezena jednokratno u kto_povijest.
//  • Stvarno: stavke bankovnih izvoda od 1.1.2027. (izvodi.js); plan: otvoreni izlazni i ulazni računi (racuni-knjige.js), plaće iz knjige,
//    ručne stavke (kto_plan) i ispravci očekivanog datuma / sporno / isključeno (kto_postavke "korekcije"). Projekcija prihoda iz isporuka
//    računa se u pregledniku (narudžbe, otpremnice, termini isporuke su u app_data).
const crypto = require("crypto");
const K = require("./kto-izracun");

const NAJVISE_STAVKI_PLANA = 2000;
const NAJVISE_KOREKCIJA = 5000;
const KLJUC_KOREKCIJE = /^[^<>"'`\\\u0000-\u001F]{1,200}$/; // ključ stavke (broj računa može imati bilo koje znakove osim ovih)
const ISO = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const danasZagreb = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zagreb", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const SQL = {
  izvodi: "SELECT racun, podaci FROM bankovni_izvodi WHERE datum >= $1",
  plan: "SELECT id, racun, podaci FROM kto_plan ORDER BY id",
  brojPlana: "SELECT count(*)::int AS n FROM kto_plan",
  spremiPlan: "INSERT INTO kto_plan (id, racun, podaci, izmijenjeno) VALUES ($1, $2, $3, now()) ON CONFLICT (id) DO UPDATE SET racun = EXCLUDED.racun, podaci = EXCLUDED.podaci, izmijenjeno = now()",
  obrisiPlan: "DELETE FROM kto_plan WHERE id = $1",
  postavka: "SELECT vrijednost FROM kto_postavke WHERE kljuc = $1",
  // ispravak jedne stavke bez prepisivanja ostalih (dva istodobna spremanja ne gube jedno drugo)
  postaviKorekciju: "INSERT INTO kto_postavke (kljuc, vrijednost) VALUES ('korekcije', jsonb_build_object($1::text, $2::jsonb)) ON CONFLICT (kljuc) DO UPDATE SET vrijednost = kto_postavke.vrijednost || EXCLUDED.vrijednost RETURNING vrijednost",
  obrisiKorekciju: "UPDATE kto_postavke SET vrijednost = vrijednost - $1::text WHERE kljuc = 'korekcije' RETURNING vrijednost",
  povijestSazetak: "SELECT racun, godina, count(*)::int AS redaka FROM kto_povijest GROUP BY racun, godina",
  povijest: "SELECT podaci FROM kto_povijest WHERE racun = $1 AND godina = $2 ORDER BY rb",
};

function registrirajKtoStanje(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, izvodi, racuniKnjige } = d;

  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS kto_povijest (
        id bigserial PRIMARY KEY, racun text NOT NULL, godina int NOT NULL, rb int NOT NULL, podaci jsonb NOT NULL)`);
      await pool.query("CREATE INDEX IF NOT EXISTS idx_kto_povijest_racun_godina ON kto_povijest (racun, godina, rb)");
      await pool.query("CREATE TABLE IF NOT EXISTS kto_plan (id text PRIMARY KEY, racun text NOT NULL, podaci jsonb NOT NULL, izmijenjeno timestamptz NOT NULL DEFAULT now())");
      await pool.query("CREATE TABLE IF NOT EXISTS kto_postavke (kljuc text PRIMARY KEY, vrijednost jsonb NOT NULL)");
      for (const t of ["kto_povijest", "kto_plan", "kto_postavke"]) {
        await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
        await pool.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${t} FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${t} FROM authenticated; END IF; END $$`);
      }
    } catch (e) { console.error("Greška kod pripreme tablica Kto stanja:", e); }
  };

  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message, ...(e.zakljucano ? { zakljucano: true } : {}) });
      console.error("Greška Kto stanja:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  // Isti pristup kao Banka: popis pristupa + otključana šifra Banke.
  const trazi = async (req) => {
    if (!(await izvodi.smije(req.zaposlenikId))) throw greska(403, "Kto stanje vam nije dostupno.");
    izvodi.trazOtkljucano(req);
  };
  const traziIzmjenu = async (req) => {
    await trazi(req);
    if ((await ucitajPozicijuZaposlenika(req.zaposlenikId))?.samoPregled === true) throw greska(403, "Vaša pozicija ima samo pregled — izmjene nisu moguće.");
  };
  const citajKorekcije = async () => { const v = (await pool.query(SQL.postavka, ["korekcije"])).rows[0]?.vrijednost; return v && typeof v === "object" && !Array.isArray(v) ? v : {}; };
  const sviIzvodi = async () => (await pool.query(SQL.izvodi, ["2000-01-01"])).rows;
  const poRacunu = (rows) => ({ rba: rows.filter((x) => x.racun === "rba"), db: rows.filter((x) => x.racun === "db") });

  app.get("/api/kto/stanje", autentikacija, obradi(async (req, res) => {
    await trazi(req);
    const danas = danasZagreb();
    const [naplata, ulazni, izv, planRows, korekcije, pov] = await Promise.all([
      racuniKnjige.ucitajNaplatu(), racuniKnjige.ucitajUlazne(), sviIzvodi(), pool.query(SQL.plan).then((r) => r.rows), citajKorekcije(),
      pool.query(SQL.povijestSazetak).then((r) => r.rows),
    ]);
    const banka = await izvodi.racuniIzvoda({ samoStanja: true, ucitani: izv });
    const pr = poRacunu(izv);
    const racuni = ["rba", "db"].map((racun) => {
      const st = K.stanjeRacuna(pr[racun], K.KTO_POCETAK);
      return { kljuc: racun, naziv: racun === "rba" ? "RBA" : "Deutsche Bank", ...st, stavke: K.oznaciRacune(st.stavke, racun, naplata, ulazni) };
    });
    const zadnjiRba = racuni[0].zadnji?.datum || "";
    const plan = planRows.map((x) => ({ id: x.id, ...x.podaci, racun: x.racun }));
    // prijedlozi iz izvoda zadnjih mjeseci (stavke s vrstom; plaće bez imena)
    const stavkePoRacunu = Object.fromEntries(["rba", "db"].map((r) => [r, pr[r].flatMap((x) => (x.podaci.stavke || []).map((s) => ({ ...s, datum: s.datum || x.podaci.datumDo || "" })))]));
    res.json({
      danas, pocetak: K.KTO_POCETAK, racuni,
      otvoreno: [...K.planIzlaznih(naplata), ...K.planUlaznih(ulazni), ...K.planPlaca(ulazni.place, zadnjiRba)],
      place: ulazni.place,
      // kupci dospjelo kao na kartici Kupci – potraživanja (neto po kupcu: preplate i odobrenja prebijena), bez podružnice Econ DE
      kupciDospjelo: { iznos: naplata.ukupno?.dospjeloNeto ?? 0, kupaca: (naplata.kupci || []).filter((k) => !k.interni && k.dospjeloNeto > 0.99).length },
      plan, korekcije,
      prijedlozi: K.prijedlozi({ stavkePoRacunu, place: ulazni.place, ulazni, plan, danas }),
      povijest: pov.map((p) => ({ racun: p.racun, godina: Number(p.godina), redaka: Number(p.redaka) })),
      // godine prije početka za koje postoje izvodi (povijest računa bez Excela, npr. Deutsche Bank)
      godineIzvoda: Object.fromEntries(["rba", "db"].map((r) => [r, [...new Set(pr[r].map((x) => Number(String(x.podaci?.datumDo || "").slice(0, 4))).filter((g) => g && g < Number(K.KTO_POCETAK.slice(0, 4))))].sort()])),
      izvori: { specifikacija: naplata.specifikacija, knjiga: ulazni.knjiga },
      // stanja izvoda i most po računu, kao kartica Banka (upozorenja na vrhu Kto stanja)
      banka: Object.fromEntries(banka.map((r) => [r.kljuc, { izvodi: r.izvodi, most: r.most }])),
    });
  }));

  // Povijest jedne godine: retci uvezeni iz Excela (+ izvodi nakon zadnjeg datuma Excela), ili samo izvodi (npr. Deutsche Bank).
  app.get("/api/kto/povijest", autentikacija, obradi(async (req, res) => {
    await trazi(req);
    const racun = String(req.query.racun || ""), godina = Number(req.query.godina);
    if (!["rba", "db"].includes(racun) || !Number.isInteger(godina) || godina < 2000 || godina > 2100) throw greska(400, "Neispravan račun ili godina.");
    const [excel, izv] = await Promise.all([pool.query(SQL.povijest, [racun, godina]).then((r) => r.rows.map((x) => x.podaci)), sviIzvodi()]);
    const izGodine = K.godinaIzIzvoda(poRacunu(izv)[racun], godina);
    let redovi = excel.map((p) => ({ ...p, izvor: "excel" }));
    let iz = [];
    if (izGodine) {
      if (redovi.length) {
        const zadnji = redovi.map((r) => r.datum).filter(Boolean).sort().pop() || "";
        iz = izGodine.stavke.filter((s) => s.datum > zadnji);
      } else {
        redovi = [{ vrsta: "donos", datum: izGodine.donos.datum, duguje: Math.max(0, izGodine.donos.iznos), potrazuje: Math.max(0, -izGodine.donos.iznos), opis: `Donos (početno stanje izvoda ${izGodine.donos.izvod})`, izvor: "izvod" }];
        iz = izGodine.stavke;
      }
    }
    if (iz.length) {
      const [naplata, ulazni] = await Promise.all([racuniKnjige.ucitajNaplatu(), racuniKnjige.ucitajUlazne()]);
      redovi.push(...K.oznaciRacune(iz, racun, naplata, ulazni).map((s) => ({
        vrsta: "stavka", datum: s.datum, izvod: s.izvod, duguje: s.iznos > 0 ? s.iznos : 0, potrazuje: s.iznos < 0 ? -s.iznos : 0,
        opis: s.partner || s.opis, svrha: s.opis, rnBr: s.rnBr || "", rnDatum: s.rnDatum || "", rn: s.rn || "", napomena: "", izvor: "izvod", vrstaIzvoda: s.vrsta,
      })));
    }
    res.json({ racun, godina, valuta: godina <= 2022 ? "HRK" : "EUR", redovi });
  }));

  app.put("/api/kto/plan", autentikacija, obradi(async (req, res) => {
    await traziIzmjenu(req);
    const b = req.body || {};
    const stavka = K.provjeriStavkuPlana(b);
    let id = String(b.id || "");
    if (id && !/^kp-[A-Za-z0-9-]{4,60}$/.test(id)) throw greska(400, "Neispravna stavka.");
    if (!id) {
      if ((await pool.query(SQL.brojPlana)).rows[0]?.n >= NAJVISE_STAVKI_PLANA) throw greska(400, "Previše planiranih stavki.");
      id = `kp-${crypto.randomUUID()}`;
    }
    await pool.query(SQL.spremiPlan, [id, stavka.racun, JSON.stringify(stavka)]);
    res.json({ ok: true, stavka: { id, ...stavka } });
  }));

  app.delete("/api/kto/plan/:id", autentikacija, obradi(async (req, res) => {
    await traziIzmjenu(req);
    const id = String(req.params.id || "");
    if (!/^kp-[A-Za-z0-9-]{4,60}$/.test(id)) throw greska(400, "Neispravna stavka.");
    await pool.query(SQL.obrisiPlan, [id]);
    res.json({ ok: true });
  }));

  // Ispravak stavke plana (račun, plaća, ponavljanje, projekcija): očekivani datum, sporno (ne ulazi u stanje) ili isključeno (skriveno).
  app.put("/api/kto/korekcija", autentikacija, obradi(async (req, res) => {
    await traziIzmjenu(req);
    const b = req.body || {};
    const kljuc = String(b.kljuc || "");
    if (!KLJUC_KOREKCIJE.test(kljuc)) throw greska(400, "Neispravna stavka.");
    const datum = String(b.datum || "");
    if (datum && !ISO.test(datum)) throw greska(400, "Neispravan datum.");
    const status = ["sporno", "iskljuceno"].includes(b.status) ? b.status : "";
    const napomena = String(b.napomena ?? "").replace(/[\u0000-\u001F]/g, " ").trim().slice(0, 300);
    let r;
    if (!datum && !status && !napomena) r = await pool.query(SQL.obrisiKorekciju, [kljuc]);
    else {
      const sve = await citajKorekcije();
      if (!sve[kljuc] && Object.keys(sve).length >= NAJVISE_KOREKCIJA) throw greska(400, "Previše ispravaka.");
      r = await pool.query(SQL.postaviKorekciju, [kljuc, JSON.stringify({ datum, status, napomena, vrijeme: new Date().toISOString() })]);
    }
    const v = r.rows[0]?.vrijednost;
    res.json({ ok: true, korekcije: v && typeof v === "object" && !Array.isArray(v) ? v : {} });
  }));

  return { pripremi };
}

module.exports = { registrirajKtoStanje };
