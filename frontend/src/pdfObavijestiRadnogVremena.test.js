// Test PDF-a "Obavijest o radnom vremenu": stvarna izrada (pdfmake) s pravim logotipom; popis do ~60 imena (radiona + kooperanti) mora stati na
// JEDNU stranicu A4 položeno, "Obavezno za sve" ispisuje rečenicu umjesto tablice. Izmišljena imena.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { definicijaPdfObavijesti } from "./pdfObavijestiRadnogVremena.js";

const logo = `data:image/jpeg;base64,${fs.readFileSync(new URL("./assets/logo-econ.jpg", import.meta.url)).toString("base64")}`;
const imena = (n) => Array.from({ length: n }, (_, i) => `Prezimenić${i + 1} Ime${i + 1}`);
const tekstovi = (o) => { const out = []; const obidi = (x) => { if (x == null) return; if (typeof x === "string") out.push(x); else if (Array.isArray(x)) x.forEach(obidi); else if (typeof x === "object") Object.values(x).forEach(obidi); }; obidi(o); return out.join(" | "); };
const stranica = async (podaci) => {
  const modul = await import("pdfmake/build/pdfmake.js"); const pdfMake = modul.default || modul; const vfs = (await import("pdfmake/build/vfs_fonts.js")).default;
  if (pdfMake.addVirtualFileSystem) pdfMake.addVirtualFileSystem(vfs); else pdfMake.vfs = vfs;
  const buf = Buffer.from(await pdfMake.createPdf(definicijaPdfObavijesti(podaci)).getBuffer());
  assert.equal(buf.slice(0, 5).toString(), "%PDF-");
  return (buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
};
const osnova = { datumi: "14.12.2026. – 18.12.2026.", opis: "PRODUŽENO RADNO VRIJEME", radnoVrijeme: "06:00 – 17:00", logo, tvrtka: { naziv: "ECON d.o.o." }, izdao: "Test Voditelj", izdano: "11. 12. 2026." };

test("sadržaj kao u predlošku: naslov, redak s datumom, imena, prazni reci", () => {
  const d = definicijaPdfObavijesti({ ...osnova, datumi: "03.10.2026.", opis: "RADNA SUBOTA", imena: ["Babić Marko", "Cvetko Ana", "Čolić Ivan"] });
  const t = tekstovi(d.content);
  assert.equal(d.pageOrientation, "landscape");
  assert.ok(t.includes("OBAVIJEST O RADNOM VREMENU") && t.includes("03.10.2026.") && t.includes(" – RADNA SUBOTA") && t.includes("Babić Marko") && t.includes("Radno vrijeme: "));
  const tablica = JSON.stringify(d.content).includes('"widths":[250,250]');
  assert.ok(tablica, "dva stupca kao u predlošku");
  const o = definicijaPdfObavijesti({ ...osnova, obavezniSvi: true, imena: ["Babić Marko"] });
  assert.ok(tekstovi(o.content).includes("OBAVEZNO ZA SVE ZAPOSLENIKE") && !tekstovi(o.content).includes("Babić Marko"), "obavezno za sve: rečenica umjesto popisa");
});

for (const n of [3, 24, 45, 60]) {
  test(`${n} imena s napomenom stane na jednu stranicu`, async () => {
    assert.equal(await stranica({ ...osnova, imena: imena(n), napomena: "Ručak je osiguran. Javite se voditelju proizvodnje ako ne možete doći." }), 1);
  });
}
