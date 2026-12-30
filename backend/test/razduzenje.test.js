// Test: razduženje materijala (razduzenje.js). Fakturirano po RN-u iz izlaznih računa, čišćenje ručnih ispravaka i redova, zatim API: samo
// direktor i glavni administrator, početno stanje, redoslijed mjeseci (prethodni mora biti zaključan), zaključani mjesec se ne mijenja,
// otključava se samo zadnji. Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3111); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const RZ = require("../razduzenje");
const PORT = Number(process.env.TEST_PORT_RZ || 3111);
const MOST_TOKEN = "test-most-token-0123456789abcdef";
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const isti = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log("— Fakturirano po RN-u");
const projekti = [{ id: "p1", sifra: "RN 170-900" }, { id: "p2", sifra: "RN 170-901" }];
const red = (datum, neto, napomena, rucno = null) => ({ datum, rucno, podaci: { iznosi: { neto }, napomene: [napomena] } });
const f = RZ.fakturiranoPoKodu([
  red("2026-12-01", 100, "RN 170-900"), red("2026-12-02", 50, "RN 60-900 RN 170-901"), red("2026-12-03", 20, "RN 60-900"),
  red("2026-12-04", 30, "bez RN", { projektId: "p1" }), red("2026-12-05", 40, "RN 170-900", { projektId: "" }), red("2026-12-06", 10, "nema"),
], projekti);
provjeri("RN iz zaglavlja, prvi u ERP-u, RN izvan ERP-a, ručna dodjela, \"nije projekt\"", isti(f, { "170-900": [{ datum: "2026-12-01", neto: 100 }, { datum: "2026-12-04", neto: 30 }], "170-901": [{ datum: "2026-12-02", neto: 50 }], "60-900": [{ datum: "2026-12-03", neto: 20 }] }), JSON.stringify(f));

console.log("\n— Čišćenje");
provjeri("ručne ispravke: udio 0–100, dodatak, nepoznati ključ odbačen", isti(RZ.ocistiRucno({ "170-900": { udio: 150, dodatak: "12.345" }, razlika: { udio: "" }, "x;drop": { udio: 5 }, "170-901": { udio: null } }), { "170-900": { udio: 100, dodatak: 12.35 } }));
const r = RZ.ocistiRedove([{ kljuc: "170-900", naziv: "T", A: 1.006, udio: 2, F: -1, Fp: null, zlo: "x" }, { kljuc: "<script>" }]);
provjeri("redovi: samo poznata polja, udio i F ograničeni", r.length === 1 && r[0].udio === 1 && r[0].F === 0 && r[0].Fp === null && !("zlo" in r[0]) && r[0].A === 1.01, JSON.stringify(r));

const seed = {
  zaposlenici: [zap("dir", "Direktor", "poz-direktor"), zap("adm", "Admin", "poz-administrator"), zap("w1", "Nabava", "poz-nab"), zap("k1", "Racunovodstvo", "poz-knj"), zap("k2", "Pregled", "poz-knj2")],
  pozicijeZaposlenika: [{ id: "poz-direktor", naziv: "Direktor", moduli: ["fakturiranje"] }, { id: "poz-administrator", naziv: "Glavni administrator", moduli: ["dashboard"] }, { id: "poz-nab", naziv: "Nabava", moduli: ["fakturiranje", "nabava"] },
    { id: "poz-knj", naziv: "Računovodstvo", moduli: ["fakturiranje"], karticeDozvole: { fakturiranje: { razduzenje: { pristup: true } } } },
    { id: "poz-knj2", naziv: "Pregled", moduli: ["fakturiranje"], karticeDozvole: { fakturiranje: { razduzenje: { pristup: true, izmjene: false } } } }],
  projekti,
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-rz-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN, SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); p.kill(); };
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
const sazetak = (s) => require("crypto").createHash("sha256").update(s).digest("hex");

(async () => {
  await new Promise((res) => setTimeout(res, 1500));
  const prijava = async (id, ip) => { const x = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${x.j?.token}` }; };
  const DIR = await prijava("dir", "198.51.100.181"), ADM = await prijava("adm", "198.51.100.182"), W1 = await prijava("w1", "198.51.100.183");
  const K1 = await prijava("k1", "198.51.100.184"), K2 = await prijava("k2", "198.51.100.185");
  await h("POST", "/api/most/izlazni-racuni", { izvorKljuc: "2026/IFB/000500", sazetak: sazetak("x"), racun: { broj: "500/1/15", datum: "2026-12-10", iznosi: { neto: 400 }, napomene: ["RN 170-900"] } }, { "X-Most-Token": MOST_TOKEN });

  console.log("\n— Pristup");
  let x = await h("GET", "/api/razduzenje", undefined, W1);
  provjeri("nabava (i s modulom Financije) → 403", x.s === 403, x.s);
  x = await h("GET", "/api/razduzenje", undefined, K1);
  provjeri("računovodstvo s uključenom karticom Razduženje → 200", x.s === 200, x.s);
  x = await h("PUT", "/api/razduzenje/pocetno", {}, K2);
  provjeri("kartica uključena bez izmjena → izmjena 403", x.s === 403, x.s);
  x = await h("GET", "/api/razduzenje");
  provjeri("bez prijave → 401", x.s === 401, x.s);
  x = await h("GET", "/api/razduzenje", undefined, DIR);
  provjeri("direktor: još nema početnog stanja; fakturirano iz izlaznih računa", x.s === 200 && x.j.pocetno === null && isti(x.j.fakturirano, { "170-900": [{ datum: "2026-12-10", neto: 400 }] }), JSON.stringify(x.j));

  console.log("\n— Redoslijed mjeseci");
  x = await h("PUT", "/api/razduzenje/mjesec/2026-12", { rucno: {} }, DIR);
  provjeri("bez početnog stanja nema ispravaka → 409", x.s === 409, x.s);
  x = await h("PUT", "/api/razduzenje/pocetno", { mjesec: "2026-13", stavke: [] }, DIR);
  provjeri("neispravan prvi mjesec → 400", x.s === 400, x.s);
  x = await h("PUT", "/api/razduzenje/pocetno", { mjesec: "2026-12", stavke: [{ kod: "RN 170-900", naziv: "TEST", iznos: 1000.004 }, { kod: "", naziv: "Razlika", iznos: 30 }], izvori: ["Nedovršena proizvodnja_30.09.2026.xlsx"] }, ADM);
  provjeri("administrator sprema početno stanje (RN bez \"RN \", iznosi na 2 decimale)", x.s === 200 && isti(x.j.pocetno.stavke, [{ kod: "170-900", naziv: "TEST", iznos: 1000 }, { kod: "", naziv: "Razlika", iznos: 30 }]), JSON.stringify(x.j));
  x = await h("PUT", "/api/razduzenje/mjesec/2026-11", { rucno: {} }, DIR);
  provjeri("mjesec prije početka → 400", x.s === 400, x.s);
  x = await h("PUT", "/api/razduzenje/mjesec/2027-01", { rucno: {} }, DIR);
  provjeri("siječanj prije zaključanog prosinca → 409", x.s === 409, x.s);
  x = await h("PUT", "/api/razduzenje/mjesec/2026-12", { rucno: { "170-900": { udio: 40, dodatak: 12.5 } } }, DIR);
  provjeri("ručne ispravke prosinca spremljene", x.s === 200 && isti(x.j.rucno, { "170-900": { udio: 40, dodatak: 12.5 } }), JSON.stringify(x.j));
  const redovi = [{ kljuc: "170-900", naziv: "TEST", otvoreno: 1000, materijal: 112.5, udio: 0.4, A: 45, B: 67.5, C: 400, zatvoreno: 667.5, F: 0.4, Fp: 0, razlog: "ručno" }, { kljuc: "razlika", otvoreno: 30, zatvoreno: 30 }];
  x = await h("POST", "/api/razduzenje/mjesec/2026-12/zakljuci", { rucno: { "170-900": { udio: 40, dodatak: 12.5 } }, redovi }, DIR);
  provjeri("prosinac zaključan; ukupno izračunato iz redova", x.s === 200 && isti(x.j.ukupno, { otvoreno: 1030, materijal: 112.5, A: 45, B: 67.5, C: 400, zatvoreno: 697.5 }), JSON.stringify(x.j));
  x = await h("PUT", "/api/razduzenje/mjesec/2026-12", { rucno: {} }, DIR);
  provjeri("zaključani mjesec se ne mijenja → 409", x.s === 409, x.s);
  x = await h("POST", "/api/razduzenje/mjesec/2026-12/zakljuci", { redovi }, DIR);
  provjeri("ponovno zaključavanje → 409", x.s === 409, x.s);
  x = await h("PUT", "/api/razduzenje/pocetno", { mjesec: "2026-12", stavke: [] }, DIR);
  provjeri("početno stanje nakon zaključavanja → 409", x.s === 409, x.s);
  x = await h("PUT", "/api/razduzenje/mjesec/2027-01", { rucno: {} }, DIR);
  provjeri("siječanj sada otvoren", x.s === 200, x.s);
  x = await h("POST", "/api/razduzenje/mjesec/2027-01/zakljuci", { redovi: [] }, DIR);
  x = await h("POST", "/api/razduzenje/mjesec/2026-12/otkljucaj", undefined, DIR);
  provjeri("otključati se može samo zadnji zaključani (prosinac ne) → 409", x.s === 409, x.s);
  x = await h("POST", "/api/razduzenje/mjesec/2027-01/otkljucaj", undefined, ADM);
  provjeri("siječanj otključan", x.s === 200, x.s);
  x = await h("POST", "/api/razduzenje/mjesec/2027-01/otkljucaj", undefined, ADM);
  provjeri("otključan mjesec se ne otključava ponovno → 409", x.s === 409, x.s);
  x = await h("GET", "/api/razduzenje", undefined, ADM);
  const pros = x.j?.mjeseci?.find((m) => m.mjesec === "2026-12"), sij = x.j?.mjeseci?.find((m) => m.mjesec === "2027-01");
  provjeri("stanje: prosinac zaključan s redovima, siječanj otvoren", pros?.zakljucano === true && pros.redovi.length === 2 && pros.zakljucao === "Test Direktor" && sij?.zakljucano === false && !!sij.otkljucano, JSON.stringify(x.j?.mjeseci));
  x = await h("POST", "/api/razduzenje/mjesec/2026-12/zakljuci", { redovi }, W1);
  provjeri("nabava ne zaključava → 403", x.s === 403, x.s);

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
