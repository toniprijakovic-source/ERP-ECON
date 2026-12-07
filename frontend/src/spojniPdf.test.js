import { test } from "node:test";
import assert from "node:assert/strict";
import { parsirajBroj, izvuciSaStranice, izvuciSpojneIzPdfa, prijedlogUvoza, spojiUvoz } from "./spojniPdf.js";

// Izmišljene stavke u obliku kakav daje pdf.js (x, y lijevi donji kut, w širina; y raste prema gore).
const zaglavlje = (x0, y, redoslijed) => {
  const sirine = { "Poz.": 14, Konfiguracija: 45, Material: 28, Težina: 21, Opis: 15, "Kom.": 17 };
  let x = x0;
  return redoslijed.map((s) => { const i = { s, x, y, w: sirine[s] || 20 }; x += i.w + 25; return i; });
};
const pod = (h, naziv, y, s, w = 10) => ({ s, x: h.x + h.w / 2 - w / 2, y, w });

test("parsirajBroj", () => {
  assert.equal(parsirajBroj("0.11"), 0.11);
  assert.equal(parsirajBroj("2,09kg"), 2.09);
  assert.equal(parsirajBroj(" 34 "), 34);
  assert.equal(parsirajBroj("-"), null);
  assert.equal(parsirajBroj("1,5 mm"), null);
  assert.equal(parsirajBroj(""), null);
});

test("više tablica u istom retku, različit redoslijed stupaca", () => {
  const a = zaglavlje(80, 170, ["Poz.", "Konfiguracija", "Material", "Težina", "Opis", "Kom."]);
  const b = zaglavlje(420, 170, ["Konfiguracija", "Kom.", "Material", "Opis", "Težina"]);
  const h = (z, s) => z.find((i) => i.s === s);
  const stavke = [
    ...a, ...b,
    pod(h(a, "Konfiguracija"), "", 150, "XP-01", 32), pod(h(a, "Material"), "", 154, "Pocinčani lim", 45), pod(h(a, "Material"), "", 147, "2 mm", 19),
    pod(h(a, "Težina"), "", 150, "0.11", 14), pod(h(a, "Kom."), "", 150, "12", 8), pod(h(a, "Opis"), "", 150, "(Spojni profil za", 55),
    pod(h(b, "Konfiguracija"), "", 151, "XP-02", 32), pod(h(b, "Kom."), "", 151, "-", 3), pod(h(b, "Težina"), "", 151, "2,09kg", 22),
    { s: "Dokumentenstatus: Freigegeben", x: 1000, y: 99, w: 100 },
  ];
  const r = izvuciSaStranice(stavke);
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].naziv, r[0].masaJed, r[0].kolicina, r[0].napomene.length], ["XP-01", 0.11, 12, 0]);
  assert.deepEqual([r[1].naziv, r[1].masaJed, r[1].kolicina], ["XP-02", 2.09, null]);
  assert.ok(r[1].napomene[0].includes("nije upisana"));
});

test("tablice na različitim visinama i zaglavlje lista ispod tablice se ne čita kao profil", () => {
  const a = zaglavlje(100, 166, ["Poz.", "Konfiguracija", "Kom.", "Material", "Težina", "Opis"]);
  const b = zaglavlje(650, 128, ["Poz.", "Konfiguracija", "Kom.", "Material", "Opis", "Težina"]);
  const h = (z, s) => z.find((i) => i.s === s);
  const stavke = [
    ...a, ...b,
    pod(h(a, "Konfiguracija"), "", 143, "XS-01", 33), pod(h(a, "Kom."), "", 143, "34", 8), pod(h(a, "Težina"), "", 143, "0.71", 14),
    pod(h(b, "Konfiguracija"), "", 111, "Lim X", 40), pod(h(b, "Kom."), "", 111, "34", 8),
    pod(h(b, "Konfiguracija"), "", 99, "Vrsta dokumenta", 53), pod(h(b, "Težina"), "", 98, "Mjerilo", 21),
  ];
  const r = izvuciSaStranice(stavke);
  assert.deepEqual(r.map((x) => [x.naziv, x.kolicina]), [["XS-01", 34], ["Lim X", 34]]);
  assert.ok(r[1].napomene.includes("težina nije upisana"));
});

test("više redaka u jednoj tablici", () => {
  const a = zaglavlje(100, 200, ["Konfiguracija", "Kom.", "Težina"]);
  const h = (s) => a.find((i) => i.s === s);
  const stavke = [...a,
    pod(h("Konfiguracija"), "", 185, "R-01", 20), pod(h("Kom."), "", 185, "4", 5), pod(h("Težina"), "", 185, "0.5", 10),
    pod(h("Konfiguracija"), "", 172, "R-02", 20), pod(h("Kom."), "", 172, "6", 5), pod(h("Težina"), "", 172, "0.7", 10)];
  assert.deepEqual(izvuciSaStranice(stavke).map((x) => [x.naziv, x.kolicina, x.masaJed]), [["R-01", 4, 0.5], ["R-02", 6, 0.7]]);
});

test("zamjenski način: Naziv i Broj komada iz zaglavlja lista", () => {
  const stavke = [
    { s: "Broj komada", x: 446, y: 110, w: 55 }, { s: "136", x: 528, y: 110, w: 16 },
    { s: "Naziv", x: 270, y: 72, w: 18 }, { s: "XK04", x: 275, y: 58, w: 33 }, { s: "Izradio", x: 165, y: 73, w: 21 },
  ];
  const r = izvuciSaStranice(stavke);
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].naziv, r[0].kolicina, r[0].masaJed], ["XK04", 136, null]);
  assert.ok(r[0].napomene[0].includes("provjeri"));
  assert.deepEqual(izvuciSaStranice([{ s: "nešto", x: 1, y: 1, w: 5 }]), []);
});

test("izvor sa stranicom, prijedlog uvoza i spajanje u popis", () => {
  const a = zaglavlje(100, 200, ["Konfiguracija", "Kom.", "Težina"]);
  const h = (s) => a.find((i) => i.s === s);
  const str = (naziv, kom) => ({ stavke: [...a, pod(h("Konfiguracija"), "", 185, naziv, 20), pod(h("Kom."), "", 185, kom, 5), pod(h("Težina"), "", 185, "0.5", 10)] });
  const retci = [
    ...izvuciSpojneIzPdfa([{ broj: 1, ...str("A-1", "4") }, { broj: 2, ...str("A-2", "-") }], "A.pdf"),
    ...izvuciSpojneIzPdfa([{ broj: 1, ...str("a-1", "9") }], "B.pdf"),
  ];
  assert.deepEqual(retci.map((r) => r.izvor), ["A.pdf, str. 1", "A.pdf, str. 2", "B.pdf"]);
  const p = prijedlogUvoza(retci, [{ id: "s1", naziv: "A-1", masaJed: 0.4, kolicina: 2 }]);
  assert.deepEqual(p.map((x) => x.odabran), [true, false, false]); // drugi bez količine, treći isti naziv
  assert.ok(p[0].napomene.some((n) => n.includes("već postoji")));
  assert.ok(p[2].napomene.some((n) => n.includes("isti naziv")));
  let n = 0;
  const s = spojiUvoz([{ id: "s1", naziv: "A-1", masaJed: 0.4, kolicina: 2 }], [{ naziv: "A-1", masaJed: "0,5", kolicina: "4" }, { naziv: "B-7", masaJed: "", kolicina: "3" }], () => `n${++n}`);
  assert.equal(s.dodano, 1);
  assert.equal(s.azurirano, 1);
  assert.deepEqual(s.spojniProfili, [{ id: "s1", naziv: "A-1", masaJed: 0.5, kolicina: 4 }, { id: "n1", naziv: "B-7", masaJed: 0, kolicina: 3 }]);
});
