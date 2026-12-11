import test from "node:test";
import assert from "node:assert/strict";
import { jeSubota, sljedeceSubote, datumObavijesti, naslovObavijesti, provjeriObavijest, imenaObveznih, poredajObavijesti, jeProsla, kratkiOpis, nazivPdfObavijesti, VREMENA_RADA, rastaviRadnoVrijeme, spojiRadnoVrijeme, provjeriRadnoVrijeme } from "./obavijestiRadnogVremena.js";

test("subote: prepoznavanje i brzi izbor", () => {
  assert.equal(jeSubota("2026-10-03"), true);
  assert.equal(jeSubota("2026-10-02"), false);
  assert.equal(jeSubota(""), false);
  assert.deepEqual(sljedeceSubote("2026-12-11", 3), ["2026-12-12", "2026-12-19", "2026-12-26"], "od petka: prva je sutrašnja subota");
  assert.deepEqual(sljedeceSubote("2026-12-12", 2), ["2026-12-12", "2026-12-19"], "subota sama sebi");
  assert.deepEqual(sljedeceSubote("2026-12-27", 1), ["2027-01-02"], "prijelaz godine");
});

test("naslov kao u Word predlošku", () => {
  assert.equal(datumObavijesti("2026-10-03"), "03.10.2026.");
  assert.deepEqual(naslovObavijesti({ vrsta: "subota", datum: "2026-10-03" }), { datumi: "03.10.2026.", opis: "RADNA SUBOTA" });
  assert.deepEqual(naslovObavijesti({ vrsta: "produzeno", od: "2026-10-12", do: "2026-10-23" }), { datumi: "12.10.2026. – 23.10.2026.", opis: "PRODUŽENO RADNO VRIJEME" });
  assert.equal(naslovObavijesti({ vrsta: "produzeno", od: "2026-10-12", do: "2026-10-12" }).datumi, "12.10.2026.", "jedan dan bez crtice");
  assert.equal(kratkiOpis({ vrsta: "subota", datum: "2026-10-03" }), "Radna subota 03.10.2026.");
  assert.equal(nazivPdfObavijesti({ vrsta: "produzeno", od: "2026-10-12", do: "2026-10-23" }), "Obavijest o radnom vremenu - produzeno radno vrijeme 2026-10-12 do 2026-10-23.pdf");
  assert.equal(nazivPdfObavijesti({ vrsta: "subota", datum: "2026-10-03" }), "Obavijest o radnom vremenu - radna subota 2026-10-03.pdf");
});

test("provjere obrasca", () => {
  const s = { vrsta: "subota", datum: "2026-10-03", zaposlenici: ["z1"] };
  assert.equal(provjeriObavijest(s), "");
  assert.match(provjeriObavijest({ ...s, datum: "2026-10-02" }), /nije subota/);
  assert.match(provjeriObavijest({ ...s, datum: "" }), /Odaberite subotu/);
  assert.match(provjeriObavijest({ ...s, zaposlenici: [] }), /Obavezno za sve/);
  assert.equal(provjeriObavijest({ ...s, zaposlenici: [], obavezniSvi: true }), "");
  const p = { vrsta: "produzeno", od: "2026-10-12", do: "2026-10-23", obavezniSvi: true };
  assert.equal(provjeriObavijest(p), "");
  assert.match(provjeriObavijest({ ...p, do: "2026-10-11" }), /prije datuma/);
  assert.match(provjeriObavijest({ ...p, od: "" }), /razdoblje/);
  assert.match(provjeriObavijest({ vrsta: "x" }), /Odaberite radnu subotu/);
});

test("imena obveznih: prezime ime, abecedno (hr), nepostojeći se preskaču", () => {
  const z = [{ id: "a", ime: "Ivan", prezime: "Čolić" }, { id: "b", ime: "Ana", prezime: "Cvetko" }, { id: "c", ime: "Marko", prezime: "Babić" }];
  assert.deepEqual(imenaObveznih({ zaposlenici: ["a", "b", "c", "x"] }, z), ["Babić Marko", "Cvetko Ana", "Čolić Ivan"]);
});

test("radno vrijeme iz popisa: rastavi, spoji, provjeri", () => {
  assert.equal(VREMENA_RADA[0], "05:00");
  assert.equal(VREMENA_RADA[1], "05:30");
  assert.equal(VREMENA_RADA.at(-1), "22:00");
  assert.deepEqual(rastaviRadnoVrijeme("07:00 – 13:00"), { od: "07:00", do: "13:00" });
  assert.deepEqual(rastaviRadnoVrijeme("6:00-12:00"), { od: "06:00", do: "12:00" }, "ručno upisano s crticom");
  assert.deepEqual(rastaviRadnoVrijeme("06.00 - 12.30"), { od: "06:00", do: "12:30" });
  assert.deepEqual(rastaviRadnoVrijeme("cijeli dan"), { od: "", do: "" });
  assert.equal(spojiRadnoVrijeme("06:00", "14:00"), "06:00 – 14:00");
  assert.equal(spojiRadnoVrijeme("06:00", ""), "");
  assert.equal(provjeriRadnoVrijeme("", ""), "");
  assert.match(provjeriRadnoVrijeme("06:00", ""), /od i do/);
  assert.match(provjeriRadnoVrijeme("14:00", "06:00"), /nakon početka/);
  assert.equal(provjeriRadnoVrijeme("06:00", "14:00"), "");
});

test("redoslijed i prošle obavijesti", () => {
  const l = [{ id: 1, vrsta: "subota", datum: "2026-10-03" }, { id: 2, vrsta: "produzeno", od: "2026-12-14", do: "2026-12-18" }, { id: 3, vrsta: "subota", datum: "2026-12-12" }];
  assert.deepEqual(poredajObavijesti(l).map((o) => o.id), [2, 3, 1]);
  assert.equal(jeProsla(l[0], "2026-12-11"), true);
  assert.equal(jeProsla(l[1], "2026-12-18"), false, "zadnji dan razdoblja još nije prošao");
  assert.equal(jeProsla(l[1], "2026-12-19"), true);
});
