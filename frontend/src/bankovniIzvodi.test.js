import test from "node:test";
import assert from "node:assert/strict";
import { sazetakRacuna, danaIzmedju, oznakaStavke } from "./bankovniIzvodi.js";

const SADA = Date.parse("2026-12-22T10:00:00Z");
const most = (dodatno = {}) => ({ vrijeme: "2026-12-22T09:58:00Z", dostupno: true, mapa: "\\\\server\\mapa", brojDatoteka: 3, greske: 0, ...dodatno });
const iz = (datumDo, pocetno, zavrsno, dodatno = {}) => ({ datumDo, broj: datumDo.slice(-2), pocetno, zavrsno, uskladjeno: true, ...dodatno });

test("dani između datuma", () => {
  assert.equal(danaIzmedju("2026-12-18", "2026-12-22"), 4);
  assert.equal(danaIzmedju("", "2026-12-22"), null);
});

test("uredan račun: zadnje stanje, bez upozorenja", () => {
  const s = sazetakRacuna({ izvodi: [iz("2026-12-18", 100, 150), iz("2026-12-21", 150, 90)], most: most() }, "2026-12-22", SADA);
  assert.equal(s.zadnji.zavrsno, 90);
  assert.equal(s.danaOdZadnjeg, 1);
  assert.deepEqual(s.upozorenja, []);
});

test("star izvod, neslaganje, prekid niza i tihi most", () => {
  const s = sazetakRacuna({ izvodi: [iz("2026-12-10", 100, 150, { uskladjeno: false }), iz("2026-12-15", 160, 200)], most: most({ vrijeme: "2026-12-22T07:00:00Z", greske: 2 }) }, "2026-12-22", SADA);
  assert.equal(s.danaOdZadnjeg, 7);
  assert.equal(s.prekidi.length, 1);
  assert.equal(s.prekidi[0].razlika, 10);
  assert.equal(s.upozorenja.length, 5, JSON.stringify(s.upozorenja));
  assert.match(s.upozorenja.join(" "), /prije 7 dana/);
  assert.match(s.upozorenja.join(" "), /3 h/);
});

test("petak → ponedjeljak (3 dana) nije upozorenje; most ne vidi mapu", () => {
  const s = sazetakRacuna({ izvodi: [iz("2026-12-18", 1, 1)], most: most({ dostupno: false, poruka: "EPERM" }) }, "2026-12-21", SADA);
  assert.equal(s.upozorenja.length, 1);
  assert.match(s.upozorenja[0], /ne može čitati mapu.*EPERM/);
});

test("bez izvoda i bez mosta", () => {
  const s = sazetakRacuna({ izvodi: [], most: null }, "2026-12-22", SADA);
  assert.equal(s.zadnji, null);
  assert.deepEqual(s.upozorenja, ["Još nema nijednog izvoda.", "Most se za ovaj račun još nije javio."]);
});

test("oznaka stavke", () => {
  assert.equal(oznakaStavke({ vrsta: "placa", iznos: -5 }), "Plaće");
  assert.equal(oznakaStavke({ vrsta: "prijenos", iznos: -5 }), "Prijenos");
  assert.equal(oznakaStavke({ vrsta: "", iznos: 5 }), "Uplata");
  assert.equal(oznakaStavke({ vrsta: "", iznos: -5 }), "Isplata");
});

test("broj datoteka (hrvatska množina)", async () => {
  const { brojDatoteka } = await import("./bankovniIzvodi.js");
  assert.deepEqual([1, 2, 4, 5, 11, 12, 21, 22, 25].map(brojDatoteka), ["1 datoteka", "2 datoteke", "4 datoteke", "5 datoteka", "11 datoteka", "12 datoteka", "21 datoteka", "22 datoteke", "25 datoteka"]);
});

test("4 dana bez izvoda još nije upozorenje (izvod postoji samo za dane s prometom)", () => {
  const s = sazetakRacuna({ izvodi: [iz("2026-12-18", 1, 1)], most: most() }, "2026-12-22", SADA);
  assert.deepEqual(s.upozorenja, []);
});
