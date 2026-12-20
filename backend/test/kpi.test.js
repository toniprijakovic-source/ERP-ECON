// Test: KPI (kpi.js). Sati po projektu s prvim upisom, čišćenje ciljeva, zatim API: pristup SAMO direktoru i glavnom administratoru.
// Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3131); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const K = require("../kpi");
const PORT = Number(process.env.TEST_PORT_KPI || 3131);
const hash = require("bcryptjs").hashSync("Test-lozinka-1!", 4);
const zap = (id, pozicijaId) => ({ id, ime: "Test", prezime: id, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });
let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };

const nalozi = [{ id: "n1", projektId: "p1" }, { id: "n2", projektId: "" }];
const sati = [{ radniNalogId: "n1", sati: 4, datum: "2026-11-05" }, { radniNalogId: "n1", sati: 3.5, datum: "2026-11-02" }, { radniNalogId: "stalni", projektId: "p1", sati: 1, datum: "2026-11-09" }, { radniNalogId: "n2", projektId: "p1", sati: 9, datum: "2026-10-01" }, { radniNalogId: "n1", sati: 0, datum: "2026-10-01" }];
const s = K.satiProjekata({ sati, nalozi });
console.log("— Pravila");
provjeri("sati po projektu i prvi upis (stalni posao s projektom ulazi)", JSON.stringify(s) === JSON.stringify({ p1: { sati: 8.5, naNalozima: 7.5, prvi: "2026-11-02" } }), JSON.stringify(s));
const odbija = (u) => { try { K.ocistiCiljeve(u); return false; } catch (e) { return e.httpStatus === 400; } };
provjeri("cilj: broj prolazi, nula je dopuštena", JSON.stringify(K.ocistiCiljeve({ rokovi: 85.555, reklamacije: 0 })) === JSON.stringify({ rokovi: 85.56, reklamacije: 0 }));
provjeri("cilj: nepoznat ključ, tekst, prazno i negativno se odbija", odbija({ x: 1 }) && odbija({ rokovi: "85" }) && odbija({ rokovi: null }) && odbija({ rokovi: -1 }) && odbija([]) && odbija(undefined));

const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-kpi-"));
const seed = path.join(mapa, "seed.json");
fs.writeFileSync(seed, JSON.stringify({
  zaposlenici: [zap("dir", "poz-direktor"), zap("adm", "poz-administrator"), zap("vod", "poz-vod")],
  pozicijeZaposlenika: [{ id: "poz-direktor", naziv: "Direktor", moduli: ["direktor"] }, { id: "poz-administrator", naziv: "Glavni administrator", moduli: ["dashboard", "kontrola"] }, { id: "poz-vod", naziv: "Voditelj", moduli: ["direktor", "projekti", "kontrola"] }],
  projekti: [{ id: "p1", sifra: "RN 170-900", naziv: "TEST", status: "U izradi" }], radniNalozi: nalozi, satiPoNalogu: sati,
}));
const srv = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", SEED_FILE: seed }, cwd: mapa });
const dnevnik = []; srv.stdout.on("data", (d) => dnevnik.push(String(d))); srv.stderr.on("data", (d) => dnevnik.push(String(d)));
const kraj = (kod) => { srv.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); srv.kill(); };
const h = async (m, r, t, z = {}) => { try { const o = await fetch(`http://127.0.0.1:${PORT}${r}`, { method: m, headers: { ...(t !== undefined ? { "Content-Type": "application/json" } : {}), ...z }, body: t === undefined ? undefined : JSON.stringify(t) }); return { s: o.status, j: await o.json().catch(() => null) }; } catch { return { s: "PREKID", j: null }; } };

(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => ({ Authorization: `Bearer ${(await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip })).j?.token}` });
  const DIR = await prijava("dir", "198.51.100.181"), ADM = await prijava("adm", "198.51.100.182"), VOD = await prijava("vod", "198.51.100.183");
  console.log("\n— Pristup");
  let r = await h("GET", "/api/kpi"); provjeri("bez prijave → 401", r.s === 401, r.s);
  r = await h("GET", "/api/kpi", undefined, VOD); provjeri("voditelj s modulom Pregled poslovanja → 403", r.s === 403, r.s);
  r = await h("PUT", "/api/kpi/ciljevi", { ciljevi: { rokovi: 10 } }, VOD); provjeri("voditelj ne mijenja ciljeve → 403", r.s === 403, r.s);
  r = await h("GET", "/api/kpi", undefined, DIR); provjeri("direktor čita; ciljevi prazni, sati po projektu", r.s === 200 && JSON.stringify(r.j.ciljevi) === "{}" && r.j.sati.p1.sati === 8.5, JSON.stringify(r.j));
  console.log("\n— Ciljevi i reklamacije");
  r = await h("PUT", "/api/kpi/ciljevi", { ciljevi: { fakturirano: 100000, rokovi: 85 } }, ADM); provjeri("administrator sprema ciljeve", r.s === 200 && r.j.ciljevi.fakturirano === 100000, JSON.stringify(r.j));
  r = await h("PUT", "/api/kpi/ciljevi", { ciljevi: { rokovi: 90 } }, DIR); provjeri("izmjena jednog cilja ne briše ostale", r.j?.ciljevi?.rokovi === 90 && r.j.ciljevi.fakturirano === 100000, JSON.stringify(r.j));
  r = await h("PUT", "/api/kpi/ciljevi", { ciljevi: { rokovi: "x" } }, ADM); provjeri("neispravan cilj → 400", r.s === 400, r.s);
  const ns = (izvor) => h("POST", "/api/nesukladnosti", { podaci: { datum: "2026-11-10", izvor, opis: "TEST", projektId: "p1" } }, ADM);
  const a = await ns("reklamacija kupca"), b = await ns("radni proces");
  r = await h("GET", "/api/kpi", undefined, ADM); provjeri("vraća samo reklamacije kupaca", r.j?.nesukladnosti?.length === 1 && r.j.nesukladnosti[0].datum === "2026-11-10" && r.j.nesukladnosti[0].projektId === "p1", `${a.s}/${b.s} ${JSON.stringify(a.j).slice(0, 150)} ${JSON.stringify(r.j?.nesukladnosti)}`);
  console.log(`\nUkupno: ${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-1500));
  kraj(lose ? 1 : 0);
})();
