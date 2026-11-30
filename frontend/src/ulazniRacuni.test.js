import test from "node:test";
import assert from "node:assert/strict";
import {
  kodOdredista, odredisteIzKoda, izracunajDijelove, preostaloStavke, greskeRaspodjele, raspodjelaCijeloNa, slicnostNaziva, predloziRaspodjelu,
  zbrojPoOdredistu, troskoviRacunaProjekta, opciRnIzExcela,
} from "./ulazniRacuni.js";

const racun = {
  broj: "R-1", iznosi: { neto: 210 },
  stavke: [{ rb: 1, naziv: "CIJEV 60X60X3 S235", kolicina: 100, jm: "kg", iznos: 200 }, { rb: 2, naziv: "VIJAK M12X40 8.8", kolicina: 10, jm: "kom", iznos: 10 }],
};

test("kod odredišta za izbornik i natrag", () => {
  for (const d of [{ odrediste: "projekt", projektId: "p1" }, { odrediste: "opci", opciId: "o1" }, { odrediste: "skladiste" }]) {
    const k = kodOdredista(d);
    const n = odredisteIzKoda(k);
    assert.equal(n.odrediste, d.odrediste);
    assert.equal(kodOdredista(n), k);
  }
  assert.equal(odredisteIzKoda("").odrediste, "");
});

test("iznosi dijelova po količini; popust na računu razmjerno, zbroj = neto", () => {
  const rasp = [
    { rb: 1, dijelovi: [{ odrediste: "projekt", projektId: "p1", kolicina: 70 }, { odrediste: "projekt", projektId: "p2", kolicina: 30 }] },
    { rb: 2, dijelovi: [{ odrediste: "opci", opciId: "o1", kolicina: 10 }] },
  ];
  let r = izracunajDijelove(racun, rasp);
  assert.deepEqual(r.dijelovi.map((d) => d.iznos), [140, 60, 10]);
  r = izracunajDijelove({ ...racun, iznosi: { neto: 199.99 } }, rasp);
  assert.equal(Math.round(r.dijelovi.reduce((a, d) => a + d.iznos, 0) * 100) / 100, 199.99);
  assert.equal(preostaloStavke(racun.stavke[0], { dijelovi: [{ kolicina: 70 }] }), 30);
  // 19,40 + 46,00 + 45,02 u JavaScriptu nije točno 110,42 — to nije popust.
  const komunalije = { iznosi: { neto: 110.42 }, stavke: [{ rb: 1, kolicina: 7, iznos: 19.4 }, { rb: 2, kolicina: 1, iznos: 46 }, { rb: 3, kolicina: 1, iznos: 45.02 }] };
  assert.equal(izracunajDijelove(komunalije, raspodjelaCijeloNa(komunalije, { odrediste: "skladiste" })).faktor, 1);
});

test("greške prije ovjere i 'cijeli račun na'", () => {
  const ctx = { projekti: [{ id: "p1" }], opciRn: [{ id: "o1" }] };
  assert.equal(greskeRaspodjele(racun, [], ctx).length, 2);
  const cijelo = raspodjelaCijeloNa(racun, { odrediste: "projekt", projektId: "p1", opciId: "" }, [{ rb: 1, veza: { tip: "nar", narudzbenicaId: "n1", idx: 0, pokriva: 100 } }]);
  assert.equal(greskeRaspodjele(racun, cijelo, ctx).length, 0);
  assert.equal(cijelo[0].veza.narudzbenicaId, "n1", "veza ostaje");
  assert.equal(cijelo[1].dijelovi[0].kolicina, 10);
  const pola = [{ rb: 1, dijelovi: [{ odrediste: "projekt", projektId: "p1", kolicina: 50 }] }, cijelo[1]];
  assert.match(greskeRaspodjele(racun, pola, ctx)[0], /raspoređeno 50 od 100 kg/);
});

test("sličnost naziva: dimenzije odlučuju, različite dimenzije = 0", () => {
  assert.ok(slicnostNaziva("CIJEV 60X60X3 S235", "Kvadratna cijev 60×60×3") > slicnostNaziva("CIJEV 60X60X3 S235", "Kvadratna cijev 60×60×4"));
  assert.equal(slicnostNaziva("CIJEV 60X60X3", "Kvadratna cijev 80×80×4"), 0);
  assert.ok(slicnostNaziva("Lim 1,5 mm pocinčani 1500x3000", "LIM POCINČANI 1.5X1500X3000") >= 0);
});

test("prijedlog raspodjele iz narudžbenice i transporta", () => {
  const stavkeNarudzbenica = [
    { narudzbenicaId: "n1", broj: "NAR-2026-076", idx: 0, naziv: "Kvadratna cijev 60×60×3 S235", projektId: "p1" },
    { narudzbenicaId: "n1", broj: "NAR-2026-076", idx: 1, naziv: "Vijak M12x40 8.8", zaSkladiste: true },
  ];
  const p = predloziRaspodjelu(racun, { stavkeNarudzbenica });
  assert.deepEqual(p[0].veza, { tip: "nar", narudzbenicaId: "n1", idx: 0, pokriva: 100 });
  assert.equal(p[0].dijelovi[0].projektId, "p1");
  assert.equal(p[0].dijelovi[0].kolicina, 100);
  assert.equal(p[1].veza.idx, 1);
  assert.equal(p[1].dijelovi[0].odrediste, "skladiste");
  const vec = predloziRaspodjelu(racun, { stavkeNarudzbenica, postojeca: [{ rb: 1, veza: null, dijelovi: [{ odrediste: "opci", opciId: "o1", kolicina: 100 }] }] });
  assert.equal(vec[0].dijelovi[0].odrediste, "opci", "već raspoređena stavka se ne dira");
  const prijevoz = { iznosi: { neto: 480 }, stavke: [{ rb: 1, naziv: "Prijevoz Prelog – Berlin", kolicina: 1, iznos: 480 }] };
  const t = predloziRaspodjelu(prijevoz, { transporti: [{ id: "tn1", projektId: "p1" }] });
  assert.equal(t[0].veza.transportId, "tn1");
  assert.equal(t[0].dijelovi[0].projektId, "p1");
});

test("zbroj po odredištu", () => {
  const z = zbrojPoOdredistu([{ odrediste: "projekt", projektId: "p1", iznos: 10 }, { odrediste: "projekt", projektId: "p1", iznos: 5.5 }, { odrediste: "skladiste", iznos: 100 }]);
  assert.deepEqual(z.map((x) => [x.kod, x.iznos]), [["s", 100], ["p:p1", 15.5]]);
});

test("trošak projekta: bez veze cijeli iznos, s vezom samo razlika prema procjeni", () => {
  const tr = [
    { racunId: "r1", broj: "R-1", datum: "2026-11-28", dobavljac: "D", rb: 1, naziv: "Cijev", projektId: "p1", iznos: 120, veza: { tip: "nar", narudzbenicaId: "n1", idx: 0, pokriva: 100 } },
    { racunId: "r1", broj: "R-1", datum: "2026-11-28", dobavljac: "D", rb: 2, naziv: "Dostava", projektId: "p1", iznos: 15, veza: null },
    { racunId: "r1", broj: "R-1", datum: "2026-11-28", dobavljac: "D", rb: 1, naziv: "Cijev", projektId: "p2", iznos: 80, veza: { tip: "nar", narudzbenicaId: "n1", idx: 0, pokriva: 50 } },
  ];
  const procjena = (veza, projektId) => (projektId === "p1" ? 100 : projektId === "p2" ? 60 : 0);
  const p1 = troskoviRacunaProjekta(tr, "p1", procjena);
  assert.deepEqual(p1.map((x) => x.iznos), [20, 15]);
  assert.match(p1[0].opis, /razlika prema procjeni/);
  assert.deepEqual(troskoviRacunaProjekta(tr, "p2", procjena).map((x) => x.iznos), [50], "pokriva 50 % → oduzima pola procjene");
  assert.equal(troskoviRacunaProjekta(tr, "p1", () => 120).length, 1, "razlika 0 se ne prikazuje");
});

test("opći RN-ovi iz Popisa RN-a: samo Grupa 1, naslovi skupina, dvostruke šifre ostaju odvojene", () => {
  const redovi = [
    ["Popis RN-a"], [], ["Grupa 1:"],
    ["001", "Investicija – izmišljena hala"],
    ["01-01"],
    ["01-08", "Platforma za viličar"],
    ["01-08", "Porez na vozila"],
    ["06-", "Troškovi komunalija i energenata"],
    ["06-01-02", "Struja - OPSKRBA"],
    ["06-03", "Voda"],
    ["06-03", "Voda"],
    ["Grupa 2: Radni nalozi za poznatog naručioca:"],
    ["170-298", "Izmišljeni projekt"],
  ];
  const o = opciRnIzExcela(redovi);
  assert.deepEqual(o.map((x) => x.sifra), ["001", "01-08", "01-08", "06", "06-01-02", "06-03"]);
  assert.notEqual(o[1].id, o[2].id);
  assert.equal(o[4].grupa, "06- Troškovi komunalija i energenata");
  assert.equal(o[0].grupa, "");
  assert.ok(!o.some((x) => x.sifra === "170-298"));
  assert.deepEqual(opciRnIzExcela(redovi).map((x) => x.id), o.map((x) => x.id), "isti Excel → isti id-evi");
});
