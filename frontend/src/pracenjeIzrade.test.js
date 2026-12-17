// Praćenje izrade profila (pracenjeIzrade.js): veza dijelova iz nesta s profilima, stanje rezanja iz kvačica, savijeno po komadima (L1/L2),
// potreba po rokovima isporuka stranica, upozorenja (pragovi rezanja i savijanja), razlike verzija, QR kod, prepoznavanje oznake. Izmišljeni podaci.
import test from "node:test";
import assert from "node:assert/strict";
import * as P from "./pracenjeIzrade.js";

const profili = [
  { kljuc: "99-VP10A|1.5", naziv: "99-VP10A", debljina: 1.5, econ: "99-001", oznaka: "99-001", ukupno: 30, grupa: "profil" },
  { kljuc: "US3|1.5", naziv: "US3", debljina: 1.5, econ: "US3", oznaka: "99-002", ukupno: 12, grupa: "spojni" },
  { kljuc: "SKW01|2", naziv: "SKW01", debljina: 2, econ: "SKW01", oznaka: "99-003", ukupno: 4, grupa: "spojni" },
  { kljuc: "99-SUA13-01|2", naziv: "99-SUA13-01", debljina: 2, econ: "SUA13-01", oznaka: "99-004", ukupno: 2, grupa: "spojni" },
];
const nestovi = [
  { debljina: 1.5, podaci: { nestovi: [
    { nest: "Result1", otisak: "a1", dijelovi: [{ dio: "99-001-L1", qty: 30, nenestano: 0 }, { dio: "99-001-L2", qty: 30, nenestano: 0 }] },
    { nest: "Result2", otisak: "a2", dijelovi: [{ dio: "99-001-L1", qty: 30, nenestano: 0 }, { dio: "US3", qty: 12, nenestano: 0 }, { dio: "Lim-Typ A (99)", qty: 3, nenestano: 0 }] },
  ] } },
  { debljina: 2, podaci: { nestovi: [{ nest: "Result1", otisak: "b1", dijelovi: [{ dio: "SKW04", qty: 9, nenestano: 0 }, { dio: "99-SUA_Flat-Pattern1_SUA13-01_Sheet", nasa: "99-SUA13-01", qty: 2, nenestano: 2 }] }] } },
];

test("dio iz nesta → profil: komad L1, ECON, naziv, Flat-Pattern spojni, zamjena", () => {
  assert.deepEqual(P.povezaniDio("99-001-L2", "", profili), [{ kljuc: "99-VP10A|1.5", komad: "L2" }]);
  assert.deepEqual(P.povezaniDio("us3", "", profili), [{ kljuc: "US3|1.5", komad: "" }]);
  assert.deepEqual(P.povezaniDio("99-SUA_Flat-Pattern1_SUA13-01_Sheet", "99-SUA13-01", profili), [{ kljuc: "99-SUA13-01|2", komad: "" }]);
  assert.deepEqual(P.povezaniDio("SKW04", "", profili), []);
  assert.deepEqual(P.povezaniDio("SKW04", "", profili, { SKW04: ["SKW01|2"] }), [{ kljuc: "SKW01|2", komad: "" }]);
});

test("stanje rezanja: nestovi po komadu, kvačice, ostali dijelovi, nenestano", () => {
  const prazno = P.stanjeRezanja(profili, nestovi, [], {});
  assert.equal(prazno.poProfilu.get("99-VP10A|1.5").status, "ceka");
  assert.deepEqual(prazno.poProfilu.get("99-VP10A|1.5").komadi, { L1: { ploca: 2, izrezanih: 0, kom: 0, izrezanoKom: 0, bezKomada: true }, L2: { ploca: 1, izrezanih: 0, kom: 0, izrezanoKom: 0, bezKomada: true } });
  assert.equal(prazno.poProfilu.get("SKW01|2").status, "nema");
  assert.deepEqual(prazno.ostali.map((o) => o.dio).sort(), ["Lim-Typ A (99)", "SKW04"]);
  assert.equal(prazno.poProfilu.get("99-SUA13-01|2").nenestano, 2);
  const kv = [{ debljina: 1.5, nest: "Result1", otisak: "a1" }, { debljina: 1.5, nest: "Result2", otisak: "STARI" }];
  const pola = P.stanjeRezanja(profili, nestovi, kv, {});
  assert.equal(pola.poProfilu.get("99-VP10A|1.5").status, "djelomicno");
  assert.equal(pola.poProfilu.get("US3|1.5").status, "ceka", "kvačica sa starim otiskom ne vrijedi");
  const sve = P.stanjeRezanja(profili, nestovi, [...kv, { debljina: 1.5, nest: "Result2", otisak: "a2" }, { debljina: 2, nest: "Result1", otisak: "b1", ponisteno: "x" }], { SKW04: ["SKW01|2"] });
  assert.equal(sve.poProfilu.get("99-VP10A|1.5").status, "izrezano");
  assert.equal(sve.poProfilu.get("US3|1.5").status, "izrezano");
  assert.equal(sve.poProfilu.get("SKW01|2").status, "ceka", "poništena kvačica ne vrijedi; zamjena povezuje SKW01 s nestom");
  const sve2 = P.stanjeRezanja(profili, nestovi, [{ debljina: 2, nest: "Result1", otisak: "b1" }], {});
  assert.equal(sve2.poProfilu.get("99-SUA13-01|2").status, "djelomicno", "svi nestovi kvačeni, ali 2 kom CypNest nije nestao");
});

test("stanje rezanja po pločama (novi izvoz): kvačica po ploči, komada izrezano, smanjen broj ploča", () => {
  const pr = [{ kljuc: "99-VP10A|1.5", naziv: "99-VP10A", debljina: 1.5, econ: "99-001", oznaka: "99-001", ukupno: 30, grupa: "profil" }];
  const n = (ploca) => [{ debljina: 1.5, podaci: { format: "ploce", nestovi: [
    { nest: "Result1", otisak: "p1", ponavljanja: ploca, dijelovi: [{ dio: "99-001", poPloci: 10, qty: 10 * ploca, nenestano: 0 }] },
    { nest: "Result2", otisak: "p2", ponavljanja: 1, dijelovi: [{ dio: "99-001", poPloci: 5, qty: 5, nenestano: 0 }] },
  ] } }];
  const kv = [{ debljina: 1.5, nest: "Result1", otisak: "p1", ploca: 1 }, { debljina: 1.5, nest: "Result1", otisak: "p1", ploca: 3 }];
  const r = P.stanjeRezanja(pr, n(3), kv).poProfilu.get("99-VP10A|1.5");
  assert.deepEqual(r.komadi[""], { ploca: 4, izrezanih: 2, kom: 35, izrezanoKom: 20, bezKomada: false });
  assert.equal(r.ploca, 4);
  assert.equal(r.status, "djelomicno");
  const sve = P.stanjeRezanja(pr, n(3), [...kv, { debljina: 1.5, nest: "Result1", otisak: "p1", ploca: 2 }, { debljina: 1.5, nest: "Result2", otisak: "p2", ploca: 1 }]).poProfilu.get("99-VP10A|1.5");
  assert.equal(sve.status, "izrezano");
  assert.equal(sve.komadi[""].izrezanoKom, 35);
  const manje = P.stanjeRezanja(pr, n(2), kv).poProfilu.get("99-VP10A|1.5");
  assert.equal(manje.komadi[""].izrezanih, 1, "kvačica ploče 3 ne broji se kad nest ima 2 ploče");
  const kvm = P.kvaciceMapa([...kv, { debljina: 1.5, nest: "Result1", otisak: "p1", ploca: 2, ponisteno: "x" }]);
  assert.equal(P.izrezanoPloca(kvm, 1.5, { nest: "Result1", otisak: "p1", ponavljanja: 3 }), 2);
  assert.equal(P.izrezanoPloca(kvm, 1.5, { nest: "Result1", otisak: "p1" }), 1, "bez broja ploča = 1 ploča");
  assert.equal(P.plocaNesta({ ponavljanja: 0 }), 1);
  // L1 i L2 istog profila na istoj ploči: profil broji ploču jednom
  const prL = [{ kljuc: "99-VP10A|1.5", naziv: "99-VP10A", debljina: 1.5, econ: "99-001", ukupno: 4, grupa: "profil" }];
  const nL = [{ debljina: 1.5, podaci: { format: "ploce", nestovi: [{ nest: "Result1", otisak: "q", ponavljanja: 2, dijelovi: [{ dio: "99-001-L1", poPloci: 2, qty: 4 }, { dio: "99-001-L2", poPloci: 2, qty: 4 }] }] } }];
  const rL = P.stanjeRezanja(prL, nL, [{ debljina: 1.5, nest: "Result1", otisak: "q", ploca: 1 }]).poProfilu.get("99-VP10A|1.5");
  assert.equal(rL.ploca, 2); assert.equal(rL.izrezanih, 1); assert.equal(rL.komadi.L1.ploca, 2);
  // novi izvoz: u nestovima manje komada nego što treba → nije nestano, ni sve kvačeno ne daje "izrezano"
  const malo = P.stanjeRezanja([{ ...pr[0], ukupno: 40 }], n(3), [1, 2, 3].map((p) => ({ debljina: 1.5, nest: "Result1", otisak: "p1", ploca: p })).concat([{ debljina: 1.5, nest: "Result2", otisak: "p2", ploca: 1 }])).poProfilu.get("99-VP10A|1.5");
  assert.equal(malo.nenestano, 5); assert.equal(malo.status, "djelomicno");
});

test("savijeno: parovi L1+L2 (manji broj), škart, korekcija, poništeno, preimenovanje", () => {
  const z = [
    { kljuc: "99-VP10A|1.5", komad: "L1", vrsta: "savijeno", kolicina: 10, datumRada: "2026-12-10" },
    { kljuc: "99-VP10A|1.5", komad: "L2", vrsta: "savijeno", kolicina: 7, datumRada: "2026-12-11" },
    { kljuc: "99-VP10A|1.5", komad: "L2", vrsta: "skart_savijanja", kolicina: 1, datumRada: "2026-12-11" },
    { kljuc: "99-VP10A|1.5", komad: "L1", vrsta: "savijeno", kolicina: 50, datumRada: "2026-12-11", ponisteno: "x" },
    { kljuc: "STARI|1.5", komad: "", vrsta: "savijeno", kolicina: 4, datumRada: "2026-12-09" },
    { kljuc: "US3|1.5", komad: "", vrsta: "pocetno", kolicina: 5, datumRada: "2026-12-01" },
    { kljuc: "US3|1.5", komad: "", vrsta: "korekcija", kolicina: -2, datumRada: "2026-12-02" },
    { kljuc: "", komad: "", vrsta: "ostalo", kolicina: 9, datumRada: "2026-12-02" },
  ];
  const s = P.savijenoPoProfilu(z, { "STARI|1.5": "US3|1.5" });
  assert.equal(s.get("99-VP10A|1.5").savijeno, 6, "min(L1 10, L2 7−1)");
  assert.equal(s.get("99-VP10A|1.5").skart, 1);
  assert.equal(s.get("US3|1.5").savijeno, 7, "5 početno − 2 korekcija + 4 pod starim ključem");
  assert.equal(P.gotovihIzKomada({ L1: 20, L2: 20, L3: 7, L4: 9 }), 27);
  assert.equal(P.gotovihIzKomada({ L1: 5 }), 0, "bez para L2 nema gotovog profila");
});

const projekt = {
  stavkeKomplet: [{ id: "s1", oznaka: "A1-TK" }, { id: "s2", oznaka: "B-EG" }],
  proizvodniBrojevi: [{ id: "pb1", broj: "001" }, { id: "pb2", broj: "002" }, { id: "pb3", broj: "003" }],
  isporuke: [
    { id: "i1", grupa: "stavkeKomplet", stavkaId: "s1", komada: 1, datum: "2026-12-14", isporuceno: true, proizvodniBrojId: "pb1" },
    { id: "i2", grupa: "stavkeKomplet", stavkaId: "s1", komada: 1, datum: "2026-12-18", isporuceno: false, proizvodniBrojId: "pb2" },
    { id: "i3", grupa: "stavkeKomplet", stavkaId: "s2", komada: 1, datum: "2026-12-30", isporuceno: false, proizvodniBrojId: "pb3" },
    { id: "i4", grupa: "stavkePod", stavkaId: "x", komada: 1, datum: "2026-12-18", isporuceno: false },
    { id: "i5", grupa: "stavkeKomplet", stavkaId: "s2", komada: 1, datum: "", isporuceno: false },
  ],
};
const podaci = {
  profili,
  tipovi: [{ tip: "FB-Typ A1-TK (99)", brojSklopova: 2 }, { tip: "FB-Typ A1-TK-01 (99)", brojSklopova: 1 }, { tip: "Typ B-EG(99)", brojSklopova: 1 }],
  potreba: [
    { tip: "FB-Typ A1-TK (99)", kljuc: "99-VP10A|1.5", uSklopu: 10 }, { tip: "FB-Typ A1-TK-01 (99)", kljuc: "99-VP10A|1.5", uSklopu: 12 },
    { tip: "FB-Typ A1-TK (99)", kljuc: "US3|1.5", uSklopu: 4 }, { tip: "Typ B-EG(99)", kljuc: "99-VP10A|1.5", uSklopu: 8 },
  ],
};
const veze = { "FB-Typ A1-TK (99)": "s1", "FB-Typ A1-TK-01 (99)": "s1", "Typ B-EG(99)": "s2" };

test("potreba po stranici i rokovi: više tipova na istu stranicu → prosjek po broju kupaonica; samo stranice", () => {
  const ps = P.potrebaPoStranici(podaci, veze);
  assert.ok(Math.abs(ps.get("s1").po.get("99-VP10A|1.5") - (2 * 10 + 1 * 12) / 3) < 1e-9, "A1-TK 2× po 10, A1-TK-01 1× po 12");
  assert.ok(Math.abs(ps.get("s1").po.get("US3|1.5") - (2 * 4) / 3) < 1e-9, "US3 samo u A1-TK");
  const r = P.rokoviStranica(projekt, podaci, veze);
  assert.equal(r.length, 4, "samo redci stranica");
  assert.deepEqual(r.map((x) => [x.pb, x.spremno, Math.round(x.potreba.get("99-VP10A|1.5") * 100) / 100]), [["001", true, 10.67], ["002", false, 10.67], ["003", false, 8], ["", false, 8]]);
  assert.equal(P.ugradjenoPoProfilu(projekt, podaci, veze).get("99-VP10A|1.5"), 11);
  assert.equal(P.ugradjenoPoProfilu(projekt, podaci, veze).get("US3|1.5"), undefined, "spojni se ne ugrađuju u stranicu");
});

test("radni dani: vikend i praznik se ne broje", () => {
  assert.equal(P.radnihDanaDo("2026-12-17", "2026-12-18"), 1);
  assert.equal(P.radnihDanaDo("2026-12-18", "2026-12-21"), 1, "petak → ponedjeljak");
  assert.equal(P.radnihDanaDo("2026-12-23", "2026-12-28", [{ datum: "2026-12-25" }]), 2, "24. i 28.");
  assert.equal(P.radnihDanaDo("2026-12-17", "2026-12-15"), -2);
  assert.equal(P.radnihDanaDo("2026-12-17", ""), Infinity);
});

test("upozorenja rokova: kumulativna potreba (i već spremne stranice) prema savijenom, pragovi", () => {
  const rez = P.stanjeRezanja(profili, nestovi, [], {});
  const sav = P.savijenoPoProfilu([{ kljuc: "99-VP10A|1.5", komad: "L1", vrsta: "savijeno", kolicina: 20 }, { kljuc: "99-VP10A|1.5", komad: "L2", vrsta: "savijeno", kolicina: 20 }]);
  const u = P.upozorenjaRokova({ projekt, podaci, veze, rezanje: rez, savijeno: sav, danas: "2026-12-17" });
  assert.equal(u.length, 2, "rok 14.12. je spreman, rokovi 18.12. i 30.12.; bez datuma se ne računa");
  const d18 = u.find((x) => x.datum === "2026-12-18");
  assert.equal(d18.dana, 1);
  assert.deepEqual(d18.fali.map((f) => [f.naziv, f.treba, f.savijeno, f.fali]), [["US3", 6, 0, 6], ["99-VP10A", 22, 20, 2]], "do 18.12. treba i spremna stranica 14.12. (potrošila profile); 2 × 10,67 → 22");
  assert.equal(d18.razina, "kriticno");
  assert.ok(d18.kritRez && d18.kritSav, "rok za 1 radni dan: nije izrezano (prag 2) i fali savijenih (prag 1)");
  const d30 = u.find((x) => x.datum === "2026-12-30");
  assert.equal(d30.fali.find((f) => f.naziv === "99-VP10A").fali, 10, "22 + 8 → 30 − 20");
  assert.equal(d30.razina, "fali", "daleki rok: fali, ali nije kritično");
  const dovoljno = P.savijenoPoProfilu([{ kljuc: "99-VP10A|1.5", vrsta: "pocetno", kolicina: 40 }, { kljuc: "US3|1.5", vrsta: "pocetno", kolicina: 8 }]);
  const sveIzr = P.stanjeRezanja(profili, nestovi, [{ debljina: 1.5, nest: "Result1", otisak: "a1" }, { debljina: 1.5, nest: "Result2", otisak: "a2" }]);
  assert.ok(P.upozorenjaRokova({ projekt, podaci, veze, rezanje: sveIzr, savijeno: dovoljno, danas: "2026-12-17" }).every((x) => x.razina === "ok"));
});

test("razlike verzija: dodani, maknuti, količina, ECON, tipovi", () => {
  const stara = { profili: [{ kljuc: "A|1", naziv: "A", ukupno: 10, econ: "99-002" }, { kljuc: "B|1", naziv: "B", ukupno: 5, econ: "99-003" }], tipovi: [{ tip: "T1", brojSklopova: 3 }] };
  const nova = { profili: [{ kljuc: "A|1", naziv: "A", ukupno: 12, econ: "99-008" }, { kljuc: "C|2", naziv: "C", ukupno: 1, econ: "99-009" }], tipovi: [{ tip: "T1", brojSklopova: 4 }, { tip: "T2", brojSklopova: 1 }] };
  const r = P.razlikeVerzija(stara, nova);
  assert.deepEqual([r.dodani.map((x) => x.naziv), r.maknuti.map((x) => x.naziv), r.kolicina.map((x) => [x.staro, x.novo]), r.econ.map((x) => [x.staro, x.novo])], [["C"], ["B"], [[10, 12]], [["99-002", "99-008"]]]);
  assert.deepEqual(r.tipovi, [{ tip: "T1", staro: 3, novo: 4 }, { tip: "T2", staro: 0, novo: 1 }]);
  assert.ok(P.razlikeVerzija(stara, stara).bezRazlika);
});

test("QR kod savijanja i prepoznavanje oznake", () => {
  const kod = P.kodSavijanja("proj-1", "99-VP10A|1.5", "L2");
  assert.deepEqual(P.procitajKodSavijanja(kod), { projektId: "proj-1", kljuc: "99-VP10A|1.5", komad: "L2" });
  assert.equal(P.procitajKodSavijanja("krivo"), null);
  assert.equal(P.procitajKodSavijanja("p1~!!!"), null);
  assert.deepEqual(P.procitajKodSavijanja(P.kodSavijanja("p", "Lim č|2")), { projektId: "p", kljuc: "Lim č|2", komad: "" });
  const pr = [{ kljuc: "99-VP10A|1.5", naziv: "99-VP10A", econ: "99-008", oznaka: "99-008" }, { kljuc: "US3|1.5", naziv: "US3", econ: "US3", oznaka: "99-013" }];
  assert.equal(P.nadjiProfilPoOznaci("99-8", pr)[0].profil.naziv, "99-VP10A");
  assert.equal(P.nadjiProfilPoOznaci("99-008-L1", pr)[0].komad, "L1");
  assert.equal(P.nadjiProfilPoOznaci("99-vp10a", pr)[0].profil.econ, "99-008");
  assert.equal(P.nadjiProfilPoOznaci("99-13", pr)[0].profil.naziv, "US3", "i po ručnoj oznaci (UNESI OZNAKU)");
  assert.deepEqual(P.nadjiProfilPoOznaci("99-1", pr), []);
  assert.deepEqual(P.komadiProfila({ komadi: { L2: {}, L1: {} } }), ["L1", "L2"]);
  assert.deepEqual(P.komadiProfila({ komadi: { "": {} } }), [""]);
});

test("prijedlog veza tipova (isto kao backend)", () => {
  const str = [{ id: "s1", oznaka: "C3-IT " }, { id: "s2", oznaka: "C3-MF-IT" }, { id: "s3", oznaka: "C-EG" }];
  assert.deepEqual(P.predloziVezeTipova([{ tip: "FB-Typ C3-TK-IT (99)" }, { tip: "FB-Typ C3-TK-MF-IT (99)" }, { tip: "Typ C-EG(99)" }, { tip: "Typ X (1)" }], str), { "Typ C-EG(99)": "s3", "FB-Typ C3-TK-MF-IT (99)": "s2", "FB-Typ C3-TK-IT (99)": "s1" });
});
