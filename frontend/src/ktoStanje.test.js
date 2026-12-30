import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { razvijPlan, projekcijaPrihoda, stvarniPromet, slozenPlan, dodajMjesece, redoviZaExcel, sazetakNovca, izracunKto, stanjeBanke } from "./ktoStanje.js";
import { napraviXlsx } from "./xlsxStil.js";

// Izmišljeni podaci.
const danas = "2027-01-10";

test("dodavanje mjeseci: kraj mjeseca", () => {
  assert.equal(dodajMjesece("2027-01-31", 1), "2027-02-28");
  assert.equal(dodajMjesece("2027-11-15", 3), "2028-02-15");
});

test("ručni plan: mjesečno do datuma, nakon zadnjeg izvoda; plaće se ne broje dvaput", () => {
  const plan = [
    { id: "a", racun: "rba", opis: "HBOR", iznos: 100, smjer: "odljev", datum: "2027-01-31", ponavljanje: "mjesecno", doDatuma: "2027-04-30", kategorija: "kredit" },
    { id: "b", racun: "rba", opis: "Plaće", iznos: 1000, smjer: "odljev", datum: "2027-01-15", ponavljanje: "mjesecno", kategorija: "placa" },
    { id: "c", racun: "rba", opis: "Plaća 1/2027", iznos: 1200, smjer: "odljev", datum: "2027-02-15", ponavljanje: "jednom", kategorija: "placa" },
    { id: "d", racun: "db", opis: "Leasing", iznos: 50, smjer: "odljev", datum: "2027-01-05", ponavljanje: "mjesecno", kategorija: "leasing" },
    { id: "e", racun: "rba", opis: "Revolving", iznos: 500, smjer: "priljev", datum: "2027-03-05", ponavljanje: "jednom", kategorija: "kredit" },
  ];
  const r = razvijPlan(plan, { racun: "rba", nakon: "2027-01-10", doDatuma: "2027-05-31", mjeseciPlacaKnjige: new Set(["2027-03"]) });
  const hbor = r.filter((x) => x.planId === "a").map((x) => x.datum);
  assert.deepEqual(hbor, ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  const place = r.filter((x) => x.kategorija === "placa").map((x) => `${x.planId}:${x.datum}`);
  // 15.1. = nakon zadnjeg izvoda? ne (10.1. < 15.1. → da); 2/2027 jednokratna umjesto mjesečne; 3/2027 u knjizi; 4. i 5. mjesečna
  assert.deepEqual(place, ["b:2027-01-15", "b:2027-04-15", "b:2027-05-15", "c:2027-02-15"]);
  assert.equal(r.find((x) => x.planId === "e").iznos, 500);
  assert.ok(!r.some((x) => x.planId === "d"));
});

test("projekcija prihoda: termin → kupaonice → rok, Nachlass, avans, PDV, rok plaćanja", () => {
  const projekti = [
    { id: "p1", sifra: "170-1", naziv: "Hala", status: "U izradi", kupacId: "k1", rokZavrsetka: "2027-06-30", termini: [{ id: "t1", datum: "2027-02-01", stavke: [{ narudzbaStavkaId: "s1", komada: 4 }] }] },
    { id: "p2", sifra: "180-1", naziv: "Kupaonice", status: "U izradi", kupacId: "k2", rokZavrsetka: "", stavkePod: [{ id: "sp1", izNarudzbeId: "s3" }], isporuke: [{ stavkaId: "sp1", komada: 2, datum: "2027-03-01" }, { stavkaId: "sp1", komada: 1, datum: "2027-03-05", isporuceno: true }] },
    { id: "p3", sifra: "170-2", naziv: "Gotovo", status: "Završen", kupacId: "k1" },
  ];
  const narudzbe = [
    { id: "n1", projektId: "p1", nachlass: 10, stavke: [{ id: "s1", kolicina: 10, cijena: 100 }, { id: "s2", kolicina: 1, cijena: 1000 }] },
    { id: "n2", projektId: "p2", stavke: [{ id: "s3", kolicina: 5, cijena: 200 }] },
    { id: "n3", projektId: "p3", stavke: [{ id: "s9", kolicina: 5, cijena: 200 }] },
  ];
  const otpremnice = [{ id: "o1", projektId: "p1", narudzbaId: "n1", datum: "2026-12-20", vrsta: "kupac", stavke: [{ narudzbaStavkaId: "s1", kolicina: 2 }] }];
  const kupci = [{ id: "k1", naziv: "Kupac HR", drzava: "", oib: "12345678903", zahlungszielDana: 15 }, { id: "k2", naziv: "Kunde GmbH", drzava: "Njemačka" }];
  const podloge = [{ id: "a1", vrsta: "avans", projektId: "p1", narudzbaId: "n1", zbroj: 100, osnovica: 2000 }]; // stopa 5 % bruto
  const { redovi, bezDatuma, projekti: pr } = projekcijaPrihoda({ projekti, narudzbe, otpremnice, kupci, podloge, danas });
  const p1 = redovi.filter((r) => r.projektId === "p1" && r.izvor !== "otpremnica");
  // termin: 4 kom (isporučeno 2 ide na termin → otvoreno 2): 180 neto − 5 % od 200 bruto = 170 × 1,25 = 212,5; datum 1.2. + 15 dana
  assert.deepEqual(p1.map((r) => `${r.izvor}:${r.datum}:${r.iznos}`), ["termin:2027-02-16:212.5", "rok:2027-07-15:1700"]);
  // ostatak na rok: s1 6 × 90 = 540 + s2 900 = 1440 − 5 % od 1600 bruto (80) = 1360 × 1,25 = 1700; avans 10 + 10 + 80 = 100
  const p2 = redovi.filter((r) => r.projektId === "p2");
  // isporučeno 5.3. bez otpremnice također ulazi (otpremnica slijedi)
  assert.deepEqual(p2.map((r) => `${r.izvor}:${r.datum}:${r.iznos}`), ["kupaonice:2027-03-31:400", "kupaonice:2027-04-04:200"]);
  assert.equal(bezDatuma.length, 1); // p2: bez roka projekta
  assert.equal(bezDatuma[0].iznos, 400); // 2 kom bez plana
  assert.ok(!redovi.some((r) => r.projektId === "p3"));
  assert.equal(pr.find((x) => x.sifra === "170-1").poRoku, true);
  // otpremnica iz prosinca nije u podlozi → priljev danas + 15
  const otp = redovi.find((r) => r.izvor === "otpremnica");
  assert.equal(otp.iznos, 212.5); // (2 × 100 × 0,9 − 5 % od 200) × 1,25
  assert.equal(otp.datum, "2027-01-25");
});

test("kupaonice: isporučeno otpremnicom (isporukaIds) i zatvoreno bez otpremnice ne ulaze u projekciju; DE kupac s praznom državom", () => {
  const projekti = [{ id: "pk", sifra: "180-9", naziv: "K", status: "U izradi", kupacId: "kd", rokZavrsetka: "2027-05-01", stavkePod: [{ id: "sp", izNarudzbeId: "sn" }],
    isporuke: [{ id: "i1", stavkaId: "sp", komada: 1, isporuceno: true, uOtpremniciId: "ok" }, { id: "i2", stavkaId: "sp", komada: 1, zatvorenoBezOtpremnice: true, zatvorenoDatum: "" }, { id: "i3", stavkaId: "sp", komada: 1, datum: "2027-03-01" }] }];
  const narudzbe = [{ id: "nk", projektId: "pk", stavke: [{ id: "sn", naziv: "Bad Typ A", kolicina: 4, cijena: 1000 }] }];
  const otpremnice = [{ id: "ok", projektId: "pk", datum: "2026-10-01", vrsta: "kupac", fakturiranoRucno: true, stavke: [{ naziv: "Pod — B3", kolicina: 1, isporukaIds: ["i1"] }] }];
  const kupci = [{ id: "kd", naziv: "Kunde GmbH", drzava: "", oib: "DE123456789" }];
  const { redovi } = projekcijaPrihoda({ projekti, narudzbe, otpremnice, kupci, podloge: [], danas });
  // 4 − 1 isporučeno − 1 zatvoreno = 2: 1 po planu kupaonica (1.3.), 1 na rok; bez PDV-a (DE porezni broj)
  assert.deepEqual(redovi.map((r) => `${r.izvor}:${r.iznos}`), ["kupaonice:1000", "rok:1000"]);
});

test("termini: isporuka kupaonica (isporukaIds) pokriva najraniji termin; zatvoreno bez otpremnice ne ulazi", () => {
  const projekti = [{ id: "pt", sifra: "180-8", status: "U izradi", kupacId: "kd", stavkePod: [{ id: "sp", izNarudzbeId: "sn" }],
    termini: [{ id: "t1", datum: "2026-12-01", stavke: [{ narudzbaStavkaId: "sn", komada: 2 }] }, { id: "t2", datum: "2027-03-01", stavke: [{ narudzbaStavkaId: "sn", komada: 4 }] }],
    isporuke: [{ id: "i1", stavkaId: "sp", komada: 1, uOtpremniciId: "ok" }, { id: "i2", stavkaId: "sp", komada: 1, uOtpremniciId: "ok" }, { id: "i3", stavkaId: "sp", komada: 1, zatvorenoBezOtpremnice: true }] }];
  const narudzbe = [{ id: "nk", projektId: "pt", stavke: [{ id: "sn", naziv: "Bad", kolicina: 6, cijena: 1000 }] }];
  const otpremnice = [{ id: "ok", projektId: "pt", datum: "2026-11-28", vrsta: "kupac", fakturiranoRucno: true, stavke: [{ naziv: "Pod — B3", kolicina: 2, isporukaIds: ["i1", "i2"] }] }];
  const { redovi } = projekcijaPrihoda({ projekti, narudzbe, otpremnice, kupci: [{ id: "kd", naziv: "Kunde GmbH", drzava: "Njemačka" }], podloge: [], danas });
  // 6 − 2 isporučeno (pokriva t1) − 1 zatvoreno = 3 u t2 (1.3. + 30)
  assert.deepEqual(redovi.map((r) => `${r.izvor}:${r.datum}:${r.iznos}`), ["termin:2027-03-31:3000"]);
});

test("stvarni promet i plan: saldo, dospjelo u stanju danas, sporno, isključeno, staro", () => {
  const st = stvarniPromet({ donos: { datum: "2027-01-01", iznos: 1000 }, stavke: [{ datum: "2027-01-04", iznos: -100, partner: "A" }, { datum: "2027-01-04", iznos: 50, partner: "B" }, { datum: "2027-01-08", iznos: -20, partner: "C" }] });
  assert.equal(st.stanje, 930);
  assert.deepEqual(st.redovi.filter((r) => r.tip === "saldo").map((r) => r.saldo), [950, 930]);
  const stavke = [
    { kljuc: "iz|1", vrsta: "izlazni", datum: "2027-01-05", iznos: 200 },  // dospjelo → danas
    { kljuc: "ul|1", vrsta: "ulazni", datum: "2027-01-20", iznos: -300 },
    { kljuc: "ul|2", vrsta: "ulazni", datum: "2027-01-25", iznos: -50 },    // sporno
    { kljuc: "ul|3", vrsta: "ulazni", datum: "2027-01-26", iznos: -70 },    // isključeno
    { kljuc: "ul|4", vrsta: "ulazni", datum: "2026-05-01", iznos: -999, staro: true },
    { kljuc: "iz|2", vrsta: "izlazni", datum: "2027-02-10", iznos: 500 },  // pomaknuto na 5.3.
    { kljuc: "pl|x", vrsta: "plan", datum: "2027-09-01", iznos: -5 },      // izvan razdoblja
  ];
  const korekcije = { "ul|2": { status: "sporno" }, "ul|3": { status: "iskljuceno" }, "iz|2": { datum: "2027-03-05" } };
  const p = slozenPlan({ stavke, korekcije, stanje: 930, danas, doDatuma: "2027-06-30" });
  assert.deepEqual(p.redovi.filter((r) => r.tip === "saldo").map((r) => `${r.datum}:${r.saldo}`), ["2027-01-10:1130", "2027-01-20:830", "2027-01-25:830", "2027-03-05:1330"]);
  assert.equal(p.kraj, 1330);
  assert.deepEqual(p.najnize, { saldo: 830, datum: "2027-01-20" });
  assert.equal(p.iskljuceno, 1);
  assert.deepEqual(p.staro, { n: 1, iznos: -999 });
  assert.deepEqual(p.dospjelo, { priljevi: 200, odljevi: 0 });
  assert.equal(p.mjeseci.find((m) => m.mjesec === "2027-01").odljevi, -300);
});

test("ulazni dospio prije više od 60 dana = staro (osim kad ima ispravak datuma)", () => {
  const st = [{ kljuc: "u1", vrsta: "ulazni", datum: "2026-10-01", iznos: -100 }, { kljuc: "u2", vrsta: "ulazni", datum: "2026-10-02", iznos: -40 }, { kljuc: "i1", vrsta: "izlazni", datum: "2026-10-01", iznos: 70 }];
  const p = slozenPlan({ stavke: st, korekcije: { u2: { datum: "2027-01-31" } }, stanje: 0, danas, doDatuma: "2027-12-31" });
  assert.deepEqual(p.staro, { n: 1, iznos: -100 });
  assert.equal(p.kraj, 30); // kupac 70 (dospjelo, ostaje) − 40 (pomaknuto na 31.1.)
});

test("izvoz u Excel: datoteka se čita, boje i formati", () => {
  const st = stvarniPromet({ donos: { datum: "2027-01-01", iznos: 1000 }, stavke: [{ datum: "2027-01-04", iznos: -100, partner: "A", rnBr: "1/1/1", rn: "10-01" }] });
  const p = slozenPlan({ stavke: [{ kljuc: "iz|1", vrsta: "izlazni", datum: "2027-01-20", iznos: 200, opis: "Kupac & Co <d.o.o.>" }, { kljuc: "pr|1", vrsta: "projekcija", datum: "2027-02-20", iznos: 300, opis: "Projekcija", izvor: "termin" }], stanje: 900, danas, doDatuma: "2027-12-31" });
  const x = redoviZaExcel({ naziv: "RBA", iban: "HR00", stvarno: [...st.redovi, { tip: "saldo", saldo: st.stanje, plava: true }], plan: p.redovi });
  const bajti = napraviXlsx({ list: "Kto RBA", ...x });
  const XLSX = createRequire(import.meta.url)("xlsx");
  const wb = XLSX.read(bajti, { type: "array", cellStyles: true });
  const ws = wb.Sheets["Kto RBA"];
  assert.equal(ws.F6.v, "Donos (stanje izvoda)");
  assert.equal(ws.C6.v, 1000);
  assert.equal(ws.A7.w || XLSX.SSF.format("dd.mm.yyyy", ws.A7.v), "04.01.2027");
  assert.equal(ws.D7.v, 100);
  assert.equal(ws.F9.v, 900); // stanje danas (plavo)
  assert.equal(ws.F10.v, "Kupac & Co <d.o.o.>");
  assert.equal(ws.C10.v, 200);
  assert.equal(ws.F11.v, 1100);
  assert.equal(ws.F13.v, 1400);
});

test("sažetak novca za Start: stanje, najniže u 90 dana, kupci dospjelo, dobavljači ovaj tjedan", () => {
  const podaci = {
    racuni: [{ kljuc: "rba", naziv: "RBA", donos: { datum: "2027-01-01", iznos: 1000 }, stavke: [{ datum: "2027-01-05", iznos: -100 }], zadnji: { datum: "2027-01-05", uskladjeno: true } },
      { kljuc: "db", naziv: "Deutsche Bank", donos: { datum: "2027-01-01", iznos: 500 }, stavke: [], zadnji: { datum: "2027-01-02" } }],
    otvoreno: [
      { kljuc: "iz|1", vrsta: "izlazni", racun: "rba", datum: "2027-01-03", iznos: 300, opis: "Kupac A" },
      { kljuc: "iz|2", vrsta: "izlazni", racun: "rba", datum: "2027-01-04", iznos: 200, opis: "Econ d.o.o.", interni: true },
      { kljuc: "ul|1", vrsta: "ulazni", racun: "rba", datum: "2027-01-14", iznos: -700, opis: "Dob" },
      { kljuc: "ul|2", vrsta: "ulazni", racun: "rba", datum: "2027-01-08", iznos: -50, opis: "Dob" },
      { kljuc: "ul|3", vrsta: "ulazni", racun: "rba", datum: "2026-09-01", iznos: -999, opis: "Stari" },
    ],
    plan: [], korekcije: {}, place: [],
  };
  const s = sazetakNovca({ podaci, projekcija: { redovi: [] }, danas, dana: 90 });
  assert.equal(s.ukupno, 1400);
  assert.equal(s.kupciDospjelo, 300);
  assert.equal(s.kupacaDospjelo, 1);
  assert.equal(s.dobavljaciTjedan, 700);
  assert.equal(s.dobavljaciDospjelo, 50);
  const rba = s.racuni.find((r) => r.kljuc === "rba");
  // 900 + 300 (kupac danas) − 50 (dospjelo danas) = 1150; 14.1. − 700 = 450
  assert.deepEqual(rba.najnize, { saldo: 450, datum: "2027-01-14" });
  assert.equal(izracunKto({ podaci, racun: "xx", danas, doDatuma: "2027-04-10" }), null);
});

test("stanje banke na vrhu Kto stanja: stanje, upozorenja izvoda i razlika prema zadnjem izvodu", () => {
  const sada = Date.parse("2027-01-10T10:00:00Z");
  const most = { vrijeme: "2027-01-10T09:58:00Z", dostupno: true };
  const podaci = {
    racuni: [
      { kljuc: "rba", naziv: "RBA", donos: { datum: "2027-01-01", iznos: 1000 }, stavke: [{ datum: "2027-01-08", iznos: -100 }], zadnji: { datum: "2027-01-08", zavrsno: 900, broj: "3" } },
      // nedostaje izvod: stavke daju 400, a zadnji izvod kaže 450
      { kljuc: "db", naziv: "Deutsche Bank", donos: { datum: "2027-01-01", iznos: 500, izracunato: true }, stavke: [{ datum: "2027-01-02", iznos: -100 }], zadnji: { datum: "2027-01-02", zavrsno: 450, broj: "7" } },
    ],
    banka: {
      rba: { izvodi: [{ datumDo: "2027-01-05", pocetno: 1000, zavrsno: 1000 }, { datumDo: "2027-01-08", pocetno: 1000, zavrsno: 900 }], most },
      db: { izvodi: [{ datumDo: "2027-01-02", pocetno: 500, zavrsno: 450, uskladjeno: false }], most: null },
    },
  };
  const s = stanjeBanke({ podaci, danas, sada });
  const [rba, db] = s.racuni;
  assert.equal(s.ukupno, 1300);
  assert.equal(rba.stanje, 900);
  assert.equal(rba.razlika, 0);
  assert.equal(rba.danaOdZadnjeg, 2);
  assert.deepEqual(rba.upozorenja, []);
  assert.equal(db.razlika, -50);
  assert.equal(db.donosIzracunat, true);
  assert.ok(db.upozorenja.some((u) => u.includes("ne slaže")));
  assert.ok(db.upozorenja.some((u) => u.includes("Zadnji izvod je od prije 8 dana")));
  assert.ok(db.upozorenja.some((u) => u.includes("Most se za ovaj račun još nije javio")));
  // stariji odgovor poslužitelja bez "banka": bez upozorenja, stanje i razlika i dalje
  const bez = stanjeBanke({ podaci: { racuni: podaci.racuni }, danas, sada });
  assert.deepEqual(bez.racuni[0].upozorenja, []);
  assert.equal(bez.racuni[1].razlika, -50);
  assert.equal(bez.racuni[1].danaOdZadnjeg, 8);
  const neslaze = stanjeBanke({ podaci: { racuni: [{ ...podaci.racuni[1], zadnji: { ...podaci.racuni[1].zadnji, uskladjeno: false } }] }, danas, sada });
  assert.ok(neslaze.racuni[0].upozorenja[0].includes("ne slaže"));
  // nema izvoda u prozoru Banke (stariji od 400 dana): sažetak iz zadnjeg izvoda — upozorenje o starom izvodu, ne "nema izvoda"
  const star = stanjeBanke({ podaci: { racuni: [podaci.racuni[1]], banka: { db: { izvodi: [], most } } }, danas, sada });
  assert.ok(star.racuni[0].upozorenja.some((u) => u.includes("prije 8 dana")));
  assert.ok(!star.racuni[0].upozorenja.some((u) => u.includes("nema nijednog")));
  assert.equal(stanjeBanke({ podaci: null, danas }), null);
});
