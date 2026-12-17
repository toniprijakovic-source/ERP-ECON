import test from "node:test";
import assert from "node:assert/strict";
import { sadrzajKarticeOperatera, kodIzKarticeOperatera, karticeZaIspis, PREFIKS_KARTICE_OPERATERA } from "./karticaOperatera.js";

test("sadržaj kartice: prefiks + kod velikim slovima, bez poveznice", () => {
  assert.equal(PREFIKS_KARTICE_OPERATERA, "OP:");
  assert.equal(sadrzajKarticeOperatera("ahor01"), "OP:AHOR01");
  assert.equal(sadrzajKarticeOperatera("  BKUL02 "), "OP:BKUL02");
  assert.equal(sadrzajKarticeOperatera(""), "");
  assert.equal(sadrzajKarticeOperatera(undefined), "");
});

test("obrat: iz skeniranog teksta dobije se kod", () => {
  assert.equal(kodIzKarticeOperatera("OP:AHOR01"), "AHOR01");
  assert.equal(kodIzKarticeOperatera("op:ahor01\n"), "AHOR01");
  assert.equal(kodIzKarticeOperatera(sadrzajKarticeOperatera("x7")), "X7");
  assert.equal(kodIzKarticeOperatera("OP:"), null);
  assert.equal(kodIzKarticeOperatera("https://primjer.test/?sav=1~a~"), null);
  assert.equal(kodIzKarticeOperatera(""), null);
});

test("popis za ispis: bez koda i dupli kod se ne ispisuju", () => {
  const r = karticeZaIspis([
    { id: "a", ime: "Ana", prezime: "Horvat", rfidKod: "AHOR01" },
    { id: "b", ime: "Ivo", prezime: "Kos", rfidKod: "" },
    { id: "c", ime: "Iva", prezime: "Kos", rfidKod: "ikos01" },
    { id: "d", ime: "Ita", prezime: "Kos", rfidKod: "IKOS01 " },
  ]);
  assert.deepEqual(r.map((x) => [x.id, x.kod, x.problem]), [
    ["a", "AHOR01", ""],
    ["b", "", "nema kiosk kod"],
    ["c", "IKOS01", "isti kod ima još netko"],
    ["d", "IKOS01", "isti kod ima još netko"],
  ]);
  assert.deepEqual(karticeZaIspis(null), []);
});
