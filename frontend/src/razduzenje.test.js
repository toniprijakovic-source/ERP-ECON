import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { citajNedovrsenu, citajRazduzenje, pocetnoStanje, izracunMjeseca, napraviExcelRazduzenja, sljedeciMjesec, prethodniMjesec, zadnjiDanMjeseca, rokZakljucavanja } from "./razduzenje.js";

// Izmišljeni podaci u obliku knjigovodstvenih tablica.
const nedovrsenaRedovi = [
  ["", "ECON", "", "Stanje nedovršene proizvodnje na dan 30.09.2026.", "", ""],
  ["", "Vrijedost rada u nedovršenoj proizvodnji"],
  ["", "R.br.", "Radni nalog", "Projekt", "Utrošeno sati", "Satnica"],
  ["", "1.", "RN 170-900", "TEST, 09/26", 100, 15],
  ["", "", "", "Ukupno:", 100, ""],
  ["", "Vrijednost materijala  i usluga u nedovršenoj proizvodnji"],
  ["", "R.br.", "Radni nalog", "Projekt", "Materijal ", "Pomoćni materijali", "Usluge"],
  [],
  ["", "1.", "RN 170-900", "TEST projekt, 09/26", 1000, 0, 50],
  ["", "2.", "RN 60-901", "TEST drugi", 200.5, 0, 0],
  ["", "", "", "Razlika po projektima", 30],
  ["", "", "", "Ukupno:", 1230.5],
];
const listopadRedovi = [
  [],
  ["", "", "", "Razduženja repromaterijala - LISTOPAD 2026.", "", ""],
  [],
  ["", "", "", "Skladište 03 - Konto 400000, 310000", "", ""],
  [],
  ["", "Metalne konstrukcije - Skladište 29"],
  [],
  ["", 7, "170-901", "TEST treći", "2026/IRN/7", 40],
  ["", "", "", "UKUPNO", "", 40],
  ["", "", "", "Materijal u nedovršenoj proizvodnji - 31.10.2026.", "", ""],
  ["", "", "", "Skladište 07 - Konto 600000 , 310000", "", ""],
  ["", "", "170-900", "TEST projekt", "2026/MEĐ/1", 300],
  ["", "", "", "UKUPNO", "", 300],
  ["", "", "", "Skladište 07 - Konto 400000, 600000", "", ""],
  ["", 8, "60-901", "TEST drugi", "2026/IRN/8", 200.5],
  ["", "Metalne konstrukcije - UKUPNO", "", "", "", 200.5],
];

test("mjeseci", () => {
  assert.equal(sljedeciMjesec("2026-12"), "2027-01");
  assert.equal(prethodniMjesec("2027-01"), "2026-12");
  assert.equal(zadnjiDanMjeseca("2026-02"), "2026-02-28");
  assert.equal(rokZakljucavanja("2026-12"), "2027-01-20");
});

test("uvoz izvještaja o nedovršenoj proizvodnji (stupac Materijal)", () => {
  const n = citajNedovrsenu(nedovrsenaRedovi);
  assert.equal(n.datum, "2026-09-30");
  assert.deepEqual(n.stavke, [{ kod: "170-900", naziv: "TEST projekt", iznos: 1000 }, { kod: "60-901", naziv: "TEST drugi", iznos: 200.5 }]);
  assert.equal(n.razlika, 30);
  assert.throws(() => citajNedovrsenu([["nešto drugo"]]));
});

test("uvoz tablice razduženja (tri dijela po kontima)", () => {
  const r = citajRazduzenje(listopadRedovi);
  assert.equal(r.mjesec, "2026-10");
  assert.deepEqual(r.A, [{ kod: "170-901", naziv: "TEST treći", iznos: 40 }]);
  assert.deepEqual(r.B, [{ kod: "170-900", naziv: "TEST projekt", iznos: 300 }]);
  assert.deepEqual(r.C, [{ kod: "60-901", naziv: "TEST drugi", iznos: 200.5 }]);
});

test("početno stanje 07 = izvještaj + B − C mjeseci nakon izvještaja", () => {
  const s = pocetnoStanje(citajNedovrsenu(nedovrsenaRedovi), [citajRazduzenje(listopadRedovi), { mjesec: "2026-09", A: [], B: [{ kod: "170-900", iznos: 999 }], C: [] }, { mjesec: "2026-11", A: [], B: [], C: [{ kod: "170-900", iznos: 1300.4 }] }]);
  // 60-901 otpušten do nule; rujan je već u izvještaju; 170-900 otpušten malo više nego što je bilo → zanemareni ostatak
  assert.deepEqual(s.stavke.map((x) => [x.kod, x.iznos]), [["", 30]]);
  assert.deepEqual(s.zanemareno.map((x) => [x.kod, x.iznos]), [["170-900", -0.4]]);
});

test("izračun mjeseca: A/B/C po udjelu fakturiranja", () => {
  const projekti = [
    { id: "p1", sifra: "RN 170-900", naziv: "TEST projekt", vrijednost: 10000 },
    { id: "p2", sifra: "RN 170-902", naziv: "TEST bez računa", vrijednost: 5000 },
    { id: "p3", sifra: "RN 170-903", naziv: "TEST bez vrijednosti" },
  ];
  const izdatnice = [
    { projektId: "p1", datum: "2026-12-05", stavke: [{ kolicinaIzdano: 100, kolicinaVraceno: 0, cijena: 2 }, { kolicinaIzdano: 10, kolicinaVraceno: 2, materijalId: "m1" }] },
    { projektId: "p1", datum: "2026-11-30", stavke: [{ kolicinaIzdano: 999, cijena: 1 }] }, // prošli mjesec
    { projektId: "p2", datum: "2026-12-10", stavke: [{ kolicinaIzdano: 50, cijena: 3 }] },
  ];
  const fakturirano = { "170-900": [{ datum: "2026-10-15", neto: 2000 }, { datum: "2026-12-20", neto: 4000 }, { datum: "2027-01-05", neto: 4000 }], "170-903": [{ datum: "2026-12-01", neto: 700 }] };
  const { redovi, ukupno } = izracunMjeseca({
    mjesec: "2026-12", projekti, izdatnice, materijali: [{ id: "m1", cijena: 5 }], fakturirano,
    otvoreno: [{ kod: "170-900", naziv: "TEST projekt", iznos: 1000 }, { kod: "", naziv: "Razlika", iznos: 30 }],
    rucno: { "170-902": { dodatak: 10 } },
  });
  const r1 = redovi.find((r) => r.kod === "170-900");
  // materijal 100×2 + 8×5 = 240; F 0,6, Fprije 0,2 → udio (0,6−0,2)/(1−0,2) = 0,5
  assert.equal(r1.materijal, 240);
  assert.equal(r1.udio, 0.5);
  assert.deepEqual([r1.A, r1.B, r1.C, r1.zatvoreno], [120, 120, 500, 620]);
  const r2 = redovi.find((r) => r.kod === "170-902");
  assert.deepEqual([r2.izIzdatnica, r2.dodatak, r2.materijal, r2.udio, r2.B], [150, 10, 160, 0, 160]);
  assert.match(r2.razlog, /još nije fakturiran/);
  const r3 = redovi.find((r) => r.kod === "170-903");
  assert.equal(r3, undefined); // nema materijala ni stanja → nema retka
  assert.equal(redovi[redovi.length - 1].kod, ""); // razlika bez RN-a na kraju
  assert.equal(ukupno.zatvoreno, 620 + 160 + 30);
});

test("ručni udio, fakturiran do kraja, RN bez vrijednosti", () => {
  const projekti = [{ id: "p1", sifra: "RN 170-900", vrijednost: 1000 }, { id: "p3", sifra: "RN 170-903" }];
  const osnovno = { mjesec: "2026-12", projekti, izdatnice: [{ projektId: "p3", datum: "2026-12-02", stavke: [{ kolicinaIzdano: 1, cijena: 100 }] }], otvoreno: [{ kod: "170-900", iznos: 400 }] };
  let r = izracunMjeseca({ ...osnovno, fakturirano: { "170-900": [{ datum: "2026-12-03", neto: 1000 }] } }).redovi;
  assert.deepEqual([r[0].udio, r[0].C, r[0].zatvoreno, r[0].razlog], [1, 400, 0, "fakturiran do kraja"]);
  r = izracunMjeseca({ ...osnovno, fakturirano: { "170-903": [{ datum: "2026-12-03", neto: 50 }] } }).redovi;
  const bez = r.find((x) => x.kod === "170-903");
  assert.equal(bez.udio, 0);
  assert.match(bez.razlog, /nema vrijednost/);
  r = izracunMjeseca({ ...osnovno, rucno: { "170-903": { udio: "25,0", dodatak: "0,00" } } }).redovi; // zarez kao u obrascu
  assert.deepEqual([r.find((x) => x.kod === "170-903").A, r.find((x) => x.kod === "170-903").B], [25, 75]);
  // udio iz prethodnog zaključanog mjeseca ima prednost pred izračunom iz datuma
  r = izracunMjeseca({ ...osnovno, fakturirano: { "170-900": [{ datum: "2026-11-03", neto: 500 }, { datum: "2026-12-03", neto: 250 }] }, fPrije: { "170-900": 0.5 } }).redovi;
  assert.equal(r[0].udio, 0.5);
});

test("Excel u obliku knjigovodstvene tablice", () => {
  const redovi = [
    { kod: "170-900", naziv: "TEST projekt", A: 120, B: 120, C: 500, otvoreno: 1000, materijal: 240, udio: 0.5, zatvoreno: 620, razlog: "x" },
    { kod: "170-902", naziv: "TEST drugi", A: 0, B: 160, C: 0, otvoreno: 0, materijal: 160, udio: 0, zatvoreno: 160, razlog: "y" },
  ];
  const wb = napraviExcelRazduzenja(XLSX, { mjesec: "2026-12", redovi });
  const ws = wb.Sheets.List1;
  assert.equal(ws.D2.v, "Razduženja repromaterijala - PROSINAC 2026.");
  assert.equal(ws.D4.v, "Skladište 03 - Konto 400000, 310000");
  assert.equal(ws.B6.v, "Metalne konstrukcije - Skladište 29");
  assert.deepEqual([ws.C8.v, ws.F8.v, ws.D9.v, ws.F9.f], ["170-900", 120, "UKUPNO", "SUM(F8:F8)"]);
  // ponovni uvoz vlastitog Excela daje iste iznose (kao tablica koju knjigovodstvo već koristi)
  const natrag = citajRazduzenje(XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" }));
  assert.equal(natrag.mjesec, "2026-12");
  assert.deepEqual(natrag.A.map((x) => x.iznos), [120]);
  assert.deepEqual(natrag.B.map((x) => x.iznos), [120, 160]);
  assert.deepEqual(natrag.C.map((x) => x.iznos), [500]);
  assert.ok(wb.Sheets["Stanje 07"]);
});
