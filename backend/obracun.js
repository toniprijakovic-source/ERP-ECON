// Obračun po situacijama (Aufmaß / Abrechnung) po projektu — zamjena za Excel "<RN>_Aufmaß, Abrechnungsblatt.xls" (vidi frontend/src/obracunSituacija.js).
//  • jedan dokument po projektu u tablici obracun_projekta (stvara se pri pokretanju, kao razduzenja); NIJE u app_data, pa ga zastarjeli
//    preglednik ne može prepisati cijelim popisom projekata, a spremanje projekta ne dira obračun
//  • čitanje: tko smije čitati projekte; spremanje: tko smije mijenjati projekte (isti uvjet kao detalj projekta)
//  • zaštita od zastarjelih kopija: spremanje nosi verziju koju je preglednik učitao; ako je u međuvremenu netko spremio novu → 409 + trenutno stanje
//  • fakturirani obračunski list se ne mijenja: dok ostaje "fakturirano", poslužitelj zadržava spremljene redove, snimku i iznos računa;
//    ne može se ni obrisati (najprije se vrati status)
const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
const ID = /^[A-Za-z0-9_-]{1,60}$/;
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const STATUSI = ["nacrt", "poslano", "potvrdjeno", "fakturirano"];
const VRSTE_GRUPA = ["ugovor", "nachtrag"];
const MAX = { zaglavlje: 8, grupe: 40, stavke: 600, listovi: 80, redovi: 12, linije: 3000, bajtova: 1500000 };
const broj = (v, min = -1e10, max = 1e10) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : 0; };
const datum = (v) => (DATUM.test(String(v || "")) ? String(v) : "");
const id = (v) => { const s = String(v || ""); if (!ID.test(s)) throw greska(400, "Neispravan identifikator u obračunu."); return s; };

function ocistiRed(r) { return { kolicina: broj(r?.kolicina), posto: broj(r?.posto, 0, 100), dodatak: tekst(r?.dodatak, 120) }; }
function ocistiSnimku(s) {
  if (!s || typeof s !== "object") return null;
  let linija = 0;
  const grupe = (Array.isArray(s.grupe) ? s.grupe : []).slice(0, MAX.grupe).map((g) => ({
    id: tekst(g?.id, 60), naziv: tekst(g?.naziv, 120), vrsta: VRSTE_GRUPA.includes(g?.vrsta) ? g.vrsta : "ugovor", zbroj: broj(g?.zbroj),
    linije: (Array.isArray(g?.linije) ? g.linije : []).filter(() => ++linija <= MAX.linije).map((l) => (l?.tip === "naslov"
      ? { tip: "naslov", pozicija: tekst(l.pozicija, 30), opis: tekst(l.opis, 600) }
      : { tip: "stavka", stavkaId: tekst(l?.stavkaId, 60), prvi: !!l?.prvi, pozicija: tekst(l?.pozicija, 30), opis: tekst(l?.opis, 600), dodatak: tekst(l?.dodatak, 120), jm: tekst(l?.jm, 12), cijena: broj(l?.cijena), kolicina: broj(l?.kolicina), posto: broj(l?.posto, 0, 100), iznos: broj(l?.iznos), ugovorKol: broj(l?.ugovorKol) })),
  }));
  return { grupe, ukupno: broj(s.ukupno), prethodno: broj(s.prethodno), iznos: broj(s.iznos) };
}

// Oblik i granice dokumenta (vrijednosti se ne izračunavaju ovdje — to radi preglednik; ovdje samo da u bazu ne uđe ništa neočekivano).
function ocistiObracun(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) throw greska(400, "Neispravan obračun.");
  const grupe = (Array.isArray(p.grupe) ? p.grupe : []);
  const listovi = (Array.isArray(p.listovi) ? p.listovi : []);
  if (grupe.length > MAX.grupe) throw greska(400, `Najviše ${MAX.grupe} grupa (ugovor i Nachträge).`);
  if (listovi.length > MAX.listovi) throw greska(400, `Najviše ${MAX.listovi} obračunskih listova.`);
  const stavkeIds = new Set();
  const out = {
    zaglavlje: (Array.isArray(p.zaglavlje) ? p.zaglavlje : []).slice(0, MAX.zaglavlje).map((z) => ({ oznaka: tekst(z?.oznaka, 40), tekst: tekst(z?.tekst, 200) })),
    auftraggeber: tekst(p.auftraggeber, 120),
    napomena: tekst(p.napomena, 2000),
    grupe: grupe.map((g) => {
      const st = Array.isArray(g?.stavke) ? g.stavke : [];
      if (st.length > MAX.stavke) throw greska(400, `Najviše ${MAX.stavke} stavki u grupi.`);
      return {
        id: id(g?.id), naziv: tekst(g?.naziv, 120), vrsta: VRSTE_GRUPA.includes(g?.vrsta) ? g.vrsta : "ugovor", broj: tekst(g?.broj, 40), datum: datum(g?.datum), popustPct: broj(g?.popustPct, 0, 100),
        stavke: st.map((s) => {
          const sid = id(s?.id);
          if (stavkeIds.has(sid)) throw greska(400, "Dvije stavke obračuna imaju isti identifikator.");
          stavkeIds.add(sid);
          return s?.tip === "naslov"
            ? { id: sid, tip: "naslov", pozicija: tekst(s.pozicija, 30), opis: tekst(s.opis, 600), jm: "", cijena: 0, kolicina: 0 }
            : { id: sid, tip: "stavka", pozicija: tekst(s?.pozicija, 30), opis: tekst(s?.opis, 600), jm: tekst(s?.jm, 12), cijena: broj(s?.cijena), kolicina: broj(s?.kolicina) };
        }),
      };
    }),
    listovi: [],
  };
  const rbovi = new Set();
  out.listovi = listovi.map((l) => {
    const rb = Math.floor(broj(l?.rb, 1, 999));
    if (rbovi.has(rb)) throw greska(400, "Dva obračunska lista imaju isti redni broj.");
    rbovi.add(rb);
    const redovi = {};
    Object.entries(l?.redovi && typeof l.redovi === "object" ? l.redovi : {}).forEach(([k, v]) => {
      if (!stavkeIds.has(k) || !Array.isArray(v)) return;
      redovi[k] = v.slice(0, MAX.redovi).map(ocistiRed);
    });
    const status = STATUSI.includes(l?.status) ? l.status : "nacrt";
    const o = { id: id(l?.id), rb, datum: datum(l?.datum), konacni: !!l?.konacni, status, datumPotvrde: datum(l?.datumPotvrde), racunBroj: tekst(l?.racunBroj, 40), racunDatum: datum(l?.racunDatum), napomena: tekst(l?.napomena, 1000), redovi };
    if (status === "fakturirano") {
      const snimka = ocistiSnimku(l?.snimka);
      if (!snimka) throw greska(400, `Fakturirani list ${rb} nema snimku obračuna.`);
      if (!o.racunBroj) throw greska(400, `Fakturirani list ${rb} nema broj računa.`);
      o.snimka = snimka;
      o.racunIznos = l?.racunIznos !== undefined && l?.racunIznos !== "" && Number.isFinite(Number(l.racunIznos)) ? broj(l.racunIznos) : snimka.iznos;
    }
    return o;
  });
  if (Buffer.byteLength(JSON.stringify(out)) > MAX.bajtova) throw greska(413, "Obračun je prevelik.");
  return out;
}

// Fakturirani listovi iz baze ostaju kakvi jesu dok su fakturirani (redovi, snimka, iznos i broj računa); brisanje fakturiranog lista se odbija.
function zastitiFakturirane(stari, novi) {
  const stariFakt = new Map((stari?.listovi || []).filter((l) => l.status === "fakturirano").map((l) => [l.id, l]));
  const noviPoId = new Map(novi.listovi.map((l) => [l.id, l]));
  for (const [lid, s] of stariFakt) {
    const n = noviPoId.get(lid);
    if (!n) throw greska(409, `Fakturirani obračunski list ${s.rb} ne može se obrisati — najprije mu vratite status.`);
    if (n.status === "fakturirano") Object.assign(n, { rb: s.rb, redovi: s.redovi, snimka: s.snimka, racunIznos: s.racunIznos, racunBroj: s.racunBroj });
  }
  return novi;
}

const SQL = {
  jedan: "SELECT podaci, verzija, izmijenjeno, izmijenio FROM obracun_projekta WHERE projekt_id = $1",
  jedanZakljucaj: "SELECT podaci, verzija FROM obracun_projekta WHERE projekt_id = $1 FOR UPDATE",
  unos: "INSERT INTO obracun_projekta (projekt_id, podaci, verzija, izmijenjeno, izmijenio) VALUES ($1, $2, 1, now(), $3)",
  izmjena: "UPDATE obracun_projekta SET podaci = $2, verzija = verzija + 1, izmijenjeno = now(), izmijenio = $3 WHERE projekt_id = $1 AND verzija = $4",
};

function registrirajObracun(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, ucitajKljuc } = d;
  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS obracun_projekta (
        projekt_id text PRIMARY KEY, podaci jsonb NOT NULL, verzija integer NOT NULL DEFAULT 1,
        izmijenjeno timestamptz NOT NULL DEFAULT now(), izmijenio text NOT NULL DEFAULT '')`);
      await pool.query("ALTER TABLE obracun_projekta ENABLE ROW LEVEL SECURITY");
      await pool.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON obracun_projekta FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON obracun_projekta FROM authenticated; END IF; END $$");
    } catch (e) {
      console.error("Greška kod pripreme tablice obračuna:", e);
    }
  };
  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message, ...(e.dodatno || {}) });
      console.error("Greška obračuna:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  const dozvole = async (req) => izracunajDozvoljeneKljuceve(await ucitajPozicijuZaposlenika(req.zaposlenikId));
  const projekt = async (projektId) => {
    if (!ID.test(String(projektId || ""))) throw greska(400, "Neispravan projekt.");
    const p = ((await ucitajKljuc("projekti")) || []).find((x) => x.id === projektId);
    if (!p) throw greska(404, "Projekt nije pronađen.");
    return p;
  };
  const imeZaposlenika = async (zid) => { const z = ((await ucitajKljuc("zaposlenici")) || []).find((x) => x.id === zid); return z ? `${z.ime || ""} ${z.prezime || ""}`.trim() : ""; };
  const odgovor = (r) => (r ? { podaci: r.podaci, verzija: r.verzija, izmijenjeno: r.izmijenjeno, izmijenio: r.izmijenio } : { podaci: null, verzija: 0, izmijenjeno: null, izmijenio: "" });

  app.get("/api/obracun/projekt/:id", autentikacija, obradi(async (req, res) => {
    if (!(await dozvole(req)).citljivo.has("projekti")) throw greska(403, "Vaša pozicija nema pristup projektima.");
    await projekt(req.params.id);
    res.json(odgovor((await pool.query(SQL.jedan, [req.params.id])).rows[0]));
  }));

  // body: { podaci, verzija } — verzija = ona koju je preglednik učitao (0 = obračun još ne postoji).
  app.put("/api/obracun/projekt/:id", autentikacija, obradi(async (req, res) => {
    if (!(await dozvole(req)).pisivo.has("projekti")) throw greska(403, "Vaša pozicija nema ovlaštenje za mijenjanje projekata.");
    await projekt(req.params.id);
    const novi = ocistiObracun(req.body?.podaci);
    const verzija = Math.floor(broj(req.body?.verzija, 0, 1e9));
    const ime = await imeZaposlenika(req.zaposlenikId);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const stari = (await client.query(SQL.jedanZakljucaj, [req.params.id])).rows[0];
      const trenutna = stari ? stari.verzija : 0;
      if (trenutna !== verzija) {
        await client.query("ROLLBACK");
        const sada = (await pool.query(SQL.jedan, [req.params.id])).rows[0];
        throw Object.assign(greska(409, `Obračun je u međuvremenu promijenio ${sada?.izmijenio || "drugi korisnik"} — učitano je novo stanje, ponovite izmjenu.`), { dodatno: odgovor(sada) });
      }
      zastitiFakturirane(stari?.podaci, novi);
      if (stari) await client.query(SQL.izmjena, [req.params.id, JSON.stringify(novi), ime, verzija]);
      else await client.query(SQL.unos, [req.params.id, JSON.stringify(novi), ime]);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    res.json({ ok: true, ...odgovor((await pool.query(SQL.jedan, [req.params.id])).rows[0]) });
  }));

  pripremi();
  return { pripremi };
}

module.exports = { registrirajObracun, ocistiObracun, zastitiFakturirane };
