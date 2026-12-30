// Razduženje materijala (od 2026-12) — mjesečni prijedlog A/B/C za knjigovodstvo (vidi frontend/src/razduzenje.js). SAMO direktor i glavni
// administrator. Ovdje se čuvaju: početno stanje nedovršene (materijal po RN-u, iz izvještaja i tablica razduženja), ručne ispravke otvorenog
// mjeseca (udio, dodatak) i zaključani mjeseci (redovi kakve je korisnik zaključao — zaključani mjesec se više ne mijenja, njegovo završno stanje
// je početno idućeg). Uz to ruta daje fakturirano po šifri RN-a iz izlaznih računa (samo datum i neto, isto pravilo kao zarada po projektu).
const { rnIzTeksta, dopuniOdobrenja } = require("./izlazni-racuni");

const MJESEC = /^\d{4}-(0[1-9]|1[0-2])$/;
const KLJUC_RN = /^(\d{1,3}-\d{1,3}(-\d{1,3})?|razlika)$/;
const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u001F]/g, " ").trim().slice(0, max);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const kodRn = (s) => String(s || "").replace(/^\s*RN\s*[-:.]?\s*/i, "").replace(/\s+/g, "").trim();
const sljedeci = (m) => { const [g, mm] = m.split("-").map(Number); return mm === 12 ? `${g + 1}-01` : `${g}-${String(mm + 1).padStart(2, "0")}`; };
const prethodni = (m) => { const [g, mm] = m.split("-").map(Number); return mm === 1 ? `${g - 1}-12` : `${g}-${String(mm - 1).padStart(2, "0")}`; };
const imeZaposlenika = (z) => (z ? `${z.ime || ""} ${z.prezime || ""}`.trim() : "");

// Fakturirano po šifri RN-a: ručna dodjela računa ima prednost (projekt → njegova šifra; "nije projekt" → ne broji se), inače prvi RN iz
// zaglavlja koji postoji u ERP-u, inače prvi RN iz zaglavlja (i RN-ovi kojih nema u ERP-u imaju stanje u nedovršenoj).
function fakturiranoPoKodu(redovi, projekti) {
  const kodProjekta = new Map((projekti || []).map((p) => [p.id, kodRn(p.sifra)]));
  const uErp = new Set([...kodProjekta.values()].filter(Boolean));
  const out = {};
  (redovi || []).forEach((r) => {
    const p = r.podaci || {};
    const rn = rnIzTeksta((p.napomene || []).join(" | "));
    let kod;
    if (r.rucno && typeof r.rucno.projektId === "string") kod = r.rucno.projektId ? kodProjekta.get(r.rucno.projektId) : "";
    else kod = rn.find((k) => uErp.has(k)) || rn[0] || "";
    if (!kod) return;
    (out[kod] = out[kod] || []).push({ datum: r.datum, neto: r2(p.iznosi?.neto) });
  });
  return out;
}

const ocistiStavke = (stavke) => (Array.isArray(stavke) ? stavke : []).slice(0, 2000).map((s) => ({ kod: KLJUC_RN.test(kodRn(s?.kod)) ? kodRn(s.kod) : "", naziv: tekst(s?.naziv, 160), iznos: r2(s?.iznos) }));
function ocistiRucno(rucno) {
  const out = {};
  Object.entries(rucno && typeof rucno === "object" ? rucno : {}).slice(0, 2000).forEach(([k, v]) => {
    if (!KLJUC_RN.test(k) || !v || typeof v !== "object") return;
    const udio = v.udio === null || v.udio === "" || v.udio === undefined ? null : Number(v.udio);
    const e = {};
    if (udio !== null && Number.isFinite(udio)) e.udio = Math.min(100, Math.max(0, Math.round(udio * 100) / 100));
    if (Number(v.dodatak)) e.dodatak = r2(v.dodatak);
    if (Object.keys(e).length) out[k] = e;
  });
  return out;
}
const BROJCANA = ["otvoreno", "izIzdatnica", "dodatak", "materijal", "vrijednost", "fakturirano", "faktMjesec", "racuniDobavljaca", "A", "B", "C", "zatvoreno"];
function ocistiRedove(redovi) {
  return (Array.isArray(redovi) ? redovi : []).slice(0, 2000).filter((r) => KLJUC_RN.test(String(r?.kljuc || ""))).map((r) => {
    const o = { kljuc: r.kljuc, kod: r.kljuc === "razlika" ? "" : r.kljuc, naziv: tekst(r.naziv, 160), projektId: tekst(r.projektId, 80), razlog: tekst(r.razlog, 200), rucniUdio: !!r.rucniUdio };
    BROJCANA.forEach((k) => { o[k] = r2(r[k]); });
    ["F", "Fp"].forEach((k) => { o[k] = r[k] == null || !Number.isFinite(Number(r[k])) ? null : Math.min(1, Math.max(0, Number(r[k]))); });
    o.udio = Math.min(1, Math.max(0, Number(r.udio) || 0));
    return o;
  });
}

// Direktor, glavni administrator, prokurist — i pozicija kojoj je u Pozicijama izričito uključena kartica Financije → Razduženje
// materijala (po zadanom isključena; odluka vlasnika 30.12.2026.: računovodstvo radi mjesečno zatvaranje). Izmjene: nije "samo pregled"
// i (za poziciju po kvačici) izmjene kartice nisu isključene. Isto koristi dokumenti-z.js (Excel zaključanog mjeseca na Z:).
function smijeRazduzenje(pozicija, pozicijeNadzor = [], { izmjena = false } = {}) {
  const nadzor = pozicijeNadzor.includes(pozicija?.id);
  const d = pozicija?.karticeDozvole?.fakturiranje?.razduzenje;
  const poKartici = (pozicija?.moduli || []).includes("fakturiranje") && d?.pristup === true;
  if (!nadzor && !poKartici) return false;
  if (!izmjena) return true;
  return pozicija?.samoPregled !== true && (nadzor || d?.izmjene !== false);
}

function registrirajRazduzenje(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, ucitajKljuc, pozicijeNadzor = [] } = d;

  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS razduzenja (
        kljuc text PRIMARY KEY, podaci jsonb NOT NULL, zakljucano boolean NOT NULL DEFAULT false,
        izmijenjeno timestamptz NOT NULL DEFAULT now(), izmijenio text NOT NULL DEFAULT '')`);
      await pool.query("ALTER TABLE razduzenja ENABLE ROW LEVEL SECURITY");
      await pool.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON razduzenja FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON razduzenja FROM authenticated; END IF; END $$");
    } catch (e) {
      console.error("Greška kod pripreme tablice razduženja:", e);
    }
  };

  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      console.error("Greška razduženja:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  const trazNadzor = async (req, { izmjena = false } = {}) => {
    const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
    if (!smijeRazduzenje(pozicija, pozicijeNadzor)) throw greska(403, "Razduženje materijala vam nije dostupno (Pozicije → Financije → Razduženje materijala).");
    if (izmjena && !smijeRazduzenje(pozicija, pozicijeNadzor, { izmjena: true })) throw greska(403, "Razduženje materijala možete samo pregledati.");
    const ja = ((await ucitajKljuc("zaposlenici")) || []).find((z) => z.id === req.zaposlenikId);
    return imeZaposlenika(ja);
  };
  const sviZapisi = async () => (await pool.query("SELECT kljuc, podaci, zakljucano, izmijenjeno, izmijenio FROM razduzenja ORDER BY kljuc")).rows;
  const spremi = (kljuc, podaci, zakljucano, ime) => pool.query(
    "INSERT INTO razduzenja (kljuc, podaci, zakljucano, izmijenjeno, izmijenio) VALUES ($1, $2, $3, now(), $4) ON CONFLICT (kljuc) DO UPDATE SET podaci = EXCLUDED.podaci, zakljucano = EXCLUDED.zakljucano, izmijenjeno = now(), izmijenio = EXCLUDED.izmijenio",
    [kljuc, JSON.stringify(podaci), zakljucano, ime]);

  // Smije li se mijenjati mjesec m: postoji početno stanje, m nije prije njega, m nije zaključan, a prethodni (ako nije prvi) jest.
  const provjeriOtvoreni = (zapisi, m) => {
    if (!MJESEC.test(m)) throw greska(400, "Neispravan mjesec.");
    const pocetno = zapisi.find((z) => z.kljuc === "pocetno");
    if (!pocetno) throw greska(409, "Najprije upišite početno stanje nedovršene proizvodnje.");
    if (m < pocetno.podaci.mjesec) throw greska(400, "Mjesec je prije početka razduženja u ERP-u.");
    if (zapisi.find((z) => z.kljuc === m)?.zakljucano) throw greska(409, "Mjesec je zaključan i više se ne mijenja.");
    if (m !== pocetno.podaci.mjesec && !zapisi.find((z) => z.kljuc === prethodni(m))?.zakljucano) throw greska(409, "Najprije zaključajte prethodni mjesec.");
  };

  app.get("/api/razduzenje", autentikacija, obradi(async (req, res) => {
    await trazNadzor(req);
    const [zapisi, izlazni, projekti] = await Promise.all([
      sviZapisi(), pool.query("SELECT datum, podaci, rucno FROM izlazni_racuni WHERE datum >= $1 ORDER BY datum", ["2000-01-01"]).then((r) => r.rows), ucitajKljuc("projekti"),
    ]);
    const pocetno = zapisi.find((z) => z.kljuc === "pocetno");
    res.json({
      pocetno: pocetno ? { ...pocetno.podaci, izmijenjeno: pocetno.izmijenjeno, izmijenio: pocetno.izmijenio } : null,
      mjeseci: zapisi.filter((z) => MJESEC.test(z.kljuc)).map((z) => ({ ...z.podaci, mjesec: z.kljuc, zakljucano: z.zakljucano, izmijenjeno: z.izmijenjeno, izmijenio: z.izmijenio })),
      // Odobrenja kupcu (OKI) nemaju RN — uzimaju ga s računa na koji se pozivaju (dopuniOdobrenja), pa umanjuju fakturirano tog RN-a.
      fakturirano: fakturiranoPoKodu(dopuniOdobrenja(izlazni), projekti),
    });
  }));

  // Početno stanje: { mjesec (prvi mjesec u ERP-u), stavke: [{ kod, naziv, iznos }], izvori: [nazivi datoteka], zanemareno } — samo dok nijedan
  // mjesec nije zaključan.
  app.put("/api/razduzenje/pocetno", autentikacija, obradi(async (req, res) => {
    const ime = await trazNadzor(req, { izmjena: true });
    const b = req.body || {};
    if (!MJESEC.test(String(b.mjesec || ""))) throw greska(400, "Neispravan prvi mjesec.");
    if ((await sviZapisi()).some((z) => z.zakljucano)) throw greska(409, "Neki je mjesec već zaključan — početno stanje se više ne mijenja.");
    const podaci = { mjesec: b.mjesec, stavke: ocistiStavke(b.stavke), zanemareno: ocistiStavke(b.zanemareno), izvori: (Array.isArray(b.izvori) ? b.izvori : []).slice(0, 30).map((x) => tekst(x, 160)) };
    await spremi("pocetno", podaci, false, ime);
    res.json({ ok: true, pocetno: podaci });
  }));

  // Ručne ispravke otvorenog mjeseca: { rucno: { "<RN>": { udio (0–100) ili null, dodatak } } }
  app.put("/api/razduzenje/mjesec/:mjesec", autentikacija, obradi(async (req, res) => {
    const ime = await trazNadzor(req, { izmjena: true });
    const m = String(req.params.mjesec || "");
    provjeriOtvoreni(await sviZapisi(), m);
    const podaci = { rucno: ocistiRucno(req.body?.rucno) };
    await spremi(m, podaci, false, ime);
    res.json({ ok: true, ...podaci });
  }));

  // Zaključavanje: { rucno, redovi, ukupno } — redovi kakve je korisnik pregledao (izračun u aplikaciji); poslije se ne mijenjaju.
  app.post("/api/razduzenje/mjesec/:mjesec/zakljuci", autentikacija, obradi(async (req, res) => {
    const ime = await trazNadzor(req, { izmjena: true });
    const m = String(req.params.mjesec || "");
    provjeriOtvoreni(await sviZapisi(), m);
    const redovi = ocistiRedove(req.body?.redovi);
    const ukupno = Object.fromEntries(["otvoreno", "materijal", "A", "B", "C", "zatvoreno"].map((k) => [k, r2(redovi.reduce((a, r) => a + (k === "otvoreno" ? r.otvoreno : r[k]), 0))]));
    const podaci = { rucno: ocistiRucno(req.body?.rucno), redovi, ukupno, zakljucanoVrijeme: new Date().toISOString(), zakljucao: ime };
    await spremi(m, podaci, true, ime);
    res.json({ ok: true, mjesec: m, ukupno });
  }));

  // Otključavanje samo zadnjeg zaključanog mjeseca (ispravak greške); ručne ispravke ostaju.
  app.post("/api/razduzenje/mjesec/:mjesec/otkljucaj", autentikacija, obradi(async (req, res) => {
    const ime = await trazNadzor(req, { izmjena: true });
    const m = String(req.params.mjesec || "");
    if (!MJESEC.test(m)) throw greska(400, "Neispravan mjesec.");
    const zapisi = await sviZapisi();
    const z = zapisi.find((x) => x.kljuc === m);
    if (!z?.zakljucano) throw greska(409, "Mjesec nije zaključan.");
    if (zapisi.some((x) => MJESEC.test(x.kljuc) && x.kljuc > m && x.zakljucano)) throw greska(409, "Otključati se može samo zadnji zaključani mjesec.");
    await spremi(m, { rucno: z.podaci?.rucno || {}, otkljucano: new Date().toISOString(), otkljucao: ime, prijeZakljucano: z.podaci?.zakljucanoVrijeme || "" }, false, ime);
    res.json({ ok: true, mjesec: m, sljedeci: sljedeci(m) });
  }));

  return { pripremi };
}

module.exports = { smijeRazduzenje, registrirajRazduzenje, fakturiranoPoKodu, ocistiRucno, ocistiRedove };
