import test from "node:test";
import assert from "node:assert/strict";
import { mozeSeZaduziti, usporediInv, filtriraj, poStatusu, stanjeGarancije, prikazDatuma, opisZaduzenja, retciZaExcel, skupine, mjestaIzStavki } from "./strojeviAlat.js";

const zap = [{ id: "w1", ime: "Ana", prezime: "Anić" }];
const s = (inv, vrsta, status, podaci) => ({ id: `id-${inv}`, inv, vrsta, status, podaci, verzija: 1 });
const STAVKE = [
  s("10", "alat", "ispravan", { naziv: "Brusilica kutna", skupina: "Brusilice", zaduzenId: "w1" }),
  s("2", "alat", "kvar", { naziv: "Bušilica aku", skupina: "Bušilice", lokacija: "Hala 2" }),
  s("G12", "alat", "ispravan", { naziv: "Kliješta za zakovice", skupina: "Zakovice" }),
  s("G5", "alat", "rashodovan", { naziv: "Kliješta stara", skupina: "Zakovice" }),
  s("509", "alat", "vanjski_servis", { naziv: "Brusilica ravna", skupina: "Brusilice", dobavljac: "Dobavljač d.o.o." }),
];

test("prirodni poredak inventarnih brojeva", () => {
  assert.deepEqual(["G12", "509", "2", "G5-2", "10", "B107", "G5"].sort(usporediInv), ["2", "10", "509", "B107", "G5", "G5-2", "G12"]);
});

test("filtar: rashodovani se po zadanom ne vide, ali se mogu odabrati", () => {
  assert.deepEqual(filtriraj(STAVKE, {}, zap).map((x) => x.inv), ["2", "10", "509", "G12"]);
  assert.deepEqual(filtriraj(STAVKE, { status: "rashodovan" }, zap).map((x) => x.inv), ["G5"]);
  assert.equal(filtriraj(STAVKE, { status: "svi" }, zap).length, 5);
});

test("filtar: traženje po više riječi, skupina, zaduženje radnik / mjesto / nitko", () => {
  assert.deepEqual(filtriraj(STAVKE, { trazi: "brusilica dobavljač" }, zap).map((x) => x.inv), ["509"]);
  assert.deepEqual(filtriraj(STAVKE, { trazi: "anić" }, zap).map((x) => x.inv), ["10"], "traži i po imenu zaduženog radnika");
  assert.deepEqual(filtriraj(STAVKE, { skupina: "Brusilice" }, zap).map((x) => x.inv), ["10", "509"]);
  assert.deepEqual(filtriraj(STAVKE, { zaduzen: "r:w1" }, zap).map((x) => x.inv), ["10"]);
  assert.deepEqual(filtriraj(STAVKE, { zaduzen: "m:Hala 2" }, zap).map((x) => x.inv), ["2"]);
  assert.deepEqual(filtriraj(STAVKE, { zaduzen: "nitko" }, zap).map((x) => x.inv), ["509", "G12"]);
});

test("sažetak po statusu", () => {
  assert.deepEqual(poStatusu(STAVKE), { ispravan: 2, kvar: 1, interni_servis: 0, vanjski_servis: 1, rashodovan: 1 });
});

test("garancija i prikaz datuma", () => {
  assert.equal(stanjeGarancije("", "2026-12-24"), null);
  assert.deepEqual(stanjeGarancije("2026-12-20", "2026-12-24"), { istekla: true, dana: -4 });
  assert.deepEqual(stanjeGarancije("2027-01-03", "2026-12-24"), { istekla: false, dana: 10 });
  assert.equal(prikazDatuma("2024"), "2024");
  assert.equal(prikazDatuma("2026-07-28"), "28.07.2026.");
  assert.equal(prikazDatuma(""), "");
});

test("opis zaduženja, skupine i mjesta", () => {
  assert.equal(opisZaduzenja({ zaduzenId: "w1", lokacija: "Hala 1" }, zap), "Ana Anić · Hala 1");
  assert.equal(opisZaduzenja({ zaduzenId: "nema" }, zap), "nepoznat radnik");
  assert.equal(opisZaduzenja({}, zap), "");
  assert.deepEqual(skupine(STAVKE), ["Brusilice", "Bušilice", "Zakovice"]);
  assert.ok(mjestaIzStavki([s("1", "alat", "ispravan", { naziv: "X", lokacija: "Kontejner 7" })]).includes("Kontejner 7"));
});

test("zadužiti se smije samo aktivan radnik", () => {
  assert.ok(mozeSeZaduziti({ status: "Aktivan", datumOdlaska: "2026-12-31" }, "2026-12-24"), "otići će tek kasnije — još se smije");
  assert.ok(!mozeSeZaduziti({ status: "Aktivan", datumOdlaska: "2026-12-01" }, "2026-12-24"));
  assert.ok(!mozeSeZaduziti({ status: "Stanica" }, "2026-12-24"));
  assert.ok(!mozeSeZaduziti({ status: "Neaktivan" }, "2026-12-24"));
});

test("izvoz u Excel: strojevi imaju dodatne stupce", () => {
  const a = retciZaExcel([STAVKE[0]], zap, "alat");
  const st = retciZaExcel([s("1", "stroj", "ispravan", { naziv: "Savijačica", proizvodjac: "P", rokPregleda: "2027-03-01" })], zap, "stroj");
  assert.equal(a[0].length, a[1].length);
  assert.equal(st[0].length, st[1].length);
  assert.ok(st[0].includes("Rok pregleda") && !a[0].includes("Rok pregleda") && a[0].includes("Tvornički broj"), "tvornički broj i za alat");
  assert.equal(a[1][a[0].indexOf("Zadužen radnik")], "Ana Anić");
  assert.equal(st[1][st[0].indexOf("Rok pregleda")], "01.03.2027.");
});
