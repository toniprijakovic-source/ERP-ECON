import test from "node:test";
import assert from "node:assert/strict";
import { jeAvans, vrijednostNarudzbe, stanjeAvansaProjekta, prijedlogOdbitka, opisAvansa, avansJeOdbijan } from "./avansi.js";

// Izmišljeni podaci.
const n1 = { id: "n1", broj: "N-1", stavke: [{ id: "s1", kolicina: 10, cijena: 100 }, { id: "s2", kolicina: "2,5", cijena: 400 }] }; // 2000
const n2 = { id: "n2", broj: "N-2", stavke: [{ id: "s3", kolicina: 1, cijena: 1000 }] };
const avans = { id: "a1", vrsta: "avans", projektId: "p1", narudzbaId: "n1", osnovica: 2000, zbroj: 600, zaPlatiti: 600 };

test("vrijednost narudžbe (i decimalni zarez u količini)", () => {
  assert.equal(vrijednostNarudzbe(n1), 2000);
  assert.equal(jeAvans(avans), true);
  assert.equal(jeAvans({ vrsta: undefined }), false);
});

test("stanje avansa: iznos, odbijeno u običnim podlogama, preostalo, stopa po narudžbi", () => {
  const podloge = [avans, { id: "b1", projektId: "p1", zbroj: 1000, vorkasa: 300 }, { id: "b2", projektId: "p2", vorkasa: 50 }];
  const s = stanjeAvansaProjekta(podloge, "p1");
  assert.deepEqual([s.iznos, s.odbijeno, s.preostalo], [600, 300, 300]);
  assert.equal(s.stope.n1, 0.3);
  assert.equal(stanjeAvansaProjekta(podloge, "p1", { bezPodloge: "b1" }).preostalo, 600);
  assert.equal(stanjeAvansaProjekta(podloge, "p9").iznos, 0);
});

test("razmjerni odbitak samo na stavke narudžbe s avansom, najviše ostatak", () => {
  const s = stanjeAvansaProjekta([avans], "p1");
  // 500 € sa stavki n1 → 30 % = 150; stavka n2 i dodatna stavka bez veze se ne broje
  let p = prijedlogOdbitka(s, [{ kljuc: "s1", ukupno: 500 }, { kljuc: "s3", ukupno: 1000 }, { kljuc: "Transport", ukupno: 200 }], [n1, n2]);
  assert.deepEqual(p, { razmjerno: 150, ostatak: 600, osnovica: 500 });
  // isporuka cijele narudžbe → 600 (ne više od ostatka)
  p = prijedlogOdbitka(s, [{ kljuc: "s1", ukupno: 1000 }, { kljuc: "s2", ukupno: 1000 }, { kljuc: "s1", ukupno: 500 }], [n1, n2]);
  assert.equal(p.razmjerno, 600);
  // do 1 € ispod ostatka → cijeli ostatak (zaokruživanje)
  const s2 = { ...s, preostalo: 150.6 };
  assert.equal(prijedlogOdbitka(s2, [{ kljuc: "s1", ukupno: 500 }], [n1]).razmjerno, 150.6);
  // nema ostatka → 0
  assert.equal(prijedlogOdbitka({ ...s, preostalo: 0 }, [{ kljuc: "s1", ukupno: 500 }], [n1]).razmjerno, 0);
});

test("avans za sve narudžbe projekta vrijedi za svaku stavku narudžbe", () => {
  const s = stanjeAvansaProjekta([{ ...avans, narudzbaId: null, osnovica: 3000, zbroj: 300 }], "p1");
  const p = prijedlogOdbitka(s, [{ kljuc: "s1", ukupno: 1000 }, { kljuc: "s3", ukupno: 1000 }], [n1, n2]);
  assert.equal(p.razmjerno, 200);
});

test("opis stavke i zaštita od brisanja", () => {
  assert.equal(opisAvansa({ brojeviNarudzbi: "N-1", postotak: 30, osnovica: 2000, fmt: (n) => `${n} €` }), "Avans prema narudžbi br. N-1 — 30 % od 2000 € (bez PDV-a)");
  assert.equal(avansJeOdbijan([avans, { id: "b1", avansIds: ["a1"], vorkasa: 150 }], avans), true);
  assert.equal(avansJeOdbijan([avans, { id: "b1", avansIds: ["a1"], vorkasa: 0 }], avans), false);
});
