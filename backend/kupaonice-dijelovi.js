// Gotovost dijelova kupaonica po naljepnici s QR-om (pod, stranice MK-1…MK-n, krov) — tko je i kada evidentirao.
// Događaji su u vlastitoj tablici kupaonice_dijelovi (ne u popisu projekata), pa ih stari otvoreni preglednik ne može prebrisati.
// Svaki upis zaključava popis projekata (FOR UPDATE) i u istoj transakciji postavlja "spremno za otpremu" na retku isporuke PB-a
// (logika u kupaonice-dijelovi-logika.js). Krov: "gotovo" (skenirano) i "isporuceno" (skupno, bez otpremnice — samo evidencija).
const crypto = require("crypto");
const L = require("./kupaonice-dijelovi-logika");

const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u001F]/g, "").trim().slice(0, max);
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const uid = (p) => `${p}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
const PONISTI_MINUTA = 30;
const IZVORI = ["sken", "qr", "rucno"];

const SQL = {
  ins: "INSERT INTO kupaonice_dijelovi (id, zahtjev_id, projekt_id, pb_id, dio, vrsta, operater_id, upisao, upisao_id, izvor, datum, tekst) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
  zahtjev: "SELECT id FROM kupaonice_dijelovi WHERE zahtjev_id = $1",
  aktivniProjekata: "SELECT id, projekt_id, pb_id, dio, vrsta, operater_id, upisao, upisao_id, upisano, izvor, datum, tekst FROM kupaonice_dijelovi WHERE projekt_id = ANY($1) AND ponisteno IS NULL ORDER BY upisano",
  jedan: "SELECT id, projekt_id, pb_id, dio, vrsta, operater_id, upisao, upisao_id, upisano, izvor, datum, tekst, ponisteno FROM kupaonice_dijelovi WHERE id = $1",
  ponisti: "UPDATE kupaonice_dijelovi SET ponisteno = now(), ponistio = $2 WHERE id = $1 AND ponisteno IS NULL",
  spremiProjekte: `INSERT INTO app_data (key, value, updated_at) VALUES ('projekti', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
};
const iso = (v) => (v ? new Date(v).toISOString() : null);
const red = (r) => ({ id: r.id, projektId: r.projekt_id, pbId: r.pb_id, dio: r.dio, vrsta: r.vrsta, operaterId: r.operater_id || "", upisao: r.upisao, upisaoId: r.upisao_id || "", upisano: iso(r.upisano), izvor: r.izvor, datum: r.datum || "", tekst: r.tekst || "" });

function registrirajDijeloveKupaonica(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, ucitajKljuc, pravaPracenja } = d;
  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS kupaonice_dijelovi (
        id text PRIMARY KEY, zahtjev_id text NOT NULL UNIQUE, projekt_id text NOT NULL, pb_id text NOT NULL, dio text NOT NULL, vrsta text NOT NULL,
        operater_id text NOT NULL DEFAULT '', upisao text NOT NULL, upisao_id text NOT NULL DEFAULT '', upisano timestamptz NOT NULL DEFAULT now(),
        izvor text NOT NULL, datum text NOT NULL DEFAULT '', tekst text NOT NULL DEFAULT '', ponisteno timestamptz, ponistio text NOT NULL DEFAULT '')`);
      await pool.query("CREATE INDEX IF NOT EXISTS idx_kupaonice_dijelovi_projekt ON kupaonice_dijelovi (projekt_id)");
      // isti dio istog PB-a ne može biti dvaput aktivno "gotov" (dvostruko skeniranje) — drugi pokušaj javlja tko je već evidentirao
      await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_kupaonice_dijelovi_aktivni ON kupaonice_dijelovi (projekt_id, pb_id, dio, vrsta) WHERE ponisteno IS NULL");
      await pool.query("ALTER TABLE kupaonice_dijelovi ENABLE ROW LEVEL SECURITY");
      await pool.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON kupaonice_dijelovi FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON kupaonice_dijelovi FROM authenticated; END IF; END $$");
    } catch (e) { console.error("Greška kod pripreme tablice dijelova kupaonica:", e); }
  };
  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      console.error("Greška evidencije dijelova kupaonica:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  // Tko smije: evidentira gotovost tko upisuje savijanje (preša), tko mijenja Isporuke kupaonica ili tko mijenja projekte;
  // krov isporučen i poništavanje tuđih zapisa: Isporuke kupaonica (izmjene) ili projekti.
  const prava = async (req) => {
    const pp = await pravaPracenja(req);
    const poz = await ucitajPozicijuZaposlenika(req.zaposlenikId);
    const moduli = poz?.moduli?.length ? poz.moduli : ["dashboard"];
    const isp = dozvolaZaKarticu(poz, "proizvodnja", "isporuke");
    const imaIsp = moduli.includes("proizvodnja") && isp.pristup;
    const uredjuje = pp.uredjuje || (imaIsp && isp.izmjene);
    return { cita: pp.cita || imaIsp, evidentira: uredjuje || pp.savijanje, uredjuje };
  };
  const imenaZaposlenika = async () => new Map(((await ucitajKljuc("zaposlenici")) || []).map((z) => [z.id, `${z.ime || ""} ${z.prezime || ""}`.trim()]));
  // Dohvati aktivne događaje za projekte (unutar iste veze ako je zadana — transakcija).
  const aktivni = async (veza, projektIds, imena) => (await veza.query(SQL.aktivniProjekata, [projektIds])).rows.map(red).map((x) => ({ ...x, operaterIme: imena.get(x.operaterId) || "" }));

  // Zajednički dio upisa i poništenja: zaključaj projekte, napravi promjenu, preračunaj spremno za zahvaćene PB-ove, spremi projekte.
  // Imena se čitaju PRIJE zaključavanja: unutar transakcije se ne smije tražiti druga veza iz poola (inače se pool može zaglaviti).
  // fn smije vratiti i izmijenjeni popis projekata (rezultat.projekti) — tada se on sprema i na njemu se preračunava.
  // zahvaceni: Map projektId → Set "pbId|grupa" (grupa retka isporuke koji treba preračunati).
  async function uTransakciji(fn, zaposlenikId) {
    const imena = await imenaZaposlenika();
    const veza = await pool.connect();
    try {
      await veza.query("BEGIN");
      const r = await veza.query("SELECT value FROM app_data WHERE key = 'projekti' FOR UPDATE");
      const projekti = r.rows[0]?.value || [];
      const rezultat = await fn(veza, projekti, imena);
      let promijenjeno = Array.isArray(rezultat.projekti);
      let noviProjekti = promijenjeno ? rezultat.projekti : projekti;
      for (const [projektId, kljucevi] of rezultat.zahvaceni || new Map()) {
        const p = noviProjekti.find((x) => x.id === projektId);
        if (!p) continue;
        const ciljevi = [...kljucevi].map((k) => { const [pbId, grupa] = k.split("|"); return { pbId, grupa }; });
        const { projekt, promjene } = L.primijeniGotovost(p, await aktivni(veza, [projektId], imena), ciljevi, { vrijeme: new Date().toISOString(), tko: imena.get(zaposlenikId) || "", tkoId: zaposlenikId });
        if (promjene.length) { promijenjeno = true; noviProjekti = noviProjekti.map((x) => (x.id === projektId ? projekt : x)); (rezultat.promjene ||= []).push(...promjene.map((c) => ({ ...c, projektId }))); }
      }
      if (promijenjeno) await veza.query(SQL.spremiProjekte, [JSON.stringify(noviProjekti)]);
      await veza.query("COMMIT");
      return { ...rezultat, projekti: promijenjeno ? noviProjekti : null };
    } catch (e) {
      await veza.query("ROLLBACK").catch(() => {});
      throw e;
    } finally { veza.release(); }
  }

  app.get("/api/kupaonice/dijelovi", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.cita) throw greska(403, "Vaša pozicija nema pristup evidenciji kupaonica.");
    const ids = String(req.query.projekti || "").split(",").map((x) => x.trim()).filter((x) => ID.test(x)).slice(0, 100);
    if (!ids.length) return res.json({ zapisi: [], prava: pr });
    res.json({ zapisi: await aktivni(pool, ids, await imenaZaposlenika()), prava: pr });
  }));

  // Upis: [{ zahtjevId, projektId, pbId, dio, vrsta, operaterId, izvor, datum }] — skeniranje jednog dijela ili "krov isporučen" za više PB-ova.
  app.post("/api/kupaonice/dijelovi", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.evidentira) throw greska(403, "Gotovost dijelova evidentira tko upisuje savijanje ili mijenja Isporuke kupaonica.");
    const lista = Array.isArray(req.body?.zapisi) ? req.body.zapisi : [];
    if (!lista.length || lista.length > 300) throw greska(400, "Pošaljite 1–300 zapisa.");
    const ime = (await imenaZaposlenika()).get(req.zaposlenikId) || "";
    const odg = await uTransakciji(async (veza, projekti, imena) => {
      const zahvaceni = new Map();
      const vec = [];
      let novih = 0, ponovljenih = 0;
      const upisani = [];
      const postojeci = new Map(); // projektId → aktivni događaji
      for (const z of lista) {
        const zahtjevId = tekst(z?.zahtjevId, 80);
        const projektId = String(z?.projektId || "");
        const pbId = String(z?.pbId || "");
        const dio = String(z?.dio || "");
        const vrsta = String(z?.vrsta || "gotovo");
        const operaterId = String(z?.operaterId || "");
        const izvor = IZVORI.includes(z?.izvor) ? z.izvor : "rucno";
        const datum = String(z?.datum || "");
        if (!ID.test(zahtjevId)) throw greska(400, "Nedostaje broj unosa.");
        if (!ID.test(projektId) || !ID.test(pbId) || !L.jeDio(dio)) throw greska(400, "Neispravna naljepnica (projekt, proizvodni broj ili dio).");
        if (vrsta === "isporuceno" && !pr.uredjuje) throw greska(403, "Isporuku krova bilježi tko mijenja Isporuke kupaonica.");
        if (datum && !DATUM.test(datum)) throw greska(400, "Neispravan datum.");
        if (operaterId && !imena.has(operaterId)) throw greska(400, "Operater nije pronađen.");
        const projekt = projekti.find((p) => p.id === projektId);
        const g = L.provjeriZapis(projekt, { pbId, dio, vrsta });
        if (g) throw greska(400, g);
        if ((await veza.query(SQL.zahtjev, [zahtjevId])).rows.length) { ponovljenih++; continue; }
        if (!postojeci.has(projektId)) postojeci.set(projektId, await aktivni(veza, [projektId], imena));
        const isti = postojeci.get(projektId).find((x) => x.pbId === pbId && x.dio === dio && x.vrsta === vrsta);
        if (isti) { vec.push(isti); continue; }
        const novi = { id: uid("kd"), projektId, pbId, dio, vrsta, operaterId, upisao: ime, upisaoId: req.zaposlenikId, upisano: new Date().toISOString(), izvor, datum: datum || new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" }), tekst: tekst(z?.tekst, 300), operaterIme: imena.get(operaterId) || "" };
        await veza.query(SQL.ins, [novi.id, zahtjevId, projektId, pbId, dio, vrsta, operaterId, ime, req.zaposlenikId, izvor, novi.datum, novi.tekst]);
        postojeci.get(projektId).push(novi);
        upisani.push(novi);
        novih++;
        if (L.grupaDijela(dio)) { if (!zahvaceni.has(projektId)) zahvaceni.set(projektId, new Set()); zahvaceni.get(projektId).add(`${pbId}|${L.grupaDijela(dio)}`); }
      }
      return { novih, ponovljenih, vec, upisani, zahvaceni };
    }, req.zaposlenikId);
    res.json({ ok: true, novih: odg.novih, ponovljenih: odg.ponovljenih, vec: odg.vec, upisani: odg.upisani, promjene: odg.promjene || [], projekti: odg.projekti });
  }));

  // Poništenje: tko je upisao unutar 30 min, ili tko mijenja Isporuke kupaonica / projekte. Zapis ostaje u bazi (označen kao poništen).
  app.post("/api/kupaonice/dijelovi/:id/ponisti", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    const ime = (await imenaZaposlenika()).get(req.zaposlenikId) || "";
    const odg = await uTransakciji(async (veza) => {
      const z = (await veza.query(SQL.jedan, [String(req.params.id)])).rows[0];
      if (!z) throw greska(404, "Zapis nije pronađen.");
      if (z.ponisteno) return { zahvaceni: new Map() };
      const svoj = pr.evidentira && z.upisao_id === req.zaposlenikId && Date.now() - Date.parse(iso(z.upisano)) < PONISTI_MINUTA * 60000;
      if (!svoj && !pr.uredjuje) throw greska(403, `Zapis poništava onaj tko ga je upisao (unutar ${PONISTI_MINUTA} min) ili tko mijenja Isporuke kupaonica.`);
      await veza.query(SQL.ponisti, [z.id, ime]);
      return { zahvaceni: L.grupaDijela(z.dio) ? new Map([[z.projekt_id, new Set([`${z.pb_id}|${L.grupaDijela(z.dio)}`])]]) : new Map() };
    }, req.zaposlenikId);
    res.json({ ok: true, promjene: odg.promjene || [], projekti: odg.projekti });
  }));

  // Kartica operatera (QR "OP:<kiosk kod>" ili Weintek zaslon uz prešu ?op=<oznaka>): kod pretvara poslužitelj — kiosk kodove preglednik
  // vidi samo uz pravo mijenjanja zaposlenika. Redom: točan kiosk kod; isti kod bez vodećih nula (samo ako je takav zaposlenik jedan);
  // oznaka kartice na preši (zaposlenik.karticaPrese, povezuje se jednom na stanici — POST /api/kupaonice/operater/povezi).
  // Nepoznata kartica s Weinteka (izvor "presa") vraća nepovezana: true, pa stanica nudi povezivanje sa zaposlenikom.
  const danasZg = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });
  const aktivan = (x, danas) => !!x && x.status !== "Neaktivan" && !(x.datumOdlaska && x.datumOdlaska < danas);
  const OZNAKA_PRESE = /^[A-Za-z0-9]{1,16}$/;
  const smijePovezati = (poz) => !!poz && (poz.moduli || []).includes("zaposlenici") && !!dozvolaZaKarticu(poz, "zaposlenici", "zaposlenici").izmjene;
  app.post("/api/kupaonice/operater", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.evidentira) throw greska(403, "Kartice operatera čita stanica koja upisuje savijanje ili gotovost dijelova.");
    const kod = String(req.body?.kod ?? "").trim().toUpperCase();
    if (!kod || kod.length > 40) throw greska(400, "Neispravan kod kartice.");
    const danas = danasZg();
    const zivi = ((await ucitajKljuc("zaposlenici")) || []).filter((x) => aktivan(x, danas));
    const kodZap = (x) => String(x.rfidKod || "").trim().toUpperCase();
    const bezNula = (k) => k.replace(/^0+/, "");
    const sKodom = zivi.filter((x) => kodZap(x));
    const pribl = sKodom.filter((x) => bezNula(kodZap(x)) === bezNula(kod));
    const z = sKodom.find((x) => kodZap(x) === kod)
      || (bezNula(kod) && pribl.length === 1 ? pribl[0] : null)
      || zivi.find((x) => String(x.karticaPrese || "").toUpperCase() === kod);
    if (!z) {
      const presa = req.body?.izvor === "presa" && OZNAKA_PRESE.test(kod);
      return res.status(404).json({
        error: presa ? "Kartica još nije povezana sa zaposlenikom." : "Kartica nije prepoznata — nijedan aktivni zaposlenik nema taj kod.",
        ...(presa ? { nepovezana: true, mozePovezati: smijePovezati(await ucitajPozicijuZaposlenika(req.zaposlenikId)) } : {}),
      });
    }
    res.json({ id: z.id, ime: z.ime || "", prezime: z.prezime || "" });
  }));

  // Povezivanje / uklanjanje oznake kartice na preši (Weintek). Smije tko smije mijenjati zaposlenike. Oznaka je jedinstvena: ako je
  // imao netko drugi, njemu se uklanja. Polje karticaPrese upravlja samo poslužitelj (PUT /api/data/zaposlenici ga zadržava iz baze).
  const promijeniKarticuPrese = async (zaposlenikId, oznaka) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query("SELECT value FROM app_data WHERE key = 'zaposlenici' FOR UPDATE");
      const popis = Array.isArray(r.rows[0]?.value) ? r.rows[0].value : [];
      const z = popis.find((x) => x && x.id === zaposlenikId);
      if (!z || (oznaka && !aktivan(z, danasZg()))) throw greska(404, "Zaposlenik nije pronađen ili nije aktivan.");
      const bez = (x) => { const { karticaPrese: _k, ...ostalo } = x; return ostalo; };
      const novi = popis.map((x) => {
        if (!x || typeof x !== "object") return x;
        if (x.id === zaposlenikId) return oznaka ? { ...x, karticaPrese: oznaka } : bez(x);
        return oznaka && String(x.karticaPrese || "").toUpperCase() === oznaka ? bez(x) : x;
      });
      await client.query(
        `INSERT INTO app_data (key, value, updated_at) VALUES ('zaposlenici', $1, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify(novi)]
      );
      await client.query("COMMIT");
      return z;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  };
  app.post("/api/kupaonice/operater/povezi", autentikacija, obradi(async (req, res) => {
    if (!smijePovezati(await ucitajPozicijuZaposlenika(req.zaposlenikId))) throw greska(403, "Karticu povezuje tko smije mijenjati zaposlenike.");
    const oznaka = String(req.body?.kod ?? "").trim().toUpperCase();
    const zaposlenikId = tekst(req.body?.zaposlenikId, 80);
    if (!OZNAKA_PRESE.test(oznaka)) throw greska(400, "Neispravna oznaka kartice.");
    if (!ID.test(zaposlenikId)) throw greska(400, "Odaberi zaposlenika.");
    const z = await promijeniKarticuPrese(zaposlenikId, oznaka);
    res.json({ id: z.id, ime: z.ime || "", prezime: z.prezime || "" });
  }));
  app.post("/api/kupaonice/operater/odvezi", autentikacija, obradi(async (req, res) => {
    if (!smijePovezati(await ucitajPozicijuZaposlenika(req.zaposlenikId))) throw greska(403, "Karticu uklanja tko smije mijenjati zaposlenike.");
    const zaposlenikId = tekst(req.body?.zaposlenikId, 80);
    if (!ID.test(zaposlenikId)) throw greska(400, "Neispravan zaposlenik.");
    await promijeniKarticuPrese(zaposlenikId, "");
    res.json({ ok: true });
  }));

  // Broj stranica (MK) tipa kompleta: sprema se i u istoj transakciji preračunava "spremno" kompleta svih PB-ova tog tipa.
  app.put("/api/kupaonice/broj-stranica", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.uredjuje) throw greska(403, "Broj stranica mijenja tko mijenja projekte ili Isporuke kupaonica.");
    const projektId = String(req.body?.projektId || "");
    const stavkaId = String(req.body?.stavkaId || "");
    const broj = Number(req.body?.broj);
    if (!ID.test(projektId) || !ID.test(stavkaId)) throw greska(400, "Neispravan projekt ili tip.");
    if (!Number.isInteger(broj) || broj < 1 || broj > L.MAX_STRANICA) throw greska(400, `Broj stranica mora biti 1–${L.MAX_STRANICA}.`);
    const odg = await uTransakciji(async (veza, projekti) => {
      const p = projekti.find((x) => x.id === projektId);
      if (!p || !(p.stavkeKomplet || []).some((s2) => s2.id === stavkaId)) throw greska(404, "Tip kompleta nije pronađen.");
      const novi = { ...p, stavkeKomplet: p.stavkeKomplet.map((s2) => (s2.id === stavkaId ? { ...s2, brojStranica: broj } : s2)) };
      const kljucevi = new Set((p.proizvodniBrojevi || []).filter((pb) => pb.stranicaId === stavkaId).map((pb) => `${pb.id}|${L.GRUPA_KOMPLET}`));
      return { projekti: projekti.map((x) => (x.id === projektId ? novi : x)), zahvaceni: new Map([[projektId, kljucevi]]) };
    }, req.zaposlenikId);
    res.json({ ok: true, promjene: odg.promjene || [], projekti: odg.projekti });
  }));

  return { pripremi, prava };
}

module.exports = { registrirajDijeloveKupaonica, SQL };
