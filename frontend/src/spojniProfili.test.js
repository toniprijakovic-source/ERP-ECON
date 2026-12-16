import { test } from "node:test";
import assert from "node:assert/strict";
import { izracunSpojnih, isporucenoSpojnih, trebaObavijestSpojnih, patchObavijestiSpojnih, prijedlogNarudzbeViska, narudzbeViska, provjeriOtpremuSpojnih, stavkeOtpremniceSpojnih, stavkaOtpremniceViska, cijenaKgStranica, jeEvidencijska, masaStranica, OZNAKA_ZADATKA_SPOJNIH, napraviExcelSpojnih, nazivDatotekeSpojnih } from "./spojniProfili.js";
import * as XLSX from "xlsx";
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

test("narudžba viška: paušal 1 kom = višak u kg, prijedlog cijene iz €/kg stranica, preostalo", () => {
  const p = projekt([{ id: "a", naziv: "X", masaJed: 1, kolicina: 60 }]); // 60 kg, 5 % od 1.101 = 55,05 → višak 4,95 kg
  const r = izracunSpojnih(p, []);
  const glavna = { id: "g", projektId: "p1", stavke: [
    { naziv: "Stranica Typ B3-IT (500-72)", kolicina: 4, masaJed: 182.9, cijena: 835.85 },
    { naziv: "Stranica Typ B3-MF-IT (500-72)", kolicina: 12, masaJed: 187, cijena: 854.59 },
    { naziv: "Pod Typ B3 (500-72)", kolicina: 22, masaJed: 213.72, cijena: 720.24 }, // pod se ne broji
  ] };
  const ckg = cijenaKgStranica(p, [glavna, { id: "x", projektId: "drugi", stavke: [{ naziv: "Stranica A", kolicina: 1, masaJed: 1, cijena: 99 }] }]);
  assert.equal(Math.round(ckg * 1000) / 1000, 4.57);
  assert.equal(cijenaKgStranica(p, []), 0);
  const n = prijedlogNarudzbeViska(p, r, { stavkaId: "v1", danas: "2026-12-07", cijenaKg: ckg });
  assert.equal(n.spojniVisak, true);
  assert.equal(n.id, null);
  assert.deepEqual([n.stavke[0].jm, n.stavke[0].kolicina, n.stavke[0].masaJed, n.stavke[0].cijena], ["kom", 1, 4.95, 22.62]);
  assert.equal(prijedlogNarudzbeViska(p, r, { stavkaId: "v1", danas: "2026-12-07" }).stavke[0].cijena, 0);
  const dop = prijedlogNarudzbeViska(p, r, { stavkaId: "v2", danas: "2026-12-07", cijenaKg: 4.57, vecNaruceno: 3 });
  assert.deepEqual([dop.stavke[0].masaJed, dop.stavke[0].cijena], [1.95, 8.91]); // samo dopuna 4,95 − 3 kg
  assert.ok(dop.napomena.includes("Dopuna"));
  const nar = [{ ...n, id: "n1", broj: "B-1", stavke: [{ ...n.stavke[0], masaJed: 182.25, cijena: 832.89 }] }, { id: "n2", projektId: "p1", stavke: [] }, glavna];
  let v = narudzbeViska(p, nar, []);
  assert.equal(v.length, 1);
  assert.deepEqual([v[0].naruceno, v[0].otpremljeno, v[0].preostalo, v[0].masaKg, v[0].iznos, v[0].jm], [1, 0, 1, 182.25, 832.89, "kom"]);
  v = narudzbeViska(p, nar, [{ id: "o2", broj: "OTP-1", projektId: "p1", stavke: [{ narudzbaStavkaId: "v1", kolicina: 1 }] }, { id: "o3", broj: "OTP-K", projektId: "p1", vrsta: "kooperant", stavke: [{ narudzbaStavkaId: "v1", kolicina: 1 }] }]);
  assert.deepEqual([v[0].otpremljeno, v[0].preostalo, v[0].otpremnice], [1, 0, ["OTP-1"]]);
});

test("stavka otpremnice za višak: preostala količina, bez mase, opis s kg i evidencijskim otpremnicama", () => {
  const v = { stavka: { id: "v1", naziv: "Spojni profili - dodatno (500-72)", jm: "kom" }, preostalo: 1, masaKg: 182.25 };
  const s = stavkaOtpremniceViska(v, { idStavke: () => "s1", evidencijske: ["OTP-16-12-1/26", null] });
  assert.deepEqual([s.id, s.narudzbaStavkaId, s.naziv, s.jm, s.kolicina, s.bezMase], ["s1", "v1", "Spojni profili - dodatno (500-72)", "kom", 1, true]);
  assert.equal(s.masaKg, undefined);
  assert.ok(s.opis.includes("182,25 kg"));
  assert.ok(s.opis.includes("OTP-16-12-1/26"));
  assert.ok(!stavkaOtpremniceViska(v, { idStavke: () => "s2" }).opis.includes("evidencijskom"));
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

test("stavke evidencijske otpremnice: po profilu s masom", () => {
  const p = projekt([{ id: "a", naziv: "X", masaJed: 0.11, kolicina: 100 }, { id: "b", naziv: "Y", masaJed: 2, kolicina: 5 }]);
  const r = izracunSpojnih(p, []);
  const { odabrani } = provjeriOtpremuSpojnih(r, { a: "12", b: "2" });
  let n = 0;
  const ev = stavkeOtpremniceSpojnih(odabrani, { idStavke: () => `s${++n}` });
  assert.deepEqual(ev.map((s) => [s.spojniId, s.kolicina, s.masaKg]), [["a", 12, 1.32], ["b", 2, 4]]);
});

test("evidencijska otpremnica ne čeka fakturiranje", () => {
  const otp = [{ id: "e", vrsta: "evidencijska", stavke: [{ kolicina: 1 }] }, { id: "k", vrsta: "kooperant", stavke: [{ kolicina: 1 }] }, { id: "o", stavke: [{ kolicina: 1 }] }];
  assert.equal(jeEvidencijska(otp[0]), true);
  assert.deepEqual(otpremniceZaObracun(otp, []).map((o) => o.id), ["o"]);
});

test("izvoz u Excel: detalji projekta u zaglavlju, formule s vrijednostima, usporedba s masom stranica", () => {
  const p = projekt([{ id: "a", naziv: "XP-01", masaJed: 0.5, kolicina: 100 }, { id: "b", naziv: "XP-02", masaJed: 2, kolicina: 10 }], {
    sifra: "999-01", naziv: "Probni projekt", status: "U izradi", mjestoIsporuke: "Probna ulica 1\n12345 Grad", rokPocetka: "2026-12-01", rokZavrsetka: "2027-01-15",
  });
  const otp = [{ id: "o1", broj: "OTP-1", datum: "2026-12-05", vrsta: "evidencijska", projektId: "p1", stavke: [{ spojniId: "a", kolicina: 40 }] }];
  const rez = izracunSpojnih(p, otp);
  const wb = napraviExcelSpojnih(XLSX, { projekt: p, kupac: { naziv: "Kupac d.o.o." }, voditelj: { prezime: "Probni", ime: "Voditelj" }, narudzba: { broj: "N-77" }, rez, danas: "2026-12-07" });
  const ws = XLSX.read(XLSX.write(wb, { type: "array", bookType: "xlsx" }), { type: "array", cellFormula: true }).Sheets["Spojni profili"];
  const v = (a) => ws[a]?.v;
  assert.equal(v("A1"), "SPOJNI PROFILI — RN 999-01");
  assert.deepEqual([v("A3"), v("B3")], ["Projekt:", "Probni projekt"]);
  assert.equal(v("B5"), "Kupac d.o.o.");
  assert.equal(v("B6"), "N-77");
  assert.equal(v("B7"), "Probna ulica 1, 12345 Grad");
  assert.equal(v("B8"), "Probni Voditelj");
  assert.equal(v("B9"), "01.12.2026. – 15.01.2027.");
  assert.equal(v("B11"), "07.12.2026.");
  assert.deepEqual(["A13", "B13", "D13", "G13"].map(v), ["Naziv", "Masa / kom (kg)", "Ukupno (kg)", "Otpremnice"]);
  assert.deepEqual([v("A14"), v("B14"), v("C14"), ws.D14.f, v("D14"), v("E14"), ws.F14.f, v("F14")], ["XP-01", 0.5, 100, "B14*C14", 50, 40, "C14-E14", 60]);
  assert.ok(v("G14").startsWith("OTP-1 (05.12.2026.) 40 kom"));
  assert.deepEqual([v("A16"), ws.D16.f, v("D16")], ["UKUPNO", "SUM(D14:D15)", 70]);
  // masa stranica 1.101 kg → 5 % = 55,05 kg; spojni 70 kg → višak 14,95 kg
  assert.equal(v("D19"), 1101);
  assert.equal(ws.D22.f, "D16/D19");
  assert.ok(Math.abs(v("D22") - 70 / 1101) < 1e-9);
  assert.deepEqual([ws.D24.f, v("D24")], ["MAX(0,D16-D23)", 14.95]);
  assert.equal(nazivDatotekeSpojnih({ sifra: "180/77" }, "2026-12-07"), "Spojni profili RN 180-77 2026-12-07.xlsx");
  assert.equal(nazivDatotekeSpojnih({ sifra: "RN 180-75" }, "2026-12-07"), "Spojni profili RN 180-75 2026-12-07.xlsx");
  const ws2 = napraviExcelSpojnih(XLSX, { projekt: { ...p, sifra: "RN 999-02" }, narudzba: { broj: " N-1 " }, rez, danas: "2026-12-07" }).Sheets["Spojni profili"];
  assert.deepEqual([ws2.A1.v, ws2.B4.v, ws2.B5.v, ws2.B6.v], ["SPOJNI PROFILI — RN 999-02", "RN 999-02", "—", "N-1"]);
});
