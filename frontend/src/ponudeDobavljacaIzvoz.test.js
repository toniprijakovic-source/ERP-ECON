import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { podaciUsporedbe, napraviExcelUsporedbe, nazivDatotekeUsporedbe } from "./ponudeDobavljacaIzvoz.js";

// Izmišljeni upit: dvije stavke, tri dobavljača; ukupno = težina × cijena + dodatak (€/kg) ili 10 m × cijena + dodatak (€/m).
const upit = { broj: "26-999", datum: "2026-12-20", stavke: [
  { id: "a", naziv: "Cijev A", odabranaPonudaId: "p2", ponude: [
    { id: "p1", dobavljacId: "d1", cijena: 2, jedinicaCijene: "kg", dodatak: 0, napomena: "rok 5 dana" },
    { id: "p2", dobavljacId: "d2", cijena: 1.9, jedinicaCijene: "kg", dodatak: 5 },
    { id: "p3", dobavljacId: "d1", cijena: 2.5, jedinicaCijene: "m", dodatak: 0 },
  ] },
  { id: "b", naziv: "Lim B", ponude: [{ id: "p4", dobavljacId: "d3", cijena: 1, jedinicaCijene: "kg", dodatak: 0 }, { id: "p5", dobavljacId: "d2", cijena: 3, jedinicaCijene: "kg", dodatak: 0 }] },
  { id: "c", naziv: "Bez težine", ponude: [{ id: "p6", dobavljacId: "d1", cijena: 2, jedinicaCijene: "kg", dodatak: 0 }] },
] };
const pomoc = {
  dobavljac: (id) => ({ d1: "Dobavljač Jedan", d2: "Dobavljač Dva", d3: "Dobavljač Tri" })[id],
  nazivStavke: (s) => s.naziv,
  tezina: (s) => ({ a: 100, b: 50, c: null })[s.id],
  ukupno: (s, p) => { const k = p.jedinicaCijene === "m" ? 10 : ({ a: 100, b: 50, c: null })[s.id]; return k == null ? null : k * p.cijena + p.dodatak; },
};

test("usporedba: ukupno, najjeftinija, odabrana, matrica i zbrojevi", () => {
  const u = podaciUsporedbe(upit, pomoc);
  const a = u.stavke[0];
  assert.deepEqual(a.ponude.map((p) => p.ukupno), [200, 195, 25]);
  assert.deepEqual(a.ponude.map((p) => p.najjeftinija), [false, false, true]);
  assert.deepEqual(a.ponude.map((p) => p.odabrana), [false, true, false]);
  assert.equal(u.stavke[2].ponude[0].ukupno, null);
  assert.deepEqual(u.dobavljaci.map((d) => d.id), ["d1", "d2", "d3"]);
  assert.deepEqual(u.matrica, [[25, 195, null], [null, 150, 50], [null, null, null]]); // d1 za stavku a: najniža od svojih dviju ponuda
  assert.deepEqual(u.zbrojevi, [{ iznos: 25, stavki: 1 }, { iznos: 345, stavki: 2 }, { iznos: 50, stavki: 1 }]);
  assert.equal(u.odabrano, 195);
});

test("Excel: listovi Ponude i Usporedba s brojevima", () => {
  const wb = napraviExcelUsporedbe(XLSX, podaciUsporedbe(upit, pomoc), "20. 12. 2026.");
  assert.deepEqual(wb.SheetNames, ["Ponude", "Usporedba"]);
  const p = XLSX.utils.sheet_to_json(wb.Sheets.Ponude, { header: 1, defval: "" });
  assert.equal(p[0][0], "Ponude dobavljača — Upit 26-999");
  assert.deepEqual(p[4].slice(0, 9), ["Cijev A", 100, "Dobavljač Jedan", 2, "€/kg", 0, 200, "", ""]);
  assert.deepEqual(p[5].slice(6, 9), [195, "", "da"]);
  const z = XLSX.utils.sheet_to_json(wb.Sheets.Usporedba, { header: 1, defval: "" });
  assert.deepEqual(z.find((r) => r[0] === "UKUPNO"), ["UKUPNO", 25, 345, 50]);
  assert.deepEqual(z.find((r) => r[0] === "Ponuđeno stavki"), ["Ponuđeno stavki", "1 / 3", "2 / 3", "1 / 3"]);
});

test("naziv datoteke bez kose crte", () => {
  assert.equal(nazivDatotekeUsporedbe("26/147", "pdf"), "Ponude dobavljaca - Upit 26-147.pdf");
});
