import test from "node:test";
import assert from "node:assert/strict";
import { vezeTipovaNaNarudzbu, nazivTipaNaOtpremnici, redoviZaIspis, tekstTipova, rijeciNaziva, tipoviZaPrikaz } from "./naziviOtpremnice.js";

// Izmišljeni tipski projekt: podovi povezani s narudžbom (izNarudzbeId), stranice imaju varijante EG/KU koje narudžba ne razlikuje.
const narudzba = { id: "n1", stavke: [
  { id: "s-p2a", naziv: "Pod Typ 2A (900-01)", kolicina: 6 },
  { id: "s-s2a", naziv: "Stranica Typ 2A (900-01)", kolicina: 6 },
  { id: "s-s2b", naziv: "Stranica Typ 2B (900-01)", kolicina: 12 },
  { id: "s-s2bgs", naziv: "Stranica Typ 2B GS (900-01)", kolicina: 6 },
  { id: "s-s3", naziv: "Stranica Typ 3 (900-01)", kolicina: 5 },
] };
const projekt = {
  stavkePod: [{ id: "p1", oznaka: "2A", komada: 6, izNarudzbeId: "s-p2a" }],
  stavkeKomplet: [
    { id: "k1", oznaka: "2A", komada: 4 }, { id: "k2", oznaka: "2A EG", komada: 2 },
    { id: "k3", oznaka: "2B", komada: 4 }, { id: "k4", oznaka: "2B EG", komada: 2 }, { id: "k5", oznaka: "2B KU", komada: 4 }, { id: "k6", oznaka: "2B KU EG", komada: 2 },
    { id: "k7", oznaka: "2B GS", komada: 4 }, { id: "k8", oznaka: "2B GS EG", komada: 2 },
    { id: "k9", oznaka: "3", komada: 4 }, { id: "k10", oznaka: "3 KU", komada: 2 }, // "3" = isti naziv → povezan; varijanta "3 KU": zbroj 6 ≠ 5 → ne
    { id: "k11", oznaka: "X1", komada: 1 },
  ],
};

test("riječi naziva: bez Typ, zagrade i vrste", () => {
  assert.deepEqual(rijeciNaziva("Stranica Typ 2B GS (900-01)"), { vrsta: "stranica", rijeci: ["2b", "gs"] });
  assert.deepEqual(rijeciNaziva(" 2B KU EG"), { vrsta: "", rijeci: ["2b", "ku", "eg"] });
});

test("veze: izNarudzbeId, varijante na najdulji početak, samo kad se zbroj slaže", () => {
  const v = vezeTipovaNaNarudzbu(projekt, [narudzba]);
  const id = (k) => v.get(k)?.id;
  assert.equal(id("stavkePod|p1"), "s-p2a");
  assert.equal(id("stavkeKomplet|k2"), "s-s2a"); // 2A EG → Stranica 2A (4 + 2 = 6)
  assert.equal(id("stavkeKomplet|k6"), "s-s2b"); // 2B KU EG → Stranica 2B (4+2+4+2 = 12)
  assert.equal(id("stavkeKomplet|k8"), "s-s2bgs"); // 2B GS EG → 2B GS, ne 2B
  assert.equal(id("stavkeKomplet|k9"), "s-s3"); // isti naziv kao stavka narudžbe — bez provjere zbroja
  assert.equal(id("stavkeKomplet|k10"), undefined);
  assert.equal(id("stavkeKomplet|k11"), undefined);
});

test("naziv retka: iz narudžbe uz oznaku tipa; bez veze stari naziv", () => {
  const v = vezeTipovaNaNarudzbu(projekt, [narudzba]);
  assert.deepEqual(nazivTipaNaOtpremnici(v, projekt, "stavkeKomplet", "k6"), { naziv: "Stranica Typ 2B (900-01)", tip: "2B KU EG" });
  assert.deepEqual(nazivTipaNaOtpremnici(v, projekt, "stavkeKomplet", "k11"), { naziv: "Stranica — X1", tip: "X1" });
});

test("ispis: retci iste stavke narudžbe spojeni, tipovi ispod; ostali retci netaknuti", () => {
  const r = redoviZaIspis([
    { naziv: "Stranica Typ 2B (900-01)", tip: "2B", jm: "kom", kolicina: 2 },
    { naziv: "Pod Typ 2A (900-01)", tip: "2A", jm: "kom", kolicina: 1 },
    { naziv: "Stranica Typ 2B (900-01)", tip: "2B KU EG", jm: "kom", kolicina: 1, opis: "hitno" },
    { naziv: "Ostatak materijala", jm: "kom", kolicina: 1, slobodna: true },
    { naziv: "Stranica Typ 2B (900-01)", tip: "2B", jm: "kom", kolicina: 1 },
  ]);
  assert.equal(r.length, 3);
  assert.deepEqual([r[0].kolicina, r[0].tipovi, r[0].indeksi, r[0].opis], [4, ["2B", "2B KU EG"], [0, 2, 4], "hitno"]);
  assert.deepEqual([r[2].naziv, r[2].tipovi], ["Ostatak materijala", []]);
  assert.equal(tekstTipova(r[0].tipovi), "Tip / Typ: 2B, 2B KU EG");
  assert.equal(tekstTipova([]), "");
});

test("tipovi isti kao naziv iz narudžbe se ne ponavljaju", () => {
  assert.deepEqual(tipoviZaPrikaz("Pod Typ 1 GS (900-01)", ["1 GS"]), []);
  assert.deepEqual(tipoviZaPrikaz("Stranica Typ C2-W2 (900-01)", ["Stranica Typ C2-W2 (900-01)"]), []);
  assert.deepEqual(tipoviZaPrikaz("Stranica Typ 2B (900-01)", ["2B", "2B KU EG"]), ["2B", "2B KU EG"]);
  const r = redoviZaIspis([{ naziv: "Pod Typ 2A (900-01)", tip: "2A", jm: "kom", kolicina: 1 }]);
  assert.deepEqual(r[0].tipovi, []);
});
