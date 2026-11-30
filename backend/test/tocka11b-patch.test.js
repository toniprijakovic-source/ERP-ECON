// API test: kapaciteti strojeva, katalog profila, dodaci na plaću i godišnji odmor spremaju se ciljano (PUT /api/<ključ>/patch) — prozor
// otvoren odavno ne vraća tuđe izmjene. Kapacitet je jedan po stroju i danu, dodatak na plaću jedan po zaposleniku i mjesecu (drugi prozor
// ne stvara duplikat niti briše tuđe iznose). Godišnji odmor: samo promijenjena polja. Pokretanje: `npm test` u mapi backend. PRAVI server.js
// s lažnim pg-om (port 3106); izmišljeni podaci.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const PORT = Number(process.env.TEST_PORT_T11B || 3106);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });
const seed = {
  zaposlenici: [zap("w1", "Proizvodnja", "poz-pro"), zap("w2", "Kadrovska", "poz-kad"), zap("w3", "Skladiste", "poz-skl")],
  pozicijeZaposlenika: [
    { id: "poz-pro", naziv: "Proizvodnja", moduli: ["proizvodnja"] },
    { id: "poz-kad", naziv: "Kadrovska", moduli: ["zaposlenici"] },
    { id: "poz-skl", naziv: "Skladište", moduli: ["skladiste"] },
  ],
  kapacitetiDana: [{ id: "k1", stroj: "laser", datum: "2026-12-01", sati: 8 }],
  katalogProfila: [{ id: "c1", tip: "HEA", broj: 1, oznaka: "HEA 100", jedinica: "kg/m", vrijednost: 16.7 }],
  doplaciPlaca: [{ id: "d1", zaposlenikId: "x1", mjesec: "2026-11", stimulacija: 100, kredit: 0, ustegPrehrane: 0, prikazPrekovremenihSati: "" }],
  godisnjiOdmor: { godine: { "2026": { osnovniDani: 20, evidencijaOd: "2026-01-01", zaposlenici: { x1: { preneseno: 3 }, x2: { preneseno: 1 } } } } },
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-t11b-"));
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
  const PRO = await prijava("w1", "198.51.100.131"), KAD = await prijava("w2", "198.51.100.132"), SKL = await prijava("w3", "198.51.100.133");
  const dohvati = async (kljuc, tko) => (await h("GET", `/api/data/${kljuc}`, undefined, tko)).j;

  console.log("\n— Kapaciteti strojeva");
  let r = await h("PUT", "/api/kapacitetiDana/patch", { upsert: [{ id: "k2", stroj: "laser", datum: "2026-12-02", sati: 6 }], remove: [] }, PRO);
  provjeri("novi dan se dodaje", r.s === 200 && r.j?.kapacitetiDana?.length === 2, `HTTP ${r.s} ${r.j?.error || ""}`);
  // drugi prozor nije vidio k1 i upisuje isti stroj i dan → zamjenjuje k1 (bez duplikata)
  r = await h("PUT", "/api/kapacitetiDana/patch", { upsert: [{ id: "k9", stroj: "laser", datum: "2026-12-01", sati: 4 }], remove: [] }, PRO);
  let kap = await dohvati("kapacitetiDana", PRO);
  provjeri("isti stroj i dan iz starog prozora → jedan zapis, nova vrijednost", kap.filter((k) => k.datum === "2026-12-01").length === 1 && kap.find((k) => k.datum === "2026-12-01").sati === 4 && kap.find((k) => k.datum === "2026-12-01").id === "k1", JSON.stringify(kap));
  // aplikacija zamjenjuje dan: briše stari zapis i dodaje novi u istom zahtjevu
  r = await h("PUT", "/api/kapacitetiDana/patch", { upsert: [{ id: "k3", stroj: "laser", datum: "2026-12-02", sati: 7 }], remove: ["k2"] }, PRO);
  kap = await dohvati("kapacitetiDana", PRO);
  provjeri("zamjena dana (remove + upsert) ostavlja novi zapis", kap.filter((k) => k.datum === "2026-12-02").map((k) => `${k.id}:${k.sati}`).join(",") === "k3:7", JSON.stringify(kap));

  console.log("\n— Katalog profila");
  r = await h("PUT", "/api/katalogProfila/patch", { upsert: [{ id: "c2", tip: "HEA", broj: 2, oznaka: "HEA 120", jedinica: "kg/m", vrijednost: 19.9 }], remove: [] }, SKL);
  r = await h("PUT", "/api/katalogProfila/patch", { upsert: [{ id: "c1", tip: "HEA", broj: 1, oznaka: "HEA 100", jedinica: "kg/m", vrijednost: 16.8 }], remove: [] }, SKL);
  const kat = await dohvati("katalogProfila", SKL);
  provjeri("izmjena jednog profila ne briše tuđi novi profil", kat.length === 2 && kat.find((k) => k.id === "c1").vrijednost === 16.8, JSON.stringify(kat));
  r = await h("PUT", "/api/katalogProfila/patch", { upsert: [], remove: ["c1"] }, PRO);
  provjeri("pozicija bez kataloga → 403", r.s === 403, `HTTP ${r.s}`);

  console.log("\n— Dodaci na plaću");
  // drugi prozor nije vidio d1 (stimulacija 100) i upisuje kredit za istog zaposlenika i mjesec
  r = await h("PUT", "/api/doplaciPlaca/patch", { upsert: [{ id: "d9", zaposlenikId: "x1", mjesec: "2026-11", stimulacija: 0, kredit: 50, ustegPrehrane: 0, prikazPrekovremenihSati: "" }], remove: [] }, KAD);
  let dop = await dohvati("doplaciPlaca", KAD);
  provjeri("isti zaposlenik i mjesec → jedan zapis, stimulacija ostaje, kredit dodan", r.s === 200 && dop.length === 1 && dop[0].id === "d1" && dop[0].stimulacija === 100 && dop[0].kredit === 50, JSON.stringify(dop));
  r = await h("PUT", "/api/doplaciPlaca/patch", { upsert: [{ ...dop[0], stimulacija: 0 }], remove: [] }, KAD);
  dop = await dohvati("doplaciPlaca", KAD);
  provjeri("izmjena postojećeg zapisa smije postaviti nulu", dop[0].stimulacija === 0 && dop[0].kredit === 50, JSON.stringify(dop));
  r = await h("PUT", "/api/doplaciPlaca/patch", { upsert: [{ id: "d2", zaposlenikId: "x2", mjesec: "2026-11", kredit: 10 }], remove: [] }, PRO);
  provjeri("pozicija bez obračuna plaća → 403", r.s === 403, `HTTP ${r.s}`);

  console.log("\n— Godišnji odmor");
  r = await h("PUT", "/api/godisnjiOdmor/patch", { promjene: [{ put: ["godine", "2026", "zaposlenici", "x1"], vrijednost: { preneseno: 3, zamjene: [{ datum: "2026-11-20", sati: 8 }] } }] }, KAD);
  provjeri("zamjena za jednog zaposlenika se sprema", r.s === 200 && r.j?.godisnjiOdmor?.godine?.["2026"]?.zaposlenici?.x1?.zamjene?.length === 1, `HTTP ${r.s} ${r.j?.error || ""}`);
  // drugi prozor (nije vidio zamjenu) mijenja osnovne dane i x2 → zamjena za x1 ostaje
  r = await h("PUT", "/api/godisnjiOdmor/patch", { promjene: [{ put: ["godine", "2026", "osnovniDani"], vrijednost: 21 }, { put: ["godine", "2026", "zaposlenici", "x2"], vrijednost: { preneseno: 2 } }] }, KAD);
  let go = await dohvati("godisnjiOdmor", KAD);
  const g26 = go?.godine?.["2026"] || {};
  provjeri("tuđa izmjena ostaje (zamjena x1), nove vrijednosti upisane", g26.osnovniDani === 21 && g26.zaposlenici?.x2?.preneseno === 2 && g26.zaposlenici?.x1?.zamjene?.length === 1 && g26.evidencijaOd === "2026-01-01", JSON.stringify(go));
  r = await h("PUT", "/api/godisnjiOdmor/patch", { promjene: [{ put: ["godine", "2027", "osnovniDani"], vrijednost: 20 }, { put: ["godine", "2026", "zaposlenici", "x2"], vrijednost: null }] }, KAD);
  go = await dohvati("godisnjiOdmor", KAD);
  provjeri("nova godina se stvara, null briše zapis zaposlenika", go.godine["2027"]?.osnovniDani === 20 && !go.godine["2026"].zaposlenici.x2 && !!go.godine["2026"].zaposlenici.x1, JSON.stringify(go));
  r = await h("PUT", "/api/godisnjiOdmor/patch", { promjene: [{ put: ["godine", "2026"], vrijednost: {} }] }, KAD);
  provjeri("putanja izvan dopuštenih (cijela godina) → 400", r.s === 400, `HTTP ${r.s}`);
  r = await h("PUT", "/api/godisnjiOdmor/patch", { promjene: [{ put: ["__proto__"], vrijednost: { x: 1 } }] }, KAD);
  provjeri("__proto__ u putanji → 400", r.s === 400, `HTTP ${r.s}`);
  r = await h("PUT", "/api/godisnjiOdmor/patch", { promjene: [{ put: ["godine", "2026", "osnovniDani"], vrijednost: 1 }] }, SKL);
  provjeri("pozicija bez godišnjeg → 403", r.s === 403, `HTTP ${r.s}`);
  provjeri("odbijene promjene nisu zapisane", (await dohvati("godisnjiOdmor", KAD)).godine["2026"].osnovniDani === 21);

  console.log(`\nRezultat: ${ok} prošlo, ${lose} palo.`);
  if (lose) console.log("\nZapisnik poslužitelja:\n" + dnevnik.join("").slice(-1500));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
