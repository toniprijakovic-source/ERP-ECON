import test from "node:test";
import assert from "node:assert/strict";
import { stavkeBezMase, prijedlogMase, provjeriPorezniBroj } from "./kvalitetaPodataka.js";

test("stavke bez mase: prazno, 0 i tekst se broje, 'bez mase' i zarez ne", () => {
  const stavke = [{ masaJed: 12.5 }, { masaJed: 0 }, { masaJed: "" }, { masaJed: 0, bezMase: true }, { masaJed: "3,2" }, {}];
  assert.deepEqual(stavkeBezMase(stavke), [2, 3, 6]);
  assert.deepEqual(stavkeBezMase([]), []);
});

test("prijedlog mase: ista šifra, najnovija narudžba, bez trenutne narudžbe", () => {
  const narudzbe = [
    { id: "n1", broj: "4500001", datum: "2026-09-01", stavke: [{ sifra: "KON-1", naziv: "Konzola", masaJed: 10 }] },
    { id: "n2", broj: "4500002", datum: "2026-10-01", stavke: [{ sifra: "kon-1 ", naziv: "Konzola nova", masaJed: 11.5 }] },
    { id: "n3", broj: "4500003", datum: "2026-11-01", stavke: [{ sifra: "KON-1", naziv: "Konzola", masaJed: 99 }] },
  ];
  assert.deepEqual(prijedlogMase({ sifra: "KON-1" }, narudzbe, "n3"), { masa: 11.5, broj: "4500002" });
});

test("prijedlog mase: bez šifre po nazivu; ništa → null", () => {
  const narudzbe = [{ id: "n1", broj: "A", datum: "2026-10-01", stavke: [{ sifra: "", naziv: "Ograda  tip A", masaJed: "25,5" }, { naziv: "Transport", masaJed: 0 }] }];
  assert.deepEqual(prijedlogMase({ sifra: "", naziv: "ograda tip a" }, narudzbe), { masa: 25.5, broj: "A" });
  assert.equal(prijedlogMase({ naziv: "Transport" }, narudzbe), null);
  assert.equal(prijedlogMase({ sifra: "", naziv: "" }, narudzbe), null);
});

test("OIB: obavezan, kontrolna znamenka, HR prefiks", () => {
  assert.match(provjeriPorezniBroj("", ""), /Upiši OIB/);
  assert.equal(provjeriPorezniBroj("11111111119", ""), null);
  assert.equal(provjeriPorezniBroj("HR 11111111119", "Hrvatska"), null);
  assert.match(provjeriPorezniBroj("11111111118", ""), /kontrolna znamenka/);
  assert.match(provjeriPorezniBroj("1234", ""), /11 znamenki/);
});

test("PDV ID stranog kupca", () => {
  assert.match(provjeriPorezniBroj("", "Njemačka"), /PDV ID/);
  assert.equal(provjeriPorezniBroj("DE 123 456 789", "Njemačka"), null);
  assert.equal(provjeriPorezniBroj("ATU12345678", "Austrija"), null);
  assert.equal(provjeriPorezniBroj("CHE-123.456.789", "Švicarska"), null);
  assert.equal(provjeriPorezniBroj("DE123456789", ""), null);
  assert.equal(provjeriPorezniBroj("12345678", "Bosna i Hercegovina"), null);
  assert.match(provjeriPorezniBroj("D", "Njemačka"), /PDV ID nije ispravan/);
});
