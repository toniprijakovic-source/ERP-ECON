// Test: Računi naplata i Računi ulazni (racuni-izracun.js, racuni-knjige.js). Čitanje specifikacije faktura (plaćanja u retcima ispod računa,
// odbitak avansa, "SVEUKUPNO"), spajanje uplata s izvoda (isti broj u dvije godine, Skonto, dva računa u jednom opisu), neto po kupcu,
// interni računi podružnici, popis za Poreznu; knjiga ulaznih (osnovica + PDV, plaćeno u knjizi ili izvodom); API (most predaje retke,
// pristup samo popis / glavni administrator). Pokretanje: `npm test` u mapi backend. Svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const R = require("../racuni-izracun");
const PORT = Number(process.env.TEST_PORT_RACUNI || 3151);
const MOST_TOKEN = "test-most-token-0123456789abcdef";
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const xl = (iso) => (Date.parse(`${iso}T00:00:00Z`) / 864e5) + 25569; // ISO → Excel serijski broj

console.log("— Brojevi računa u opisu uplate");
provjeri("DOC/86 1 8, RE:125/1/8, dva računa zaredom, 121-1-8", JSON.stringify(R.brojeviIzTeksta("DOC/86 1 8/3000.00 | KD: RE:125/1/8 SK:0,00 | 119/1/8/120/1/8 | HR00 121-1-8")) === JSON.stringify(["86/1/8", "125/1/8", "119/1/8", "120/1/8", "121/1/8"]));
provjeri("datum 17.04.2026 i 2026-12-15 nisu broj računa", R.brojeviIzTeksta("17.04.2026 2026-12-15").length === 0);

// Izmišljena specifikacija: zaglavlje 4 retka, HR i INO dio, plaćanja ispod računa, odbitak avansa (serija 9 i INO negativni red), SVEUKUPNO.
const spec = [
  ["Specifikacija faktura i plačanja", "", 2026], ["HR -tržište"], ["", "", "", "Faktura"], ["Investitor", "Projekt", "RN", " -broj "],
  ["Kupac Jedan d.o.o.", "Hala", "10-01", "5/1/15", xl("2026-02-01"), xl("2026-02-15"), "", 1000, "", "", 400, xl("2026-02-20"), ""],
  ["", "", "", "", "", "", "", "", "", "", 600, xl("2026-03-10"), ""],              // ostatak plaćen u drugom retku
  ["", "", "", "", "", "", 0, 1000, "", 0, 1000, "", 0],                              // zbroj grupe
  ["", "Stubište", "10-02", "44/1/15", xl("2026-03-13"), xl("2026-03-28"), "", 2000, "", "", 1000, xl("2026-03-24"), ""],
  ["", "", "", "21/1/9", xl("2026-03-13"), "", -1000, "", "", "", 1000, "Avans", ""], // zatvaranje avansa
  ["", "Ograda", "10-03", "60/1/15", xl("2026-11-02"), xl("2026-11-16"), "", 500, "", "", "", "", ""], // neplaćeno, dospjelo
  ["", "Ograda", "10-03", "61/1/15", xl("2026-11-20"), xl("2026-11-30"), "", 300, "", "", 300, "KOM 2026/7", "Kompenzacija"],
  ["INO -tržište"],
  ["Kunde GmbH", "BV Nord", "20-01", "8/1/8", xl("2025-01-31"), xl("2025-02-14"), "", 900, "", "", 300, "", "Avans"],
  ["", "", "", "2/1/8", xl("2025-02-14"), "", -300, "", "", "", 600, xl("2025-02-24"), ""],  // INO odbitak avansa + plaćanje ostatka
  ["", "", "", "", "", "", "", "", "", "", 18, "", "2,00% Skonto"],
  ["", "BV Süd", "20-02", "9/1/8", xl("2026-12-01"), xl("2026-12-15"), "", 5000, "", "", "", "", ""],
  ["Econ d.o.o.", "", "", "77/1/8", xl("2026-10-01"), xl("2026-10-15"), "", 700, "", "", "", "", ""],
  ["SVEUKUPNO:", "", "", "", "", "", 0, 0, "", 0, 0, "", 5700],
];
const s = R.procitajSpecifikaciju(spec, 2026);
console.log("\n— Specifikacija faktura");
provjeri("računi bez dokumenata odbitka (5/1/15, 44/1/15, 60, 61, 8/1/8, 9/1/8, 77/1/8)", s.racuni.map((r) => r.broj).join() === "5/1/15,44/1/15,60/1/15,61/1/15,8/1/8,9/1/8,77/1/8", s.racuni.map((r) => r.broj).join());
const r5 = s.racuni[0], r44 = s.racuni[1], r61 = s.racuni[3], r8 = s.racuni[4];
provjeri("plaćanje u retku ispod računa se zbraja (400 + 600)", r5.placeno === 1000 && r5.placanja.length === 2 && r5.datumPlacanja === "2026-03-10", JSON.stringify(r5));
provjeri("serija 9: avans 1000 na računu iznad, ne broji se kao novac", r44.avans === 1000 && r44.placeno === 1000, JSON.stringify([r44.avans, r44.placeno]));
provjeri("kompenzacija prepoznata", r61.kompenzacija === true);
provjeri("INO: negativni red ispod računa = avans 300; plaćanje 600 + Skonto 18; \"Avans\" na računu se ne broji dvaput", r8.avans === 300 && r8.placeno === 618 && r8.trziste === "INO", JSON.stringify(r8));
provjeri("SVEUKUPNO iz tablice", s.stanjeTablice === 5700);

console.log("\n— Naplata");
const izlazni = [
  { broj: "60/1/15", datum: "2026-11-02", dospijece: "2026-11-16", kupac: { naziv: "Kupac Jedan d.o.o.", oib: "12345678903" }, iznosi: { ukupno: 500 }, vrsta: "racun" },
  { broj: "9/1/8", datum: "2026-12-01", dospijece: "2026-12-15", kupac: { naziv: "Kunde GmbH", oib: "" }, iznosi: { ukupno: 5000 }, vrsta: "racun" },
  { broj: "8/1/8", datum: "2026-06-01", dospijece: "2026-06-15", kupac: { naziv: "Kunde GmbH", oib: "" }, iznosi: { ukupno: 800 }, vrsta: "racun" }, // isti broj, druga godina
  { broj: "99/1/15", datum: "2026-12-10", dospijece: "2026-12-24", kupac: { naziv: "Kupac Jedan d.o.o.", oib: "12345678903" }, iznosi: { ukupno: 100 }, vrsta: "racun" }, // nije u specifikaciji
];
const uplate = [
  { racun: "rba", datum: "2026-12-05", iznos: 490, partner: "KUPAC JEDAN", opis: "Plaćanje 60/1/15 SK:10,00", ref: "" },
  { racun: "db", datum: "2026-12-18", iznos: 800, partner: "Kunde GmbH", opis: "Rechnung 8 1 8", ref: "" },   // 8/1/8 iz 2026 (2025-ti je plaćen)
  { racun: "rba", datum: "2026-12-19", iznos: 50000, partner: "RAIFFEISENBANK", opis: "KRD korištenje", ref: "" },
];
const n = R.izracunNaplate({ izlazni, spec: s, uplate, danas: "2026-12-22", pocetakIzvoda: "2026-08-07" });
const nr = (b, g) => n.racuni.find((r) => r.broj === b && r.godina === g);
provjeri("60/1/15: uplata 490 + Skonto 10 = plaćeno; razlika: uplata nije upisana u specifikaciju", nr("60/1/15", "2026").otvoreno === 0 && nr("60/1/15", "2026").razlike.some((x) => /nije upisana/.test(x)), JSON.stringify(nr("60/1/15", "2026")));
provjeri("isti broj 8/1/8: uplata ide otvorenom (2026), ne plaćenom iz 2025", nr("8/1/8", "2026").otvoreno === 0 && nr("8/1/8", "2025").uplate.length === 0, JSON.stringify([nr("8/1/8", "2026"), nr("8/1/8", "2025")]));
provjeri("9/1/8 dospio 15.12., neplaćen → kasni 7 dana", nr("9/1/8", "2026").dospjelo && nr("9/1/8", "2026").danaKasni === 7);
provjeri("99/1/15 nije u specifikaciji → razlika", nr("99/1/15", "2026").razlike.some((x) => /nije upisan u specifikaciju/.test(x)));
provjeri("kredit banke ostaje među uplatama bez računa", n.nespojeneUplate.length === 1 && n.nespojeneUplate[0].iznos === 50000);
const econ = n.kupci.find((k) => k.kupac === "Econ d.o.o.");
provjeri("račun vlastitoj podružnici je interni, nije u dugu kupaca", econ?.interni === true && n.ukupno.interno === 700 && !n.racuni.filter((r) => !r.interni).some((r) => r.kupac === "Econ d.o.o."), JSON.stringify(n.ukupno));
provjeri("neto po kupcima = otvoreno + preplate (bez internog)", Math.abs(n.ukupno.neto - (n.ukupno.otvoreno + n.ukupno.preplaceno)) < 0.01, JSON.stringify(n.ukupno));
const por = n.porezna["2026-12"] || [];
provjeri("Porezna 12/2026: domaći 60/1/15 s izvoda (500 uklj. Skonto); strani kupci ne", por.length === 1 && por[0].broj === "60/1/15" && por[0].iznos === 500 && por[0].nacin === "izvod", JSON.stringify(por));
provjeri("Porezna 11/2026: kompenzacija 61/1/15 bez datuma ne ulazi; 3/2026 plaćanja iz specifikacije", !(n.porezna["2026-11"] || []).length && (n.porezna["2026-03"] || []).some((x) => x.broj === "5/1/15" && x.nacin === "specifikacija"), JSON.stringify([n.porezna["2026-11"], n.porezna["2026-03"]]));
// Nalazi pregleda koda (22.12.): izmišljeni kupci i iznosi.
{
  const H = (o) => Object.assign(Array(13).fill(""), o);
  const P = (redovi, izlazni = [], uplate = []) => R.izracunNaplate({ izlazni, spec: R.procitajSpecifikaciju(redovi, 2026), uplate, danas: "2026-12-22", pocetakIzvoda: "2026-08-07" });
  const zag = [H({ 0: "Tržište HR" }), H({}), H({}), H({ 0: "Investitor" })];
  // plaćeno prije izvoda (spec) + nova rata s izvoda (nije upisana) = zbroj
  let x = P([...zag, H({ 0: "Kupac A", 3: "10/1/1", 4: xl("2026-06-01"), 5: xl("2026-07-01"), 7: 10000, 10: 5000, 11: xl("2026-07-01") })], [], [{ datum: "2026-09-01", iznos: 5000, opis: "RACUN 10/1/1", racun: "rba" }]);
  provjeri("rata prije izvoda (spec) + rata s izvoda = plaćeno", x.racuni[0].otvoreno === 0 && x.racuni[0].razlike.some((t) => /nije upisana/.test(t)), JSON.stringify(x.racuni[0]));
  // jedna uplata za dva računa, prvi s odbitkom avansa
  x = P([...zag, H({ 0: "Kupac B", 3: "20/1/1", 4: xl("2026-09-01"), 5: xl("2026-10-01"), 7: 10000 }), H({ 3: "5/1/9", 7: -3000 }), H({ 3: "21/1/1", 4: xl("2026-09-01"), 5: xl("2026-10-01"), 7: 5000 })], [], [{ datum: "2026-10-05", iznos: 12000, opis: "RN 20/1/1 21/1/1", racun: "rba" }]);
  provjeri("uplata za 2 računa uzima u obzir avans → oba zatvorena", x.racuni.every((r) => r.otvoreno === 0) && x.ukupno.dospjelo === 0, JSON.stringify(x.racuni.map((r) => [r.broj, r.otvoreno])));
  // serija 9 bez plaćanja na svom retku ne briše plaćanje računa
  x = P([...zag, H({ 0: "Kupac C", 3: "30/1/1", 4: xl("2026-05-01"), 5: xl("2026-05-30"), 7: 10000, 10: 7000, 11: xl("2026-05-20") }), H({ 3: "6/1/9", 7: -3000 })]);
  provjeri("serija 9 bez plaćanja: plaćanje 7000 ostaje (Porezna 5/2026)", x.racuni[0].otvoreno === 0 && (x.porezna["2026-05"] || []).length === 1, JSON.stringify([x.racuni[0].placanja, x.porezna]));
  // kompenzacija s datumom u tekstu ulazi u Poreznu
  x = P([...zag, H({ 0: "Kupac D", 3: "40/1/1", 4: xl("2026-09-01"), 7: 4000, 10: 4000, 11: "KOM 15.10.2026" })]);
  provjeri("'KOM 15.10.2026' → Porezna 10/2026 kao kompenzacija", (x.porezna["2026-10"] || [])[0]?.nacin === "kompenzacija", JSON.stringify(x.porezna));
  // druga rata bez broja na izvodu: Porezna iz specifikacije
  x = P([...zag, H({ 0: "Kupac E", 3: "50/1/1", 4: xl("2026-08-20"), 7: 10000, 10: 5000, 11: xl("2026-09-10") }), H({ 10: 5000, 11: xl("2026-10-10") })], [], [{ datum: "2026-09-10", iznos: 5000, opis: "50/1/1", racun: "rba" }]);
  provjeri("druga rata bez broja: Porezna ima 9/2026 i 10/2026", (x.porezna["2026-09"] || []).length === 1 && (x.porezna["2026-10"] || []).length === 1 && x.racuni[0].otvoreno === 0, JSON.stringify(x.porezna));
  // ERP naziv kupca + preneseni račun iz specifikacije = jedan kupac, preplata prebijena
  x = P([...zag, H({ 0: "Kupac F", 3: "200/1/1", 4: xl("2025-11-01"), 7: 1000, 10: 6000, 11: xl("2025-12-01") }), H({ 3: "60/1/1", 4: xl("2026-09-01"), 5: xl("2026-10-01"), 7: 5000 })],
    [{ broj: "60/1/1", datum: "2026-09-01", dospijece: "2026-10-01", kupac: { naziv: "Kupac F GmbH", oib: "" }, iznosi: { ukupno: 5000 } }, { broj: "61/1/1", datum: "2026-11-01", dospijece: "2026-12-01", kupac: { naziv: "Kupac F GmbH", oib: "" }, iznosi: { ukupno: 100 } }]);
  provjeri("isti kupac pod dva naziva → jedan redak, neto prebijen", x.kupci.length === 1 && x.ukupno.dospjeloNeto === 100, JSON.stringify(x.kupci));
  // odobrenje iz ERP-a umanjuje dug, nije "preplata"
  x = P([...zag, H({ 0: "Kupac G", 3: "70/1/1", 4: xl("2026-09-01"), 5: xl("2026-10-01"), 7: 1000 })], [{ broj: "71/1/1", datum: "2026-09-15", kupac: { naziv: "Kupac G" }, iznosi: { ukupno: -1000 }, vrsta: "odobrenje" }]);
  provjeri("odobrenje iz ERP-a prebija dug kupca", x.ukupno.neto === 0 && x.ukupno.preplaceno === 0 && x.ukupno.odobrenja === -1000, JSON.stringify(x.ukupno));
  provjeri("broj s vodećom nulom i 'Skonto 30,00'", R.brojeviIzTeksta("RE 86/01/08 Skonto 30,00")[0] === "86/1/8");
  // ulazni: kratki broj ne pogađa poziv na broj drugog dobavljača
  const u = R.izracunUlaznih({ racuni: [{ dobavljac: "Dobavljac Jedan d.o.o.", broj: "2612", iznos: 5000, dospijece: "2026-12-01", datumRacuna: "2026-11-01" }, { dobavljac: "Dobavljac Dva GmbH", broj: "SIN1903", iznos: 3000, dospijece: "2026-12-01", datumRacuna: "2026-11-01" }],
    isplate: [{ datum: "2026-12-10", iznos: -3000, partner: "Dobavljac Dva", opis: "SIN1903", ref: "HR00 20261210" }, { datum: "2026-12-11", iznos: -5000, partner: "DOBAVLJAC JEDAN DOO", opis: "racun 2612" }], danas: "2026-12-22" });
  provjeri("ulazni: '2612' ne pogađa 'HR00 20261210'; obje isplate spojene", u.racuni.every((r) => r.otvoreno === 0) && !u.nespojeneIsplate.length, JSON.stringify(u.racuni.map((r) => [r.broj, r.otvoreno])));

  // Drugi pregled (22.12.)
  let sp = R.procitajSpecifikaciju([...zag, H({ 0: "Kupac A", 3: "10/1/1", 4: xl("2026-09-01"), 7: 5000 }), H({ 3: "5/1/9", 4: xl("2026-10-01"), 7: -1000 }), H({ 3: "6/1/9", 4: xl("2026-10-01"), 7: -2000 }), H({ 3: "11/1/1", 4: xl("2026-10-01"), 7: 8000 })], 2026);
  provjeri("dva odbitka iznad računa istog datuma → oba tom računu", sp.racuni[0].avans === 0 && sp.racuni[1].avans === 3000, JSON.stringify(sp.racuni.map((r) => [r.broj, r.avans])));
  sp = R.procitajSpecifikaciju([...zag, H({ 0: "Kupac A", 3: "5/1/9", 4: xl("2026-10-01"), 7: -1000, 10: 4000, 11: xl("2026-11-05") }), H({ 3: "11/1/1", 4: xl("2026-10-02"), 7: 5000 })], 2026);
  provjeri("odbitak bez računa iznad → idućem računu, s uplatom", sp.racuni[0].avans === 1000 && sp.racuni[0].placeno === 4000, JSON.stringify(sp.racuni[0]));
  sp = R.procitajSpecifikaciju([...zag, H({ 0: "Kupac A", 3: "10/1/1", 4: xl("2026-09-01"), 7: 5000 }), H({ 0: "INO-Gradnja d.o.o.", 3: "12/1/1", 4: xl("2026-09-02"), 7: 7000 }), H({ 0: "Kupac C", 3: "13/1/1", 4: xl("2026-09-03"), 7: 3000 })], 2026);
  provjeri("kupac 'INO-…' s brojem računa nije naslov dijela", sp.racuni.length === 3 && sp.racuni.every((r) => r.trziste === "HR"), JSON.stringify(sp.racuni.map((r) => [r.broj, r.trziste])));
  sp = R.procitajSpecifikaciju([...zag, H({ 0: "Kupac H", 3: "20/1/1", 4: xl("2026-09-01"), 7: 2000 }), H({ 3: "7/1/9", 4: xl("2026-09-01"), 7: -1000, 10: 1000, 11: xl("2026-09-20") })], 2026);
  provjeri("uplata na retku odbitka s kasnijim datumom = novac", sp.racuni[0].avans === 1000 && sp.racuni[0].placeno === 1000, JSON.stringify(sp.racuni[0]));
  sp = R.procitajSpecifikaciju([...zag, H({ 0: "Kupac D", 3: "40/1/1", 4: xl("2026-09-01"), 7: 4000, 10: 4000, 11: "15.10.2026 KOM 2026/7" }), H({ 0: "Kupac E", 3: "41/1/1", 4: xl("2026-09-01"), 7: 4000, 10: 4000, 11: xl("2026-10-15"), 12: "isporuka 12 kom stupova" })], 2026);
  provjeri("'15.10.2026 KOM' = kompenzacija; '12 kom' u napomeni nije", sp.racuni[0].kompenzacija && sp.racuni[0].placanja[0].datum === "2026-10-15" && !sp.racuni[1].kompenzacija, JSON.stringify(sp.racuni.map((r) => [r.kompenzacija, r.placanja])));
  x = P([...zag, H({ 0: "Kupac K", 3: "7/1/1", 4: xl("2026-09-01"), 7: 1000 }), H({ 10: 30, 11: "Skonto" })], [], [{ datum: "2026-10-05", iznos: 970, opis: "RN 7/1/1 SK 30,00", racun: "rba" }]);
  provjeri("Skonto upisan i u specifikaciji i na izvodu: bez lažnog ostatka", x.racuni[0].otvoreno === 0 && !x.nespojeneUplate.length, JSON.stringify([x.racuni[0], x.nespojeneUplate]));
  x = P([...zag, H({ 0: "Kupac L", 3: "30/1/1", 4: xl("2026-08-20"), 7: 1300, 10: 1000, 11: xl("2026-09-10") })], [], [{ datum: "2026-09-10", iznos: 1000, opis: "uplata po ugovoru", racun: "rba" }, { datum: "2026-11-10", iznos: 300, opis: "RN 30/1/1", racun: "rba" }]);
  provjeri("Porezna: rata iz specifikacije (9/2026) i rata s izvoda (11/2026)", (x.porezna["2026-09"] || []).length === 1 && (x.porezna["2026-11"] || []).length === 1, JSON.stringify(x.porezna));
  x = P([...zag], [{ broj: "20/1/1", datum: "2026-10-01", dospijece: "2026-11-01", kupac: { naziv: "Kupac M", oib: "12345678901" }, iznosi: { ukupno: 1000 } }, { broj: "21/1/1", datum: "2026-11-10", kupac: { naziv: "Kupac M", oib: "12345678901" }, iznosi: { ukupno: -1000 }, vrsta: "odobrenje" }, { broj: "22/1/1", datum: "2026-12-10", dospijece: "2027-01-15", kupac: { naziv: "Kupac M", oib: "12345678901" }, iznosi: { ukupno: 500 } }]);
  provjeri("odobrenje zatvara dospjeli račun: ništa dospjelo", x.ukupno.dospjeloNeto === 0 && x.ukupno.neto === 500, JSON.stringify(x.ukupno));
  const u2 = R.izracunUlaznih({ racuni: [{ dobavljac: "Alat Servis d.o.o.", broj: "7/1/1", iznos: 300, datumRacuna: "2026-09-01", dospijece: "2026-10-01" }, { dobavljac: "Metal Trade d.o.o.", broj: "MT-1001", iznos: 1000, datumRacuna: "2026-10-01", dospijece: "2026-10-31" }],
    isplate: [{ datum: "2026-10-05", iznos: -1200, partner: "BETON MIX D.O.O.", opis: "racun 7/1/1" }, { datum: "2026-10-20", iznos: -5000, partner: "METAL TRADE", opis: "MT-1001 MT-1002" }], danas: "2026-12-22" });
  provjeri("ulazni: '7/1/1' drugog dobavljača se ne spaja; višak skupne isplate u nespojenima", u2.racuni[0].izIzvoda === 0 && u2.racuni[1].izIzvoda === 1000 && u2.nespojeneIsplate.length === 2 && u2.nespojeneIsplate.some((n) => n.iznos === 4000), JSON.stringify([u2.racuni.map((r) => r.izIzvoda), u2.nespojeneIsplate]));
  const kn = R.procitajKnjiguUlaznih([[], [], [], ["2026-01-10", "", 0, 1000, "", "Limar d.o.o.", "15/1/1", "2025-12-10"], ["2026-01-10", "pdv", 0, 250, "", "Limar d.o.o.", "15/1/1", "2025-12-10"], ["2026-05-01", "", 0, 500, "", "Limar d.o.o.", "15/1/1", "2026-04-01"]]);
  provjeri("knjiga: isti broj iz druge godine = drugi račun", kn.length === 2 && kn[0].iznos === 1250 && kn[1].iznos === 500, JSON.stringify(kn.map((r) => [r.broj, r.iznos, r.datumRacuna])));}


console.log("\n— Knjiga ulaznih računa");
const knjiga = [
  ["Račun:", "KUNSKI"], ["kto RbA"], ["Datum", "", "Duguje (€)", "Potražuje (€)", "", "Opis", "Rn.-br.:", "Rn.-Datum", "RN", "Plaćeno"],
  [xl("2026-12-01"), "", 0, 100, "", "Dobavljač Prvi d.o.o.", "11/1/1", xl("2026-11-15"), "10-01", "", ""],
  [xl("2026-12-01"), "pdv", 0, 25, "", "Dobavljač Prvi d.o.o.", "11/1/1", xl("2026-11-15"), "10-01", "", ""],
  [xl("2026-12-30"), "", 0, 400, "", "Drugi Obrt", "R-77", xl("2026-12-01"), "10-02", "", ""],
  [xl("2026-11-10"), "", 0, 80, "", "Treći d.o.o.", "500", xl("2026-10-20"), "", xl("2026-11-12"), ""],
  [xl("2026-11-20"), "", 0, 60, "", "Četvrti d.o.o.", "X9-2026", xl("2026-11-01"), "", "", ""],
];
const ul = R.procitajKnjiguUlaznih(knjiga);
provjeri("osnovica + PDV istog računa = jedan račun 125 €", ul.length === 4 && ul.find((r) => r.broj === "11/1/1").iznos === 125, JSON.stringify(ul));
const u = R.izracunUlaznih({ racuni: ul, isplate: [
  { racun: "rba", datum: "2026-12-02", iznos: -125, partner: "DOBAVLJAC PRVI DOO", opis: "Placanje racuna 11/1/1", ref: "" },
  { racun: "rba", datum: "2026-12-03", iznos: -60, partner: "CETVRTI DOO", opis: "racun", ref: "" },
  { racun: "rba", datum: "2026-12-04", iznos: -999, partner: "Nepoznat", opis: "nesto", ref: "" },
  { racun: "rba", datum: "2026-12-15", iznos: -5000, partner: "", opis: "Plaće (10 isplata)", vrsta: "placa" },
], danas: "2026-12-22" });
const ur = (b) => u.racuni.find((r) => r.broj === b);
provjeri("broj računa u opisu isplate → plaćeno; u knjizi nije upisano → za upis", ur("11/1/1").otvoreno === 0 && ur("11/1/1").razlike.length === 1, JSON.stringify(ur("11/1/1")));
provjeri("isti iznos, slično ime dobavljača → plaćeno", ur("X9-2026").otvoreno === 0);
provjeri("plaćeno upisano u knjigu → plaćeno bez izvoda", ur("500").otvoreno === 0 && ur("500").razlike.length === 0);
provjeri("R-77 dospijeva 30.12. → nije dospio, u tjednu 29.12.", ur("R-77").dospjelo === false && u.tjedni.find((t) => t.od <= "2026-12-30" && t.do >= "2026-12-30").iznos === 400, JSON.stringify(u.tjedni));
provjeri("plaće se ne spajaju; nepoznata isplata ostaje bez računa", u.nespojeneIsplate.length === 1 && u.nespojeneIsplate[0].iznos === 999);

// ---------------- API ----------------
const seed = {
  zaposlenici: [zap("adm", "Admin", "poz-administrator"), zap("dir", "Direktor", "poz-direktor"), zap("ver", "Knjigovodja", "poz-knj")],
  pozicijeZaposlenika: [{ id: "poz-administrator", naziv: "Glavni administrator", moduli: ["fakturiranje"] }, { id: "poz-direktor", naziv: "Direktor", moduli: ["fakturiranje"] }, { id: "poz-knj", naziv: "Knjigovodstvo", moduli: ["fakturiranje"] }],
  __izlazniRacuni: izlazni.map((x, i) => ({ id: `ir${i}`, izvor_kljuc: `2026/IFB/${i}`, sazetak: "x", vrsta: "racun", datum: x.datum, broj: x.broj, podaci: x })),
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-racuni-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN, SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* ostaje */ } process.exit(kod); }); p.kill(); };
const dnevnik = [];
p.stdout.on("data", (x) => dnevnik.push(String(x)));
p.stderr.on("data", (x) => dnevnik.push(String(x)));
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : JSON.stringify(tijelo) });
    let j = null; try { j = await r.json(); } catch {}
    return { s: r.status, j };
  } catch (e) { return { s: "PREKID", j: null }; }
};
const MOST = { "X-Most-Token": MOST_TOKEN };
const SAZ = "a".repeat(64);

(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const ADM = await prijava("adm", "198.51.100.191"), DIR = await prijava("dir", "198.51.100.192"), VER = await prijava("ver", "198.51.100.193");

  console.log("\n— Most");
  let r = await h("GET", "/api/most/knjige/postavke", undefined, MOST);
  provjeri("postavke: vrste izlazni i ulazni", JSON.stringify(r.j?.vrste) === '["izlazni","ulazni"]', JSON.stringify(r.j));
  r = await h("POST", "/api/most/knjige", { vrsta: "izlazni", godina: 2026, datoteka: "Fakture_Specifikacija_2026.xls", izmijenjeno: "2026-12-22T08:00:00Z", sazetak: SAZ, redovi: spec }, MOST);
  provjeri("specifikacija primljena", r.s === 200 && r.j?.stanje === "novi", JSON.stringify(r.j));
  r = await h("POST", "/api/most/knjige", { vrsta: "izlazni", godina: 2026, sazetak: SAZ, redovi: spec }, MOST);
  provjeri("ista datoteka → \"isti\"", r.j?.stanje === "isti", JSON.stringify(r.j));
  r = await h("POST", "/api/most/knjige", { vrsta: "ulazni", godina: 2026, datoteka: "Econ_Racuni_2026.xlsx", sazetak: "b".repeat(64), redovi: knjiga }, MOST);
  provjeri("knjiga ulaznih primljena", r.j?.stanje === "novi", JSON.stringify(r.j));
  r = await h("POST", "/api/most/knjige", { vrsta: "nesto", godina: 2026, sazetak: SAZ, redovi: [] }, MOST);
  provjeri("nepoznata vrsta → 400", r.s === 400, r.s);
  r = await h("POST", "/api/most/knjige", { vrsta: "ulazni", godina: 2026, sazetak: SAZ, redovi: [] });
  provjeri("bez tokena mosta → 401", r.s === 401, r.s);

  console.log("\n— Pristup");
  r = await h("GET", "/api/racuni/naplata", undefined, DIR);
  provjeri("direktor → 403", r.s === 403, r.s);
  r = await h("GET", "/api/racuni/ulazni", undefined, VER);
  provjeri("knjigovodstvo (nije na popisu) → 403", r.s === 403, r.s);
  r = await h("GET", "/api/racuni/smijem", undefined, ADM);
  provjeri("\"smijem\" administrator", r.j?.smije === true);
  r = await h("GET", "/api/racuni/naplata", undefined, ADM);
  provjeri("bez šifre Banke → 423 (zaključano)", r.s === 423 && r.j?.zakljucano === true, JSON.stringify({ s: r.s, j: r.j }));
  r = await h("POST", "/api/izvodi/sifra", { nova: "Probna-sifra-9" }, ADM);
  provjeri("šifra Banke postavljena, token izdan", r.s === 200 && !!r.j?.token, JSON.stringify({ s: r.s, j: r.j }));
  const ADMB = { ...ADM, "X-Banka-Token": r.j?.token || "" };
  r = await h("GET", "/api/racuni/naplata", undefined, { ...ADM, "X-Banka-Token": "krivi" });
  provjeri("krivi token Banke → 423", r.s === 423, r.s);
  r = await h("GET", "/api/racuni/naplata", undefined, ADMB);
  provjeri("administrator: naplata, specifikacija opisana, pristup = popis Banke (Novac)", r.s === 200 && r.j?.specifikacija?.datoteka === "Fakture_Specifikacija_2026.xls" && r.j?.pristupNovca === true && !r.j?.pristup && r.j?.kontrola?.stanjeSpecifikacije === 5700, JSON.stringify({ s: r.s, sp: r.j?.specifikacija, pr: r.j?.pristup }));
  r = await h("GET", "/api/racuni/ulazni", undefined, ADMB);
  provjeri("administrator: ulazni (4 računa)", r.s === 200 && r.j?.racuni?.length === 4, JSON.stringify(r.j?.ukupno));
  r = await h("PUT", "/api/racuni/pristup", { ids: ["adm", "ver"] }, ADMB);
  provjeri("stari popis Računa se više ne mijenja → 410", r.s === 410, r.s);
  r = await h("GET", "/api/izvodi", undefined, ADMB); // prvo otvaranje Banke upiše administratora na popis
  r = await h("PUT", "/api/izvodi/pristup", { ids: ["adm", "ver"] }, ADMB);
  provjeri("administrator dodaje knjigovođu na popis Banke (vrijedi za sav Novac)", r.s === 200, JSON.stringify(r.j));
  r = await h("GET", "/api/racuni/smijem", undefined, VER);
  provjeri("knjigovođa na popisu Banke → smije i Račune", r.j?.smije === true, JSON.stringify(r.j));
  r = await h("GET", "/api/racuni/naplata", undefined, VER);
  provjeri("knjigovođa na popisu, ali bez šifre Banke → 423", r.s === 423, r.s);
  r = await h("PUT", "/api/izvodi/pristup", { ids: ["ver"] }, ADMB);
  provjeri("sebe ne možete maknuti s popisa Banke → 400", r.s === 400, r.s);

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})();
