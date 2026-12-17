// Praćenje izrade profila kupaonica (RN 180): čitanje Excela SheetMetal_Kolicine.xlsx (iz SolidWorksa) koji konstruktor sprema u
// <mapa projekta>\02 Nacrti\Za proizvodnju\Stranice. Dvije kartice:
//   Ukupno:   Naziv profila / konfiguracija | Debljina mm | Ukupno kom | Stari DXF | ECON | Novi DXF | UNESI OZNAKU   (+ ručno dopisani stupci desno)
//   Detaljno: Glavni sklop | Broj sklopova | Naziv profila / konfiguracija | Part | Debljina mm | Masa kg | … | Kolicina u sklopu | Ukupno kom | …
// "Glavni sklop" je cijeli TIP kupaonice (npr. "FB-Typ A1-TK (99)"), "Broj sklopova" broj kupaonica tog tipa.
// Profil se prati po nazivu + debljini (ECON oznaka se među revizijama prenumerira). Stupci se traže po nazivu, ne po položaju.
// Čiste funkcije — bez baze i bez mreže (testira test/pracenje-profila.test.js).

const t = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const normNaslov = (v) => t(v).toLowerCase().replace(/[^a-z0-9čćžšđ]+/g, "");

// "1. mm", "1.25 mm", "1,25 mm", 1.5 → broj (null ako se ne da pročitati)
const debljinaIzTeksta = (v) => {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? Math.round(v * 1000) / 1000 : null;
  const s = t(v).replace(",", ".").replace(/mm/i, "").trim();
  if (!s) return null;
  const n = Number(s.endsWith(".") ? s.slice(0, -1) : s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
};
const broj = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = t(v).replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const kljucProfila = (naziv, debljina) => `${t(naziv)}|${debljina == null ? "" : debljina}`;

// Tip kupaonice za usporedbu: "FB-Typ A1-TK (99)" → "A1TK", "Typ C-EG(99)" → "CEG", "FB - Typ 2B KU EG (99)" → "2BKUEG".
const kratkiTip = (v) => t(v).replace(/\(\s*[\w.-]*\s*\)\s*$/, "").replace(/^fb\s*-?\s*/i, "").replace(/^typ\s*/i, "").trim();
const normTip = (v) => kratkiTip(v).toUpperCase().replace(/[^A-Z0-9]+/g, "");

// Kartica po imenu (bez obzira na velika slova i razmake)
const kartica = (wb, ime) => {
  const n = (wb.SheetNames || []).find((s) => normNaslov(s) === normNaslov(ime));
  return n ? wb.Sheets[n] : null;
};
// Redovi kartice kao nizovi (vrijednosti, ne formule); redak naslova = prvi u kojem postoje svi traženi naslovi.
function tablica(XLSX, list, obavezni) {
  const redovi = XLSX.utils.sheet_to_json(list, { header: 1, raw: true, defval: null, blankrows: false });
  for (let i = 0; i < Math.min(redovi.length, 15); i++) {
    const nasl = (redovi[i] || []).map(normNaslov);
    const stupci = {};
    for (const [kljuc, moguci] of Object.entries(obavezni)) {
      const idx = nasl.findIndex((h) => moguci.some((m) => h === normNaslov(m)));
      if (idx >= 0) stupci[kljuc] = idx;
    }
    if (Object.keys(obavezni).every((k) => k in stupci || obavezni[k].neobavezno)) return { stupci, redovi: redovi.slice(i + 1) };
  }
  return null;
}
const STUPCI_UKUPNO = {
  naziv: ["Naziv profila / konfiguracija", "Naziv profila"],
  debljina: ["Debljina mm", "Debljina"],
  ukupno: ["Ukupno kom", "Ukupno"],
  econ: ["ECON"],
  oznaka: Object.assign(["UNESI OZNAKU", "Oznaka"], { neobavezno: true }),
};
const STUPCI_DETALJNO = {
  tip: ["Glavni sklop"],
  brojSklopova: ["Broj sklopova"],
  naziv: ["Naziv profila / konfiguracija", "Naziv profila"],
  debljina: ["Debljina mm", "Debljina"],
  uSklopu: ["Kolicina u sklopu", "Količina u sklopu"],
  part: Object.assign(["Part"], { neobavezno: true }),
  masa: Object.assign(["Masa kg", "Masa"], { neobavezno: true }),
};

// Glavna funkcija: workbook (XLSX.read) → { profili, tipovi, potreba, upozorenja } ili baca Error s porukom za korisnika.
function parsirajSheetMetal(XLSX, wb) {
  const lU = kartica(wb, "Ukupno"), lD = kartica(wb, "Detaljno");
  if (!lU || !lD) throw new Error(`Excel nema ${!lU && !lD ? "kartice „Ukupno” i „Detaljno”" : !lU ? "karticu „Ukupno”" : "karticu „Detaljno”"} — nije SheetMetal_Kolicine.`);
  const tu = tablica(XLSX, lU, STUPCI_UKUPNO);
  if (!tu) throw new Error("Kartica „Ukupno” nema stupce Naziv profila / Debljina mm / Ukupno kom / ECON.");
  const td = tablica(XLSX, lD, STUPCI_DETALJNO);
  if (!td) throw new Error("Kartica „Detaljno” nema stupce Glavni sklop / Broj sklopova / Naziv profila / Debljina mm / Kolicina u sklopu.");
  const upozorenja = [];

  const profili = new Map();
  for (const r of tu.redovi) {
    const naziv = t(r[tu.stupci.naziv]);
    if (!naziv) continue;
    const debljina = debljinaIzTeksta(r[tu.stupci.debljina]);
    const kljuc = kljucProfila(naziv, debljina);
    const ukupno = broj(r[tu.stupci.ukupno]);
    if (debljina == null) upozorenja.push(`Profil ${naziv}: debljina nije upisana.`);
    if (profili.has(kljuc)) { upozorenja.push(`Profil ${naziv} (${debljina} mm) je dvaput u kartici „Ukupno” — količine su zbrojene.`); profili.get(kljuc).ukupno += ukupno || 0; continue; }
    const econ = t(r[tu.stupci.econ]);
    profili.set(kljuc, {
      kljuc, naziv, debljina, ukupno: ukupno || 0, econ, oznaka: tu.stupci.oznaka != null ? t(r[tu.stupci.oznaka]) : "",
      // ECON formula ostavlja katalošku oznaku spojnim profilima i ukrutama (US, ST…); profili projekta dobiju "99-008"
      grupa: econ && econ === naziv ? "spojni" : "profil", masa: null, part: "",
    });
  }
  if (!profili.size) throw new Error("Kartica „Ukupno” nema nijednog profila.");

  const tipovi = new Map();
  const potreba = new Map(); // tip|kljuc → { tip, kljuc, uSklopu }
  const izDetaljno = new Map(); // kljuc → zbroj komada
  for (const r of td.redovi) {
    const tip = t(r[td.stupci.tip]);
    const naziv = t(r[td.stupci.naziv]);
    if (!tip || !naziv) continue;
    const brojSklopova = broj(r[td.stupci.brojSklopova]) || 0;
    const uSklopu = broj(r[td.stupci.uSklopu]) || 0;
    const kljuc = kljucProfila(naziv, debljinaIzTeksta(r[td.stupci.debljina]));
    if (!tipovi.has(tip)) tipovi.set(tip, { tip, kratki: kratkiTip(tip), brojSklopova });
    else if (tipovi.get(tip).brojSklopova !== brojSklopova) upozorenja.push(`Tip ${tip}: različit „Broj sklopova” u kartici „Detaljno” (${tipovi.get(tip).brojSklopova} i ${brojSklopova}).`);
    const k = `${tip}|${kljuc}`;
    potreba.set(k, { tip, kljuc, uSklopu: (potreba.get(k)?.uSklopu || 0) + uSklopu });
    izDetaljno.set(kljuc, (izDetaljno.get(kljuc) || 0) + brojSklopova * uSklopu);
    const p = profili.get(kljuc);
    if (p) {
      if (p.masa == null) { const m = broj(r[td.stupci.masa]); if (m != null) p.masa = m; }
      if (!p.part && td.stupci.part != null) p.part = t(r[td.stupci.part]);
    }
  }
  if (!tipovi.size) throw new Error("Kartica „Detaljno” je prazna — nema tipova kupaonica (Glavni sklop).");

  // Ukupna potreba je iz „Ukupno”; raspodjela po tipovima iz „Detaljno”. Razlika = neraspoređeno (npr. ručno dopisane količine).
  const razlike = [];
  for (const p of profili.values()) {
    const d = izDetaljno.get(p.kljuc) || 0;
    if (Math.abs(d - p.ukupno) > 1e-9) razlike.push({ kljuc: p.kljuc, naziv: p.naziv, debljina: p.debljina, ukupno: p.ukupno, izDetaljno: d });
  }
  for (const [kljuc, d] of izDetaljno) {
    if (!profili.has(kljuc)) { const [naziv, deb] = kljuc.split("|"); razlike.push({ kljuc, naziv, debljina: deb === "" ? null : Number(deb), ukupno: 0, izDetaljno: d }); }
  }
  return { profili: [...profili.values()], tipovi: [...tipovi.values()], potreba: [...potreba.values()], razlike, upozorenja };
}

// Prijedlog veza tip iz Excela → stranica projekta (stavkeKomplet). Samo jednoznačno podudaranje po normaliziranom nazivu; ostalo ručno.
function predloziVezeTipova(tipovi, stranice) {
  const poNorm = new Map();
  for (const s of stranice || []) {
    const n = normTip(s.oznaka);
    if (!n) continue;
    poNorm.set(n, poNorm.has(n) ? null : s.id); // dvije stranice istog naziva → nejednoznačno
  }
  const veze = {};
  for (const tp of tipovi || []) {
    const id = poNorm.get(normTip(tp.tip));
    if (id) veze[tp.tip] = id;
  }
  // Drugi krug: dijelovi naziva stranice svi postoje u tipu iz Excela ("A1-IT" ⊂ "A1-TK-IT"); bira se stranica s najviše dijelova,
  // samo ako je jedina takva i nije već zauzeta točnim podudaranjem.
  const dijelovi = (v) => kratkiTip(v).toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const zauzete = new Set(Object.values(veze));
  for (const tp of tipovi || []) {
    if (veze[tp.tip]) continue;
    const dt = new Set(dijelovi(tp.tip));
    let najbolja = [], max = 0;
    for (const s of stranice || []) {
      const ds = dijelovi(s.oznaka);
      if (!ds.length || zauzete.has(s.id) || !ds.every((d) => dt.has(d))) continue;
      if (ds.length > max) { max = ds.length; najbolja = [s.id]; } else if (ds.length === max) najbolja.push(s.id);
    }
    if (najbolja.length === 1) veze[tp.tip] = najbolja[0];
  }
  return veze;
}

// ---------------- Nestovi (CypNest izvoz u <mapa projekta>\02 Nacrti\Laser za limove, npr. 1,00_199-01.xlsx, revizija 1,00_199-01_rev1.xlsx)
// Svaka kartica "ResultN-…" je jedan nest; stupci: … | Unnest-Nesting-Finished | … | Naša oznaka | Part name | Qty | Thickness(mm) | … | Job Name.
// Qty i Unnest-Nesting-Finished su ukupno za cijeli posao (ne za nest); broj ploča po nestu izvoz ne daje — zato se nest kvači kad je potpuno izrezan.
const STUPCI_NESTA = {
  ime: ["Part name"],
  qty: ["Qty"],
  debljina: Object.assign(["Thickness(mm)", "Thickness"], { neobavezno: true }),
  nasa: Object.assign(["Naša oznaka", "Nasa oznaka"], { neobavezno: true }),
  unf: Object.assign(["Unnest-Nesting-Finished"], { neobavezno: true }),
  job: Object.assign(["Job Name"], { neobavezno: true }),
};
const crypto = require("crypto");
// "1,25_mm_199-01" / "1,00_199-01" / "3_mm_199-01" → 1.25 / 1 / 3
const debljinaIzPosla = (v) => { const m = t(v).match(/^(\d+(?:[.,]\d+)?)\s*(?:_?mm)?_/i); return m ? debljinaIzTeksta(m[1]) : null; };
const revizijaIzNaziva = (naziv) => { const m = t(naziv).match(/_rev\.?\s*(\d+)/i); return m ? Number(m[1]) : 0; };

// Novi CypNest izvoz: kartica "Nest result info-Part list" s blokovima "Nest Result1/13" → redak Thickness | Material | Number of cuts |
// Plate width | Plate length, pa Amount | Part name. Number of cuts = koliko se ploča s istim rasporedom reže (ponavljanja nesta); Amount =
// komada na jednoj ploči. Ukupno po dijelu = Σ Amount × ploča (provjerava se prema kartici Summary-Part info).
function parsirajNestPopis(XLSX, wb, imeLista, nazivDatoteke) {
  const redovi = XLSX.utils.sheet_to_json(wb.Sheets[imeLista], { header: 1, defval: null, raw: true });
  const nestovi = [];
  const debljine = new Set();
  const upozorenja = [];
  let cur = null, zag = null, dio = null;
  const stupac = (r, re) => (r || []).findIndex((v) => re.test(t(v)));
  for (const r of redovi) {
    const a = t(r?.[0]);
    const m = a.match(/^Nest\s*Result\s*(\d+)/i);
    if (m) { cur = { nest: `Result${Number(m[1])}`, broj: Number(m[1]), ponavljanja: 1, ploca: "", materijal: "", dijelovi: [] }; nestovi.push(cur); zag = null; dio = null; continue; }
    if (!cur) continue;
    if (stupac(r, /^number of cuts/i) >= 0) {
      zag = { deb: stupac(r, /^thickness/i), mat: stupac(r, /^material/i), rez: stupac(r, /^number of cuts/i), sir: stupac(r, /^plate width/i), duz: stupac(r, /^plate length/i) };
      dio = null;
      continue;
    }
    if (stupac(r, /^amount$/i) >= 0 && stupac(r, /^part name/i) >= 0) { dio = { kol: stupac(r, /^amount$/i), ime: stupac(r, /^part name/i) }; zag = null; continue; }
    if (zag) {
      const d = zag.deb >= 0 ? debljinaIzTeksta(r[zag.deb]) : null;
      cur.debljina = d;
      if (d != null) debljine.add(d);
      cur.materijal = zag.mat >= 0 ? t(r[zag.mat]) : "";
      const c = zag.rez >= 0 ? broj(r[zag.rez]) : null;
      if (Number.isInteger(c) && c >= 1) cur.ponavljanja = c;
      else upozorenja.push(`${cur.nest}: broj ploča (Number of cuts) nije čitljiv — računa se 1.`);
      const w = zag.sir >= 0 ? broj(r[zag.sir]) : null, l = zag.duz >= 0 ? broj(r[zag.duz]) : null;
      cur.ploca = w && l ? `${Math.round(w)}×${Math.round(l)}` : "";
      zag = null;
      continue;
    }
    if (dio) {
      const ime = t(r?.[dio.ime]);
      const q = broj(r?.[dio.kol]);
      if (!ime || !(q > 0)) continue;
      const bio = cur.dijelovi.find((x) => x.dio === ime);
      if (bio) { bio.poPloci += q; bio.qty = bio.poPloci * cur.ponavljanja; }
      else cur.dijelovi.push({ dio: ime, nasa: "", poPloci: q, qty: q * cur.ponavljanja, nenestano: 0, nestano: null });
    }
  }
  const puni = nestovi.filter((n) => n.dijelovi.length);
  if (!puni.length) throw new Error("Kartica „Nest result info-Part list” nema nijednog nesta s dijelovima.");
  for (const n of puni) {
    // otisak = raspored ploče (dijelovi × komada, dimenzija ploče); novi nesting pod istim ResultN s drugim rasporedom → stare kvačice ne vrijede
    n.otisak = crypto.createHash("sha256").update([n.ploca, ...n.dijelovi.map((x) => `${x.dio}×${x.poPloci}`).sort()].join("\n")).digest("hex").slice(0, 16);
  }
  puni.sort((a, b) => a.broj - b.broj);
  // provjera prema sažetku (ukupno komada po dijelu i ukupno ploča)
  const sazetak = (wb.SheetNames || []).find((x) => /^summary.*part/i.test(x));
  if (sazetak) {
    const sr = XLSX.utils.sheet_to_json(wb.Sheets[sazetak], { header: 1, defval: null, raw: true });
    const hi = sr.findIndex((r) => stupac(r, /^part name/i) >= 0 && stupac(r, /^amount$/i) >= 0);
    if (hi >= 0) {
      const ci = stupac(sr[hi], /^part name/i), ca = stupac(sr[hi], /^amount$/i);
      const izracun = new Map();
      for (const n of puni) for (const d of n.dijelovi) izracun.set(d.dio, (izracun.get(d.dio) || 0) + d.qty);
      const razl = [];
      for (const r of sr.slice(hi + 1)) { const ime = t(r?.[ci]); const q = broj(r?.[ca]); if (ime && q != null && (izracun.get(ime) || 0) !== q) razl.push(`${ime} (sažetak ${q}, nestovi ${izracun.get(ime) || 0})`); }
      if (razl.length) upozorenja.push(`Količine iz nestova ne odgovaraju sažetku: ${razl.slice(0, 5).join(", ")}${razl.length > 5 ? "…" : ""}.`);
    }
  }
  const debljina = (debljine.size === 1 ? [...debljine][0] : null) ?? debljinaIzPosla(nazivDatoteke);
  if (debljina == null) throw new Error("Nije moguće odrediti debljinu nesta (Thickness / naziv datoteke).");
  if (debljine.size > 1) upozorenja.push(`U datoteci su nestovi različitih debljina (${[...debljine].join(", ")} mm).`);
  for (const n of puni) delete n.debljina;
  return { debljina, rev: revizijaIzNaziva(nazivDatoteke), job: "", format: "ploce", nestovi: puni, upozorenja };
}

function parsirajNest(XLSX, wb, nazivDatoteke = "") {
  const popis = (wb.SheetNames || []).find((x) => /^\s*nest\s*result\s*info/i.test(x));
  if (popis) return parsirajNestPopis(XLSX, wb, popis, nazivDatoteke);
  const listovi = (wb.SheetNames || []).map((ime) => ({ ime, m: ime.match(/^\s*Result\s*(\d+)/i) })).filter((x) => x.m);
  if (!listovi.length) throw new Error("Excel nema kartice „Nest result info-Part list” ni kartica „Result1…” — nije izvoz nestova iz CypNesta.");
  const nestovi = [];
  const debljine = new Set();
  let job = "";
  const upozorenja = [];
  for (const { ime, m } of listovi) {
    const tb = tablica(XLSX, wb.Sheets[ime], STUPCI_NESTA);
    if (!tb) { upozorenja.push(`Kartica ${ime}: nema stupaca Part name / Qty — preskočena.`); continue; }
    const dijelovi = [];
    for (const r of tb.redovi) {
      const dio = t(r[tb.stupci.ime]);
      if (!dio) continue;
      const unf = tb.stupci.unf != null ? t(r[tb.stupci.unf]).split(/\s*-\s*/).map((x) => Number(x)) : [];
      if (tb.stupci.job != null && !job) job = t(r[tb.stupci.job]);
      const d = tb.stupci.debljina != null ? debljinaIzTeksta(r[tb.stupci.debljina]) : null;
      if (d != null) debljine.add(d);
      dijelovi.push({ dio, nasa: tb.stupci.nasa != null ? t(r[tb.stupci.nasa]) : "", qty: broj(r[tb.stupci.qty]) || 0, nenestano: unf.length === 3 && Number.isFinite(unf[0]) ? unf[0] : 0, nestano: unf.length === 3 && Number.isFinite(unf[2]) ? unf[2] : null });
    }
    if (!dijelovi.length) continue;
    // otisak = popis dijelova na nestu; ako programer napravi novi nesting s drugim sadržajem pod istim ResultN, stara kvačica ne vrijedi
    const otisak = crypto.createHash("sha256").update(dijelovi.map((x) => x.dio).sort().join("\n")).digest("hex").slice(0, 16);
    nestovi.push({ nest: `Result${Number(m[1])}`, broj: Number(m[1]), otisak, dijelovi });
  }
  if (!nestovi.length) throw new Error("Kartice Result nemaju nijednog dijela.");
  nestovi.sort((a, b) => a.broj - b.broj);
  const debljina = debljinaIzPosla(job) ?? (debljine.size === 1 ? [...debljine][0] : null) ?? debljinaIzPosla(nazivDatoteke);
  if (debljina == null) throw new Error("Nije moguće odrediti debljinu nesta (Job Name / Thickness / naziv datoteke).");
  if (debljine.size > 1) upozorenja.push(`U datoteci su dijelovi različitih debljina (${[...debljine].join(", ")} mm).`);
  // stari izvoz (kartica po nestu): broj ploča po nestu se ne vidi — nest se kvači jednom
  return { debljina, rev: revizijaIzNaziva(nazivDatoteke), job, format: "result", nestovi, upozorenja };
}

// Dio iz nesta → profili projekta: [{ kljuc, komad }]. "99-050-L1" = komad L1 profila s ECON 99-050; spojni "99-SUA_Flat-Pattern1_SUA13-01_Sheet"
// (Naša oznaka 99-SUA13-01) → profil SUA13-01; zamjene = ručno upisano "ovaj dio pokriva i profile …" (npr. dio A = dio A + dio B).
function povezaniDio(dio, nasa, profili, zamjene = {}) {
  const veliko = (v) => t(v).toUpperCase();
  const poEcon = new Map(), poNazivu = new Map();
  for (const p of profili || []) { if (p.econ) poEcon.set(veliko(p.econ), p); poNazivu.set(veliko(p.naziv), p); }
  const nadji = (v) => { const k = veliko(v); return k ? poEcon.get(k) || poNazivu.get(k) || null : null; };
  const rez = [];
  const dodaj = (p, komad = "") => { if (p && !rez.some((x) => x.kljuc === p.kljuc && x.komad === komad)) rez.push({ kljuc: p.kljuc, komad }); };
  const L = t(dio).match(/^(.*?)-(L\d+)$/i);
  if (L && nadji(L[1])) dodaj(nadji(L[1]), L[2].toUpperCase());
  else if (nadji(dio)) dodaj(nadji(dio));
  else if (nadji(nasa)) dodaj(nadji(nasa));
  else {
    const fp = t(dio).match(/_Flat-Pattern\d*_(.+?)_Sheet$/i);
    const cfg = fp ? fp[1] : "";
    const kandidati = cfg ? (profili || []).filter((p) => veliko(p.econ) === veliko(cfg) || veliko(p.naziv) === veliko(cfg) || veliko(p.naziv).endsWith(`-${veliko(cfg)}`)) : [];
    if (kandidati.length === 1) dodaj(kandidati[0]);
  }
  for (const k of zamjene[t(dio)] || []) { const p = (profili || []).find((x) => x.kljuc === k); dodaj(p); }
  return rez;
}

module.exports = { debljinaIzTeksta, kljucProfila, kratkiTip, normTip, parsirajSheetMetal, predloziVezeTipova, parsirajNest, povezaniDio, revizijaIzNaziva, debljinaIzPosla };
