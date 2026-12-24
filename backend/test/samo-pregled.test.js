// Test: pozicija "samo pregled" (Prokurist). Vidi sve kao direktor, a SVAKA ruta koja mijenja podatke mora vratiti 403 — popis ruta čita se iz koda,
// pa nova ruta ne može ostati bez provjere. Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3132); podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const PORT = Number(process.env.TEST_PORT_SP || 3132);
const B = path.join(__dirname, "..");
const hash = require("bcryptjs").hashSync("Test-lozinka-1!", 4);
const zap = (id, pozicijaId) => ({ id, ime: "Test", prezime: id, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });
const SVI = ["dashboard", "skladiste", "nabava", "proizvodnja", "projekti", "fakturiranje", "partneri", "zaposlenici", "ponude", "otpremnice", "kontrola", "transporti", "evidencijasati", "direktor"];
let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-sp-"));
const seed = path.join(mapa, "seed.json");
fs.writeFileSync(seed, JSON.stringify({
  zaposlenici: [zap("pro", "poz-prokurist"), zap("adm", "poz-administrator"), zap("w", "poz-w")],
  pozicijeZaposlenika: [{ id: "poz-prokurist", naziv: "Prokurist", samoPregled: true, moduli: SVI }, { id: "poz-administrator", naziv: "Direktor i glavni administrator", moduli: SVI }, { id: "poz-w", naziv: "Tehnolog", moduli: ["projekti"] }],
  projekti: [{ id: "p1", sifra: "RN 170-900", naziv: "TEST", status: "U izradi", zadaci: [] }], kupci: [{ id: "k1", naziv: "TEST kupac" }],
  slobodniZadaci: [{ id: "z1", naziv: "TEST", dodijeljenoId: "w", kreiraoId: "w" }], prijedlozi: [{ id: "pr1", kreiraoId: "w", status: "Novo", tekst: "TEST", datum: "2026-12-01T00:00:00Z" }],
}));
const srv = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(B, "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", SEED_FILE: seed }, cwd: mapa });
const dnevnik = []; srv.stdout.on("data", (d) => dnevnik.push(String(d))); srv.stderr.on("data", (d) => dnevnik.push(String(d)));
const kraj = (kod) => { srv.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); srv.kill(); };
const h = async (m, r, t, z = {}) => { try { const o = await fetch(`http://127.0.0.1:${PORT}${r}`, { method: m, headers: { ...(t !== undefined ? { "Content-Type": "application/json" } : {}), ...z }, body: t === undefined ? undefined : JSON.stringify(t) }); return { s: o.status, j: await o.json().catch(() => null) }; } catch { return { s: "PREKID", j: null }; } };
// Sve rute koje nešto mijenjaju, osim mosta, kioska, prijave i javnih veza (token u adresi) — te nemaju prijavljenog korisnika.
const rute = fs.readdirSync(B).filter((x) => x.endsWith(".js")).flatMap((x) => [...fs.readFileSync(path.join(B, x), "utf8").matchAll(/app\.(put|post|delete|patch)\(\s*["'`]([^"'`]+)["'`]\s*,\s*([A-Za-z.]+)/g)].map((m) => ({ m: m[1].toUpperCase(), r: m[2], prvi: m[3] })))
  .filter((x) => !/^\/api\/(most|auth)\/|\/veza\/:token|^\/api\/kiosk\/(scan|potrosni|odrzavanje)/.test(x.r));
const DOPUSTENE = ["PUT /api/obavijesti/potvrdi", "PUT /api/prijedlozi/patch", "POST /api/aktivnost/ping"];

(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => ({ Authorization: `Bearer ${(await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip })).j?.token}` });
  const PRO = await prijava("pro", "198.51.100.191"), ADM = await prijava("adm", "198.51.100.192"), W = await prijava("w", "198.51.100.193");
  console.log("— Prokurist vidi sve");
  let r = await h("GET", "/api/data", undefined, PRO);
  provjeri("učitava podatke, i tuđe zadatke i prijedloge", r.s === 200 && r.j.kupci?.length === 1 && r.j.slobodniZadaci?.length === 1 && r.j.prijedlozi?.length === 1, r.s);
  for (const ruta of ["/api/kpi", "/api/izlazni-racuni", "/api/razduzenje", "/api/ulazni-racuni"]) { r = await h("GET", ruta, undefined, PRO); provjeri(`GET ${ruta}`, r.s === 200, r.s); }
  r = await h("GET", "/api/kpi", undefined, W); provjeri("  drugi i dalje ne vide KPI → 403", r.s === 403, r.s);
  console.log(`\n— Nijedna od ${rute.length} ruta za izmjene nije dostupna prokuristu`);
  provjeri("popis ruta je pročitan iz koda", rute.length > 80, rute.length);
  const prosle = [];
  for (const x of rute) {
    const put = x.r.replace(/:key/g, "projekti").replace(/:[A-Za-z]+/g, "p1");
    if (DOPUSTENE.includes(`${x.m} ${put}`)) continue;
    const o = await h(x.m, put, {}, PRO);
    if (o.s !== 403 || !/samo pregled/.test(o.j?.error || "")) prosle.push(`${x.m} ${x.r} → ${o.s} (${x.prvi})`);
  }
  provjeri("sve vraćaju 403 „samo pregled”", prosle.length === 0, "\n     " + prosle.join("\n     "));
  r = await h("PUT", "/api/data/projekti/", { value: [] }, PRO); provjeri("kosa crta na kraju adrese ne zaobilazi provjeru", r.s === 403, r.s);
  console.log("\n— Što smije");
  r = await h("PUT", "/api/obavijesti/potvrdi", { stavke: [] }, PRO); provjeri("potvrda obavijesti", r.s === 200, r.s);
  r = await h("PUT", "/api/prijedlozi/patch", { upsert: [{ id: "pr2", tekst: "TEST moj" }] }, PRO); provjeri("vlastiti prijedlog", r.s === 200, `${r.s} ${JSON.stringify(r.j)}`);
  r = await h("PUT", "/api/prijedlozi/patch", { upsert: [{ id: "pr1", status: "Odbijeno", odgovor: "x" }] }, PRO); provjeri("  tuđi prijedlog ne može riješiti", r.s === 403, r.s);
  console.log("\n— Ostali nisu pogođeni");
  r = await h("PUT", "/api/kpi/ciljevi", { ciljevi: { rokovi: 80 } }, ADM); provjeri("administrator i dalje mijenja", r.s === 200, r.s);
  r = await h("PUT", "/api/data/kupci", [{ id: "k1", naziv: "TEST 2" }], ADM); provjeri("administrator sprema popis", r.s === 200, `${r.s} ${JSON.stringify(r.j)}`);
  console.log(`\nUkupno: ${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-1200));
  kraj(lose ? 1 : 0);
})();
