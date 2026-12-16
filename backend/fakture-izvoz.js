// Financije → Fakture-IZVOZ (od 12/2026): njemački Rechnung za inozemne kupce radi se u ERP-u umjesto u Wordu, a iz njega XRechnung.
//
// Službeni broj i knjiženje ostaju u Konplastu: kolegica izda račun u Konplastu (jedna stavka "… nach Abrechnungsblatt" ili stavke podloge),
// most ga donese u ERP (tablica izlazni_racuni), preglednik složi Rechnung PDF (str. 1 + Zahlungsspezifikation) i ovdje ga spremi; most mu
// zatim doda Aufmaß/Abrechnung (ili potpisanu potvrdu Bauleitunga) i potpisane skenove CMR-a i otpremnica iz mape "<mapa računa>\Otpremnice"
// te gotov PDF spremi u ECON_Fakture-IZVOZ_<godina> i u mapu računa projekta. XRechnung se radi istim mostom (vrsta "xrechnung"), s
// kumulativom iz ERP obračuna (obracun.js → kumulativZaMost) i tim PDF-om kao prilogom.
//
// Dvije vrste: "obracun" (obračunski list — Abschlag / Schlussrechnung; fakturiranje lista ide kroz obracun.js → fakturirajListIzvoz, koji
// dopušta promjenu SAMO fakturiranja tog lista) i "podloga" (podloga za fakturu po otpremnicama).
// Prava: kartica Financije → Fakture-IZVOZ (modul "fakturiranje", kartica "izvoz"); izmjene po zadanom svi s modulom, admin može suziti u Pozicijama.
// Tablice: izvoz_racuni (izrađeni Rechnungi s PDF-om str. 1–2), izvoz_skenovi (potpisani skenovi koje je kolegica učitala, dok ih most ne spremi na Z:).
const crypto = require("crypto");
const OB = require("./obracun");
const { rnIzTeksta } = require("./izlazni-racuni");
const AK = require("./akonto");

const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const datum = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : "");
const VRSTE = ["obracun", "podloga"];
const NAJVISE_PDF = 15 * 1024 * 1024; // str. 1–2 Rechnunga i zamrznuti Aufmaß/Abrechnung su vektorski PDF-ovi (desetci KB); skenovi idu zasebno
const NAJVISE_SKEN = 20 * 1024 * 1024;
const MOST_ZIV_MIN = 2;
// Broj dokumenta za naziv skena: "OTP-30-11-2/26" → "OTP-30-11-2-26", "CMR-30-11-1/26" → "CMR-30-11-1-26".
const oznakaDokumenta = (b) => tekst(b, 40).toUpperCase().replace(/[\\/:*?"<>|\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
const JE_DOKUMENT = /^(OTP|CMR)-[0-9A-Z-]{3,36}$/;
const bajtoviIzBase64 = (v, max, naziv) => {
  if (v == null || v === "") return null;
  const b = Buffer.from(String(v), "base64");
  if (!b.length) return null;
  if (b.length > max) throw greska(413, `${naziv} je prevelik.`);
  if (b.subarray(0, 5).toString("latin1") !== "%PDF-") throw greska(400, `${naziv} nije PDF.`);
  return b;
};
const mimeSkena = (b) => (b.subarray(0, 5).toString("latin1") === "%PDF-" ? "application/pdf"
  : b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b.subarray(1, 4).toString("latin1") === "PNG" ? "image/png" : "");

// Podaci Rechnunga koje ERP pamti (za ponovnu izradu, Lieferdaten, popis dokumenata čiji se skenovi prilažu) — samo dopuštena polja.
function ocistiPodatke(p) {
  const x = p && typeof p === "object" ? p : {};
  const dokumenti = (Array.isArray(x.dokumenti) ? x.dokumenti : []).slice(0, 60).map((d) => ({ vrsta: tekst(d?.vrsta, 3).toUpperCase() === "CMR" ? "CMR" : "OTP", broj: tekst(d?.broj, 40), oznaka: oznakaDokumenta(d?.broj) }))
    .filter((d) => JE_DOKUMENT.test(d.oznaka));
  return {
    dokumenti,
    zahlungsziel: datum(x.zahlungsziel), lieferdatum: datum(x.lieferdatum), erstellt: tekst(x.erstellt, 40), durch: tekst(x.durch, 120),
    naslov: tekst(x.naslov, 80), opisStavke: tekst(x.opisStavke, 200), porez: ["lieferung", "13b"].includes(x.porez) ? x.porez : "lieferung",
    lieferparitaet: tekst(x.lieferparitaet, 300), brutto: tekst(x.brutto, 60), lkw: tekst(x.lkw, 400), fahrer: tekst(x.fahrer, 400), lieferdaten: tekst(x.lieferdaten, 300),
    schluss: !!x.schluss, zaPlatiti: r2(x.zaPlatiti), listRb: Math.max(0, Math.floor(Number(x.listRb) || 0)), podlogaBroj: tekst(x.podlogaBroj, 40),
  };
}
const izRetka = (r) => ({
  id: r.id, projektId: r.projekt_id, vrsta: r.vrsta, izvorId: r.izvor_id, broj: r.broj, datum: r.datum, iznos: Number(r.iznos) || 0,
  podaci: r.podaci || {}, kreirao: r.kreirao, kreirano: r.kreirano, velicina: Number(r.velicina) || 0,
});

function registrirajFaktureIzvoz(app, d) {
  const { pool, express, autentikacija, mostAutentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, ucitajKljuc } = d;
  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS izvoz_racuni (
        id text PRIMARY KEY, projekt_id text NOT NULL, vrsta text NOT NULL, izvor_id text NOT NULL, broj text NOT NULL, datum text NOT NULL DEFAULT '',
        iznos numeric NOT NULL DEFAULT 0, podaci jsonb NOT NULL DEFAULT '{}', pdf bytea NOT NULL, kreirao text NOT NULL DEFAULT '',
        kreirano timestamptz NOT NULL DEFAULT now())`);
      await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_izvoz_racuni_broj ON izvoz_racuni (broj)");
      await pool.query(`CREATE TABLE IF NOT EXISTS izvoz_skenovi (
        id text PRIMARY KEY, projekt_id text NOT NULL, oznaka text NOT NULL, mime text NOT NULL, sadrzaj bytea NOT NULL,
        dodao text NOT NULL DEFAULT '', dodano timestamptz NOT NULL DEFAULT now())`);
      for (const t of ["izvoz_racuni", "izvoz_skenovi"]) {
        await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
        await pool.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${t} FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${t} FROM authenticated; END IF; END $$`);
      }
    } catch (e) {
      console.error("Greška kod pripreme tablica Fakture-IZVOZ:", e);
    }
  };
  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      console.error("Greška Fakture-IZVOZ:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  const ovlasti = async (req) => {
    const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
    const moduli = pozicija?.moduli?.length ? pozicija.moduli : ["dashboard"];
    const dz = dozvolaZaKarticu(pozicija, "fakturiranje", "izvoz");
    const citanje = moduli.includes("fakturiranje") && dz.pristup;
    return { citanje, izmjene: citanje && dz.izmjene };
  };
  const trebaCitanje = async (req) => { if (!(await ovlasti(req)).citanje) throw greska(403, "Vaša pozicija nema pristup kartici Fakture-IZVOZ."); };
  const trebaIzmjene = async (req) => { if (!(await ovlasti(req)).izmjene) throw greska(403, "Vaša pozicija nema ovlaštenje za izradu računa u Fakture-IZVOZ."); };
  const projektPoId = async (projektId) => {
    if (!ID.test(String(projektId || ""))) throw greska(400, "Neispravan projekt.");
    const p = ((await ucitajKljuc("projekti")) || []).find((x) => x.id === projektId);
    if (!p) throw greska(404, "Projekt nije pronađen.");
    return p;
  };
  const imeZaposlenika = async (zid) => { const z = ((await ucitajKljuc("zaposlenici")) || []).find((x) => x.id === zid); return z ? `${z.ime || ""} ${z.prezime || ""}`.trim() : ""; };
  const danasHr = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });
  // Zadatak za most (isti red kao XRechnung, most-veza.js). Čitanje (popis skenova) ne čeka druge zadatke projekta; ostalo ide jedan po jedan.
  const dodajZadatak = async (q, { vrsta, projekt, ime, zaposlenikId, podaci, citanje = false }) => {
    const id = crypto.randomUUID();
    const p = { sifra: tekst(projekt.sifra, 60), naziv: tekst(projekt.naziv, 160), mapa: tekst(projekt.mapa, 400), ...podaci };
    const r = await q.query(
      `INSERT INTO most_zadaci (id, vrsta, projekt_id, status, podaci, kreirao, kreirao_ime)
       SELECT $1::text, $2::text, $3::text, 'Čeka', $4::jsonb, $5::text, $6::text
       WHERE $7::boolean OR NOT EXISTS (SELECT 1 FROM most_zadaci WHERE projekt_id = $3 AND vrsta NOT IN ('xrechnung-popis', 'izvoz-skenovi') AND status IN ('Čeka', 'Obrada'))
       RETURNING id`, [id, vrsta, projekt.id, JSON.stringify(p), zaposlenikId, ime, citanje]);
    if (!r.rowCount) throw greska(409, "Za ovaj projekt most već ima zadatak koji čeka ili se obrađuje — pričekajte da završi.");
    return id;
  };

  // ---------- Pregled za karticu ----------
  // Obračuni projekata (s prilozima listova bez sadržaja), izrađeni Rechnungi, računi iz Konplasta (zadnjih 400 dana, s RN-om iz napomene),
  // zadaci mosta za Fakture-IZVOZ i XRechnung (zadnjih 30 dana), skenovi koji čekaju most i je li most živ.
  app.get("/api/izvoz/pregled", autentikacija, obradi(async (req, res) => {
    await trebaCitanje(req);
    const [obracuni, prilozi, racuni, zadaci, skenovi, kontakt] = await Promise.all([
      pool.query("SELECT projekt_id, podaci, verzija FROM obracun_projekta").then((r) => r.rows).catch(() => []),
      pool.query("SELECT id, projekt_id, list_id, vrsta, naziv FROM obracun_prilozi").then((r) => r.rows).catch(() => []),
      pool.query("SELECT id, projekt_id, vrsta, izvor_id, broj, datum, iznos, podaci, kreirao, kreirano, octet_length(pdf) AS velicina FROM izvoz_racuni ORDER BY kreirano DESC LIMIT 1000").then((r) => r.rows),
      pool.query(`SELECT id, vrsta, projekt_id, status, podaci, kreirao_ime, kreirano, zavrseno, rezultat FROM most_zadaci
                  WHERE vrsta IN ('izvoz-rechnung', 'izvoz-skenovi', 'izvoz-sken', 'xrechnung') AND kreirano > now() - interval '30 days' ORDER BY kreirano DESC LIMIT 400`).then((r) => r.rows).catch(() => []),
      pool.query("SELECT id, projekt_id, oznaka, mime, dodao, dodano FROM izvoz_skenovi ORDER BY dodano").then((r) => r.rows),
      pool.query("SELECT vrijednost FROM most_stanje WHERE kljuc = 'kontakt'").then((r) => r.rows[0]?.vrijednost || null).catch(() => null),
    ]);
    // A-Konto (avansni računi N/1/3, akonto.js): usporedba s Konplastom po avansu i sljedeći slobodni broj.
    const stanjeAk = await pool.query("SELECT vrijednost FROM most_stanje WHERE kljuc = $1", ["avansiKonplast"]).then((r) => r.rows[0]?.vrijednost || null).catch(() => null);
    const [projektiAk, kupciAk] = await Promise.all([ucitajKljuc("projekti"), ucitajKljuc("kupci")]);
    const danasAk = danasHr(), godinaAk = Number(danasAk.slice(0, 4));
    const akontoKonplast = {};
    for (const o of obracuni) {
      if (!(o.podaci?.vorauszahlungen || []).some((v) => AK.redniBrojAkonta(v.racunBroj))) continue;
      const p = (projektiAk || []).find((x) => x.id === o.projekt_id);
      const kupac = p?.kupacId ? (kupciAk || []).find((k) => k.id === p.kupacId) || null : null;
      Object.assign(akontoKonplast, AK.usporedbeObracuna(o.podaci, stanjeAk, { kupac, sifra: p?.sifra || "", godina: godinaAk, danas: danasAk }));
    }
    const sljedeciAkonto = AK.sljedeciBrojAkonta({ obracuni: obracuni.map((o) => ({ projektId: o.projekt_id, podaci: o.podaci })), stanje: stanjeAk, godina: godinaAk });
    let konplast = [];
    try {
      konplast = (await pool.query(`SELECT podaci FROM izlazni_racuni WHERE vrsta = 'racun' AND datum >= (now() - interval '400 days')::date ORDER BY datum DESC LIMIT 3000`)).rows
        .map(({ podaci: p }) => ({ broj: p.broj, datum: p.datum, neto: Number(p.iznosi?.neto) || 0, kupac: p.kupac?.naziv || "", rn: rnIzTeksta((p.napomene || []).join(" | ")), stavke: (p.stavke || []).slice(0, 20).map((s) => ({ naziv: s.naziv, kolicina: s.kolicina, jm: s.jm, iznos: s.iznos })) }));
    } catch { konplast = []; }
    const zadnjiPut = Date.parse(kontakt?.zadnjiPut || "");
    res.json({
      obracuni: obracuni.map((o) => ({ projektId: o.projekt_id, podaci: o.podaci, verzija: o.verzija })),
      prilozi: prilozi.map((p) => ({ id: p.id, projektId: p.projekt_id, listId: p.list_id, vrsta: p.vrsta, naziv: p.naziv })),
      racuni: racuni.map(izRetka),
      konplast,
      zadaci: zadaci.map((z) => ({ id: z.id, vrsta: z.vrsta, projektId: z.projekt_id, status: z.status, izvozId: z.podaci?.izvozId || "", racunBroj: z.podaci?.racunBroj || "", oznaka: z.podaci?.oznaka || "", kreiraoIme: z.kreirao_ime || "", kreirano: z.kreirano, zavrseno: z.zavrseno, rezultat: z.rezultat || null })),
      skenoviNaCekanju: skenovi.map((s) => ({ id: s.id, projektId: s.projekt_id, oznaka: s.oznaka, dodao: s.dodao, dodano: s.dodano })),
      most: { povezan: Number.isFinite(zadnjiPut) && Date.now() - zadnjiPut < MOST_ZIV_MIN * 60000, zadnjiPut: kontakt?.zadnjiPut || null },
      akontoKonplast, sljedeciAkonto,
    });
  }));

  // ---------- Izrada Rechnunga ----------
  // body: { projektId, vrsta: "obracun"|"podloga", izvorId (list / podloga), konplast: { broj, datum, iznos }, podaci (vidi ocistiPodatke), pdf (base64, str. 1–2),
  //         za "obracun" još: obracun: { podaci, verzija } (list fakturiran u pregledniku — promijeniStatus), aufmass, abrechnung (base64 PDF),
  //         zamijeni: true za ponovnu izradu istog broja }.
  // Isti broj računa iz Konplasta smije imati samo jedan Rechnung; ponovna izrada (ispravak izgleda, novi skenovi) zamjenjuje prethodni zapis.
  app.post("/api/izvoz/rechnung", autentikacija, express.json({ limit: "5mb" }), obradi(async (req, res) => {
    await trebaIzmjene(req);
    const b = req.body || {};
    const projekt = await projektPoId(b.projektId);
    const vrsta = VRSTE.includes(b.vrsta) ? b.vrsta : null;
    if (!vrsta) throw greska(400, "Neispravna vrsta računa.");
    const izvorId = String(b.izvorId || "");
    if (!ID.test(izvorId)) throw greska(400, "Neispravan obračunski list / podloga.");
    const broj = tekst(b.konplast?.broj, 40);
    if (!/^\d{1,6}(\/\d{1,6}){1,3}$/.test(broj)) throw greska(400, "Broj računa iz Konplasta mora biti u obliku 138/1/8.");
    const datumRacuna = datum(b.konplast?.datum);
    if (!datumRacuna) throw greska(400, "Nedostaje datum računa.");
    const pdf = bajtoviIzBase64(b.pdf, NAJVISE_PDF, "Rechnung PDF");
    if (!pdf) throw greska(400, "Nedostaje Rechnung PDF.");
    const podaci = ocistiPodatke(b.podaci);
    const ime = await imeZaposlenika(req.zaposlenikId);
    const client = await pool.connect();
    let id;
    try {
      await client.query("BEGIN");
      const postoji = (await client.query("SELECT id, projekt_id, izvor_id FROM izvoz_racuni WHERE broj = $1 FOR UPDATE", [broj])).rows[0];
      if (postoji && (postoji.projekt_id !== projekt.id || postoji.izvor_id !== izvorId)) throw greska(409, `Za račun ${broj} već postoji Rechnung na drugom projektu ili listu.`);
      if (postoji && b.zamijeni !== true) throw greska(409, `Rechnung za račun ${broj} već postoji — za ponovnu izradu potvrdite zamjenu.`);
      if (vrsta === "obracun") {
        const ob = (await client.query(OB.SQL_OBRACUNA.jedanZakljucaj, [projekt.id])).rows[0];
        const list = (ob?.podaci?.listovi || []).find((l) => l.id === izvorId);
        if (!list) throw greska(404, "Obračunski list nije pronađen.");
        if (list.status === "fakturirano") {
          // Ponovna izrada za već fakturirani list: broj se mora poklapati, obračun se ne mijenja.
          if (String(list.racunBroj || "").replace(/\s+/g, "") !== broj) throw greska(409, `List je već fakturiran računom ${list.racunBroj}.`);
        } else {
          const n = await OB.fakturirajListIzvoz(client, {
            projektId: projekt.id, podaci: b.obracun?.podaci, verzija: Math.floor(Number(b.obracun?.verzija) || 0), listId: izvorId, ime, danas: danasHr(),
            aufmass: bajtoviIzBase64(b.aufmass, NAJVISE_PDF, "Aufmaßblatt"), abrechnung: bajtoviIzBase64(b.abrechnung, NAJVISE_PDF, "Abrechnungsblatt"),
            nazivi: { aufmass: tekst(b.nazivAufmass, 160), abrechnung: tekst(b.nazivAbrechnung, 160) },
          });
          if (String(n.racunBroj || "").replace(/\s+/g, "") !== broj) throw greska(400, "Broj računa na listu ne odgovara računu iz Konplasta.");
        }
      }
      if (postoji) await client.query("DELETE FROM izvoz_racuni WHERE id = $1", [postoji.id]);
      id = crypto.randomUUID();
      await client.query(`INSERT INTO izvoz_racuni (id, projekt_id, vrsta, izvor_id, broj, datum, iznos, podaci, pdf, kreirao) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, projekt.id, vrsta, izvorId, broj, datumRacuna, r2(b.konplast?.iznos), JSON.stringify(podaci), pdf, ime]);
      await dodajZadatak(client, { vrsta: "izvoz-rechnung", projekt, ime, zaposlenikId: req.zaposlenikId, podaci: { izvozId: id, racunBroj: broj, racunDatum: datumRacuna, dokumenti: podaci.dokumenti, vrstaRacuna: vrsta, izvorId } });
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    res.json({ ok: true, id });
  }));

  // PDF str. 1–2 (pregled u pregledniku).
  app.get("/api/izvoz/racun/:id/pdf", autentikacija, obradi(async (req, res) => {
    await trebaCitanje(req);
    const r = (await pool.query("SELECT broj, pdf FROM izvoz_racuni WHERE id = $1", [String(req.params.id || "")])).rows[0];
    if (!r) throw greska(404, "Rechnung nije pronađen.");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(`Rechnung Nr. ${r.broj.replace(/\//g, "-")}.pdf`)}`);
    res.send(Buffer.from(r.pdf));
  }));

  // ---------- XRechnung iz Rechnunga ----------
  // body: { izvozId, eAdresa, referenca } — zadatak mosta "xrechnung" za broj računa iz Konplasta; Schlussrechnung iz lista obračuna.
  app.post("/api/izvoz/xrechnung", autentikacija, obradi(async (req, res) => {
    await trebaIzmjene(req);
    const r = (await pool.query("SELECT projekt_id, broj, podaci FROM izvoz_racuni WHERE id = $1", [String(req.body?.izvozId || "")])).rows[0];
    if (!r) throw greska(404, "Najprije izradite Rechnung.");
    const projekt = await projektPoId(r.projekt_id);
    const email = tekst(req.body?.eAdresa, 254);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw greska(400, "E-adresa kupca za račune nije ispravna.");
    const ime = await imeZaposlenika(req.zaposlenikId);
    const id = await dodajZadatak(pool, { vrsta: "xrechnung", projekt, ime, zaposlenikId: req.zaposlenikId,
      podaci: { eAdresa: email, referenca: tekst(req.body?.referenca, 100), racunBroj: r.broj, izvozId: req.body.izvozId, ...(r.podaci?.schluss ? { schluss: true } : {}) } });
    res.json({ ok: true, zadatakId: id });
  }));

  // ---------- XRechnung A-Konto (avansni račun) iz ERP-a ----------
  // body: { projektId, avansId, eAdresa, referenca } — zadatak mosta "xrechnung" za broj avansa; most račun 386 slaže iz podataka avansa
  // (obracun.js → racunErp), s A-Konto PDF-om iz obračuna, ne čeka Konplast.
  app.post("/api/izvoz/akonto-xrechnung", autentikacija, obradi(async (req, res) => {
    await trebaIzmjene(req);
    const projekt = await projektPoId(req.body?.projektId);
    const ob = (await pool.query(OB.SQL_OBRACUNA.jedan, [projekt.id])).rows[0]?.podaci;
    const avans = (ob?.vorauszahlungen || []).find((v) => v.id === String(req.body?.avansId || ""));
    if (!avans) throw greska(404, "Avans nije pronađen u obračunu projekta.");
    const broj = AK.normalizirajBrojAkonta(avans.racunBroj);
    if (!AK.redniBrojAkonta(broj)) throw greska(400, "Avans nema broj avansnog računa (N/1/3) — upišite ga u Obračunu projekta.");
    const prilog = (await pool.query(OB.SQL_OBRACUNA.priloziLista, [projekt.id, avans.id])).rows.some((x) => x.vrsta === "akonto");
    if (!prilog) throw greska(409, "Avans još nema A-Konto PDF — u Obračunu projekta kliknite „Spremi i PDF”.");
    const email = tekst(req.body?.eAdresa, 254);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw greska(400, "E-adresa kupca za račune nije ispravna.");
    const ime = await imeZaposlenika(req.zaposlenikId);
    const id = await dodajZadatak(pool, { vrsta: "xrechnung", projekt, ime, zaposlenikId: req.zaposlenikId, podaci: { eAdresa: email, referenca: tekst(req.body?.referenca, 100), racunBroj: broj } });
    res.json({ ok: true, zadatakId: id });
  }));

  // ---------- Skenovi potpisanih otpremnica i CMR-ova ----------
  // Popis skenova u mapi "<mapa računa>\Otpremnice" (most čita mapu; rezultat zadatka nosi nazive datoteka).
  app.post("/api/izvoz/skenovi", autentikacija, obradi(async (req, res) => {
    await trebaCitanje(req);
    const projekt = await projektPoId(req.body?.projektId);
    const id = await dodajZadatak(pool, { vrsta: "izvoz-skenovi", projekt, ime: await imeZaposlenika(req.zaposlenikId), zaposlenikId: req.zaposlenikId, podaci: {}, citanje: true });
    res.json({ ok: true, zadatakId: id });
  }));
  // PUT ?projekt=<id>&broj=OTP-30-11-2/26 — tijelo je sken (PDF, JPG ili PNG); most ga spremi kao "<mapa računa>\Otpremnice\OTP-30-11-2-26.pdf".
  app.put("/api/izvoz/sken", autentikacija, express.raw({ type: () => true, limit: NAJVISE_SKEN }), obradi(async (req, res) => {
    await trebaIzmjene(req);
    const projekt = await projektPoId(req.query.projekt);
    const oznaka = oznakaDokumenta(req.query.broj);
    if (!JE_DOKUMENT.test(oznaka)) throw greska(400, "Broj dokumenta mora biti otpremnica (OTP-…) ili CMR (CMR-…).");
    const bajtovi = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!bajtovi.length) throw greska(400, "Datoteka je prazna.");
    const mime = mimeSkena(bajtovi);
    if (!mime) throw greska(400, "Sken mora biti PDF, JPG ili PNG.");
    const ime = await imeZaposlenika(req.zaposlenikId);
    const id = crypto.randomUUID();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("INSERT INTO izvoz_skenovi (id, projekt_id, oznaka, mime, sadrzaj, dodao) VALUES ($1, $2, $3, $4, $5, $6)", [id, projekt.id, oznaka, mime, bajtovi, ime]);
      await dodajZadatak(client, { vrsta: "izvoz-sken", projekt, ime, zaposlenikId: req.zaposlenikId, podaci: { skenId: id, oznaka, nastavak: { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" }[mime] }, citanje: true });
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    res.json({ ok: true, id, oznaka });
  }));

  // ---------- Most ----------
  if (mostAutentikacija) {
    app.get("/api/most/izvoz/racun/:id/pdf", mostAutentikacija, obradi(async (req, res) => {
      const r = (await pool.query("SELECT pdf FROM izvoz_racuni WHERE id = $1", [String(req.params.id || "")])).rows[0];
      if (!r) throw greska(404, "Rechnung nije pronađen.");
      res.setHeader("Content-Type", "application/pdf");
      res.send(Buffer.from(r.pdf));
    }));
    // Za XRechnung: je li račun broj X projekta (šifra) izrađen u Fakture-IZVOZ (tada most prilaže gotov Rechnung PDF iz mape računa).
    app.get("/api/most/izvoz/racun", mostAutentikacija, obradi(async (req, res) => {
      const broj = tekst(req.query.broj, 40);
      const r = (await pool.query("SELECT id, projekt_id, vrsta, podaci FROM izvoz_racuni WHERE broj = $1", [broj])).rows[0];
      const p = r && ((await ucitajKljuc("projekti")) || []).find((x) => x.id === r.projekt_id);
      if (!r || !p || String(p.sifra || "").trim() !== tekst(req.query.sifra, 60)) return res.json({ nadjeno: false });
      res.json({ nadjeno: true, id: r.id, vrsta: r.vrsta, dokumenti: r.podaci?.dokumenti || [], schluss: !!r.podaci?.schluss });
    }));
    app.get("/api/most/izvoz/sken/:id", mostAutentikacija, obradi(async (req, res) => {
      const r = (await pool.query("SELECT mime, sadrzaj FROM izvoz_skenovi WHERE id = $1", [String(req.params.id || "")])).rows[0];
      if (!r) throw greska(404, "Sken nije pronađen (možda je već spremljen).");
      res.setHeader("Content-Type", r.mime);
      res.send(Buffer.from(r.sadrzaj));
    }));
    // Most je sken spremio na Z: — iz baze se briše (original je na serveru).
    app.delete("/api/most/izvoz/sken/:id", mostAutentikacija, obradi(async (req, res) => {
      await pool.query("DELETE FROM izvoz_skenovi WHERE id = $1", [String(req.params.id || "")]);
      res.json({ ok: true });
    }));
  }

  pripremi();
  return { pripremi };
}

module.exports = { registrirajFaktureIzvoz, ocistiPodatke, oznakaDokumenta, JE_DOKUMENT };
