// Test: A-Konto iz ERP-a (akonto.js, varijanta B od 16.12.2026.) — sljedeći broj N/1/3, dvostruki broj, adresa/država kupca, podaci za XRechnung,
// usporedba s Konplastom; API: prijedlog broja, 409 za isti broj na drugom projektu, most javlja stanje Konplasta, racunErp za most, usporedba u
// obračunu, A-Konto PDF na Z: (PREDUJAM). PRAVI server.js s lažnim pg-om (port 3141); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const AK = require("../akonto");
const DZ = require("../dokumenti-z");
const PORT = Number(process.env.TEST_PORT_AK || 3141);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const baca = (fn) => { try { fn(); return null; } catch (e) { return e; } };

console.log("— Pravila");
provjeri("broj: 10/1/3, 10-1-3 i ' 10 / 1 / 3' su isti; 9/1/8 nije avans", AK.redniBrojAkonta("10/1/3") === 10 && AK.redniBrojAkonta("10-1-3") === 10 && AK.redniBrojAkonta(" 10 / 1 / 3") === 10 && AK.redniBrojAkonta("9/1/8") === null && AK.redniBrojAkonta("") === null);
const obr = [
  { projektId: "p1", podaci: { vorauszahlungen: [{ id: "a1", racunBroj: "9/1/3", datum: "2026-12-04" }, { id: "a2", racunBroj: "", datum: "2026-12-10" }] } },
  { projektId: "p2", podaci: { vorauszahlungen: [{ id: "a3", racunBroj: "12/1/3", datum: "2025-11-01" }] } },
];
const stanje = { azurirano: "2026-12-16T08:00:00Z", godine: { 2026: { dostupno: { ip: true, predujam: true }, ip: [{ n: 1, xml: false }, { n: 9, broj: "9/1/3", datum: "2026-12-04", iznos: 5491.63, kupacNaziv: "Kupac", kupacPdv: ["HRSI12345678"], rn: "RN 170-900", xml: true }], predujam: [{ n: 9, naziv: "Econ_9-1-3_170-900_2026_RzP.rtf" }] } } };
let s = AK.sljedeciBrojAkonta({ obracuni: obr, stanje, godina: 2026 });
provjeri("sljedeći broj: najveći od ERP-a, Konplasta i PREDUJAM-a + 1 (prošla godina se ne broji)", s.prijedlog === "10/1/3" && s.izvori.erp === 9 && s.izvori.konplast === 9 && s.izvori.z === 9, JSON.stringify(s));
s = AK.sljedeciBrojAkonta({ obracuni: obr, stanje: { godine: { 2026: { dostupno: { ip: true, predujam: true }, ip: [{ n: 11 }], predujam: [] } } }, godina: 2026 });
provjeri("Konplast ispred ERP-a (kolegica izdala bez ERP-a) → prijedlog 12/1/3", s.prijedlog === "12/1/3", s.prijedlog);
provjeri("bez stanja mosta → samo ERP", AK.sljedeciBrojAkonta({ obracuni: obr, stanje: null, godina: 2026 }).prijedlog === "10/1/3");
provjeri("avans koji se uređuje ne broji svoj broj", AK.sljedeciBrojAkonta({ obracuni: obr, stanje: null, godina: 2026, bezAvansa: "a1" }).prijedlog === "1/1/3");
const projekti = [{ id: "p1", sifra: "RN 170-900" }, { id: "p2", sifra: "RN 170-901" }];
provjeri("dvostruki broj na drugom projektu → poruka sa šifrom", /RN 170-900/.test(AK.duplikatAkonta({ projektId: "p2", avansi: [{ id: "b1", racunBroj: "9-1-3", datum: "2026-12-11" }], obracuni: obr, projekti, stari: [], godina: 2026 })));
provjeri("isti broj druge godine nije dvostruki", AK.duplikatAkonta({ projektId: "p1", avansi: [{ id: "b1", racunBroj: "12/1/3", datum: "2026-12-11" }], obracuni: obr, projekti, stari: [], godina: 2026 }) === "");
provjeri("nepromijenjen stari broj ne blokira spremanje", AK.duplikatAkonta({ projektId: "p2", avansi: [{ id: "b1", racunBroj: "9/1/3", datum: "2026-12-11" }], obracuni: obr, projekti, stari: [{ id: "b1", racunBroj: "9/1/3", datum: "2026-12-11" }], godina: 2026 }) === "");
provjeri("stari dvostruki broj u projektu ne blokira druga spremanja", AK.duplikatAkonta({ projektId: "p3", avansi: [{ id: "x1", racunBroj: "20/1/3", datum: "2026-12-01" }, { id: "x2", racunBroj: "20/1/3", datum: "2026-12-02" }], obracuni: obr, projekti, stari: [{ id: "x1", racunBroj: "20/1/3", datum: "2026-12-01" }, { id: "x2", racunBroj: "20/1/3", datum: "2026-12-02" }], godina: 2026 }) === "");
const spojeno = AK.ocistiStanjeKonplasta({ godine: { 2026: { dostupno: { ip: true, predujam: false }, ip: [{ n: 12 }], predujam: [] } } }, "T2", stanje);
provjeri("most nakratko ne vidi PREDUJAM → zadržava se zadnji popis, IP se osvježava", spojeno.godine[2026].predujam.length === 1 && spojeno.godine[2026].predujam[0].n === 9 && spojeno.godine[2026].ip[0].n === 12 && spojeno.godine[2026].nedostupno?.predujam === "T2");
provjeri("dva avansa istog projekta s istim brojem → poruka", /Dva avansa/.test(AK.duplikatAkonta({ projektId: "p3", avansi: [{ id: "x1", racunBroj: "20/1/3", datum: "2026-12-01" }, { id: "x2", racunBroj: "20-1-3", datum: "2026-12-02" }], obracuni: obr, projekti, stari: [], godina: 2026 })));
provjeri("adresa: 'Ulica 202a | 22047 Hamburg'", JSON.stringify(AK.rastaviAdresu("Friedrich-Ebert-Damm 202a | 22047 Hamburg")) === JSON.stringify({ ulica: "Friedrich-Ebert-Damm 202a", posta: "22047", grad: "Hamburg" }));
provjeri("adresa: 'Ulica 28, 80995 München, Deutschland' (država se izostavlja)", JSON.stringify(AK.rastaviAdresu("Lerchenstrasse 28, 80995 München, Deutschland")) === JSON.stringify({ ulica: "Lerchenstrasse 28", posta: "80995", grad: "München" }));
provjeri("adresa bez poštanskog broja → posta prazna", AK.rastaviAdresu("Strasse 8, Frankfurt, Deutschland").posta === "");
provjeri("država: polje 'Njemačka' → DE; bez polja iz PDV broja; Grčka EL → GR", AK.drzavaKupca({ drzava: "Njemačka" }) === "DE" && AK.drzavaKupca({ oib: "ATU12345678" }) === "AT" && AK.drzavaKupca({ oib: "HRDE123456789" }) === "DE" && AK.drzavaKupca({ oib: "EL123456789" }) === "GR");
const tvrtka = { naziv: "Primjer d.o.o.", adresa: "Ulica 1, 40000 Čakovec", oib: "12345678903", vatId: "HR12345678903", email: "racuni@example.com", iban: "HR12 1001 0051 8630 0016 0", swift: "TESTHR2X" };
const kupac = { id: "k1", naziv: "Muster Bau GmbH", adresa: "Musterweg 2 | 22047 Hamburg", oib: "DE123456789", drzava: "Njemačka" };
const ob = { zaglavlje: [{ oznaka: "BV:", tekst: "Musterstraße 1" }], vorauszahlungen: [{ id: "v1", rb: 1, racunBroj: "9/1/3", iznos: 1000 }, { id: "v2", rb: 2, racunBroj: "10-1-3", datum: "2026-12-11", vrijeme: "09:15", iznos: 25000, postotak: 25, osnovica: 100000, opis: "Vorauszahlung" }] };
const e = AK.racunErpAvansa({ avans: ob.vorauszahlungen[1], ob, projekt: { sifra: "RN 170-950" }, kupac, tvrtka, kontakt: "Test Osoba" });
provjeri("racunErp: broj normaliziran, kupac rastavljen, tvrtka i IBAN, bisJetzt = raniji avansi, ništa ne nedostaje",
  e.broj === "10/1/3" && e.kupac.posta === "22047" && e.kupac.drzava === "DE" && e.kupac.pdv === "DE123456789" && e.prodavatelj.grad === "Čakovec" && e.prodavatelj.pdvId === "HR12345678903" && e.iban === "HR1210010051863000160" && e.bisJetzt === 1000 && e.bv === "Musterstraße 1" && e.dospijece === "2026-12-11" && e.nedostaje.length === 0, JSON.stringify(e));
const e2 = AK.racunErpAvansa({ avans: { ...ob.vorauszahlungen[1], datum: "" }, ob, projekt: {}, kupac: { naziv: "X GmbH", adresa: "Strasse 8, Frankfurt", oib: "" }, tvrtka: {} });
provjeri("racunErp: nedostaje datum, adresa, PDV kupca, podaci tvrtke", e2.nedostaje.some((x) => /datum/.test(x)) && e2.nedostaje.some((x) => /adresa kupca/.test(x)) && e2.nedostaje.some((x) => /PDV broj kupca/.test(x)) && e2.nedostaje.some((x) => /IBAN/.test(x)), JSON.stringify(e2.nedostaje));
let u = AK.usporediAkontoSKonplastom({ racunBroj: "9/1/3", datum: "2026-12-04", iznos: 5491.63 }, stanje, { kupac: { oib: "SI12345678" }, sifra: "RN 170-900", godina: 2026 });
provjeri("usporedba: isti iznos, datum, kupac (HR prefiks Konplasta), RN → slaže se", u.status === "slaze", JSON.stringify(u));
u = AK.usporediAkontoSKonplastom({ racunBroj: "9/1/3", datum: "2026-12-05", iznos: 5400 }, stanje, { kupac: { naziv: "Drugi", oib: "DE999999999" }, sifra: "RN 170-333", godina: 2026 });
provjeri("usporedba: drugi iznos, datum, kupac i projekt → 4 razlike", u.status === "razlika" && u.razlike.length === 4, JSON.stringify(u.razlike));
u = AK.usporediAkontoSKonplastom({ racunBroj: "10/1/3", datum: "2026-12-11", iznos: 1 }, stanje, { godina: 2026, danas: "2026-12-16" });
provjeri("usporedba: nije u Konplastu → 'nema' s brojem dana", u.status === "nema" && /prije 5 dana/.test(u.poruka), u.poruka);
provjeri("usporedba: broj bez XML-a → bezXml; bez stanja → nepoznato; ne-avansni broj → null",
  AK.usporediAkontoSKonplastom({ racunBroj: "1/1/3", datum: "2026-01-10" }, stanje, { godina: 2026 }).status === "bezXml"
  && AK.usporediAkontoSKonplastom({ racunBroj: "1/1/3" }, null, { godina: 2026 }).status === "nepoznato"
  && AK.usporediAkontoSKonplastom({ racunBroj: "1/1/8" }, stanje, { godina: 2026 }) === null);
const cisto = AK.ocistiStanjeKonplasta({ godine: { 2026: { ip: [{ n: 3, iznos: "12.345", kupacPdv: "DE1", zlo: 1 }, { n: -1 }], predujam: [{ n: 2, naziv: "a" }] }, zlo: { ip: [{ n: 1 }] } } }, "T");
provjeri("stanje mosta: samo godine i očekivana polja", Object.keys(cisto.godine).join() === "2026" && cisto.godine[2026].ip.length === 1 && cisto.godine[2026].ip[0].iznos === 12.35 && !("zlo" in cisto.godine[2026].ip[0]) && cisto.azurirano === "T");
provjeri("Z: naziv: Econ_10-1-3_170-950_2026_RzP.pdf u PREDUJAM", JSON.stringify(DZ.odrediDokument("akonto", { broj: "10/1/3", datum: "2026-12-11", sifra: "RN 170-950" })) === JSON.stringify({ naziv: "Econ_10-1-3_170-950_2026_RzP.pdf", mapa: "predujam", godina: 2026 }));
provjeri("Z: bez broja N/1/3 ili datuma → 400", baca(() => DZ.odrediDokument("akonto", { broj: "9/1/8", datum: "2026-12-11", sifra: "RN 1" }))?.httpStatus === 400 && baca(() => DZ.odrediDokument("akonto", { broj: "9/1/3", datum: "", sifra: "RN 1" }))?.httpStatus === 400);

// ---------- API ----------
const seed = {
  zaposlenici: [zap("pro", "Projekti", "poz-pro"), zap("fin", "Financije", "poz-fin"), zap("otp", "Otprema", "poz-otp"), zap("kup", "Kupci", "poz-kup")],
  pozicijeZaposlenika: [{ id: "poz-pro", naziv: "Voditelj projekta", moduli: ["projekti"] }, { id: "poz-fin", naziv: "Knjigovodstvo", moduli: ["fakturiranje"] }, { id: "poz-otp", naziv: "Otprema", moduli: ["otpremnice"] }, { id: "poz-kup", naziv: "Kupci", moduli: ["partneri"] }],
  projekti: [{ id: "p1", sifra: "RN 170-900", naziv: "Test", status: "U izradi", kupacId: "k1", bv: "Projekt-BV 9, Musterstadt", gewerk: "Balkonanlagen", kostenstelle: "30000001", gewerkenummer: "6600000-0001" }, { id: "p2", sifra: "RN 170-950", naziv: "Test 2", status: "U izradi", kupacId: "k1" }],
  kupci: [kupac],
  postavkeTvrtke: tvrtka,
  __obracuni: { p1: { zaglavlje: [], grupe: [], listovi: [], vorauszahlungen: [{ id: "a1", rb: 1, datum: "2026-12-04", opis: "Vorauszahlung", osnovica: 20000, postotak: 25, iznos: 5491.63, racunBroj: "9/1/3" }] } },
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-ak-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const MOST = "test-most-token-0123456789abcdef";
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: MOST, SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* ostaje */ } process.exit(kod); }); p.kill(); };
const dnevnik = [];
p.stdout.on("data", (d) => dnevnik.push(String(d)));
p.stderr.on("data", (d) => dnevnik.push(String(d)));
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : JSON.stringify(tijelo) });
    let j = null; try { j = await res.json(); } catch {}
    return { s: res.status, j };
  } catch (e) { return { s: "PREKID", j: null }; }
};
const hp = async (ruta, bajtovi, zaglavlja) => { const res = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: "PUT", headers: { "Content-Type": "application/pdf", ...zaglavlja }, body: bajtovi }); let j = null; try { j = await res.json(); } catch {} return { s: res.status, j }; };
const PDF = Buffer.from("%PDF-1.4\n%test\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

(async () => {
  await new Promise((res) => setTimeout(res, 1500));
  const prijava = async (id, ip) => { const x = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${x.j?.token}` }; };
  const PRO = await prijava("pro", "198.51.100.141"), FIN = await prijava("fin", "198.51.100.142"), OTP = await prijava("otp", "198.51.100.143"), KUP = await prijava("kup", "198.51.100.144");
  const M = { "X-Most-Token": MOST };
  const god = Number(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" }).slice(0, 4));

  console.log("\n— API");
  let x = await h("GET", "/api/obracun/akonto/sljedeci?godina=2026");
  provjeri("prijedlog broja bez prijave → 401", x.s === 401, x.s);
  x = await h("GET", "/api/obracun/akonto/sljedeci?godina=2026", undefined, KUP);
  provjeri("prijedlog broja bez pristupa projektima → 403", x.s === 403, x.s);
  x = await h("GET", "/api/obracun/akonto/sljedeci?godina=2026", undefined, PRO);
  provjeri("prijedlog broja: 10/1/3 (u ERP-u je 9/1/3)", x.s === 200 && x.j.prijedlog === "10/1/3", JSON.stringify(x.j));
  x = await h("POST", "/api/most/avansi-konplast", { godine: { 2026: { dostupno: { ip: true, predujam: true }, ip: [{ n: 9, broj: "9/1/3", datum: "2026-12-04", iznos: 5491.63, kupacPdv: ["HRDE123456789"], rn: "RN 170-900" }, { n: 10, broj: "10/1/3", datum: "2026-12-11", iznos: 24000, kupacPdv: ["DE123456789"], rn: "RN 170-950" }], predujam: [{ n: 11, naziv: "Econ_11-1-3_170-1_2026_RzP.rtf" }] } } });
  provjeri("most bez tokena → 401", x.s === 401, x.s);
  x = await h("POST", "/api/most/avansi-konplast", { godine: { 2026: { dostupno: { ip: true, predujam: true }, ip: [{ n: 9, broj: "9/1/3", datum: "2026-12-04", iznos: 5491.63, kupacPdv: ["HRDE123456789"], rn: "RN 170-900" }, { n: 10, broj: "10/1/3", datum: "2026-12-11", iznos: 24000, kupacPdv: ["DE123456789"], rn: "RN 170-950" }], predujam: [{ n: 11, naziv: "Econ_11-1-3_170-1_2026_RzP.rtf" }] } } }, M);
  provjeri("most javlja Konplast IP i PREDUJAM", x.s === 200 && x.j.ok, JSON.stringify(x.j));
  x = await h("GET", "/api/obracun/akonto/sljedeci?godina=2026", undefined, PRO);
  provjeri("prijedlog broja uzima i Konplast i PREDUJAM → 12/1/3", x.j?.prijedlog === "12/1/3" && x.j.izvori.konplast === 10 && x.j.izvori.z === 11, JSON.stringify(x.j));
  x = await h("GET", "/api/obracun/projekt/p1", undefined, PRO);
  provjeri("obračun p1: avans 9/1/3 slaže se s Konplastom", x.j?.akontoKonplast?.a1?.status === "slaze", JSON.stringify(x.j?.akontoKonplast));
  const novi = { zaglavlje: [{ oznaka: "BV:", tekst: "Musterstraße 1" }], grupe: [], listovi: [], vorauszahlungen: [{ id: "b1", rb: 1, datum: "2026-12-11", vrijeme: "09:15", opis: "Vorauszahlung", osnovica: 100000, postotak: 25, iznos: 25000, racunBroj: "9/1/3" }] };
  x = await h("PUT", "/api/obracun/projekt/p2", { podaci: novi, verzija: 0 }, PRO);
  provjeri("isti broj 9/1/3 na drugom projektu → 400 sa šifrom (ne 409 = sukob verzije)", x.s === 400 && /RN 170-900/.test(x.j?.error), JSON.stringify(x.j));
  novi.vorauszahlungen[0].racunBroj = "10/1/3";
  x = await h("PUT", "/api/obracun/projekt/p2", { podaci: novi, verzija: 0 }, PRO);
  provjeri("broj 10/1/3 spremljen; usporedba: razlika u iznosu (Konplast 24.000)", x.s === 200 && x.j.akontoKonplast?.b1?.status === "razlika" && /iznos/.test(x.j.akontoKonplast.b1.razlike[0]), JSON.stringify(x.j?.akontoKonplast));
  x = await h("GET", "/api/most/obracun/racun?sifra=RN%20170-950&broj=10%2F1%2F3", undefined, M);
  provjeri("most: racunErp avansa (kupac rastavljen, tvrtka, IBAN, kontakt), ništa ne nedostaje", x.j?.nadjeno && x.j.racunErp?.broj === "10/1/3" && x.j.racunErp.kupac.posta === "22047" && x.j.racunErp.prodavatelj.pdvId === "HR12345678903" && x.j.racunErp.nedostaje.length === 0 && x.j.racunErp.prodavatelj.kontakt === "Test Projekti", JSON.stringify(x.j?.racunErp));
  x = await h("GET", "/api/most/obracun/racun?sifra=RN%20170-950&broj=10-1-3", undefined, M);
  x = await h("GET", "/api/most/projekt-podaci?sifra=RN%20170-900");
  provjeri("most: podaci projekta bez tokena → 401", x.s === 401, x.s);
  x = await h("GET", "/api/most/projekt-podaci?sifra=RN%20170-900", undefined, M);
  provjeri("most: BV, Gewerk, Kostenstelle, Gewerkenummer iz projekta", x.j?.nadjeno && x.j.bv === "Projekt-BV 9, Musterstadt" && x.j.gewerk === "Balkonanlagen" && x.j.kostenstelle === "30000001" && x.j.gewerkenummer === "6600000-0001", JSON.stringify(x.j));
  x = await h("GET", "/api/most/projekt-podaci?sifra=RN%20170-950", undefined, M);
  provjeri("most: projekt bez upisa → BV iz zaglavlja obračuna", x.j?.nadjeno && x.j.bv === "Musterstraße 1" && x.j.kostenstelle === "", JSON.stringify(x.j));
  x = await h("GET", "/api/most/obracun/racun?sifra=RN%20170-950&broj=10-1-3", undefined, M);
  provjeri("most: broj 10-1-3 nalazi isti avans", x.j?.nadjeno && x.j.racunErp?.broj === "10/1/3", JSON.stringify(x.j).slice(0, 200));

  console.log("\n— A-Konto PDF na Z: (PREDUJAM)");
  const pdf64 = PDF.toString("base64");
  x = await h("POST", "/api/dokumenti-z", { vrsta: "akonto", dokumentId: "b1", pdf: pdf64 }, OTP);
  provjeri("bez prava na projekte → 403", x.s === 403, x.s);
  x = await h("POST", "/api/dokumenti-z", { vrsta: "akonto", dokumentId: "nepostoji", pdf: pdf64 }, PRO);
  provjeri("nepoznat avans → 404", x.s === 404, x.s);
  x = await h("POST", "/api/dokumenti-z", { vrsta: "akonto", dokumentId: "b1", pdf: pdf64 }, PRO);
  provjeri("A-Konto PDF → PREDUJAM\\Econ_10-1-3_170-950_2026_RzP.pdf", x.s === 200 && x.j.naziv === "Econ_10-1-3_170-950_2026_RzP.pdf" && /PREDUJAM/.test(x.j.mapa) && x.j.nacin === "novi", JSON.stringify(x.j));
  x = await h("POST", "/api/dokumenti-z", { vrsta: "akonto", dokumentId: "b1", pdf: pdf64, revizija: true }, PRO);
  provjeri("izmjena avansa → revizija (_rev1 na Z:)", x.s === 200 && x.j.nacin === "revizija", JSON.stringify(x.j));
  x = await h("GET", "/api/most/dokumenti-z/cekaju", undefined, M);
  provjeri("most vidi dokument za mapu predujam (godina 2026)", (x.j?.dokumenti || []).some((d) => d.mapa === "predujam" && d.godina === 2026 && d.naziv === "Econ_10-1-3_170-950_2026_RzP.pdf"), JSON.stringify(x.j));

  console.log("\n— Fakture-IZVOZ: A-Konto");
  x = await h("GET", "/api/izvoz/pregled", undefined, FIN);
  provjeri("pregled: usporedba po avansu i sljedeći broj", x.s === 200 && x.j.akontoKonplast?.b1?.status === "razlika" && x.j.akontoKonplast?.a1?.status === "slaze" && /^\d+\/1\/3$/.test(x.j.sljedeciAkonto?.prijedlog || "") && x.j.sljedeciAkonto.godina === god, JSON.stringify({ a: x.j?.akontoKonplast, s: x.j?.sljedeciAkonto }));
  x = await h("POST", "/api/izvoz/akonto-xrechnung", { projektId: "p2", avansId: "b1", eAdresa: "e-rechnung@example.com" }, FIN);
  provjeri("XRechnung avansa bez A-Konto PDF-a → 409", x.s === 409 && /Spremi i PDF/.test(x.j?.error), JSON.stringify(x.j));
  x = await hp("/api/obracun/projekt/p2/prilog?list=b1&vrsta=akonto&naziv=RN%20170-950%20A-Konto%20Rechnung%2010-1-3.pdf", PDF, PRO);
  provjeri("A-Konto PDF spremljen uz avans", x.s === 200, JSON.stringify(x.j));
  x = await h("POST", "/api/izvoz/akonto-xrechnung", { projektId: "p2", avansId: "b1", eAdresa: "krivo" }, FIN);
  provjeri("neispravna e-adresa → 400", x.s === 400, x.s);
  x = await h("POST", "/api/izvoz/akonto-xrechnung", { projektId: "p2", avansId: "b1", eAdresa: "e-rechnung@example.com", referenca: "04011000-1234-56" }, PRO);
  provjeri("bez kartice Fakture-IZVOZ → 403", x.s === 403, x.s);
  x = await h("POST", "/api/izvoz/akonto-xrechnung", { projektId: "p2", avansId: "b1", eAdresa: "e-rechnung@example.com", referenca: "04011000-1234-56" }, FIN);
  provjeri("XRechnung avansa → zadatak mosta", x.s === 200 && x.j.zadatakId, JSON.stringify(x.j));
  x = await h("GET", "/api/most/zadaci", undefined, M);
  const z = (x.j?.zadaci || []).find((q) => q.vrsta === "xrechnung");
  provjeri("most dobiva zadatak xrechnung s brojem 10/1/3", z && z.racunBroj === "10/1/3" && z.sifra === "RN 170-950" && z.eAdresa === "e-rechnung@example.com", JSON.stringify(x.j));
})().catch((e) => { console.error(e); lose++; }).finally(() => {
  console.log(`\n${ok} prošlo, ${lose} nije${lose ? "\n" + dnevnik.join("").slice(-3000) : ""}`);
  pocisti(lose ? 1 : 0);
});
