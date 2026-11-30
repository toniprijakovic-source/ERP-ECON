// API test: zaseban cjenik rada za ponude za laser (ključ cjenikLasera) — čita ga i mijenja kartica Ponude - Laser, vrijednosti se provjeravaju,
// a cjenik rada običnih ponuda (cjenikRada) ostaje netaknut. Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3108); izmišljeni podaci.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const PORT = Number(process.env.TEST_PORT_CJL || 3108);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });
const seed = {
  zaposlenici: [zap("w1", "Ponude", "poz-pon"), zap("w2", "Proizvodnja", "poz-pro")],
  pozicijeZaposlenika: [
    { id: "poz-pon", naziv: "Ponude", moduli: ["ponude"] },
    { id: "poz-pro", naziv: "Proizvodnja", moduli: ["proizvodnja"] },
  ],
  cjenikRada: { rezanje: 30, bravarija: 35 },
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-cjl-"));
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
  const PON = await prijava("w1", "198.51.100.151"), PRO = await prijava("w2", "198.51.100.152");

  console.log("\n— Cjenik rada za laser");
  let r = await h("GET", "/api/data", undefined, PON);
  provjeri("prazan cjenik lasera je objekt {}", r.s === 200 && r.j?.cjenikLasera && !Array.isArray(r.j.cjenikLasera) && Object.keys(r.j.cjenikLasera).length === 0, JSON.stringify(r.j?.cjenikLasera));
  const novi = { plocastiEurH: 160, pripremaPlocastiEurH: 45, cijevniEurH: 260, pripremaCijevniEurH: 150, savijanjeEurH: 42, dodatakPct: 12.5 };
  r = await h("PUT", "/api/data/cjenikLasera", novi, PON);
  provjeri("kartica Laser sprema cjenik", r.s === 200, `HTTP ${r.s} ${r.j?.error || ""}`);
  r = await h("GET", "/api/data/cjenikLasera", undefined, PON);
  provjeri("spremljeni cjenik se čita", JSON.stringify(r.j) === JSON.stringify(novi), JSON.stringify(r.j));
  r = await h("GET", "/api/data/cjenikRada", undefined, PON);
  provjeri("cjenik običnih ponuda netaknut", JSON.stringify(r.j) === JSON.stringify(seed.cjenikRada), JSON.stringify(r.j));
  for (const [opis, los] of [["negativna satnica", { ...novi, cijevniEurH: -5 }], ["tekst umjesto broja", { ...novi, plocastiEurH: "150" }], ["dodatak iznad 100 %", { ...novi, dodatakPct: 150 }], ["nepoznato polje", { ...novi, rezanje: 30 }], ["popis umjesto objekta", [novi]]]) {
    r = await h("PUT", "/api/data/cjenikLasera", los, PON);
    provjeri(`odbijeno: ${opis}`, r.s === 400, `HTTP ${r.s}`);
  }
  r = await h("GET", "/api/data/cjenikLasera", undefined, PON);
  provjeri("odbijena spremanja ne mijenjaju cjenik", JSON.stringify(r.j) === JSON.stringify(novi), JSON.stringify(r.j));
  r = await h("PUT", "/api/data/cjenikLasera", novi, PRO);
  provjeri("pozicija bez ponuda ne smije mijenjati", r.s === 403, `HTTP ${r.s}`);
  r = await h("GET", "/api/data/cjenikLasera", undefined, PRO);
  provjeri("pozicija bez ponuda ne čita", r.s === 403, `HTTP ${r.s}`);

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
