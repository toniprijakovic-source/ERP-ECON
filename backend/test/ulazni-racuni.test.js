// Test: ulazni računi i ovjera (ulazni-racuni.js). Pravila (ovjeravatelj, raspodjela po količini, iznosi, zadaci) bez poslužitelja, zatim API:
// most predaje račune (isti XML se ne uvozi dvaput), ovjeravatelj vidi samo svoje, ovjera traži potpunu raspodjelu, trošak projekta, pečat za Z:,
// primjedba ide osobi koja knjiži, Proknjiženo, poništavanje ovjere. Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om
// (port 3109); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const UR = require("../ulazni-racuni");
const PORT = Number(process.env.TEST_PORT_UR || 3109);
const MOST_TOKEN = "test-most-token-0123456789abcdef";
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId, dodatno = {}) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15", ...dodatno });

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };

// ---------------- Pravila (bez poslužitelja) ----------------
console.log("— Ovjeravatelj");
const zaposlenici = [zap("w1", "Ured", "x"), zap("w2", "Nabava", "x"), zap("w3", "Transport", "x"), zap("w9", "Bivsi", "x", { status: "Neaktivan" })];
const narudzbenice = [
  { id: "nar1", broj: "NAR-2026-076", dobavljacId: "d1", izradioId: "w2", status: "Primljeno", datum: "2026-11-20", stavke: [{ materijalId: "m1", kolicina: 100, projektId: "p1", cijenaPoJed: 2 }, { rucniNaziv: "Vijci", kolicina: 10, projektId: "p1", cijenaPoJed: 1 }] },
  { id: "nar2", broj: "NAR-2026-012", dobavljacId: "d1", izradioId: "w9", status: "Primljeno", datum: "2026-03-01", stavke: [] },
];
const transporti = [{ id: "tn1", broj: "TN-2026-005", prijevoznikId: "d2", projektId: "p1", cijena: 500, izradioId: "w3", utovarDatum: "2026-11-25" }];
const racunA = UR.ocistiRacun({ broj: "R-1/1/1", datum: "2026-11-28", dobavljac: { oib: "HR12345678903", naziv: "Izmišljeni čelik d.o.o." }, iznosi: { neto: 210 }, napomena: "Vaša narudžba NAR 2026-76", stavke: [{ naziv: "Cijev 60x60x3", kolicina: 100, jm: "kg", iznos: 200 }, { naziv: "Vijci M12", kolicina: 10, jm: "kom", iznos: 10 }] });
provjeri("OIB: samo 11 znamenki (HR prefiks uklonjen)", racunA.dobavljac.oib === "12345678903", racunA.dobavljac.oib);
let o = UR.odrediOvjeravatelja({ racun: racunA, dobavljacId: "d1", narudzbenice, transporti, zaposlenici });
provjeri("broj NAR na računu (NAR 2026-76 → NAR-2026-076) → tko je izradio narudžbenicu", o.id === "w2" && o.narudzbenicaIds[0] === "nar1" && /broj narudžbenice/.test(o.razlog), JSON.stringify(o));
o = UR.odrediOvjeravatelja({ racun: { ...racunA, napomena: "" }, dobavljacId: "d1", narudzbenice, transporti, zaposlenici });
provjeri("bez broja: otvorena narudžbenica istog dobavljača (stara od 120 dana se ne uzima)", o.id === "w2" && o.narudzbenicaIds.length === 1, JSON.stringify(o));
o = UR.odrediOvjeravatelja({ racun: { ...racunA, napomena: "", datum: "2026-12-01" }, dobavljacId: "d2", narudzbenice, transporti, zaposlenici });
provjeri("prijevoznik → tko je izradio narudžbu za transport", o.id === "w3" && o.transportIds[0] === "tn1", JSON.stringify(o));
o = UR.odrediOvjeravatelja({ racun: { ...racunA, napomena: "" }, dobavljacId: "d1", pravilo: { ovjeravateljId: "w1" }, narudzbenice, transporti, zaposlenici });
provjeri("pravilo za dobavljača ima prednost (narudžbenica i dalje predložena)", o.id === "w1" && o.narudzbenicaIds[0] === "nar1", JSON.stringify(o));
o = UR.odrediOvjeravatelja({ racun: { ...racunA, napomena: "" }, dobavljacId: "dx", narudzbenice, transporti, zaposlenici, zadaniId: "w9" });
provjeri("neaktivan zadani ovjeravatelj se ne dodjeljuje", o.id === "", JSON.stringify(o));
o = UR.odrediOvjeravatelja({ racun: { ...racunA, napomena: "" }, dobavljacId: "dx", narudzbenice, transporti, zaposlenici, zadaniId: "w1" });
provjeri("inače zadani ovjeravatelj", o.id === "w1" && o.razlog === "zadani ovjeravatelj", JSON.stringify(o));

console.log("\n— Raspodjela i iznosi");
const rasp = UR.ocistiRaspodjelu([
  { rb: 1, veza: { tip: "nar", narudzbenicaId: "nar1", idx: 0, pokriva: 150 }, dijelovi: [{ odrediste: "projekt", projektId: "p1", kolicina: 60 }, { odrediste: "opci", opciId: "opc-1", kolicina: 40 }] },
  { rb: 2, dijelovi: [{ odrediste: "skladiste", kolicina: 10, projektId: "p1" }] },
], racunA);
provjeri("pokriva ograničen na 100 %, skladište bez projekta", rasp[0].veza.pokriva === 100 && rasp[1].dijelovi[0].projektId === "", JSON.stringify(rasp));
let iz = UR.izracunajDijelove(racunA, rasp);
provjeri("razlika neto (210) i zbroja stavki (210) = 0 → faktor 1; 60/40 kg", iz.faktor === 1 && iz.dijelovi[0].iznos === 120 && iz.dijelovi[1].iznos === 80 && iz.dijelovi[2].iznos === 10, JSON.stringify(iz));
const sPopustom = { ...racunA, iznosi: { neto: 200 } };
iz = UR.izracunajDijelove(sPopustom, rasp);
provjeri("popust na razini računa raspoređen razmjerno; zbroj = neto", Math.abs(iz.dijelovi.reduce((a, x) => a + x.iznos, 0) - 200) < 0.001 && iz.dijelovi[0].iznos === 114.29, JSON.stringify(iz.dijelovi.map((x) => x.iznos)));
const ctx = { projekti: [{ id: "p1" }], opciRn: [{ id: "opc-1" }], narudzbenice, transporti };
provjeri("potpuna raspodjela → bez grešaka", UR.greskeRaspodjele(racunA, rasp, ctx).length === 0, JSON.stringify(UR.greskeRaspodjele(racunA, rasp, ctx)));
const nepotpuna = UR.ocistiRaspodjelu([{ rb: 1, dijelovi: [{ odrediste: "projekt", projektId: "p1", kolicina: 50 }] }], racunA);
const g = UR.greskeRaspodjele(racunA, nepotpuna, ctx);
provjeri("količina 50 od 100 + neraspoređena stavka 2 → 2 greške", g.length === 2 && /raspoređeno 50/.test(g[0]) && /nije raspoređena/.test(g[1]), JSON.stringify(g));
provjeri("nepostojeći projekt / opći RN → greška", UR.greskeRaspodjele(racunA, UR.ocistiRaspodjelu([{ rb: 1, dijelovi: [{ odrediste: "projekt", projektId: "nema", kolicina: 100 }] }, { rb: 2, dijelovi: [{ odrediste: "opci", opciId: "nema", kolicina: 10 }] }], racunA), ctx).length === 2);
const bezKolicine = UR.ocistiRacun({ broj: "X", iznosi: { neto: 50 }, stavke: [{ naziv: "Usluga", kolicina: 0, iznos: 50 }] });
provjeri("stavka bez količine: cijela na jedan dio", UR.izracunajDijelove(bezKolicine, UR.ocistiRaspodjelu([{ rb: 1, dijelovi: [{ odrediste: "skladiste", kolicina: 0 }] }], bezKolicine)).dijelovi[0].iznos === 50);
const bezStavki = UR.ocistiRacun({ broj: "Y", iznosi: { neto: 75.5 } });
provjeri("račun bez stavki dobiva jednu stavku s ukupnim iznosom", bezStavki.stavke.length === 1 && bezStavki.stavke[0].iznos === 75.5 && bezStavki.stavke[0].kolicina === 1);
const t = UR.troskoviRacuna("r1", { ...racunA, dobavljac: { ...racunA.dobavljac, id: "d1" }, raspodjela: rasp });
provjeri("trošak projekta: samo dijelovi na projektu, s vezom na narudžbenicu", t.dijelovi.length === 1 && t.dijelovi[0].projektId === "p1" && t.dijelovi[0].iznos === 120 && t.dijelovi[0].veza?.narudzbenicaId === "nar1", JSON.stringify(t));
provjeri("naziv na Z: bez zabranjenih znakova", UR.nazivOvjerenog({ datum: "2026-11-28", dobavljac: { naziv: 'A/B: "Čelik" d.o.o.' }, broj: "12/1/15" }) === "2026-11-28_A-B- -Čelik- d.o.o_12-1-15.pdf", UR.nazivOvjerenog({ datum: "2026-11-28", dobavljac: { naziv: 'A/B: "Čelik" d.o.o.' }, broj: "12/1/15" }));

console.log("\n— Zadaci (zvonce)");
const zapisi = [{ id: "r1", status: "Čeka ovjeru", ovjeravatelj_id: "w2", podaci: racunA }, { id: "r2", status: "Primjedba", ovjeravatelj_id: "w3", podaci: { ...racunA, primjedba: { tekst: "Pogrešna cijena", vrijeme: "2026-11-30T10:00:00Z" } } }];
const zeljeni = UR.zeljeniZadaci(zapisi, "w4");
provjeri("ovjera → ovjeravatelju, primjedba → osobi koja knjiži", zeljeni.length === 2 && zeljeni[0].dodijeljenoId === "w2" && zeljeni[1].dodijeljenoId === "w4" && /Pogrešna cijena/.test(zeljeni[1].naziv), JSON.stringify(zeljeni));
let br = 0;
let uz = UR.uskladiZadatke([{ id: "z0", naziv: "obični" }], zeljeni, "2026-11-30T12:00:00.000Z", () => `n${++br}`);
provjeri("dodana 2 zadatka, obični netaknut", uz.promjena && uz.zadaci.length === 3 && uz.zadaci[0].id === "z0" && uz.zadaci[1].ulazniRacunId === "r1");
uz = UR.uskladiZadatke(uz.zadaci, [zeljeni[1]], "2026-11-30T13:00:00.000Z", () => `n${++br}`);
provjeri("ovjeren račun → zadatak zatvoren (sustav)", uz.zadaci.find((x) => x.ulazniRacunId === "r1")?.izvrseno === true && uz.zadaci.find((x) => x.ulazniRacunId === "r1")?.izvrsioId === "sustav");
uz = UR.uskladiZadatke(uz.zadaci, [zeljeni[1]], "2026-12-20T13:00:00.000Z", () => `n${++br}`);
provjeri("zatvoreni zadatak računa stariji od 14 dana se briše", !uz.zadaci.some((x) => x.ulazniRacunId === "r1") && uz.zadaci.some((x) => x.id === "z0"), JSON.stringify(uz.zadaci.map((x) => x.id)));
uz = UR.uskladiZadatke(uz.zadaci, [zeljeni[1]], "2026-12-20T14:00:00.000Z", () => `n${++br}`);
provjeri("bez promjene → ništa se ne sprema", uz.promjena === false);

// ---------------- API ----------------
const seed = {
  zaposlenici: [zap("w1", "Ured", "poz-nab"), zap("w2", "Nabava", "poz-nab"), zap("w3", "Transport", "poz-tra"), zap("w4", "Knjigovodstvo", "poz-knj"), zap("adm", "Admin", "poz-administrator")],
  pozicijeZaposlenika: [
    { id: "poz-nab", naziv: "Nabava", moduli: ["nabava"] },
    { id: "poz-tra", naziv: "Transport", moduli: ["transporti"] },
    { id: "poz-knj", naziv: "Knjigovodstvo", moduli: ["nabava"], karticeDozvole: { nabava: { narudzbenice: { pristup: false, izmjene: false }, upiti: { pristup: false, izmjene: false } } } },
    { id: "poz-administrator", naziv: "Glavni administrator", moduli: ["dashboard"] },
  ],
  dobavljaci: [{ id: "d1", naziv: "Izmišljeni čelik d.o.o.", oib: "12345678903" }, { id: "d2", naziv: "Izmišljeni prijevoz j.d.o.o.", oib: "11111111119" }],
  narudzbenice, narudzbeTransporta: transporti,
  projekti: [{ id: "p1", sifra: "RN 170-900", naziv: "TEST projekt", status: "U izradi" }, { id: "p2", sifra: "RN 170-901", naziv: "TEST drugi", status: "U izradi" }],
  slobodniZadaci: [],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-ur-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN, SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); p.kill(); };
const dnevnik = [];
p.stdout.on("data", (d) => dnevnik.push(String(d)));
p.stderr.on("data", (d) => dnevnik.push(String(d)));
const h = async (metoda, ruta, tijelo, zaglavlja = {}, sirovo = null) => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(sirovo ? { "Content-Type": "application/pdf" } : tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...zaglavlja }, body: sirovo || (tijelo === undefined ? undefined : JSON.stringify(tijelo)) });
    const buf = Buffer.from(await r.arrayBuffer());
    let j = null; try { j = JSON.parse(buf.toString("utf8")); } catch {}
    return { s: r.status, j, buf };
  } catch (e) { return { s: "PREKID", j: null }; }
};
const pdf = (tekst) => Buffer.from(`%PDF-1.3\n% ${tekst}\n%%EOF\n`, "latin1");
const MOST = { "X-Most-Token": MOST_TOKEN };
const sazetak = (s) => require("crypto").createHash("sha256").update(s).digest("hex");
const racunMost = (broj, oib, naziv, dodatno = {}) => ({ broj, datum: "2026-11-28", dobavljac: { oib, naziv }, iznosi: { neto: 210, pdv: 52.5, ukupno: 262.5 }, stavke: [{ naziv: "Cijev 60x60x3", kolicina: 100, jm: "kg", cijena: 2, iznos: 200 }, { naziv: "Vijci M12", kolicina: 10, jm: "kom", cijena: 1, iznos: 10 }], ...dodatno });
const raspodjelaR1 = [
  { rb: 1, veza: { tip: "nar", narudzbenicaId: "nar1", idx: 0, pokriva: 100 }, dijelovi: [{ odrediste: "projekt", projektId: "p1", kolicina: 60 }, { odrediste: "projekt", projektId: "p2", kolicina: 40 }] },
  { rb: 2, dijelovi: [{ odrediste: "opci", opciId: "opc-1", kolicina: 10 }] },
];

(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const W1 = await prijava("w1", "198.51.100.151"), W2 = await prijava("w2", "198.51.100.152"), W3 = await prijava("w3", "198.51.100.153"), W4 = await prijava("w4", "198.51.100.154"), ADM = await prijava("adm", "198.51.100.155");

  console.log("\n— Postavke");
  let r = await h("GET", "/api/most/ulazni-racuni/postavke", undefined, MOST);
  provjeri("most: preuzimanje isključeno dok nije postavljen datum", r.s === 200 && r.j?.od === null, JSON.stringify(r.j));
  r = await h("PUT", "/api/ulazni-racuni/postavke", { uvozOd: "2026-12-01" }, W3);
  provjeri("bez kartice Ulazni računi → 403", r.s === 403, r.s);
  r = await h("PUT", "/api/ulazni-racuni/postavke", { uvozOd: "2026-12-01", knjigovodstvoId: "w4", zadaniOvjeravateljId: "adm", opciRn: [{ id: "opc-1", sifra: "06-03", naziv: "Voda", grupa: "06 Komunalije" }, { sifra: "" }] }, W1);
  provjeri("nabava (kartica s izmjenama) sprema postavke; prazan opći RN se odbacuje", r.s === 200 && r.j?.uvozOd === "2026-12-01" && r.j?.opciRn?.length === 1 && r.j?.knjigovodstvoId === "w4", JSON.stringify(r.j));
  r = await h("GET", "/api/most/ulazni-racuni/postavke", undefined, MOST);
  provjeri("most dobiva datum početka", r.j?.od === "2026-12-01", JSON.stringify(r.j));

  console.log("\n— Most predaje račune");
  r = await h("POST", "/api/most/ulazni-racuni", { izvorKljuc: "2026/UFA/001500", sazetak: sazetak("a"), racun: racunMost("R-1/1/1", "12345678903", "Izmišljeni čelik d.o.o.", { napomena: "NAR-2026-076" }) });
  provjeri("bez tokena mosta → 401", r.s === 401, r.s);
  r = await h("POST", "/api/most/ulazni-racuni", { izvorKljuc: "../../x", sazetak: sazetak("a"), racun: {} }, MOST);
  provjeri("neispravan izvor → 400", r.s === 400, r.s);
  r = await h("POST", "/api/most/ulazni-racuni", { izvorKljuc: "2026/UFA/001500", sazetak: sazetak("a"), racun: racunMost("R-1/1/1", "12345678903", "Izmišljeni čelik d.o.o.", { napomena: "NAR-2026-076" }) }, MOST);
  const id1 = r.j?.id;
  provjeri("novi račun → traži PDF", r.s === 200 && r.j?.stanje === "novi" && r.j?.trebaPdf === true, JSON.stringify(r.j));
  r = await h("POST", "/api/most/ulazni-racuni", { izvorKljuc: "2026/UFA/001500", sazetak: sazetak("a"), racun: racunMost("R-1/1/1", "12345678903", "x") }, MOST);
  provjeri("isti XML ponovno → 'isti', i dalje traži PDF (još nije poslan)", r.j?.stanje === "isti" && r.j?.id === id1 && r.j?.trebaPdf === true, JSON.stringify(r.j));
  r = await h("PUT", `/api/most/ulazni-racuni/${id1}/pdf`, undefined, MOST, Buffer.from("nije pdf"));
  provjeri("ne-PDF se odbija", r.s === 400 || r.s === 415, r.s);
  r = await h("PUT", `/api/most/ulazni-racuni/${id1}/pdf`, undefined, MOST, pdf("original R-1"));
  provjeri("PDF prihvaćen", r.s === 200, r.s);
  r = await h("POST", "/api/most/ulazni-racuni", { izvorKljuc: "2026/UFA/001500", sazetak: sazetak("a"), racun: racunMost("R-1/1/1", "12345678903", "x") }, MOST);
  provjeri("nakon PDF-a: isti, ne traži PDF", r.j?.stanje === "isti" && r.j?.trebaPdf === false, JSON.stringify(r.j));
  r = await h("POST", "/api/most/ulazni-racuni", { izvorKljuc: "2026/UFA/001501", sazetak: sazetak("b"), racun: { ...racunMost("T-55", "11111111119", "Izmišljeni prijevoz j.d.o.o."), datum: "2026-11-30", stavke: [{ naziv: "Prijevoz Prelog – Berlin", kolicina: 1, jm: "kom", iznos: 480 }], iznosi: { neto: 480 } } }, MOST);
  const id2 = r.j?.id;
  r = await h("POST", "/api/most/ulazni-racuni", { izvorKljuc: "2026/UFA/001502", sazetak: sazetak("c"), racun: racunMost("V-9", "99999999994", "Nepoznati dobavljač") }, MOST);
  const id3 = r.j?.id;
  r = await h("POST", "/api/most/ulazni-racuni", { izvorKljuc: "2026/UFA/001503", sazetak: sazetak("d"), racun: racunMost("R-1/1/1", "12345678903", "Izmišljeni čelik d.o.o.") }, MOST);
  const id4 = r.j?.id;

  console.log("\n— Popis i ovlasti");
  r = await h("GET", "/api/ulazni-racuni", undefined, W1);
  const popis = r.j?.racuni || [];
  const red1 = popis.find((x) => x.id === id1), red2 = popis.find((x) => x.id === id2), red3 = popis.find((x) => x.id === id3), red4 = popis.find((x) => x.id === id4);
  provjeri("kartica vidi sve (4), bez stavki u popisu", r.s === 200 && popis.length === 4 && red1 && red1.stavke === undefined && red1.brojStavki === 2, JSON.stringify(popis).slice(0, 300));
  provjeri("ovjeravatelji: NAR → w2, prijevoznik → w3, nepoznat → zadani (adm)", red1?.ovjeravateljId === "w2" && red2?.ovjeravateljId === "w3" && red3?.ovjeravateljId === "adm", JSON.stringify([red1?.ovjeravateljId, red2?.ovjeravateljId, red3?.ovjeravateljId]));
  provjeri("dobavljač prepoznat po OIB-u; isti broj računa istog dobavljača = mogući duplikat", red1?.dobavljac?.id === "d1" && red4?.moguciDuplikat === id1, JSON.stringify([red1?.dobavljac, red4?.moguciDuplikat]));
  r = await h("GET", "/api/ulazni-racuni", undefined, W3);
  provjeri("bez kartice: samo računi dodijeljeni meni", r.s === 200 && r.j?.racuni?.length === 1 && r.j.racuni[0].id === id2 && r.j?.ovlasti?.citanje === false, JSON.stringify(r.j));
  r = await h("GET", `/api/ulazni-racuni/${id1}`, undefined, W3);
  provjeri("tuđi račun bez kartice → 403", r.s === 403, r.s);
  r = await h("GET", `/api/ulazni-racuni/${id1}/pdf`, undefined, W3);
  provjeri("tuđi PDF bez kartice → 403", r.s === 403, r.s);
  r = await h("GET", `/api/ulazni-racuni/${id2}`, undefined, W3);
  provjeri("svoj račun bez kartice: kontekst (projekti, transport, osobe, opći RN)", r.s === 200 && r.j?.ovlasti?.ovjera === true && r.j?.kontekst?.transporti?.[0]?.id === "tn1" && r.j?.kontekst?.projekti?.length === 2 && r.j?.kontekst?.opciRn?.length === 1 && r.j?.kontekst?.osobe?.length >= 4, JSON.stringify(r.j?.kontekst).slice(0, 300));
  r = await h("GET", `/api/ulazni-racuni/${id1}/pdf`, undefined, W2);
  provjeri("ovjeravatelj otvara PDF", r.s === 200 && r.buf.toString("latin1").includes("original R-1"), r.s);
  r = await h("GET", "/api/data/slobodniZadaci", undefined, ADM);
  const zadaci = Array.isArray(r.j) ? r.j : [];
  provjeri("zadaci u zvoncu: ovjeravateljima w2, w3 i adm (+ duplikat w2)", zadaci.filter((z) => z.ulazniRacunId && !z.izvrseno).length === 4 && zadaci.some((z) => z.ulazniRacunId === id1 && z.dodijeljenoId === "w2" && z.zadaoId === "sustav" && /Ovjeri ulazni račun/.test(z.naziv)), JSON.stringify(zadaci.map((z) => [z.dodijeljenoId, z.ulazniRacunId])));

  console.log("\n— Ovjera");
  r = await h("GET", `/api/ulazni-racuni/${id1}`, undefined, W2);
  let v = r.j?.racun?.verzija;
  provjeri("ovjeravatelj: predložena narudžbenica nar1 u kontekstu", r.j?.kontekst?.narudzbenice?.some((n) => n.id === "nar1") && r.j?.racun?.narudzbenicaIds?.[0] === "nar1" && r.j?.ovlasti?.ovjera === true, JSON.stringify(r.j?.kontekst?.narudzbenice?.map((n) => n.id)));
  r = await h("PUT", `/api/ulazni-racuni/${id1}`, { verzija: v, akcija: "ovjeri", raspodjela: [raspodjelaR1[0]] }, W1);
  provjeri("netko drugi (bez nadzora) ne ovjerava tuđi račun → 403", r.s === 403, r.s);
  r = await h("PUT", `/api/ulazni-racuni/${id1}`, { verzija: v, akcija: "ovjeri", raspodjela: [raspodjelaR1[0]] }, W2);
  provjeri("nepotpuna raspodjela → 400 s razlogom", r.s === 400 && /nije raspoređena/.test(r.j?.error || ""), `${r.s} ${r.j?.error}`);
  r = await h("PUT", `/api/ulazni-racuni/${id1}`, { verzija: v, akcija: "spremi", raspodjela: raspodjelaR1 }, W2);
  provjeri("spremanje raspodjele (nacrt)", r.s === 200 && r.j?.racun?.status === "Čeka ovjeru" && r.j?.racun?.raspodjela?.[0]?.dijelovi?.length === 2, `${r.s} ${r.j?.error}`);
  r = await h("PUT", `/api/ulazni-racuni/${id1}`, { verzija: v, akcija: "ovjeri", raspodjela: raspodjelaR1 }, W2);
  provjeri("stara verzija → 409", r.s === 409, r.s);
  v = v + 1;
  r = await h("PUT", `/api/ulazni-racuni/${id1}`, { verzija: v, akcija: "ovjeri", raspodjela: raspodjelaR1, zapamti: { ovjeravatelj: true } }, W2);
  const kod = r.j?.racun?.ovjera?.kod;
  provjeri("ovjeren: tko, kada, kontrolni broj", r.s === 200 && r.j?.racun?.status === "Ovjeren" && r.j?.racun?.ovjera?.id === "w2" && /^[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(kod || ""), `${r.s} ${JSON.stringify(r.j?.racun?.ovjera || r.j)}`);
  r = await h("GET", "/api/ulazni-racuni/postavke", undefined, W1);
  provjeri("zapamćeno: sljedeće račune dobavljača ovjerava w2", r.j?.pravila?.["12345678903"]?.ovjeravateljId === "w2", JSON.stringify(r.j?.pravila));
  r = await h("GET", "/api/ulazni-racuni/troskovi", undefined, W2);
  const tr = r.j?.troskoviRacuna || [];
  provjeri("trošak projekata: p1 120 €, p2 80 € (opći RN nije trošak projekta)", r.s === 200 && tr.length === 2 && tr.find((x) => x.projektId === "p1")?.iznos === 120 && tr.find((x) => x.projektId === "p2")?.iznos === 80 && tr[0].veza?.narudzbenicaId === "nar1", JSON.stringify(tr));
  r = await h("GET", "/api/ulazni-racuni/troskovi", undefined, W3);
  provjeri("trošak bez pristupa narudžbenicama → 403", r.s === 403, r.s);
  r = await h("GET", "/api/data", undefined, W2);
  provjeri("/api/data daje troskoviRacuna (nabava)", Array.isArray(r.j?.troskoviRacuna) && r.j.troskoviRacuna.length === 2, JSON.stringify(r.j?.troskoviRacuna).slice(0, 200));
  r = await h("GET", "/api/data", undefined, W3);
  provjeri("/api/data bez pristupa narudžbenicama: prazno", Array.isArray(r.j?.troskoviRacuna) && r.j.troskoviRacuna.length === 0);
  r = await h("GET", "/api/data/slobodniZadaci", undefined, ADM);
  provjeri("zadatak ovjere zatvoren", (r.j || []).some((z) => z.ulazniRacunId === id1 && z.izvrseno && z.izvrsioId === "sustav"), JSON.stringify((r.j || []).filter((z) => z.ulazniRacunId === id1)));
  r = await h("GET", `/api/ulazni-racuni/provjera/${kod}`, undefined, W3);
  provjeri("provjera kontrolnog broja", r.s === 200 && r.j?.pronaden === true && r.j?.broj === "R-1/1/1" && /Nabava/.test(r.j?.ovjerio || ""), JSON.stringify(r.j));

  console.log("\n— Pečat i Z:");
  r = await h("PUT", `/api/ulazni-racuni/${id1}/ovjera-pdf`, { pecat: pdf("pecat").toString("base64"), raspodjela: pdf("raspodjela").toString("base64") }, W3);
  provjeri("PDF ovjere šalje samo onaj tko je ovjerio ili kartica → 403", r.s === 403, r.s);
  r = await h("PUT", `/api/ulazni-racuni/${id1}/ovjera-pdf`, { pecat: pdf("pecat").toString("base64"), raspodjela: pdf("raspodjela").toString("base64") }, W2);
  provjeri("PDF ovjere spremljen", r.s === 200, `${r.s} ${r.j?.error}`);
  r = await h("GET", "/api/most/ulazni-racuni/za-z", undefined, MOST);
  const zaZ = r.j?.racuni || [];
  provjeri("most: ovjereni čeka Z: (naziv, godina, mjesec, novi)", zaZ.length === 1 && zaZ[0].id === id1 && zaZ[0].naziv === "2026-11-28_Izmišljeni čelik d.o.o_R-1-1-1.pdf" && zaZ[0].godina === 2026 && zaZ[0].mjesec === "11" && zaZ[0].nacin === "novi" && zaZ[0].verzija === 1, JSON.stringify(zaZ));
  r = await h("GET", `/api/most/ulazni-racuni/${id1}/datoteka/pecat`, undefined, MOST);
  provjeri("most preuzima pečat", r.s === 200 && r.buf.toString("latin1").includes("pecat"), r.s);
  r = await h("GET", `/api/most/ulazni-racuni/${id1}/datoteka/../../x`, undefined, MOST);
  provjeri("nepoznata datoteka → 400/404", r.s === 400 || r.s === 404, r.s);
  r = await h("POST", `/api/most/ulazni-racuni/${id1}/z-rezultat`, { status: "spremljeno", verzija: 1, putanja: "Z:\\ECON_2026\\ECON_2026\\Econ_2026_Fakture\\Ovjereni računi\\2026-11\\x.pdf" }, MOST);
  provjeri("rezultat mosta", r.s === 200, r.s);
  r = await h("GET", "/api/most/ulazni-racuni/za-z", undefined, MOST);
  provjeri("nakon spremanja ništa ne čeka", (r.j?.racuni || []).length === 0, JSON.stringify(r.j));
  r = await h("GET", `/api/ulazni-racuni/${id1}`, undefined, W4);
  provjeri("knjigovodstvo vidi putanju na Z: i može knjižiti", r.s === 200 && /Ovjereni računi/.test(r.j?.racun?.z?.putanja || "") && r.j?.ovlasti?.knjizenje === true, JSON.stringify(r.j?.ovlasti));

  console.log("\n— Primjedba, prosljeđivanje, knjiženje");
  r = await h("GET", `/api/ulazni-racuni/${id2}`, undefined, W3);
  r = await h("PUT", `/api/ulazni-racuni/${id2}`, { verzija: r.j?.racun?.verzija, akcija: "primjedba", tekst: "" }, W3);
  provjeri("primjedba bez teksta → 400", r.s === 400, r.s);
  r = await h("GET", `/api/ulazni-racuni/${id2}`, undefined, W3);
  r = await h("PUT", `/api/ulazni-racuni/${id2}`, { verzija: r.j?.racun?.verzija, akcija: "primjedba", tekst: "Cijena prijevoza nije dogovorena" }, W3);
  provjeri("primjedba", r.s === 200 && r.j?.racun?.status === "Primjedba", `${r.s} ${r.j?.error}`);
  r = await h("GET", "/api/data/slobodniZadaci", undefined, ADM);
  provjeri("primjedba → zadatak osobi koja knjiži (w4)", (r.j || []).some((z) => z.ulazniRacunId === id2 && z.dodijeljenoId === "w4" && !z.izvrseno && /Cijena prijevoza/.test(z.naziv)), JSON.stringify((r.j || []).filter((z) => z.ulazniRacunId === id2)));
  r = await h("GET", `/api/ulazni-racuni/${id2}`, undefined, W4);
  r = await h("PUT", `/api/ulazni-racuni/${id2}`, { verzija: r.j?.racun?.verzija, akcija: "vrati", ovjeravateljId: "w1" }, W4);
  provjeri("knjigovodstvo vraća na ovjeru drugoj osobi", r.s === 200 && r.j?.racun?.status === "Čeka ovjeru" && r.j?.racun?.ovjeravateljId === "w1", `${r.s} ${r.j?.error}`);
  r = await h("GET", `/api/ulazni-racuni/${id2}`, undefined, W3);
  provjeri("prethodni ovjeravatelj više ne vidi račun", r.s === 403, r.s);
  r = await h("GET", `/api/ulazni-racuni/${id4}`, undefined, W1);
  r = await h("PUT", `/api/ulazni-racuni/${id4}`, { verzija: r.j?.racun?.verzija, akcija: "odbaci", tekst: "Duplikat računa R-1/1/1" }, W1);
  provjeri("odbacivanje duplikata (kartica)", r.s === 200 && r.j?.racun?.status === "Odbačen", `${r.s} ${r.j?.error}`);
  r = await h("GET", `/api/ulazni-racuni/${id1}`, undefined, W4);
  r = await h("PUT", `/api/ulazni-racuni/${id1}`, { verzija: r.j?.racun?.verzija, akcija: "proknjizi" }, W4);
  provjeri("Proknjiženo", r.s === 200 && r.j?.racun?.proknjizeno?.id === "w4", `${r.s} ${r.j?.error}`);
  r = await h("GET", `/api/ulazni-racuni/${id1}`, undefined, W2);
  provjeri("nakon knjiženja ovjeravatelj ne može sam poništiti ovjeru", r.j?.ovlasti?.ponistiOvjeru === false, JSON.stringify(r.j?.ovlasti));
  r = await h("PUT", `/api/ulazni-racuni/${id1}`, { verzija: r.j?.racun?.verzija, akcija: "ponistiOvjeru", tekst: "krivi projekt" }, W2);
  provjeri("→ 403", r.s === 403, r.s);
  r = await h("GET", `/api/ulazni-racuni/${id1}`, undefined, ADM);
  r = await h("PUT", `/api/ulazni-racuni/${id1}`, { verzija: r.j?.racun?.verzija, akcija: "ponistiOvjeru", tekst: "krivi projekt" }, ADM);
  provjeri("glavni administrator poništava ovjeru → čeka ovjeru kod istog ovjeravatelja", r.s === 200 && r.j?.racun?.status === "Čeka ovjeru" && r.j?.racun?.ovjeravateljId === "w2" && !r.j?.racun?.ovjera && !r.j?.racun?.proknjizeno, `${r.s} ${r.j?.error}`);
  r = await h("GET", "/api/ulazni-racuni/troskovi", undefined, W2);
  provjeri("poništena ovjera → trošak uklonjen", (r.j?.troskoviRacuna || []).length === 0, JSON.stringify(r.j));
  r = await h("GET", `/api/ulazni-racuni/${id1}`, undefined, W2);
  r = await h("PUT", `/api/ulazni-racuni/${id1}`, { verzija: r.j?.racun?.verzija, akcija: "ovjeri", raspodjela: raspodjelaR1 }, W2);
  r = await h("PUT", `/api/ulazni-racuni/${id1}/ovjera-pdf`, { pecat: pdf("pecat 2").toString("base64"), raspodjela: pdf("raspodjela 2").toString("base64") }, W2);
  r = await h("GET", "/api/most/ulazni-racuni/za-z", undefined, MOST);
  provjeri("ponovna ovjera → na Z: kao revizija (verzija 2)", r.j?.racuni?.[0]?.nacin === "revizija" && r.j?.racuni?.[0]?.verzija === 2, JSON.stringify(r.j));

  console.log("\n— Izmjena XML-a u Konplastu");
  r = await h("POST", "/api/most/ulazni-racuni", { izvorKljuc: "2026/UFA/001502", sazetak: sazetak("c2"), racun: racunMost("V-9", "99999999994", "Nepoznati dobavljač", { iznosi: { neto: 300 } }) }, MOST);
  provjeri("neraspoređen račun: novi podaci i novi PDF", r.j?.stanje === "izmijenjen" && r.j?.trebaPdf === true, JSON.stringify(r.j));
  r = await h("POST", "/api/most/ulazni-racuni", { izvorKljuc: "2026/UFA/001500", sazetak: sazetak("a2"), racun: racunMost("R-1/1/1", "12345678903", "x", { iznosi: { neto: 999 } }) }, MOST);
  provjeri("ovjeren račun: podaci ostaju, samo upozorenje", r.j?.stanje === "izmijenjen-nakon-ovjere" && r.j?.trebaPdf === false, JSON.stringify(r.j));
  r = await h("GET", `/api/ulazni-racuni/${id1}`, undefined, W2);
  provjeri("→ iznos ostao 210, zabilježeno upozorenje", r.j?.racun?.iznosi?.neto === 210 && !!r.j?.racun?.izmijenjenUKonplastu, JSON.stringify(r.j?.racun?.iznosi));

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
