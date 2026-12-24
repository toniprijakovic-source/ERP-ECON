import test from "node:test";
import assert from "node:assert/strict";
import { mozeSeZaduziti, usporediInv, filtriraj, poStatusu, stanjeGarancije, prikazDatuma, opisZaduzenja, retciZaExcel, skupine, mjestaIzStavki, zbrojServisa, filtrirajServise, retciServisaZaExcel, fmtSati, stanjeDokumentaZ, VRSTE_DOKUMENATA } from "./strojeviAlat.js";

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

const servisi = [
  { id: "1", opremaId: "s1", inv: "10", naziv: "Savijačica", opremaVrsta: "stroj", vrsta: "popravak", sati: 1.5, zaposlenikId: "m1", zaposlenik: "Ivo Ivić", datum: "2026-12-20", dijelovi: true, dijeloviOpis: "četkice", izvor: "kiosk" },
  { id: "2", opremaId: "s1", inv: "10", naziv: "Savijačica", opremaVrsta: "stroj", vrsta: "vanjski", sati: 0, dobavljac: "Servis d.o.o.", trosak: 250, racun: "R-15", datum: "2026-12-21", izvor: "erp", korisnik: "Ana Anić" },
  { id: "3", opremaId: "a1", inv: "G5", naziv: "Bušilica", opremaVrsta: "alat", vrsta: "odrzavanje", sati: 0.5, zaposlenikId: "m2", zaposlenik: "Pero Perić", datum: "2026-12-22", izvor: "kiosk" },
  { id: "4", opremaId: "a1", inv: "G5", naziv: "Bušilica", opremaVrsta: "alat", vrsta: "popravak", sati: 8, zaposlenikId: "m2", zaposlenik: "Pero Perić", datum: "2026-12-23", izvor: "kiosk", storno: true },
];
test("održavanje: zbroj bez storniranih, po stavci i po radniku", () => {
  const z = zbrojServisa(servisi);
  assert.equal(z.broj, 3);
  assert.equal(z.sati, 2);
  assert.equal(z.trosak, 250);
  assert.deepEqual(z.poStavci.map((x) => [x.inv, x.sati, x.trosak, x.broj]), [["10", 1.5, 250, 2], ["G5", 0.5, 0, 1]]);
  assert.deepEqual(z.poRadniku.map((x) => [x.ime, x.sati, x.broj]), [["Ivo Ivić", 1.5, 1], ["Pero Perić", 0.5, 1]]);
  assert.equal(fmtSati(1.5), "1,5");
});
test("održavanje: filtar po riječima, vrsti zahvata i vrsti stavke", () => {
  assert.deepEqual(filtrirajServise(servisi, { trazi: "četkice" }).map((s) => s.id), ["1"]);
  assert.deepEqual(filtrirajServise(servisi, { vrsta: "vanjski" }).map((s) => s.id), ["2"]);
  assert.deepEqual(filtrirajServise(servisi, { opremaVrsta: "alat", trazi: "pero" }).map((s) => s.id), ["3", "4"]);
});
test("održavanje: izvoz u Excel", () => {
  const r = retciServisaZaExcel(servisi);
  assert.equal(r.length, 5);
  assert.deepEqual(r[1].slice(0, 8), ["20.12.2026.", "10", "Savijačica", "Stroj", "Popravak", "Ivo Ivić", 1.5, "četkice"]);
  assert.equal(r[2][5], "Servis d.o.o.");
  assert.equal(r[2][10], 250);
  assert.equal(r[2][12], "ERP (Ana Anić)");
  assert.equal(r[4][13], "da");
});

test("dokumenti stavke: stanje na Z: i vrste kao na poslužitelju", () => {
  assert.equal(stanjeDokumentaZ({ zStatus: "spremljeno" }, true).tekst, "na Z:");
  assert.equal(stanjeDokumentaZ({ zStatus: "ceka" }, false).tekst, "čeka mapu na Z:");
  assert.equal(stanjeDokumentaZ({ zStatus: "ceka" }, true).tekst, "čeka spremanje na Z:");
  assert.equal(stanjeDokumentaZ({ zStatus: "greska", zGreska: "nema prava" }, true).tekst, "nije spremljeno na Z: — nema prava");
  assert.deepEqual(VRSTE_DOKUMENATA.map((v) => v.key), ["garancija", "racun_nabave", "racun_servisa", "zapisnik", "uputa", "ostalo"]);
});
