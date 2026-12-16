// Spojni profili tipskih projekata (kupaonice po normativu) — kartica "Spojni" u detalju projekta.
// Spojni profili naručuju se posebno i otpremaju na EVIDENCIJSKOJ otpremnici (vrsta "evidencijska"): ne fakturira se, ne ulazi u
// podloge za fakturu ni u vrijednost isporuka. Uključeni su u cijenu stranica do PRAG_SPOJNIH (5 %) mase stranica projekta; iznad toga
// voditelj projekta dobiva zadatak, a kupac šalje novu narudžbu za višak (narudžba kupca s oznakom spojniVisak).
// Višak je PAUŠAL (odluka 16.12.2026., kao narudžba B&O): jedna stavka "1 kom" = višak u kg (masaJed) po ugovorenoj cijeni. Profili fizički
// idu evidencijskom otpremnicom (svi, i oni iznad 5 %), a višak se fakturira posebnom otpremnicom "1 kom" na narudžbu viška (bez mase —
// masa je već na evidencijskoj otpremnici, da se u statistici ne broji dvaput) → podloga → račun.
// Čiste funkcije — testirano u spojniProfili.test.js.
//   projekt.spojniProfili  = [{ id, naziv, masaJed (kg/kom), kolicina (kom) }]
//   projekt.spojniObavijest = { visakKg, postotak, datum } — višak u trenutku zadnje obavijesti voditelju (nova tek kad višak naraste)

export const PRAG_SPOJNIH = 0.05;
export const VRSTA_EVIDENCIJSKA = "evidencijska";
export const OZNAKA_ZADATKA_SPOJNIH = "spojni5";
export const jeEvidencijska = (o) => o?.vrsta === VRSTA_EVIDENCIJSKA;

const broj = (x) => { const n = Number(String(x ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const zaokruzi = (x, d = 3) => Math.round((Number(x) || 0) * 10 ** d) / 10 ** d;

// Masa stranica projekta: sve stranice (stavkeKomplet) iz taba Kupaonice — masa/kom × komada.
export const masaStranica = (projekt) => (projekt?.stavkeKomplet || []).reduce((s, x) => s + broj(x.masaJed) * broj(x.komada), 0);

// Isporučeno po spojnom profilu iz otpremnica projekta (evidencijske i otpremnice na narudžbu viška; kooperantske ne broje).
// Vraća Map spojniId → { komada, otpremnice: [{ broj, datum, komada, evidencijska }] }.
export function isporucenoSpojnih(projekt, otpremnice = []) {
  const rez = new Map();
  const dodaj = (o, spojniId, komada) => {
    if (!spojniId || !(komada > 0)) return;
    const r = rez.get(spojniId) || { komada: 0, otpremnice: [] };
    r.komada += komada;
    r.otpremnice.push({ broj: o.broj, datum: o.datum, komada, evidencijska: jeEvidencijska(o) });
    rez.set(spojniId, r);
  };
  (otpremnice || []).filter((o) => o.projektId === projekt?.id && o.vrsta !== "kooperant").forEach((o) => {
    (o.stavke || []).forEach((st) => {
      if (st.spojniId) dodaj(o, st.spojniId, broj(st.kolicina));
      (st.spojniStavke || []).forEach((x) => dodaj(o, x.spojniId, broj(x.kolicina)));
    });
  });
  return rez;
}

// Pregled kartice: redovi s ukupnom masom, isporučenim i ostatkom; zbrojevi; postotak prema masi stranica; višak iznad praga.
export function izracunSpojnih(projekt, otpremnice = []) {
  const isporuceno = isporucenoSpojnih(projekt, otpremnice);
  const redovi = (projekt?.spojniProfili || []).map((p) => {
    const masaJed = broj(p.masaJed), kolicina = broj(p.kolicina);
    const isp = isporuceno.get(p.id) || { komada: 0, otpremnice: [] };
    return { ...p, masaJed, kolicina, ukupnoKg: masaJed * kolicina, isporuceno: isp.komada, isporucenoKg: isp.komada * masaJed, ostalo: kolicina - isp.komada, otpremnice: isp.otpremnice };
  });
  const ukupnoKg = redovi.reduce((s, r) => s + r.ukupnoKg, 0);
  const isporucenoKg = redovi.reduce((s, r) => s + r.isporucenoKg, 0);
  const stranice = masaStranica(projekt);
  const postotak = stranice > 0 ? (ukupnoKg / stranice) * 100 : null;
  const dopustenoKg = zaokruzi(stranice * PRAG_SPOJNIH);
  const visakKg = stranice > 0 ? Math.max(0, zaokruzi(ukupnoKg - dopustenoKg)) : 0;
  return { redovi, ukupnoKg, isporucenoKg, masaStranica: stranice, postotak, dopustenoKg, visakKg, iznadPraga: stranice > 0 && ukupnoKg > dopustenoKg + 1e-9 };
}

// Treba li voditelju projekta poslati (novu) obavijest: iznad praga, a višak je veći od onoga o kojem je zadnji put obaviješten
// (tolerancija 0,5 kg da sitne izmjene ne stvaraju nove zadatke) i nema otvorenog zadatka o spojnim profilima.
export function trebaObavijestSpojnih(projekt, rez) {
  if (!rez?.iznadPraga || !projekt?.voditeljId) return false;
  const otvoren = (projekt.zadaci || []).some((z) => z.oznaka === OZNAKA_ZADATKA_SPOJNIH && !z.izvrseno);
  if (otvoren) return false;
  return rez.visakKg > broj(projekt.spojniObavijest?.visakKg) + 0.5;
}

const fmtKg = (x) => (Math.round((Number(x) || 0) * 10) / 10).toLocaleString("hr-HR");
const fmtPost = (x) => (Math.round((Number(x) || 0) * 10) / 10).toLocaleString("hr-HR");

// Zadatak u projektu dodijeljen voditelju (zvonce "Novi zadatak za tebe") + zapis o obavijesti. Vraća patch projekta.
export function patchObavijestiSpojnih(projekt, rez, { id, mojId, sada, danas }) {
  const zadatak = {
    id, oznaka: OZNAKA_ZADATKA_SPOJNIH,
    naziv: `Spojni profili ${fmtPost(rez.postotak)} % mase stranica (iznad 5 %) — višak ${fmtKg(rez.visakKg)} kg. Dogovoriti s kupcem novu narudžbu za višak (kartica Spojni → Narudžba za višak).`,
    izvrseno: false, izvrsioId: null, datumIzvrsenja: null, planiraniDatum: null,
    dodijeljenoId: projekt.voditeljId, zadaoId: mojId || null, zadanoDatum: sada, dodjelaVidjena: projekt.voditeljId === mojId,
  };
  return {
    zadaci: [...(projekt.zadaci || []), zadatak],
    spojniObavijest: { visakKg: zaokruzi(rez.visakKg, 1), postotak: zaokruzi(rez.postotak, 1), datum: danas },
  };
}

// €/kg stranica iz glavne narudžbe kupca (stavke "Stranica …" s masom i cijenom): Σ cijena × kom ÷ Σ masa × kom. 0 ako se ne može izračunati.
// Služi samo za prijedlog cijene viška — pravu cijenu upisuje korisnik prema narudžbi kupca.
export function cijenaKgStranica(projekt, narudzbe = []) {
  let eur = 0, kg = 0;
  (narudzbe || []).filter((n) => n.projektId === projekt?.id && !n.spojniVisak).flatMap((n) => n.stavke || [])
    .filter((s) => /^(stranic[ae]|str\.?)\s/i.test(String(s.naziv || "").trim()) && broj(s.masaJed) > 0 && broj(s.cijena) > 0)
    .forEach((s) => { eur += broj(s.cijena) * broj(s.kolicina); kg += broj(s.masaJed) * broj(s.kolicina); });
  return kg > 0 ? eur / kg : 0;
}

// Prijedlog narudžbe kupca za višak (otvara se u obrascu narudžbe; broj i cijenu upisuje korisnik kad kupac pošalje narudžbu).
// Paušal: 1 kom, masa/kom = višak u kg; cijena = višak × €/kg stranica (prijedlog, provjeriti prema narudžbi kupca).
// vecNaruceno = kg koje postojeće narudžbe viška već pokrivaju → prijedlog je samo DOPUNA (višak − već naručeno).
export function prijedlogNarudzbeViska(projekt, rez, { stavkaId, danas, cijenaKg = 0, vecNaruceno = 0 }) {
  const kg = zaokruzi(Math.max(0, rez.visakKg - (Number(vecNaruceno) || 0)), 2);
  const dopuna = Number(vecNaruceno) > 0 ? ` Dopuna — postojeće narudžbe viška pokrivaju ${zaokruzi(vecNaruceno, 2).toLocaleString("hr-HR")} kg od ${zaokruzi(rez.visakKg, 2).toLocaleString("hr-HR")} kg.` : "";
  return {
    id: null, projektId: projekt.id, kupacId: projekt.kupacId || "", broj: "", datum: danas, spojniVisak: true,
    napomena: `Višak spojnih profila iznad 5 % mase stranica (${fmtPost(rez.postotak)} %) — ${kg.toLocaleString("hr-HR")} kg.${dopuna}`,
    stavke: [{ id: stavkaId, sifra: "", naziv: "Spojni profili - dodatno", jm: "kom", kolicina: 1, masaJed: kg, nacinCijene: "rucno", cijenaKg: 0, cijena: cijenaKg > 0 ? zaokruzi(kg * cijenaKg, 2) : 0, bezMase: false }],
  };
}

// Narudžbe viška projekta: naručeno / otpremljeno / preostalo u jedinici stavke (kom), masa viška (kg) i iznos.
// Otpremljeno = stavke otpremnica (ne kooperantskih) vezane uz stavku narudžbe viška.
export function narudzbeViska(projekt, narudzbe = [], otpremnice = []) {
  return (narudzbe || []).filter((n) => n.projektId === projekt?.id && n.spojniVisak).map((n) => {
    const stavka = (n.stavke || [])[0] || null;
    const otp = (otpremnice || []).filter((o) => o.projektId === projekt.id && o.vrsta !== "kooperant" && (o.stavke || []).some((st) => stavka && st.narudzbaStavkaId === stavka.id));
    const otpremljeno = otp.flatMap((o) => o.stavke || []).filter((st) => st.narudzbaStavkaId === stavka.id).reduce((s, st) => s + broj(st.kolicina), 0);
    const naruceno = broj(stavka?.kolicina);
    const kgPoJedinici = String(stavka?.jm || "").toLowerCase() === "kg" ? 1 : broj(stavka?.masaJed);
    return {
      narudzba: n, stavka, jm: stavka?.jm || "kom", naruceno, otpremljeno, preostalo: zaokruzi(naruceno - otpremljeno),
      masaKg: zaokruzi(kgPoJedinici * naruceno, 2), iznos: zaokruzi(broj(stavka?.cijena) * naruceno, 2), otpremnice: otp.map((o) => o.broj),
    };
  });
}

// Stavka otpremnice za višak (paušal): preostala količina stavke narudžbe viška, BEZ MASE (bezMase — profili i njihova masa su na
// evidencijskoj otpremnici), opis s kilogramima i brojevima evidencijskih otpremnica spojnih profila.
export function stavkaOtpremniceViska(v, { idStavke, evidencijske = [] }) {
  const ev = evidencijske.filter(Boolean);
  return {
    id: idStavke(), narudzbaStavkaId: v.stavka.id, naziv: v.stavka.naziv, jm: v.stavka.jm || "kom", kolicina: v.preostalo, bezMase: true,
    opis: `Višak spojnih profila iznad 5 % mase stranica: ${v.masaKg.toLocaleString("hr-HR", { maximumFractionDigits: 2 })} kg.${ev.length ? ` Profili isporučeni evidencijskom otpremnicom ${ev.join(", ")}.` : ""}`,
  };
}

// Provjera količina za otpremu: cijeli broj > 0, ne više od ostatka. kolicine = { [spojniId]: "12" }. Vraća { odabrani, greske }.
export function provjeriOtpremuSpojnih(rez, kolicine) {
  const greske = {};
  const odabrani = [];
  rez.redovi.forEach((r) => {
    const t = String(kolicine?.[r.id] ?? "").trim();
    if (!t) return;
    const k = broj(t);
    if (!(k > 0) || !Number.isInteger(k)) { greske[r.id] = "Upiši cijeli broj komada."; return; }
    if (k > r.ostalo) { greske[r.id] = `Preostalo je ${Math.max(0, r.ostalo)} kom.`; return; }
    odabrani.push({ r, komada: k });
  });
  return { odabrani, greske };
}

// Stavke evidencijske otpremnice spojnih profila: po jedan redak po profilu (spojniId, masaKg za CMR/statistiku).
export function stavkeOtpremniceSpojnih(odabrani, { idStavke }) {
  return odabrani.map(({ r, komada }) => ({ id: idStavke(), spojniId: r.id, naziv: r.naziv, jm: "kom", kolicina: komada, masaKg: zaokruzi(r.masaJed * komada) }));
}

// ---------- Izvoz u Excel (gumb "Izvoz u Excel" u kartici Spojni) ----------
// XLSX = modul "xlsx" (dinamički uvezen u aplikaciji). Gore detalji projekta, zatim tablica profila (Ukupno i Ostalo su formule,
// pa se u Excelu mogu mijenjati količine), na kraju usporedba s masom stranica (udio i višak iznad PRAG_SPOJNIH, također formule).
// Formule nose i izračunatu vrijednost, da je pregled ispravan i prije ponovnog izračuna.
const datumHr = (iso) => (iso ? `${String(iso).slice(0, 10).split("-").reverse().join(".")}.` : "—");
// Šifra projekta već je oblika "RN 180-75"; starije bez prefiksa dobivaju "RN ".
const sifraRn = (projekt) => { const s = String(projekt?.sifra || "").trim(); return !s || /^rn\b/i.test(s) ? s : `RN ${s}`; };

export function napraviExcelSpojnih(XLSX, { projekt, kupac, voditelj, narudzba, rez, danas }) {
  const ws = {};
  const merges = [];
  const FMT_KG = "#,##0.00", FMT_MASA = "#,##0.00#", FMT_KOM = "#,##0";
  const adr = (stupac, red) => `${stupac}${red}`;
  const tekst = (stupac, red, v) => { ws[adr(stupac, red)] = { t: "s", v: String(v ?? "") }; };
  const brojC = (stupac, red, v, z) => { ws[adr(stupac, red)] = { t: "n", v: Number(v) || 0, z }; };
  const formula = (stupac, red, f, v, z) => { ws[adr(stupac, red)] = { t: "n", f, v: Number(v) || 0, z }; };
  const spoji = (s1, r1, s2, r2 = r1) => merges.push(XLSX.utils.decode_range(`${s1}${r1}:${s2}${r2}`));

  tekst("A", 1, `SPOJNI PROFILI — ${sifraRn(projekt)}`); spoji("A", 1, "G");
  const detalji = [
    ["Projekt:", projekt?.naziv || ""],
    ["Šifra projekta:", sifraRn(projekt)],
    ["Kupac:", kupac?.naziv || "—"],
    ["Narudžba kupca:", String(narudzba?.broj || "").trim() || "—"],
    ["Mjesto isporuke:", String(projekt?.mjestoIsporuke || "").split(/\n+/).map((x) => x.trim()).filter(Boolean).join(", ") || "—"],
    ["Voditelj projekta:", voditelj ? `${voditelj.prezime || ""} ${voditelj.ime || ""}`.trim() : "—"],
    ["Rok:", `${datumHr(projekt?.rokPocetka)} – ${datumHr(projekt?.rokZavrsetka)}`],
    ["Status:", projekt?.status || "—"],
    ["Izvezeno:", datumHr(danas)],
  ];
  let red = 3;
  detalji.forEach(([oznaka, vrijednost]) => { tekst("A", red, oznaka); tekst("B", red, vrijednost); spoji("B", red, "G"); red += 1; });

  red += 1;
  const zaglavlje = red;
  ["Naziv", "Masa / kom (kg)", "Količina (kom)", "Ukupno (kg)", "Isporučeno (kom)", "Ostalo (kom)", "Otpremnice"].forEach((n, i) => tekst("ABCDEFG"[i], red, n));
  const redovi = (rez?.redovi || []).filter((r) => String(r.naziv || "").trim() || r.kolicina);
  const prvi = zaglavlje + 1;
  redovi.forEach((r) => {
    red += 1;
    tekst("A", red, r.naziv);
    brojC("B", red, r.masaJed, FMT_MASA);
    brojC("C", red, r.kolicina, FMT_KOM);
    formula("D", red, `B${red}*C${red}`, r.ukupnoKg, FMT_KG);
    brojC("E", red, r.isporuceno, FMT_KOM);
    formula("F", red, `C${red}-E${red}`, r.ostalo, FMT_KOM);
    tekst("G", red, (r.otpremnice || []).map((o) => `${o.broj} (${datumHr(o.datum)}) ${o.komada} kom${o.evidencijska ? "" : ", višak"}`).join("; "));
  });
  const zadnji = Math.max(red, prvi);
  red += 1;
  const ukupnoRed = red;
  const zbroj = (s) => (redovi.length ? `SUM(${s}${prvi}:${s}${zadnji})` : "0");
  tekst("A", red, "UKUPNO");
  formula("C", red, zbroj("C"), redovi.reduce((s, r) => s + r.kolicina, 0), FMT_KOM);
  formula("D", red, zbroj("D"), rez?.ukupnoKg, FMT_KG);
  formula("E", red, zbroj("E"), redovi.reduce((s, r) => s + r.isporuceno, 0), FMT_KOM);
  formula("F", red, zbroj("F"), redovi.reduce((s, r) => s + r.ostalo, 0), FMT_KOM);

  red += 2;
  tekst("A", red, "Usporedba s masom stranica"); spoji("A", red, "C");
  const stavka = (oznaka, upis) => { red += 1; tekst("A", red, oznaka); spoji("A", red, "C"); upis(red); };
  const postotak = Math.round(PRAG_SPOJNIH * 100);
  let masaRed = 0;
  stavka("Masa stranica projekta (kg)", (r) => { masaRed = r; brojC("D", r, rez?.masaStranica, FMT_KG); });
  stavka("Spojni profili ukupno (kg)", (r) => formula("D", r, `D${ukupnoRed}`, rez?.ukupnoKg, FMT_KG));
  stavka("Isporučeno (kg)", (r) => formula("D", r, redovi.length ? `SUMPRODUCT(B${prvi}:B${zadnji},E${prvi}:E${zadnji})` : "0", rez?.isporucenoKg, FMT_KG));
  if (rez?.masaStranica > 0) {
    stavka("Udio spojnih profila u masi stranica", (r) => formula("D", r, `D${ukupnoRed}/D${masaRed}`, (rez.postotak || 0) / 100, "0.00%"));
    let dopustenoRed = 0;
    stavka(`U cijeni stranica do ${postotak} % (kg)`, (r) => { dopustenoRed = r; formula("D", r, `D${masaRed}*${PRAG_SPOJNIH}`, rez.dopustenoKg, FMT_KG); });
    stavka(`Višak iznad ${postotak} % — nova narudžba kupca (kg)`, (r) => formula("D", r, `MAX(0,D${ukupnoRed}-D${dopustenoRed})`, rez.visakKg, FMT_KG));
  } else {
    stavka("Udio spojnih profila u masi stranica", (r) => tekst("D", r, "— (u tabu Kupaonice nema stranica s masom)"));
  }

  ws["!ref"] = `A1:G${red}`;
  ws["!merges"] = merges;
  ws["!cols"] = [{ wch: 30 }, { wch: 15 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 13 }, { wch: 48 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Spojni profili");
  return wb;
}

export const nazivDatotekeSpojnih = (projekt, danas) => `Spojni profili ${sifraRn(projekt).replace(/[\\/:*?"<>|]+/g, "-")} ${String(danas || "").slice(0, 10)}.xlsx`;
