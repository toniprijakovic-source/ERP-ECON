import test from "node:test";
import assert from "node:assert/strict";
import { zadanoTrziste, jezikPdfPonude, trebaSpremitiNaZ, opisStanjaZ, blobUBase64, nacinAkontoNaZ, trebaKopijuPonudeUProjekt, spremitiPriIspisu, upitIzdan } from "./dokumentiZ.js";

test("HR/INO: odabrano na ponudi ima prednost, zatim država kupca, zatim zadnja ponuda istom kupcu", () => {
  assert.equal(zadanoTrziste({ trziste: "HR", kupacId: "k1" }, { drzava: "Njemačka" }, []), "HR");
  assert.equal(zadanoTrziste({ kupacId: "k1" }, { drzava: "Njemačka" }, []), "INO");
  assert.equal(zadanoTrziste({ kupacId: "k1" }, { drzava: "Hrvatska" }, []), "HR");
  const ponude = [
    { id: "a", kupacId: "k1", datum: "2026-10-01", trziste: "HR" },
    { id: "b", kupacId: "k1", datum: "2026-11-01", trziste: "INO" },
    { id: "c", kupacId: "k2", datum: "2026-11-20", trziste: "HR" },
    { id: "d", kupacId: "k1", datum: "2026-11-25" },
  ];
  assert.equal(zadanoTrziste({ id: "n", kupacId: "k1" }, {}, ponude), "INO");
  assert.equal(zadanoTrziste({ id: "n", kupacId: "k3" }, {}, ponude), "");
  assert.equal(zadanoTrziste({ id: "b", kupacId: "k1" }, {}, ponude.filter((p) => p.id !== "a")), "", "ponuda ne preuzima vlastiti stari odabir iz popisa");
});

test("jezik PDF-a: e-mail kupcu > INO njemački / HR hrvatski; laser hrvatski", () => {
  assert.equal(jezikPdfPonude({ trziste: "INO" }), "de");
  assert.equal(jezikPdfPonude({ trziste: "HR" }), "hr");
  assert.equal(jezikPdfPonude({ trziste: "INO", jezikPdf: "hr" }), "hr");
  assert.equal(jezikPdfPonude({}, true), "hr");
  assert.equal(jezikPdfPonude({ jezikPdf: "de" }, true), "de");
  assert.equal(jezikPdfPonude({ trziste: "INO", jezikPdf: "en" }), "en");
  assert.equal(jezikPdfPonude({ trziste: "INO", jezikPdf: "fr" }), "de");
});

test("kada se sprema: ponuda pri prijelazu u Poslana, narudžbenica pri izlasku iz Nacrta", () => {
  assert.equal(trebaSpremitiNaZ("ponuda", { status: "U izradi" }, { status: "Poslana" }), true);
  assert.equal(trebaSpremitiNaZ("ponuda", { status: "Poslana" }, { status: "Poslana" }), false, "ponovno spremanje iste poslane ponude");
  assert.equal(trebaSpremitiNaZ("ponudaLaser", null, { status: "Poslana" }), true, "nova ponuda odmah poslana");
  assert.equal(trebaSpremitiNaZ("ponuda", { status: "Poslana" }, { status: "Prihvaćena" }), false);
  assert.equal(trebaSpremitiNaZ("ponuda", { status: "U izradi" }, { status: "Prihvaćena" }), true, "iz U izradi ravno u Prihvaćena (PON-2026-050)");
  assert.equal(trebaSpremitiNaZ("ponudaLaser", { status: "U izradi" }, { status: "Odbijena" }), true);
  assert.equal(trebaSpremitiNaZ("ponuda", { status: "Revizija" }, { status: "Prihvaćena" }), false);
  assert.equal(trebaSpremitiNaZ("ponuda", { status: "U izradi" }, { status: "Nismo nudili" }), false, "ponuda koja nije poslana ne ide na Z:");
  assert.equal(trebaSpremitiNaZ("narudzbenica", { status: "Nacrt" }, { status: "Poslano" }), true);
  assert.equal(trebaSpremitiNaZ("narudzbenica", { status: "Nacrt" }, { status: "Primljeno" }), true);
  assert.equal(trebaSpremitiNaZ("narudzbenica", { status: "Poslano" }, { status: "Djelomično primljeno" }), false);
  assert.equal(trebaSpremitiNaZ("narudzbenica", null, { status: "Nacrt" }), false);
});

test("kada se sprema: otpremnica pri izdavanju, CMR kad je Izdan", () => {
  assert.equal(trebaSpremitiNaZ("otpremnica", null, { broj: "OTP-30-11-1/26" }), true);
  assert.equal(trebaSpremitiNaZ("otpremnica", { broj: "OTP-30-11-1/26" }, { broj: "OTP-30-11-1/26", napomena: "x" }), false, "izmjena izdane otpremnice ide ručno");
  assert.equal(trebaSpremitiNaZ("cmr", null, { status: "Izdan" }), true);
  assert.equal(trebaSpremitiNaZ("cmr", null, {}), true, "CMR bez statusa = Izdan");
  assert.equal(trebaSpremitiNaZ("cmr", { status: "Izdan" }, { status: "Izdan", upute: "x" }), false);
  assert.equal(trebaSpremitiNaZ("cmr", { status: "Izdan" }, { status: "Potpisao prijevoznik" }), false);
});

test("opis stanja", () => {
  assert.equal(opisStanjaZ(null), null);
  assert.match(opisStanjaZ({ status: "spremljeno", putanja: "Z:\\a.pdf" }).tekst, /spremljeno/);
  assert.equal(opisStanjaZ({ status: "greska", greska: "Mapa godine ne postoji", odustao: true }).greska, true);
  assert.match(opisStanjaZ({ status: "ceka", mapa: "Ponude INO", naziv: "PON-2026-040.pdf" }).naslov, /Ponude INO\\PON-2026-040\.pdf/);
});

test("PDF u base64", async () => {
  const sadrzaj = "%PDF-1.3\n" + "x".repeat(70000);
  assert.equal(await blobUBase64(new Blob([sadrzaj])), Buffer.from(sadrzaj, "latin1").toString("base64"));
  assert.equal(await blobUBase64(new Uint8Array(Buffer.from(sadrzaj, "latin1"))), Buffer.from(sadrzaj, "latin1").toString("base64"), "pdfmake vraća Uint8Array");
});

test("A-Konto u PREDUJAM: tek s brojem N/1/3; novi broj = novi, izmjena PDF-a = revizija, bez promjene ništa", () => {
  const a = { id: "av1", racunBroj: "10/1/3", datum: "2026-12-11", vrijeme: "09:15", opis: "Vorauszahlung", osnovica: 100000, postotak: 25, iznos: 25000, rucno: false, napomena: "" };
  assert.equal(nacinAkontoNaZ(null, { ...a, racunBroj: "" }), null, "nacrt bez broja");
  assert.equal(nacinAkontoNaZ(null, { ...a, racunBroj: "9/1/8" }), null, "nije avansni broj");
  assert.equal(nacinAkontoNaZ(null, a), "novi", "novi avans s brojem");
  assert.equal(nacinAkontoNaZ({ ...a, racunBroj: "" }, a), "novi", "nacrt dobio broj");
  assert.equal(nacinAkontoNaZ({ ...a, racunBroj: "11/1/3" }, a), "novi", "promijenjen broj");
  assert.equal(nacinAkontoNaZ({ ...a, racunBroj: "10-1-3" }, a), null, "isti broj drukčije napisan, ništa promijenjeno");
  assert.equal(nacinAkontoNaZ(a, { ...a, iznos: 26000 }), "revizija", "promijenjen iznos");
  assert.equal(nacinAkontoNaZ(a, { ...a, vrijeme: "10:00" }), "revizija", "promijenjeno vrijeme");
  assert.equal(nacinAkontoNaZ(a, { ...a }), null, "bez promjene");
});
test("kada se sprema: narudžba za transport pri prijelazu u Poslano, upit materijala kad ručno izađe iz Priprema bez slanja e-mailom", () => {
  assert.equal(trebaSpremitiNaZ("narudzbaTransport", { status: "Nacrt" }, { status: "Poslano" }), true);
  assert.equal(trebaSpremitiNaZ("narudzbaTransport", null, { status: "Poslano" }), true, "nova odmah poslana");
  assert.equal(trebaSpremitiNaZ("narudzbaTransport", null, { status: "Nacrt" }), false);
  assert.equal(trebaSpremitiNaZ("narudzbaTransport", { status: "Nacrt" }, { status: "Prevezeno" }), true, "iz nacrta ravno prevezena — očito poslana");
  assert.equal(trebaSpremitiNaZ("narudzbaTransport", { status: "Poslano" }, { status: "Prevezeno" }), false);
  assert.equal(trebaSpremitiNaZ("upit", { status: "Priprema" }, { status: "Zatvoreno" }), true);
  assert.equal(trebaSpremitiNaZ("upit", { status: "Priprema" }, { status: "Poslan", poslano: [{ dobavljacId: "d1" }] }), false, "poslan e-mailom — već je na Z:");
  assert.equal(trebaSpremitiNaZ("upit", { status: "Poslan" }, { status: "Zatvoreno" }), false);
  assert.equal(trebaSpremitiNaZ("upit", null, { status: "Priprema" }), false);
  assert.equal(trebaSpremitiNaZ("upit", {}, { status: "Zaprimanje ponuda" }), true, "upit bez statusa = Priprema");
});

test("kopija ponude u mapu projekta: kad dobije projekt ili postane Prihvaćena s projektom", () => {
  assert.equal(trebaKopijuPonudeUProjekt({ status: "Prihvaćena", projektId: null }, { status: "Prihvaćena", projektId: "p1" }), true, "novi projekt iz ponude / pridružena postojećem");
  assert.equal(trebaKopijuPonudeUProjekt({ status: "Poslana", projektId: "p1" }, { status: "Prihvaćena", projektId: "p1" }), true, "prihvaćena, projekt već upisan");
  assert.equal(trebaKopijuPonudeUProjekt({ status: "Prihvaćena", projektId: "p1" }, { status: "Prihvaćena", projektId: "p1", napomena: "x" }), false, "ponovno spremanje");
  assert.equal(trebaKopijuPonudeUProjekt({ status: "Poslana" }, { status: "Prihvaćena" }), false, "bez projekta nema kopije");
  assert.equal(trebaKopijuPonudeUProjekt(null, { status: "Poslana", projektId: "p1" }), true);
  assert.equal(trebaKopijuPonudeUProjekt({ projektId: "p1" }, { projektId: "p2", status: "Prihvaćena" }), true, "promijenjen projekt");
});

test("spremanje pri ispisu: samo kad je stanje učitano i za dokument nema nijednog zapisa", () => {
  assert.equal(spremitiPriIspisu(null, "a"), false, "stanje nije učitano");
  assert.equal(spremitiPriIspisu({}, "a"), true);
  assert.equal(spremitiPriIspisu({ a: { status: "ceka" } }, "a"), false);
  assert.equal(spremitiPriIspisu({ a: { status: "greska" } }, "a"), false, "greška se rješava gumbom, ne ispisom");
  assert.equal(spremitiPriIspisu({ b: { status: "spremljeno" } }, "a"), true);
  assert.equal(spremitiPriIspisu({}, ""), false, "dokument bez id-a (nije spremljen)");
});

test("upit je izdan kad je poslan, ima narudžbu za transport ili je izašao iz Priprema — inače ispis ne sprema nacrt na Z:", () => {
  assert.equal(upitIzdan(null), false);
  assert.equal(upitIzdan({ status: "Priprema", poslano: [] }), false);
  assert.equal(upitIzdan({}), false, "bez statusa = Priprema");
  assert.equal(upitIzdan({ status: "Priprema", poslano: [{ dobavljacId: "d1" }] }), true);
  assert.equal(upitIzdan({ status: "Zaprimanje ponuda" }), true);
  assert.equal(upitIzdan({ status: "Priprema", narudzbaId: "tn-1" }), true, "upit za transport iz kojeg je kreirana narudžba");
});
