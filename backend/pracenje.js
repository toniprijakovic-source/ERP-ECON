// Praćenje izrade profila kupaonica (RN 180): popis profila iz SheetMetal_Kolicine.xlsx, nestovi lasera (CypNest), kvačice izrezanih nestova,
// zapisi savijanja (QR lista / tablet / dnevni unos) i postavke projekta (veze tipova → stranice, zamjene dijelova u nestu, preimenovanja).
// Sve je u vlastitim tablicama (pracenje_*), ništa u velikim popisima app_data — stari otvoreni preglednik ne može prebrisati kvačicu ni zapis.
// Stanje profila (izrezano / savijeno / ugrađeno / fali do roka) ne sprema se nego se izračunava (frontend/src/pracenjeIzrade.js).
// Datoteke stižu preko kupaonice-plan.js (most: PUT /api/most/kupaonice/datoteka?vrsta=sheetmetal|nest, ručno: PUT /api/kupaonice/datoteka).
const crypto = require("crypto");
const XLSX = require("xlsx");
const P = require("./pracenje-profila");
const I = require("./pracenje-izracun");

const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const uid = (p) => `${p}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const jeExcel = (b) => Buffer.isBuffer(b) && b.length > 8 && (b.subarray(0, 2).toString("latin1") === "PK" || b.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])));
// Vrste zapisa: savijeno (+), skart_savijanja (−), pocetno (+, početno stanje), korekcija (±), ostalo (savijanje izvan kupaonica, samo evidencija)
const VRSTE_ZAPISA = ["savijeno", "skart_savijanja", "pocetno", "korekcija", "ostalo"];
const VRSTE_POSTAVKI = ["veza", "zamjena", "preimenovanje", "globalno"];
const PONISTI_MINUTA = 30;
const ZAVRSENI_STATUSI = ["Arhiviran", "Otkazan", "Završen"];
const zagrebDatum = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });
const zagrebSat = (d = new Date()) => Number(d.toLocaleString("en-GB", { timeZone: "Europe/Zagreb", hour: "2-digit", hour12: false }));
// "1,00_199-01_rev2.xlsx" → "1,00_199-01" (ista nest datoteka u revizijama)
const osnovaNesta = (naziv) => String(naziv || "").replace(/\.xlsx?$/i, "").replace(/[_\s-]*rev\.?\s*\d+\s*$/i, "").trim().toLowerCase();
const fmtDatumHr = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}.` : "");

const SQL = {
  datIns: "INSERT INTO pracenje_datoteke (id, projekt_id, vrsta, naziv, putanja, hash, izvor, primio, stanje, poruka, podaci, debljina, rev) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
  datHash: "SELECT id, stanje, poruka FROM pracenje_datoteke WHERE projekt_id = $1 AND vrsta = $2 AND hash = $3",
  datProjekta: "SELECT id, vrsta, naziv, putanja, izvor, primio, primljeno, stanje, poruka, podaci, debljina, rev, odlucio, odluceno FROM pracenje_datoteke WHERE projekt_id = $1 ORDER BY primljeno DESC",
  datStanje: "UPDATE pracenje_datoteke SET stanje = $2, odlucio = $3, odluceno = now() WHERE id = $1 AND stanje = $4",
  datAktivniNestovi: "SELECT id, projekt_id, naziv, debljina, rev, podaci FROM pracenje_datoteke WHERE vrsta = 'nest' AND stanje = 'aktivna'",
  postUps: `INSERT INTO pracenje_postavke (projekt_id, vrsta, kljuc, vrijednost, izmijenio, izmijenjeno) VALUES ($1,$2,$3,$4,$5,now())
    ON CONFLICT (projekt_id, vrsta, kljuc) DO UPDATE SET vrijednost = EXCLUDED.vrijednost, izmijenio = EXCLUDED.izmijenio, izmijenjeno = now()`,
  postDel: "DELETE FROM pracenje_postavke WHERE projekt_id = $1 AND vrsta = $2 AND kljuc = $3",
  postProjekta: "SELECT vrsta, kljuc, vrijednost FROM pracenje_postavke WHERE projekt_id = $1",
  kvIns: "INSERT INTO pracenje_kvacice (id, projekt_id, debljina, nest, otisak, datum_rezanja, upisao, upisao_id, ploca) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
  kvProjekta: "SELECT id, projekt_id, debljina, nest, otisak, ploca, datum_rezanja, upisao, upisao_id, upisano, ponisteno, ponistio FROM pracenje_kvacice WHERE projekt_id = $1",
  kvJedna: "SELECT id, projekt_id, debljina, nest, otisak, ploca, datum_rezanja, upisao, upisao_id, upisano, ponisteno, ponistio FROM pracenje_kvacice WHERE id = $1",
  kvPonisti: "UPDATE pracenje_kvacice SET ponisteno = now(), ponistio = $2 WHERE id = $1 AND ponisteno IS NULL",
  zapIns: "INSERT INTO pracenje_zapisi (id, zahtjev_id, projekt_id, kljuc, komad, vrsta, kolicina, operater_id, datum_rada, upisao, izvor, tekst, verzija_id, upisao_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
  zapZahtjev: "SELECT id FROM pracenje_zapisi WHERE zahtjev_id = $1",
  zapProjekta: "SELECT id, projekt_id, kljuc, komad, vrsta, kolicina, operater_id, datum_rada, upisao, upisao_id, upisano, izvor, tekst, ponisteno, ponistio FROM pracenje_zapisi WHERE projekt_id = $1 ORDER BY upisano DESC",
  zapRazdoblje: "SELECT id, projekt_id, kljuc, komad, vrsta, kolicina, operater_id, datum_rada, upisao, upisao_id, upisano, izvor, tekst, ponisteno, ponistio FROM pracenje_zapisi WHERE datum_rada >= $1 AND datum_rada <= $2 ORDER BY upisano DESC",
  zapJedan: "SELECT id, projekt_id, kljuc, komad, vrsta, kolicina, operater_id, datum_rada, upisao, upisao_id, upisano, izvor, tekst, ponisteno, ponistio FROM pracenje_zapisi WHERE id = $1",
  zapPonisti: "UPDATE pracenje_zapisi SET ponisteno = now(), ponistio = $2 WHERE id = $1 AND ponisteno IS NULL",
};
const iso = (v) => (v ? new Date(v).toISOString() : null);
const datRed = (r) => ({ id: r.id, vrsta: r.vrsta, naziv: r.naziv, putanja: r.putanja, izvor: r.izvor, primio: r.primio, primljeno: iso(r.primljeno), stanje: r.stanje, poruka: r.poruka, podaci: r.podaci || null, debljina: r.debljina == null ? null : Number(r.debljina), rev: Number(r.rev) || 0, odlucio: r.odlucio || "", odluceno: iso(r.odluceno) });
const kvRed = (r) => ({ id: r.id, projektId: r.projekt_id, debljina: Number(r.debljina), nest: r.nest, otisak: r.otisak, ploca: Number(r.ploca) || 1, datumRezanja: r.datum_rezanja, upisao: r.upisao, upisaoId: r.upisao_id || "", upisano: iso(r.upisano), ponisteno: iso(r.ponisteno), ponistio: r.ponistio || "" });
const zapRed = (r) => ({ id: r.id, projektId: r.projekt_id, kljuc: r.kljuc, komad: r.komad || "", vrsta: r.vrsta, kolicina: Number(r.kolicina), operaterId: r.operater_id || "", datumRada: r.datum_rada, upisao: r.upisao, upisaoId: r.upisao_id || "", upisano: iso(r.upisano), izvor: r.izvor, tekst: r.tekst || "", ponisteno: iso(r.ponisteno), ponistio: r.ponistio || "" });

function registrirajPracenje(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, dozvolaZaKarticu, ucitajKljuc } = d;
  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS pracenje_datoteke (
        id text PRIMARY KEY, projekt_id text NOT NULL, vrsta text NOT NULL, naziv text NOT NULL, putanja text NOT NULL DEFAULT '', hash text NOT NULL,
        izvor text NOT NULL, primio text NOT NULL DEFAULT '', primljeno timestamptz NOT NULL DEFAULT now(), stanje text NOT NULL, poruka text NOT NULL DEFAULT '',
        podaci jsonb, debljina numeric, rev integer NOT NULL DEFAULT 0, odlucio text NOT NULL DEFAULT '', odluceno timestamptz)`);
      await pool.query("CREATE INDEX IF NOT EXISTS idx_pracenje_datoteke_projekt ON pracenje_datoteke (projekt_id, vrsta, hash)");
      await pool.query(`CREATE TABLE IF NOT EXISTS pracenje_postavke (
        projekt_id text NOT NULL, vrsta text NOT NULL, kljuc text NOT NULL, vrijednost jsonb, izmijenio text NOT NULL DEFAULT '', izmijenjeno timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (projekt_id, vrsta, kljuc))`);
      await pool.query(`CREATE TABLE IF NOT EXISTS pracenje_kvacice (
        id text PRIMARY KEY, projekt_id text NOT NULL, debljina numeric NOT NULL, nest text NOT NULL, otisak text NOT NULL, datum_rezanja text NOT NULL,
        upisao text NOT NULL, upisao_id text NOT NULL DEFAULT '', upisano timestamptz NOT NULL DEFAULT now(), ponisteno timestamptz, ponistio text NOT NULL DEFAULT '')`);
      await pool.query("CREATE INDEX IF NOT EXISTS idx_pracenje_kvacice_projekt ON pracenje_kvacice (projekt_id)");
      // ploca = koja ploča nesta (nest se reže na više ploča istog rasporeda — "Number of cuts" u CypNestu); stare kvačice = ploča 1
      await pool.query("ALTER TABLE pracenje_kvacice ADD COLUMN IF NOT EXISTS ploca integer NOT NULL DEFAULT 1");
      await pool.query("DROP INDEX IF EXISTS idx_pracenje_kvacice_aktivna");
      await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_pracenje_kvacice_ploca ON pracenje_kvacice (projekt_id, debljina, nest, otisak, ploca) WHERE ponisteno IS NULL");
      await pool.query(`CREATE TABLE IF NOT EXISTS pracenje_zapisi (
        id text PRIMARY KEY, zahtjev_id text NOT NULL UNIQUE, projekt_id text NOT NULL DEFAULT '', kljuc text NOT NULL DEFAULT '', komad text NOT NULL DEFAULT '',
        vrsta text NOT NULL, kolicina integer NOT NULL, operater_id text NOT NULL DEFAULT '', datum_rada text NOT NULL, upisao text NOT NULL, upisao_id text NOT NULL DEFAULT '',
        upisano timestamptz NOT NULL DEFAULT now(), izvor text NOT NULL, tekst text NOT NULL DEFAULT '', verzija_id text NOT NULL DEFAULT '',
        ponisteno timestamptz, ponistio text NOT NULL DEFAULT '')`);
      await pool.query("CREATE INDEX IF NOT EXISTS idx_pracenje_zapisi_projekt ON pracenje_zapisi (projekt_id)");
      await pool.query("CREATE INDEX IF NOT EXISTS idx_pracenje_zapisi_datum ON pracenje_zapisi (datum_rada)");
      for (const t of ["pracenje_datoteke", "pracenje_postavke", "pracenje_kvacice", "pracenje_zapisi"]) {
        await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
        await pool.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${t} FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${t} FROM authenticated; END IF; END $$`);
      }
    } catch (e) { console.error("Greška kod pripreme tablica praćenja izrade:", e); }
  };
  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      console.error("Greška praćenja izrade:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  // Tko smije: čita tko ima modul Projekti ili karticu Proizvodnja → Savijanje profila / Plan rezanja; verzije i postavke mijenja tko ima izmjene
  // na kartici Projekti; savijanje upisuje tko ima izmjene na kartici Savijanje profila (ili na Projektima); nestove kvači tko ima izmjene u Planu
  // rezanja (ili na Projektima). Ne gleda se samo "pisivo projekti": to imaju i kartice Proizvodnje (plan, isporuke) pa bi svatko mogao mijenjati.
  const prava = async (req) => {
    const poz = await ucitajPozicijuZaposlenika(req.zaposlenikId);
    const { pisivo } = izracunajDozvoljeneKljuceve(poz);
    const moduli = poz?.moduli?.length ? poz.moduli : ["dashboard"];
    const kp = dozvolaZaKarticu(poz, "projekti", "projekti");
    const sav = dozvolaZaKarticu(poz, "proizvodnja", "savijanje");
    const rez = dozvolaZaKarticu(poz, "proizvodnja", "rezanje");
    const imaProj = moduli.includes("projekti") && kp.pristup;
    const imaSav = moduli.includes("proizvodnja") && sav.pristup;
    const imaRez = moduli.includes("proizvodnja") && rez.pristup;
    const uredjuje = imaProj && kp.izmjene && pisivo.has("projekti");
    return { cita: imaProj || imaSav || imaRez, uredjuje, savijanje: uredjuje || (imaSav && sav.izmjene), rezanje: uredjuje || (imaRez && rez.izmjene) };
  };
  // Odznačiti izrezanu ploču smiju samo osobe iz Postavki upozorenja (primatelji zvonca); dok nitko nije odabran — tko mijenja projekte.
  const globalnePostavke = async () => { const g = {}; for (const r of (await pool.query(SQL.postProjekta, [""])).rows) if (r.vrsta === "globalno") g[r.kljuc] = r.vrijednost; return g; };
  const smijeOdznaciti = (pr, globalno, zid) => { const prim = Array.isArray(globalno?.primatelji) ? globalno.primatelji : []; return prim.length ? prim.includes(zid) : !!pr.uredjuje; };
  const imeZaposlenika = async (zid) => { const z = ((await ucitajKljuc("zaposlenici")) || []).find((x) => x.id === zid); return z ? `${z.ime || ""} ${z.prezime || ""}`.trim() : ""; };
  const projektPostoji = async (id) => ((await ucitajKljuc("projekti")) || []).find((p) => p.id === id) || null;
  const datotekeProjekta = async (projektId) => (await pool.query(SQL.datProjekta, [projektId])).rows.map(datRed);
  const aktivnaVerzija = (dat) => dat.find((x) => x.vrsta === "sheetmetal" && x.stanje === "aktivna") || null;

  // ---------------- Prijem datoteke (most ili ručno) — poziva kupaonice-plan.js za vrste "sheetmetal" i "nest"
  async function primiDatoteku({ vrsta, naziv, projektId, putanja, bajtovi, izvor, primio }) {
    if (!["sheetmetal", "nest"].includes(vrsta)) throw greska(400, "Nepoznata vrsta datoteke.");
    if (!Buffer.isBuffer(bajtovi) || !bajtovi.length) throw greska(400, "Datoteka je prazna.");
    if (!ID.test(String(projektId || ""))) throw greska(400, "Nedostaje projekt.");
    if (!(await projektPostoji(projektId))) throw greska(404, "Projekt nije pronađen.");
    naziv = tekst(naziv, 200) || "(bez naziva)";
    const hash = crypto.createHash("sha256").update(bajtovi).digest("hex");
    // Ista datoteka (sadržaj) se ne obrađuje ponovno dok vrijedi (aktivna / čeka / ista); nakon greške, zamjene, odbijanja ili isključenja
    // ista datoteka (npr. vraćena stara verzija) obrađuje se kao nova.
    const bio = (await pool.query(SQL.datHash, [projektId, vrsta, hash])).rows.find((r) => ["aktivna", "ceka", "ista"].includes(r.stanje));
    if (bio) return { id: bio.id, stanje: bio.stanje, poruka: bio.poruka, ponovljeno: true };
    const id = uid(vrsta === "nest" ? "pnest" : "psm");
    const spremi = (stanje, poruka, podaci, debljina = null, rev = 0) => pool.query(SQL.datIns, [id, projektId, vrsta, naziv, tekst(putanja, 400), hash, izvor, tekst(primio, 120), stanje, tekst(poruka, 2000), JSON.stringify(podaci ?? null), debljina, rev]);
    if (!jeExcel(bajtovi)) { await spremi("greska", "Datoteka nije Excel."); return { id, stanje: "greska", poruka: "Datoteka nije Excel." }; }
    let wb;
    try { wb = XLSX.read(bajtovi, { type: "buffer" }); } catch (e) { const p = `Excel se ne može otvoriti: ${e.message}`; await spremi("greska", p); return { id, stanje: "greska", poruka: p }; }
    const dat = await datotekeProjekta(projektId);

    if (vrsta === "sheetmetal") {
      let r;
      try { r = P.parsirajSheetMetal(XLSX, wb); } catch (e) { await spremi("greska", e.message); return { id, stanje: "greska", poruka: e.message }; }
      // Prva verzija se odmah prihvaća; svaka sljedeća čeka potvrdu (razlike se prikazuju u kartici Praćenje izrade). Starija verzija koja još
      // čeka potvrdu više ne vrijedi — čeka samo najnovija.
      const akt = aktivnaVerzija(dat);
      const sadrzaj = (x) => JSON.stringify([x?.profili, x?.tipovi, x?.potreba]);
      if (akt && sadrzaj(akt.podaci) === sadrzaj(r)) {
        const poruka = "Sadržaj je isti kao u aktivnoj verziji — ništa se ne mijenja.";
        await spremi("ista", poruka, null);
        return { id, stanje: "ista", poruka };
      }
      const imaAktivnu = !!akt;
      const stanje = imaAktivnu ? "ceka" : "aktivna";
      for (const x of dat.filter((y) => y.vrsta === "sheetmetal" && y.stanje === "ceka")) await pool.query(SQL.datStanje, [x.id, "zamijenjena", "nova verzija", "ceka"]);
      const poruka = `${r.profili.length} profila, ${r.tipovi.length} tipova kupaonica (${r.tipovi.reduce((a, t) => a + t.brojSklopova, 0)} kom).${r.razlike.length ? ` Ukupno i Detaljno se razlikuju kod ${r.razlike.length} profila.` : ""}${imaAktivnu ? " Nova verzija čeka potvrdu." : ""}`;
      await spremi(stanje, poruka, r);
      return { id, stanje, poruka };
    }

    let n;
    try { n = P.parsirajNest(XLSX, wb, naziv); } catch (e) { await spremi("greska", e.message); return { id, stanje: "greska", poruka: e.message }; }
    // Nest mora biti za ovaj projekt (Job Name "1,00_199-01" / naziv datoteke → 199-01 = šifra projekta RN 199-01).
    const projekt = await projektPostoji(projektId);
    const rnProjekta = (String(projekt?.sifra || "").match(/(\d+-\d+)/) || [])[1];
    const rnNesta = (String(n.job || "").match(/(\d+-\d+)\s*$/) || String(naziv).replace(/_rev\.?\s*\d+/i, "").match(/(\d+-\d+)(?=\D*$)/) || [])[1];
    if (rnProjekta && rnNesta && rnProjekta !== rnNesta) {
      const p = `Nest je za ${rnNesta}, a mapa je projekta ${projekt.sifra} — datoteka nije učitana.`;
      await spremi("greska", p, null, n.debljina, n.rev);
      return { id, stanje: "greska", poruka: p };
    }
    // Ista nest datoteka (osnovni naziv bez _revN, ista debljina): vrijedi najviša revizija; jednaka ili viša zamjenjuje aktivnu, niža se samo
    // zapiše kao starija. Druga nest datoteka iste debljine (drugi posao u CypNestu) vrijedi usporedo.
    const osnova = osnovaNesta(naziv);
    const iste = dat.filter((y) => y.vrsta === "nest" && y.stanje === "aktivna" && Number(y.debljina) === n.debljina && osnovaNesta(y.naziv) === osnova);
    const visa = iste.find((y) => y.rev > n.rev);
    const stanje = visa ? "stariji" : "aktivna";
    let izgubljeno = 0;
    if (!visa && iste.length) {
      // kvačice zamijenjene datoteke koje se ne poklapaju ni s jednim nestom nove (drugi raspored ploče / drugi format izvoza) više ne vrijede
      const novi = new Set(n.nestovi.map((x) => `${x.nest}|${x.otisak}`));
      const stari = new Set(iste.flatMap((y) => (y.podaci?.nestovi || []).map((x) => `${x.nest}|${x.otisak}`)));
      izgubljeno = (await pool.query(SQL.kvProjekta, [projektId])).rows.map(kvRed).filter((k) => !k.ponisteno && k.debljina === n.debljina && stari.has(`${k.nest}|${k.otisak}`) && !novi.has(`${k.nest}|${k.otisak}`)).length;
    }
    if (!visa) for (const x of iste) await pool.query(SQL.datStanje, [x.id, "zamijenjena", "nova revizija nesta", "aktivna"]);
    const poruka = visa ? `Postoji novija revizija (_rev${visa.rev}) za ${String(n.debljina).replace(".", ",")} mm — ova se ne koristi.` : `${n.nestovi.length} nestova, ${String(n.debljina).replace(".", ",")} mm${n.rev ? `, revizija ${n.rev}` : ""}.${izgubljeno ? ` POZOR: ${izgubljeno} kvačica izrezanih ploča iz prethodne datoteke ne odgovara novom rasporedu — provjerite i ponovno kvačite.` : ""}${n.upozorenja.length ? ` ${n.upozorenja.join(" ")}` : ""}`;
    await spremi(stanje, poruka, n, n.debljina, n.rev);
    return { id, stanje, poruka };
  }

  // Sve za karticu projekta (i za Plan rezanja / Savijanje profila).
  async function stanjeProjekta(projektId, pr, zid = "") {
    const dat = await datotekeProjekta(projektId);
    const post = (await pool.query(SQL.postProjekta, [projektId])).rows;
    const postavke = { veze: {}, zamjene: {}, preimenovanja: {} };
    for (const r of post) {
      if (r.vrsta === "veza") postavke.veze[r.kljuc] = r.vrijednost;
      else if (r.vrsta === "zamjena") postavke.zamjene[r.kljuc] = Array.isArray(r.vrijednost) ? r.vrijednost : [];
      else if (r.vrsta === "preimenovanje") postavke.preimenovanja[r.kljuc] = r.vrijednost;
    }
    const globalno = await globalnePostavke();
    const bezPodataka = (x) => ({ ...x, podaci: undefined });
    return {
      aktivna: aktivnaVerzija(dat),
      ceka: dat.find((x) => x.vrsta === "sheetmetal" && x.stanje === "ceka") || null,
      povijest: dat.filter((x) => x.vrsta === "sheetmetal").slice(0, 20).map(bezPodataka),
      nestovi: dat.filter((x) => x.vrsta === "nest" && x.stanje === "aktivna").sort((a, b) => a.debljina - b.debljina),
      povijestNestova: dat.filter((x) => x.vrsta === "nest").slice(0, 30).map(bezPodataka),
      kvacice: (await pool.query(SQL.kvProjekta, [projektId])).rows.map(kvRed).filter((k) => !k.ponisteno),
      zapisi: (await pool.query(SQL.zapProjekta, [projektId])).rows.map(zapRed),
      postavke, globalno,
      prava: { uredjuje: pr.uredjuje, savijanje: pr.savijanje, rezanje: pr.rezanje, odznacuje: smijeOdznaciti(pr, globalno, zid) },
    };
  }

  app.get("/api/pracenje/projekt/:id", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.cita) throw greska(403, "Vaša pozicija nema pristup praćenju izrade.");
    const id = String(req.params.id);
    if (!ID.test(id)) throw greska(400, "Neispravan projekt.");
    res.json(await stanjeProjekta(id, pr, req.zaposlenikId));
  }));

  // Prihvat / odbijanje nove verzije SheetMetal Excela (stara aktivna → zamijenjena). Dvoje istodobno: drugi dobije 409.
  app.post("/api/pracenje/projekt/:id/verzija/:vid", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.uredjuje) throw greska(403, "Novu verziju prihvaća tko mijenja projekte.");
    const id = String(req.params.id), vid = String(req.params.vid);
    const odluka = String(req.body?.odluka || "");
    if (!["prihvati", "odbij"].includes(odluka)) throw greska(400, "Odluka mora biti prihvati ili odbij.");
    const dat = await datotekeProjekta(id);
    const v = dat.find((x) => x.id === vid && x.vrsta === "sheetmetal");
    if (!v) throw greska(404, "Verzija nije pronađena.");
    if (v.stanje !== "ceka") throw greska(409, "Ova verzija više ne čeka potvrdu — osvježite prikaz.");
    const ime = await imeZaposlenika(req.zaposlenikId);
    // preimenovanja (maknuti profil s napretkom → profil iz nove verzije) samo prema profilima te verzije
    const noviKljucevi = new Set((v.podaci?.profili || []).map((x) => x.kljuc));
    const pre = Object.entries(req.body?.preimenovanja && typeof req.body.preimenovanja === "object" ? req.body.preimenovanja : {})
      .map(([s, n]) => [tekst(s, 300), tekst(n, 300)]).filter(([s, n]) => s && n && s !== n && noviKljucevi.has(n)).slice(0, 300);
    const r = await pool.query(SQL.datStanje, [vid, odluka === "prihvati" ? "aktivna" : "odbijena", ime, "ceka"]);
    if (!r.rowCount) throw greska(409, "Ova verzija više ne čeka potvrdu — osvježite prikaz.");
    if (odluka === "prihvati") {
      for (const x of dat.filter((y) => y.vrsta === "sheetmetal" && y.stanje === "aktivna" && y.id !== vid)) await pool.query(SQL.datStanje, [x.id, "zamijenjena", ime, "aktivna"]);
      for (const [s, n] of pre) await pool.query(SQL.postUps, [id, "preimenovanje", s, JSON.stringify(n), ime]);
    }
    res.json(await stanjeProjekta(id, pr, req.zaposlenikId));
  }));

  // Postavke projekta: veza tipa iz Excela → stranica (vrijednost = id stavke kompleta ili "" za "nije stranica"), zamjena (dio iz nesta → popis
  // ključeva profila koje dio pokriva), preimenovanje (stari ključ profila → novi, napredak se prenosi). vrijednost null = brisanje.
  // Globalne postavke (projekt "", vrsta globalno): pragRezanje, pragSavijanje (radni dani), primatelji (najviše 2 zaposlenika).
  app.put("/api/pracenje/postavka", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.uredjuje) throw greska(403, "Postavke praćenja mijenja tko mijenja projekte.");
    const projektId = String(req.body?.projektId ?? "");
    const vrsta = String(req.body?.vrsta || "");
    const kljuc = tekst(req.body?.kljuc, 300);
    let vrijednost = req.body?.vrijednost;
    if (!VRSTE_POSTAVKI.includes(vrsta)) throw greska(400, "Nepoznata postavka.");
    if (vrsta === "globalno" ? projektId !== "" : !ID.test(projektId)) throw greska(400, "Neispravan projekt.");
    if (!kljuc) throw greska(400, "Nedostaje ključ postavke.");
    if (vrsta !== "globalno" && !(await projektPostoji(projektId))) throw greska(404, "Projekt nije pronađen.");
    if (vrsta === "globalno" && !["pragRezanje", "pragSavijanje", "primatelji"].includes(kljuc)) throw greska(400, "Nepoznata globalna postavka.");
    if (vrijednost === null || vrijednost === undefined) {
      await pool.query(SQL.postDel, [projektId, vrsta, kljuc]);
    } else {
      if (vrsta === "veza" || vrsta === "preimenovanje") vrijednost = tekst(vrijednost, 300);
      else if (vrsta === "zamjena") { if (!Array.isArray(vrijednost)) throw greska(400, "Zamjena je popis profila."); vrijednost = [...new Set(vrijednost.map((x) => tekst(x, 300)).filter(Boolean))].slice(0, 20); }
      else if (vrsta === "globalno") {
        if (kljuc === "primatelji") { if (!Array.isArray(vrijednost)) throw greska(400, "Primatelji su popis zaposlenika."); vrijednost = [...new Set(vrijednost.map((x) => tekst(x, 80)).filter((x) => ID.test(x)))].slice(0, 2); }
        else if (["pragRezanje", "pragSavijanje"].includes(kljuc)) { const n = Math.round(Number(vrijednost)); if (!Number.isFinite(n) || n < 0 || n > 30) throw greska(400, "Prag je broj radnih dana (0–30)."); vrijednost = n; }
        else throw greska(400, "Nepoznata globalna postavka.");
      }
      await pool.query(SQL.postUps, [projektId, vrsta, kljuc, JSON.stringify(vrijednost), await imeZaposlenika(req.zaposlenikId)]);
    }
    res.json(vrsta === "globalno" ? { ok: true } : await stanjeProjekta(projektId, pr, req.zaposlenikId));
  }));

  // Kvačica ploče nesta (operater lasera): ploča br. "ploca" (1…broj ploča nesta) je izrezana. Ista ploča istog nesta ne kvači se dvaput.
  app.post("/api/pracenje/kvacica", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.rezanje) throw greska(403, "Nestove kvači tko radi u Planu rezanja.");
    const projektId = String(req.body?.projektId || "");
    const debljina = Number(req.body?.debljina);
    const nest = tekst(req.body?.nest, 40);
    const datumRezanja = String(req.body?.datumRezanja || "");
    // jedna ploča (ploca) ili više odjednom (ploce: [..], "sve preostale ploče nesta")
    const bezPloce = !Array.isArray(req.body?.ploce) && req.body?.ploca == null;
    const ploce = Array.isArray(req.body?.ploce) ? [...new Set(req.body.ploce.map(Number))] : [bezPloce ? 1 : Number(req.body.ploca)];
    if (!ID.test(projektId) || !Number.isFinite(debljina) || debljina <= 0 || !/^Result\d+$/.test(nest)) throw greska(400, "Neispravan nest.");
    if (!DATUM.test(datumRezanja)) throw greska(400, "Upišite datum rezanja.");
    const datotekaId = String(req.body?.datotekaId || "");
    const dat = await datotekeProjekta(projektId);
    const n = dat.filter((x) => x.vrsta === "nest" && x.stanje === "aktivna" && Number(x.debljina) === debljina && (!datotekaId || x.id === datotekaId))
      .map((f) => f.podaci?.nestovi?.find((x) => x.nest === nest)).find(Boolean);
    if (!n) throw greska(404, "Nest nije pronađen u aktivnoj nest datoteci — osvježite prikaz.");
    const ploca_ = Number.isInteger(n.ponavljanja) && n.ponavljanja >= 1 ? n.ponavljanja : 1;
    // stara stranica (prije kvačica po pločama) šalje nest bez broja ploče — za nest s više ploča to bi označilo samo ploču 1
    if (bezPloce && ploca_ > 1) throw greska(400, "Aplikacija je u međuvremenu nadograđena — osvježite stranicu (Ctrl+F5) pa kvačite po pločama.");
    if (!ploce.length || ploce.some((x) => !Number.isInteger(x) || x < 1 || x > ploca_)) throw greska(400, `Nest ${nest} ima ${ploca_} ploča — osvježite prikaz.`);
    const vec = new Set((await pool.query(SQL.kvProjekta, [projektId])).rows.map(kvRed).filter((k) => !k.ponisteno && k.debljina === debljina && k.nest === nest && k.otisak === n.otisak).map((k) => k.ploca));
    const ime = await imeZaposlenika(req.zaposlenikId);
    for (const ploca of ploce.filter((x) => !vec.has(x))) {
      try { await pool.query(SQL.kvIns, [uid("pkv"), projektId, debljina, nest, n.otisak, datumRezanja, ime, req.zaposlenikId, ploca]); }
      catch (e) { if (!/duplicate key|unique/i.test(String(e.message))) throw e; } // ista ploča kvačena istodobno (dvostruki dodir) — jedna kvačica
    }
    res.json(await stanjeProjekta(projektId, pr, req.zaposlenikId));
  }));
  // Odznačavanje ploče: samo osobe iz Postavki upozorenja (zvonce) — operater lasera ne može sam (ni odmah nakon klika).
  app.post("/api/pracenje/kvacica/:id/ponisti", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    const k = (await pool.query(SQL.kvJedna, [String(req.params.id)])).rows.map(kvRed)[0];
    if (!k) throw greska(404, "Kvačica nije pronađena.");
    if (!pr.cita || !smijeOdznaciti(pr, await globalnePostavke(), req.zaposlenikId)) throw greska(403, "Izrezanu ploču može odznačiti samo osoba iz Postavki upozorenja (praćenje izrade) — javite se njoj.");
    const ime = await imeZaposlenika(req.zaposlenikId);
    await pool.query(SQL.kvPonisti, [k.id, ime]);
    res.json(await stanjeProjekta(k.projektId, pr, req.zaposlenikId));
  }));

  // Zapisi (savijanje, škart, početno stanje, korekcija, ostalo). Više zapisa odjednom (dnevni unos). zahtjevId = jedinstveni broj unosa u
  // pregledniku — ponovljeni klik ili ponovno slanje istog unosa ne broji se dvaput.
  app.post("/api/pracenje/zapisi", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.savijanje) throw greska(403, "Savijanje upisuje tko ima izmjene na kartici Savijanje profila.");
    const lista = Array.isArray(req.body?.zapisi) ? req.body.zapisi : [];
    if (!lista.length || lista.length > 200) throw greska(400, "Pošaljite 1–200 zapisa.");
    const ime = await imeZaposlenika(req.zaposlenikId);
    const zaposlenici = (await ucitajKljuc("zaposlenici")) || [];
    const projekti = (await ucitajKljuc("projekti")) || [];
    const verzije = new Map();
    const pripremljeni = [];
    for (const z of lista) {
      const zahtjevId = tekst(z?.zahtjevId, 80);
      const vrsta = String(z?.vrsta || "");
      const projektId = String(z?.projektId || "");
      const kolicina = Number(z?.kolicina);
      const datumRada = String(z?.datumRada || "");
      if (!ID.test(zahtjevId)) throw greska(400, "Nedostaje broj unosa.");
      if (!VRSTE_ZAPISA.includes(vrsta)) throw greska(400, "Nepoznata vrsta zapisa.");
      if (!Number.isInteger(kolicina) || kolicina === 0 || Math.abs(kolicina) > 100000 || (vrsta !== "korekcija" && kolicina < 0)) throw greska(400, "Količina mora biti cijeli broj (veći od 0; korekcija može biti i negativna).");
      if (!DATUM.test(datumRada)) throw greska(400, "Neispravan datum rada.");
      const operaterId = String(z?.operaterId || "");
      if (operaterId && !zaposlenici.some((x) => x.id === operaterId)) throw greska(400, "Operater nije pronađen.");
      let kljuc = "", komad = "", verzijaId = "";
      if (vrsta === "ostalo") {
        if (!tekst(z?.tekst, 300)) throw greska(400, "Za ostalo savijanje upišite RN i oznaku.");
      } else {
        if (!ID.test(projektId) || !projekti.some((p) => p.id === projektId)) throw greska(400, "Projekt nije pronađen.");
        if (!verzije.has(projektId)) verzije.set(projektId, aktivnaVerzija(await datotekeProjekta(projektId)));
        const v = verzije.get(projektId);
        kljuc = tekst(z?.kljuc, 300);
        komad = String(z?.komad || "").toUpperCase();
        if (komad && !/^L\d{1,2}$/.test(komad)) throw greska(400, "Neispravan komad profila.");
        if (!v || !v.podaci.profili.some((p) => p.kljuc === kljuc)) throw greska(400, `Profil ${kljuc.split("|")[0]} nije u aktivnom popisu profila projekta.`);
        verzijaId = v.id;
      }
      pripremljeni.push([uid("pzp"), zahtjevId, vrsta === "ostalo" ? (ID.test(projektId) ? projektId : "") : projektId, kljuc, komad, vrsta, kolicina, operaterId, datumRada, ime, String(z?.izvor || "rucno").slice(0, 20), tekst(z?.tekst, 300), verzijaId, req.zaposlenikId]);
    }
    let novih = 0;
    for (const p of pripremljeni) {
      if ((await pool.query(SQL.zapZahtjev, [p[1]])).rows.length) continue;
      try { await pool.query(SQL.zapIns, p); novih++; } catch (e) { if (!/duplicate key|unique/i.test(String(e.message))) throw e; }
    }
    res.json({ ok: true, novih, ponovljenih: pripremljeni.length - novih });
  }));
  app.get("/api/pracenje/zapisi", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.cita) throw greska(403, "Vaša pozicija nema pristup praćenju izrade.");
    const od = String(req.query.od || ""), doD = String(req.query.do || "");
    if (!DATUM.test(od) || !DATUM.test(doD) || od > doD) throw greska(400, "Neispravno razdoblje.");
    res.json({ zapisi: (await pool.query(SQL.zapRazdoblje, [od, doD])).rows.map(zapRed), prava: { uredjuje: pr.uredjuje, savijanje: pr.savijanje } });
  }));
  // Poništenje zapisa: tko ga je upisao unutar 30 min, ili tko mijenja projekte. Zapis ostaje u povijesti (označen kao poništen).
  app.post("/api/pracenje/zapisi/:id/ponisti", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    const z = (await pool.query(SQL.zapJedan, [String(req.params.id)])).rows.map(zapRed)[0];
    if (!z) throw greska(404, "Zapis nije pronađen.");
    if (z.ponisteno) return res.json({ ok: true });
    const ime = await imeZaposlenika(req.zaposlenikId);
    const svoj = pr.savijanje && z.upisaoId === req.zaposlenikId && Date.now() - Date.parse(z.upisano) < PONISTI_MINUTA * 60000;
    if (!svoj && !pr.uredjuje) throw greska(403, `Zapis poništava onaj tko ga je upisao (unutar ${PONISTI_MINUTA} min) ili tko mijenja projekte.`);
    await pool.query(SQL.zapPonisti, [z.id, ime]);
    res.json({ ok: true });
  }));
  // Nest datoteka: isključi (kriva datoteka, obrisana iz mape) ili vrati kao aktivnu (ista datoteka/revizija tada se zamjenjuje).
  app.post("/api/pracenje/datoteka/:id/aktivnost", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.uredjuje) throw greska(403, "Nest datoteke uključuje i isključuje tko mijenja projekte.");
    const projektId = String(req.body?.projektId || "");
    if (!ID.test(projektId)) throw greska(400, "Neispravan projekt.");
    const dat = await datotekeProjekta(projektId);
    const f = dat.find((x) => x.id === String(req.params.id) && x.vrsta === "nest");
    if (!f) throw greska(404, "Nest datoteka nije pronađena.");
    const ime = await imeZaposlenika(req.zaposlenikId);
    if (req.body?.aktivna === true) {
      if (f.stanje === "greska" || !f.podaci?.nestovi) throw greska(400, "Datoteka s greškom ne može biti aktivna.");
      if (f.stanje !== "aktivna") {
        for (const x of dat.filter((y) => y.vrsta === "nest" && y.stanje === "aktivna" && Number(y.debljina) === Number(f.debljina) && osnovaNesta(y.naziv) === osnovaNesta(f.naziv))) await pool.query(SQL.datStanje, [x.id, "zamijenjena", ime, "aktivna"]);
        await pool.query(SQL.datStanje, [f.id, "aktivna", ime, f.stanje]);
      }
    } else if (f.stanje === "aktivna") await pool.query(SQL.datStanje, [f.id, "iskljucena", ime, "aktivna"]);
    res.json(await stanjeProjekta(projektId, pr, req.zaposlenikId));
  }));
  // Aktivni nestovi svih projekata (Plan rezanja: uz program "1,00_199-01" prikazuju se nestovi te debljine tog projekta).
  app.get("/api/pracenje/nestovi", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.cita) throw greska(403, "Vaša pozicija nema pristup praćenju izrade.");
    const rows = (await pool.query(SQL.datAktivniNestovi)).rows;
    res.json({ nestovi: rows.map((r) => ({ id: r.id, projektId: r.projekt_id, naziv: r.naziv, debljina: Number(r.debljina), rev: Number(r.rev) || 0, broj: (r.podaci?.nestovi || []).length, ploca: (r.podaci?.nestovi || []).reduce((a, n) => a + (Number.isInteger(n.ponavljanja) && n.ponavljanja >= 1 ? n.ponavljanja : 1), 0) })), prava: { rezanje: pr.rezanje } });
  }));

  // ---------------- Sažetak upozorenja (Isporuke kupaonica) i jutarnje zvonce
  async function upozorenjaProjekta(projekt, praznici) {
    const dat = await datotekeProjekta(projekt.id);
    const akt = aktivnaVerzija(dat);
    if (!akt?.podaci) return null;
    const post = (await pool.query(SQL.postProjekta, [projekt.id])).rows;
    const veze = {}, zamjene = {}, preimenovanja = {};
    for (const r of post) { if (r.vrsta === "veza") veze[r.kljuc] = r.vrijednost; else if (r.vrsta === "zamjena") zamjene[r.kljuc] = r.vrijednost || []; else if (r.vrsta === "preimenovanje") preimenovanja[r.kljuc] = r.vrijednost; }
    const glob = {};
    for (const r of (await pool.query(SQL.postProjekta, [""])).rows) if (r.vrsta === "globalno") glob[r.kljuc] = r.vrijednost;
    const nestovi = dat.filter((x) => x.vrsta === "nest" && x.stanje === "aktivna");
    const kvacice = (await pool.query(SQL.kvProjekta, [projekt.id])).rows.map(kvRed).filter((k) => !k.ponisteno);
    const zapisi = (await pool.query(SQL.zapProjekta, [projekt.id])).rows.map(zapRed);
    const rez = I.stanjeRezanja(akt.podaci.profili, nestovi, kvacice, zamjene);
    const sav = I.savijenoPoProfilu(zapisi, preimenovanja);
    const upoz = I.upozorenjaRokova({ projekt, podaci: akt.podaci, veze, rezanje: rez, savijeno: sav, danas: zagrebDatum(), praznici, pragRezanje: glob.pragRezanje ?? 2, pragSavijanje: glob.pragSavijanje ?? 1 });
    const nepovezanih = (akt.podaci.tipovi || []).filter((tp) => !veze[tp.tip]).length;
    return { upoz, nepovezanih, glob };
  }
  const sazetakUpozorenja = (u) => u.upoz.filter((r) => r.razina !== "ok").slice(0, 5).map((r) => ({ datum: r.datum, dana: r.dana === Infinity ? null : r.dana, razina: r.razina, fali: r.fali.length, nijeIzrezano: r.fali.filter((f) => f.nijeIzrezano).length, stranica: r.stranice.length }));
  async function aktivniProjekti() { return ((await ucitajKljuc("projekti")) || []).filter((p) => p.koristiNormativ && !ZAVRSENI_STATUSI.includes(p.status)); }
  app.get("/api/pracenje/sazetak", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.cita) throw greska(403, "Vaša pozicija nema pristup praćenju izrade.");
    const praznici = (await ucitajKljuc("praznici")) || [];
    const projekti = [];
    for (const p of await aktivniProjekti()) {
      const u = await upozorenjaProjekta(p, praznici);
      if (u) projekti.push({ projektId: p.id, sifra: p.sifra, naziv: p.naziv, nepovezanih: u.nepovezanih, upozorenja: sazetakUpozorenja(u) });
    }
    res.json({ projekti });
  }));
  // Jutarnje zvonce: jednom dnevno (nakon 6:00 po zagrebačkom vremenu) za projekte s kritičnim rokom (nije izrezano ≤ prag rezanja, fali
  // savijenih ≤ prag savijanja) zadatak u zvoncu odabranim osobama (Praćenje izrade → Postavke upozorenja, najviše 2). Otvoren zadatak istog
  // projekta se ažurira (ne gomila se); završeni zadaci zvonca stariji od 30 dana se brišu.
  async function zvonceKrug({ sada = new Date(), prisilno = false } = {}) {
    const danas = zagrebDatum(sada);
    const glob = {};
    for (const r of (await pool.query(SQL.postProjekta, [""])).rows) if (r.vrsta === "globalno") glob[r.kljuc] = r.vrijednost;
    if (!prisilno && (zagrebSat(sada) < 6 || glob.zadnjeZvonce === danas)) return { preskoceno: true };
    const primatelji = Array.isArray(glob.primatelji) ? glob.primatelji : [];
    const oznaciDan = () => (prisilno ? null : pool.query(SQL.postUps, ["", "globalno", "zadnjeZvonce", JSON.stringify(danas), "sustav"]));
    if (!primatelji.length) { await oznaciDan(); return { poslano: 0, bezPrimatelja: true }; }
    const praznici = (await ucitajKljuc("praznici")) || [];
    const novi = [];
    for (const p of await aktivniProjekti()) {
      let u;
      try { u = await upozorenjaProjekta(p, praznici); } catch (e) { console.error(`Praćenje izrade — zvonce, projekt ${p.sifra}:`, e.message); continue; }
      const krit = u?.upoz.filter((r) => r.razina === "kriticno") || [];
      if (!krit.length) continue;
      const r = krit[0];
      const nijeIzr = r.fali.filter((f) => f.nijeIzrezano).length;
      novi.push({ kljuc: `pracenje|${p.id}`, projektId: p.id, naziv: `Praćenje izrade ${p.sifra}: isporuka ${fmtDatumHr(r.datum)} — fali ${r.fali.length} profila${nijeIzr ? ` (${nijeIzr} nije izrezano)` : ""}${krit.length > 1 ? `; još ${krit.length - 1} kritičnih rokova` : ""}. Projekt → Praćenje izrade.` });
    }
    const iso = sada.toISOString();
    const kriticni = new Set(novi.map((n) => n.kljuc));
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      let zadaci = (await client.query("SELECT value FROM app_data WHERE key = 'slobodniZadaci' FOR UPDATE")).rows[0]?.value || [];
      const granica = sada.getTime() - 30 * 24 * 3600 * 1000;
      zadaci = zadaci.filter((x) => !(x && x.zadaoId === "sustav" && x.pracenjeKljuc && x.izvrseno && Date.parse(x.datumIzvrsenja || x.zadanoDatum || iso) < granica));
      // zadatak zvonca za projekt koji više nije kritičan, ili osobu koja više ne prima zvonce → zatvara ga sustav
      let zatvoreno = 0;
      zadaci = zadaci.map((x) => (x && x.zadaoId === "sustav" && x.pracenjeKljuc && !x.izvrseno && (!kriticni.has(x.pracenjeKljuc) || !primatelji.includes(x.dodijeljenoId))
        ? (zatvoreno++, { ...x, izvrseno: true, izvrsioId: "sustav", datumIzvrsenja: iso }) : x));
      for (const n of novi) for (const prim of primatelji) {
        const i = zadaci.findIndex((x) => x && x.zadaoId === "sustav" && x.pracenjeKljuc === n.kljuc && x.dodijeljenoId === prim && !x.izvrseno);
        if (i >= 0) zadaci[i] = { ...zadaci[i], naziv: n.naziv, zadanoDatum: iso, dodjelaVidjena: false };
        else zadaci.push({ id: uid("prz"), naziv: n.naziv, dodijeljenoId: prim, planiraniDatum: null, izvrseno: false, izvrsioId: null, datumIzvrsenja: null, kreiraoId: "sustav", zadaoId: "sustav", zadanoDatum: iso, dodjelaVidjena: false, projektId: n.projektId, pracenjeKljuc: n.kljuc });
      }
      await client.query(`INSERT INTO app_data (key, value, updated_at) VALUES ('slobodniZadaci', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(zadaci)]);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally { client.release(); }
    await oznaciDan();
    return { poslano: novi.length * primatelji.length, projekata: novi.length };
  }
  const pokreniZvonce = () => {
    const krug = () => zvonceKrug().catch((e) => console.error("Praćenje izrade — jutarnje zvonce:", e.message));
    setTimeout(krug, 90 * 1000).unref?.();
    setInterval(krug, 30 * 60 * 1000).unref?.();
  };
  // Ručno pokretanje zvonca (tko mijenja projekte) — za provjeru postavki; ne ovisi o satu ni o tome je li danas već poslano.
  app.post("/api/pracenje/zvonce", autentikacija, obradi(async (req, res) => {
    if (!(await prava(req)).uredjuje) throw greska(403, "Zvonce pokreće tko mijenja projekte.");
    res.json(await zvonceKrug({ prisilno: true }));
  }));

  return { pripremi, primiDatoteku, pokreniZvonce, zvonceKrug, prava };
}

module.exports = { registrirajPracenje, SQL, VRSTE_ZAPISA };
