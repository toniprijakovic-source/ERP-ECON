// Popust (Nachlass) narudžbe kupca: postotak, zaokruživanje na cent, vrijednost narudžbe, popust podloge po narudžbi. Izmišljeni podaci.
import test from "node:test";
import assert from "node:assert/strict";
import { postotakNachlassa, popustNaIznos, brutoNarudzbe, iznosiNarudzbe, netoNarudzbe, netoNarudzbi, faktorNachlassa, tekstNachlassa, nachlassPodloge, natpisNachlassa } from "./nachlassNarudzbe.js";

const n1 = { id: "n1", broj: "B-1", nachlass: 2, stavke: [{ id: "a", kolicina: "1", cijena: 123456.78 }] };
const n2 = { id: "n2", broj: "B-2", stavke: [{ id: "b", kolicina: "10", cijena: 50 }] };

test("postotak: narudžba, zatim starija potvrda; prazno, neispravno i izvan 0–100", () => {
  assert.equal(postotakNachlassa(n1), 2);
  assert.equal(postotakNachlassa(n2), 0);
  assert.equal(postotakNachlassa({ potvrda: { nachlass: "2,5" } }), 2.5, "starija potvrda s popustom");
  assert.equal(postotakNachlassa({ nachlass: "", potvrda: { nachlass: "3" } }), 0, "obrisan popust na narudžbi ima prednost");
  assert.equal(postotakNachlassa({ nachlass: "abc" }), 0);
  assert.equal(postotakNachlassa({ nachlass: 150 }), 100);
  assert.equal(postotakNachlassa({ nachlass: -4 }), 0);
  assert.equal(postotakNachlassa(null), 0);
});

test("iznosi narudžbe: bruto, popust na cent, neto; faktor i tekst", () => {
  assert.deepEqual(iznosiNarudzbe(n1), { postotak: 2, prije: 123456.78, iznos: 2469.14, nakon: 120987.64 });
  assert.equal(brutoNarudzbe(n2), 500);
  assert.equal(netoNarudzbe(n2), 500, "bez popusta neto = bruto");
  assert.equal(netoNarudzbi([n1, n2]), 121487.64);
  assert.equal(faktorNachlassa(n1), 0.98);
  assert.equal(faktorNachlassa(n2), 1);
  assert.equal(tekstNachlassa(2), "2,00 %");
  assert.deepEqual(popustNaIznos(13378.44, 2), { postotak: 2, prije: 13378.44, iznos: 267.57, nakon: 13110.87 });
});

test("popust podloge: po narudžbi, bez dodatnih stavki i stavki bez veze", () => {
  const redovi = [{ kljuc: "a", ukupno: 1000 }, { kljuc: "b", ukupno: 500 }, { kljuc: "transport", ukupno: 300 }];
  const r = nachlassPodloge(redovi, [n1, n2]);
  assert.equal(r.iznos, 20);
  assert.equal(r.postotak, 2);
  assert.equal(r.osnovica, 1000);
  assert.deepEqual(r.poNarudzbi, [{ narudzbaId: "n1", broj: "B-1", postotak: 2, osnovica: 1000, iznos: 20 }]);
  assert.equal(natpisNachlassa(r), "abzgl. 2,00 % Nachlass");

  const n3 = { ...n2, nachlass: 5 };
  const dva = nachlassPodloge(redovi, [n1, n3]);
  assert.equal(dva.iznos, 45, "2 % od 1000 + 5 % od 500");
  assert.equal(dva.postotak, null, "različiti postoci");
  assert.equal(natpisNachlassa(dva), "abzgl. Nachlass");
  assert.equal(nachlassPodloge(redovi, [n2]).iznos, 0, "bez popusta");
});

test("natpis popusta: osnovica kad podloga ima i stavke bez popusta; hrvatski natpis", async () => {
  const { natpisNachlassa: n, natpisNachlassaHr: hr } = await import("./nachlassNarudzbe.js");
  const fmt = (x) => `${x} €`;
  assert.equal(n({ postotak: 2, iznos: 200, prije: 10000, osnovica: 10000 }, fmt), "abzgl. 2,00 % Nachlass");
  assert.equal(n({ postotak: 2, iznos: 200, prije: 10500, osnovica: 10000 }, fmt), "abzgl. 2,00 % Nachlass auf 10000 €");
  assert.equal(hr({ postotak: 2, iznos: 200, prije: 10500, osnovica: 10000 }, fmt), "Popust narudžbe 2,00 % (od 10000 €)");
  assert.equal(hr({ postotak: null, iznos: 45, prije: 1500, osnovica: 1500 }, fmt), "Popust narudžbe");
});
