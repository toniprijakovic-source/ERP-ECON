// Test PDF-a "A-Konto Rechnung": sadržaj kao u dosadašnjem dokumentu (broj, Vorauszahlung, Menge %, E-Preis, Summe 1/2, Bis jetzt, USt 0,
// Gesamt zu zahlen, napomena o oslobođenju), nacrt bez broja ima "ENTWURF", stvarna izrada PDF-a. Izmišljeni podaci.
import test from "node:test";
import assert from "node:assert/strict";
import { definicijaPdfAkonto, nazivPdfAkonto } from "./pdfAkonto.js";

const tekstovi = (o) => { const out = []; const obidi = (x) => { if (x == null) return; if (typeof x === "string") out.push(x); else if (Array.isArray(x)) x.forEach(obidi); else if (typeof x === "object") Object.values(x).forEach(obidi); }; obidi(o); return out.join(" | "); };
const podaci = {
  avans: { racunBroj: "9/1/3", datum: "2026-12-11", zahlungsziel: "2026-12-25", opis: "Balkonanlage - Vorauszahlung", osnovica: 176411.76, postotak: 30, iznos: 52923.53 },
  bisJetzt: 0,
  kupac: { naziv: "Muster Bau GmbH", adresa: "Musterstraße 1\n12345 Musterstadt\nDeutschland", oib: "DE123456789" },
  zaglavlje: [{ oznaka: "BV:", tekst: "Musterstadt, Musterweg 7" }, { oznaka: "Auftrags-Nr.:", tekst: "4500123" }, { oznaka: "Gewerk:", tekst: "Balkonanlage" }],
  projekt: { sifra: "RN 170-900" },
  tvrtka: { naziv: "Test d.o.o.", adresa: "Ulica 1, 40000 Grad", oib: "12345678901", vatId: "HR12345678901", iban: "HR0000000000000000000", swift: "TESTHR2X", uprava: "Test Direktor" },
  izradio: "Test Izradio",
};

test("A-Konto Rechnung: sadržaj kao u dosadašnjem dokumentu", () => {
  const d = definicijaPdfAkonto(podaci);
  const t = tekstovi(d.content) + tekstovi(d.footer(1, 1));
  for (const x of ["A-Konto Rechnung Nr.:", "9/1/3", "Balkonanlage - Vorauszahlung", "30%", "176.411,76 €", "52.923,53 €", "Summe 1(€)=", "Bis jetzt fakturiert (€)=", "Gesamt zu zahlen (€)=", "KST:", "4500123", "USt-IdNr.: DE123456789", "Steuerfreie innergemeinschaftliche Lieferung;", "Direktor: Test Direktor", "Durch: Test Izradio", "11.12.2026.", "25.12.2026."]) assert.ok(t.includes(x), `nedostaje: ${x}`);
  assert.equal(d.watermark, undefined, "izdan račun nema oznaku nacrta");
  assert.equal(nazivPdfAkonto(podaci.avans, podaci.projekt), "RN 170-900 A-Konto Rechnung 9-1-3.pdf");
});

test("korekcija 16.12.: Datum und Uhrzeit, bez Lieferdatuma, Zahlungsziel = datum izdavanja, uputa za uplatu pa oslobođenje ispod iznosa", () => {
  const d = definicijaPdfAkonto({ ...podaci, avans: { ...podaci.avans, zahlungsziel: "", vrijeme: "10:35" } });
  const c = tekstovi(d.content), f = tekstovi(d.footer(1, 1));
  assert.ok(c.includes("Datum und Uhrzeit:") && c.includes("11.12.2026. 10:35"));
  assert.ok(!c.includes("Lieferdatum"));
  assert.ok(/Zahlungsziel: \| 11\.12\.2026\./.test(c), "Zahlungsziel = datum izdavanja");
  assert.ok(c.includes("Bitte überweisen Sie den Betrag auf unser Konto:") && c.includes("IBAN: HR0000000000000000000") && c.includes("SWIFT: TESTHR2X"));
  assert.ok(c.includes("Steuerfreie innergemeinschaftliche Lieferung;") && !f.includes("Steuerfreie"), "oslobođenje je ispod iznosa, ne u podnožju");
  assert.ok(c.indexOf("SWIFT: TESTHR2X") < c.indexOf("-Artikel: 1") && c.indexOf("Gesamt zu zahlen") < c.indexOf("Bitte überweisen"), "redoslijed: iznosi → uputa za uplatu → oslobođenje");
  const blok = d.content.find((x) => x.stack?.some?.((y) => y.text === "Bitte überweisen Sie den Betrag auf unser Konto:"));
  assert.ok(blok && blok.stack.every((y) => y.fontSize === undefined) && blok.stack.filter((y) => y.text === " ").length === 2, "ista veličina slova, dva prazna retka");
  assert.ok(!tekstovi(definicijaPdfAkonto({ ...podaci, avans: { ...podaci.avans, vrijeme: "99:99" } }).content).includes("99:99"), "neispravno vrijeme se ne ispisuje");
});

test("drugi A-Konto: Bis jetzt fakturiert umanjuje Gesamt zu zahlen; nacrt bez broja ima ENTWURF", () => {
  const d = definicijaPdfAkonto({ ...podaci, avans: { ...podaci.avans, iznos: 60000 }, bisJetzt: 52923.53 });
  assert.ok(tekstovi(d.content).includes("7.076,47"));
  const n = definicijaPdfAkonto({ ...podaci, avans: { ...podaci.avans, racunBroj: "" } });
  assert.equal(n.watermark.text, "ENTWURF");
});

test("stvarna izrada PDF-a (pdfmake)", async () => {
  const modul = await import("pdfmake/build/pdfmake.js"); const pdfMake = modul.default || modul; const vfs = (await import("pdfmake/build/vfs_fonts.js")).default;
  if (pdfMake.addVirtualFileSystem) pdfMake.addVirtualFileSystem(vfs); else pdfMake.vfs = vfs;
  const buf = Buffer.from(await pdfMake.createPdf(definicijaPdfAkonto(podaci)).getBuffer());
  assert.equal(buf.slice(0, 5).toString(), "%PDF-");
  assert.equal((buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length, 1, "jedna stranica");
});

test("A-Konto: broj narudžbe kupca kao KST, BV i Gewerk iz projekta", () => {
  const d = definicijaPdfAkonto({ ...podaci, projekt: { ...podaci.projekt, bv: "Projekt-BV 3, Musterstadt", gewerk: "Balkonanlagen" } });
  const c = JSON.stringify(d.content);
  assert.ok(c.includes("KST: ") && !c.includes("Auftrags-Nr.:") && c.includes("4500123"), "Auftrags-Nr. → KST");
  assert.ok(c.includes("Projekt-BV 3, Musterstadt") && !c.includes("Musterstadt, Musterweg 7") && c.includes("Balkonanlagen"), "BV i Gewerk iz projekta");
});
