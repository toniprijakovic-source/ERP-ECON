import test from "node:test";
import assert from "node:assert/strict";
import { kodRn, izlazniRacuniTekst, projektiPoKodu, projektRacuna, rasporediIzlazne, zaradaProjekta } from "./izlazniRacuni.js";

const projekti = [{ id: "p1", sifra: "RN 170-900" }, { id: "p2", sifra: "RN 24-11-1" }, { id: "p3", sifra: "RN 140-900" }];

test("šifra RN-a za usporedbu", () => {
  assert.equal(kodRn("RN 170-900"), "170-900");
  assert.equal(kodRn("rn170-900"), "170-900");
  assert.equal(kodRn(" 24-11-1 "), "24-11-1");
  assert.equal(projektiPoKodu(projekti).get("24-11-1").id, "p2");
});

test("broj računa u rečenici", () => {
  assert.deepEqual([1, 3, 12, 21, 111, 353].map(izlazniRacuniTekst), ["1 izlazni račun", "3 izlazna računa", "12 izlaznih računa", "21 izlazni račun", "111 izlaznih računa", "353 izlazna računa"]);
});

test("projekt računa: RN iz zaglavlja, ručna dodjela ima prednost", () => {
  const m = projektiPoKodu(projekti);
  assert.deepEqual(projektRacuna({ rnovi: ["170-900"] }, m), { projektId: "p1", nacin: "RN", razlog: "", viseRn: false });
  // prvi RN koji postoji u ERP-u
  assert.equal(projektRacuna({ rnovi: ["60-15", "140-900"] }, m).projektId, "p3");
  assert.equal(projektRacuna({ rnovi: ["60-15", "140-900"] }, m).viseRn, true);
  assert.equal(projektRacuna({ rnovi: ["60-15"] }, m).razlog, "RN 60-15 nije u ERP-u");
  assert.equal(projektRacuna({ rnovi: [] }, m).razlog, "račun nema RN");
  assert.equal(projektRacuna({ rnovi: ["170-900"], rucno: { projektId: "p2" } }, m).projektId, "p2");
  assert.deepEqual(projektRacuna({ rnovi: ["170-900"], rucno: { projektId: "" } }, m), { projektId: "", nacin: "ručno", razlog: "označeno: nije projekt", viseRn: false });
});

test("raspodjela svih računa: zbroj po projektu, bez projekta, isključeni", () => {
  const racuni = [
    { id: "a", datum: "2026-11-02", rnovi: ["170-900"], iznosi: { neto: 1000 } },
    { id: "b", datum: "2026-10-01", rnovi: ["170-900"], iznosi: { neto: 500.5 } },
    { id: "c", datum: "2026-11-03", rnovi: ["170-900"], vrsta: "odobrenje", iznosi: { neto: -200 } },
    { id: "d", datum: "2026-11-04", rnovi: ["60-15"], iznosi: { neto: 300 } },
    { id: "e", datum: "2026-11-05", rnovi: [], iznosi: { neto: 50 }, rucno: { projektId: "" } },
    { id: "f", datum: "2026-11-06", rnovi: [], iznosi: { neto: 70 }, rucno: { projektId: "obrisan" } },
  ];
  const r = rasporediIzlazne(racuni, projekti);
  assert.equal(r.poProjektu.get("p1").neto, 1300.5);
  assert.deepEqual(r.poProjektu.get("p1").racuni.map((x) => x.id), ["b", "a", "c"]);
  assert.deepEqual(r.bezProjekta.map((x) => [x.racun.id, x.razlog]), [["d", "RN 60-15 nije u ERP-u"], ["f", "dodijeljeni projekt više ne postoji"]]);
  assert.deepEqual(r.iskljuceni.map((x) => x.racun.id), ["e"]);
  assert.equal(r.ukupno, 1720.5);
  assert.equal(r.naProjektima, 1300.5);
});

test("zarada: kooperanti se ne broje dvaput u satima", () => {
  const z = zaradaProjekta({ fakturirano: 10000, materijal: 3000, vanjski: 500, sati: 100, satiKooperanata: 20, trosakKooperanata: 240, trosakSata: 30 });
  assert.equal(z.satiVlastiti, 80);
  assert.equal(z.rad, 2400);
  assert.equal(z.troskovi, 3000 + 500 + 2400 + 240);
  assert.equal(z.zarada, 10000 - 6140);
  assert.equal(Math.round(z.marza * 10) / 10, 38.6);
  assert.equal(zaradaProjekta({ fakturirano: 0, materijal: 100 }).marza, null);
  assert.equal(zaradaProjekta({ sati: 5, satiKooperanata: 7, trosakSata: 30 }).rad, 0);
});
