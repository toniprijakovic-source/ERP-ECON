// Podjela matičnog broja po šaržama (podjelaMaticnog.js). Izmišljeni podaci. Pokretanje: `npm test` u mapi frontend.
import test from "node:test";
import assert from "node:assert/strict";
import { provjeriPodjelu, napraviPodjelu, atestIsteSarze, brojKolicine } from "./podjelaMaticnog.js";

const izvorni = {
  id: "mb-1", broj: 3873, materijalId: "m1", sifra: "11-0060-00", naziv: "Kvadratna cijev 60×60×4", jm: "kom", kvaliteta: "S235JR", sarza: "TA02504",
  atestBroj: "3873", atestVrsta: "3.1", datum: "2026-12-15", dobavljacId: "d1", narudzbenicaId: "n1", narudzbenicaBroj: "NAR-2026-081",
  otpremnicaDobavljaca: "OT-17", dimenzije: "6000 mm", kolicinaPrimljeno: 5, napomena: "", izvor: "zaprimanje",
};
let brojac = 0;
const noviId = () => `mb-novi-${++brojac}`;

test("količina s decimalnim zarezom", () => {
  assert.equal(brojKolicine("2,5"), 2.5);
  assert.ok(Number.isNaN(brojKolicine("")));
});

test("bez novih šarži nema greške", () => {
  assert.equal(provjeriPodjelu({ ukupno: 5, izdano: 0, dijelovi: [] }).greska, "");
});

test("ispravna podjela: 5 kom, nova šarža 2 kom → ostaje 3", () => {
  const p = provjeriPodjelu({ ukupno: 5, izdano: 0, sarzaIzvornog: "TA02504", dijelovi: [{ kolicina: "2", sarza: "TA02611" }] });
  assert.equal(p.greska, "");
  assert.equal(p.ukupnoNovih, 2);
  assert.equal(p.ostaje, 3);
});

test("ne može se podijeliti izdano: izdano 3 od 5, na stanju 2", () => {
  assert.match(provjeriPodjelu({ ukupno: 5, izdano: 3, dijelovi: [{ kolicina: "3", sarza: "B" }] }).greska, /najviše 2/);
  assert.equal(provjeriPodjelu({ ukupno: 5, izdano: 3, dijelovi: [{ kolicina: "2", sarza: "B" }] }).greska, "");
});

test("izvornom broju mora ostati nešto kad ništa nije izdano", () => {
  assert.match(provjeriPodjelu({ ukupno: 5, izdano: 0, dijelovi: [{ kolicina: "5", sarza: "B" }] }).greska, /mora ostati/);
});

test("prazna količina, prazna šarža, ista i dvostruka šarža", () => {
  assert.match(provjeriPodjelu({ ukupno: 5, dijelovi: [{ kolicina: "", sarza: "B" }] }).greska, /količinu 1\./);
  assert.match(provjeriPodjelu({ ukupno: 5, dijelovi: [{ kolicina: "1", sarza: " " }] }).greska, /oznaku 1\./);
  assert.match(provjeriPodjelu({ ukupno: 5, sarzaIzvornog: "A", dijelovi: [{ kolicina: "1", sarza: "A" }] }).greska, /već je na ovom/);
  assert.match(provjeriPodjelu({ ukupno: 5, dijelovi: [{ kolicina: "1", sarza: "B" }, { kolicina: "1", sarza: "B" }] }).greska, /dvaput/);
});

test("napraviPodjelu: izvorni zadržava broj i ostatak, novi bez broja s izvorom podjela", () => {
  const { izvorni: iz, novi } = napraviPodjelu({ izvorni, polja: { napomena: "x" }, ukupno: 5, dijelovi: [{ kolicina: "2", sarza: "TA02611" }, { kolicina: "1,5", sarza: "TA02612" }], knjiga: [izvorni], noviId });
  assert.equal(iz.id, "mb-1");
  assert.equal(iz.broj, 3873);
  assert.equal(iz.kolicinaPrimljeno, 1.5);
  assert.equal(iz.napomena, "x");
  assert.equal(novi.length, 2);
  assert.deepEqual(novi.map((n) => [n.sarza, n.kolicinaPrimljeno]), [["TA02611", 2], ["TA02612", 1.5]]);
  for (const n of novi) {
    assert.equal(n.broj, undefined);
    assert.equal(n.izvor, "podjela");
    assert.equal(n.podijeljenoIz, "mb-1");
    assert.equal(n.narudzbenicaId, "n1");
    assert.equal(n.dimenzije, "6000 mm");
    assert.equal(n.atestBroj, ""); // druga šarža — atest se upisuje posebno
    assert.match(n.napomena, /3873/);
  }
});

test("atest se prenosi kad ista šarža i kvaliteta već imaju atest", () => {
  const drugi = { id: "mb-2", broj: 3800, sarza: "TA02611", kvaliteta: "S235JR", atestBroj: "3800", atestVrsta: "3.1" };
  const { novi } = napraviPodjelu({ izvorni, ukupno: 5, dijelovi: [{ kolicina: "2", sarza: "TA02611" }], knjiga: [izvorni, drugi], noviId });
  assert.equal(novi[0].atestBroj, "3800");
  assert.equal(novi[0].atestVrsta, "3.1");
  assert.equal(atestIsteSarze([drugi], "TA02611", "S355J2"), null); // druga kvaliteta — ne prenosi se
});
