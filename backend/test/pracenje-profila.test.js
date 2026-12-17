// Test: čitanje SheetMetal_Kolicine.xlsx (pracenje-profila.js) — kartice Ukupno i Detaljno, debljine kao tekst, spojni po ECON formuli,
// razlike Ukupno/Detaljno, greške za Excel bez kartica, prijedlog veza tipova → stranice. Svi podaci su izmišljeni.
const XLSX = require("xlsx");
const P = require("../pracenje-profila");

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const baca = (fn) => { try { fn(); return null; } catch (e) { return e; } };

const knjiga = (ukupno, detaljno) => {
  const wb = XLSX.utils.book_new();
  if (detaljno) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(detaljno), "Detaljno");
  if (ukupno) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ukupno), "Ukupno");
  return XLSX.read(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
};
const UK = [
  ["Naziv profila / konfiguracija", "Debljina mm", "Ukupno kom", "Stari DXF", "ECON", "Novi DXF", "UNESI OZNAKU", "Savinuto ", "Fali još"],
  ["99-VP10A", "1.5 mm", 30, "99-VP10A.dxf", "99-001", "99-001.dxf", "99-001", 10, 20],
  ["US3", "1.5 mm", 12, "US3.dxf", "US3", "US3.dxf", "99-002"],
  ["99-KUO-H", "1,25 mm", 3, "", "99-003", "", "99-003"],
  ["600", "2. mm", 6, "", "99-004", "", "99-004"],
];
const DET = [
  ["Glavni sklop", "Broj sklopova", "Naziv profila / konfiguracija", "Part", "Debljina mm", "Masa kg", "Component description", "Materijal", "Kolicina u sklopu", "Ukupno kom", "DXF", "Putanja parta"],
  ["FB-Typ A1-TK (99)", 3, "99-VP10A", "Profil", "1.5 mm", 2.4, "", "DX51D", 6, 18, "", ""],
  ["FB-Typ A1-TK (99)", 3, "US3", "Spojni", "1.5 mm", 0.3, "", "DX51D", 2, 6, "", ""],
  ["FB-Typ A1-TK (99)", 3, "99-KUO-H", "Krov", "1.25 mm", 5, "", "DX51D", 1, 3, "", ""],
  ["Typ B-EG(99)", 2, "99-VP10A", "Profil", "1.5 mm", 2.4, "", "DX51D", 6, 12, "", ""],
  ["Typ B-EG(99)", 2, "US3", "Spojni", "1.5 mm", 0.3, "", "DX51D", 3, 6, "", ""],
  ["Typ B-EG(99)", 2, 600, "Profil", "2. mm", 1.1, "", "DX51D", 3, 6, "", ""],
];

console.log("— Čitanje");
const r = P.parsirajSheetMetal(XLSX, knjiga(UK, DET));
const vp = r.profili.find((p) => p.naziv === "99-VP10A");
provjeri("4 profila iz kartice Ukupno (dopisani stupci desno se zanemaruju)", r.profili.length === 4, r.profili.length);
provjeri("debljina iz teksta: 1.5 / 1,25 / 2. mm", vp.debljina === 1.5 && r.profili.find((p) => p.naziv === "99-KUO-H").debljina === 1.25 && r.profili.find((p) => p.naziv === "600").debljina === 2);
provjeri("ECON, oznaka i ukupno kom", vp.econ === "99-001" && vp.oznaka === "99-001" && vp.ukupno === 30);
provjeri("ključ = naziv + debljina; naziv-broj ostaje tekst", vp.kljuc === "99-VP10A|1.5" && r.profili.find((p) => p.naziv === "600").kljuc === "600|2");
provjeri("spojni = ECON jednak nazivu (US3), ostalo profil", r.profili.find((p) => p.naziv === "US3").grupa === "spojni" && vp.grupa === "profil");
provjeri("masa i Part iz kartice Detaljno", vp.masa === 2.4 && vp.part === "Profil");
provjeri("2 tipa s brojem kupaonica i kratkim nazivom", r.tipovi.length === 2 && r.tipovi[0].brojSklopova === 3 && r.tipovi[0].kratki === "A1-TK" && r.tipovi[1].kratki === "B-EG");
provjeri("potreba po tipu: komada po kupaonici", r.potreba.find((x) => x.tip === "Typ B-EG(99)" && x.kljuc === "US3|1.5").uSklopu === 3 && r.potreba.length === 6);
provjeri("Ukupno = Detaljno → nema razlika", r.razlike.length === 0, JSON.stringify(r.razlike));

console.log("— Razlike i greške");
const uk2 = UK.map((x, i) => (i === 2 ? ["US3", "1.5 mm", 10, "", "US3", "", "99-002"] : x));
const r2 = P.parsirajSheetMetal(XLSX, knjiga(uk2, [...DET, ["Typ B-EG(99)", 2, "99-NOVI", "", "1. mm", 1, "", "", 1, 2, "", ""]]));
provjeri("ručno promijenjena količina u Ukupno → razlika (ukupno 10, iz Detaljno 12)", r2.razlike.some((x) => x.kljuc === "US3|1.5" && x.ukupno === 10 && x.izDetaljno === 12));
provjeri("profil samo u Detaljno → razlika s ukupno 0", r2.razlike.some((x) => x.naziv === "99-NOVI" && x.ukupno === 0 && x.izDetaljno === 2));
provjeri("bez kartice Detaljno → jasna greška", /Detaljno/.test(baca(() => P.parsirajSheetMetal(XLSX, knjiga(UK, null)))?.message || ""));
provjeri("prazna kartica Detaljno → greška (prazan Detaljno)", /prazna|nema stupce/.test(baca(() => P.parsirajSheetMetal(XLSX, knjiga(UK, [DET[0]])))?.message || ""));
provjeri("drugi Excel (bez stupaca) → greška", !!baca(() => P.parsirajSheetMetal(XLSX, knjiga([["Naziv", "Količina [kom]"], ["Pod 1", 3]], DET))));

console.log("— Tipovi i stranice");
provjeri("normTip: FB-Typ A1-TK (99) → A1TK, Typ C-EG(99) → CEG, FB - Typ 2B KU EG (99) → 2BKUEG", P.normTip("FB-Typ A1-TK (99)") === "A1TK" && P.normTip("Typ C-EG(99)") === "CEG" && P.normTip("FB - Typ 2B KU EG (99)") === "2BKUEG");
const str = [{ id: "s1", oznaka: "A1-TK " }, { id: "s2", oznaka: "B-EG" }, { id: "s3", oznaka: "C3-IT" }, { id: "s4", oznaka: "C3-MF-IT" }, { id: "s5", oznaka: "D" }, { id: "s6", oznaka: "D" }];
const v = P.predloziVezeTipova([{ tip: "FB-Typ A1-TK (99)" }, { tip: "Typ B-EG(99)" }, { tip: "FB-Typ C3-TK-MF-IT (99)" }, { tip: "FB-Typ C3-TK-IT (99)" }, { tip: "Typ D (99)" }, { tip: "Typ X (99)" }], str);
provjeri("točno podudaranje (razmaci, crtice, FB/Typ, (99))", v["FB-Typ A1-TK (99)"] === "s1" && v["Typ B-EG(99)"] === "s2");
provjeri("po dijelovima naziva: C3-TK-MF-IT → C3-MF-IT, C3-TK-IT → C3-IT", v["FB-Typ C3-TK-MF-IT (99)"] === "s4" && v["FB-Typ C3-TK-IT (99)"] === "s3");
provjeri("dvije stranice istog naziva ili nepoznat tip → bez prijedloga", !v["Typ D (99)"] && !v["Typ X (99)"]);

console.log("— Nest: novi izvoz (Nest result info-Part list)");
{
  const wb = XLSX.utils.book_new();
  const Z = ["Thickness(mm)", "Material", "Number of cuts", "Plate width(mm)", "Plate length(mm)", "Nest Result Thumbnail"];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Nest result info-Part list"], ["Nest Result1/3"], Z, ["1.25", "DX51D", "14", "1250.00", "2500.00"], ["Amount", "Part name"], ["2", "99-041"], ["10", "99-054"], ["1", "99-054"],
    ["Nest Result2/3"], Z, ["1.25", "DX51D", "x", "1500", "3000"], ["Amount", "Part name"], ["3", "99-053-L2"], ["Nest Result3/3"], Z, ["1.25", "DX51D", "2", "1250", "2500"]]), "Nest result info-Part list");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Summary-Part info"], ["Gas", "Thickness(mm)", "Material", "Marker", "Amount", "Contour Qty", "x", "y", "z", "Part name"], ["N2", "1.25", "", "0", "28", "", "", "", "", "99-041"], ["N2", "1.25", "", "0", "150", "", "", "", "", "99-054"], ["N2", "1.25", "", "0", "3", "", "", "", "", "99-053-L2"]]), "Summary-Part info");
  const n = P.parsirajNest(XLSX, XLSX.read(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })), "1,25_199-01_rev2.xlsx");
  const r1 = n.nestovi[0];
  provjeri("format ploce, debljina 1,25, revizija 2, nest bez dijelova preskočen", n.format === "ploce" && n.debljina === 1.25 && n.rev === 2 && n.nestovi.length === 2, JSON.stringify(n).slice(0, 300));
  provjeri("Number of cuts = 14 ploča 1250×2500, Amount po ploči × ploče = ukupno", r1.ponavljanja === 14 && r1.ploca === "1250×2500" && r1.dijelovi[0].poPloci === 2 && r1.dijelovi[0].qty === 28);
  provjeri("isti dio dvaput na ploči → zbrojen (11 po ploči)", r1.dijelovi.length === 2 && r1.dijelovi[1].poPloci === 11 && r1.dijelovi[1].qty === 154);
  provjeri("nečitljiv broj ploča → 1 + upozorenje", n.nestovi[1].ponavljanja === 1 && n.upozorenja.some((u) => /Result2: broj ploča/.test(u)));
  provjeri("razlika prema sažetku → upozorenje (99-054 150 / 154)", n.upozorenja.some((u) => u.includes("99-054 (sažetak 150, nestovi 154)")), n.upozorenja.join(" | "));
  provjeri("otisak ovisi o rasporedu (komada po ploči)", !!r1.otisak && r1.otisak !== n.nestovi[1].otisak);
}

console.log(`\nRezultat: ${ok} prošlo, ${lose} palo.`);
process.exit(lose ? 1 : 0);
