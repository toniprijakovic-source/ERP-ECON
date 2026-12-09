// Plan kupaonica: tjedni za prikaz i A3 (pon–pet, vikend samo s nalozima, prijelaz godine), legenda i boje po projektu, prijedlog proizvodnih
// brojeva iz Typenaufstellunga (tip → pod/stranica iz postojećih brojeva ili po oznaci, datum iz plana, stil broja) i izrada A3 PDF-a.
// Izmišljeni podaci.
import test from "node:test";
import assert from "node:assert/strict";
import { tjedniPlana, legendaPlana, isoTjedan, prijedlogIzTypena, noviIzPrijedloga, brojNovogPB, kodProjekta } from "./planKupaonica.js";
import { definicijaPdfPlanaKupaonica, nazivPdfPlanaKupaonica } from "./pdfPlanKupaonica.js";

const n = (nalog, datum, extra = {}) => { const [prefiks, kod, broj] = nalog.split("-"); return { nalog, prefiks, kod, broj, datum, ...extra }; };
const nalozi = [n("500-099-001", "2026-12-28", { sifra: "RN 180-900", typ: "Typ A" }), n("500-099-002", "2026-12-28", { sifra: "RN 180-900" }), n("500-098-001", "2027-01-02", { sifra: "RN 180-800", typ: "B1" }), n("500-099-003", "2027-01-05", { sifra: "RN 180-900" })];
const tjedni = [{ od: "2026-12-28", ukupnoPdf: 3, procitano: 3 }, { od: "2027-01-04", ukupnoPdf: 1, procitano: 1 }];

test("tjedni: pon–pet, subota samo s nalozima, prijelaz godine, ISO tjedan", () => {
  const t = tjedniPlana(nalozi, tjedni);
  assert.equal(t.length, 2);
  assert.equal(t[0].kw, 53);
  assert.equal(isoTjedan("2027-01-04"), 1);
  assert.deepEqual(t[0].dani.map((d) => d.naziv), ["pon 28.12.", "uto 29.12.", "sri 30.12.", "čet 31.12.", "pet 01.01.", "sub 02.01."]);
  assert.equal(t[0].naslov, "KW53 (28.12.–02.01.2027)");
  assert.equal(t[0].dani[0].nalozi.map((x) => x.nalog).join(","), "500-099-001,500-099-002");
  assert.equal(t[0].ukupno, 3);
  assert.equal(t[1].dani.length, 5);
  assert.equal(t[1].ukupno, 1);
});

test("legenda: jedan redak po projektu, RN oznaka, različite boje", () => {
  const l = legendaPlana(nalozi);
  assert.deepEqual(l.map((x) => `${x.oznaka}|${x.sifra}`), ["500-098|RN 180-800", "500-099|RN 180-900"]);
  assert.notEqual(l[0].boja, l[1].boja);
});

test("A3: tablica po tjednu, tip ispod naloga, bez brojeva u zagradama, naziv datoteke", () => {
  const d = definicijaPdfPlanaKupaonica({ datum: "2026-12-08", nalozi, tjedni });
  assert.equal(d.pageSize, "A3");
  assert.equal(d.pageOrientation, "landscape");
  const tekst = JSON.stringify(d.content);
  assert.match(tekst, /KW53 \(28\.12\.–02\.01\.2027\)/);
  assert.match(tekst, /"500-099-001".*"Typ A"/);
  assert.match(tekst, /Ukupno naloga: 3/);
  assert.match(tekst, /500-098 – RN 180-800/);
  assert.doesNotMatch(tekst, /\(\d+\)|\(A\)/);
  assert.equal(nazivPdfPlanaKupaonica("2026-12-08"), "Plan_Proizvodnje_08_12_2026_A3.pdf");
});

const projekt = () => ({
  naziv: "Kupac Test (500-099)",
  stavkePod: [{ id: "p-a", oznaka: "A1 " }, { id: "p-a-gs", oznaka: "A1-GS" }, { id: "p-c", oznaka: "C" }],
  stavkeKomplet: [{ id: "s-a1", oznaka: "A1" }, { id: "s-a1gs", oznaka: "A1 GS" }, { id: "s-c", oznaka: "Typ C" }],
  proizvodniBrojevi: [{ id: "pb1", broj: "001", podId: "p-a", stranicaId: "s-a1" }, { id: "pb9", broj: "009", podId: "p-c", stranicaId: "s-c" }],
});
const typen = [{ broj: "001", typ: "A1" }, { broj: "002", typ: "A1" }, { broj: "003", typ: "C" }, { broj: "004", typ: "A1 GS" }, { broj: "005", typ: "X9" }, { broj: "009", typ: "Z5" }];

test("prijedlog: tip iz postojećih brojeva, po oznaci, nepoznat; datum iz plana; brojevi kojih nema u Typenaufstellungu", () => {
  assert.equal(kodProjekta(projekt()), "99");
  const p = prijedlogIzTypena(projekt(), typen, [n("500-099-002", "2027-01-11"), n("500-098-003", "2027-01-12")]);
  const t = Object.fromEntries(p.tipovi.map((x) => [x.typ, x]));
  assert.deepEqual([t.A1.podId, t.A1.stranicaId, t.A1.izvor, t.A1.komada], ["p-a", "s-a1", "oznaka", 2]);
  assert.deepEqual([t.Z5.podId, t.Z5.stranicaId, t.Z5.izvor], ["p-c", "s-c", "erp"], "tip bez oznake u normativu: kako je upisan postojeći broj");
  assert.equal(t["A1 GS"].podId, "p-a-gs", "GS tip dobiva GS pod");
  assert.deepEqual([t.C.podId, t.C.stranicaId, t.C.izvor], ["p-c", "s-c", "oznaka"]);
  assert.equal(t["A1 GS"].stranicaId, "s-a1gs");
  assert.equal(t.X9.izvor, "");
  const r = Object.fromEntries(p.redovi.map((x) => [x.broj, x]));
  assert.equal(r["001"].postoji, true);
  assert.equal(r["002"].postoji, false);
  assert.equal(r["002"].datum, "2027-01-11");
  assert.equal(r["003"].datum, "", "drugi projekt iz plana se ne miješa");
  assert.deepEqual(p.visak.map((b) => b.broj), []);
  assert.deepEqual(prijedlogIzTypena(projekt(), typen.slice(0, 2), []).visak.map((b) => b.broj), ["009"]);
});

test("razlika: postojeći broj s drugim podom/stranicom od većine istog tipa", () => {
  const pr = projekt();
  pr.proizvodniBrojevi.push({ id: "pb2", broj: "2", podId: "p-a", stranicaId: "s-a1" }, { id: "pb4", broj: "4", podId: "p-c", stranicaId: "s-a1" }, { id: "pb5", broj: "5", podId: "p-a", stranicaId: "s-a1" });
  const p = prijedlogIzTypena(pr, [{ broj: "001", typ: "A1" }, { broj: "002", typ: "A1" }, { broj: "004", typ: "A1" }], []);
  assert.equal(p.redovi.find((x) => x.broj === "004").razlika, true);
  assert.equal(p.redovi.find((x) => x.broj === "001").razlika, false);
});

test("novi brojevi: samo nepostojeći s podom i stranicom, odabir korisnika ima prednost, stil broja projekta", () => {
  const p = prijedlogIzTypena(projekt(), typen, [n("500-099-002", "2027-01-11")]);
  const novi = noviIzPrijedloga(p, { X9: { podId: "p-c", stranicaId: "s-c" }, C: { podId: "p-a" } }, ["001", "009"]);
  assert.deepEqual(novi, [
    { broj: "002", podId: "p-a", stranicaId: "s-a1", datum: "2027-01-11" },
    { broj: "003", podId: "p-a", stranicaId: "s-c", datum: "" },
    { broj: "004", podId: "p-a-gs", stranicaId: "s-a1gs", datum: "" },
    { broj: "005", podId: "p-c", stranicaId: "s-c", datum: "" },
  ]);
  assert.equal(brojNovogPB("013", ["1", "12", "24"]), "13");
  assert.equal(brojNovogPB("7", ["001", "010"]), "007");
  assert.equal(brojNovogPB("7", []), "007");
});
