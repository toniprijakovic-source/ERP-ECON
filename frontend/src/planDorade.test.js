// Dorade plana proizvodnje: kapacitet strojeva iz stvarnih sati, odrađeni sati kupaonica po isporukama, nalozi iz faza, upozorenje
// na sate. Izmišljeni podaci. Pokretanje: `npm test` u mapi frontend.
import test from "node:test";
import assert from "node:assert/strict";
import { stvarniKapacitetStrojeva, osnovniSatiStroja, rasporediOdradjeno, datumBezTermina, trebaNalogeIzFaza, dijeloviFaza, naloziIzFaza, naloziPriKrajuSati } from "./planDorade.js";

const minusDana = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const radni = (iso) => { const d = new Date(`${iso}T12:00:00Z`).getUTCDay(); return d !== 0 && d !== 6 && iso !== "2026-12-08"; };

test("K1: prosjek upisanih sati po stroju u zadnjih N radnih dana", () => {
  const radniNalozi = [{ id: "n1", faza: "Kutno savijanje" }, { id: "n2", faza: "Kutno savijanje" }, { id: "n3", faza: "Laser za limove" }, { id: "n4", faza: "Zavarivanje" }];
  const satiPoNalogu = [
    { radniNalogId: "n1", datum: "2026-12-14", sati: 8 }, { radniNalogId: "n2", datum: "2026-12-14", sati: 8 }, // 16 h na dan
    { radniNalogId: "n1", datum: "2026-12-11", sati: 8 }, { radniNalogId: "n2", datum: "2026-12-11", sati: 7 },
    { radniNalogId: "n1", datum: "2026-12-15", sati: 99 }, // danas — ne ulazi
    { radniNalogId: "n1", datum: "2026-12-08", sati: 99 }, // praznik — nije u prozoru
    { radniNalogId: "n3", datum: "2026-12-10", sati: 4 }, { radniNalogId: "n4", datum: "2026-12-14", sati: 50 },
  ];
  const k = stvarniKapacitetStrojeva({ satiPoNalogu, radniNalozi, strojevi: ["Kutno savijanje", "Laser za limove", "Pila"], danas: "2026-12-15", radni, minusDana, dana: 2 });
  assert.equal(k["Kutno savijanje"].dana, 2);
  assert.equal(k["Kutno savijanje"].od, "2026-12-11");
  assert.equal(k["Kutno savijanje"].do, "2026-12-14");
  assert.equal(k["Kutno savijanje"].ukupno, 31);
  assert.equal(k["Kutno savijanje"].satiDan, 15.5);
  assert.equal(k["Laser za limove"].ukupno, 0, "10.12. je izvan prozora od 2 radna dana");
  assert.equal(k.Pila.satiDan, 0);
  assert.ok(!k.Zavarivanje, "samo strojevi");
});

test("K1: osnovni sati stroja najmanje 8, najviše 24", () => {
  assert.equal(osnovniSatiStroja({ satiDan: 15.5 }), 15.5);
  assert.equal(osnovniSatiStroja({ satiDan: 3 }), 8);
  assert.equal(osnovniSatiStroja(undefined), 8);
  assert.equal(osnovniSatiStroja({ satiDan: 40 }), 24);
});

test("K2: odrađeni sati pokrivaju najranije isporuke, nakon oduzimanja spremnih", () => {
  const serije = [
    { datum: "2026-12-22", faze: { Laser: 4, Savijanje: 10, Sklapanje: 50 } },
    { datum: "2026-12-16", faze: { Laser: 4, Savijanje: 10, Sklapanje: 50 } },
    { datum: "2027-01-07", faze: { Laser: 4, Savijanje: 10, Sklapanje: 50 } },
  ];
  const r = rasporediOdradjeno(serije, { Laser: 20, Savijanje: 25, Sklapanje: 70 }, { Laser: 6, Savijanje: 10, Sklapanje: 60 });
  assert.deepEqual(r.map((s) => s.datum), ["2026-12-16", "2026-12-22", "2027-01-07"]);
  assert.deepEqual(r[0].utroseno, { Laser: 4, Savijanje: 10, Sklapanje: 10 });
  assert.deepEqual(r[1].utroseno, { Laser: 4, Savijanje: 5 });
  assert.deepEqual(r[2].utroseno, { Laser: 4 }, "ostatak lasera 14 − 4 − 4 = 6 → 4 na treću");
  assert.deepEqual(rasporediOdradjeno(serije, {}, {})[0].utroseno, {}, "bez upisanih sati ništa nije odrađeno");
  assert.deepEqual(rasporediOdradjeno(serije, { Laser: 2 }, { Laser: 5 })[0].utroseno, {}, "spremni pojedu sve upisano");
});

test("P2: kupaonice bez termina idu iza zadnje isporuke, ne prije roka ni prije najranijeg datuma", () => {
  assert.equal(datumBezTermina({ rok: "2026-12-04", zadnjaIsporuka: "", najranije: "2026-12-29" }), "2026-12-29");
  assert.equal(datumBezTermina({ rok: "2027-01-29", zadnjaIsporuka: "2027-01-14", najranije: "2026-12-29" }), "2027-01-29");
  assert.equal(datumBezTermina({ rok: "", zadnjaIsporuka: "2027-02-10", najranije: "2026-12-29" }), "2027-02-10");
});

test("P2: kad projekt treba naloge iz faza", () => {
  const p = { id: "p1", sifra: "RN 1", naziv: "Test", status: "Odobren", faze: { Pila: 10, Zavarivanje: 0 } };
  assert.equal(trebaNalogeIzFaza(p, []), true);
  assert.equal(trebaNalogeIzFaza({ ...p, status: "Ponuda" }, []), false);
  assert.equal(trebaNalogeIzFaza({ ...p, koristiNormativ: true }, []), false);
  assert.equal(trebaNalogeIzFaza({ ...p, faze: { Pila: 0 } }, []), false);
  assert.equal(trebaNalogeIzFaza(p, [{ id: "n", projektId: "p1" }]), false);
  assert.equal(trebaNalogeIzFaza({ ...p, status: "U izradi" }, [{ id: "n", projektId: "p2" }]), true);
});

test("P2: nalozi iz faza — osnovna i dodaci, redoslijed faza, brojevi", () => {
  const p = { id: "p1", sifra: "RN 170-900", naziv: "Ograde", status: "Odobren", rokZavrsetka: "2027-01-20",
    faze: { Zavarivanje: 30, Pila: 10, "Montaža (teren)": 5, Ostalo: 0 }, dodaci: [{ id: "d1", naziv: "Nachtrag 1", faze: { Zavarivanje: 12 } }] };
  assert.deepEqual(dijeloviFaza(p), [{ dodatakId: "", faze: { Zavarivanje: 18, Pila: 10, "Montaža (teren)": 5 } }, { dodatakId: "d1", faze: { Zavarivanje: 12 } }]);
  let i = 0;
  const n = naloziIzFaza(p, { uid: (x) => `${x}-${++i}`, danas: "2026-12-15", pocetniBroj: 3, redoslijedFaza: ["Pila", "Zavarivanje", "Montaža (teren)"] });
  assert.deepEqual(n.map((x) => [x.broj, x.faza, x.planiranoSati, x.dodatakId || ""]), [
    ["RN 170-900/3", "Pila", 10, ""], ["RN 170-900/4", "Zavarivanje", 18, ""], ["RN 170-900/5", "Montaža (teren)", 5, ""], ["RN 170-900/6", "Zavarivanje", 12, "d1"],
  ]);
  assert.ok(n.every((x) => x.status === "Planiran" && x.projektId === "p1" && x.naziv === "Ograde" && x.utrosenoSati === 0 && x.izFaza && x.datumZavrsetka === "2027-01-20"));
});

test("P1: nalozi koji su potrošili 80 % / 100 % planiranih sati", () => {
  const projekti = [{ id: "a", status: "U izradi" }, { id: "b", status: "Arhiviran" }];
  const nalozi = [
    { id: "1", projektId: "a", status: "U tijeku", planiranoSati: 100, utrosenoSati: 79 },
    { id: "2", projektId: "a", status: "U tijeku", planiranoSati: 100, utrosenoSati: 80 },
    { id: "3", projektId: "a", status: "Planiran", planiranoSati: 50, utrosenoSati: 120 },
    { id: "4", projektId: "a", status: "Završen", planiranoSati: 10, utrosenoSati: 50 },
    { id: "5", projektId: "b", status: "U tijeku", planiranoSati: 10, utrosenoSati: 50 },
    { id: "6", projektId: "a", status: "U tijeku", planiranoSati: 0, utrosenoSati: 5 },
    { id: "7", projektId: "a", status: "U tijeku", planiranoSati: 1, utrosenoSati: 56 }, // premali plan — šum
  ];
  const r = naloziPriKrajuSati(nalozi, projekti, { aktivan: (p) => p.status !== "Arhiviran" });
  assert.deepEqual(r.map((x) => [x.nalog.id, x.razina]), [["3", "100"], ["2", "80"]]);
  assert.deepEqual(naloziPriKrajuSati(nalozi, projekti, { minPlan: 0 }).map((x) => x.nalog.id), ["7", "5", "3", "2"], "bez praga i bez filtra aktivnih");
});
