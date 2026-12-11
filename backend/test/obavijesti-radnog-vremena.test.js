// API test: Obavijest o radnom vremenu (Proizvodnja) — PUT /api/obavijestiRadnogVremena/patch. Provjere zapisa (subota, razdoblje, obvezni radnici ili
// "obavezno za sve"), tko je izradio/izmijenio, brisanje, samo ciljano spremanje i ovlasti: izmjene po zadanom samo voditelj proizvodnje i uprava,
// radnici (pozicija Zaposlenik) obavijesti vide, a ne mijenjaju; izričita kvačica u Pozicijama ima prednost. PRAVI server.js s lažnim pg-om (port 3117).
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const PORT = Number(process.env.TEST_PORT_ORV || 3117);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });
const seed = {
  zaposlenici: [zap("v1", "Voditelj", "poz-vp"), zap("r1", "Radnik", "poz-zap"), zap("t1", "Tehnolog", "poz-teh"), zap("k1", "Kadrovska", "poz-kad"), zap("t2", "Tehnolog2", "poz-teh2")],
  pozicijeZaposlenika: [
    { id: "poz-vp", naziv: "Voditelj proizvodnje", moduli: ["proizvodnja"] },
    { id: "poz-zap", naziv: "Zaposlenik", moduli: ["proizvodnja"], karticeDozvole: { proizvodnja: { tablica: { izmjene: false } } } },
    { id: "poz-teh", naziv: "Tehnolog", moduli: ["proizvodnja"] },
    { id: "poz-teh2", naziv: "Tehnolog 2", moduli: ["proizvodnja"], karticeDozvole: { proizvodnja: { obavijesti: { pristup: true, izmjene: true } } } },
    { id: "poz-kad", naziv: "Kadrovska", moduli: ["zaposlenici"] },
  ],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-orv-"));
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
const RUTA = "/api/obavijestiRadnogVremena/patch";

(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const VP = await prijava("v1", "198.51.100.171"), RAD = await prijava("r1", "198.51.100.172"), TEH = await prijava("t1", "198.51.100.173"), KAD = await prijava("k1", "198.51.100.174"), TEH2 = await prijava("t2", "198.51.100.175");
  const dohvati = async (tko) => (await h("GET", "/api/data/obavijestiRadnogVremena", undefined, tko)).j;
  const subota = { id: "o1", vrsta: "subota", datum: "2026-10-03", zaposlenici: ["r1", "r1", "t1"], radnoVrijeme: " 07:00 – 13:00 ", napomena: "", izradioId: "lazno", izradeno: "1999-01-01" };

  let r = await h("PUT", RUTA, { upsert: [subota], remove: [] }, VP);
  provjeri("voditelj proizvodnje sprema radnu subotu", r.s === 200, `HTTP ${r.s} ${r.j?.error || ""}`);
  let o = (r.j?.obavijestiRadnogVremena || []).find((x) => x.id === "o1");
  provjeri("poslužitelj sam upisuje tko je i kad izradio (ne vjeruje pregledniku)", o?.izradioId === "v1" && o?.izradeno && o.izradeno !== "1999-01-01", JSON.stringify(o));
  provjeri("dvostruki radnik se sprema jednom, tekst se obrezuje", JSON.stringify(o?.zaposlenici) === '["r1","t1"]' && o?.radnoVrijeme === "07:00 – 13:00", JSON.stringify(o));

  r = await h("PUT", RUTA, { upsert: [{ ...subota, id: "o2", datum: "2026-10-02" }], remove: [] }, VP);
  provjeri("datum koji nije subota → 400 s porukom", r.s === 400 && /nije subota/.test(r.j?.error || ""), `HTTP ${r.s} ${r.j?.error}`);
  r = await h("PUT", RUTA, { upsert: [{ id: "o3", vrsta: "produzeno", od: "2026-10-12", do: "2026-10-09", obavezniSvi: true }], remove: [] }, VP);
  provjeri("razdoblje s krajem prije početka → 400", r.s === 400 && /prije datuma/.test(r.j?.error || ""), `HTTP ${r.s} ${r.j?.error}`);
  r = await h("PUT", RUTA, { upsert: [{ id: "o4", vrsta: "subota", datum: "2026-10-10", zaposlenici: [] }], remove: [] }, VP);
  provjeri("bez radnika i bez 'Obavezno za sve' → 400", r.s === 400 && /Obavezno za sve/.test(r.j?.error || ""), `HTTP ${r.s} ${r.j?.error}`);
  r = await h("PUT", RUTA, { upsert: [{ id: "o5", vrsta: "nesto", datum: "2026-10-10", obavezniSvi: true }], remove: [] }, VP);
  provjeri("nepoznata vrsta → 400", r.s === 400, `HTTP ${r.s}`);
  provjeri("odbijeni zahtjevi ništa ne spremaju", (await dohvati(VP))?.length === 1);

  r = await h("PUT", RUTA, { upsert: [{ id: "o6", vrsta: "produzeno", od: "2026-10-12", do: "2026-10-23", obavezniSvi: true, zaposlenici: ["r1"] }], remove: [] }, VP);
  o = (r.j?.obavijestiRadnogVremena || []).find((x) => x.id === "o6");
  provjeri("produženo radno vrijeme 'obavezno za sve' sprema se bez popisa imena", r.s === 200 && o?.obavezniSvi === true && o?.zaposlenici.length === 0 && o?.od === "2026-10-12" && o?.datum === "", JSON.stringify(o));

  r = await h("PUT", RUTA, { upsert: [{ ...subota, zaposlenici: ["r1"] }], remove: [] }, TEH2);
  o = (r.j?.obavijestiRadnogVremena || []).find((x) => x.id === "o1");
  provjeri("pozicija s izričitom kvačicom izmjena smije urediti; izrađivač ostaje, upisuje se tko je izmijenio", r.s === 200 && o?.izradioId === "v1" && o?.izmijenioId === "t2" && o?.izmijenjeno, `HTTP ${r.s} ${JSON.stringify(o)}`);

  r = await h("PUT", RUTA, { upsert: [{ ...subota, id: "o7" }], remove: [] }, RAD);
  provjeri("radnik (pozicija Zaposlenik) ne smije mijenjati → 403", r.s === 403, `HTTP ${r.s}`);
  r = await h("PUT", RUTA, { upsert: [{ ...subota, id: "o8" }], remove: [] }, TEH);
  provjeri("tehnolog bez izričite kvačice ne smije mijenjati → 403", r.s === 403, `HTTP ${r.s}`);
  r = await h("PUT", RUTA, { upsert: [{ ...subota, id: "o9" }], remove: [] }, KAD);
  provjeri("pozicija bez modula Proizvodnja → 403", r.s === 403, `HTTP ${r.s}`);
  provjeri("radnik obavijesti vidi (čitanje)", (await dohvati(RAD))?.length === 2);
  r = await h("GET", "/api/data/obavijestiRadnogVremena", undefined, KAD);
  provjeri("pozicija bez modula ih ne dobiva (403)", r.s === 403, `HTTP ${r.s}`);
  r = await h("GET", "/api/data", undefined, KAD);
  provjeri("…ni u skupnom učitavanju (prazan popis)", Array.isArray(r.j?.obavijestiRadnogVremena) && r.j.obavijestiRadnogVremena.length === 0, JSON.stringify(r.j?.obavijestiRadnogVremena));

  r = await h("PUT", "/api/data/obavijestiRadnogVremena", [], VP);
  provjeri("cijeli popis se ne smije spremiti (samo ciljano) → 400", r.s === 400, `HTTP ${r.s}`);
  provjeri("…i ništa nije obrisano", (await dohvati(VP))?.length === 2);

  r = await h("PUT", RUTA, { upsert: [], remove: ["o6"] }, VP);
  provjeri("brisanje obavijesti", r.s === 200 && (r.j?.obavijestiRadnogVremena || []).map((x) => x.id).join() === "o1", JSON.stringify(r.j?.obavijestiRadnogVremena?.map((x) => x.id)));
  r = await h("PUT", RUTA, { upsert: [], remove: ["o1"] }, RAD);
  provjeri("radnik ne može brisati → 403", r.s === 403 && (await dohvati(VP))?.length === 1, `HTTP ${r.s}`);

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})();
