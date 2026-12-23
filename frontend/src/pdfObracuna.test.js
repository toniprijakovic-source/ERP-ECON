// Test PDF-a obračunskog lista (Aufmaßblatt / Abrechnungsblatt): naslovi, stupci, zbrojevi, "Bis jetzt fakturiert", potpisi, naziv datoteke
// i stvarna izrada PDF-a s njemačkim slovima. Izmišljeni podaci.
import test from "node:test";
import assert from "node:assert/strict";
import { definicijaPdfObracuna, naslovPdfObracuna, nazivDatotekePdfObracuna, datumDe } from "./pdfObracuna.js";
import { promijeniStatus } from "./obracunSituacija.js";

const tekstovi = (o) => { const out = []; const obidi = (x) => { if (x == null) return; if (typeof x === "string") out.push(x); else if (Array.isArray(x)) x.forEach(obidi); else if (typeof x === "object") Object.values(x).forEach(obidi); }; obidi(o); return out.join(" | "); };
const obracun = () => ({
  zaglavlje: [{ oznaka: "BV:", tekst: "Musterstraße 5, 12345 Musterstadt" }, { oznaka: "Auftrags-Nr.:", tekst: "1000-2000" }],
  auftraggeber: "Kupac Gruppe",
  grupe: [
    { id: "g1", naziv: "Hauptauftrag", vrsta: "ugovor", stavke: [{ id: "n", tip: "naslov", pozicija: "01.", opis: "Balkone" }, { id: "b", tip: "stavka", pozicija: "01.01", opis: "Balkon", jm: "Stk", cijena: 7240, kolicina: 50 }] },
    { id: "g2", naziv: "Nachtrag 01", vrsta: "nachtrag", stavke: [{ id: "x", tip: "stavka", pozicija: "1.", opis: "Zusätzliche Balkone", jm: "psch", cijena: 15000, kolicina: 1 }] },
  ],
  listovi: [
    { id: "l1", rb: 1, datum: "2026-09-04", status: "nacrt", redovi: { b: [{ kolicina: 10, posto: 80, dodatak: "(geliefert)" }] } },
    { id: "l2", rb: 2, datum: "2026-11-28", status: "nacrt", konacni: true, redovi: { b: [{ kolicina: 8, posto: 80, dodatak: "(geliefert)" }, { kolicina: 42, posto: 95, dodatak: "(montiert)" }], x: [{ kolicina: 1, posto: 95 }] } },
  ],
});

test("naslovi, datum i naziv datoteke", () => {
  assert.equal(naslovPdfObracuna("aufmass", { rb: 3 }), "Aufmaßblatt III");
  assert.equal(naslovPdfObracuna("abrechnung", { rb: 6, konacni: true }), "Abrechnungsblatt VI – Schlussrechnung");
  assert.equal(datumDe("2026-12-09"), "09.12.2026");
  assert.equal(nazivDatotekePdfObracuna("abrechnung", { rb: 2, datum: "2026-11-28" }, { sifra: "RN 170-001" }), "RN 170-001 Abrechnungsblatt II 28.11.2026.pdf");
});

test("Abrechnungsblatt: cijene, Fertig %, zbrojevi grupa, Gesamt Summe, Bis jetzt fakturiert iz stvarno fakturiranog", () => {
  const o = obracun();
  // Fakturira se samo list potvrđen s Bauleitungom (pravila od 2027.).
  o.listovi[0] = promijeniStatus(o, { ...o.listovi[0], status: "potvrdjeno", potvrdio: "Hr. Muster", datumPotvrde: "2026-09-05" }, "fakturirano", { racunBroj: "1/1/8", racunIznos: 50000 }).list;
  const dd = definicijaPdfObracuna({ vrsta: "abrechnung", obracun: o, list: o.listovi[1], tvrtka: { naziv: "ECON d.o.o." }, projekt: { sifra: "RN 170-001" } });
  const t = tekstovi(dd.content);
  for (const x of ["Abrechnungsblatt II – Schlussrechnung", "Stand: 28.11.2026", "BV:", "Musterstraße 5, 12345 Musterstadt", "E.P. (€)", "Fertig (%)", "Balkon (montiert)", "95 %", "7.240,00", "Nachtrag 01", "Summe Hauptauftrag:", "Summe Nachtrag 01:", "Gesamt Summe:", "Bis jetzt fakturiert:", "50.000,00 €", "Gesamt:"]) assert.ok(t.includes(x), `nema: ${x}`);
  const ukupno = 8 * 7240 * 0.8 + 42 * 7240 * 0.95 + 15000 * 0.95;
  assert.ok(t.includes(`${ukupno.toLocaleString("de-DE", { minimumFractionDigits: 2 })} €`));
  assert.ok(t.includes(`${(ukupno - 50000).toLocaleString("de-DE", { minimumFractionDigits: 2 })} €`));
  assert.ok(!t.includes("Unterschrift"), "Abrechnung nema potpise");
});

test("Aufmaßblatt: bez cijena i zbrojeva, s potpisima; prvi list bez 'Bis jetzt'", () => {
  const o = obracun();
  const t = tekstovi(definicijaPdfObracuna({ vrsta: "aufmass", obracun: o, list: o.listovi[0], tvrtka: { naziv: "ECON d.o.o." }, projekt: { sifra: "RN 170-001" } }).content);
  assert.ok(t.includes("Aufmaßblatt I") && t.includes("Unterschrift Fa. ECON d.o.o.") && t.includes("Unterschrift Kupac Gruppe"));
  assert.ok(!t.includes("E.P. (€)") && !t.includes("Gesamt Summe") && !t.includes("7.240,00"));
  const t1 = tekstovi(definicijaPdfObracuna({ vrsta: "abrechnung", obracun: o, list: o.listovi[0], tvrtka: {}, projekt: {} }).content);
  assert.ok(t1.includes("Gesamt Summe:") && !t1.includes("Bis jetzt fakturiert:"));
});

test("stvarna izrada PDF-a (pdfmake) s njemačkim i hrvatskim slovima", async () => {
  const modul = await import("pdfmake/build/pdfmake.js"); const pdfMake = modul.default || modul; const vfs = (await import("pdfmake/build/vfs_fonts.js")).default;
  if (pdfMake.addVirtualFileSystem) pdfMake.addVirtualFileSystem(vfs); else pdfMake.vfs = vfs;
  const o = obracun();
  const buf = Buffer.from(await pdfMake.createPdf(definicijaPdfObracuna({ vrsta: "abrechnung", obracun: o, list: o.listovi[1], tvrtka: { naziv: "ECON d.o.o.", adresa: "Ulica 1, Čakovec" }, projekt: { sifra: "RN 170-001" } })).getBuffer());
  assert.equal(buf.slice(0, 5).toString(), "%PDF-");
  assert.ok(buf.length > 5000, `PDF je premalen: ${buf.length}`);
});

test("Aufmaßblatt: stupac Fertig (%) kao na Abrechnungsblattu (8 × 80 %, 42 × 95 %)", () => {
  const o = obracun();
  const dd = definicijaPdfObracuna({ vrsta: "aufmass", obracun: o, list: o.listovi[1], tvrtka: { naziv: "ECON d.o.o." }, projekt: { sifra: "RN 170-001" } });
  const t = tekstovi(dd.content);
  assert.ok(t.includes("Fertig (%)") && t.includes("80 %") && t.includes("95 %"), "postotci na Aufmaßu");
  assert.ok(!t.includes("E.P. (€)") && !t.includes("7.240,00"), "i dalje bez cijena");
  const tablica = dd.content.find((c) => c.table?.headerRows === 1).table;
  assert.ok(tablica.body.every((r) => r.length === 5), "svaki redak ima 5 stupaca (naslovi grupa colSpan 5)");
});

const retciZaglavlja = (dd) => dd.content[1].table.body.map((r) => [r[0].text, r[1]]);
test("zaglavlje: Auftrags-Nr. odmah ispod BV — iz retka zaglavlja ili iz grupa; više naloga pobrojano", () => {
  const o = obracun();
  // Samo redak zaglavlja (stari obračuni): broj ostaje, odmah ispod BV, bez ponavljanja.
  let z = retciZaglavlja(definicijaPdfObracuna({ vrsta: "aufmass", obracun: o, list: o.listovi[0], tvrtka: {}, projekt: {} }));
  assert.deepEqual(z, [["BV:", "Musterstraße 5, 12345 Musterstadt"], ["Auftrags-Nr.:", "1000-2000"]]);
  // Brojevi po grupama, list sa stavkama obje grupe → oba naloga s nazivima.
  const o2 = { ...obracun(), zaglavlje: [{ oznaka: "BV:", tekst: "Musterstraße 5" }, { oznaka: "Kostenstelle:", tekst: "202589" }, { oznaka: "Leistung:", tekst: "Balkone" }] };
  o2.grupe[0].auftragNr = "4500-1"; o2.grupe[1].auftragNr = "4500-2";
  z = retciZaglavlja(definicijaPdfObracuna({ vrsta: "aufmass", obracun: o2, list: o2.listovi[1], tvrtka: {}, projekt: {} }));
  assert.deepEqual(z, [["BV:", "Musterstraße 5"], ["Auftrags-Nr.:", "4500-1 (Hauptauftrag); 4500-2 (Nachtrag 01)"], ["Kostenstelle:", "202589"], ["Leistung:", "Balkone"]]);
  // List samo sa stavkama glavnog ugovora → samo njegov nalog.
  z = retciZaglavlja(definicijaPdfObracuna({ vrsta: "abrechnung", obracun: o2, list: o2.listovi[0], tvrtka: {}, projekt: {} }));
  assert.deepEqual(z[1], ["Auftrags-Nr.:", "4500-1"]);
  // Isti broj u obje grupe → naveden jednom, bez naziva.
  o2.grupe[1].auftragNr = "4500-1";
  z = retciZaglavlja(definicijaPdfObracuna({ vrsta: "aufmass", obracun: o2, list: o2.listovi[1], tvrtka: {}, projekt: {} }));
  assert.deepEqual(z[1], ["Auftrags-Nr.:", "4500-1"]);
  // Ni redak ni grupe nemaju broj → zaglavlje kakvo jest.
  const o3 = { ...obracun(), zaglavlje: [{ oznaka: "BV:", tekst: "X" }, { oznaka: "Gewerk:", tekst: "Balkone" }] };
  assert.deepEqual(retciZaglavlja(definicijaPdfObracuna({ vrsta: "aufmass", obracun: o3, list: o3.listovi[1], tvrtka: {}, projekt: {} })), [["BV:", "X"], ["Gewerk:", "Balkone"]]);
});

test("Abrechnungsblatt s popustom grupe: redak 'abzgl. 1,00 % Nachlass' i Summe nach Nachlass; Gesamt Summe nakon popusta", () => {
  const o = obracun();
  o.grupe[0].popustPct = 1;
  const t = tekstovi(definicijaPdfObracuna({ vrsta: "abrechnung", obracun: o, list: o.listovi[0], tvrtka: {}, projekt: { sifra: "RN 170-001" } }));
  assert.ok(t.includes("abzgl. 1,00 % Nachlass:"), "redak popusta");
  assert.match(t, /Summe( Hauptauftrag)? nach Nachlass:/, "Summe nach Nachlass");
  const bez = tekstovi(definicijaPdfObracuna({ vrsta: "abrechnung", obracun: obracun(), list: obracun().listovi[0], tvrtka: {}, projekt: { sifra: "RN 170-001" } }));
  assert.ok(!/Nachlass/.test(bez), "bez popusta nema retka");
});
