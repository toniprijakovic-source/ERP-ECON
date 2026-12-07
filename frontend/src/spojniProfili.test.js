import { test } from "node:test";
import assert from "node:assert/strict";
import { izracunSpojnih, isporucenoSpojnih, trebaObavijestSpojnih, patchObavijestiSpojnih, prijedlogNarudzbeViska, narudzbeViska, provjeriOtpremuSpojnih, stavkeOtpremniceSpojnih, jeEvidencijska, masaStranica, OZNAKA_ZADATKA_SPOJNIH } from "./spojniProfili.js";
import { otpremniceZaObracun } from "./podlogeZaFakturu.js";

const projekt = (spojni, extra = {}) => ({
  id: "p1", voditeljId: "z-vod", kupacId: "k1",
  stavkeKomplet: [{ id: "s1", masaJed: 100, komada: 10 }, { id: "s2", masaJed: "50,5", komada: 2 }], // 1.101 kg
  spojniProfili: spojni, ...extra,
});

test("masa stranica i postotak", () => {
  const p = projekt([{ id: "a", naziv: "SB-DLE 01", masaJed: 0.11, kolicina: 100 }, { id: "b", naziv: "SSV", masaJed: "2,5", kolicina: 10 }]);
  assert.equal(masaStranica(p), 1101);
  const r = izracunSpojnih(p, []);
  assert.equal(Math.round(r.ukupnoKg * 100) / 100, 36);
  assert.equal(Math.round(r.postotak * 100) / 100, Math.round((36 / 1101) * 10000) / 100);
  assert.equal(r.iznadPraga, false);
  assert.equal(r.visakKg, 0);
});

test("iznad 5 % — višak u kg", () => {
  const p = projekt([{ id: "a", naziv: "X", masaJed: 1, kolicina: 60 }]); // 60 kg > 55,05 kg
  const r = izracunSpojnih(p, []);
  assert.equal(r.iznadPraga, true);
  assert.equal(Math.round(r.visakKg * 100) / 100, 4.95);
});

test("bez stranica nema postotka ni obavijesti", () => {
  const p = { id: "p1", voditeljId: "z", spojniProfili: [{ id: "a", naziv: "X", masaJed: 1, kolicina: 60 }] };
  const r = izracunSpojnih(p, []);
  assert.equal(r.postotak, null);
  assert.equal(r.iznadPraga, false);
  assert.equal(trebaObavijestSpojnih(p, r), false);
});

test("isporučeno iz evidencijskih i otpremnica na višak; kooperant i drugi projekt ne broje", () => {
  const p = projekt([{ id: "a", naziv: "X", masaJed: 1, kolicina: 60 }, { id: "b", naziv: "Y", masaJed: 2, kolicina: 5 }]);
  const otp = [
    { id: "o1", projektId: "p1", vrsta: "evidencijska", broj: "1", datum: "2026-12-01", stavke: [{ spojniId: "a", kolicina: 20 }, { spojniId: "b", kolicina: 5 }] },
    { id: "o2", projektId: "p1", broj: "2", datum: "2026-12-02", stavke: [{ narudzbaStavkaId: "v1", kolicina: 10, spojniStavke: [{ spojniId: "a", kolicina: 10 }] }] },
    { id: "o3", projektId: "p1", vrsta: "kooperant", stavke: [{ spojniId: "a", kolicina: 99 }] },
    { id: "o4", projektId: "p2", vrsta: "evidencijska", stavke: [{ spojniId: "a", kolicina: 99 }] },
  ];
  const m = isporucenoSpojnih(p, otp);
  assert.equal(m.get("a").komada, 30);
  assert.equal(m.get("b").komada, 5);
  const r = izracunSpojnih(p, otp);
  assert.equal(r.redovi[0].ostalo, 30);
  assert.equal(r.isporucenoKg, 40);
});

test("obavijest: jednom, nova tek kad višak naraste, ne dok je zadatak otvoren", () => {
  let p = projekt([{ id: "a", naziv: "X", masaJed: 1, kolicina: 60 }]);
  let r = izracunSpojnih(p, []);
  assert.equal(trebaObavijestSpojnih(p, r), true);
  const patch = patchObavijestiSpojnih(p, r, { id: "zad1", mojId: "z-ja", sada: "2026-12-07T10:00", danas: "2026-12-07" });
  assert.equal(patch.zadaci.length, 1);
  assert.equal(patch.zadaci[0].dodijeljenoId, "z-vod");
  assert.equal(patch.zadaci[0].oznaka, OZNAKA_ZADATKA_SPOJNIH);
  assert.equal(patch.zadaci[0].dodjelaVidjena, false);
  p = { ...p, ...patch };
  assert.equal(trebaObavijestSpojnih(p, r), false); // zadatak otvoren
  p = { ...p, zadaci: p.zadaci.map((z) => ({ ...z, izvrseno: true })) };
  assert.equal(trebaObavijestSpojnih(p, r), false); // višak nije narastao
  p = { ...p, spojniProfili: [{ id: "a", naziv: "X", masaJed: 1, kolicina: 70 }] };
  r = izracunSpojnih(p, []);
  assert.equal(trebaObavijestSpojnih(p, r), true); // višak narastao za 10 kg
  assert.equal(trebaObavijestSpojnih({ ...p, voditeljId: null }, r), false); // nema voditelja
});

test("narudžba viška: prijedlog i preostalo", () => {
  const p = projekt([{ id: "a", naziv: "X", masaJed: 1, kolicina: 60 }]);
  const r = izracunSpojnih(p, []);
  const n = prijedlogNarudzbeViska(p, r, { stavkaId: "v1", danas: "2026-12-07" });
  assert.equal(n.spojniVisak, true);
  assert.equal(n.id, null);
  assert.equal(n.stavke[0].jm, "kg");
  assert.equal(n.stavke[0].kolicina, 5);
  const nar = [{ ...n, id: "n1", broj: "B-1" }, { id: "n2", projektId: "p1", stavke: [] }];
  const otp = [{ id: "o2", projektId: "p1", stavke: [{ narudzbaStavkaId: "v1", kolicina: 3 }] }];
  const v = narudzbeViska(p, nar, otp);
  assert.equal(v.length, 1);
  assert.equal(v[0].otpremljeno, 3);
  assert.equal(v[0].preostalo, 2);
});

test("provjera količina za otpremu", () => {
  const p = projekt([{ id: "a", naziv: "X", masaJed: 1, kolicina: 10 }, { id: "b", naziv: "Y", masaJed: 2, kolicina: 5 }]);
  const r = izracunSpojnih(p, []);
  const { odabrani, greske } = provjeriOtpremuSpojnih(r, { a: "11", b: "2,5" });
  assert.equal(odabrani.length, 0);
  assert.ok(greske.a.includes("10"));
  assert.ok(greske.b);
  const ok = provjeriOtpremuSpojnih(r, { a: "10", b: "" });
  assert.equal(ok.odabrani.length, 1);
});

test("stavke otpremnice: evidencijska po profilu, višak jedna stavka u kg", () => {
  const p = projekt([{ id: "a", naziv: "X", masaJed: 0.11, kolicina: 100 }, { id: "b", naziv: "Y", masaJed: 2, kolicina: 5 }]);
  const r = izracunSpojnih(p, []);
  const { odabrani } = provjeriOtpremuSpojnih(r, { a: "12", b: "2" });
  let n = 0;
  const ev = stavkeOtpremniceSpojnih(odabrani, { idStavke: () => `s${++n}` });
  assert.deepEqual(ev.map((s) => [s.spojniId, s.kolicina, s.masaKg]), [["a", 12, 1.32], ["b", 2, 4]]);
  const vis = stavkeOtpremniceSpojnih(odabrani, { naVisak: { stavka: { id: "v1", naziv: "Spojni — višak", jm: "kg" } }, idStavke: () => "s9" });
  assert.equal(vis.length, 1);
  assert.equal(vis[0].kolicina, 5.3);
  assert.equal(vis[0].narudzbaStavkaId, "v1");
  assert.deepEqual(vis[0].spojniStavke, [{ spojniId: "a", kolicina: 12 }, { spojniId: "b", kolicina: 2 }]);
});

test("evidencijska otpremnica ne čeka fakturiranje", () => {
  const otp = [{ id: "e", vrsta: "evidencijska", stavke: [{ kolicina: 1 }] }, { id: "k", vrsta: "kooperant", stavke: [{ kolicina: 1 }] }, { id: "o", stavke: [{ kolicina: 1 }] }];
  assert.equal(jeEvidencijska(otp[0]), true);
  assert.deepEqual(otpremniceZaObracun(otp, []).map((o) => o.id), ["o"]);
});
