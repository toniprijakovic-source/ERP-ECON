// Test obračuna po situacijama (Aufmaß / Abrechnung): ugovor, kumulativni listovi, iznos računa, fakturiranje sa snimkom, upozorenja,
// lijepljenje iz Excela. Izmišljeni podaci.
import test from "node:test";
import assert from "node:assert/strict";
import { r2, rimski, prazanObracun, ugovorObracuna, izracunLista, noviList, promijeniStatus, sazetakObracuna, stavkeIzExcela, citajBroj, kolicinaNaListu, greskeObracuna, sortiraniListovi } from "./obracunSituacija.js";

const obracun = () => ({
  zaglavlje: [{ oznaka: "BV:", tekst: "Musterstraße 1, Musterstadt" }],
  auftraggeber: "Kupac GmbH",
  grupe: [
    { id: "g1", naziv: "Hauptauftrag", vrsta: "ugovor", popustPct: 3, stavke: [
      { id: "n1", tip: "naslov", pozicija: "01.01.", opis: "Balkone" },
      { id: "b", tip: "stavka", pozicija: "01.01.0010", opis: "Balkon Typ A", jm: "Stk", cijena: 1000, kolicina: 10 },
      { id: "g", tip: "stavka", pozicija: "01.02.0010", opis: "Geländer", jm: "m", cijena: 449.83, kolicina: 36.24 },
      { id: "w", tip: "stavka", pozicija: "01.03.0010", opis: "Winkel", jm: "Stk", cijena: 50, kolicina: 6 },
    ] },
    { id: "g2", naziv: "Nachtrag 01", vrsta: "nachtrag", broj: "NA01", popustPct: 0, stavke: [{ id: "x", tip: "stavka", pozicija: "1.", opis: "Zusatz", jm: "psch", cijena: 2200, kolicina: 1 }] },
  ],
  listovi: [],
});

test("r2 zaokružuje kao Excel (pola od nule) i rimski brojevi", () => {
  assert.equal(r2(1.005), 1.01);
  assert.equal(r2(-1.005), -1.01);
  assert.equal(r2(449.83 * 41.67), 18744.42);
  assert.equal(r2(0.0000001), 0);
  assert.deepEqual([1, 4, 6, 9, 14].map(rimski), ["I", "IV", "VI", "IX", "XIV"]);
});

test("ugovor: bruto po stavkama (zaokruženo po stavci), popust po grupi, neto", () => {
  const u = ugovorObracuna(obracun());
  assert.equal(u.grupe[0].bruto, r2(10000 + 16301.84 + 300));
  assert.equal(u.grupe[0].popust, r2(u.grupe[0].bruto * 0.03));
  assert.equal(u.grupe[1].neto, 2200);
  assert.equal(u.neto, r2(u.grupe[0].neto + 2200));
});

test("listovi: kumulativno, više redova po stavci (isporučeno 80 % / montirano 95 %), iznos računa = razlika zaokruženih zbrojeva", () => {
  const o = obracun();
  const l1 = { ...noviList(o, "2026-09-04"), redovi: { b: [{ kolicina: 8, posto: 80, dodatak: "(geliefert)" }, { kolicina: 2, posto: 95, dodatak: "(montiert)" }] } };
  o.listovi.push(l1);
  const i1 = izracunLista(o, l1);
  assert.equal(i1.ukupno, r2(8 * 1000 * 0.8 + 2 * 1000 * 0.95));
  assert.equal(i1.prethodno, 0);
  assert.equal(i1.iznos, i1.ukupno);
  assert.equal(i1.grupe[0].linije.filter((l) => l.tip === "stavka" && l.stavkaId === "b").length, 2);
  assert.equal(i1.grupe[0].linije[0].tip, "naslov");
  const l2 = noviList(o, "2026-10-01");
  assert.equal(l2.rb, 2);
  assert.deepEqual(l2.redovi, l1.redovi, "novi list kreće od stanja prethodnog");
  l2.redovi.b = [{ kolicina: 10, posto: 100 }];
  l2.redovi.g = [{ kolicina: 41.67, posto: 100 }];
  o.listovi.push(l2);
  const i2 = izracunLista(o, l2);
  assert.equal(i2.prethodno, i1.ukupno);
  assert.equal(i2.ukupno, r2(10000 + 449.83 * 41.67));
  assert.equal(i2.iznos, r2(i2.ukupno - i1.ukupno));
  assert.equal(kolicinaNaListu(l1, "b"), 10);
  assert.deepEqual(sortiraniListovi({ listovi: [l2, l1] }).map((l) => l.rb), [1, 2]);
});

test("fakturiranje: traži broj računa i redoslijed; snimka ne prati kasniju promjenu cijene; povratak briše snimku", () => {
  const o = obracun();
  const l1 = { ...noviList(o, "2026-09-04"), redovi: { b: [{ kolicina: 5, posto: 100 }] } };
  o.listovi.push(l1);
  const l2 = { ...noviList(o, "2026-10-01"), redovi: { b: [{ kolicina: 10, posto: 100 }] } };
  o.listovi.push(l2);
  assert.match(promijeniStatus(o, l1, "fakturirano").greska, /broj računa/);
  assert.match(promijeniStatus(o, l2, "fakturirano", { racunBroj: "2/1/8" }).greska, /list I/);
  const f1 = promijeniStatus(o, l1, "fakturirano", { racunBroj: "1/1/8", racunDatum: "2026-09-10" }).list;
  o.listovi[0] = f1;
  assert.equal(f1.snimka.ukupno, 5000);
  o.grupe[0].stavke[1].cijena = 1200; // kasnija promjena cijene
  assert.equal(izracunLista(o, f1).ukupno, 5000, "fakturirani list se ne mijenja");
  assert.equal(izracunLista(o, l2).prethodno, 5000, "bis jetzt fakturiert = snimka prethodnog");
  assert.equal(izracunLista(o, l2).ukupno, 12000);
  const f2 = promijeniStatus(o, l2, "fakturirano", { racunBroj: "2/1/8" }).list;
  o.listovi[1] = f2;
  assert.match(promijeniStatus(o, f1, "potvrdjeno").greska, /List II/);
  const natrag = promijeniStatus(o, f2, "potvrdjeno").list;
  assert.equal(natrag.snimka, undefined);
  assert.equal(natrag.racunIznos, undefined);
  assert.equal(f2.racunIznos, 7000, "bez upisanog iznosa računa = izračun");
  assert.match(promijeniStatus(o, l1, "xyz").greska, /Nepoznat/);
});

test("stvarni iznos računa različit od izračuna: sljedeći list računa 'bis jetzt' iz stvarno fakturiranog", () => {
  const o = obracun();
  const l1 = { ...noviList(o, "2026-09-04"), redovi: { b: [{ kolicina: 5, posto: 100 }] } };
  o.listovi.push(l1);
  o.listovi[0] = promijeniStatus(o, l1, "fakturirano", { racunBroj: "1/1/8", racunIznos: "4500" }).list;
  assert.equal(o.listovi[0].racunIznos, 4500);
  const l2 = { ...noviList(o, "2026-10-01"), redovi: { b: [{ kolicina: 10, posto: 100 }] } };
  o.listovi.push(l2);
  const i2 = izracunLista(o, l2);
  assert.equal(i2.prethodno, 4500);
  assert.equal(i2.iznos, 5500);
  assert.equal(sazetakObracuna(o).fakturirano, 4500);
});

test("sažetak: naručeno neto, obračunato/fakturirano kumulativno, upozorenja za neobračunati Nachtrag i količinu preko ugovora", () => {
  const o = obracun();
  const s0 = sazetakObracuna(o);
  assert.equal(s0.obracunato, 0);
  assert.deepEqual(s0.upozorenja, []);
  const l1 = { ...noviList(o, "2026-09-04"), redovi: { b: [{ kolicina: 10, posto: 100 }], g: [{ kolicina: 41.67, posto: 100 }] } };
  o.listovi.push(promijeniStatus(o, l1, "fakturirano", { racunBroj: "1/1/8" }).list);
  const s = sazetakObracuna(o);
  assert.equal(s.naruceno, ugovorObracuna(o).neto);
  assert.equal(s.obracunato, s.fakturirano);
  assert.ok(s.upozorenja.some((u) => u.vrsta === "nachtrag" && u.tekst.includes("NA01")));
  assert.ok(s.upozorenja.some((u) => u.vrsta === "vise" && u.tekst.includes("Geländer")));
  assert.ok(!s.upozorenja.some((u) => u.tekst.includes("Balkon Typ A")), "jednako ugovoru nije upozorenje");
});

test("lijepljenje iz Excela: stavke, naslovi, hrvatski i njemački zapis brojeva, preskače zaglavlje", () => {
  const t = "Pos.\tOpis\tJM\tKol\tCijena\n01.04.\tTreppenhäuser\n01.04.0010\tTreppengeländer\tm\t36,24\t449,83\n01.01.0020\tBalkone\tStk\t19\t14.475,12 €\n\n";
  const s = stavkeIzExcela(t);
  assert.equal(s.length, 3);
  assert.equal(s[0].tip, "naslov");
  assert.deepEqual([s[1].kolicina, s[1].cijena, s[1].jm], [36.24, 449.83, "m"]);
  assert.equal(s[2].cijena, 14475.12);
  assert.deepEqual([citajBroj("1.234,56"), citajBroj("1,234.56"), citajBroj("1234.5"), citajBroj("12 345"), citajBroj("abc")], [1234.56, 1234.56, 1234.5, 12345, 0]);
});

test("prazan obračun i provjera", () => {
  const p = prazanObracun({ projekt: { naziv: "Projekt X" }, kupac: { naziv: "Kupac GmbH" } });
  assert.equal(p.zaglavlje[0].tekst, "Projekt X");
  assert.equal(p.auftraggeber, "Kupac GmbH");
  assert.equal(p.grupe[0].vrsta, "ugovor");
  const o = obracun();
  o.listovi = [{ id: "a", rb: 1, redovi: { b: [{ kolicina: 1, posto: 120 }] } }, { id: "c", rb: 1, redovi: {} }];
  const g = greskeObracuna(o);
  assert.ok(g.some((x) => x.includes("isti redni broj")));
  assert.ok(g.some((x) => x.includes("između 0 i 100")));
});
