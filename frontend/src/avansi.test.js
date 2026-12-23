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

test("popust narudžbe (Nachlass): osnovica avansa i razmjerni odbitak nakon popusta", async () => {
  const { vrijednostNarudzbe, stanjeAvansaProjekta, prijedlogOdbitka, opisAvansa, zajednickiNachlass } = await import("./avansi.js");
  const n = { id: "nP", broj: "B-9", nachlass: 2, stavke: [{ id: "sp1", kolicina: 10, cijena: 1000 }] };
  assert.equal(vrijednostNarudzbe(n), 9800, "10.000 − 2 %");
  assert.equal(zajednickiNachlass([n]), 2);
  assert.equal(zajednickiNachlass([n, { stavke: [] }]), null, "različiti popusti");
  assert.equal(zajednickiNachlass([{ stavke: [] }]), 0, "bez popusta");
  const avans = { id: "av", projektId: "pP", vrsta: "avans", narudzbaId: "nP", osnovica: 9800, osnovicaBruto: 10000, zbroj: 3920 }; // 40 % od 9.800
  const stanje = stanjeAvansaProjekta([avans], "pP");
  const p = prijedlogOdbitka(stanje, [{ kljuc: "sp1", ukupno: 5000 }], [n]);
  assert.equal(p.osnovica, 5000, "bruto stavka");
  assert.equal(p.razmjerno, 1960, "pola isporuke = pola avansa");
  const cijela = prijedlogOdbitka(stanje, [{ kljuc: "sp1", ukupno: 10000 }], [n]);
  assert.equal(cijela.razmjerno, 3920, "cijela isporuka = cijeli avans");
  // avans izrađen PRIJE nego što je upisan popust (osnovica bruto, bez osnovicaBruto): i dalje se odbija cijeli avans
  const stari = stanjeAvansaProjekta([{ id: "av0", projektId: "pS", vrsta: "avans", narudzbaId: "nP", osnovica: 10000, zbroj: 4000 }], "pS");
  assert.equal(prijedlogOdbitka(stari, [{ kljuc: "sp1", ukupno: 10000 }], [n]).razmjerno, 4000);
  assert.match(opisAvansa({ brojeviNarudzbi: "B-9", postotak: 40, osnovica: 9800, nachlass: 2, fmt: (x) => `${x} €` }), /40 % od 9800 € \(nakon 2,00 % popusta\) \(bez PDV-a\)/);
  assert.match(opisAvansa({ postotak: 30, osnovica: 100, nachlass: null }), /\(nakon popusta narudžbi\)/);
});
