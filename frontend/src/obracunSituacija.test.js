// Test obračuna po situacijama (Aufmaß / Abrechnung): ugovor, kumulativni listovi, iznos računa, fakturiranje sa snimkom, upozorenja,
// lijepljenje iz Excela. Izmišljeni podaci.
import test from "node:test";
import assert from "node:assert/strict";
import { r2, rimski, prazanObracun, ugovorObracuna, izracunLista, noviList, promijeniStatus, sazetakObracuna, stavkeIzExcela, citajBroj, kolicinaNaListu, greskeObracuna, sortiraniListovi, dostupniStatusi, kumulativnoFakturirano } from "./obracunSituacija.js";
// Pravila od 2027.: fakturira se samo potvrđen list (potvrda Bauleitunga).
const potvrdi = (l) => ({ ...l, status: "potvrdjeno", potvrdio: "Hr. Muster (Bauleitung)", datumPotvrde: "2026-09-05" });

// popustPct = popust grupe Hauptauftrag (Nachlass); listovi bez popusta računaju se kao i prije.
const obracun = (popustPct = 0) => ({
  zaglavlje: [{ oznaka: "BV:", tekst: "Musterstraße 1, Musterstadt" }],
  auftraggeber: "Kupac GmbH",
  grupe: [
    { id: "g1", naziv: "Hauptauftrag", vrsta: "ugovor", popustPct, stavke: [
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
  const u = ugovorObracuna(obracun(3));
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
  assert.match(promijeniStatus(o, l1, "fakturirano", { racunBroj: "1/1/8" }).greska, /potvrde Bauleitunga/, "iz nacrta se ne fakturira");
  assert.match(promijeniStatus(o, potvrdi(l1), "fakturirano").greska, /broj računa/);
  assert.match(promijeniStatus(o, potvrdi(l2), "fakturirano", { racunBroj: "2/1/8" }).greska, /list I/);
  const f1 = promijeniStatus(o, potvrdi(l1), "fakturirano", { racunBroj: "1/1/8", racunDatum: "2026-09-10" }).list;
  o.listovi[0] = f1;
  assert.equal(f1.snimka.ukupno, 5000);
  o.grupe[0].stavke[1].cijena = 1200; // kasnija promjena cijene
  assert.equal(izracunLista(o, f1).ukupno, 5000, "fakturirani list se ne mijenja");
  assert.equal(izracunLista(o, l2).prethodno, 5000, "bis jetzt fakturiert = snimka prethodnog");
  assert.equal(izracunLista(o, l2).ukupno, 12000);
  const f2 = promijeniStatus(o, potvrdi(l2), "fakturirano", { racunBroj: "2/1/8" }).list;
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
  o.listovi[0] = promijeniStatus(o, potvrdi(l1), "fakturirano", { racunBroj: "1/1/8", racunIznos: "4500" }).list;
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
  o.listovi.push(promijeniStatus(o, potvrdi(l1), "fakturirano", { racunBroj: "1/1/8" }).list);
  const s = sazetakObracuna(o);
  assert.equal(s.naruceno, ugovorObracuna(o).neto);
  assert.equal(s.obracunato, s.fakturirano);
  assert.ok(s.upozorenja.some((u) => u.vrsta === "nachtrag" && u.tekst.includes("NA01")));
  assert.ok(s.upozorenja.some((u) => u.vrsta === "vise" && u.tekst.includes("Geländer")));
  assert.ok(!s.upozorenja.some((u) => u.tekst.includes("Balkon Typ A")), "jednako ugovoru nije upozorenje");
});

test("potvrda Bauleitunga: ime i datum; izbornik statusa nudi fakturiranje tek nakon potvrde", () => {
  const o = obracun();
  const l1 = { ...noviList(o, "2026-09-04"), redovi: { b: [{ kolicina: 5, posto: 100 }] } };
  o.listovi.push(l1);
  assert.match(promijeniStatus(o, l1, "potvrdjeno", { datumPotvrde: "2026-09-05" }).greska, /Bauleitunga/);
  const p = promijeniStatus(o, l1, "potvrdjeno", { datumPotvrde: "2026-09-05", potvrdio: "Hr. Muster" }).list;
  assert.equal(p.potvrdio, "Hr. Muster");
  assert.equal(dostupniStatusi(l1).find((x) => x.key === "fakturirano").moze, false);
  assert.equal(dostupniStatusi(p).find((x) => x.key === "fakturirano").moze, true);
  assert.equal(dostupniStatusi(p).find((x) => x.key === "odbijeno").moze, false);
});

test("račun odbijen: povijest, otključavanje, ne ulazi u 'bis jetzt', ispravak samo s novim brojem nakon nove potvrde", () => {
  const o = obracun();
  const l1 = { ...noviList(o, "2026-09-04"), redovi: { b: [{ kolicina: 5, posto: 100 }] } };
  o.listovi.push(l1);
  const f1 = promijeniStatus(o, potvrdi(l1), "fakturirano", { racunBroj: "1/1/8", racunDatum: "2026-09-10" }).list;
  o.listovi[0] = f1;
  assert.match(promijeniStatus(o, l1, "odbijeno", { razlog: "x" }).greska, /fakturiranom/);
  assert.match(promijeniStatus(o, f1, "odbijeno", { razlog: " " }).greska, /razlog/);
  const odb = promijeniStatus(o, f1, "odbijeno", { razlog: "Menge falsch", odbijeno: "2026-09-20", zabiljezio: "Test" }).list;
  o.listovi[0] = odb;
  assert.equal(odb.status, "odbijeno");
  assert.equal(odb.racunBroj, "");
  assert.equal(odb.snimka, undefined);
  assert.deepEqual(odb.odbijeniRacuni, [{ broj: "1/1/8", datum: "2026-09-10", iznos: 5000, odbijeno: "2026-09-20", razlog: "Menge falsch", zabiljezio: "Test" }]);
  assert.equal(sazetakObracuna(o).fakturirano, 0, "odbijeni račun nije fakturirano");
  assert.ok(sazetakObracuna(o).upozorenja.some((u) => u.vrsta === "odbijeno" && u.tekst.includes("1/1/8") && u.tekst.includes("novim brojem")));
  const l2 = { ...noviList(o, "2026-10-01"), redovi: { b: [{ kolicina: 8, posto: 100 }] } };
  assert.equal(izracunLista({ ...o, listovi: [odb, l2] }, l2).prethodno, kumulativnoFakturirano(o, odb), "sljedeći list ne broji odbijeni račun kao fakturiran");
  assert.match(promijeniStatus(o, odb, "fakturirano", { racunBroj: "4/1/8" }).greska, /potvrde Bauleitunga/);
  const ponovo = promijeniStatus(o, odb, "potvrdjeno", { potvrdio: "Hr. Muster", datumPotvrde: "2026-09-25" }).list;
  assert.match(promijeniStatus(o, ponovo, "fakturirano", { racunBroj: "1/1/8" }).greska, /novi broj/);
  const f2 = promijeniStatus(o, ponovo, "fakturirano", { racunBroj: "4/1/8" }).list;
  assert.equal(f2.racunBroj, "4/1/8");
  assert.equal(f2.odbijeniRacuni.length, 1, "povijest ostaje");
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

test("avans: prijedlog 30 % ugovora, ručni iznos, odbitak razmjerno kao Zahlungsspezifikacija (RN 170-288: 176.411,76 / 52.923,53)", async () => {
  const { noviAvans, iznosAvansa, postotakAvansa, zbrojAvansa, odbitakAvansa, prijasnjiAvansi } = await import("./obracunSituacija.js");
  const o = { grupe: [{ id: "g", naziv: "Hauptauftrag", vrsta: "ugovor", popustPct: 0, stavke: [{ id: "b", tip: "stavka", pozicija: "1", opis: "Balkonanlage", jm: "psch", cijena: 176411.76, kolicina: 1 }] }], listovi: [], vorauszahlungen: [] };
  const v = noviAvans(o, "2026-07-10", "Balkonanlage - Vorauszahlung");
  assert.equal(v.osnovica, 176411.76);
  assert.equal(v.iznos, 52923.53, "30 % prijedlog");
  assert.equal(iznosAvansa(176411.76, 25), 44102.94);
  assert.equal(postotakAvansa({ osnovica: 1000, iznos: 333.33 }), 33.33, "ručno upisan iznos → postotak");
  o.vorauszahlungen.push(v);
  assert.equal(zbrojAvansa(o), 0, "bez broja računa iz Konplasta avans se još ne odbija");
  assert.equal(odbitakAvansa(o, { rb: 1 }), null);
  v.racunBroj = "6/1/3";
  assert.equal(zbrojAvansa(o), 52923.53);
  // 1. Abschlag: kumulativ 149.560,00 → odbitak 30 % = 44.868,00 (isto kao PDF kupcu i most), za platiti 104.692,00
  const l1 = { id: "l1", rb: 1, status: "fakturirano", racunBroj: "107/1/8", racunIznos: 149560, snimka: { grupe: [], ukupno: 149560, prethodno: 0, iznos: 149560 } };
  o.listovi.push(l1);
  const d1 = odbitakAvansa(o, l1);
  assert.equal(d1.odbitak, 44868);
  assert.equal(d1.zaPlatiti, 104692);
  // 2. list: kumulativ do kraja ugovora → odbija se ostatak avansa, nikad više od avansa
  const l2 = { id: "l2", rb: 2, status: "nacrt", redovi: { b: [{ kolicina: 1, posto: 100 }] } };
  o.listovi.push(l2);
  const d2 = odbitakAvansa(o, l2);
  assert.equal(d2.odbijenoUkupno, 52923.53);
  assert.equal(d2.odbitak, r2(52923.53 - 44868));
  const v2 = { id: "av2", rb: 2, iznos: 1000, racunBroj: "9/1/3" };
  assert.equal(prijasnjiAvansi({ vorauszahlungen: [v, v2] }, v2), 52923.53, "bis jetzt fakturiert na drugom A-Konto računu");
});

test("ručni iznos ugovora: vrijedi za naručeno, prijedlog avansa i odbitak (kad se ugovor ne poklapa sa stavkama)", async () => {
  const { ugovorenaVrijednost, noviAvans, odbitakAvansa } = await import("./obracunSituacija.js");
  const o = { grupe: [{ id: "g", naziv: "Hauptauftrag", vrsta: "ugovor", popustPct: 0, stavke: [{ id: "b", tip: "stavka", pozicija: "1", opis: "Balkon", jm: "Stk", cijena: 1000, kolicina: 10 }] }], listovi: [], vorauszahlungen: [] };
  assert.equal(ugovorenaVrijednost(o), 10000, "bez ručnog iznosa = po stavkama");
  o.ugovorenaVrijednost = 12000;
  assert.equal(ugovorenaVrijednost(o), 12000);
  assert.equal(sazetakObracuna(o).naruceno, 12000);
  assert.equal(sazetakObracuna(o).narucenoPoStavkama, 10000);
  assert.equal(sazetakObracuna(o).narucenoRucno, true);
  const v = noviAvans(o, "2026-12-11");
  assert.equal(v.osnovica, 12000);
  assert.equal(v.iznos, 3600, "30 % ručnog iznosa ugovora");
  o.vorauszahlungen.push({ ...v, racunBroj: "9/1/3" });
  const l1 = { id: "l1", rb: 1, status: "fakturirano", racunBroj: "1/1/8", racunIznos: 6000, snimka: { grupe: [], ukupno: 6000, prethodno: 0, iznos: 6000 } };
  o.listovi.push(l1);
  assert.equal(odbitakAvansa(o, l1).odbitak, 1800, "3.600 × 6.000 / 12.000");
  o.ugovorenaVrijednost = 0;
  assert.equal(sazetakObracuna(o).narucenoRucno, false);
});

test("zaglavlje iz projekta: BV i Gewerk iz Osnovnih podataka imaju prednost, KST ispod BV kad nema broja narudžbe", async () => {
  const { zaglavljeSProjektom } = await import("./obracunSituacija.js");
  const zag = [{ oznaka: "BV:", tekst: "Staro" }, { oznaka: "Auftrags-Nr.:", tekst: "4500-1" }, { oznaka: "Gewerk:", tekst: "Balkon" }];
  assert.deepEqual(zaglavljeSProjektom(zag, {}), zag, "bez upisa u projektu ostaje kao u obračunu");
  const n = zaglavljeSProjektom(zag, { bv: "Novi BV 1, Musterstadt", gewerk: "Balkonanlagen", kostenstelle: "300", gewerkenummer: "66-1" });
  assert.deepEqual(n.map((z) => z.tekst), ["Novi BV 1, Musterstadt", "4500-1", "Balkonanlagen"], "BV i Gewerk zamijenjeni, broj narudžbe ostaje (nema dodatnog KST)");
  assert.equal(zag[0].tekst, "Staro", "ulaz se ne mijenja");
  const bez = zaglavljeSProjektom([], { bv: "BV X", gewerk: "G", kostenstelle: "300", gewerkenummer: "66-1" });
  assert.deepEqual(bez.map((z) => `${z.oznaka} ${z.tekst}`), ["BV: BV X", "KST: 300-66-1", "Gewerk: G"], "prazno zaglavlje: BV, KST, Gewerk");
});

test("popust grupe (Nachlass) na obračunskom listu: zbroj grupe, popust, neto; kumulativno i iznos računa nakon popusta", () => {
  const o = obracun(1);
  const l1 = { ...noviList(o, "2026-09-04"), redovi: { b: [{ kolicina: 5, posto: 80 }], x: [{ kolicina: 1, posto: 100 }] } };
  o.listovi.push(l1);
  const i1 = izracunLista(o, l1);
  assert.equal(i1.grupe[0].zbroj, 4000);
  assert.equal(i1.grupe[0].popust, 40, "1 % od 4.000");
  assert.equal(i1.grupe[0].neto, 3960);
  assert.equal(i1.grupe[1].popust, 0, "Nachtrag bez popusta");
  assert.equal(i1.ukupnoBruto, 6200);
  assert.equal(i1.ukupno, 6160, "3.960 + 2.200");
  assert.equal(i1.popust, 40);
  assert.equal(i1.iznos, 6160);
  const l2 = { ...noviList(o, "2026-10-01"), redovi: { b: [{ kolicina: 10, posto: 100 }], x: [{ kolicina: 1, posto: 100 }] } };
  o.listovi.push(l2);
  const i2 = izracunLista(o, l2);
  assert.equal(i2.ukupno, 9900 + 2200);
  assert.equal(i2.prethodno, 6160);
  assert.equal(i2.iznos, 5940, "razlika kumulativa nakon popusta");
  // stari fakturirani list (snimka bez popusta) ostaje kakav je bio
  const star = { ...l1, status: "fakturirano", snimka: { grupe: [], ukupno: 6200, prethodno: 0, iznos: 6200 }, racunIznos: 6200 };
  assert.equal(izracunLista(o, star).ukupno, 6200);
});
