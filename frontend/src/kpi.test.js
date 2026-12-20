// KPI: pravila izračuna, ocjena prema cilju i što se ne uračunava. Izmišljeni podaci.
import test from "node:test";
import assert from "node:assert/strict";
import { procitajCilj, izracunajKpi, mjeseciZaPrikaz, pomakniMjesec, prviRok, ocjena, POKAZATELJI, CILJEVI_ZADANO, jeUslugaLasera } from "./kpi.js";

const p = (id, d = {}) => ({ id, sifra: `RN 170-9${id}`, naziv: "TEST", status: "Arhiviran", kupacId: "k1", rokPocetka: "2026-10-10", rokZavrsetka: "2026-11-20", zavrsenDatum: "2026-11-25", ...d });
const pok = (key) => POKAZATELJI.find((x) => x.key === key);
const M = "2026-11";

test("mjeseci: prijelaz godine i početak mjerenja u listopadu 2026.", () => {
  assert.equal(pomakniMjesec("2027-01", -1), "2026-12");
  assert.equal(pomakniMjesec("2026-12", 1), "2027-01");
  assert.deepEqual(mjeseciZaPrikaz("2026-12", 12), ["2026-10", "2026-11", "2026-12"]);
  assert.equal(mjeseciZaPrikaz("2027-12", 12)[0], "2027-01");
});

test("ocjena: smjer, rub i nula kao cilj", () => {
  assert.equal(ocjena(pok("rokovi"), 85, 85), "zeleno");
  assert.equal(ocjena(pok("rokovi"), 75, 85), "zuto");
  assert.equal(ocjena(pok("rokovi"), 74.9, 85), "crveno");
  assert.equal(ocjena(pok("sati"), 110, 100), "zuto");
  assert.equal(ocjena(pok("sati"), 111, 100), "crveno");
  assert.equal(ocjena(pok("reklamacije"), 0, 0), "zeleno");
  assert.equal(ocjena(pok("reklamacije"), 1, 0), "zuto");
  assert.equal(ocjena(pok("reklamacije"), 2, 0), "crveno");
  assert.equal(ocjena(pok("fakturirano"), 90000, 100000), "zuto");
  assert.equal(ocjena(pok("fakturirano"), 89999, 100000), "crveno");
  assert.equal(ocjena(pok("marza"), null, 15), null);
  assert.equal(ocjena(pok("rokovi"), 84.96, 85), "zeleno");
  assert.equal(ocjena(pok("fakturirano"), 5, null), null);
  assert.equal(CILJEVI_ZADANO.fakturirano, null);
});

test("rokovi: zadnja otpremnica kupcu naspram roka; laser i projekti bez otpremnice ne ulaze", () => {
  const projekti = [p("1"), p("2"), p("3"), p("4", { sifra: "RN 40-04-9" }), p("5", { promjeneRoka: [{ stariRok: "2026-11-10", noviRok: "2026-11-20", razlog: "Čekamo materijal" }] }), p("6", { status: "U izradi" })];
  const otpremnice = [{ projektId: "1", datum: "2026-11-05" }, { projektId: "1", datum: "2026-11-20" }, { projektId: "2", datum: "2026-11-22" }, { projektId: "2", datum: "2026-11-30", vrsta: "kooperant" }, { projektId: "4", datum: "2026-11-30" }, { projektId: "5", datum: "2026-11-18" }, { projektId: "6", datum: "2026-11-30" }, { projektId: "1", datum: "2026-12-03", vrsta: "evidencijska" }];
  const r = izracunajKpi({ projekti, otpremnice }, [M]).rokovi[M];
  assert.equal(r.cjelina, 3); assert.equal(r.dio, 2); assert.equal(r.uPrvomRoku, 1);
  assert.equal(r.stavke.find((x) => x.projektId === "2").dana, 2);
  assert.equal(r.stavke.find((x) => x.projektId === "3").uRedu, null);
  assert.ok(jeUslugaLasera({ sifra: "Rn 40-04-51" }) && !jeUslugaLasera({ sifra: "RN 140-040" }));
});

test("prvi rok: ispravak pogrešno upisanog roka nije pomak", () => {
  assert.equal(prviRok(p("1")), "2026-11-20");
  assert.equal(prviRok(p("1", { promjeneRoka: [{ stariRok: "2026-01-01", razlog: "Rok je bio pogrešno upisan" }] })), "2026-11-20");
  assert.equal(prviRok(p("1", { promjeneRoka: [{ stariRok: "2026-01-01", razlog: "Rok je bio pogrešno upisan" }, { stariRok: "2026-11-01", razlog: "Drugo" }] })), "2026-11-01");
});

test("sati i kupaonice: projekt koji je počeo prije 1.10.2026. ne ulazi, plan ispod 8 h ne ulazi", () => {
  const projekti = [p("1", { proizvodniBrojevi: [{}, {}, {}, {}] }), p("2", { rokPocetka: "2026-09-03", zavrsenDatum: "" }), p("3", { koristiNormativ: true }), p("4")];
  const radniNalozi = [{ projektId: "1", planiranoSati: 600, planiranoSatiPrvo: 60 }, { projektId: "1", planiranoSati: 40 }, { projektId: "2", planiranoSati: 10 }, { projektId: "3", planiranoSati: 5 }];
  const sati = { 1: { sati: 92, naNalozima: 90, prvi: "2026-10-12" }, 2: { sati: 500, naNalozima: 500, prvi: "2026-10-28" }, 3: { sati: 50, naNalozima: 50, prvi: "2026-10-12" } };
  const r = izracunajKpi({ projekti, radniNalozi, sati, otpremnice: [{ projektId: "2", datum: "2026-11-05" }] }, [M]);
  assert.equal(r.sati[M].vrijednost, 90);
  assert.deepEqual(r.sati[M].stavke.map((x) => x.razlog), ["", "počeo prije 1.10.2026., pa nisu svi sati u ERP-u", "nema plana sati", "nema upisanih sati"]);
  assert.equal(r.kupaonice[M].vrijednost, 23);
  assert.equal(r.kupaonice[M].stavke[1].razlog, "nema upisanih proizvodnih brojeva");
  assert.equal(r.kupaonice[M].stavke[0].planPoKupaonici, 25);
});

test("prekovremeni: udio u svim satima; bez evidencije nema vrijednosti", () => {
  assert.equal(izracunajKpi({ prekovremeni: () => ({ redovni: 950, prekovremeni: 50, osoba: 6 }) }, [M]).prekovremeni[M].vrijednost, 5);
  assert.equal(izracunajKpi({ prekovremeni: () => null }, [M]).prekovremeni[M].vrijednost, null);
});

test("reklamacije: samo reklamacije kupaca, bez poništenih", () => {
  const n = (izvor, status, datum) => ({ oznaka: "1/26", izvor, status, datum });
  const r = izracunajKpi({ nesukladnosti: [n("reklamacija kupca", "Otvorena", "2026-11-02"), n("reklamacija kupca", "Poništena", "2026-11-03"), n("radni proces", "Otvorena", "2026-11-04"), n("reklamacija kupca", "Otvorena", "2026-10-31")] }, [M]).reklamacije[M];
  assert.equal(r.vrijednost, 1);
});

test("ponude: zadnja 3 mjeseca po datumu odluke, samo odlučene", () => {
  const ponude = [{ status: "Prihvaćena", datum: "2026-06-01", datumStatusa: "2026-11-03" }, { status: "Odbijena", datum: "2026-09-01" }, { status: "Prihvaćena", datum: "2026-08-31" }, { status: "Poslana", datum: "2026-11-01" }, { status: "Revizija", datum: "2026-11-01" }, { status: "Prihvaćena", datum: "2026-12-01" }];
  const r = izracunajKpi({ ponude }, [M]).ponude[M];
  assert.equal(r.vrijednost, 50); assert.equal(r.cjelina, 2);
});

test("fakturirano: odobrenje umanjuje, zbroj po kupcu; bez računa s poslužitelja nema vrijednosti", () => {
  const racuni = [{ datum: "2026-11-02", iznosi: { neto: 1000 }, kupac: { naziv: "A" } }, { datum: "2026-11-30", iznosi: { neto: -200 }, kupac: { naziv: "A" } }, { datum: "2026-12-01", iznosi: { neto: 5 }, kupac: { naziv: "A" } }];
  const r = izracunajKpi({ racuni }, [M]).fakturirano[M];
  assert.equal(r.vrijednost, 800); assert.deepEqual(r.stavke.map((x) => [x.naziv, x.iznos, x.racuna]), [["A", 800, 2]]);
  assert.equal(izracunajKpi({}, [M]).fakturirano[M].vrijednost, null);
});

test("marža: ukupna zarada ÷ ukupno fakturirano, samo projekti s potpunim troškovima i računom", () => {
  const ids = ["1", "2", "3", "4", "5", "6", "7"];
  const projekti = ids.map((id) => p(id));
  const z = (id, d) => ({ projekt: { id }, fakturirano: 1000, materijalUpisan: true, zarada: 200, marza: 20, postoFakturirano: 100, ...d });
  const zarada = [z("1"), z("2", { fakturirano: 3000, zarada: 200, marza: 6.7, postoFakturirano: 95 }), z("3", { postoFakturirano: 94.9 }), z("4", { materijalUpisan: false }), z("6", { postoFakturirano: 190 }), z("7", { racuni: [{ datum: "2026-07-01" }, { datum: "2026-11-02" }] })];
  const sati = Object.fromEntries(ids.map((id) => [id, { sati: 10, prvi: "2026-10-12" }]));
  const r = izracunajKpi({ projekti, zarada, sati }, [M]).marza[M];
  assert.equal(r.vrijednost, 10); assert.equal(r.projekata, 2);
  assert.deepEqual(r.stavke.map((x) => x.razlog), ["", "", "fakturirano 94 %", "nema upisanog materijala", "nije fakturiran", "fakturirano 190 % upisane vrijednosti — provjeriti", "ima račun od prije 1.10.2026., pa nisu svi sati u ERP-u"]);
});

test("cilj kako ga korisnik upisuje; dvosmislen zapis se odbija", () => {
  for (const [t, v] of [["250.000", 250000], ["250 000 €", 250000], ["1.000.000,50", 1000000.5], ["250000", 250000]]) assert.equal(procitajCilj(t, "€"), v, t);
  for (const [t, v] of [["4,5", 4.5], ["1.5", 1.5], ["85 %", 85], ["0", 0]]) assert.equal(procitajCilj(t, "%"), v, t);
  for (const t of ["250,000", "0.125", "1e5", "0x10", "-5", "", "abc", undefined]) assert.equal(procitajCilj(t, "€"), null, String(t));
  assert.equal(procitajCilj("4.500", "%"), null);
});
