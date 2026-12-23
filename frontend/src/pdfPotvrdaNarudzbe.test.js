// Test PDF-a potvrde narudžbe (Auftragsbestätigung): isti sadržaj kao ispis u aplikaciji (zaglavlje, kupac, naslov s brojem, BV/Bestell-Nummer/
// Lieferanschrift, pozdrav, stavke s Menge/EP/GP, Gesamtsumme, voditelj, Anmerkungen, potpis, podnožje), stvarna izrada PDF-a. Izmišljeni podaci.
import test from "node:test";
import assert from "node:assert/strict";
import { podaciPotvrdeNarudzbe, definicijaPdfPotvrdeNarudzbe } from "./pdfPotvrdaNarudzbe.js";

const tekstovi = (o) => { const out = []; const obidi = (x) => { if (x == null) return; if (typeof x === "string") out.push(x); else if (Array.isArray(x)) x.forEach(obidi); else if (typeof x === "object") Object.values(x).forEach(obidi); }; obidi(o); return out.join(" | "); };
const fmtIznos = (n) => `${(Math.round((Number(n) || 0) * 100) / 100).toFixed(2).replace(".", ",")} €`;
const zaposlenici = [
  { id: "z1", ime: "Ivo", prezime: "Probni", telefon: "+385 91 000 0001", email: "ivo.probni@primjer.hr" },
  { id: "z2", ime: "Ana", prezime: "Testna", telefon: "+385 91 000 0002", email: "ana.testna@primjer.hr" },
];
const tvrtka = { naziv: "Test d.o.o.", djelatnost: "Metalne konstrukcije", adresa: "Ulica 1, 40000 Grad", telefon: "+385 40 000 000", email: "info@primjer.hr", podruznica: "Zweigstelle Musterstadt:\nTest d.o.o.\nmuster@primjer.hr", web: "www.primjer.hr", oib: "12345678901", mb: "0000000", vatId: "HR12345678901", ziroRacun: "Banka", iban: "HR0000000000000000000", swift: "TESTHR2X", sud: "Trgovačkom sudu u Gradu", mbs: "000000000", temeljniKapital: "2.654,46 €", uprava: "Test Direktor" };
const narudzba = {
  id: "nar1", broj: "4500-0001",
  stavke: [
    { id: "s1", naziv: "Balkongeländer Typ A", opis: "S235JR, feuerverzinkt", jm: "kom", kolicina: "12", cijena: 450 },
    { id: "s2", naziv: "Treppe", jm: "kg", kolicina: "1250,5", cijena: 4.2 },
  ],
};
const potvrda = { broj: "026-07-AB", datum: "2026-12-17", kontakt: "Max Mustermann", titula: "herr", kontakt2: "Hr. Erik Beispiel", bv: "Musterweg 7, Musterstadt", projektNr: "4500-0001", lieferanschrift: "Baustelle Musterweg 7", napomene: "- inkl. Transport\n- Zahlung: 14 Tage", izradioId: "z2", voditeljId: "z1" };
const kupac = { naziv: "Muster Bau GmbH", adresa: "Musterstraße 1 | 12345 Musterstadt, Deutschland" };

test("podaci potvrde: stavke, iznosi, pozdrav, adresa kupca, voditelj i potpisnik", () => {
  const d = podaciPotvrdeNarudzbe({ narudzba, potvrda, kupac, tvrtka, zaposlenici, fmtIznos });
  assert.equal(d.broj, "026-07-AB");
  assert.equal(d.datumTekst, "17.12.2026");
  assert.deepEqual(d.kupacAdresa, ["Musterstraße 1", "12345 Musterstadt, Deutschland"], "zarez ne lomi redak");
  assert.equal(d.pozdrav, "Sehr geehrter Herr Mustermann,");
  assert.equal(d.stavke[0].menge, "12 kom");
  assert.equal(d.stavke[0].ep, "450,00 €/kom");
  assert.equal(d.stavke[0].gp, "5400,00 €");
  assert.equal(d.stavke[1].menge, "1.250,5 kg", "decimalni zarez u količini");
  assert.equal(d.ukupno, fmtIznos(5400 + 1250.5 * 4.2));
  assert.equal(d.voditelj.ime, "Ivo Probni");
  assert.equal(d.projektnoVodstvo, true);
  assert.equal(d.potpisnik.ime, "Ana Testna");
  assert.equal(d.potpisnikJeVoditelj, false);
  assert.equal(podaciPotvrdeNarudzbe({ narudzba, potvrda: { ...potvrda, titula: "frau", kontakt: "Erika Muster" }, kupac, tvrtka, zaposlenici, fmtIznos }).pozdrav, "Sehr geehrte Frau Muster,");
  assert.equal(podaciPotvrdeNarudzbe({ narudzba, potvrda: { ...potvrda, kontakt: " " }, kupac, tvrtka, zaposlenici, fmtIznos }).pozdrav, "Sehr geehrte Damen und Herren,");
});

test("PDF potvrde: sadržaj kao ispis u aplikaciji", () => {
  const def = definicijaPdfPotvrdeNarudzbe(podaciPotvrdeNarudzbe({ narudzba, potvrda, kupac, tvrtka, zaposlenici, fmtIznos }));
  const c = tekstovi(def.content), f = tekstovi(def.footer(1, 1));
  for (const x of ["AUFTRAGSBESTÄTIGUNG: 026-07-AB", "Muster Bau GmbH", "Musterstraße 1", "Metalne konstrukcije", "Tel. +385 40 000 000", "Zweigstelle Musterstadt:", "www.primjer.hr",
    "Zu Hd. Hr. Erik Beispiel", "BV: Musterweg 7, Musterstadt", "Bestell-Nummer: 4500-0001", "Lieferanschrift: Baustelle Musterweg 7", "Datum: 17.12.2026",
    "Sehr geehrter Herr Mustermann,", "vielen Dank für Ihre Bestellung. Gemäß unserem Angebot erbringen wir folgende Leistungen:",
    "Pos", "Bezeichnung / Werkstoff / Norm", "Menge", "EP", "GP", "1.", "Balkongeländer Typ A", "S235JR, feuerverzinkt", "12 kom", "450,00 €/kom",
    "Gesamtsumme:", "Preisstellung exkl. MwSt.", "Ihr Ansprechpartner bei ECON: ", "Ivo Probni", " · Mobil: +385 91 000 0001", "ivo.probni@primjer.hr",
    "ANMERKUNGEN:", "- inkl. Transport", "Für Rückfragen zu diesem Auftrag steht Ihnen unsere Projektleitung direkt zur Verfügung.",
    "Mit freundlichen Grüßen", "Test d.o.o.", "Ana Testna", "Mobil: +385 91 000 0002", "ana.testna@primjer.hr"]) assert.ok(c.includes(x), `nedostaje: ${x}`);
  for (const x of ["OIB: ", "12345678901", "IBAN: ", "HR0000000000000000000", "Poduzeće je upisano na Trgovačkom sudu u Gradu", "Uprava: ", "Test Direktor"]) assert.ok(f.includes(x), `podnožje: ${x}`);
  assert.ok(c.includes("mailto:muster@primjer.hr"), "e-adresa podružnice je poveznica");
  assert.equal(def.info.title, "Auftragsbestätigung_ 026-07-AB");
});

test("potpisnik je voditelj: kontakti se ne ponavljaju; bez voditelja nema retka ni rečenice o projektnom vodstvu; prazna narudžba", () => {
  const isti = tekstovi(definicijaPdfPotvrdeNarudzbe(podaciPotvrdeNarudzbe({ narudzba, potvrda: { ...potvrda, izradioId: "z1" }, kupac, tvrtka, zaposlenici, fmtIznos })).content);
  assert.equal(isti.split("+385 91 000 0001").length - 1, 1, "telefon voditelja samo jednom");
  const bez = tekstovi(definicijaPdfPotvrdeNarudzbe(podaciPotvrdeNarudzbe({ narudzba: { stavke: [] }, potvrda: { ...potvrda, voditeljId: "", kontakt2: "", bv: "", napomene: "" }, kupac, tvrtka, zaposlenici, fmtIznos })).content);
  assert.ok(!bez.includes("Ihr Ansprechpartner") && !bez.includes("Projektleitung") && !bez.includes("ANMERKUNGEN") && !bez.includes("Zu Hd.") && !bez.includes("BV:"));
  assert.ok(bez.includes("Narudžba nema stavki."));
});

test("stvarna izrada PDF-a (pdfmake)", async () => {
  const modul = await import("pdfmake/build/pdfmake.js"); const pdfMake = modul.default || modul; const vfs = (await import("pdfmake/build/vfs_fonts.js")).default;
  if (pdfMake.addVirtualFileSystem) pdfMake.addVirtualFileSystem(vfs); else pdfMake.vfs = vfs;
  const buf = Buffer.from(await pdfMake.createPdf(definicijaPdfPotvrdeNarudzbe(podaciPotvrdeNarudzbe({ narudzba, potvrda, kupac, tvrtka, zaposlenici, fmtIznos }))).getBuffer());
  assert.equal(buf.slice(0, 5).toString(), "%PDF-");
  assert.equal((buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length, 1, "jedna stranica");
});

test("Nachlass na potvrdi: Zwischensumme, abzgl. % Nachlass, Gesamtsumme nakon popusta (zaokruženo na cent)", async () => {
  const { nachlassPotvrde, tekstNachlassa } = await import("./pdfPotvrdaNarudzbe.js");
  const r = nachlassPotvrde(123456.78, { nachlass: "2" });
  assert.equal(r.iznos, 2469.14);
  assert.equal(r.nakon, 120987.64);
  assert.equal(nachlassPotvrde(100, { nachlass: "2,5" }).iznos, 2.5, "zarez kao decimalni znak");
  assert.equal(nachlassPotvrde(100, { nachlass: "" }).postotak, 0, "prazno = bez popusta");
  assert.equal(nachlassPotvrde(100, { nachlass: "abc" }).nakon, 100, "neispravno = bez popusta");
  assert.equal(nachlassPotvrde(100, { nachlass: "150" }).nakon, 0, "najviše 100 %");
  assert.equal(nachlassPotvrde(100, { nachlass: "-5" }).nakon, 100, "negativno = bez popusta");
  assert.equal(tekstNachlassa(2), "2,00 %");

  const jedna = { id: "n2", broj: "B-1", stavke: [{ id: "x", naziv: "Treppenbau", jm: "psch.", kolicina: "1", cijena: 123456.78 }] };
  const d = podaciPotvrdeNarudzbe({ narudzba: jedna, potvrda: { ...potvrda, nachlass: "2" }, kupac, tvrtka, zaposlenici, fmtIznos });
  assert.equal(d.ukupno, "120987,64 €");
  assert.deepEqual(d.nachlass, { zwischensumme: "123456,78 €", tekst: "abzgl. 2,00 % Nachlass:", iznos: "-2469,14 €" });
  const t = tekstovi(definicijaPdfPotvrdeNarudzbe(d));
  assert.ok(t.includes("Zwischensumme:") && t.includes("abzgl. 2,00 % Nachlass:") && t.includes("-2469,14 €") && t.includes("120987,64 €"), "PDF ima redove popusta");

  const bez = podaciPotvrdeNarudzbe({ narudzba: jedna, potvrda, kupac, tvrtka, zaposlenici, fmtIznos });
  assert.equal(bez.nachlass, null);
  assert.equal(bez.ukupno, "123456,78 €");
  assert.ok(!tekstovi(definicijaPdfPotvrdeNarudzbe(bez)).includes("Zwischensumme"), "bez popusta nema Zwischensumme");
});
