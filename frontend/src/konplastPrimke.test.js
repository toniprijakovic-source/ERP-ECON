import test from "node:test";
import assert from "node:assert/strict";
import { ulaziPrimka, materijalZaZaradu, procjenaZaZaradu, primkeSProjektom, predloziIzPrimki, razlikeOdPrimki } from "./konplastPrimke.js";

const projekti = [{ id: "p1", sifra: "RN 170-900" }, { id: "p2", sifra: "RN 180-68" }, { id: "p3", sifra: "RN 170-901" }];
const G = "2026-12-02";
const primka = (broj, rn, iznos, datumDokumenta, statusRacuna = "", stavke = []) => ({ broj, rn, iznos, datumDokumenta, datum: datumDokumenta, statusRacuna, stavke });

test("primka ulazi samo za neovjeren račun prije granice", () => {
  assert.equal(ulaziPrimka(primka("1", "170-900", 10, "2026-11-30"), G).ulazi, true);
  assert.equal(ulaziPrimka(primka("1", "170-900", 10, "2026-11-30", "Ovjeren"), G).ulazi, false);
  assert.match(ulaziPrimka(primka("1", "170-900", 10, "2026-12-02"), G).razlog, /nakon početka ovjere/);
  assert.equal(ulaziPrimka(primka("1", "170-900", 10, "2026-12-05", "Čeka ovjeru"), "").ulazi, true, "bez granice (ovjera nije počela) sve neovjereno ulazi");
});

test("materijal: primke + izdatnice; izdatnice prije granice ne broje se za projekt s primkama", () => {
  const m = materijalZaZaradu({
    projekti, granica: G,
    primke: [
      primka("2026/1", "170-900", 1000, "2026-10-01"),
      primka("2026/2", "170-900", 500, "2026-11-20", "Ovjeren"), // trošak iz ERP raspodjele
      primka("2026/3", "170-900", 300, "2026-12-03"), // nakon granice — ERP izdatnice/ovjera
      primka("2026/4", "999-1", 70, "2026-10-01"), // RN nije u ERP-u
    ],
    izdatnice: [
      { projektId: "p1", datum: "2026-11-25", iznos: 900 }, // isti materijal kao primka → ne broji se
      { projektId: "p1", datum: "2026-12-05", iznos: 200 },
      { projektId: "p3", datum: "2026-11-25", iznos: 400 }, // projekt bez primki → broji se
    ],
  });
  const p1 = m.poProjektu.get("p1");
  assert.deepEqual([p1.primke, p1.izdatnice, p1.izdatniceZanemarene, p1.ukupno, p1.koristiPrimke], [1000, 200, 900, 1200, true]);
  assert.equal(p1.popisPrimki.length, 3);
  assert.equal(p1.popisPrimki.find((p) => p.broj === "2026/2").ulazi, false);
  assert.deepEqual([m.poProjektu.get("p3").ukupno, m.poProjektu.get("p3").koristiPrimke], [400, false]);
  assert.deepEqual(m.bezProjekta, { broj: 1, iznos: 70 });
});

test("procjena ovjerenog računa: 0 za namjensku izdatnicu prije granice kod projekta s primkama", () => {
  const izdatnice = [
    { projektId: "p1", datum: "2026-11-25", iznos: 900, izvor: "zaprimanje", narudzbenicaId: "n1" },
    { projektId: "p1", datum: "2026-12-05", iznos: 100, izvor: "zaprimanje", narudzbenicaId: "n2" },
    { projektId: "p3", datum: "2026-11-25", iznos: 400, izvor: "zaprimanje", narudzbenicaId: "n3" },
  ];
  const materijal = materijalZaZaradu({ projekti, granica: G, primke: [primka("2026/1", "170-900", 1000, "2026-10-01")], izdatnice });
  const p = procjenaZaZaradu(() => 77, { materijal, izdatnice, granica: G });
  assert.equal(p({ tip: "nar", narudzbenicaId: "n1" }, "p1"), 0, "izdatnica prije granice se ne broji → ni procjena");
  assert.equal(p({ tip: "nar", narudzbenicaId: "n2" }, "p1"), 77, "izdatnica nakon granice se broji → procjena ostaje");
  assert.equal(p({ tip: "nar", narudzbenicaId: "n3" }, "p3"), 77, "projekt bez primki → procjena ostaje");
  assert.equal(p({ tip: "transport", transportId: "t1" }, "p1"), 77);
});

const racun = { stavke: [{ rb: 1, naziv: "Cijev fi 101,6x6,3", kolicina: 91.5, iznos: 146.4 }, { rb: 2, naziv: "Pocinčani lim 1,50x1250x2500", kolicina: 100, iznos: 100 }, { rb: 3, naziv: "Prijevoz", kolicina: 1, iznos: 50 }] };

test("prijedlog iz primke: jedan projekt → sve stavke bez dijelova", () => {
  const { raspodjela, predlozeno } = predloziIzPrimki(racun, [primka("2026/176", "170-900", 296.4, "2026-11-28")], projekti, [{ rb: 3, veza: null, dijelovi: [{ odrediste: "opci", opciId: "o1", kolicina: 1 }] }]);
  assert.equal(predlozeno, 2);
  assert.deepEqual(raspodjela.map((x) => x.dijelovi[0].projektId || x.dijelovi[0].opciId), ["p1", "p1", "o1"], "postojeći dio se ne dira");
  assert.equal(raspodjela[0].dijelovi[0].kolicina, 91.5);
});

test("prijedlog iz primke: više projekata → po količini/iznosu stavke", () => {
  const primke = [
    primka("2026/176", "170-900", 146.4, "2026-11-28", "", [{ naziv: "BŠ cijev fi 101,6x6,3", kolicina: 91.5, jm: "kg", iznos: 146.4 }]),
    primka("2026/177", "180-68", 100, "2026-11-28", "", [{ naziv: "Poc lim 1.50x1250x2500", kolicina: 100, jm: "kg", iznos: 100 }]),
  ];
  const { raspodjela, predlozeno } = predloziIzPrimki(racun, primke, projekti);
  assert.equal(predlozeno, 2);
  assert.deepEqual(raspodjela.map((x) => x.dijelovi[0]?.projektId || ""), ["p1", "p2", ""], "prijevoz bez para na primci ostaje prazan");
});

test("prijedlog: jedna primka na projekt, druga na RN kojeg nema za raspodjelu → samo njezina stavka", () => {
  const primke = [
    primka("2026/304", "170-900", 146.4, "2026-07-27", "", [{ naziv: "Cijev fi 101,6x6,3", kolicina: 91.5, jm: "kg", iznos: 146.4 }]),
    primka("2026/305", "180-62", 100, "2026-07-27", "", [{ naziv: "Poc lim 1.50x1250x2500", kolicina: 100, jm: "kg", iznos: 100 }]), // arhiviran → nije u popisu
  ];
  const { raspodjela, predlozeno } = predloziIzPrimki(racun, primke, projekti.filter((p) => p.id !== "p2"));
  assert.equal(predlozeno, 1);
  assert.deepEqual(raspodjela.map((x) => x.dijelovi[0]?.projektId || ""), ["p1", "", ""]);
});

test("prijedlog: primka s RN-om koji nije u ERP-u ne predlaže ništa", () => {
  const { predlozeno } = predloziIzPrimki(racun, [primka("2026/9", "999-1", 10, "2026-11-28")], projekti);
  assert.equal(predlozeno, 0);
  assert.equal(primkeSProjektom([primka("2026/9", "999-1", 10, "x")], projekti)[0].projekt, null);
});

test("upozorenje kad raspodjela ide drugamo od primke", () => {
  const primke = [primka("2026/176", "170-900", 146.4, "2026-11-28")];
  assert.deepEqual(razlikeOdPrimki([{ rb: 1, dijelovi: [{ odrediste: "projekt", projektId: "p1" }] }], primke, projekti), []);
  const r = razlikeOdPrimki([{ rb: 1, dijelovi: [{ odrediste: "projekt", projektId: "p3" }] }], primke, projekti);
  assert.equal(r.length, 1);
  assert.match(r[0], /RN 170-901.*primka je na RN 170-900/);
  assert.match(razlikeOdPrimki([{ rb: 1, dijelovi: [{ odrediste: "skladiste" }] }], primke, projekti)[0], /ne ide ni na jedan projekt/);
  assert.deepEqual(razlikeOdPrimki([{ rb: 1, dijelovi: [] }], [], projekti), []);
});
