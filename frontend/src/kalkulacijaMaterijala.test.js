// Provjere kalkulacije materijala u ponudi. Pokretanje: `npm test` u mapi frontend. Svi podaci su izmišljeni.
import test from "node:test";
import assert from "node:assert/strict";
import {
  kljucCijeneMaterijala, zadanaCijenaMaterijala, cijenaNakonPromjene, postotakOtpada, faktorOtpada,
  prijedlogOtpadaPoTipu, prijedlogOtpadaStavke, otpadOdstupa, primijeniOtpadNaPozicije, brojStavkiSOdstupanjemOtpada,
  stavkeMaseBezCijene, prijedloziOstalihStavki, dopuniOstaluStavku,
} from "./kalkulacijaMaterijala.js";

const G = "Grupa A";
const cjenik = { pila: 30, [kljucCijeneMaterijala(G, "profil")]: 2, [kljucCijeneMaterijala(G, "lim")]: 3, [kljucCijeneMaterijala("Grupa B", "profil")]: 0 };

test("zadana cijena: upisana vrijednost, a 0 ili nepostojeća = nema zadane", () => {
  assert.equal(zadanaCijenaMaterijala(cjenik, G, "profil"), 2);
  assert.equal(zadanaCijenaMaterijala(cjenik, G, "lim"), 3);
  assert.equal(zadanaCijenaMaterijala(cjenik, "Grupa B", "profil"), null);
  assert.equal(zadanaCijenaMaterijala(cjenik, "Grupa C", "lim"), null);
  assert.equal(zadanaCijenaMaterijala(null, G, "lim"), null);
});

test("cijena nakon promjene: prazna ili zadana cijena prati novu zadanu, ručna ostaje", () => {
  const zadana = (s) => (s.vrsta === "lim" ? 3 : s.vrsta === "profil" ? 2 : null);
  assert.equal(cijenaNakonPromjene({ vrsta: "profil", cijenaKg: 0 }, { vrsta: "lim" }, zadana), 3);
  assert.equal(cijenaNakonPromjene({ vrsta: "profil", cijenaKg: 2 }, { vrsta: "lim" }, zadana), 3);
  assert.equal(cijenaNakonPromjene({ vrsta: "profil", cijenaKg: "2" }, { vrsta: "lim" }, zadana), 3);
  assert.equal(cijenaNakonPromjene({ vrsta: "profil", cijenaKg: 2.4 }, { vrsta: "lim" }, zadana), 2.4);
  assert.equal(cijenaNakonPromjene({ vrsta: "profil", cijenaKg: 2 }, { vrsta: "x" }, zadana), 2);
  assert.equal(cijenaNakonPromjene({ vrsta: "x", cijenaKg: 0 }, { vrsta: "x" }, zadana), 0);
});

test("otpad: stare stavke bez polja ne mijenjaju cijenu, negativno se ne broji", () => {
  assert.equal(postotakOtpada({}), 0);
  assert.equal(faktorOtpada({}), 1);
  assert.equal(faktorOtpada({ otpadPct: "12.5" }), 1.125);
  assert.equal(faktorOtpada({ otpadPct: -5 }), 1);
  assert.equal(faktorOtpada({ otpadPct: "abc" }), 1);
});

test("prijedlog otpada iz izračuna šipki i postotka lima", () => {
  const potreban = {
    profili: [
      { katalogId: "p1", ukupnoPotrebno: 10, ukupnoNabavljeno: 12 },
      { katalogId: "p2", ukupnoPotrebno: 7, ukupnoNabavljeno: 12 },
      { katalogId: "p3", ukupnoPotrebno: 0, ukupnoNabavljeno: 0 },
    ],
    limovi: [{ katalogId: "l1", otpadPostotak: 15 }, { katalogId: "l2", otpadPostotak: "" }],
  };
  assert.deepEqual(prijedlogOtpadaPoTipu(potreban), { p1: 20, p2: 71.4, l1: 15, l2: 0 });
  assert.deepEqual(prijedlogOtpadaPoTipu(null), {});
});

test("prijedlog stavke samo za kataloške stavke s izračunom", () => {
  const pr = { p1: 20 };
  assert.equal(prijedlogOtpadaStavke({ nacinMase: "katalog", katalogId: "p1" }, pr), 20);
  assert.equal(prijedlogOtpadaStavke({ nacinMase: "rucno", katalogId: "p1" }, pr), null);
  assert.equal(prijedlogOtpadaStavke({ nacinMase: "katalog", katalogId: "k9" }, pr), null);
  assert.equal(otpadOdstupa({ nacinMase: "katalog", katalogId: "p1", otpadPct: 20 }, pr), false);
  assert.equal(otpadOdstupa({ nacinMase: "katalog", katalogId: "p1" }, pr), true);
});

test("primjena otpada na sve stavke mijenja samo kataloške stavke s prijedlogom", () => {
  const pozicije = [{ id: "a", stavke: [
    { id: "s1", nacinMase: "katalog", katalogId: "p1", otpadPct: 3 },
    { id: "s2", nacinMase: "rucno", masaJed: 5 },
    { id: "s3", nacinMase: "katalog", katalogId: "k9" },
  ] }];
  const pr = { p1: 20 };
  assert.equal(brojStavkiSOdstupanjemOtpada(pozicije, pr), 1);
  const nove = primijeniOtpadNaPozicije(pozicije, pr);
  assert.equal(nove[0].stavke[0].otpadPct, 20);
  assert.equal(nove[0].stavke[1], pozicije[0].stavke[1]);
  assert.equal(nove[0].stavke[2], pozicije[0].stavke[2]);
  assert.equal(pozicije[0].stavke[0].otpadPct, 3);
  assert.equal(brojStavkiSOdstupanjemOtpada(nove, pr), 0);
});

test("masa bez cijene", () => {
  const pozicije = [{ id: "a", oznaka: "P1", stavke: [{ id: "s1", m: 10, cijenaKg: 0 }, { id: "s2", m: 10, cijenaKg: 1 }, { id: "s3", m: 0, cijenaKg: 0 }, { id: "s4", m: 2 }] }];
  const r = stavkeMaseBezCijene(pozicije, (s) => s.m);
  assert.deepEqual(r.map((x) => x.stavkaId), ["s1", "s4"]);
  assert.equal(r[1].redniBroj, 4);
  assert.equal(r[0].oznaka, "P1");
});

test("ostale stavke: zadnja cijena po datumu ponude, bez praznih i bez cijene", () => {
  const ponude = [
    { datum: "2026-05-01", pozicije: [{ ostaleStavke: [{ opis: "Transport", jm: "kom", cijenaJed: 100 }] }] },
    { datum: "2026-03-01", pozicije: [{ ostaleStavke: [{ opis: "transport", jm: "kom", cijenaJed: 80 }, { opis: "Statika", jm: "h", cijenaJed: 0 }] }] },
    { datum: "2026-06-01", ostaleStavke: [{ opis: "Pakiranje ", jm: "paušal", cijenaJed: "25" }, { opis: "", cijenaJed: 5 }] },
  ];
  const r = prijedloziOstalihStavki(ponude);
  assert.deepEqual(r.map((x) => [x.opis, x.cijenaJed, x.jm]), [["Pakiranje", 25, "paušal"], ["Transport", 100, "kom"]]);
  assert.deepEqual(prijedloziOstalihStavki(null), []);
});

test("dopuna ostale stavke preuzima cijenu samo kad još nije upisana", () => {
  const pr = [{ opis: "Transport", jm: "tura", cijenaJed: 100 }];
  assert.deepEqual(dopuniOstaluStavku({ opis: "", kolicina: 1, jm: "kom", cijenaJed: 0 }, "transport", pr), { opis: "transport", kolicina: 1, jm: "tura", cijenaJed: 100 });
  assert.deepEqual(dopuniOstaluStavku({ opis: "", kolicina: 1, jm: "kom", cijenaJed: 70 }, "Transport", pr), { opis: "Transport", kolicina: 1, jm: "kom", cijenaJed: 70 });
  assert.deepEqual(dopuniOstaluStavku({ opis: "x", cijenaJed: 0 }, "Nešto", pr), { opis: "Nešto", cijenaJed: 0 });
});
