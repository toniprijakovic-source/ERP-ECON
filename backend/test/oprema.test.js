// Strojevi i alat (oprema.js + oprema-logika.js): čista logika i API — prava po karticama, dodavanje, izmjena s verzijom, status, zaduženje, povijest,
// migracija modula. Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3161); izmišljeni podaci, bez prave baze.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const L = require("../oprema-logika");
const PORT = Number(process.env.TEST_PORT_OPREMA || 3161);

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };

console.log("\n— Logika");
let v = L.provjeriStavku({ inv: " 12 ", vrsta: "alat", podaci: { naziv: "  Brusilica kutna  ", nepoznato: "x", datumNabave: "2024", garancijaDo: "2027-02-30" } });
provjeri("nemoguć datum garancije se odbija", v.greska && /Garancija/.test(v.greska), JSON.stringify(v));
v = L.provjeriStavku({ inv: " 12 ", vrsta: "alat", podaci: { naziv: "  Brusilica kutna  ", nepoznato: "x", datumNabave: "2024", garancijaDo: "2027-02-28", rashodovanDatum: "2026-01-01" } });
provjeri("čisti razmake, odbacuje nepoznata polja, godina nabave smije biti samo godina, zadani status ispravan, datum rashoda samo uz rashodovan",
  !v.greska && v.stavka.inv === "12" && v.stavka.podaci.naziv === "Brusilica kutna" && !("nepoznato" in v.stavka.podaci) && v.stavka.podaci.datumNabave === "2024" && v.stavka.status === "ispravan" && !v.stavka.podaci.rashodovanDatum, JSON.stringify(v));
provjeri("bez naziva / inventarnog broja / s krivom vrstom ili statusom → greška",
  ["naziv", "inv", "vrsta", "status"].every((k) => L.provjeriStavku({ inv: "1", vrsta: "stroj", status: "ispravan", podaci: { naziv: "X" }, ...(k === "naziv" ? { podaci: {} } : { [k]: k === "inv" ? " " : "krivo" }) }).greska));
provjeri("datum nabave u krivom obliku → greška", !!L.provjeriStavku({ inv: "1", vrsta: "stroj", podaci: { naziv: "X", datumNabave: "1.2.2024" } }).greska);
provjeri("sljedeći broj: najveći brojčani + 1, oznake sa slovima se preskaču", L.sljedeciBroj(["9", "G12", "509", "F35", "10"]) === "510" && L.sljedeciBroj([]) === "1");
provjeri("ključ inventarnog broja ne razlikuje velika i mala slova", L.kljucInv(" g5 ") === L.kljucInv("G5"));
provjeri("predug inventarni broj se odbija (ne skraćuje)", /najviše 20/.test(L.provjeriStavku({ inv: "X".repeat(21), vrsta: "alat", podaci: { naziv: "A" } }).greska || ""));
provjeri("zadužiti se smije samo aktivan radnik (ne neaktivan, ne stanica, ne otišao prije danas)",
  L.mozeSeZaduziti({ status: "Aktivan" }, "2026-12-24") && L.mozeSeZaduziti({ status: "Aktivan", datumOdlaska: "2026-12-31" }, "2026-12-24") &&
  !L.mozeSeZaduziti({ status: "Neaktivan" }, "2026-12-24") && !L.mozeSeZaduziti({ status: "Stanica" }, "2026-12-24") && !L.mozeSeZaduziti({ status: "Aktivan", datumOdlaska: "2026-12-01" }, "2026-12-24") && !L.mozeSeZaduziti(null, "2026-12-24"));
let dog = L.dogadajiPromjene({ inv: "1", vrsta: "alat", status: "ispravan", podaci: { naziv: "A", zaduzenId: "" } }, { inv: "1", vrsta: "alat", status: "vanjski_servis", podaci: { naziv: "B", zaduzenId: "w1", lokacija: "Hala 2" } }, (id) => (id === "w1" ? "Ivo Ivić" : ""), "poslano serviseru");
provjeri("događaji: status s napomenom, zaduženje s imenom i mjestom, izmjena polja",
  dog.length === 3 && dog[0].opis === "Status: Ispravan → Vanjski servis — poslano serviseru" && dog[1].opis === "Zaduženje: nitko → Ivo Ivić, Hala 2" && dog[2].opis === "Izmijenjeno: Naziv", JSON.stringify(dog));
provjeri("bez promjene nema događaja", L.dogadajiPromjene({ inv: "1", vrsta: "alat", status: "ispravan", podaci: { naziv: "A" } }, { inv: "1", vrsta: "alat", status: "ispravan", podaci: { naziv: "A" } }).length === 0);

const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId, extra = {}) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15", ...extra });
const seed = {
  zaposlenici: [zap("a1", "Admin", "poz-administrator"), zap("t1", "Tehnolog", "poz-tehnolog"), zap("s1", "Skladištar", "poz-skladistar"), zap("r1", "Radnik", "poz-zaposlenik"), zap("p1", "Prokurist", "poz-prokurist"), zap("x1", "SamoAlati", "poz-samo-alati"), zap("n1", "Neaktivni", "poz-zaposlenik", { status: "Neaktivan" }), zap("st1", "Stanica", "poz-zaposlenik", { status: "Stanica" })],
  pozicijeZaposlenika: [
    { id: "poz-administrator", naziv: "Glavni administrator", moduli: ["dashboard", "zaposlenici"] },
    { id: "poz-tehnolog", naziv: "Tehnolog", moduli: ["dashboard"] },
    { id: "poz-skladistar", naziv: "Skladištar", moduli: ["skladiste"] },
    { id: "poz-zaposlenik", naziv: "Zaposlenik", moduli: ["proizvodnja"] },
    { id: "poz-prokurist", naziv: "Prokurist", moduli: ["dashboard"], samoPregled: true },
    // ovoj poziciji admin nakon migracije doda modul, ali bez kartice Strojevi
    { id: "poz-samo-alati", naziv: "Samo alati", moduli: ["dashboard"], karticeDozvole: { oprema: { strojevi: { pristup: false } } } },
  ],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-oprema-"));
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

(async () => {
  await new Promise((r) => setTimeout(r, 1800));
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const A1 = await prijava("a1", "198.51.100.161"), T1 = await prijava("t1", "198.51.100.162"), S1 = await prijava("s1", "198.51.100.163"), R1 = await prijava("r1", "198.51.100.164"), P1 = await prijava("p1", "198.51.100.165"), X1 = await prijava("x1", "198.51.100.166");

  console.log("\n— Migracija modula");
  // pozicija "Samo alati" nema modul u seedu, pa je migracija dodaje samo onima s popisa (administrator, tehnolog, skladištar, prokurist)
  let r0;
  const poz = (await h("GET", "/api/data/pozicijeZaposlenika", undefined, A1)).j || [];
  const ima = (id) => (poz.find((x) => x.id === id)?.moduli || []).includes("oprema");
  provjeri("modul dobivaju administrator, tehnolog, skladištar, prokurist; radnik ne", ima("poz-administrator") && ima("poz-tehnolog") && ima("poz-skladistar") && ima("poz-prokurist") && !ima("poz-zaposlenik") && !ima("poz-samo-alati"), JSON.stringify(poz.map((x) => [x.id, x.moduli])));

  r0 = await h("PUT", "/api/data/pozicijeZaposlenika", poz.map((x) => (x.id === "poz-samo-alati" ? { ...x, moduli: [...x.moduli, "oprema"] } : x)), A1);
  provjeri("admin dodaje modul poziciji Samo alati", r0.s === 200, r0.s);

  // registar je prazan (migracija se zato provela) — početne stavke dodaje admin
  const s1 = await h("POST", "/api/oprema", { inv: "1", vrsta: "stroj", podaci: { naziv: "Savijačica", skupina: "Obrada metala" } }, A1);
  const a2 = await h("POST", "/api/oprema", { inv: "200", vrsta: "alat", podaci: { naziv: "Brusilica kutna", skupina: "Brusilice" } }, A1);
  provjeri("admin dodaje početne stavke", s1.s === 200 && a2.s === 200, `${s1.s} ${a2.s}`);
  const stroj1 = s1.j?.stavka;

  console.log("\n— Čitanje i prava");
  let r = await h("GET", "/api/oprema", undefined, R1);
  provjeri("radnik bez modula → 403", r.s === 403, r.s);
  r = await h("GET", "/api/oprema", undefined, S1);
  provjeri("skladištar vidi strojeve i alate", r.s === 200 && r.j.stavke.length === 2 && r.j.prava.stroj.izmjene && r.j.prava.alat.izmjene, JSON.stringify(r.j));
  r = await h("GET", "/api/oprema", undefined, P1);
  provjeri("prokurist vidi, ali ne mijenja", r.s === 200 && r.j.stavke.length === 2 && !r.j.prava.stroj.izmjene && !r.j.prava.alat.izmjene, JSON.stringify(r.j?.prava));
  r = await h("POST", "/api/oprema", { inv: "999", vrsta: "alat", podaci: { naziv: "X" } }, P1);
  provjeri("prokurist ne može dodati → 403", r.s === 403, r.s);
  r = await h("GET", "/api/oprema/sljedeci-broj", undefined, P1);
  provjeri("prokurist ne dobiva sljedeći broj (nema izmjena) → 403", r.s === 403, r.s);

  console.log("\n— Dodavanje");
  r = await h("GET", "/api/oprema/sljedeci-broj", undefined, T1);
  provjeri("sljedeći slobodni broj = 201", r.s === 200 && r.j.inv === "201", JSON.stringify(r.j));
  r = await h("POST", "/api/oprema", { inv: "201", vrsta: "alat", podaci: { naziv: "Bušilica aku", datumNabave: "2026-12-20", dobavljac: "Dobavljač d.o.o.", dokument: "R-1", garancijaDo: "2028-12-20", zaduzenId: "r1", lokacija: "Hala 1" } }, T1);
  provjeri("tehnolog dodaje alat sa zaduženjem", r.s === 200 && r.j.stavka.inv === "201" && r.j.stavka.status === "ispravan" && r.j.stavka.verzija === 1 && r.j.stavka.podaci.zaduzenId === "r1", JSON.stringify(r.j));
  const novi = r.j?.stavka;
  r = await h("POST", "/api/oprema", { inv: " 201 ", vrsta: "stroj", podaci: { naziv: "Dupli" } }, T1);
  provjeri("isti inventarni broj (s razmacima) → 409", r.s === 409, r.s);
  r = await h("POST", "/api/oprema", { inv: "g5", vrsta: "alat", podaci: { naziv: "Kliješta" } }, T1);
  const g5 = await h("POST", "/api/oprema", { inv: "G5", vrsta: "alat", podaci: { naziv: "Kliješta 2" } }, T1);
  provjeri("inventarni broj se uspoređuje bez obzira na velika/mala slova", r.s === 200 && g5.s === 409, `${r.s} ${g5.s}`);
  r = await h("POST", "/api/oprema", { inv: "300", vrsta: "alat", podaci: { naziv: "X", zaduzenId: "nepostoji" } }, T1);
  provjeri("nepostojeći radnik → 400", r.s === 400, r.s);
  r = await h("POST", "/api/oprema", { inv: "302", vrsta: "alat", podaci: { naziv: "X", zaduzenId: "n1" } }, T1);
  const rs = await h("POST", "/api/oprema", { inv: "303", vrsta: "alat", podaci: { naziv: "X", zaduzenId: "st1" } }, T1);
  provjeri("neaktivan radnik i račun stanice ne mogu se zadužiti → 400", r.s === 400 && rs.s === 400 && /nije aktivan/.test(r.j?.error || ""), `${r.s} ${rs.s} ${r.j?.error}`);
  r = await h("POST", "/api/oprema", { inv: "Y".repeat(21), vrsta: "alat", podaci: { naziv: "X" } }, T1);
  provjeri("predug inventarni broj → 400", r.s === 400, r.s);
  r = await h("POST", "/api/oprema", { inv: "301", vrsta: "stroj", podaci: { naziv: "Stroj" } }, X1);
  provjeri("pozicija bez kartice Strojevi ne dodaje stroj → 403", r.s === 403, r.s);

  console.log("\n— Izmjena, status, zaduženje, povijest");
  r = await h("PUT", `/api/oprema/${novi.id}`, { ...novi, status: "vanjski_servis", napomenaPromjene: "poslano u servis", podaci: { ...novi.podaci, zaduzenId: "", lokacija: "Servis" } }, S1);
  provjeri("skladištar mijenja status i zaduženje, verzija raste", r.s === 200 && r.j.stavka.status === "vanjski_servis" && r.j.stavka.verzija === 2 && r.j.stavka.podaci.lokacija === "Servis" && !r.j.stavka.podaci.zaduzenId, JSON.stringify(r.j));
  const v2 = r.j?.stavka;
  r = await h("PUT", `/api/oprema/${novi.id}`, { ...novi, status: "ispravan" }, T1);
  provjeri("izmjena sa starom verzijom → 409 (zastarjeli preglednik ne prepisuje)", r.s === 409, r.s);
  r = await h("PUT", `/api/oprema/${novi.id}`, { ...v2, status: "rashodovan" }, T1);
  provjeri("rashodovanje sam upiše datum rashoda", r.s === 200 && r.j.stavka.status === "rashodovan" && /^\d{4}-\d{2}-\d{2}$/.test(r.j.stavka.podaci.rashodovanDatum || ""), JSON.stringify(r.j?.stavka));
  const v3 = r.j?.stavka;
  r = await h("PUT", `/api/oprema/${novi.id}`, { ...v3, inv: "200" }, T1);
  provjeri("promjena na tuđi inventarni broj → 409", r.s === 409, r.s);
  r = await h("PUT", `/api/oprema/${novi.id}`, { ...v3, vrsta: "stroj" }, X1);
  provjeri("pozicija bez kartice Strojevi ne može alat prebaciti u strojeve → 403", r.s === 403, r.s);
  r = await h("PUT", `/api/oprema/${novi.id}`, { ...v3 }, T1);
  provjeri("spremanje bez promjene ne diže verziju", r.s === 200 && r.j.stavka.verzija === v3.verzija, JSON.stringify(r.j?.stavka));
  r = await h("GET", `/api/oprema/${novi.id}/povijest`, undefined, P1);
  const opisi = (r.j?.dogadaji || []).map((x) => x.opis);
  provjeri("povijest: dodano, status s napomenom, zaduženje, rashod — najnovije prvo",
    r.s === 200 && opisi.length === 4 && opisi[3] === "Dodano (Ispravan)" && opisi.includes("Status: Ispravan → Vanjski servis — poslano u servis") && opisi.includes("Zaduženje: Test Radnik, Hala 1 → Servis") && opisi[0] === "Status: Vanjski servis → Rashodovan" && r.j.dogadaji.every((x) => x.korisnik), JSON.stringify(r.j));
  r = await h("GET", `/api/oprema/${stroj1?.id}/povijest`, undefined, X1);
  provjeri("povijest stroja bez kartice Strojevi → 404", r.s === 404, r.s);
  r = await h("GET", "/api/oprema", undefined, X1);
  provjeri("pozicija sa samo karticom Alati vidi samo alate", r.s === 200 && r.j.stavke.length && r.j.stavke.every((x) => x.vrsta === "alat"), JSON.stringify(r.j?.stavke?.map((x) => x.vrsta)));
  r = await h("PUT", "/api/oprema/ne-postoji", { inv: "5", vrsta: "alat", verzija: 1, podaci: { naziv: "X" } }, T1);
  provjeri("nepostojeća stavka → 404", r.s === 404, r.s);
  r = await h("PUT", `/api/oprema/${novi.id}`, { inv: "5", vrsta: "alat", podaci: { naziv: "X" } }, T1);
  provjeri("bez verzije → 400", r.s === 400, r.s);

  console.log("\n— Jednokratni uvoz (uvoz-oprema.js)");
  const { spawnSync } = require("child_process");
  const uvozMapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-uvoz-"));
  const uvozSeed = path.join(uvozMapa, "seed.json");
  fs.writeFileSync(uvozSeed, JSON.stringify({ __oprema: [{ id: "op-x", inv: "5", inv_kljuc: "5", vrsta: "alat", status: "ispravan", podaci: { naziv: "Postojeći" } }] }));
  const jsonUvoza = (stavke) => { const f = path.join(uvozMapa, `uvoz-${Math.random().toString(36).slice(2)}.json`); fs.writeFileSync(f, JSON.stringify(stavke)); return f; };
  const pokreni = (f, ...arg) => spawnSync(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "uvoz-oprema.js"), f, ...arg], { env: { ...process.env, DATABASE_URL: "fake://lokalno", SEED_FILE: uvozSeed }, cwd: uvozMapa, encoding: "utf8" });
  const dobre = jsonUvoza([{ inv: "5", vrsta: "alat", podaci: { naziv: "Isti broj" } }, { inv: "6", vrsta: "stroj", podaci: { naziv: "Novi stroj" } }, { inv: "g7", vrsta: "alat", status: "kvar", podaci: { naziv: "Kliješta" } }]);
  let u = pokreni(dobre);
  provjeri("pregled bez --upisi: postojeći se preskače, ništa se ne upisuje", u.status === 0 && /za upis: 2/.test(u.stdout) && /ništa nije upisano/.test(u.stdout) && !/Upisano/.test(u.stdout), u.stdout + u.stderr);
  u = pokreni(dobre, "--upisi");
  provjeri("s --upisi upisuje 2 nove (sa svojim događajem)", u.status === 0 && /Upisano: 2/.test(u.stdout), u.stdout + u.stderr);
  u = pokreni(jsonUvoza([{ inv: "8", vrsta: "alat", podaci: { naziv: "A" } }, { inv: " 8 ", vrsta: "alat", podaci: { naziv: "B" } }]), "--upisi");
  provjeri("isti broj dvaput u datoteci → greška, ništa se ne upisuje", u.status === 1 && /ponovljen u datoteci/.test(u.stdout) && !/Upisano/.test(u.stdout), u.stdout + u.stderr);
  u = pokreni(jsonUvoza([{ inv: "9", vrsta: "nešto", podaci: { naziv: "A" } }]));
  provjeri("neispravna stavka → greška", u.status === 1 && /GREŠKA/.test(u.stdout), u.stdout + u.stderr);
  try { fs.rmSync(uvozMapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ }

  console.log(`\nRezultat: ${ok} prošlo, ${lose} palo.`);
  if (lose) console.log("\nZapisnik poslužitelja:\n" + dnevnik.join("").slice(-2500));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
void assert;
