// Test: bankovni izvodi (izvodi.js). Čitanje camt.053 (RBA) i dnevnog PDF izvoda Deutsche Bank (po položaju teksta), plaće samo kao zbroj,
// zatim API: most predaje datoteke (isti izvod u dvije datoteke = jedan zapis, izmijenjeni se osvježi, drugi račun se odbija), stanje mape,
// a izvode vidi SAMO popis pristupa (zadano glavni administrator — ne direktor ni prokurist).
// Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3150); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const IZ = require("../izvodi");
const PORT = Number(process.env.TEST_PORT_IZVODI || 3150);
const MOST_TOKEN = "test-most-token-0123456789abcdef";
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId, dodatno = {}) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15", ...dodatno });

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };

// ---------------- Izmišljeni camt.053 ----------------
const IBAN_HR = "HR1723600001101234565";
const ntry = ({ iznos, ind, dan, ime, iban, opis, svrha = "", ref = "" }) => `
      <Ntry><Amt Ccy="EUR">${iznos}</Amt><CdtDbtInd>${ind}</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>${dan}</Dt></BookgDt><ValDt><Dt>${dan}</Dt></ValDt>
        <NtryDtls><TxDtls>
          ${svrha ? `<Purp><Cd>${svrha}</Cd></Purp>` : ""}
          <RltdPties>${ind === "CRDT" ? `<Dbtr><Pty><Nm>${ime}</Nm></Pty></Dbtr><DbtrAcct><Id><IBAN>${iban}</IBAN></Id></DbtrAcct>` : `<Cdtr><Pty><Nm>${ime}</Nm></Pty></Cdtr><CdtrAcct><Id><IBAN>${iban}</IBAN></Id></CdtrAcct>`}</RltdPties>
          <RmtInf><Ustrd>${opis}</Ustrd>${ref ? `<Strd><CdtrRefInf><Ref>${ref}</Ref></CdtrRefInf></Strd>` : ""}</RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>`;
const camt = ({ broj = "230", dan = "2026-12-15", iban = IBAN_HR, pocetno = "1000.00", zavrsno = "1734.50", stavke } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><GrpHdr><MsgId>T</MsgId></GrpHdr>
  <Stmt><Id>X.EUR.${dan}.0001</Id><LglSeqNb>${broj}</LglSeqNb><FrToDt><FrDtTm>${dan}T00:00:00</FrDtTm><ToDtTm>${dan}T23:59:59</ToDtTm></FrToDt>
    <Acct><Id><IBAN>${iban}</IBAN></Id><Ccy>EUR</Ccy></Acct>
    <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${pocetno}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>${dan}</Dt></Dt></Bal>
    <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${zavrsno}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>${dan}</Dt></Dt></Bal>
    <Bal><Tp><CdOrPrtry><Cd>CLAV</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${zavrsno}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>${dan}</Dt></Dt></Bal>
    ${stavke ?? [
      ntry({ iznos: "1250.00", ind: "CRDT", dan, ime: "IZMIŠLJENI KUPAC D.O.O.", iban: "HR0000000000000000011", opis: "Plaćanje računa 121/1/8", ref: "HR00 121-1-8" }),
      ntry({ iznos: "300.00", ind: "DBIT", dan, ime: "Radnik Prvi", iban: "HR0000000000000000022", opis: "PLAĆA 11/2026", svrha: "SALA" }),
      ntry({ iznos: "200.00", ind: "DBIT", dan, ime: "Radnik Drugi", iban: "HR0000000000000000033", opis: "Plaća za 11/2026" }),
      ntry({ iznos: "15.50", ind: "DBIT", dan, ime: "Izmišljeni dobavljač d.o.o.", iban: "HR0000000000000000044", opis: "plaćanje po računu 7/2026" }),
    ].join("")}
  </Stmt></BkToCstmrStmt></Document>`;

console.log("— camt.053 (RBA)");
const c = IZ.pripremiIzvod("rba", IZ.procitajCamt(camt())[0]);
provjeri("broj, IBAN, datum i stanja", c.broj === "230" && c.iban === IBAN_HR && c.datumDo === "2026-12-15" && c.pocetno === 1000 && c.zavrsno === 1734.5 && c.raspolozivo === 1734.5, JSON.stringify(c));
provjeri("stanje se slaže sa stavkama (1000 + 1250 − 300 − 200 − 15,50)", c.uskladjeno === true && c.razlika === 0, JSON.stringify([c.uskladjeno, c.razlika]));
const placa = c.stavke.find((s) => s.vrsta === "placa");
provjeri("dvije plaće (SALA i \"Plaća\" u opisu) → jedna stavka zbroja, bez imena i IBAN-a", placa?.iznos === -500 && placa.brojIsplata === 2 && placa.partner === "" && placa.iban === "" && c.stavke.length === 3, JSON.stringify(c.stavke));
provjeri("\"plaćanje po računu\" NIJE plaća", c.stavke.some((s) => s.partner === "Izmišljeni dobavljač d.o.o." && s.vrsta === ""), JSON.stringify(c.stavke));
provjeri("uplata: partner, IBAN, opis i referenca", c.stavke.some((s) => s.iznos === 1250 && s.partner === "IZMIŠLJENI KUPAC D.O.O." && s.iban === "HR0000000000000000011" && s.opis.includes("121/1/8") && s.ref === "HR00 121-1-8"), JSON.stringify(c.stavke));
provjeri("imena radnika nisu nigdje u izvodu", !JSON.stringify(c).includes("Radnik"));
const imena = IZ.imenaZaposlenika([{ ime: "Ivo", prezime: "Ivić" }]);
const cr = IZ.pripremiIzvod("rba", IZ.procitajCamt(camt({ zavrsno: "1604.34", stavke: [
  ntry({ iznos: "40.00", ind: "DBIT", dan: "2026-12-15", ime: "IVO IVIĆ", iban: "HR0000000000000000055", opis: "Putni troškovi - 11/2026" }),
  ntry({ iznos: "60.00", ind: "DBIT", dan: "2026-12-15", ime: "IVIC IVO", iban: "HR0000000000000000055", opis: "TOPLI OBROK 11/2026" }),
  ntry({ iznos: "295.66", ind: "DBIT", dan: "2026-12-15", ime: "REPUBLIKA HRVATSKA", iban: "HR0000000000000000066", opis: "Doprinosi za plaće 11/2026" }),
].join("") }))[0], imena);
const ostale = cr.stavke.find((x) => x.vrsta === "radnici");
provjeri("isplate zaposleniku (putni, topli obrok) → jedan zbroj bez imena, IBAN-a i opisa", ostale?.iznos === -100 && ostale.brojIsplata === 2 && !JSON.stringify(cr).includes("IVI") && !JSON.stringify(cr).includes("TOPLI"), JSON.stringify(cr.stavke));
provjeri("\"Doprinosi za plaće\" nisu plaća nego obična isplata", cr.stavke.some((x) => x.partner === "REPUBLIKA HRVATSKA" && x.vrsta === ""), JSON.stringify(cr.stavke));
provjeri("provjera stanja uključuje i zbrojene isplate (završno namjerno 1.604,34 umjesto 604,34 → razlika −1.000)", cr.uskladjeno === false && cr.razlika === -1000, JSON.stringify([cr.uskladjeno, cr.razlika]));
const neslaganje = IZ.pripremiIzvod("rba", IZ.procitajCamt(camt({ zavrsno: "1700.00" }))[0]);
provjeri("izvod koji se ne slaže je označen (razlika 34,50)", neslaganje.uskladjeno === false && neslaganje.razlika === 34.5, JSON.stringify([neslaganje.uskladjeno, neslaganje.razlika]));
let bacilo = "";
try { IZ.procitajCamt(`<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><Document/>`); } catch (e) { bacilo = e.message; }
provjeri("XML s DOCTYPE se odbija", /DOCTYPE/.test(bacilo), bacilo);
try { bacilo = ""; IZ.procitajCamt("<Document><Nesto/></Document>"); } catch (e) { bacilo = e.message; }
provjeri("XML koji nije izvod se odbija", /camt\.053/.test(bacilo), bacilo);
provjeri("riječi plaće: Lohn, Gehalt, plaće da; plaćanje, Lohnsteuer… ne", IZ.jePlacaTekst("Lohn 11.2026") && IZ.jePlacaTekst("GEHALT") && IZ.jePlacaTekst("plaće 10/2026") && !IZ.jePlacaTekst("plaćanje računa") && !IZ.jePlacaTekst("Lohnsteuer Anmeldung"));

// ---------------- Izmišljeni PDF izvod Deutsche Bank (tekst po položaju, kao iz pdfjs) ----------------
// Riječi se slažu s lijeva na desno; w = širina (dijelovi iste riječi se preklapaju, kao "SEP"+"A" u pravom PDF-u).
const red = (y, dijelovi) => dijelovi.map(([x, s, w]) => ({ s, x, y, w: w ?? s.length * 5 }));
const DE_IBAN_DIJELOVI = [[223, "DE00"], [248, "1234"], [271, "5678"], [293, "9012"], [316, "3456"], [338, "78"]];
const stranica1 = { stavke: [
  ...red(326.7, [[69.4, "Kontoauszug"], [142.1, "vom"], [167.7, "18.12.2026"], [225.8, "bis"], [244.7, "18.12.2026"]]),
  ...red(366.8, [[75.6, "Auszug"], [155, "Seite"], [189, "von"], [223, "IBAN"], [400.7, "Alter"], [421.1, "Saldo"], [445.1, "per"], [459.7, "17.12.2026"]]),
  ...red(380.2, [[75.6, "169"], [155, "1"], [189, "2"], ...DE_IBAN_DIJELOVI, [400.7, "EUR"], [489.2, "+", 5.2], [496.9, "10.000,00"]]),
  ...red(402.4, [[75.1, "Buchung"], [117.6, "V", 5], [122.2, "aluta"], [160.2, "V", 5], [164.6, "organg"], [451.2, "Soll"], [521.3, "Haben"]]),
  // 1) uplata kupca
  ...red(421.3, [[75.1, "18.12", 22.5], [97.6, ".", 2.5], [117.6, "18.12", 22.6], [140.1, ".", 2.5], [160.2, "SEP", 18], [177.5, "A", 6], [186, "Überweisung", 52.5], [241, "von"], [501.5, "+", 5.3], [509.2, "4.500,00"]]),
  ...red(433.3, [[75.1, "2026"], [117.6, "2026"], [160.2, "Izmišljena", 45], [207.7, "GmbH"]]),
  ...red(445.3, [[160.2, "V", 6], [165.7, "erwendungszweck/", 76.5], [244.7, "Kundenreferenz"]]),
  ...red(457.3, [[160.2, "Rechnung:", 43.5], [206.2, "275-1234-56/26-001"]]),
  // 2) plaća (Lohn) — prelazi na stranicu 2 (opis nastavlja ispod zaglavlja)
  ...red(472.6, [[75.1, "18.12", 22.5], [97.6, ".", 2.5], [117.6, "18.12", 22.6], [140.1, ".", 2.5], [160.2, "SEP", 18], [177.5, "A", 6], [186, "Überweisung", 52.5], [241, "an"], [424, "-", 5], [430, "1.000,00"]]),
  ...red(484.6, [[75.1, "2026"], [117.6, "2026"], [160.2, "Radnik", 30], [192.5, "Treći"]]),
  ...red(724, [[20, "20261218"]]), // rubni brojevi (x < 40) se zanemaruju
] };
const stranica2 = { stavke: [
  ...red(128, [[76, "Auszug"], [155, "Seite"], [189, "von"], [223, "IBAN"]]),
  ...red(141, [[76, "169"], [155, "2"], [189, "2"], ...DE_IBAN_DIJELOVI]),
  ...red(164, [[75, "Buchung"], [118, "V", 5], [122, "aluta"], [160, "V", 5], [165, "organg"], [451, "Soll"], [521, "Haben"]]),
  ...red(183, [[160, "IBAN"], [184, "DE00999988887777666655"]]),
  ...red(195, [[160, "V", 6], [166, "erwendungszweck/", 76.5], [245, "Kundenreferenz"]]),
  ...red(207, [[160, "Lohn", 21], [183, "1", 4.9], [187, "1.2026"]]),
  // 3) prijenos na vlastiti račun s opisom "Lohn" — nije plaća
  ...red(225, [[75.1, "18.12", 22.5], [97.6, ".", 2.5], [117.6, "18.12", 22.6], [140.1, ".", 2.5], [160.2, "SEP", 18], [177.5, "A", 6], [186, "Überweisung", 52.5], [241, "an"], [424, "-", 5], [430, "2.000,00"]]),
  ...red(237, [[75.1, "2026"], [117.6, "2026"], [160.2, "ECON", 23], [185.7, "d.o.o."]]),
  ...red(249, [[160.2, "V", 6], [165.7, "erwendungszweck/", 76.5], [244.7, "Kundenreferenz"]]),
  ...red(261, [[160.2, "Lohn", 21], [183, "1", 4.9], [187, "1.2026"]]),
  ...red(280, [[75, "Filialnumme", 47], [122, "r"], [160, "Kontonummer"]]),
  ...red(282, [[392, "Neuer"], [417, "Saldo"]]),
  ...red(296, [[392, "EUR"], [490, "+", 5], [498, "11.500,00"]]),
  ...red(320, [[160, "Ovo", 20], [185, "nije", 20], [210, "stavka"]]),
] };
console.log("\n— Dnevni izvod Deutsche Bank (PDF)");
const d = IZ.pripremiIzvod("db", IZ.procitajDbPdf([stranica1, stranica2])[0]);
provjeri("broj 169, IBAN, datum, početno 10.000 i završno 11.500,00", d.broj === "169" && d.iban === "DE00123456789012345678" && d.datumDo === "2026-12-18" && d.pocetno === 10000 && d.zavrsno === 11500, JSON.stringify(d));
provjeri("tri stavke; stanje se slaže", d.uskladjeno === true && d.stavke.length === 3, JSON.stringify(d.stavke));
const u = d.stavke[0];
provjeri("uplata: datum, partner, opis s brojem računa (\"SEPA\" spojen iz dijelova)", u.datum === "2026-12-18" && u.iznos === 4500 && u.partner === "Izmišljena GmbH" && u.opis === "SEPA Überweisung von | Rechnung: 275-1234-56/26-001", JSON.stringify(u));
provjeri("plaća preko dvije stranice → zbroj bez imena i IBAN-a", d.stavke[1].vrsta === "placa" && d.stavke[1].iznos === -1000 && !JSON.stringify(d).includes("Treći") && !JSON.stringify(d).includes("DE00999988887777666655"), JSON.stringify(d.stavke[1]));
provjeri("prijenos na ECON d.o.o. s \"Lohn\" je prijenos, ne plaća", d.stavke[2].vrsta === "prijenos" && d.stavke[2].iznos === -2000 && d.stavke[2].partner === "ECON d.o.o.", JSON.stringify(d.stavke[2]));
try { bacilo = ""; IZ.procitajDbPdf([{ stavke: red(100, [[70, "Rechnung"]]) }]); } catch (e) { bacilo = e.message; }
provjeri("PDF koji nije izvod se odbija", /Kontoauszug/.test(bacilo), bacilo);

// ---------------- API ----------------
const seed = {
  zaposlenici: [zap("dir", "Direktor", "poz-direktor"), zap("adm", "Admin", "poz-administrator"), zap("pro", "Prokurist", "poz-prokurist"), zap("w1", "Knjigovodstvo", "poz-knj"), zap("bez", "BezPrijave", "poz-knj", { prijavaUAplikaciju: false })],
  pozicijeZaposlenika: [
    { id: "poz-direktor", naziv: "Direktor", moduli: ["direktor", "fakturiranje"] },
    { id: "poz-administrator", naziv: "Glavni administrator", moduli: ["dashboard", "fakturiranje"] },
    { id: "poz-prokurist", naziv: "Prokurist", moduli: ["direktor", "fakturiranje"], samoPregled: true },
    { id: "poz-knj", naziv: "Knjigovodstvo", moduli: ["fakturiranje"] },
  ],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-izvodi-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN, SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); p.kill(); };
const dnevnik = [];
p.stdout.on("data", (x) => dnevnik.push(String(x)));
p.stderr.on("data", (x) => dnevnik.push(String(x)));
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const bajtovi = Buffer.isBuffer(tijelo);
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": bajtovi ? "application/octet-stream" : "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : bajtovi ? tijelo : JSON.stringify(tijelo) });
    let j = null; try { j = await r.json(); } catch {}
    return { s: r.status, j };
  } catch (e) { return { s: "PREKID", j: null }; }
};
const MOST = { "X-Most-Token": MOST_TOKEN };
const posalji = (racun, kljuc, sadrzaj) => h("PUT", `/api/most/izvodi?racun=${racun}&kljuc=${encodeURIComponent(kljuc)}&naziv=${encodeURIComponent(kljuc.split("/").pop())}`, Buffer.from(sadrzaj), MOST);

(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const DIR = await prijava("dir", "198.51.100.181"), ADM = await prijava("adm", "198.51.100.182"), PRO = await prijava("pro", "198.51.100.183"), W1 = await prijava("w1", "198.51.100.184");

  console.log("\n— Most");
  let r = await h("GET", "/api/most/izvodi/postavke", undefined, MOST);
  provjeri("postavke: od 1.1.2026., računi rba i db, inačica čitača", r.s === 200 && r.j?.od === "2026-01-01" && JSON.stringify(r.j?.racuni) === '["rba","db"]' && !!r.j?.verzija, JSON.stringify(r.j));
  r = await h("GET", "/api/most/izvodi/postavke");
  provjeri("bez tokena mosta → 401", r.s === 401, r.s);
  r = await posalji("rba", "rba/2026/12-2026/izvod-2026-12-15.xml", camt());
  provjeri("novi izvod RBA (oznaka s IBAN-om i valutom)", r.s === 200 && r.j?.stanje === "promijenjen" && r.j?.izvodi?.[0]?.stanje === "novi" && r.j.izvodi[0].oznaka === `rba:${IBAN_HR}:EUR:2026:230`, JSON.stringify(r.j));
  r = await posalji("rba", "rba/2026/12-2026/izvod-2026-12-15 (1).xml", camt());
  provjeri("isti izvod u drugoj datoteci (\"(1).xml\") → \"isti\", nema dvostrukog", r.s === 200 && r.j?.izvodi?.[0]?.stanje === "isti", JSON.stringify(r.j));
  r = await posalji("rba", "rba/2026/12-2026/izvod-2026-12-15.xml", camt({ zavrsno: "1700.00" }));
  provjeri("izmijenjen izvod se osvježi", r.j?.izvodi?.[0]?.stanje === "izmijenjen", JSON.stringify(r.j));
  r = await posalji("rba", "rba/2026/12-2026/izvod-2026-12-15.xml", camt());
  provjeri("i vrati", r.j?.izvodi?.[0]?.stanje === "izmijenjen", JSON.stringify(r.j));
  r = await posalji("rba", "rba/2026/12-2026/izvod-2026-12-16.xml", camt({ broj: "231", dan: "2026-12-16", pocetno: "1734.50", zavrsno: "1734.50", stavke: "" }));
  provjeri("izvod bez stavki (stanje isto)", r.j?.izvodi?.[0]?.stanje === "novi", JSON.stringify(r.j));
  r = await posalji("rba", "rba/2026/12-2026/tudi.xml", camt({ broj: "232", dan: "2026-12-17", iban: "HR9999999999999999999" }));
  provjeri("izvod drugog računa (drugi IBAN) → 400", r.s === 400 && /drugog računa/.test(r.j?.error || ""), JSON.stringify(r.j));
  r = await posalji("rba", "rba/2026/12-2026/de.xml", camt({ broj: "233", iban: "DE00123456789012345678" }));
  provjeri("njemački IBAN u RBA → 400", r.s === 400, JSON.stringify(r.j));
  r = await posalji("rba", "rba/2026/usd.xml", camt({ broj: "234" }).replace(/<Ccy>EUR<\/Ccy>/, "<Ccy>USD</Ccy>"));
  provjeri("izvod u USD → 400", r.s === 400 && /valuti USD/.test(r.j?.error || ""), JSON.stringify(r.j));
  r = await posalji("rba", "rba/2026/bez-ibana.xml", camt({ broj: "235", iban: "" }));
  provjeri("izvod bez IBAN-a → 400", r.s === 400 && /IBAN/.test(r.j?.error || ""), JSON.stringify(r.j));
  r = await posalji("rba", "rba/2026/../tajno.xml", camt());
  provjeri("izvor s \"..\" → 400", r.s === 400, r.s);
  r = await posalji("db", "rba/2026/x.pdf", "%PDF-1.4");
  provjeri("izvor drugog računa → 400", r.s === 400, r.s);
  r = await posalji("db", "db/2026/Kontoauszug_x.pdf", "nije pdf");
  provjeri("Deutsche Bank: datoteka koja nije PDF → 400", r.s === 400 && /PDF/.test(r.j?.error || ""), JSON.stringify(r.j));
  r = await posalji("rba", "rba/2026/x.xml", "nije xml");
  provjeri("RBA: datoteka koja nije XML → 400", r.s === 400, JSON.stringify(r.j));
  r = await h("POST", "/api/most/izvodi/stanje", { racun: "db", dostupno: false, mapa: "\\\\server\\mapa", brojDatoteka: 0, poruka: "Mapa se ne može čitati (EPERM)." }, MOST);
  provjeri("most javlja stanje mape", r.s === 200, JSON.stringify(r.j));
  r = await h("POST", "/api/most/izvodi/stanje", { racun: "xx" }, MOST);
  provjeri("nepoznat račun u stanju → 400", r.s === 400, r.s);

  console.log("\n— Pristup: zadano samo glavni administrator");
  r = await h("GET", "/api/izvodi", undefined, DIR);
  provjeri("direktor → 403", r.s === 403, r.s);
  r = await h("GET", "/api/izvodi", undefined, PRO);
  provjeri("prokurist (vidi sve kao direktor) → 403", r.s === 403, r.s);
  r = await h("GET", "/api/izvodi", undefined, W1);
  provjeri("knjigovodstvo → 403", r.s === 403, r.s);
  r = await h("GET", "/api/izvodi");
  provjeri("bez prijave → 401", r.s === 401, r.s);
  r = await h("GET", "/api/izvodi/smijem", undefined, DIR);
  const r2 = await h("GET", "/api/izvodi/smijem", undefined, ADM);
  provjeri("\"smijem\": direktor ne, administrator da", r.j?.smije === false && r2.j?.smije === true, JSON.stringify([r.j, r2.j]));
  console.log("\n— Šifra Banke");
  r = await h("GET", "/api/izvodi", undefined, ADM);
  provjeri("bez šifre kartica je zaključana → 423", r.s === 423 && r.j?.zakljucano === true, JSON.stringify(r.j));
  provjeri("\"smijem\": šifra još nije postavljena", r2.j?.imaSifru === false, JSON.stringify(r2.j));
  r = await h("POST", "/api/izvodi/otkljucaj", { sifra: "bilo-sto" }, ADM);
  provjeri("otključavanje prije postavljanja → 409", r.s === 409, r.s);
  r = await h("POST", "/api/izvodi/sifra", { nova: "kratk" }, ADM);
  provjeri("prekratka šifra → 400", r.s === 400, r.s);
  r = await h("POST", "/api/izvodi/sifra", { nova: "Banka-Test-1" }, DIR);
  provjeri("direktor (nije na popisu) ne postavlja šifru → 403", r.s === 403, r.s);
  r = await h("POST", "/api/izvodi/sifra", { nova: "Banka-Test-1" }, ADM);
  provjeri("prvo postavljanje šifre vraća token", r.s === 200 && !!r.j?.token && r.j.trajanjeS === 300, JSON.stringify(r.j));
  r = await h("GET", "/api/izvodi/smijem", undefined, ADM);
  provjeri("\"smijem\": šifra postavljena", r.j?.imaSifru === true, JSON.stringify(r.j));
  r = await h("POST", "/api/izvodi/otkljucaj", { sifra: "kriva-sifra" }, ADM);
  provjeri("kriva šifra → 401", r.s === 401, r.s);
  r = await h("POST", "/api/izvodi/otkljucaj", { sifra: "Banka-Test-1" }, ADM);
  provjeri("točna šifra → token", r.s === 200 && !!r.j?.token, JSON.stringify(r.j));
  const ADM_B = { ...ADM, "X-Banka-Token": r.j?.token };
  r = await h("GET", "/api/izvodi", undefined, { ...ADM, "X-Banka-Token": ADM.Authorization.slice(7) });
  provjeri("token prijave nije token Banke → 423", r.s === 423, r.s);
  r = await h("GET", "/api/izvodi", undefined, { ...ADM, "X-Banka-Token": "nesto.krivo.ovdje" });
  provjeri("krivotvoren token → 423", r.s === 423, r.s);
  r = await h("POST", "/api/izvodi/sifra", { nova: "Banka-Test-2" }, ADM);
  provjeri("promjena bez trenutne šifre → 401", r.s === 401, r.s);
  r = await h("POST", "/api/izvodi/sifra", { nova: "Banka-Test-2", trenutna: "Banka-Test-1" }, ADM);
  provjeri("promjena s trenutnom šifrom", r.s === 200, JSON.stringify(r.j));
  r = await h("POST", "/api/izvodi/sifra", { nova: "Banka-Test-3", lozinkaErp: "kriva" }, ADM);
  provjeri("zaboravljena šifra: kriva lozinka za ERP → 401", r.s === 401, r.s);
  r = await h("POST", "/api/izvodi/sifra", { nova: "Banka-Test-1", lozinkaErp: "Test-lozinka-1!" }, ADM);
  provjeri("zaboravljena šifra: nova uz lozinku za ERP", r.s === 200, JSON.stringify(r.j));
  r = await h("GET", "/api/izvodi", undefined, ADM_B);
  const rba = r.j?.racuni?.find((x) => x.kljuc === "rba"), db = r.j?.racuni?.find((x) => x.kljuc === "db");
  provjeri("administrator: RBA 2 izvoda, zadnji 16.12. 1.734,50 €", r.s === 200 && rba?.izvodi?.length === 2 && rba.izvodi.at(-1).datumDo === "2026-12-16" && rba.izvodi.at(-1).zavrsno === 1734.5 && rba.iban === IBAN_HR, JSON.stringify(rba?.izvodi?.map((x) => [x.datumDo, x.zavrsno])));
  provjeri("Deutsche Bank: nema izvoda, most javlja da mapa nije dostupna", db?.izvodi?.length === 0 && db?.most?.dostupno === false && /EPERM/.test(db?.most?.poruka || ""), JSON.stringify(db));
  provjeri("prvo otvaranje: glavni administrator automatski upisan na popis; kandidati samo s prijavom", r.j?.pristup?.zadano === false && r.j.pristup.osobe.map((o) => o.id).join() === "adm" && /automatski/.test(r.j.pristup.tko) && r.j?.kandidati?.some((k) => k.id === "w1") && !r.j?.kandidati?.some((k) => k.id === "bez"), JSON.stringify(r.j?.pristup));
  provjeri("odgovor nema imena radnika iz plaća", !JSON.stringify(r.j).includes("Radnik Prvi") && !JSON.stringify(r.j).includes("HR0000000000000000022"));

  console.log("\n— Popis pristupa");
  r = await h("PUT", "/api/izvodi/pristup", { ids: ["dir"] }, DIR);
  provjeri("direktor ne mijenja pristup → 403", r.s === 403, r.s);
  r = await h("PUT", "/api/izvodi/pristup", { ids: ["adm"] }, ADM);
  provjeri("izmjena popisa bez otključane Banke → 423", r.s === 423, r.s);
  r = await h("PUT", "/api/izvodi/pristup", { ids: ["w1"] }, ADM_B);
  provjeri("sebe ne možete maknuti → 400", r.s === 400, JSON.stringify(r.j));
  r = await h("PUT", "/api/izvodi/pristup", { ids: ["adm", "bez"] }, ADM_B);
  provjeri("osoba bez prijave → 400", r.s === 400, JSON.stringify(r.j));
  r = await h("PUT", "/api/izvodi/pristup", { ids: ["adm", "w1", "pro"] }, ADM_B);
  provjeri("administrator dodaje knjigovodstvo i prokurista", r.s === 200, JSON.stringify(r.j));
  r = await h("GET", "/api/izvodi", undefined, { ...W1, "X-Banka-Token": ADM_B["X-Banka-Token"] });
  provjeri("token druge osobe ne vrijedi → 423", r.s === 423, r.s);
  const W1_B = { ...W1, "X-Banka-Token": (await h("POST", "/api/izvodi/otkljucaj", { sifra: "Banka-Test-1" }, W1)).j?.token };
  r = await h("GET", "/api/izvodi", undefined, W1_B);
  provjeri("knjigovodstvo sad vidi", r.s === 200 && r.j?.pristup?.zadano === false && r.j.pristup.osobe.length === 3, JSON.stringify(r.j?.pristup));
  const PRO_B = { ...PRO, "X-Banka-Token": (await h("POST", "/api/izvodi/otkljucaj", { sifra: "Banka-Test-1" }, PRO)).j?.token };
  r = await h("PUT", "/api/izvodi/pristup", { ids: ["pro"] }, PRO_B);
  provjeri("prokurist (samo pregled) vidi, ali ne mijenja → 403", r.s === 403, r.s);
  r = await h("PUT", "/api/izvodi/pristup", { ids: ["adm"] }, ADM_B);
  r = await h("GET", "/api/izvodi", undefined, W1_B);
  provjeri("nakon uklanjanja knjigovodstvo opet ne vidi", r.s === 403, r.s);
  r = await h("GET", "/api/izvodi", undefined, ADM_B);
  provjeri("administrator i dalje vidi", r.s === 200 && r.j?.pristup?.osobe?.[0]?.ime === "Test Admin", JSON.stringify(r.j?.pristup));

  console.log("\n— Blokada nakon 5 krivih");
  for (let k = 0; k < 5; k++) r = await h("POST", "/api/izvodi/otkljucaj", { sifra: "kriva" + k }, ADM);
  r = await h("POST", "/api/izvodi/otkljucaj", { sifra: "Banka-Test-1" }, ADM);
  provjeri("nakon 5 krivih i točna šifra je blokirana → 429", r.s === 429, r.s);
  r = await h("GET", "/api/izvodi", undefined, ADM_B);
  provjeri("već izdani token i dalje vrijedi do isteka", r.s === 200, r.s);

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})();
