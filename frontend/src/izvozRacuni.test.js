// Test: Financije → Fakture-IZVOZ (izvozRacuni.js, obracunSituacija.js → zahlungsspezifikacija, pdfRechnungIzvoz.js).
// Zahlungsspezifikation se provjerava na brojevima dosadašnjeg Word računa 138/1/8 (ugovor 362.000, avans 50 %, računi 83/1/8 i 132/1/8,
// Abrechnung III 407.462 → Rest zu Zahlen 82.461,00); ostali podaci su izmišljeni.
import test from "node:test";
import assert from "node:assert/strict";
import * as IZ from "./izvozRacuni.js";
import { zahlungsspezifikacija, odbitakAvansa } from "./obracunSituacija.js";
import { definicijaPdfRechnunga, nazivPdfRechnunga } from "./pdfRechnungIzvoz.js";

const tekstovi = (o) => { const out = []; const obidi = (x) => { if (x == null) return; if (typeof x === "string") out.push(x); else if (Array.isArray(x)) x.forEach(obidi); else if (typeof x === "object") Object.values(x).forEach(obidi); }; obidi(o); return out; };

// Obračun kao RN 170-298 (iznosi s Word računa 138/1/8).
const obracun298 = () => ({
  ugovorenaVrijednost: 362000,
  zaglavlje: [{ oznaka: "BV:", tekst: "Musterstraße 1" }, { oznaka: "Leistung:", tekst: "Balkone" }],
  grupe: [{ id: "g1", naziv: "Hauptauftrag", vrsta: "ugovor", stavke: [{ id: "s1", tip: "stavka", pozicija: "1.", opis: "Balkon", jm: "psch", cijena: 407462, kolicina: 1 }] }],
  vorauszahlungen: [{ id: "av1", rb: 1, datum: "2026-07-24", osnovica: 362000, postotak: 50, iznos: 181000, racunBroj: "8/1/3" }],
  listovi: [
    { id: "l1", rb: 1, datum: "2026-09-04", status: "fakturirano", racunBroj: "83/1/8", racunDatum: "2026-09-11", racunIznos: 91450, snimka: { grupe: [], ukupno: 91450, prethodno: 0, iznos: 91450 } },
    { id: "l2", rb: 2, datum: "2026-11-28", status: "fakturirano", racunBroj: "132/1/8", racunDatum: "2026-12-03", racunIznos: 196552, snimka: { grupe: [], ukupno: 288002, prethodno: 91450, iznos: 196552 } },
    { id: "l3", rb: 3, datum: "2026-12-09", status: "potvrdjeno", potvrdio: "Hr. Muster", datumPotvrde: "2026-12-11", redovi: { s1: [{ kolicina: 1, posto: 100 }] } },
  ],
});

test("Zahlungsspezifikation = Word račun 138/1/8 (Rest zu Zahlen 82.461,00)", () => {
  const o = obracun298();
  const z = zahlungsspezifikacija(o, o.listovi[2], 119460);
  assert.equal(z.postotak, 50);
  assert.equal(z.kumulativ, 407462);
  assert.equal(z.odbijenoUkupno, 181000);
  assert.equal(z.neto, 226462);
  assert.equal(z.A, 407462);
  assert.deepEqual(z.aconto, [{ broj: "8/1/3", datum: "2026-07-24", iznos: 181000, oznaka: "R1" }]);
  assert.deepEqual(z.racuni.map((r) => [r.oznaka, r.broj, r.iznos]), [["R2", "83/1/8", 45725], ["R3", "132/1/8", 98276]]);
  assert.equal(z.B, 325001);
  assert.equal(z.rest, 82461);
  assert.equal(z.zaPlatiti, 82461, "Rest zu Zahlen = za platiti po ovom računu");
  assert.equal(odbitakAvansa(o, { ...o.listovi[2], status: "fakturirano", racunIznos: 119460, snimka: { ukupno: 407462, prethodno: 288002, iznos: 119460, grupe: [] } }).zaPlatiti, 82461);
});

test("Zahlungsspezifikation: Schlussrechnung odbija sav preostali avans; bez avansa i prijašnjih računa nema druge stranice", () => {
  const o = obracun298();
  o.listovi[2].konacni = true;
  const z = zahlungsspezifikacija(o, o.listovi[2], 50000);
  // kumulativ 338.002, odbijeno ukupno = cijeli avans 181.000 (ne razmjerno 169.001)
  assert.equal(z.odbijenoUkupno, 181000);
  assert.equal(z.rest, z.zaPlatiti);
  assert.equal(z.zaPlatiti, 50000 - (181000 - 144001));
  const bez = { grupe: [], listovi: [{ id: "a", rb: 1, status: "potvrdjeno" }] };
  assert.equal(zahlungsspezifikacija(bez, bez.listovi[0], 1000), null);
});

test("kupac iz inozemstva, Zahlungsziel po kupcu, Erstellt", () => {
  assert.ok(IZ.jeInozemniKupac({ drzava: "Njemačka" }) && !IZ.jeInozemniKupac({ drzava: "Hrvatska" }) && !IZ.jeInozemniKupac({ drzava: "" }) && !IZ.jeInozemniKupac(null));
  assert.equal(IZ.zahlungsziel("2026-12-14", { zahlungszielDana: 14 }), "2026-12-28");
  assert.equal(IZ.zahlungsziel("2026-12-20", { zahlungszielDana: 30 }), "2027-01-19");
  assert.equal(IZ.zahlungsziel("2026-12-14", {}), "2026-12-28", "prazno = 14 dana");
  assert.equal(IZ.zahlungsziel("2026-12-14", { zahlungszielDana: "" }), "2026-12-28");
  assert.equal(IZ.erstellt("Ivana Šarić Novak", new Date(2026, 11, 14, 8, 42)), "IŠN/08:42");
});

test("kandidati: potvrđeni list i podloga inozemnog kupca; hrvatski kupac, stare podloge i izrađeni Rechnung se ne nude", () => {
  const projekti = [{ id: "p1", sifra: "RN 170-298", kupacId: "k-de" }, { id: "p2", sifra: "RN 170-400", kupacId: "k-de" }, { id: "p3", sifra: "RN 60-1", kupacId: "k-hr" }];
  const kupci = [{ id: "k-de", naziv: "Kupac GmbH", drzava: "Njemačka" }, { id: "k-hr", naziv: "Kupac d.o.o.", drzava: "Hrvatska" }];
  const podloge = [
    { id: "pd1", broj: "PZF-1", projektId: "p2", datum: "2026-12-16", zbroj: 1000, zaPlatiti: 1000 },
    { id: "pd2", broj: "PZF-2", projektId: "p2", datum: "2026-11-10", zbroj: 500 },
    { id: "pd3", broj: "PZF-3", projektId: "p3", datum: "2026-12-16", zbroj: 700 },
    { id: "pd4", broj: "PZF-4", projektId: "p2", datum: "2026-12-17", zbroj: 900 },
  ];
  const k = IZ.kandidati({ obracuni: [{ projektId: "p1", podaci: obracun298() }], projekti, kupci, podloge, narudzbe: [], racuniIzvoza: [{ vrsta: "podloga", izvorId: "pd4" }] });
  assert.deepEqual(k.map((x) => x.kljuc).sort(), ["obracun:l3", "podloga:pd1"]);
  assert.equal(k.find((x) => x.vrsta === "obracun").iznos, 119460);
  assert.match(k.find((x) => x.vrsta === "obracun").opis, /^3\. Abschlagsrechnung/);
  const sve = IZ.kandidati({ obracuni: [], projekti, kupci, podloge, narudzbe: [], racuniIzvoza: [], sStarijima: true });
  assert.deepEqual(sve.map((x) => x.kljuc).sort(), ["podloga:pd1", "podloga:pd2", "podloga:pd4"]);
});

test("račun iz Konplasta: po RN-u i iznosu, bez već iskorištenih brojeva", () => {
  const konplast = [{ broj: "138/1/8", datum: "2026-12-14", neto: 119460, rn: ["170-298"] }, { broj: "132/1/8", datum: "2026-12-03", neto: 196552, rn: ["170-298"] }, { broj: "140/1/8", datum: "2026-12-15", neto: 119460, rn: ["170-300"] }];
  const p = { sifra: "RN 170-298" };
  assert.deepEqual(IZ.konplastZaProjekt(konplast, p, 119460).map((r) => [r.broj, r.odgovara]), [["138/1/8", true], ["132/1/8", false]]);
  assert.equal(IZ.predloziKonplast(konplast, p, 119460, [])?.broj, "138/1/8");
  assert.equal(IZ.predloziKonplast(konplast, p, 119460, [{ broj: "138/1/8" }]), null);
});

test("otpremnice uz Rechnung i podaci o isporuci (CMR pa otpremnica, kg iz CMR-a, LKW, Fahrer, Lieferdaten)", () => {
  const o = obracun298();
  const otpremnice = [
    { id: "o0", broj: "OTP-20-11-1/26", projektId: "p1", datum: "2026-11-20" },
    { id: "o1", broj: "OTP-30-11-2/26", projektId: "p1", datum: "2026-11-30" },
    { id: "o2", broj: "OTP-01-12-1/26", projektId: "p1", datum: "2026-12-01" },
    { id: "o3", broj: "OTP-03-12-1/26", projektId: "p1", datum: "2026-12-03" },
    { id: "o4", broj: "OTP-10-12-1/26", projektId: "p1", datum: "2026-12-10" },
    { id: "ok", broj: "OTP-02-12-9/26", projektId: "p1", datum: "2026-12-02", vrsta: "kooperant" },
  ];
  const racuniIzvoza = [{ projektId: "p1", podaci: { dokumenti: [{ oznaka: "OTP-03-12-1-26" }] } }];
  const prijedlog = IZ.predlozeneOtpremnice({ vrsta: "obracun", projekt: { id: "p1" }, obracun: o, list: o.listovi[2], otpremnice, racuniIzvoza });
  assert.deepEqual(prijedlog, ["o1", "o2"], "od datuma lista II (28.11.) do lista III (9.12.), bez kooperanta i već priloženih");
  const cmr = [
    { id: "c1", broj: "CMR-30-11-1/26", datum: "2026-11-30", otpremniceIds: ["o1"], registracija: "VŽ919SP/VŽ219SP", prijevoznikId: "d1", brutoTezina: "4800", uvjetIsporuke: "DAP: D-10315 Berlin" },
    { id: "c2", broj: "CMR-01-12-1/26", datum: "2026-12-01", otpremniceIds: ["o2"], registracija: "VŽ526OH/VŽ739UF", prijevoznikTekst: "TRANSPORTI TEST\nUlica 1", brutoTezina: "4800" },
  ];
  const isp = IZ.isporukaRechnunga({ odabrane: ["o2", "o1"], otpremnice, cmr, dobavljaci: [{ id: "d1", naziv: "SM TEST" }], projekt: { mjestoIsporuke: "Baustelle\nD-10315 Berlin" } });
  assert.deepEqual(isp.dokumenti.map((d) => d.oznaka), ["CMR-30-11-1-26", "OTP-30-11-2-26", "CMR-01-12-1-26", "OTP-01-12-1-26"]);
  assert.equal(isp.brutto, "9.600 kg");
  assert.equal(isp.lkw, "VŽ919SP/VŽ219SP, VŽ526OH/VŽ739UF");
  assert.equal(isp.fahrer, "SM TEST, TRANSPORTI TEST");
  assert.equal(isp.lieferdaten, "30.11.2026, 01.12.2026");
  assert.equal(isp.lieferparitaet, "DAP: D-10315 Berlin");
  assert.equal(isp.lieferdatum, "2026-12-01");
  const bezCmr = IZ.isporukaRechnunga({ odabrane: ["o4"], otpremnice, cmr, projekt: { mjestoIsporuke: "Baustelle\nD-10315 Berlin" }, tezina: () => 1234.4 });
  assert.equal(bezCmr.brutto, "1.234 kg");
  assert.equal(bezCmr.lieferparitaet, "DAP: D-10315 Berlin");
  assert.deepEqual(bezCmr.dokumenti.map((d) => d.vrsta), ["OTP"]);
});

test("PDF Rechnunga: str. 1 kao Word (broj, Abschlag, zaglavlje, stavka, zbrojevi, § 13b, isporuka) i str. 2 Zahlungsspezifikation", async () => {
  const o = obracun298();
  const p = {
    broj: "138/1/8", datum: "2026-12-14", lieferdatum: "2026-12-09", zahlungsziel: "2026-12-28", erstellt: "IŠN/08:42", durch: "Ivana Šarić Novak", naslov: "3. Abschlagsrechnung",
    kupac: { naziv: "Kupac GmbH & Co. KG", adresa: "Musterstraße 37\n13086 Berlin\nDeutschland", vatId: "DE000000000" }, zaglavlje: o.zaglavlje, sifra: "RN 170-298",
    stavke: [{ pozicija: 1, opis: "Balkon nach Abrechnungsblatt", jm: "Kpl", kolicina: 1, cijena: 407462, iznos: 407462 }], zbroj: { summeNetto: 407462, bisJetzt: 288002, endbetrag: 119460 },
    porez: "13b", isporuka: { lieferparitaet: "DAP: D-10315 Berlin", brutto: "28.800 kg", lkw: "VŽ919SP", fahrer: "SM TEST", lieferdaten: "30.11.2026" },
    zahlung: zahlungsspezifikacija(o, o.listovi[2], 119460), opisZahlung: "Balkon", tvrtka: { naziv: "ECON d.o.o.", adresa: "Testna 1, 40000 Grad", uprava: "Direktor Test" },
  };
  const dd = definicijaPdfRechnunga(p);
  const t = tekstovi(dd.content);
  for (const x of ["Rechnungs-Nr:", "138/1/8", "(3. Abschlagsrechnung)", "Balkon nach Abrechnungsblatt", "407.462,00", "288.002,00", "119.460,00", "Steuerschuldnerschaft des Leistungsempfängers gemäß § 13b UStG", "DAP: D-10315 Berlin", "28.800 kg", "ZAHLUNGSSPEZIFIKATION", "Nr. 132/1/8 vom 03.12.2026", "82.461,00 €", "325.001,00 €", "50%"]) assert.ok(t.includes(x), `nema "${x}"`);
  assert.ok(tekstovi(dd.footer(1, 2)).some((x) => x.includes("Durch: Ivana Šarić Novak")));
  assert.equal(nazivPdfRechnunga("138/1/8"), "Rechnung Nr. 138-1-8.pdf");
  // Schlussrechnung i nacrt
  const s = tekstovi(definicijaPdfRechnunga({ ...p, schluss: true, broj: "", porez: "lieferung", zahlung: null }).content);
  assert.ok(s.includes("Schlussrechnung-Nr:") && s.includes("— (Entwurf)") && !s.includes("(3. Abschlagsrechnung)") && !s.includes("ZAHLUNGSSPEZIFIKATION") && s.includes("Steuerfreie innergemeinschaftliche Lieferung;"));
  const modul = await import("pdfmake/build/pdfmake.js"); const pdfMake = modul.default || modul; const vfs = (await import("pdfmake/build/vfs_fonts.js")).default;
  if (pdfMake.addVirtualFileSystem) pdfMake.addVirtualFileSystem(vfs); else pdfMake.vfs = vfs;
  const buf = Buffer.from(await pdfMake.createPdf(dd).getBuffer());
  assert.equal(buf.slice(0, 5).toString(), "%PDF-");
  assert.ok(buf.length > 8000, `PDF je premalen: ${buf.length}`);
});

test("Rechnung iz podloge s popustom narudžbe: Zwischensumme i redak Nachlass prije Summe Netto", () => {
  const p = { broj: "1/1/9", datum: "2027-01-10", kupac: { naziv: "Muster GmbH" }, stavke: [{ pozicija: "1", opis: "Treppe", jm: "psch", kolicina: 1, cijena: 10000, iznos: 10000 }],
    zbroj: { summeNetto: 9800, endbetrag: 9800, nachlass: { prije: 10000, iznos: 200, natpis: "abzgl. 2,00 % Nachlass" } }, porez: "13b", tvrtka: {} };
  const s = tekstovi(definicijaPdfRechnunga(p).content);
  const i = s.indexOf("Zwischensumme"), j = s.indexOf("abzgl. 2,00 % Nachlass"), k = s.indexOf("Summe Netto");
  assert.ok(i >= 0 && j > i && k > j, "redoslijed Zwischensumme → Nachlass → Summe Netto");
  const bez = tekstovi(definicijaPdfRechnunga({ ...p, zbroj: { summeNetto: 10000, endbetrag: 10000 } }).content);
  assert.ok(!bez.includes("Zwischensumme"), "bez popusta nema Zwischensumme");
});
