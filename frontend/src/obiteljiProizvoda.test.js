// Provjere grupa proizvoda, prijedloga minuta i sličnih ponuda. Pokretanje: `npm test` u mapi frontend. Svi podaci su izmišljeni.
import test from "node:test";
import assert from "node:assert/strict";
import {
  prepoznajObitelj, obiteljPozicije, minuteZaKomad, zadnjeRevizije, izracunajNormeObitelji, zaokruziMin, prijedlogMinuta,
  usporedbaSPrijedlogom, primijeniPrijedlog, slicnePonude, kopijaPozicijeIzPonude, BEZ_OBITELJI, LASER_PROCJENA,
} from "./obiteljiProizvoda.js";

const OPS = ["pila", "zavarivanje", "laserLimovi"];
const masa = (p) => Number(p.kgTest) || 0;
const poz = (naziv, kg, min, extra = {}) => ({ id: naziv + kg, naziv, kolicina: 2, kgTest: kg, operacijeMin: { pila: 0, zavarivanje: 0, laserLimovi: 0, ...min }, ...extra });

test("prepoznavanje obitelji iz HR i DE naziva, konzola prije balkona, ograda prije balkona", () => {
  assert.equal(prepoznajObitelj("Balkonkonsole Typ A"), "konzola");
  assert.equal(prepoznajObitelj("Balkongeländer verzinkt"), "ograda");
  assert.equal(prepoznajObitelj("Laubengang Achse 3"), "balkon");
  assert.equal(prepoznajObitelj("Nadstrešnica ulaza"), "nadstresnica");
  assert.equal(prepoznajObitelj("HEA Träger"), "greda");
  assert.equal(prepoznajObitelj("Treppe"), null);
  assert.equal(prepoznajObitelj(""), null);
});

test("obitelj stavke: izričita, 'bez', iz naziva stavke pa iz naziva ponude", () => {
  assert.deepEqual(obiteljPozicije({ grupaProizvoda: "greda", naziv: "Geländer" }), { key: "greda", auto: false });
  assert.deepEqual(obiteljPozicije({ grupaProizvoda: BEZ_OBITELJI, naziv: "Geländer" }), { key: null, auto: false });
  assert.deepEqual(obiteljPozicije({ naziv: "Geländer" }), { key: "ograda", auto: true });
  assert.deepEqual(obiteljPozicije({ naziv: "Pos 1" }, { naziv: "Balkone Haus B" }), { key: "balkon", auto: true });
  assert.deepEqual(obiteljPozicije({ grupaProizvoda: "nepoznata", naziv: "Pos 1" }), { key: null, auto: true });
});

test("minute po komadu iz starih sati: sati × 60 / količina", () => {
  assert.deepEqual(minuteZaKomad({ kolicina: 4, operacije: { pila: 2, zavarivanje: 1 } }, ["pila", "zavarivanje"]), { pila: 30, zavarivanje: 15 });
  assert.equal(minuteZaKomad({ kolicina: 0, operacije: { pila: 2 } }, ["pila"]), null);
});

test("zadnje revizije i isključenje ponude koja se uređuje", () => {
  const ponude = [{ broj: "P-1" }, { broj: "P-1_rev2" }, { broj: "P-1_rev1" }, { broj: "P-2" }, { broj: "P-3" }];
  assert.deepEqual(zadnjeRevizije(ponude).map((p) => p.broj).sort(), ["P-1_rev2", "P-2", "P-3"]);
  assert.deepEqual(zadnjeRevizije(ponude, "P-1_rev3").map((p) => p.broj).sort(), ["P-2", "P-3"]);
});

const ponude = [
  { broj: "A", pozicije: [poz("Geländer 1", 10, { pila: 10, zavarivanje: 30 })] },           // 4 min/kg
  { broj: "B", pozicije: [poz("Geländer 2", 20, { pila: 20, zavarivanje: 60 })] },           // 4
  { broj: "C", pozicije: [poz("Geländer 3", 10, { pila: 10, zavarivanje: 50 })] },           // 6
  { broj: "D", pozicije: [poz("Geländer 4", 0, { pila: 10 }), poz("Geländer 5", 10, {})] },  // bez mase / bez minuta — ne ulaze
  { broj: "E", pozicije: [poz("Konsole", 5, { pila: 5 })] },
];

test("norme: medijan min/kg, udio operacija, samo stavke s masom i minutama", () => {
  const n = izracunajNormeObitelji(ponude, masa, OPS);
  assert.equal(n.ograda.n, 3);
  assert.equal(n.ograda.minPoKg, 4);
  assert.equal(n.ograda.ponuda, 3);
  assert.ok(Math.abs(n.ograda.udio.pila - 3 / 14) < 1e-9);
  assert.ok(Math.abs(n.ograda.udio.zavarivanje - 11 / 14) < 1e-9);
  assert.equal(n.konzola.n, 1);
  assert.equal(izracunajNormeObitelji(ponude, masa, OPS, "C").ograda.n, 2);
});

test("zaokruženje predloženih minuta", () => {
  assert.equal(zaokruziMin(0), 0);
  assert.equal(zaokruziMin(0.01), 0.05);
  assert.equal(zaokruziMin(0.33), 0.35);
  assert.equal(zaokruziMin(4.3), 4.5);
  assert.equal(zaokruziMin(12.4), 12);
});

test("prijedlog minuta: min/kg × masa po udjelu, preskočene operacije, premalo uzorka = bez prijedloga", () => {
  const n = izracunajNormeObitelji(ponude, masa, OPS);
  const pr = prijedlogMinuta({ naziv: "Geländer neu", operacijeMin: {} }, null, n, 50, OPS);
  assert.equal(pr.obitelj, "ograda");
  assert.equal(pr.poOperaciji.pila, 43); // 4 × 50 × 3/14 = 42,9
  assert.equal(pr.poOperaciji.zavarivanje, 157);
  assert.equal(pr.ukupno, 200);
  const bezPile = prijedlogMinuta({ naziv: "Geländer neu" }, null, n, 50, OPS, ["pila"]);
  assert.equal(bezPile.poOperaciji.pila, undefined);
  assert.equal(prijedlogMinuta({ naziv: "Konsole" }, null, n, 50, OPS), null); // 1 stavka < MIN_UZORAK
  assert.equal(prijedlogMinuta({ naziv: "Geländer" }, null, n, 0, OPS), null);
  assert.equal(prijedlogMinuta({ naziv: "Treppe" }, null, n, 50, OPS), null);
});

test("usporedba s prijedlogom i primjena: preskočene operacije ostaju, ostale 0 ako ih prijedlog nema", () => {
  const pr = { ukupno: 100, poOperaciji: { pila: 30, zavarivanje: 70 } };
  const p = { operacijeMin: { pila: 20, zavarivanje: 20, laserLimovi: 9 } };
  assert.equal(usporedbaSPrijedlogom(p, pr, OPS, ["laserLimovi"]).odstupa, true); // 40 prema 100
  assert.equal(usporedbaSPrijedlogom({ operacijeMin: { pila: 30, zavarivanje: 60 } }, pr, OPS).odstupa, false); // −10 %
  assert.equal(usporedbaSPrijedlogom({ operacijeMin: {} }, pr, OPS).prazno, true);
  assert.equal(usporedbaSPrijedlogom({ operacije: {} }, pr, OPS), null);
  const nova = primijeniPrijedlog({ ...p, operacijeMin: { ...p.operacijeMin, laserLimovi: 9 } }, pr, OPS, ["laserLimovi"]);
  assert.deepEqual(nova.operacijeMin, { pila: 30, zavarivanje: 70, laserLimovi: 9 });
  assert.deepEqual(primijeniPrijedlog({ operacijeMin: { pila: 5, laserLimovi: 4 } }, pr, OPS).operacijeMin, { pila: 30, zavarivanje: 70, laserLimovi: 0 });
});

test("slične ponude: kupac, obitelj, masa i naziv; ista ponuda i revizije ne ulaze", () => {
  const trenutna = { id: "t", broj: "T-1_rev1", kupacId: "k1", naziv: "Geländer Haus Lindenstraße", pozicije: [{ naziv: "Geländer", kolicina: 1, kgTest: 100 }] };
  const lista = [
    { id: "a", broj: "A-1", kupacId: "k1", naziv: "Geländer Lindenstraße", datum: "2026-05-01", pozicije: [{ naziv: "Geländer", kolicina: 1, kgTest: 110 }] },
    { id: "b", broj: "B-1", kupacId: "k2", naziv: "Carport", datum: "2026-06-01", pozicije: [{ naziv: "Carport", kolicina: 1, kgTest: 5000 }] },
    { id: "c", broj: "C-1", kupacId: "k2", naziv: "Geländer Schule", datum: "2026-07-01", pozicije: [{ naziv: "Geländer", kolicina: 1, kgTest: 300 }] },
    { id: "t0", broj: "T-1", kupacId: "k1", naziv: "Geländer Haus Lindenstraße", pozicije: [{ naziv: "Geländer", kolicina: 1, kgTest: 100 }] },
  ];
  const r = slicnePonude(trenutna, lista, masa);
  assert.deepEqual(r.map((x) => x.ponuda.id), ["a", "c"]);
  assert.ok(r[0].razlozi.includes("isti kupac"));
  assert.ok(r[0].razlozi.includes("slična masa"));
  assert.equal(r[0].masaKg, 110);
});

test("kopija stavke: novi id-evi, sati → minute po komadu, zauzeta oznaka dobiva broj", () => {
  let i = 0;
  const noviId = (p) => `${p}-${++i}`;
  const izvor = { id: "x", oznaka: "P1", kolicina: 4, operacije: { pila: 2, zavarivanje: 0, laserLimovi: 0 }, stavke: [{ id: "s1" }], dodatneOperacije: [{ id: "d", naziv: "Pjeskarenje", sati: 1 }], projektId: "pr" };
  const k = kopijaPozicijeIzPonude(izvor, { uMinutama: true, zauzeteOznake: ["P1"], noviId, opKeys: OPS });
  assert.notEqual(k.id, "x");
  assert.notEqual(k.stavke[0].id, "s1");
  assert.equal(k.oznaka, "P1 (2)");
  assert.deepEqual(k.operacijeMin, { pila: 30, zavarivanje: 0, laserLimovi: 0 });
  assert.equal(k.operacije, undefined);
  assert.equal(k.dodatneOperacije[0].minKom, 15);
  assert.equal(k.dodatneOperacije[0].sati, undefined);
  assert.equal(k.projektId, undefined);
  assert.equal(izvor.stavke[0].id, "s1"); // izvor nepromijenjen
  const uSate = kopijaPozicijeIzPonude({ oznaka: "P2", kolicina: 3, operacijeMin: { pila: 20 }, laserRucno: { laserLimovi: true }, dodatneOperacije: [{ minKom: 40 }] }, { uMinutama: false, noviId, opKeys: ["pila"] });
  assert.deepEqual(uSate.operacije, { pila: 1 });
  assert.equal(uSate.dodatneOperacije[0].sati, 2);
  assert.equal(uSate.oznaka, "P2");
});

test("prepoznavanje: HR korijeni na početku riječi, bez preglasa, glava složenice, prva riječ odlučuje", () => {
  assert.equal(prepoznajObitelj("Dogradnja hale"), null);
  assert.equal(prepoznajObitelj("Nadogradnja nadstrešnice"), "nadstresnica");
  assert.equal(prepoznajObitelj("Pristupni podest"), null);
  assert.equal(prepoznajObitelj("Ograđivanje parcele"), "ograda");
  assert.equal(prepoznajObitelj("Čelična terasa"), "balkon");
  assert.equal(prepoznajObitelj("Gelaender verzinkt"), "ograda");
  assert.equal(prepoznajObitelj("Stuetze HEB 200"), "greda");
  assert.equal(prepoznajObitelj("Traeger IPE"), "greda");
  assert.equal(prepoznajObitelj("Ueberdachung"), "nadstresnica");
  assert.equal(prepoznajObitelj("Gela\u0308nder NFD"), "ograda");
  assert.equal(prepoznajObitelj("Terrassenüberdachung"), "nadstresnica");
  assert.equal(prepoznajObitelj("Balkonüberdachung"), "nadstresnica");
  assert.equal(prepoznajObitelj("Balkon inkl. Geländer"), "balkon");
  assert.equal(prepoznajObitelj("Laubengang mit Absturzsicherung"), "balkon");
  assert.equal(prepoznajObitelj("Geländer für Balkone"), "ograda");
  assert.equal(prepoznajObitelj("Balkonska ograda"), "ograda");
  assert.equal(prepoznajObitelj("Stupovi nadstrešnice"), "greda");
  assert.equal(prepoznajObitelj("Balkonska"), "balkon");
  assert.equal(prepoznajObitelj("Balkonhalter"), "konzola");
});

test("obitelj iz naziva stavke prije opisa", () => {
  assert.equal(obiteljPozicije({ naziv: "Balkon Achse 1", opis: "inkl. Geländer und Konsolen" }).key, "balkon");
  assert.equal(obiteljPozicije({ naziv: "Pos 3", opis: "Geländer" }).key, "ograda");
});

test("norme: kvantili s interpolacijom, parni medijan, kopije iste kalkulacije broje se jednom", () => {
  const lista = [
    { broj: "A", pozicije: [poz("Geländer a", 10, { pila: 40 })] },  // 4
    { broj: "B", pozicije: [poz("Geländer b", 10, { pila: 40 }), poz("Geländer c", 10, { pila: 60 })] }, // 4 (kopija A? ne — ista masa/minute = isti otisak) i 6
    { broj: "C", pozicije: [poz("Geländer d", 20, { pila: 100 })] }, // 5
  ];
  const n = izracunajNormeObitelji(lista, masa, OPS).ograda;
  assert.equal(n.n, 3); // B/a je isti otisak kao A → jednom
  assert.equal(n.minPoKg, 5);
  assert.equal(n.p25, 4.5);
  assert.equal(n.p75, 5.5);
  const kopija = [{ broj: "A", pozicije: [poz("Geländer", 10, { pila: 40 }), poz("Geländer", 20, { pila: 80 }), poz("Geländer", 10, { pila: 60 })] },
    { broj: "A2", pozicije: [poz("Geländer", 10, { pila: 40 }), poz("Geländer", 20, { pila: 80 }), poz("Geländer", 10, { pila: 60 })] }];
  const nk = izracunajNormeObitelji(kopija, masa, OPS);
  assert.equal(nk.ograda.n, 3);
  assert.equal(nk.ograda.ponuda, 1); // kopirana ponuda nije druga potvrda
  assert.equal(prijedlogMinuta({ naziv: "Geländer" }, null, nk, 10, OPS), null); // 3 stavke, ali sve iz 1 ponude
});

test("usporedba: minute u dodatnim operacijama znače da stavka nije prazna", () => {
  const pr = { ukupno: 100, poOperaciji: { pila: 100 } };
  const u = usporedbaSPrijedlogom({ operacijeMin: {}, dodatneOperacije: [{ minKom: 30 }] }, pr, OPS);
  assert.equal(u.prazno, false);
  assert.equal(u.odstupa, true);
});

test("primjena: laser iz prijedloga dobiva oznaku procjene, pa ga izračun iz reza smije zamijeniti", async () => {
  const { laserRucnoZa } = await import("./laserVrijeme.js");
  const pr = { ukupno: 30, poOperaciji: { pila: 20, laserLimovi: 10 } };
  const nova = primijeniPrijedlog({ operacijeMin: { pila: 0, laserLimovi: 0 } }, pr, OPS, [], ["laserLimovi"]);
  assert.equal(nova.laserRucno.laserLimovi, LASER_PROCJENA);
  assert.equal(laserRucnoZa(nova, "laserLimovi"), false);
  assert.equal(laserRucnoZa({ operacijeMin: { laserLimovi: 10 } }, "laserLimovi"), true); // bez oznake = ručno
  const bez = primijeniPrijedlog({ operacijeMin: { laserLimovi: 4 }, laserRucno: { laserLimovi: LASER_PROCJENA } }, { ukupno: 5, poOperaciji: { pila: 5 } }, OPS, [], ["laserLimovi"]);
  assert.equal(bez.operacijeMin.laserLimovi, 0);
  assert.equal(bez.laserRucno.laserLimovi, undefined);
  const preskoceno = primijeniPrijedlog({ operacijeMin: { laserLimovi: 7 }, laserRucno: { laserLimovi: false } }, pr, OPS, ["laserLimovi"], ["laserLimovi"]);
  assert.equal(preskoceno.operacijeMin.laserLimovi, 7);
  assert.deepEqual(preskoceno.laserRucno, { laserLimovi: false }); // preskočeni laser ostaje kakav jest
});

test("kopija: sati bez količine kao za 1 komad, male minute bez gubitka, prazna i višestruko zauzeta oznaka", () => {
  let i = 0;
  const noviId = (p) => `${p}-${++i}`;
  const k0 = kopijaPozicijeIzPonude({ kolicina: 0, operacije: { pila: 0.5 } }, { uMinutama: true, noviId, opKeys: ["pila"] });
  assert.equal(k0.operacijeMin.pila, 30);
  const sitno = kopijaPozicijeIzPonude({ oznaka: "X", kolicina: 1, operacijeMin: { pila: 0.25 } }, { uMinutama: false, noviId, opKeys: ["pila"] });
  assert.ok(sitno.operacije.pila > 0);
  assert.equal(kopijaPozicijeIzPonude({ oznaka: "P1" }, { uMinutama: true, zauzeteOznake: ["P1", "P1 (2)"], noviId, opKeys: [] }).oznaka, "P1 (3)");
  assert.equal(kopijaPozicijeIzPonude({ kolicina: 1 }, { uMinutama: true, zauzeteOznake: [undefined], noviId, opKeys: [] }).oznaka, "Stavka (2)");
});
