// Kontakt osobe partnera: razdvajanje starog teksta na osobe i spremanje. Izmišljeni podaci.
import test from "node:test";
import assert from "node:assert/strict";
import { parsirajKontakte, kontaktiPartnera, webPartnera, glavniKontakt, prezimeOsobe, kontaktiZaSpremanje, imaStareKontakte, kontaktiUTekst } from "./kontakti.js";

const STARI = "Ana Anić (Vođenje projekata): +385 91 000 0001, ana@primjer.hr; Ivo Ivić: +385 98 000 0002, ivo@primjer.hr; "
  + "Ing. Pero Perić (Ltg. Vertrieb, IWE): +43 600 0000003, pero@primjer.at; Marko Markić, dipl.ing.: +385 99 000 0004; Luka Lukić; Web: www.primjer.hr";

test("stari tekst: osobe, uloge u zagradi ili iza zareza, telefon, e-mail i web", () => {
  const { kontakti, web } = parsirajKontakte(STARI);
  assert.equal(web, "www.primjer.hr");
  assert.equal(kontakti.length, 5);
  assert.deepEqual(kontakti[0], { ime: "Ana Anić", uloga: "Vođenje projekata", telefon: "+385 91 000 0001", email: "ana@primjer.hr" });
  assert.deepEqual(kontakti[1], { ime: "Ivo Ivić", uloga: "", telefon: "+385 98 000 0002", email: "ivo@primjer.hr" });
  assert.deepEqual(kontakti[2], { ime: "Ing. Pero Perić", uloga: "Ltg. Vertrieb, IWE", telefon: "+43 600 0000003", email: "pero@primjer.at" });
  assert.deepEqual(kontakti[3], { ime: "Marko Markić", uloga: "dipl.ing.", telefon: "+385 99 000 0004", email: "" });
  assert.deepEqual(kontakti[4], { ime: "Luka Lukić", uloga: "", telefon: "", email: "" });
});

test("ručno upisano: samo ime, samo e-mail, prazno", () => {
  assert.deepEqual(parsirajKontakte("Ivana Horvat").kontakti, [{ ime: "Ivana Horvat", uloga: "", telefon: "", email: "" }]);
  assert.deepEqual(parsirajKontakte("info@primjer.hr").kontakti, [{ ime: "", uloga: "", telefon: "", email: "info@primjer.hr" }]);
  assert.deepEqual(parsirajKontakte("").kontakti, []);
  assert.deepEqual(parsirajKontakte(undefined), { kontakti: [], web: "" });
});

test("partner: spremljene osobe imaju prednost pred starim tekstom; stari tekst dobiva stabilne id-eve", () => {
  const stari = { id: "kup-1", kontaktOsoba: STARI };
  assert.ok(imaStareKontakte(stari));
  assert.deepEqual(kontaktiPartnera(stari).map((k) => k.id), ["kup-1-k1", "kup-1-k2", "kup-1-k3", "kup-1-k4", "kup-1-k5"]);
  assert.equal(webPartnera(stari), "www.primjer.hr");
  assert.equal(glavniKontakt(stari).ime, "Ana Anić");
  const novi = { id: "kup-2", kontaktOsoba: "Zoran Zorić", kontakti: [{ id: "x1", ime: "Zoran Zorić", uloga: "Nabava", telefon: "", email: "z@primjer.hr" }, { id: "x2", ime: "", uloga: "", telefon: "", email: "" }], web: "primjer.de" };
  assert.ok(!imaStareKontakte(novi));
  assert.deepEqual(kontaktiPartnera(novi), [{ id: "x1", ime: "Zoran Zorić", uloga: "Nabava", telefon: "", email: "z@primjer.hr" }]);
  assert.equal(webPartnera(novi), "primjer.de");
  assert.equal(glavniKontakt({ id: "k", kontakti: [] }), null);
  assert.equal(glavniKontakt(null), null);
});

test("ručno upisano bez dvotočke: ime pa e-mail/telefon, oznake Tel:/E-mail:, web bez oznake", () => {
  assert.deepEqual(parsirajKontakte("Hans Muster, hans@primjer.de").kontakti, [{ ime: "Hans Muster", uloga: "", telefon: "", email: "hans@primjer.de" }]);
  assert.deepEqual(parsirajKontakte("Hans Muster, 0171 0000000").kontakti, [{ ime: "Hans Muster", uloga: "", telefon: "0171 0000000", email: "" }]);
  assert.deepEqual(parsirajKontakte("Hans Muster (Bauleitung), 0171 0000000").kontakti, [{ ime: "Hans Muster", uloga: "Bauleitung", telefon: "0171 0000000", email: "" }]);
  assert.deepEqual(parsirajKontakte("Hans Muster; Tel: 0171 0000000; E-mail: hans@primjer.de").kontakti, [{ ime: "Hans Muster", uloga: "", telefon: "0171 0000000", email: "hans@primjer.de" }]);
  const r = parsirajKontakte("https://www.primjer.de; Ana Anić");
  assert.equal(r.web, "https://www.primjer.de");
  assert.deepEqual(r.kontakti.map((k) => k.ime), ["Ana Anić"]);
  assert.equal(parsirajKontakte("www.primjer.hr").kontakti.length, 0);
});

test("tekst za spremanje se razdvaja natrag u iste osobe", () => {
  const osobe = [{ ime: "Ana Anić", uloga: "Nabava", telefon: "+385 91 000 0001 / 01 000 0000", email: "ana@primjer.hr" }, { ime: "Ivo Ivić", uloga: "", telefon: "", email: "" }, { ime: "", uloga: "", telefon: "", email: "info@primjer.hr" }];
  const t = kontaktiUTekst(osobe, "www.primjer.hr");
  assert.equal(t, "Ana Anić (Nabava): +385 91 000 0001 / 01 000 0000, ana@primjer.hr; Ivo Ivić; info@primjer.hr; Web: www.primjer.hr");
  assert.deepEqual(parsirajKontakte(t), { kontakti: osobe, web: "www.primjer.hr" });
});

test("stariji prozor aplikacije promijeni tekst kontaktOsoba → vrijedi tekst, a ne spremljeni popis", () => {
  const s = kontaktiZaSpremanje([{ id: "a", ime: "Ana Anić", uloga: "", telefon: "", email: "" }], "");
  const p = { id: "kup-9", ...s };
  assert.deepEqual(kontaktiPartnera(p).map((k) => k.id), ["a"]);
  const izStarog = { ...p, kontaktOsoba: `${p.kontaktOsoba}; Ivo Ivić: 098 000 0000` };
  assert.deepEqual(kontaktiPartnera(izStarog).map((k) => k.ime), ["Ana Anić", "Ivo Ivić"]);
  assert.ok(imaStareKontakte(izStarog));
});

test("spremanje: prazni redovi ispadaju, kontaktOsoba = cijeli tekst; prezime za oslovljavanje", () => {
  const r = kontaktiZaSpremanje([{ id: "a", ime: " Ana Anić ", uloga: "", telefon: "", email: "" }, { id: "b", ime: "", uloga: "", telefon: " ", email: "" }, { id: "c", ime: "", uloga: "", telefon: "", email: "info@primjer.hr" }], " www.primjer.hr ");
  assert.deepEqual(r.kontakti, [{ id: "a", ime: "Ana Anić", uloga: "", telefon: "", email: "" }, { id: "c", ime: "", uloga: "", telefon: "", email: "info@primjer.hr" }]);
  assert.equal(r.kontaktOsoba, "Ana Anić; info@primjer.hr; Web: www.primjer.hr");
  assert.equal(r.kontaktiIzvor, r.kontaktOsoba);
  assert.equal(r.web, "www.primjer.hr");
  assert.equal(prezimeOsobe("Ing. Pero Perić"), "Perić");
  assert.equal(prezimeOsobe(""), "");
});
