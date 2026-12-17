import test from "node:test";
import assert from "node:assert/strict";
import { brojStranica, nazivDijela, tipNaljepnice, oznakaBO, kodDijela, procitajKodDijela, adresaDijela, dijeloviPB, naljepnicePB, stanjeDijelova, prepoznajSken, znakIzTipke, jeTipkaZaBroj } from "./kupaonicaDijelovi.js";

const projekt = {
  id: "p1", sifra: "RN 199-01", naziv: "Kupac Test (500-99)", koristiNormativ: true,
  stavkePod: [{ id: "pod1", oznaka: "Pod Typ 2B (500-99)" }],
  stavkeKomplet: [{ id: "k1", oznaka: "2B KU EG" }, { id: "k2", oznaka: "Typ 3", brojStranica: 5 }],
  proizvodniBrojevi: [{ id: "pb1", broj: "301", podId: "pod1", stranicaId: "k1" }, { id: "pb2", broj: "12", podId: "pod1", stranicaId: "k2" }, { id: "pb3", broj: "7", podId: "", stranicaId: "k1" }],
  isporuke: [{ id: "i1", proizvodniBrojId: "pb1", datum: "2027-01-20" }, { id: "i2", proizvodniBrojId: "pb2", datum: "2027-01-10" }],
};

test("tip, dio i B&O oznaka", () => {
  assert.equal(tipNaljepnice("Stranica Typ 2B KU (500-80)"), "Typ 2B KU");
  assert.equal(tipNaljepnice("2A GS"), "Typ 2A GS");
  assert.equal(tipNaljepnice("Str Typ C2-KU-H13-H14-v02 (500-68)"), "Typ C2-KU-H13-H14-v02");
  assert.equal(tipNaljepnice("Stranice Typ WC1-MF (500-68)"), "Typ WC1-MF");
  assert.equal(tipNaljepnice("B3-IT "), "Typ B3-IT");
  assert.equal(tipNaljepnice("Typ B3-TK"), "Typ B3-TK");
  assert.equal(tipNaljepnice(""), "");
  assert.equal(nazivDijela("s3"), "MK-3");
  assert.equal(nazivDijela("krov"), "KROV");
  assert.equal(oznakaBO(projekt, { broj: "301" }), "500-099-301");
  assert.equal(oznakaBO(projekt, { broj: "7" }), "500-099-007");
  assert.equal(oznakaBO({ naziv: "bez koda" }, { broj: "7" }), "");
  assert.equal(oznakaBO(projekt, { broj: "H11" }), "");
  assert.equal(brojStranica({}), 4);
  assert.equal(brojStranica({ brojStranica: 5 }), 5);
});

test("kod dijela i poveznica", () => {
  const k = kodDijela("p1", "pb-ab_1", "s2");
  assert.deepEqual(procitajKodDijela(k), { projektId: "p1", pbId: "pb-ab_1", dio: "s2" });
  assert.equal(procitajKodDijela("p1~pb1~s0"), null);
  assert.equal(procitajKodDijela("p1~pb1~zid"), null);
  assert.equal(procitajKodDijela("p 1~pb1~pod"), null);
  assert.equal(adresaDijela("https://primjer.test", k), "https://primjer.test/?dio=p1~pb-ab_1~s2");
});

test("dijelovi PB-a: tip poda i tip kompleta odvojeno, 5 stranica po tipu", () => {
  assert.deepEqual(dijeloviPB(projekt, projekt.proizvodniBrojevi[0]).map((d) => `${d.tip}, ${d.naziv}`), ["Typ 2B, POD", "Typ 2B KU EG, MK-1", "Typ 2B KU EG, MK-2", "Typ 2B KU EG, MK-3", "Typ 2B KU EG, MK-4", "Typ 2B KU EG, KROV"]);
  assert.equal(dijeloviPB(projekt, projekt.proizvodniBrojevi[1]).filter((d) => d.grupa === "stranice").length, 5);
  assert.deepEqual(dijeloviPB(projekt, projekt.proizvodniBrojevi[2]).map((d) => d.dio), ["s1", "s2", "s3", "s4", "krov"]);
});

test("popis naljepnica: po datumu isporuke pa broju, odabrane grupe", () => {
  const n = naljepnicePB(projekt, ["pb1", "pb2", "pb3"], { pod: false, stranice: true, krov: true }, "https://x.test");
  assert.equal(n.length, 5 + 1 + 4 + 1 + 4 + 1);
  assert.deepEqual(n.slice(0, 2).map((x) => [x.bo, x.naziv, x.redni]), [["500-099-012", "MK-1", "1/5"], ["500-099-012", "MK-2", "2/5"]]);
  assert.equal(n[5].naziv, "KROV");
  assert.equal(n[6].bo, "500-099-301");
  assert.equal(n.at(-1).bo, "500-099-007", "PB bez datuma na kraju");
  assert.equal(n[0].qr, "https://x.test/?dio=p1~pb2~s1");
  assert.equal(n[0].rn, "RN 199-01");
});

test("stanje dijelova iz zapisa", () => {
  const z = [{ pbId: "pb1", dio: "s1", vrsta: "gotovo" }, { pbId: "pb1", dio: "s2", vrsta: "gotovo" }, { pbId: "pb1", dio: "krov", vrsta: "isporuceno", datum: "2027-01-02" }, { pbId: "pb2", dio: "pod", vrsta: "gotovo" }];
  const s = stanjeDijelova(projekt, projekt.proizvodniBrojevi[0], z);
  assert.deepEqual([s.stranicaGotovo, s.stranicaUkupno, !!s.pod, !!s.krovGotov, s.krovIsporucen?.datum, s.imaZapisa], [2, 4, false, false, "2027-01-02", true]);
  assert.equal(stanjeDijelova(projekt, projekt.proizvodniBrojevi[2], []).imaZapisa, false);
});

test("prepoznavanje skeniranog koda", () => {
  assert.deepEqual(prepoznajSken("OP:0064991140"), { vrsta: "operater", kod: "0064991140" });
  assert.deepEqual(prepoznajSken("https://erp.test/?sav=p1~OTktVlAxMEF8MS41~L1"), { vrsta: "savijanje", kod: "p1~OTktVlAxMEF8MS41~L1" });
  assert.deepEqual(prepoznajSken("https://erp.test/?dio=p1~pb1~krov"), { vrsta: "dio", kod: "p1~pb1~krov", projektId: "p1", pbId: "pb1", dio: "krov" });
  assert.equal(prepoznajSken("https://erp.test/?dio=p1~pb1~zid").vrsta, "nepoznato");
  assert.equal(prepoznajSken("https://erp.test/?mb=3700").vrsta, "maticni");
  assert.equal(prepoznajSken("nešto").vrsta, "nepoznato");
  assert.equal(prepoznajSken("   "), null);
});

test("znak iz tipke (US raspored skenera) i tipke za broj", () => {
  const tekst = [["KeyH", false], ["KeyT", false], ["Semicolon", true], ["Slash", false], ["Slash", true], ["KeyD", false], ["Equal", false], ["KeyP", false], ["Digit1", false], ["Backquote", true], ["KeyY", true], ["KeyZ", false], ["Minus", false], ["Minus", true], ["Numpad7", false]].map(([c, s]) => znakIzTipke(c, s)).join("");
  assert.equal(tekst, "ht:/?d=p1~Yz-_7");
  assert.equal(znakIzTipke("ShiftLeft", true), "");
  assert.equal(jeTipkaZaBroj("Digit5"), true);
  assert.equal(jeTipkaZaBroj("Backspace"), true);
  assert.equal(jeTipkaZaBroj("Enter"), true);
  assert.equal(jeTipkaZaBroj("KeyH"), false);
  assert.equal(jeTipkaZaBroj("Semicolon"), false);
});
