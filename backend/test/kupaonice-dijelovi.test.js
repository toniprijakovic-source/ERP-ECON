// API test: gotovost dijelova kupaonica (kupaonice-dijelovi.js) — skeniranje naljepnica (pod, MK-1…MK-n, krov), dvostruko skeniranje,
// automatsko "spremno za otpremu", poništenje, krov isporučen, ovlasti i zaštita kvačice od starog prozora (server.js patch rute).
// PRAVI server.js s lažnim pg-om (port 3131); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const PORT = Number(process.env.TEST_PORT_DIJELOVI || 3131);
const TAJNA = "test-tajna-samo-za-lokalni-test-0123456789";
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, ime, prezime, pozicijaId) => ({ id, ime, prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });

const seed = {
  zaposlenici: [zap("v1", "Vera", "Voditelj", "poz-projekti"), zap("b1", "Bruno", "Presa", "poz-presa"), zap("c1", "Cvita", "Citac", "poz-citac"), zap("i1", "Iva", "Isporuke", "poz-isporuke"), zap("s1", "Sanja", "Sef", "poz-sef"), { ...zap("n1", "Neva", "Neaktivna", "poz-presa"), status: "Neaktivan" }, { ...zap("o1", "Oto", "Operater", "poz-presa"), rfidKod: "0011223344" }, { ...zap("st1", "Stanica", "Probna", "poz-stanica"), status: "Stanica" }, { ...zap("st2", "Stanica", "Sef", "poz-sef"), status: "Stanica" }],
  pozicijeZaposlenika: [
    { id: "poz-projekti", naziv: "Projekti", moduli: ["dashboard", "projekti"] },
    { id: "poz-presa", naziv: "Preša", moduli: ["dashboard", "proizvodnja"], karticeDozvole: { proizvodnja: { isporuke: { pristup: false, izmjene: false } } } },
    { id: "poz-citac", naziv: "Samo čita", moduli: ["dashboard", "proizvodnja"], karticeDozvole: { proizvodnja: { savijanje: { pristup: true, izmjene: false }, isporuke: { pristup: true, izmjene: false } } } },
    { id: "poz-sef", naziv: "Šef preše", moduli: ["dashboard", "proizvodnja", "zaposlenici"] },
    { id: "poz-stanica", naziv: "Stanica", moduli: ["proizvodnja"], karticeDozvole: { proizvodnja: { tablica: { pristup: false, izmjene: false }, gantogram: { pristup: false, izmjene: false }, rezanje: { pristup: false, izmjene: false }, isporuke: { pristup: false, izmjene: false }, obavijesti: { pristup: false, izmjene: false }, savijanje: { pristup: true, izmjene: true } } } },
    { id: "poz-isporuke", naziv: "Isporuke", moduli: ["dashboard", "proizvodnja"], karticeDozvole: { proizvodnja: { savijanje: { pristup: false, izmjene: false }, isporuke: { pristup: true, izmjene: true } } } },
  ],
  projekti: [{
    id: "p1", sifra: "RN 199-01", naziv: "Kupaonice test (500-99)", status: "U izradi", koristiNormativ: true,
    stavkePod: [{ id: "pod1", oznaka: "A", komada: 2 }], stavkeKomplet: [{ id: "k1", oznaka: "A", komada: 1 }, { id: "k2", oznaka: "B", komada: 1, brojStranica: 5 }],
    proizvodniBrojevi: [{ id: "pb1", broj: "101", podId: "pod1", stranicaId: "k1" }, { id: "pb2", broj: "102", podId: "pod1", stranicaId: "k2" }],
    isporuke: [
      { id: "i1", grupa: "stavkePod", stavkaId: "pod1", komada: 1, proizvodniBrojId: "pb1", datum: "2099-01-10", isporuceno: false },
      { id: "i2", grupa: "stavkeKomplet", stavkaId: "k1", komada: 1, proizvodniBrojId: "pb1", datum: "2099-01-10", isporuceno: false },
      { id: "i3", grupa: "stavkePod", stavkaId: "pod1", komada: 1, proizvodniBrojId: "pb2", datum: "2099-01-11", isporuceno: false },
      { id: "i4", grupa: "stavkeKomplet", stavkaId: "k2", komada: 1, proizvodniBrojId: "pb2", datum: "2099-01-11", isporuceno: false },
    ],
  }, { id: "p2", sifra: "RN 60-01", naziv: "Ograda", status: "U izradi", isporuke: [] }],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-dijelovi-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: TAJNA, DATABASE_URL: "fake://lokalno", MOST_TOKEN: "test-most-token-samo-za-lokalni-test-0123", SEED_FILE: seedPutanja }, cwd: mapa });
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
let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const pauza = (ms) => new Promise((r) => setTimeout(r, ms));
const kratko = (r) => `${r.s} ${JSON.stringify(r.j)?.slice(0, 300)}`;
let br = 0;
const zapis = (pbId, dio, dodatno = {}) => ({ zahtjevId: `z-${++br}`, projektId: "p1", pbId, dio, vrsta: "gotovo", operaterId: "o1", izvor: "sken", ...dodatno });
const isporuka = async (V, id) => ((await h("GET", "/api/data/projekti", undefined, V)).j || []).find((x) => x.id === "p1").isporuke.find((i) => i.id === id);

(async () => {
  await pauza(1800);
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const V = await prijava("v1", "198.51.100.181"), B = await prijava("b1", "198.51.100.182"), C = await prijava("c1", "198.51.100.183"), I = await prijava("i1", "198.51.100.184"), S = await prijava("s1", "198.51.100.185");
  let r;

  console.log("— ovlasti");
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [zapis("pb1", "pod")] });
  provjeri("bez prijave → 401", r.s === 401, kratko(r));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [zapis("pb1", "pod")] }, C);
  provjeri("samo čita → 403", r.s === 403, kratko(r));
  r = await h("GET", "/api/kupaonice/dijelovi?projekti=p1", undefined, C);
  provjeri("samo čita smije čitati", r.s === 200 && Array.isArray(r.j?.zapisi), kratko(r));

  console.log("— skeniranje");
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [zapis("pb1", "s5")] }, B);
  provjeri("MK-5 za tip s 4 stranice → 400", r.s === 400 && /4 stranica/.test(r.j?.error), kratko(r));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [zapis("pbX", "pod")] }, B);
  provjeri("nepostojeći PB → 400", r.s === 400, kratko(r));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [{ ...zapis("pb1", "pod"), projektId: "p2" }] }, B);
  provjeri("projekt koji nije kupaonica → 400", r.s === 400, kratko(r));
  const prvi = zapis("pb1", "pod");
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [prvi] }, B);
  provjeri("preša skenira POD → spremno", r.s === 200 && r.j.novih === 1 && r.j.upisani?.[0]?.dio === "pod" && r.j.upisani[0].id && r.j.promjene.length === 1 && r.j.projekti, kratko(r));
  let i1 = await isporuka(V, "i1");
  provjeri("pod: isporuceno + tko (operater s kartice) + izvor sken", i1.isporuceno === true && i1.spremnoTko === "Oto Operater" && i1.spremnoIzvor === "sken", JSON.stringify(i1));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [prvi] }, B);
  provjeri("isti zahtjev ponovno → ponovljen, ne dvaput", r.s === 200 && r.j.novih === 0 && r.j.ponovljenih === 1, kratko(r));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [zapis("pb1", "pod")] }, B);
  provjeri("drugo skeniranje istog dijela → 'već' s imenom", r.s === 200 && r.j.novih === 0 && r.j.vec.length === 1 && r.j.vec[0].operaterIme === "Oto Operater", kratko(r));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: ["s1", "s2", "s3", "krov"].map((d) => zapis("pb1", d)) }, B);
  provjeri("3 stranice + krov → komplet još nije spreman", r.s === 200 && r.j.novih === 4 && r.j.promjene.length === 0, kratko(r));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [zapis("pb1", "s4", { operaterId: "b1" })] }, B);
  provjeri("MK-4 → komplet spreman", r.s === 200 && r.j.promjene.some((c) => c.isporukaId === "i2" && c.isporuceno), kratko(r));
  const i2 = await isporuka(V, "i2");
  provjeri("komplet: tko = operater zadnje stranice", i2.isporuceno && i2.spremnoTko === "Bruno Presa", JSON.stringify(i2));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: ["s1", "s2", "s3", "s4"].map((d) => zapis("pb2", d)) }, B);
  provjeri("tip s 5 stranica: 4 stranice nisu dovoljne", r.s === 200 && r.j.promjene.length === 0, kratko(r));

  console.log("— stari prozor ne vraća kvačicu");
  r = await h("PUT", "/api/projekti/p1/patch", { patch: { isporuke: seed.projekti[0].isporuke } }, V);
  i1 = await isporuka(V, "i1");
  provjeri("patch sa starim isporukama ne skida skeniranu kvačicu", r.s === 200 && i1.isporuceno === true && i1.spremnoIzvor === "sken", JSON.stringify(i1));
  r = await h("PUT", "/api/projekti/patch", { upsert: [{ ...seed.projekti[0] }] }, V);
  i1 = await isporuka(V, "i1");
  provjeri("upsert sa starim projektom ne skida skeniranu kvačicu", r.s === 200 && i1.isporuceno === true, JSON.stringify(i1));
  const svjeze = ((await h("GET", "/api/data/projekti", undefined, V)).j || []).find((x) => x.id === "p1").isporuke;
  r = await h("PUT", "/api/projekti/p1/patch", { patch: { isporuke: svjeze.map((i) => (i.id === "i1" ? { ...i, isporuceno: false } : i)) } }, V);
  i1 = await isporuka(V, "i1");
  provjeri("svjež prozor ručno skida kvačicu → pečat rucno + ime", i1.isporuceno === false && i1.spremnoIzvor === "rucno" && i1.spremnoTko === "Vera Voditelj", JSON.stringify(i1));

  console.log("— poništenje i krov");
  const svi = (await h("GET", "/api/kupaonice/dijelovi?projekti=p1", undefined, V)).j.zapisi;
  const s4 = svi.find((x) => x.pbId === "pb1" && x.dio === "s4");
  r = await h("POST", `/api/kupaonice/dijelovi/${s4.id}/ponisti`, {}, C);
  provjeri("samo čita ne poništava → 403", r.s === 403, kratko(r));
  r = await h("POST", `/api/kupaonice/dijelovi/${s4.id}/ponisti`, {}, B);
  provjeri("svoj zapis unutar 30 min → poništen, komplet više nije spreman", r.s === 200 && r.j.promjene.some((c) => c.isporukaId === "i2" && c.isporuceno === false), kratko(r));
  r = await h("GET", "/api/kupaonice/dijelovi?projekti=p1", undefined, V);
  provjeri("poništeni zapis nije među aktivnima", !r.j.zapisi.some((x) => x.id === s4.id), kratko(r));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [zapis("pb1", "s4")] }, B);
  provjeri("nakon poništenja MK-4 se smije ponovno skenirati", r.s === 200 && r.j.novih === 1, kratko(r));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [zapis("pb1", "krov", { vrsta: "isporuceno", izvor: "rucno", datum: "2026-12-20" })] }, B);
  provjeri("krov isporučen: preša ne smije → 403", r.s === 403, kratko(r));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: ["pb1", "pb2"].map((pb) => zapis(pb, "krov", { vrsta: "isporuceno", izvor: "rucno", datum: "2026-12-20", operaterId: "" })) }, I);
  provjeri("krov isporučen skupno (Isporuke kupaonica)", r.s === 200 && r.j.novih === 2, kratko(r));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [zapis("pb1", "s1", { vrsta: "isporuceno" })] }, I);
  provjeri("isporučeno za stranicu → 400", r.s === 400, kratko(r));
  const tudi = (await h("GET", "/api/kupaonice/dijelovi?projekti=p1", undefined, V)).j.zapisi.find((x) => x.pbId === "pb2" && x.dio === "s1");
  r = await h("POST", `/api/kupaonice/dijelovi/${tudi.id}/ponisti`, {}, I);
  provjeri("Isporuke kupaonica smije poništiti tuđi zapis", r.s === 200, kratko(r));

  console.log("— kartica operatera i broj stranica");
  r = await h("POST", "/api/kupaonice/operater", { kod: "0011223344" }, B);
  provjeri("preša prepoznaje karticu preko poslužitelja (bez prava na zaposlenike)", r.s === 200 && r.j.id === "o1" && r.j.prezime === "Operater", kratko(r));
  r = await h("POST", "/api/kupaonice/operater", { kod: "9999" }, B);
  provjeri("nepoznata kartica → 404", r.s === 404, kratko(r));
  r = await h("POST", "/api/kupaonice/operater", { kod: "011223344" }, B);
  provjeri("kod bez jedne vodeće nule (Weintek) → isti operater", r.s === 200 && r.j.id === "o1", kratko(r));
  r = await h("POST", "/api/kupaonice/operater", { kod: "000" }, B);
  provjeri("same nule nisu kod → 404", r.s === 404, kratko(r));
  console.log("— kartica na preši (Weintek) povezana sa zaposlenikom");
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA7", izvor: "presa" }, B);
  provjeri("nepovezana kartica s preše → 404 nepovezana, preša ne smije povezati", r.s === 404 && r.j.nepovezana === true && r.j.mozePovezati === false, kratko(r));
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA7" }, B);
  provjeri("QR (bez izvora preša) ne nudi povezivanje", r.s === 404 && !r.j.nepovezana, kratko(r));
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA7", izvor: "presa" }, S);
  provjeri("šef (mijenja zaposlenike) smije povezati", r.s === 404 && r.j.mozePovezati === true, kratko(r));
  r = await h("POST", "/api/kupaonice/operater/povezi", { kod: "presa7", zaposlenikId: "o1" }, B);
  provjeri("povezi: preša → 403", r.s === 403, kratko(r));
  r = await h("POST", "/api/kupaonice/operater/povezi", { kod: "presa7", zaposlenikId: "n1" }, S);
  provjeri("povezi: neaktivan zaposlenik → 404", r.s === 404, kratko(r));
  r = await h("POST", "/api/kupaonice/operater/povezi", { kod: "ne valja!", zaposlenikId: "o1" }, S);
  provjeri("povezi: kriva oznaka → 400", r.s === 400, kratko(r));
  r = await h("POST", "/api/kupaonice/operater/povezi", { kod: "presa7", zaposlenikId: "o1" }, S);
  provjeri("povezi: šef povezuje karticu s Otom", r.s === 200 && r.j.id === "o1", kratko(r));
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA7", izvor: "presa" }, B);
  provjeri("povezana kartica → operater Oto", r.s === 200 && r.j.id === "o1", kratko(r));
  let zap1 = (await h("GET", "/api/data/zaposlenici", undefined, S)).j;
  const lista = Array.isArray(zap1) ? zap1 : zap1?.value || zap1?.podaci || [];
  provjeri("šef vidi oznaku kartice u zaposlenicima", lista.find((x) => x.id === "o1")?.karticaPrese === "PRESA7", JSON.stringify(lista.find((x) => x.id === "o1") || {}).slice(0, 200));
  const bezOznake = lista.map((x) => { const { karticaPrese: _k, ...o } = x; return o; });
  r = await h("PUT", "/api/data/zaposlenici", bezOznake, S);
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA7", izvor: "presa" }, B);
  provjeri("spremanje popisa zaposlenika (stari prozor bez oznake) ne briše povezivanje", r.s === 200 && r.j.id === "o1", kratko(r));
  r = await h("POST", "/api/kupaonice/operater/povezi", { kod: "PRESA7", zaposlenikId: "v1" }, S);
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA7", izvor: "presa" }, B);
  provjeri("ista oznaka drugome → prelazi na Veru (jedinstvena)", r.s === 200 && r.j.id === "v1", kratko(r));
  r = await h("POST", "/api/kupaonice/operater/odvezi", { zaposlenikId: "v1" }, S);
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA7", izvor: "presa" }, B);
  provjeri("odvezi: kartica opet nepovezana", r.s === 404 && r.j.nepovezana === true, kratko(r));
  console.log("— račun stanice (status Stanica)");
  const trajanje = (t) => { const p = JSON.parse(Buffer.from(String(t).split(".")[1], "base64url").toString()); return (p.exp - p.iat) / 3600; };
  const lst = (await h("GET", "/api/auth/zaposlenici")).j || [];
  provjeri("račun stanice je na popisu za prijavu", lst.some((x) => x.id === "st1"), JSON.stringify(lst).slice(0, 200));
  const pst1 = await h("POST", "/api/auth/login", { zaposlenikId: "st1", lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": "198.51.100.186" });
  const pst2 = await h("POST", "/api/auth/login", { zaposlenikId: "st2", lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": "198.51.100.187" });
  const pb1 = await h("POST", "/api/auth/login", { zaposlenikId: "b1", lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": "198.51.100.188" });
  provjeri("stanica bez prava pisanja: prijava 30 dana", pst1.s === 200 && trajanje(pst1.j.token) === 720, kratko(pst1));
  provjeri("status Stanica, ali pozicija smije mijenjati podatke: 12 h", pst2.s === 200 && trajanje(pst2.j.token) === 12, kratko(pst2));
  provjeri("obični radnik: 12 h", pb1.s === 200 && trajanje(pb1.j.token) === 12, kratko(pb1));
  const ST = { Authorization: `Bearer ${pst1.j?.token}` };
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA9", izvor: "presa" }, ST);
  provjeri("stanica čita kartice; nepovezanu ne smije povezati", r.s === 404 && r.j.nepovezana === true && r.j.mozePovezati === false, kratko(r));
  r = await h("POST", "/api/kupaonice/operater/povezi", { kod: "PRESA9", zaposlenikId: "o1" }, ST);
  provjeri("stanica: povezi → 403", r.s === 403, kratko(r));
  r = await h("PUT", "/api/data/projekti", [], ST);
  provjeri("stanica ne sprema podatke (PUT projekti → 403)", r.s === 403, kratko(r));
  console.log("— opoziv prijave stanice");
  const zapSvi = async () => { const j = (await h("GET", "/api/data/zaposlenici", undefined, S)).j; return Array.isArray(j) ? j : j?.value || j?.podaci || []; };
  const postaviSt1 = async (izmjena) => h("PUT", "/api/data/zaposlenici", (await zapSvi()).map((x) => (x.id === "st1" ? { ...x, ...izmjena } : x)), S);
  r = await postaviSt1({ status: "Neaktivan" });
  provjeri("šef deaktivira račun stanice", r.s === 200, kratko(r));
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA9", izvor: "presa" }, ST);
  provjeri("deaktivirana stanica: stari 30-dnevni token odmah → 401", r.s === 401, kratko(r));
  r = await postaviSt1({ status: "Stanica" });
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA9", izvor: "presa" }, ST);
  provjeri("ponovno status Stanica (ista lozinka) → token opet radi", r.s === 404 && r.j.nepovezana === true, kratko(r));
  const pozSvi = (await h("GET", "/api/data/pozicijeZaposlenika", undefined, S)).j || [];
  const pozLista = Array.isArray(pozSvi) ? pozSvi : pozSvi.value || [];
  r = await h("PUT", "/api/data/pozicijeZaposlenika", pozLista.map((x) => (x.id === "poz-stanica" ? { ...x, moduli: [...x.moduli, "projekti"] } : x)), S);
  const rPoz = await h("POST", "/api/kupaonice/operater", { kod: "PRESA9", izvor: "presa" }, ST);
  if (r.s === 200) provjeri("pozicija stanice dobila još modul → stari token 401", rPoz.s === 401, kratko(rPoz));
  else console.log("  (šef ne mijenja pozicije u ovom testu: " + r.s + ")");
  if (r.s === 200) await h("PUT", "/api/data/pozicijeZaposlenika", pozLista, S);
  r = await h("PUT", "/api/zaposlenici/st1/lozinka", { lozinka: "Nova-lozinka-2!" }, S);
  provjeri("šef mijenja lozinku računa stanice", r.s === 200, kratko(r));
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA9", izvor: "presa" }, ST);
  provjeri("nova lozinka → stari token stanice 401", r.s === 401, kratko(r));
  const pst3 = await h("POST", "/api/auth/login", { zaposlenikId: "st1", lozinka: "Nova-lozinka-2!" }, { "CF-Connecting-IP": "198.51.100.189" });
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA9", izvor: "presa" }, { Authorization: `Bearer ${pst3.j?.token}` });
  provjeri("prijava novom lozinkom → novi token radi (30 dana)", pst3.s === 200 && trajanje(pst3.j.token) === 720 && r.s === 404, kratko(r));
  r = await h("POST", "/api/kupaonice/operater", { kod: "PRESA9", izvor: "presa" }, { Authorization: "Bearer istekao.ili.krivi" });
  provjeri("neispravna/istekla prijava → 401 (stanica se vraća na prijavu)", r.s === 401, kratko(r));
  r = await h("POST", "/api/kupaonice/operater", { kod: "0011223344" }, C);
  provjeri("samo čita ne čita kartice → 403", r.s === 403, kratko(r));
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [zapis("pb2", "s1"), zapis("pb2", "s5")] }, B); // s1 je gore poništen
  provjeri("pb2: MK-5 → komplet (5 stranica) spreman", r.s === 200 && r.j.promjene.some((c) => c.isporukaId === "i4" && c.isporuceno), kratko(r));
  r = await h("PUT", "/api/kupaonice/broj-stranica", { projektId: "p1", stavkaId: "k2", broj: 6 }, B);
  provjeri("broj stranica: preša ne smije → 403", r.s === 403, kratko(r));
  r = await h("PUT", "/api/kupaonice/broj-stranica", { projektId: "p1", stavkaId: "k2", broj: 6 }, I);
  provjeri("tip na 6 stranica → komplet pb2 više nije spreman", r.s === 200 && r.j.promjene.some((c) => c.isporukaId === "i4" && c.isporuceno === false) && r.j.projekti.find((x) => x.id === "p1").stavkeKomplet.find((x) => x.id === "k2").brojStranica === 6, kratko(r));
  r = await h("PUT", "/api/kupaonice/broj-stranica", { projektId: "p1", stavkaId: "k2", broj: 5 }, I);
  provjeri("natrag na 5 → opet spreman", r.s === 200 && r.j.promjene.some((c) => c.isporukaId === "i4" && c.isporuceno), kratko(r));
  const svj = ((await h("GET", "/api/data/projekti", undefined, V)).j || []).find((x) => x.id === "p1").isporuke;
  await h("PUT", "/api/projekti/p1/patch", { patch: { isporuke: svj.map((i) => (i.id === "i4" ? { ...i, isporuceno: false } : i)) } }, V);
  r = await h("POST", "/api/kupaonice/dijelovi", { zapisi: [zapis("pb2", "pod")] }, B);
  const i4 = await isporuka(V, "i4");
  provjeri("ručno skinut komplet ostaje skinut kad se skenira pod", r.s === 200 && i4.isporuceno === false && i4.spremnoIzvor === "rucno", JSON.stringify(i4));

  console.log(`\nRezultat: ${ok} prošlo, ${lose} palo.`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
