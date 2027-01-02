// API test: parametri lasera (ključ parametriLasera) — čitaju ih i mijenjaju kartice Ponude i Ponude - Laser, vrijednosti se provjeravaju.
// Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3109); izmišljeni podaci.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const PORT = Number(process.env.TEST_PORT_PLA || 3109);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });
const seed = {
  zaposlenici: [zap("w1", "Ponude", "poz-pon"), zap("w2", "Proizvodnja", "poz-pro"), zap("w3", "Laser", "poz-las")],
  pozicijeZaposlenika: [
    { id: "poz-pon", naziv: "Ponude", moduli: ["ponude"] },
    { id: "poz-pro", naziv: "Proizvodnja", moduli: ["proizvodnja"] },
    { id: "poz-las", naziv: "Laser", moduli: ["ponude"], karticeDozvole: { ponude: { ponude: { pristup: false } } } },
  ],
  cjenikRada: { rezanje: 30, bravarija: 35 },
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-pla-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: "", SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); p.kill(); };
const dnevnik = [];
p.stdout.on("data", (d) => dnevnik.push(String(d)));
p.stderr.on("data", (d) => dnevnik.push(String(d)));
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : JSON.stringify(tijelo) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    return { s: r.status, j };
  } catch (e) { return { s: "PREKID", j: null }; }
};
let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };

(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const PON = await prijava("w1", "198.51.100.161"), PRO = await prijava("w2", "198.51.100.162"), LAS = await prijava("w3", "198.51.100.163");

  console.log("\n— Parametri lasera");
  let r = await h("GET", "/api/data", undefined, PON);
  provjeri("prazni parametri lasera su objekt {}", r.s === 200 && r.j?.parametriLasera && !Array.isArray(r.j.parametriLasera) && Object.keys(r.j.parametriLasera).length === 0, JSON.stringify(r.j?.parametriLasera));
  const novi = { plocasti: { redovi: [{ grupa: "Grupa A", debljinaMM: 2, brzinaMmS: 50, probijanjeS: 1 }], pripremaMinPoPloci: 5, plocaDuzinaMM: 3000, plocaSirinaMM: 1500 }, cijevni: { redovi: [], pripremaMinPoSipki: 3, duljinaSipkeMM: 6000 } };
  r = await h("PUT", "/api/data/parametriLasera", novi, PON);
  provjeri("kartica Ponude sprema parametre", r.s === 200, `HTTP ${r.s} ${r.j?.error || ""}`);
  r = await h("GET", "/api/data/parametriLasera", undefined, LAS);
  provjeri("kartica Laser čita iste parametre", JSON.stringify(r.j) === JSON.stringify(novi), JSON.stringify(r.j));
  r = await h("PUT", "/api/data/parametriLasera", novi, LAS);
  provjeri("kartica Laser sprema parametre", r.s === 200, `HTTP ${r.s} ${r.j?.error || ""}`);
  const redak = novi.plocasti.redovi[0];
  for (const [opis, los] of [
    ["negativna brzina", { ...novi, plocasti: { ...novi.plocasti, redovi: [{ ...redak, brzinaMmS: -1 }] } }],
    ["tekst umjesto broja", { ...novi, plocasti: { ...novi.plocasti, redovi: [{ ...redak, debljinaMM: "2" }] } }],
    ["nepoznato polje retka", { ...novi, plocasti: { ...novi.plocasti, redovi: [{ ...redak, snaga: 3 }] } }],
    ["nepoznat laser", { ...novi, plazma: {} }],
    ["nepoznato polje lasera", { ...novi, cijevni: { ...novi.cijevni, x: 1 } }],
    ["negativna priprema", { ...novi, cijevni: { ...novi.cijevni, pripremaMinPoSipki: -2 } }],
    ["previše redaka", { ...novi, plocasti: { ...novi.plocasti, redovi: Array.from({ length: 301 }, () => redak) } }],
    ["grupa nije tekst", { ...novi, plocasti: { ...novi.plocasti, redovi: [{ ...redak, grupa: 5 }] } }],
    ["popis umjesto objekta", [novi]],
    ["ključ __proto__", JSON.parse("{\"__proto__\": {\"x\": 1}}")],
    ["ključ constructor", { constructor: { redovi: "x" } }],
  ]) {
    r = await h("PUT", "/api/data/parametriLasera", los, PON);
    provjeri(`odbijeno: ${opis}`, r.s === 400, `HTTP ${r.s}`);
  }
  r = await h("GET", "/api/data/parametriLasera", undefined, PON);
  provjeri("odbijena spremanja ne mijenjaju parametre", JSON.stringify(r.j) === JSON.stringify(novi), JSON.stringify(r.j));
  r = await h("PUT", "/api/data/parametriLasera", novi, PRO);
  provjeri("pozicija bez ponuda ne smije mijenjati", r.s === 403, `HTTP ${r.s}`);
  r = await h("GET", "/api/data/parametriLasera", undefined, PRO);
  provjeri("pozicija bez ponuda ne čita", r.s === 403, `HTTP ${r.s}`);

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
