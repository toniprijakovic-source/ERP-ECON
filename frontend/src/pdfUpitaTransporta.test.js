// Test PDF-a upita za transport (privitak e-pošte prijevoznicima, mapa Upiti za transport na Z:): odjeljci, sažetak za e-poštu,
// definicija dokumenta i stvarna izrada PDF-a. Izmišljeni podaci.
import test from "node:test";
import assert from "node:assert/strict";
import { odjeljciTransporta, sazetakUpitaTransporta, definicijaPdfUpitaTransporta } from "./pdfUpitaTransporta.js";

const fmt = (iso) => { const [g, m, d] = String(iso).split("-"); return `${d}.${m}.${g}.`; };
const tekstovi = (o) => { const out = []; const obidi = (x) => { if (x == null) return; if (typeof x === "string") out.push(x); else if (Array.isArray(x)) x.forEach(obidi); else if (typeof x === "object") Object.values(x).forEach(obidi); }; obidi(o); return out.join(" | "); };

const upit = {
  broj: "TU-2026-099", datum: "2026-12-07", utovarTvrtka: "Primjer d.o.o.", utovarAdresa: "Ulica 1, 40000 Čakovec", utovarDatum: "2026-12-10", utovarVrijeme: "07:00",
  teret: "Čelična konstrukcija", tezina: "2400", prostorVrsta: "prostor", prostor: "13,6 m", istovarTvrtka: "Kupac GmbH", istovarMjesto: "Baustelle, Musterstraße 5, 12345 Musterstadt",
  istovarDatum: "2026-12-11", istovarVrijeme: "", kontaktOsoba: "Ivo Ivić", kontaktEmail: "", kontaktTelefon: "+49 000", rampa: false, megaSleper: true, napomena: "Utovar viličarom.",
};

test("odjeljci: samo popunjena polja, datumi formatirani, težina u kg, posebni zahtjevi", () => {
  const o = odjeljciTransporta(upit, fmt);
  assert.deepEqual(o.utovar.map((r) => r[0]), ["Tvrtka utovara", "Adresa utovara", "Datum utovara", "Vrijeme utovara", "Teret", "Težina", "Potreban utovarni prostor"]);
  assert.deepEqual(o.utovar.find((r) => r[0] === "Težina"), ["Težina", "2400 kg"]);
  assert.deepEqual(odjeljciTransporta({ tezina: "200kg" }, fmt).utovar, [["Težina", "200kg"]], "upisana jedinica se ne udvostručuje");
  assert.deepEqual(odjeljciTransporta({ tezina: "2,4 t" }, fmt).utovar, [["Težina", "2,4 t"]]);
  assert.deepEqual(o.istovar.find((r) => r[0] === "Datum istovara"), ["Datum istovara", "11.12.2026."]);
  assert.ok(!o.istovar.some((r) => r[0] === "Vrijeme istovara"));
  assert.deepEqual(o.kontakt.map((r) => r[0]), ["Osoba", "Kontakt"]);
  assert.deepEqual(o.posebni, ["Mega šleper"]);
  assert.equal(odjeljciTransporta({ ...upit, prostorVrsta: "palete", prostor: "4 × EUR" }, fmt).utovar.slice(-1)[0][0], "Veličina paleta i količina");
});

test("sažetak za e-poštu: zadnji dio adrese, datum, teret s masom; prazno se izostavlja", () => {
  assert.deepEqual(sazetakUpitaTransporta(upit, fmt), ["Utovar: 40000 Čakovec, 10.12.2026.", "Istovar: 12345 Musterstadt, 11.12.2026.", "Teret: Čelična konstrukcija (2400 kg)"]);
  assert.deepEqual(sazetakUpitaTransporta({ istovarTvrtka: "Kupac GmbH" }, fmt), ["Istovar: Kupac GmbH"]);
});

test("definicija: naslov, broj, izradio, odjeljci, napomena, završni tekst; bez praznog kontakta", () => {
  const dd = definicijaPdfUpitaTransporta({ d: upit, tvrtka: { naziv: "ECON d.o.o.", oib: "999" }, izradioIme: "Pero Perić", fmtDatum: fmt });
  const t = tekstovi(dd.content);
  for (const x of ["UPIT ZA TRANSPORT", "TU-2026-099", "07.12.2026.", "Pero Perić", "Utovar:", "Istovar:", "Kontakt na gradilištu:", "Mega šleper", "Utovar viličarom.", "Molimo Vas da nam pošaljete ponudu s cijenom."]) assert.ok(t.includes(x), `nema: ${x}`);
  assert.equal(dd.info.title, "UPIT ZA TRANSPORT TU-2026-099");
  const bezKontakta = tekstovi(definicijaPdfUpitaTransporta({ d: { ...upit, kontaktOsoba: "", kontaktTelefon: "", rampa: false, megaSleper: false, napomena: "" }, tvrtka: {}, fmtDatum: fmt }).content);
  assert.ok(!bezKontakta.includes("Kontakt na gradilištu:") && !bezKontakta.includes("Posebni zahtjevi:") && !bezKontakta.includes("Napomena:"));
});

test("stvarna izrada PDF-a (pdfmake) s hrvatskim slovima", async () => {
  const modul = await import("pdfmake/build/pdfmake.js"); const pdfMake = modul.default || modul; const vfs = (await import("pdfmake/build/vfs_fonts.js")).default;
  if (pdfMake.addVirtualFileSystem) pdfMake.addVirtualFileSystem(vfs); else pdfMake.vfs = vfs;
  const buf = Buffer.from(await pdfMake.createPdf(definicijaPdfUpitaTransporta({ d: upit, tvrtka: { naziv: "ECON d.o.o." }, izradioIme: "Pero Perić", fmtDatum: fmt })).getBuffer());
  assert.equal(buf.slice(0, 5).toString(), "%PDF-");
  assert.ok(buf.length > 5000, `PDF je premalen: ${buf.length}`);
});

test("narudžba za transport: naslov, prijevoznik, broj narudžbe, dogovorena cijena i tekst potvrde", () => {
  const def = definicijaPdfUpitaTransporta({ d: { ...upit, broj: "TN-2026-007", cijena: 850, napomenaPonude: "kamion 13,6 m" }, tvrtka: { naziv: "Firma d.o.o." }, izradioIme: "Pero Perić", fmtDatum: fmt, tip: "Narudžba", prijevoznikIme: "Prijevoz d.o.o.", fmtIznos: (v) => `${v.toFixed(2)} €` });
  const s = tekstovi(def.content);
  assert.match(s, /NARUDŽBA ZA TRANSPORT/);
  assert.doesNotMatch(s, /UPIT ZA TRANSPORT/);
  assert.match(s, /Prijevoz d\.o\.o\./);
  assert.match(s, /Narudžba broj:/);
  assert.match(s, /850\.00 €/);
  assert.match(s, /kamion 13,6 m/);
  assert.match(s, /potvrdite narudžbu/);
  assert.equal(def.info.title, "NARUDŽBA ZA TRANSPORT TN-2026-007");
  const u = tekstovi(definicijaPdfUpitaTransporta({ d: upit, tvrtka: {}, fmtDatum: fmt }).content);
  assert.match(u, /UPIT ZA TRANSPORT/);
  assert.doesNotMatch(u, /Dogovorena cijena/);
});
