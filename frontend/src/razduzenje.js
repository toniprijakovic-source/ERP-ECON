// Razduženje materijala (od 2026-12): mjesečni prijedlog za knjigovodstvo u obliku tablice "Razduženja repromaterijala" (Z:\…\Knjigovodstvo\
// RAZDUŽENJA MATERIJALA). Čiste funkcije, bez Reacta (testovi: razduzenje.test.js). Tri dijela, po RN-u:
//   A  skladište 03 → trošak (konto 400000, 310000): materijal mjeseca × udio koji je fakturiran u mjesecu,
//   B  skladište 03 → nedovršena, skladište 07 (konto 600000, 310000): ostatak materijala mjeseca,
//   C  skladište 07 → trošak (konto 400000, 600000): nedovršena na početku mjeseca × isti udio.
// Udio = koliko je od još nefakturiranog dijela RN-a fakturirano u mjesecu: (F − Fprije) / (1 − Fprije), F = fakturirano / vrijednost RN-a.
// Fakturiran do kraja (≥ 99,5 %) → udio 1 (sve u trošak). Bez vrijednosti RN-a udio se ne može izračunati (0, uz napomenu) — korisnik ga
// upisuje ručno. Materijal mjeseca = izdatnice na RN u mjesecu (izdano − vraćeno, cijena sa stavke) + ručni dodatak (npr. račun bez narudžbenice).
// Zaključani mjesec se ne mijenja; njegovo završno stanje 07 je početno idućeg. Račun koji stigne nakon zaključavanja ide u idući mjesec.
import { kodRn } from "./izlazniRacuni.js";

export const MJESECI = ["SIJEČANJ", "VELJAČA", "OŽUJAK", "TRAVANJ", "SVIBANJ", "LIPANJ", "SRPANJ", "KOLOVOZ", "RUJAN", "LISTOPAD", "STUDENI", "PROSINAC"];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const sljedeciMjesec = (m) => { const [g, mm] = m.split("-").map(Number); return mm === 12 ? `${g + 1}-01` : `${g}-${String(mm + 1).padStart(2, "0")}`; };
export const prethodniMjesec = (m) => { const [g, mm] = m.split("-").map(Number); return mm === 1 ? `${g - 1}-12` : `${g}-${String(mm - 1).padStart(2, "0")}`; };
export const zadnjiDanMjeseca = (m) => { const [g, mm] = m.split("-").map(Number); return `${m}-${String(new Date(Date.UTC(g, mm, 0)).getUTCDate()).padStart(2, "0")}`; };
export const nazivMjeseca = (m) => `${MJESECI[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}.`;
// Računi za mjesec stižu do 20. idućeg mjeseca (predaja PDV-a) — prije toga zaključavanje je prerano.
export const rokZakljucavanja = (m) => `${sljedeciMjesec(m)}-20`;

const broj = (v) => { const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const tekst = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const JE_RN = /^\s*(RN\s*)?(\d{1,3}-\d{1,3}(?:-\d{1,3})?)\s*$/i;

// ---------- Uvoz iz Excela (redovi = sheet_to_json(ws, { header: 1, defval: "" })) ----------
// "Nedovršena proizvodnja_30.09.2026.xlsx": odjeljak "Vrijednost materijala i usluga u nedovršenoj proizvodnji", stupac "Materijal" po RN-u.
export function citajNedovrsenu(redovi) {
  let datum = "", zaglavlje = -1, stupacRn = -1, stupacNaziv = -1, stupacMat = -1;
  redovi.forEach((r, i) => {
    r.forEach((c) => { const m = String(c).match(/nedovršene proizvodnje na dan\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/i); if (m && !datum) datum = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; });
    if (zaglavlje < 0 && i > 0 && redovi.slice(Math.max(0, i - 3), i).some((p) => p.some((c) => /Vrijednost materijala/i.test(String(c))))) {
      const iRn = r.findIndex((c) => /Radni nalog/i.test(String(c)));
      const iMat = r.findIndex((c) => /^Materijal/i.test(tekst(c)));
      if (iRn >= 0 && iMat >= 0) { zaglavlje = i; stupacRn = iRn; stupacMat = iMat; stupacNaziv = r.findIndex((c) => /Projekt/i.test(String(c))); }
    }
  });
  if (zaglavlje < 0) throw new Error("U datoteci nema odjeljka „Vrijednost materijala” sa stupcima „Radni nalog” i „Materijal”.");
  const stavke = [];
  let razlika = 0;
  for (let i = zaglavlje + 1; i < redovi.length; i++) {
    const r = redovi[i];
    if (r.some((c) => /^Ukupno/i.test(tekst(c)))) break;
    const m = tekst(r[stupacRn]).match(JE_RN);
    if (m) { stavke.push({ kod: kodRn(m[2]), naziv: tekst(r[stupacNaziv]).replace(/,\s*\d{2}\/\d{2}\s*$/, ""), iznos: r2(broj(r[stupacMat])) }); continue; }
    if (r.some((c) => /^Razlika/i.test(tekst(c)))) razlika = r2(razlika + broj(r[stupacMat]));
  }
  return { datum, stavke, razlika };
}

// "10_listopad 2026..xlsx": naslov "Razduženja repromaterijala - LISTOPAD 2026." i tri odjeljka po kontima; redak = RN, naziv, dokument, iznos.
export function citajRazduzenje(redovi) {
  let mjesec = "", dio = "";
  const out = { A: [], B: [], C: [] };
  for (const r of redovi) {
    const t = r.map(tekst).join(" | ");
    const nas = t.match(/Razduženja repromaterijala\s*-\s*([A-ZČĆŽŠĐ]+)\s+(\d{4})/i);
    if (nas && !mjesec) { const i = MJESECI.indexOf(nas[1].toUpperCase()); if (i >= 0) mjesec = `${nas[2]}-${String(i + 1).padStart(2, "0")}`; }
    if (/Konto\s*400000\s*,\s*310000/i.test(t)) { dio = "A"; continue; }
    if (/Konto\s*600000\s*,\s*310000/i.test(t)) { dio = "B"; continue; }
    if (/Konto\s*400000\s*,\s*600000/i.test(t)) { dio = "C"; continue; }
    if (!dio) continue;
    const iRn = r.findIndex((c) => typeof c === "string" && JE_RN.test(c));
    if (iRn < 0) continue;
    const brojevi = r.slice(iRn + 1).filter((c) => typeof c === "number");
    if (!brojevi.length) continue;
    out[dio].push({ kod: kodRn(r[iRn].match(JE_RN)[2]), naziv: tekst(r[iRn + 1]), iznos: r2(brojevi[brojevi.length - 1]) });
  }
  if (!mjesec) throw new Error("Datoteka nije tablica razduženja (nema naslova „Razduženja repromaterijala - MJESEC GODINA”).");
  return { mjesec, ...out };
}

// Stanje 07 (nedovršena, materijal po RN-u): stanje iz izvještaja + B − C iz razduženja za mjesece NAKON datuma izvještaja → { stavke, zanemareno }.
export function pocetnoStanje(nedovrsena, razduzenja) {
  const m = new Map();
  const dodaj = (kod, naziv, iznos) => { const k = kod || "razlika"; const e = m.get(k) || { kod: kod || "", naziv: naziv || "", iznos: 0 }; e.iznos = r2(e.iznos + iznos); if (!e.naziv && naziv) e.naziv = naziv; m.set(k, e); };
  (nedovrsena?.stavke || []).forEach((s) => dodaj(s.kod, s.naziv, s.iznos));
  if (nedovrsena?.razlika) dodaj("", "Razlika po projektima (bez RN-a)", nedovrsena.razlika);
  const mjesecIzvjestaja = (nedovrsena?.datum || "").slice(0, 7);
  [...(razduzenja || [])].sort((a, b) => a.mjesec.localeCompare(b.mjesec)).forEach((r) => {
    if (mjesecIzvjestaja && r.mjesec <= mjesecIzvjestaja) return; // već je u stanju izvještaja
    r.B.forEach((s) => dodaj(s.kod, s.naziv, s.iznos));
    r.C.forEach((s) => dodaj(s.kod, s.naziv, -s.iznos));
  });
  // Negativni ostaci (otpušteno malo više nego što je bilo, zaokruživanje) ne prenose se dalje — prikažu se kao zanemareni.
  const sve = [...m.values()].filter((e) => Math.abs(e.iznos) >= 0.005).sort((a, b) => String(a.kod).localeCompare(String(b.kod), "hr", { numeric: true }));
  return { stavke: sve.filter((e) => e.iznos > 0), zanemareno: sve.filter((e) => e.iznos < 0) };
}

// ---------- Izračun mjeseca ----------
// otvoreno: [{ kod, naziv, iznos }] stanje 07 na početku mjeseca; fakturirano: { kod: [{ datum, neto }] }; fpPrije: { kod: F } iz prethodnog
// zaključanog mjeseca; rucno: { kod: { udio (0–100) ili null, dodatak } }; vrijednost(p) = vrijednost RN-a; racuniUMjesecu(p) = info iznos
// ovjerenih računa dobavljača na RN-u u mjesecu (ne ulazi sam, korisnik ga može dodati kao dodatak).
export function izracunMjeseca({ mjesec, projekti, izdatnice, materijali, otvoreno = [], fakturirano = {}, fPrije = {}, rucno = {}, vrijednost = (p) => Number(p?.vrijednost) || 0, racuniUMjesecu = () => 0 }) {
  const od = `${mjesec}-01`, doD = zadnjiDanMjeseca(mjesec);
  const poKodu = new Map();
  (projekti || []).forEach((p) => { const k = kodRn(p.sifra); if (k && !poKodu.has(k)) poKodu.set(k, p); });
  const cijenaMat = new Map((materijali || []).map((x) => [x.id, Number(x.cijena) || 0]));
  const materijal = new Map(); // projektId → iznos izdatnica u mjesecu
  (izdatnice || []).forEach((izd) => {
    if (!izd.projektId || (izd.datum || "") < od || (izd.datum || "") > doD) return;
    const iznos = (izd.stavke || []).reduce((a, st) => a + ((Number(st.kolicinaIzdano) || 0) - (Number(st.kolicinaVraceno) || 0)) * (st.cijena != null ? Number(st.cijena) || 0 : cijenaMat.get(st.materijalId) || 0), 0);
    materijal.set(izd.projektId, (materijal.get(izd.projektId) || 0) + iznos);
  });
  const kodovi = new Set([...otvoreno.map((o) => o.kod || "razlika"), ...Object.keys(rucno)]);
  materijal.forEach((v, projektId) => { const p = (projekti || []).find((x) => x.id === projektId); if (p && kodRn(p.sifra)) kodovi.add(kodRn(p.sifra)); });
  const redovi = [...kodovi].map((kljuc) => {
    const kod = kljuc === "razlika" ? "" : kljuc;
    const p = kod ? poKodu.get(kod) : null;
    const o = otvoreno.find((x) => (x.kod || "razlika") === kljuc);
    const otv = r2(o?.iznos || 0);
    const izIzdatnica = r2(p ? materijal.get(p.id) || 0 : 0);
    const ru = rucno[kljuc] || {};
    const dodatak = r2(broj(ru.dodatak));
    const mat = r2(izIzdatnica + dodatak);
    const vr = p ? Number(vrijednost(p)) || 0 : 0;
    const racuni = fakturirano[kod] || [];
    const faktDo = racuni.filter((x) => x.datum <= doD).reduce((a, x) => a + (Number(x.neto) || 0), 0);
    const faktPrije = racuni.filter((x) => x.datum < od).reduce((a, x) => a + (Number(x.neto) || 0), 0);
    const faktMjesec = r2(faktDo - faktPrije);
    const F = vr > 0 ? Math.min(1, Math.max(0, faktDo / vr)) : null;
    const Fp = fPrije[kljuc] != null ? fPrije[kljuc] : vr > 0 ? Math.min(1, Math.max(0, faktPrije / vr)) : null;
    let auto = 0, razlog;
    if (!kod) razlog = "bez RN-a — upišite udio ručno";
    else if (F == null) { razlog = faktMjesec ? `fakturirano ${faktMjesec.toLocaleString("hr-HR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €, ali RN nema vrijednost — upišite udio` : p ? "nema vrijednosti RN-a i računa u mjesecu" : "RN nije u ERP-u"; }
    else if (F >= 0.995) { auto = 1; razlog = Fp != null && Fp >= 0.995 ? "fakturiran ranije — sve u trošak" : "fakturiran do kraja"; }
    else if (Fp != null && F > Fp) { auto = Math.min(1, Math.round(((F - Fp) / (1 - Fp)) * 1e6) / 1e6); razlog = `fakturirano ${Math.round(F * 100)} % vrijednosti (prije ${Math.round(Fp * 100)} %)`; }
    else razlog = faktDo > 0 ? `fakturirano ${Math.round(F * 100)} %, u mjesecu ništa` : "još nije fakturiran";
    const rucniUdio = ru.udio != null && String(ru.udio).trim() !== "" && Number.isFinite(Number(String(ru.udio).replace(",", ".")));
    const u = rucniUdio ? Math.min(1, Math.max(0, broj(ru.udio) / 100)) : auto;
    const A = r2(mat * u), C = r2(otv * u);
    const B = r2(mat - A);
    return {
      kljuc, kod, naziv: p?.naziv || o?.naziv || "", projektId: p?.id || "", otvoreno: otv, izIzdatnica, dodatak, materijal: mat,
      vrijednost: r2(vr), fakturirano: r2(faktDo), faktMjesec, F, Fp, udio: u, autoUdio: auto, rucniUdio, razlog,
      racuniDobavljaca: r2(p ? racuniUMjesecu(p) || 0 : 0), A, B, C, zatvoreno: r2(otv + B - C),
    };
  }).filter((r) => Math.abs(r.otvoreno) >= 0.005 || Math.abs(r.materijal) >= 0.005 || Math.abs(r.racuniDobavljaca) >= 0.005)
    .sort((a, b) => (a.kod ? 0 : 1) - (b.kod ? 0 : 1) || a.kod.localeCompare(b.kod, "hr", { numeric: true }));
  const zb = (k) => r2(redovi.reduce((a, r) => a + r[k], 0));
  return { redovi, ukupno: { otvoreno: zb("otvoreno"), materijal: zb("materijal"), A: zb("A"), B: zb("B"), C: zb("C"), zatvoreno: zb("zatvoreno") } };
}

// ---------- Excel u obliku knjigovodstvene tablice ----------
// XLSX = modul "xlsx" (dinamički uvezen u aplikaciji). Stupci kao u tablici: B redni broj i E broj dokumenta ostaju prazni (upisuju se u Konplastu).
export function napraviExcelRazduzenja(XLSX, { mjesec, redovi }) {
  const ws = {};
  let red = 0;
  const postavi = (stupac, vrijednost) => {
    const adr = `${stupac}${red + 1}`;
    ws[adr] = typeof vrijednost === "object" && vrijednost?.f ? { t: "n", f: vrijednost.f } : typeof vrijednost === "number" ? { t: "n", v: vrijednost, z: "#,##0.00" } : { t: "s", v: String(vrijednost) };
  };
  const dio = (naslovi, kljuc) => {
    naslovi.forEach((n) => { if (n) postavi("D", n); red += 1; });
    postavi("B", "Metalne konstrukcije - Skladište 29"); red += 2;
    const zbrojevi = [];
    redovi.filter((r) => Math.abs(r[kljuc]) >= 0.005).forEach((r) => {
      postavi("C", r.kod || "—"); postavi("D", r.naziv || (r.kod ? "" : "Razlika po projektima")); postavi("F", r[kljuc]); red += 1;
      postavi("D", "UKUPNO"); postavi("F", { f: `SUM(F${red}:F${red})` }); zbrojevi.push(`F${red + 1}`); red += 2;
    });
    postavi("B", "Metalne konstrukcije - UKUPNO"); postavi("F", zbrojevi.length ? { f: zbrojevi.join("+") } : 0); red += 3;
  };
  red = 1; postavi("D", `Razduženja repromaterijala - ${nazivMjeseca(mjesec)}`); red = 3;
  dio(["Skladište 03 - Konto 400000, 310000", ""], "A");
  const dan = zadnjiDanMjeseca(mjesec).split("-").reverse().join(".");
  dio([`Materijal u nedovršenoj proizvodnji - ${dan}.`, "Skladište 07 - Konto 600000 , 310000"], "B");
  dio(["Skladište 07 - Konto 400000, 600000", ""], "C");
  ws["!ref"] = `A1:F${red + 1}`;
  ws["!cols"] = [{ wch: 2 }, { wch: 8 }, { wch: 10 }, { wch: 52 }, { wch: 14 }, { wch: 14 }];
  // Drugi list: stanje 07 po RN-u (za izvještaj o nedovršenoj proizvodnji i provjeru).
  const stanje = [["RN", "Projekt", "Početno 07", "Materijal mjeseca", "Udio fakturiranja %", "A u trošak", "B u 07", "C iz 07 u trošak", "Završno 07", "Razlog"]]
    .concat(redovi.map((r) => [r.kod || "—", r.naziv, r.otvoreno, r.materijal, Math.round(r.udio * 1000) / 10, r.A, r.B, r.C, r.zatvoreno, r.razlog]));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "List1");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(stanje), "Stanje 07");
  return wb;
}
