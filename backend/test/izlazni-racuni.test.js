// Test: izlazni računi (izlazni-racuni.js). Šifra RN-a iz napomene, sati i trošak kooperanata po projektu, zatim API: most predaje račune
// (isti XML se ne uvozi dvaput, izmijenjeni se osvježi), popis i postavke smiju SAMO direktor i glavni administrator, ručna dodjela projekta.
// Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3110); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const IR = require("../izlazni-racuni");
const PORT = Number(process.env.TEST_PORT_IR || 3110);
const MOST_TOKEN = "test-most-token-0123456789abcdef";
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId, dodatno = {}) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15", ...dodatno });

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const isti = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------------- Pravila (bez poslužitelja) ----------------
console.log("— Šifra RN-a iz napomene zaglavlja");
provjeri("RN 180-62", isti(IR.rnIzTeksta("RN 180-62"), ["180-62"]));
provjeri("ponovljeni RN samo jednom (\"RN 140-900 … Projekt: RN 140-900 — …\")", isti(IR.rnIzTeksta("RN 140-900 Bestellung Nr.: 11/2026 Projekt: RN 140-900 — TEST"), ["140-900"]));
provjeri("popis s točka-zarezom", isti(IR.rnIzTeksta("RN 60-15; 60-22; 60-130"), ["60-15", "60-22", "60-130"]));
provjeri("više RN-ova jedan za drugim", isti(IR.rnIzTeksta("RN 60-92 RN 60-87"), ["60-92", "60-87"]));
provjeri("tri dijela i nastavak iza _", isti(IR.rnIzTeksta("Projekt: RN 24-11-1 — Laser | RN 170-298_2"), ["24-11-1", "170-298"]));
provjeri("broj računa i \"RN1234567_1\" nisu RN", isti(IR.rnIzTeksta("Storno računa br. 12/1/15 RN1234567_1"), []));

console.log("\n— Podaci iz mosta");
const c = IR.ocistiIzlazni({ vrsta: "x", broj: "241/1/15", datum: "2026-11-30", kupac: { oib: "HR12345678903", naziv: "Izmišljeni kupac d.o.o." }, iznosi: { neto: 100.005, pdv: 25, ukupno: 125 }, napomene: ["RN 170-900", "Uvjeti plaćanja"], stavke: [{ naziv: "Usluga", kolicina: 2, jm: "kom", iznos: 100 }] });
provjeri("nepoznata vrsta → račun; OIB bez HR; iznosi na 2 decimale", c.vrsta === "racun" && c.kupac.oib === "12345678903" && c.iznosi.neto === 100.01 && c.napomene.length === 2, JSON.stringify(c));
provjeri("neispravan datum se odbacuje", IR.ocistiIzlazni({ datum: "30.11.2026" }).datum === "");

console.log("\n— Sati i kooperanti po projektu");
const sp = IR.satiPoProjektima({
  zaposlenici: [{ id: "k1", pozicijaId: "poz-koop", satnicaKooperant: 10 }, { id: "k2", pozicijaId: "poz-koop", satnicaKooperant: 14.5 }, { id: "w1", pozicijaId: "poz-rad", satnicaKooperant: 99 }],
  pozicije: [{ id: "poz-koop", naziv: "Kooperant" }, { id: "poz-rad", naziv: "Bravar" }],
  nalozi: [{ id: "n1", projektId: "p1" }, { id: "n2", projektId: "p2" }, { id: "n3", projektId: "" }],
  projekti: [{ id: "p1" }, { id: "p2" }],
  sati: [
    { zaposlenikId: "w1", radniNalogId: "n1", sati: 8 }, { zaposlenikId: "k1", radniNalogId: "n1", sati: 4 }, { zaposlenikId: "k2", radniNalogId: "n2", sati: 2 },
    { zaposlenikId: "k1", radniNalogId: "stalni-utovar", projektId: "p1", sati: 1 }, // stalni posao s projektom → taj projekt
    { zaposlenikId: "w1", radniNalogId: "n3", projektId: "p2", sati: 5 }, // nalog bez projekta → ne ide nikamo (kao u obračunu)
    { zaposlenikId: "w1", radniNalogId: "n1", sati: 0 },
  ],
});
provjeri("p1: 13 h, od toga kooperanti 5 h = 50 €", isti(sp.p1, { sati: 13, satiKooperanata: 5, trosakKooperanata: 50 }), JSON.stringify(sp.p1));
provjeri("p2: 2 h kooperanta po 14,5 € = 29 €; radnikova satnica se ne broji", isti(sp.p2, { sati: 2, satiKooperanata: 2, trosakKooperanata: 29 }), JSON.stringify(sp.p2));

// ---------------- API ----------------
const seed = {
  zaposlenici: [zap("dir", "Direktor", "poz-direktor"), zap("adm", "Admin", "poz-administrator"), zap("w1", "Nabava", "poz-nab"), zap("k1", "Kooperant", "poz-koop", { satnicaKooperant: 10 })],
  pozicijeZaposlenika: [
    { id: "poz-direktor", naziv: "Direktor", moduli: ["direktor", "projekti"] },
    { id: "poz-administrator", naziv: "Glavni administrator", moduli: ["dashboard"] },
    { id: "poz-nab", naziv: "Nabava", moduli: ["nabava", "projekti", "direktor"] },
    { id: "poz-koop", naziv: "Kooperant", moduli: [] },
  ],
  projekti: [{ id: "p1", sifra: "RN 170-900", naziv: "TEST projekt", status: "U izradi" }],
  radniNalozi: [{ id: "n1", projektId: "p1" }],
  satiPoNalogu: [{ zaposlenikId: "w1", radniNalogId: "n1", sati: 10, datum: "2026-11-02" }, { zaposlenikId: "k1", radniNalogId: "n1", sati: 3, datum: "2026-11-02" }],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-ir-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN, SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); p.kill(); };
const dnevnik = [];
p.stdout.on("data", (d) => dnevnik.push(String(d)));
p.stderr.on("data", (d) => dnevnik.push(String(d)));
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : JSON.stringify(tijelo) });
    let j = null; try { j = await r.json(); } catch {}
    return { s: r.status, j };
  } catch (e) { return { s: "PREKID", j: null }; }
};
const MOST = { "X-Most-Token": MOST_TOKEN };
const sazetak = (s) => require("crypto").createHash("sha256").update(s).digest("hex");
const racunMost = (broj, napomena, dodatno = {}) => ({ broj, datum: "2026-11-20", kupac: { oib: "12345678903", naziv: "Izmišljeni kupac d.o.o." }, iznosi: { neto: 1000, pdv: 250, ukupno: 1250 }, napomene: [napomena], stavke: [{ naziv: "Izrada konstrukcije (RN 500-65 naručitelja)", kolicina: 1, jm: "kom", iznos: 1000 }], ...dodatno });

(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const DIR = await prijava("dir", "198.51.100.171"), ADM = await prijava("adm", "198.51.100.172"), W1 = await prijava("w1", "198.51.100.173");

  console.log("\n— Most");
  let r = await h("GET", "/api/most/izlazni-racuni/postavke", undefined, MOST);
  provjeri("most dobiva početni datum (zadano 1.1.2026.)", r.s === 200 && r.j?.od === "2026-01-01", JSON.stringify(r.j));
  r = await h("GET", "/api/most/izlazni-racuni/postavke");
  provjeri("bez tokena mosta → 401", r.s === 401, r.s);
  r = await h("POST", "/api/most/izlazni-racuni", { izvorKljuc: "2026/IFB/000241", sazetak: sazetak("a"), xmlNaziv: "1_26-241-1-15.xml", racun: racunMost("241/1/15", "RN 170-900") }, MOST);
  provjeri("novi račun", r.s === 200 && r.j?.stanje === "novi" && !!r.j?.id, JSON.stringify(r.j));
  const id1 = r.j?.id;
  r = await h("POST", "/api/most/izlazni-racuni", { izvorKljuc: "2026/IFB/000241", sazetak: sazetak("a"), racun: racunMost("241/1/15", "RN 170-900") }, MOST);
  provjeri("isti XML → \"isti\", ništa novo", r.j?.stanje === "isti" && r.j?.id === id1, JSON.stringify(r.j));
  r = await h("POST", "/api/most/izlazni-racuni", { izvorKljuc: "2026/IFB/000241", sazetak: sazetak("a2"), racun: racunMost("241/1/15", "RN 170-900", { iznosi: { neto: 1200, pdv: 300, ukupno: 1500 } }) }, MOST);
  provjeri("izmijenjen XML → podaci osvježeni", r.j?.stanje === "izmijenjen" && r.j?.id === id1, JSON.stringify(r.j));
  r = await h("POST", "/api/most/izlazni-racuni", { izvorKljuc: "2026/IFZ/000099", sazetak: sazetak("b"), racun: racunMost("99/1/16", "Uvjeti plaćanja", { vrsta: "odobrenje", iznosi: { neto: -200, pdv: -50, ukupno: -250 } }) }, MOST);
  provjeri("odobrenje bez RN-a", r.j?.stanje === "novi", JSON.stringify(r.j));
  const id2 = r.j?.id;
  r = await h("POST", "/api/most/izlazni-racuni", { izvorKljuc: "2026/UFA/000001", sazetak: sazetak("c"), racun: racunMost("1", "RN 1-1") }, MOST);
  provjeri("izvor izvan IFB/IFZ → 400", r.s === 400, r.s);
  r = await h("POST", "/api/most/izlazni-racuni", { izvorKljuc: "2026/IFB/000300", sazetak: sazetak("d"), racun: racunMost("300/1/15", "RN 1-1", { datum: "" }) }, MOST);
  provjeri("račun bez datuma → 400", r.s === 400, r.s);

  console.log("\n— Pristup: samo direktor i glavni administrator");
  r = await h("GET", "/api/izlazni-racuni", undefined, W1);
  provjeri("nabava (i s modulom Direktorski pregled) → 403", r.s === 403, r.s);
  r = await h("GET", "/api/izlazni-racuni");
  provjeri("bez prijave → 401", r.s === 401, r.s);
  r = await h("GET", "/api/izlazni-racuni", undefined, DIR);
  const r1 = r.j?.racuni?.find((x) => x.id === id1);
  provjeri("direktor: 2 računa, RN iz napomene (ne iz stavke), osvježeni iznos", r.s === 200 && r.j.racuni.length === 2 && isti(r1?.rnovi, ["170-900"]) && r1?.iznosi?.neto === 1200, JSON.stringify(r.j?.racuni?.map((x) => [x.broj, x.rnovi, x.iznosi?.neto])));
  provjeri("zadani trošak sata 30 €/h", r.j?.postavke?.trosakSata === 30, JSON.stringify(r.j?.postavke));
  provjeri("sati p1: 13 h, kooperant 3 h × 10 € = 30 €", isti(r.j?.sati?.p1, { sati: 13, satiKooperanata: 3, trosakKooperanata: 30 }), JSON.stringify(r.j?.sati));
  provjeri("odgovor ne otkriva satnicu ni osobu", !JSON.stringify(r.j).includes("satnicaKooperant") && !JSON.stringify(r.j).includes("k1"));

  console.log("\n— Postavke i ručna dodjela");
  r = await h("PUT", "/api/izlazni-racuni/postavke", { trosakSata: 32.5 }, W1);
  provjeri("nabava ne mijenja trošak sata → 403", r.s === 403, r.s);
  r = await h("PUT", "/api/izlazni-racuni/postavke", { trosakSata: -1 }, ADM);
  provjeri("negativan trošak sata → 400", r.s === 400, r.s);
  r = await h("PUT", "/api/izlazni-racuni/postavke", { trosakSata: 32.5 }, ADM);
  provjeri("administrator sprema 32,5 €/h", r.s === 200 && r.j?.postavke?.trosakSata === 32.5, JSON.stringify(r.j));
  r = await h("PUT", `/api/izlazni-racuni/${id2}`, { projektId: "nema" }, DIR);
  provjeri("nepostojeći projekt → 400", r.s === 400, r.s);
  r = await h("PUT", `/api/izlazni-racuni/${id2}`, { projektId: "p1" }, DIR);
  provjeri("odobrenje ručno dodijeljeno projektu p1", r.s === 200 && r.j?.rucno?.projektId === "p1" && r.j?.rucno?.tko === "Test Direktor", JSON.stringify(r.j));
  r = await h("PUT", `/api/izlazni-racuni/${id1}`, { projektId: "" }, DIR);
  provjeri("\"nije projekt\" se pamti kao prazan projekt", r.j?.rucno?.projektId === "", JSON.stringify(r.j));
  r = await h("PUT", `/api/izlazni-racuni/${id1}`, { projektId: null }, DIR);
  provjeri("povratak na automatski (po RN-u)", r.s === 200 && r.j?.rucno === null, JSON.stringify(r.j));
  r = await h("PUT", "/api/izlazni-racuni/nepostojeci", { projektId: null }, DIR);
  provjeri("nepostojeći račun → 404", r.s === 404, r.s);
  r = await h("PUT", `/api/izlazni-racuni/${id1}`, { projektId: "p1" }, W1);
  provjeri("nabava ne dodjeljuje → 403", r.s === 403, r.s);
  r = await h("GET", "/api/izlazni-racuni", undefined, ADM);
  provjeri("stanje nakon izmjena", r.j?.postavke?.trosakSata === 32.5 && r.j?.racuni?.find((x) => x.id === id2)?.rucno?.projektId === "p1" && r.j?.racuni?.find((x) => x.id === id1)?.rucno === null, JSON.stringify(r.j?.racuni?.map((x) => x.rucno)));

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
