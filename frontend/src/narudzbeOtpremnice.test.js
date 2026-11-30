import test from "node:test";
import assert from "node:assert/strict";
import { narudzbePoStavkama, narudzbeOtpremnice, narudzbePodloge, brojeviNarudzbi } from "./narudzbeOtpremnice.js";

// Tipski projekt u malom: prva narudžba (stavke uvezene u normativ, izNarudzbeId), dopunska narudžba (tipovi "Typ…" bez veze, samo naziv).
const n1 = { id: "n1", broj: "4500001", stavke: [{ id: "s1", naziv: "Pod A" }, { id: "s2", naziv: "Stranica B" }] };
const n2 = { id: "n2", broj: "4500002", stavke: [{ id: "s3", naziv: "Pod Typ X" }, { id: "s4", naziv: "Stranice Typ Y" }] };
const projekt = {
  stavkePod: [{ id: "p1", oznaka: "A", izNarudzbeId: "s1" }, { id: "p2", oznaka: "Pod Typ X" }],
  stavkeKomplet: [{ id: "k1", oznaka: "B", izNarudzbeId: "s2" }, { id: "k2", oznaka: "Stranice Typ Y" }],
  isporuke: [{ id: "i1", stavkaId: "p1" }, { id: "i2", stavkaId: "k1" }, { id: "i3", stavkaId: "p2" }, { id: "i4", stavkaId: "k2" }],
};
const stavka = (naziv, isporukaId) => ({ naziv, kolicina: 1, isporukaIds: [isporukaId] });

test("stavka po normativu: izNarudzbeId → prva narudžba, Typ po nazivu (bez prefiksa) → dopunska", () => {
  const o = { narudzbaId: "n1", stavke: [stavka("Pod — A", "i1"), stavka("Pod — Pod Typ X", "i3"), stavka("Stranica — Stranice Typ Y", "i4")] };
  assert.deepEqual(narudzbePoStavkama(o, projekt, [n1, n2]).map((n) => n?.broj), ["4500001", "4500002", "4500002"]);
  assert.equal(brojeviNarudzbi(narudzbeOtpremnice(o, projekt, [n1, n2])), "4500001, 4500002");
});

test("otpremnica samo s dopunskim tipovima dobiva broj dopunske narudžbe iako je spremljena prva", () => {
  const o = { narudzbaId: "n1", stavke: [stavka("Pod — Pod Typ X", "i3")] };
  assert.equal(brojeviNarudzbi(narudzbeOtpremnice(o, projekt, [n1, n2])), "4500002");
});

test("isti naziv u dvije narudžbe: prednost ima spremljena narudžba", () => {
  const a = { id: "a", broj: "A-1", stavke: [{ id: "x1", naziv: "Konzola" }] };
  const b = { id: "b", broj: "B-1", stavke: [{ id: "x2", naziv: "Konzola" }] };
  assert.equal(brojeviNarudzbi(narudzbeOtpremnice({ narudzbaId: "b", stavke: [{ naziv: "Konzola" }] }, {}, [a, b])), "B-1");
  assert.equal(brojeviNarudzbi(narudzbeOtpremnice({ narudzbaId: "a", stavke: [{ naziv: "Konzola" }] }, {}, [a, b])), "A-1");
  assert.equal(brojeviNarudzbi(narudzbeOtpremnice({ narudzbaId: "a", stavke: [{ naziv: "Konzola", narudzbaStavkaId: "x2" }] }, {}, [a, b])), "B-1");
});

test("bez prepoznatih stavki vrijedi spremljena veza; ništa → crtica", () => {
  assert.equal(brojeviNarudzbi(narudzbeOtpremnice({ narudzbaIds: ["n2"], narudzbaId: "n1", stavke: [{ naziv: "Transport" }] }, projekt, [n1, n2])), "4500002");
  assert.equal(brojeviNarudzbi(narudzbeOtpremnice({ stavke: [{ naziv: "Transport" }] }, projekt, [n1, n2])), "—");
});

test("podloga: samo obuhvaćene stavke otpremnica", () => {
  const o = { id: "o1", narudzbaId: "n1", stavke: [stavka("Pod — A", "i1"), stavka("Pod — Pod Typ X", "i3")] };
  assert.equal(brojeviNarudzbi(narudzbePodloge({ otpremniceIds: ["o1"], narudzbaId: "n1" }, [o], projekt, [n1, n2])), "4500001, 4500002");
  assert.equal(brojeviNarudzbi(narudzbePodloge({ otpremniceIds: ["o1"], stavkeOtpremnica: { o1: [1] }, narudzbaId: "n1" }, [o], projekt, [n1, n2])), "4500002");
  assert.equal(brojeviNarudzbi(narudzbePodloge({ otpremniceIds: ["nema"], narudzbaId: "n1" }, [o], projekt, [n1, n2])), "4500001");
});
