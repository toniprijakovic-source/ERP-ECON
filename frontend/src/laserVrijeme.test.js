// Provjere vremena laserskog rezanja. Pokretanje: `npm test` u mapi frontend. Svi parametri su izmišljeni.
import test from "node:test";
import assert from "node:assert/strict";
import {
  prazniParametriLasera, normalizirajParametre, parametriReza, vrijemeRezaMin, pripremaLimaMinPoKomadu, pripremaSipkeMinPoKomadu,
  debljinaIzKataloga, opsegProfila, ravniKrajevi, laserStavke, laserStavkeMin, laserMinPozicije, pozicijaSLaserom, vrijemeStavkeLasera,
  laserRucnoZa, ukupnoZaPripremu, debljinaIzImenaDatoteke,
} from "./laserVrijeme.js";

const C = "Konstrukcijski čelik", N = "Nehrđajući čelik";
const parametri = {
  plocasti: {
    redovi: [
      { grupa: C, debljinaMM: 2, brzinaMmS: 100, probijanjeS: 1 },
      { grupa: C, debljinaMM: 10, brzinaMmS: 20, probijanjeS: 5 },
      { grupa: N, debljinaMM: 2, brzinaMmS: 50, probijanjeS: 2 },
      { grupa: C, debljinaMM: 0, brzinaMmS: 10, probijanjeS: 1 },
    ],
    pripremaMinPoPloci: 9, plocaDuzinaMM: 3000, plocaSirinaMM: 1500,
  },
  cijevni: { redovi: [{ grupa: C, debljinaMM: 3, brzinaMmS: 40, probijanjeS: 1.5 }], pripremaMinPoSipki: 6, duljinaSipkeMM: 6000 },
};
const grupaZa = (id) => (id === "inox" ? N : id === "alu" ? "Aluminij" : C);
const katalog = [
  { id: "lim3", tip: "Lim", oznaka: "Lim 3 mm", jedinica: "kg/m2", vrijednost: 23.55 },
  { id: "kv", tip: "Kvadratna cijev", oznaka: "40×40×3", jedinica: "kg/m", vrijednost: 3.4 },
  { id: "pr", tip: "Pravokutna cijev", oznaka: "60x40x2,5", jedinica: "kg/m", vrijednost: 3.7 },
  { id: "ok", tip: "Okrugla cijev", oznaka: "Ø48.3×2.6", jedinica: "kg/m", vrijednost: 2.9 },
  { id: "pl", tip: "Plosnato", oznaka: "50×8", jedinica: "kg/m", vrijednost: 3.1 },
  { id: "hea", tip: "HEA", oznaka: "HEA 100", jedinica: "kg/m", vrijednost: 16.7 },
  { id: "kom", tip: "Ostalo", oznaka: "Luk", jedinica: "kg/kom", vrijednost: 1 },
];

test("zadani i normalizirani parametri", () => {
  assert.deepEqual(normalizirajParametre(null), prazniParametriLasera());
  const n = normalizirajParametre({ plocasti: { redovi: [{ debljinaMM: "2,5", brzinaMmS: "30" }] } });
  assert.equal(n.plocasti.redovi[0].debljinaMM, 2.5);
  assert.equal(n.plocasti.redovi[0].grupa, C);
  assert.equal(n.plocasti.plocaDuzinaMM, 3000);
  assert.equal(n.cijevni.duljinaSipkeMM, 6000);
});

test("parametri po debljini: točno, između, izvan raspona, zamjenska grupa", () => {
  assert.deepEqual(parametriReza(parametri, "plocasti", C, 2), { brzinaMmS: 100, probijanjeS: 1, izvanRaspona: false, zamjenskaGrupa: false });
  const sred = parametriReza(parametri, "plocasti", C, 6);
  assert.equal(sred.brzinaMmS, 60);
  assert.equal(sred.probijanjeS, 3);
  assert.equal(parametriReza(parametri, "plocasti", C, 1).izvanRaspona, true);
  assert.equal(parametriReza(parametri, "plocasti", C, 1).brzinaMmS, 100);
  assert.equal(parametriReza(parametri, "plocasti", C, 12).brzinaMmS, 20);
  assert.equal(parametriReza(parametri, "plocasti", N, 5).brzinaMmS, 50);
  const alu = parametriReza(parametri, "plocasti", "Aluminij", 2);
  assert.equal(alu.zamjenskaGrupa, true);
  assert.equal(alu.brzinaMmS, 100);
  assert.equal(parametriReza({}, "plocasti", C, 2), null);
  assert.equal(parametriReza(parametri, "cijevni", N, 3).zamjenskaGrupa, true);
});

test("vrijeme reza = rez/brzina + probijanja × s", () => {
  assert.equal(vrijemeRezaMin(6000, 6, { brzinaMmS: 100, probijanjeS: 1 }), 1.1);
  assert.equal(vrijemeRezaMin(100, 0, null), null);
  assert.equal(vrijemeRezaMin(100, 0, { brzinaMmS: 0, probijanjeS: 1 }), null);
});

test("priprema lima i šipke razmjerno udjelu", () => {
  assert.equal(pripremaLimaMinPoKomadu(1500 * 1500, 0, parametri), 4.5);
  assert.ok(Math.abs(pripremaLimaMinPoKomadu(1500 * 1500, 10, parametri) - 4.95) < 1e-9);
  assert.equal(pripremaSipkeMinPoKomadu(3000, 0, parametri), 3);
  assert.equal(pripremaLimaMinPoKomadu(1000, 0, {}), 0);
  assert.equal(pripremaSipkeMinPoKomadu(1000, 0, {}), 0);
});

test("debljina i opseg iz kataloga", () => {
  assert.equal(debljinaIzKataloga(katalog[0]), 3);
  assert.equal(debljinaIzKataloga(katalog[1]), 3);
  assert.equal(debljinaIzKataloga(katalog[2]), 2.5);
  assert.equal(debljinaIzKataloga(katalog[3]), 2.6);
  assert.equal(debljinaIzKataloga(katalog[4]), 8);
  assert.equal(debljinaIzKataloga(katalog[5]), null);
  assert.equal(debljinaIzKataloga(null), null);
  assert.equal(opsegProfila(katalog[1]), 160);
  assert.equal(opsegProfila(katalog[2]), 200);
  assert.ok(Math.abs(opsegProfila(katalog[3]) - Math.PI * 48.3) < 1e-9);
  assert.equal(opsegProfila(katalog[5]), null);
  assert.deepEqual(ravniKrajevi(katalog[1]), { rezMm: 320, probijanja: 2 });
  assert.equal(debljinaIzKataloga({ tip: "Kvadratna cijev", oznaka: "40x40x3 S355" }), 3);
  assert.equal(opsegProfila({ tip: "Pravokutna cijev", oznaka: "60×40×2 EN 10219" }), 200);
  assert.equal(ravniKrajevi(katalog[5]), null);
});

test("laser stavke po vrsti kataloga", () => {
  assert.equal(laserStavke({ nacinMase: "katalog", katalogId: "lim3" }, katalog), "plocasti");
  assert.equal(laserStavke({ nacinMase: "katalog", katalogId: "hea" }, katalog), "cijevni");
  assert.equal(laserStavke({ nacinMase: "katalog", katalogId: "kom" }, katalog), null);
  assert.equal(laserStavke({ nacinMase: "rucno" }, katalog), null);
});

const ctx = { katalog, grupaZa, parametri };
test("minute stavke: rez + priprema lima, nedostaje debljina ili parametar", () => {
  // lim 3 mm → brzina 90 mm/s, probijanje 1,5 s; 900 mm / 90 = 10 s + 2 × 1,5 s = 13 s; priprema 1500×1500 = pola ploče × 9 min
  const s = { nacinMase: "katalog", katalogId: "lim3", kvaliteta: "celik", sirinaMM: 1500, duzinaMM: 1500, rezMm: 900, probijanja: 2, komada: 2 };
  const x = laserStavkeMin(s, ctx);
  assert.equal(x.laser, "plocasti");
  assert.ok(Math.abs(x.rezMin - 13 / 60) < 1e-9);
  assert.equal(x.pripremaMin, 4.5);
  assert.equal(laserStavkeMin({ ...s, rezMm: 0, probijanja: 0 }, ctx), null);
  assert.equal(laserStavkeMin({ nacinMase: "katalog", katalogId: "hea", rezMm: 100 }, ctx).razlog, "debljina");
  assert.equal(laserStavkeMin({ nacinMase: "katalog", katalogId: "hea", rezMm: 100, debljinaLaserMM: 5 }, ctx).min != null, true);
  assert.equal(laserStavkeMin(s, { ...ctx, parametri: {} }).razlog, "parametri");
});

test("minute pozicije zbrajaju stavke × komada po laseru (0,01 min)", () => {
  const p = { operacijeMin: { laserLimovi: 0, laserProfili: 0 }, stavke: [
    { nacinMase: "katalog", katalogId: "lim3", kvaliteta: "celik", sirinaMM: 1500, duzinaMM: 1500, rezMm: 900, probijanja: 2, komada: 2 },
    { nacinMase: "katalog", katalogId: "kv", kvaliteta: "celik", dimenzija: 3, rezMm: 320, probijanja: 2, komada: 1 },
    { nacinMase: "katalog", katalogId: "hea", kvaliteta: "celik", dimenzija: 2 },
    { nacinMase: "rucno", masaJed: 4 },
  ] };
  const r = laserMinPozicije(p, ctx);
  assert.equal(r.laserLimovi.min, Math.round((13 / 60 + 4.5) * 2 * 100) / 100);
  assert.equal(r.laserLimovi.nedostaje, 0);
  // cijev 40×40×3: 320/40 = 8 s + 2 × 1,5 = 11 s; priprema 3000/6000 × 6 = 3 min; HEA bez reza se ne broji (pila)
  assert.equal(r.laserProfili.min, Math.round((11 / 60 + 3) * 100) / 100);
  assert.equal(r.laserProfili.nedostaje, 0);
  const nova = pozicijaSLaserom(p, ctx);
  assert.equal(nova.operacijeMin.laserLimovi, r.laserLimovi.min);
  assert.equal(nova.operacijeMin.laserProfili, r.laserProfili.min);
  assert.deepEqual(nova.laserRucno, { laserLimovi: false, laserProfili: false });
  // drugi prolaz ne mijenja ništa (ista referenca)
  assert.equal(pozicijaSLaserom(nova, ctx), nova);
});

test("ručno upisane minute se ne prepisuju; izričit izbor i brisanje podataka", () => {
  const stavke = [{ nacinMase: "katalog", katalogId: "kv", kvaliteta: "celik", dimenzija: 3, rezMm: 320, probijanja: 2, komada: 1 }];
  const rucna = { operacijeMin: { laserProfili: 30 }, stavke };
  assert.equal(laserRucnoZa(rucna, "laserProfili"), true);
  assert.equal(pozicijaSLaserom(rucna, ctx), rucna);
  const ukljucena = pozicijaSLaserom({ ...rucna, laserRucno: { laserProfili: false } }, ctx);
  assert.equal(ukljucena.operacijeMin.laserProfili, Math.round((11 / 60 + 3) * 100) / 100);
  const izricitoRucno = { operacijeMin: { laserProfili: 0 }, laserRucno: { laserProfili: true }, stavke };
  assert.equal(pozicijaSLaserom(izricitoRucno, ctx), izricitoRucno);
  // obrisan rez: automatski upisane minute se brišu i izbor se zaboravlja
  const bezReza = pozicijaSLaserom({ ...ukljucena, stavke: [{ ...stavke[0], rezMm: 0, probijanja: 0 }] }, ctx);
  assert.equal(bezReza.operacijeMin.laserProfili, 0);
  assert.equal(bezReza.laserRucno.laserProfili, undefined);
  // ručno upisane minute bez podataka za laser ostaju
  const samoRucno = { operacijeMin: { laserProfili: 12 }, laserRucno: { laserProfili: true }, stavke: [] };
  assert.equal(pozicijaSLaserom(samoRucno, ctx), samoRucno);
});

test("lim bez reza u poziciji s laserom za limove = nepotpuno, minute se ne upisuju", () => {
  const p = { operacijeMin: { laserLimovi: 0 }, stavke: [
    { nacinMase: "katalog", katalogId: "lim3", kvaliteta: "celik", sirinaMM: 500, duzinaMM: 500, rezMm: 2000, probijanja: 1, komada: 1 },
    { nacinMase: "katalog", katalogId: "lim3", kvaliteta: "celik", sirinaMM: 1000, duzinaMM: 1000, komada: 2 },
  ] };
  assert.equal(laserMinPozicije(p, ctx).laserLimovi.nedostaje, 1);
  assert.equal(pozicijaSLaserom(p, ctx), p);
  const bezPar = { operacijeMin: { laserLimovi: 0 }, stavke: [p.stavke[0]] };
  assert.equal(pozicijaSLaserom(bezPar, { ...ctx, parametri: {} }), bezPar);
  const stara = { operacije: { laserLimovi: 2 }, stavke: p.stavke };
  assert.equal(pozicijaSLaserom(stara, ctx), stara);
  const bezLasera = { operacijeMin: { laserLimovi: 5 }, stavke: [{ nacinMase: "rucno", masaJed: 1 }] };
  assert.equal(pozicijaSLaserom(bezLasera, ctx), bezLasera);
});

test("ponuda za laser: rezanje za sve dijelove, priprema cijelih ploča podijeljena po stavkama", () => {
  const s = { tipLasera: "plocasti", brojDijelova: 10, rezMm: 900, probijanja: 2, formati: [{ duzinaMM: 3000, sirinaMM: 1500, debljinaMM: 3, komada: 1, kvaliteta: "celik" }, { duzinaMM: 1000, sirinaMM: 1000, debljinaMM: 3, komada: 1 }] };
  const r = vrijemeStavkeLasera(s, { parametri, grupaZa });
  assert.equal(r.rezanjeMin, Math.round((13 / 60) * 10 * 10) / 10);
  assert.equal(r.pripremaMin, 18);
  // deset malih dijelova 100×100 s iste ploče: ukupno jedna ploča (9 min), svaki dio 0,9 min
  const mali = Array.from({ length: 10 }, () => ({ tipLasera: "plocasti", brojDijelova: 1, rezMm: 400, probijanja: 1, formati: [{ duzinaMM: 100, sirinaMM: 100, debljinaMM: 3, komada: 1 }] }));
  const ukupno = ukupnoZaPripremu(mali);
  assert.equal(ukupno.plocasti, 100000);
  const zbroj = mali.reduce((z, x) => z + vrijemeStavkeLasera(x, { parametri, grupaZa, ukupno }).pripremaMin, 0);
  assert.ok(Math.abs(zbroj - 9) < 1e-9);
  assert.equal(vrijemeStavkeLasera(mali[0], { parametri, grupaZa }).pripremaMin, 9);
  assert.equal(ukupnoZaPripremu([{ ...mali[0], vrijemeRucno: true }]).plocasti, 0);
  const c = vrijemeStavkeLasera({ tipLasera: "cijevni", debljinaMM: 3, brojDijelova: 4, rezMm: 320, probijanja: 2, formati: [{ duzinaMM: 6000, komada: 2 }] }, { parametri, grupaZa });
  assert.equal(c.pripremaMin, 12);
  assert.equal(c.bezBrojaDijelova, false);
  const bezDijelova = vrijemeStavkeLasera({ tipLasera: "cijevni", debljinaMM: 3, rezMm: 320, probijanja: 2, formati: [{ duzinaMM: 500, komada: 20 }] }, { parametri, grupaZa });
  assert.equal(bezDijelova.bezBrojaDijelova, true);
  assert.equal(vrijemeStavkeLasera({ tipLasera: "cijevni", rezMm: 320, formati: [{ duzinaMM: 6000, komada: 1 }] }, { parametri, grupaZa }).razlog, "debljina");
  // pločasti: debljina iz formata (ona određuje i masu), polje stavke se ne koristi
  assert.equal(vrijemeStavkeLasera({ tipLasera: "plocasti", debljinaMM: 3, rezMm: 100, formati: [{ duzinaMM: 100, sirinaMM: 100, debljinaMM: 0, komada: 1 }] }, { parametri, grupaZa }).razlog, "debljina");
  assert.equal(vrijemeStavkeLasera({ tipLasera: "plocasti", formati: [] }, { parametri, grupaZa }), null);
  const bezPripreme = vrijemeStavkeLasera(s, { parametri: { plocasti: { redovi: parametri.plocasti.redovi } }, grupaZa });
  assert.equal(bezPripreme.pripremaMin, null);
});

test("debljina iz imena DXF datoteke", () => {
  assert.equal(debljinaIzImenaDatoteke("probni dio 3mm.dxf"), 3);
  assert.equal(debljinaIzImenaDatoteke("Prirubnica D200mm 5mm.dxf"), 5);
  assert.equal(debljinaIzImenaDatoteke("Ploca 250x150mm t5.dxf"), 5);
  assert.equal(debljinaIzImenaDatoteke("nosac_t=2,5.DXF"), 2.5);
  assert.equal(debljinaIzImenaDatoteke("Nosac.dxf"), 0);
  assert.equal(debljinaIzImenaDatoteke("Prirubnica 200mm.dxf"), 0);
  assert.equal(debljinaIzImenaDatoteke("dio-8 mm"), 8);
});
