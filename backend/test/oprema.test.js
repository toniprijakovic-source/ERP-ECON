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
let sv = L.provjeriServis({ vrsta: "popravak", sati: 1.5, dijelovi: true, dijeloviOpis: " četkice ", stanjeNakon: "treba_vanjski", trosak: 99, datum: "2020-01-01" }, { kiosk: true, danas: "2026-12-24" });
provjeri("kiosk: ispravan zahvat, datum je uvijek danas, trošak se ne prima", !sv.greska && sv.servis.sati === 1.5 && sv.servis.dijeloviOpis === "četkice" && sv.servis.datum === "2026-12-24" && sv.servis.trosak === null, JSON.stringify(sv));
provjeri("kiosk: vanjski servis, četvrt sata, bez odgovora o dijelovima, dijelovi bez opisa, krivo stanje → greška",
  [{ vrsta: "vanjski", sati: 1, dijelovi: false, stanjeNakon: "ispravan" }, { vrsta: "popravak", sati: 1.25, dijelovi: false, stanjeNakon: "ispravan" }, { vrsta: "popravak", sati: 1, stanjeNakon: "ispravan" },
   { vrsta: "popravak", sati: 1, dijelovi: true, stanjeNakon: "ispravan" }, { vrsta: "popravak", sati: 1, dijelovi: false, stanjeNakon: "vanjski_servis" }, { vrsta: "popravak", sati: 0, dijelovi: false, stanjeNakon: "ispravan" }, { vrsta: "popravak", sati: 25, dijelovi: false, stanjeNakon: "ispravan" }]
    .every((b) => L.provjeriServis(b, { kiosk: true, danas: "2026-12-24" }).greska));
sv = L.provjeriServis({ vrsta: "vanjski", dobavljac: "Servis d.o.o.", trosak: "1.234,50", racun: "R-7", stanjeNakon: "ispravan", datum: "2026-12-20" }, { danas: "2026-12-24" });
provjeri("ERP: vanjski servis bez sati, trošak u hrvatskom zapisu", !sv.greska && sv.servis.sati === 0 && sv.servis.trosak === 1234.5 && sv.servis.datum === "2026-12-20", JSON.stringify(sv));
provjeri("ERP: trošak s točkom kao decimalnim znakom (bez zareza) se ne množi",
  L.provjeriServis({ vrsta: "vanjski", dobavljac: "S", trosak: "250.50" }, { danas: "2026-12-24" }).servis?.trosak === 250.5 && L.provjeriServis({ vrsta: "vanjski", dobavljac: "S", trosak: "12,5" }, { danas: "2026-12-24" }).servis?.trosak === 12.5);
sv = L.provjeriServis({ vrsta: "popravak", sati: 1, zaposlenikId: "x", trosak: "250", racun: "R-1" }, { danas: "2026-12-24" });
provjeri("ERP: trošak i račun se spremaju samo uz vanjski servis", !sv.greska && sv.servis.trosak === null && sv.servis.racun === "", JSON.stringify(sv));
provjeri("ERP: vanjski bez servisera, popravak bez radnika, datum u budućnosti → greška",
  !!L.provjeriServis({ vrsta: "vanjski" }, { danas: "2026-12-24" }).greska && !!L.provjeriServis({ vrsta: "popravak", sati: 1 }, { danas: "2026-12-24" }).greska && !!L.provjeriServis({ vrsta: "popravak", sati: 1, zaposlenikId: "x", datum: "2026-12-25" }, { danas: "2026-12-24" }).greska);
provjeri("opis zahvata za povijest", L.opisServisa({ vrsta: "popravak", sati: 1.5, dijelovi: true, dijeloviOpis: "četkice", stanjeNakon: "ispravan", trosak: null }, "Ivo Ivić", "kiosk") === "Popravak 1,5 h — Ivo Ivić (kiosk); dijelovi: četkice; nakon: Ispravan", L.opisServisa({ vrsta: "popravak", sati: 1.5, dijelovi: true, dijeloviOpis: "četkice", stanjeNakon: "ispravan", trosak: null }, "Ivo Ivić", "kiosk"));
provjeri("kiosk: bivši i neaktivni radnik nisu aktivni", L.kioskAktivan({ status: "Aktivan" }, "2026-12-24") && !L.kioskAktivan({ status: "Neaktivan" }, "2026-12-24") && !L.kioskAktivan({ status: "Aktivan", datumOdlaska: "2026-12-01" }, "2026-12-24"));
provjeri("bez promjene nema događaja", L.dogadajiPromjene({ inv: "1", vrsta: "alat", status: "ispravan", podaci: { naziv: "A" } }, { inv: "1", vrsta: "alat", status: "ispravan", podaci: { naziv: "A" } }).length === 0);

const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId, extra = {}) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15", ...extra });
const seed = {
  zaposlenici: [zap("a1", "Admin", "poz-administrator"), zap("t1", "Tehnolog", "poz-tehnolog"), zap("s1", "Skladištar", "poz-skladistar"), zap("r1", "Radnik", "poz-zaposlenik"), zap("p1", "Prokurist", "poz-prokurist"), zap("x1", "SamoAlati", "poz-samo-alati"), zap("n1", "Neaktivni", "poz-zaposlenik", { status: "Neaktivan", rfidKod: "KARTA-N1" }), zap("st1", "Stanica", "poz-zaposlenik", { status: "Stanica" }),
    zap("m1", "Održavanje", "poz-odrzavanje", { rfidKod: "karta-m1" }), zap("o1", "Otišao", "poz-odrzavanje", { rfidKod: "KARTA-O1", datumOdlaska: "2020-01-01" }), zap("r2", "Bez prava", "poz-zaposlenik", { rfidKod: "KARTA-R2" })],
  pozicijeZaposlenika: [
    { id: "poz-administrator", naziv: "Glavni administrator", moduli: ["dashboard", "zaposlenici"] },
    { id: "poz-tehnolog", naziv: "Tehnolog", moduli: ["dashboard"] },
    { id: "poz-skladistar", naziv: "Skladištar", moduli: ["skladiste"] },
    { id: "poz-zaposlenik", naziv: "Zaposlenik", moduli: ["proizvodnja"] },
    { id: "poz-prokurist", naziv: "Prokurist", moduli: ["dashboard"], samoPregled: true },
    // ovoj poziciji admin nakon migracije doda modul, ali bez kartice Strojevi
    { id: "poz-samo-alati", naziv: "Samo alati", moduli: ["dashboard"], karticeDozvole: { oprema: { strojevi: { pristup: false } } } },
    // radnik održavanja: admin doda modul, a pozicija vidi samo karticu Održavanje (kiosk)
    { id: "poz-odrzavanje", naziv: "Održavanje", moduli: ["proizvodnja"], karticeDozvole: { oprema: { strojevi: { pristup: false }, alati: { pristup: false } } } },
  ],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-oprema-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: "test-most-token-samo-za-lokalni-test-0123", SEED_FILE: seedPutanja }, cwd: mapa });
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

// sirovo tijelo (datoteka) — za učitavanje dokumenata
const hb = async (metoda, ruta, bajtovi, zaglavlja = {}) => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { "Content-Type": "application/octet-stream", ...zaglavlja }, body: bajtovi });
    const buf = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(buf.toString("utf8")); } catch {}
    return { s: r.status, j, buf, tip: r.headers.get("content-type") || "" };
  } catch (e) { return { s: "PREKID", j: null }; }
};
const MOST = { "X-Most-Token": "test-most-token-samo-za-lokalni-test-0123" };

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

  r0 = await h("PUT", "/api/data/pozicijeZaposlenika", poz.map((x) => (["poz-samo-alati", "poz-odrzavanje"].includes(x.id) ? { ...x, moduli: [...x.moduli, "oprema"] } : x)), A1);
  provjeri("admin dodaje modul pozicijama Samo alati i Održavanje", r0.s === 200, r0.s);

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

  console.log("\n— Održavanje: kiosk");
  const K = (ip) => ({ "CF-Connecting-IP": ip });
  r = await h("POST", "/api/kiosk/odrzavanje/prijava", { rfidKod: "NEPOZNATA" }, K("203.0.113.61"));
  provjeri("nepoznata kartica → 404", r.s === 404, r.s);
  r = await h("POST", "/api/kiosk/odrzavanje/prijava", { rfidKod: "KARTA-R2" }, K("203.0.113.61"));
  provjeri("radnik bez kartice Održavanje → 403", r.s === 403 && /pravo/.test(r.j?.error || ""), JSON.stringify(r));
  r = await h("POST", "/api/kiosk/odrzavanje/prijava", { rfidKod: "KARTA-O1" }, K("203.0.113.61"));
  const rn = await h("POST", "/api/kiosk/odrzavanje/prijava", { rfidKod: "KARTA-N1" }, K("203.0.113.61"));
  provjeri("kartica bivšeg i neaktivnog radnika → 403", r.s === 403 && rn.s === 403 && /više nije aktivna/.test(r.j?.error || ""), `${r.s} ${rn.s}`);
  r = await h("POST", "/api/kiosk/potrosni/prijava", { rfidKod: "KARTA-O1" }, K("203.0.113.61"));
  provjeri("ni potrošni materijal ne prima karticu bivšeg radnika → 403", r.s === 403, r.s);
  r = await h("POST", "/api/kiosk/odrzavanje/prijava", { rfidKod: " KARTA-M1 " }, K("203.0.113.62"));
  provjeri("radnik održavanja se prijavljuje karticom", r.s === 200 && r.j.prezime === "Održavanje", JSON.stringify(r));
  const M = { rfidKod: "KARTA-M1" };
  r = await h("POST", "/api/kiosk/odrzavanje/stavka", { ...M, inv: "1" }, K("203.0.113.62"));
  provjeri("traženje po inventarnom broju vraća naziv i status", r.s === 200 && r.j.stavka.id === stroj1.id && r.j.stavka.naziv === "Savijačica" && r.j.stavka.status === "ispravan", JSON.stringify(r.j));
  r = await h("POST", "/api/kiosk/odrzavanje/stavka", { ...M, inv: "G5" }, K("203.0.113.62"));
  const rx = await h("POST", "/api/kiosk/odrzavanje/stavka", { ...M, inv: "777" }, K("203.0.113.62"));
  const rr = await h("POST", "/api/kiosk/odrzavanje/stavka", { ...M, inv: "201" }, K("203.0.113.62"));
  provjeri("G5 nađe g5; nepostojeći broj → 404; rashodovan → 400", r.s === 200 && rx.s === 404 && rr.s === 400 && /rashodovan/.test(rr.j?.error || ""), `${r.s} ${rx.s} ${rr.s}`);
  const upis = { ...M, opremaId: stroj1.id, vrsta: "popravak", sati: 1.5, dijelovi: true, dijeloviOpis: "četkice", opis: "ne pali", stanjeNakon: "treba_vanjski" };
  r = await h("POST", "/api/kiosk/odrzavanje/upis", { ...upis, zahtjevId: "x" }, K("203.0.113.62"));
  provjeri("bez ispravnog zahtjeva → 400", r.s === 400, r.s);
  r = await h("POST", "/api/kiosk/odrzavanje/upis", { ...upis, zahtjevId: "k-test-0001" }, K("203.0.113.62"));
  provjeri("upis zahvata: stanje 'treba vanjski servis' prebacuje stroj u prijavljen kvar", r.s === 200 && !r.j.vecZabiljezeno && r.j.stavka.status === "kvar" && r.j.sati === 1.5, JSON.stringify(r.j));
  r = await h("POST", "/api/kiosk/odrzavanje/upis", { ...upis, zahtjevId: "k-test-0001" }, K("203.0.113.62"));
  provjeri("ponovljeno slanje istog zahtjeva se ne upisuje dvaput", r.s === 200 && r.j.vecZabiljezeno === true, JSON.stringify(r.j));
  r = await h("POST", "/api/kiosk/odrzavanje/upis", { ...upis, opremaId: a2.j.stavka.id, zahtjevId: "k-test-0001" }, K("203.0.113.62"));
  provjeri("isti zahtjev za drugu stavku → 409 (ne javlja lažno da je zabilježeno)", r.s === 409, JSON.stringify(r));
  r = await h("POST", "/api/kiosk/odrzavanje/upis", { ...upis, opremaId: novi.id, zahtjevId: "k-test-0002" }, K("203.0.113.62"));
  provjeri("zahvat na rashodovanoj stavci → 400", r.s === 400, r.s);
  r = await h("POST", "/api/kiosk/odrzavanje/upis", { ...upis, rfidKod: "KARTA-R2", zahtjevId: "k-test-0003" }, K("203.0.113.63"));
  provjeri("upis bez prava → 403", r.s === 403, r.s);

  console.log("\n— Održavanje: ERP");
  const RAZ = "/api/oprema/servisi?od=2000-01-01&do=2099-12-31";
  r = await h("GET", RAZ, undefined, S1);
  provjeri("skladištar vidi zahvat s kioska (inventarni broj, naziv, radnik, dijelovi)", r.s === 200 && r.j.servisi.length === 1 && r.j.servisi[0].inv === "1" && r.j.servisi[0].naziv === "Savijačica" && r.j.servisi[0].zaposlenik === "Test Održavanje" && r.j.servisi[0].izvor === "kiosk" && r.j.servisi[0].dijeloviOpis === "četkice" && /^\d{4}-\d{2}-\d{2}$/.test(r.j.servisi[0].datum), JSON.stringify(r.j));
  const kioskServis = r.j?.servisi?.[0];
  r = await h("GET", RAZ, undefined, R1);
  provjeri("radnik bez modula → 403", r.s === 403, r.s);
  r = await h("GET", "/api/oprema/servisi?od=2026-02-01&do=2026-01-01", undefined, S1);
  const rd = await h("GET", "/api/oprema/servisi?od=2026-02-30&do=2026-12-31", undefined, S1);
  provjeri("krivo razdoblje i nepostojeći datum → 400", r.s === 400 && rd.s === 400, `${r.s} ${rd.s}`);
  const M1 = await prijava("m1", "198.51.100.167");
  r = await h("GET", "/api/oprema", undefined, M1);
  const ri = await h("GET", "/api/oprema/izbor", undefined, M1);
  provjeri("pozicija samo s karticom Održavanje: registar ne vidi, ali dobiva popis za odabir (bez rashodovanih)", r.s === 403 && ri.s === 200 && ri.j.stavke.some((x) => x.id === stroj1.id && x.naziv === "Savijačica") && !ri.j.stavke.some((x) => x.status === "rashodovan"), `${r.s} ${ri.s}`);
  r = await h("GET", "/api/oprema/izbor", undefined, P1);
  provjeri("prokurist ne dobiva popis za upis → 403", r.s === 403, r.s);
  r = await h("POST", "/api/oprema/servisi", { opremaId: stroj1.id, vrsta: "odrzavanje", sati: "0,5", zaposlenikId: "m1", stanjeNakon: "" }, M1);
  provjeri("radnik održavanja upisuje zahvat u ERP-u", r.s === 200 && r.j.stavka.status === "kvar", JSON.stringify(r.j));
  r = await h("GET", RAZ, undefined, P1);
  provjeri("prokurist vidi održavanje, ali ne upisuje", r.s === 200 && r.j.prava.odrzavanje.pristup && !r.j.prava.odrzavanje.izmjene, JSON.stringify(r.j?.prava));
  r = await h("POST", "/api/oprema/servisi", { opremaId: stroj1.id, vrsta: "vanjski", dobavljac: "Servis d.o.o.", trosak: "250,00", stanjeNakon: "ispravan" }, P1);
  provjeri("prokurist ne može upisati zahvat → 403", r.s === 403, r.s);
  r = await h("POST", "/api/oprema/servisi", { opremaId: stroj1.id, vrsta: "vanjski", dobavljac: "Servis d.o.o.", trosak: "250,00", racun: "R-15", stanjeNakon: "ispravan" }, S1);
  provjeri("skladištar upisuje vanjski servis s troškom; stroj je opet ispravan", r.s === 200 && r.j.stavka.status === "ispravan", JSON.stringify(r.j));
  r = await h("POST", "/api/oprema/servisi", { opremaId: stroj1.id, vrsta: "popravak", sati: 2, zaposlenikId: "st1" }, S1);
  provjeri("račun stanice ne može biti radnik zahvata → 400", r.s === 400, r.s);
  r = await h("GET", `/api/oprema/${stroj1.id}/servisi`, undefined, T1);
  provjeri("zahvati stavke: sva tri, najnoviji prvi", r.s === 200 && r.j.servisi.length === 3 && r.j.servisi[0].vrsta === "vanjski" && r.j.servisi[0].trosak === 250 && r.j.servisi[0].racun === "R-15", JSON.stringify(r.j));
  r = await h("GET", `/api/oprema/${stroj1.id}/servisi`, undefined, R1);
  provjeri("radnik bez modula ne vidi zahvate stavke → 404", r.s === 404, r.s);
  r = await h("POST", `/api/oprema/servisi/${kioskServis?.id}/storno`, {}, P1);
  provjeri("prokurist ne stornira → 403", r.s === 403, r.s);
  r = await h("POST", `/api/oprema/servisi/${kioskServis?.id}/storno`, {}, S1);
  const r2 = await h("POST", `/api/oprema/servisi/${kioskServis?.id}/storno`, {}, S1);
  provjeri("storno zahvata; drugi put → 409", r.s === 200 && r2.s === 409, `${r.s} ${r2.s}`);
  r = await h("GET", RAZ, undefined, S1);
  provjeri("storniran zahvat ostaje u popisu označen", r.s === 200 && r.j.servisi.find((x) => x.id === kioskServis?.id)?.storno === true, JSON.stringify(r.j?.servisi));
  r = await h("GET", `/api/oprema/${stroj1.id}/povijest`, undefined, S1);
  const op2 = (r.j?.dogadaji || []).map((x) => x.opis);
  provjeri("povijest stroja: zahvat s kioska, promjena statusa, vanjski servis, storno",
    op2.includes("Popravak 1,5 h — Test Održavanje (kiosk); dijelovi: četkice; opis: ne pali; nakon: Treba vanjski servis") && op2.includes("Status: Ispravan → Prijavljen kvar — održavanje: treba vanjski servis") &&
    op2.includes("Vanjski servis — Servis d.o.o.; trošak: 250,00 €; račun: R-15; nakon: Ispravan") && op2.includes("Status: Prijavljen kvar → Ispravan — održavanje") && op2[0] === "Storniran zahvat: Popravak 1,5 h — Test Održavanje", JSON.stringify(op2));

  console.log("\n— Mapa i dokumenti na Z:");
  const PDF = Buffer.from("%PDF-1.4\n% probni dokument\n%%EOF\n");
  r = await hb("PUT", `/api/oprema/${stroj1.id}/prilog?vrsta=racun_servisa&naziv=${encodeURIComponent("Račun: 15/2026.pdf")}`, PDF, S1);
  provjeri("skladištar učitava PDF; naziv dobiva datum i vrstu, bez nedopuštenih znakova", r.s === 200 && r.j.prilozi.length === 1 && /^\d{4}-\d{2}-\d{2} Račun popravka - Račun- 15-2026\.pdf$/.test(r.j.prilozi[0].naziv) && r.j.prilozi[0].zStatus === "ceka", JSON.stringify(r.j));
  const prilog1 = r.j?.prilozi?.[0];
  r = await hb("PUT", `/api/oprema/${stroj1.id}/prilog?vrsta=racun_servisa&naziv=x.pdf`, Buffer.from("MZ nije pdf"), S1);
  const rv = await hb("PUT", `/api/oprema/${stroj1.id}/prilog?vrsta=nesto&naziv=x.pdf`, PDF, S1);
  const rp = await hb("PUT", `/api/oprema/${stroj1.id}/prilog?vrsta=garancija&naziv=x.pdf`, Buffer.alloc(0), S1);
  provjeri("nije PDF/JPG/PNG, kriva vrsta, prazna datoteka → 400", r.s === 400 && rv.s === 400 && rp.s === 400, `${r.s} ${rv.s} ${rp.s}`);
  r = await hb("PUT", `/api/oprema/${stroj1.id}/prilog?vrsta=garancija&naziv=x.pdf`, PDF, P1);
  const rr1 = await hb("PUT", `/api/oprema/${stroj1.id}/prilog?vrsta=garancija&naziv=x.pdf`, PDF, R1);
  provjeri("prokurist ne učitava (403), radnik bez modula ne vidi stavku (404)", r.s === 403 && rr1.s === 404, `${r.s} ${rr1.s}`);
  r = await hb("PUT", `/api/oprema/${a2.j.stavka.id}/prilog?vrsta=garancija&naziv=jamstvo.png`, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), M1);
  provjeri("radnik održavanja učitava sliku garancije za alat", r.s === 200 && r.j.prilozi[0].mime === "image/png" && /Garancija - jamstvo\.png$/.test(r.j.prilozi[0].naziv), JSON.stringify(r.j));
  const prilogAlata = r.j?.prilozi?.[0];
  r = await hb("GET", `/api/oprema/${stroj1.id}/prilog/${prilog1?.id}`, undefined, P1);
  provjeri("prokurist preuzima dokument (isti sadržaj, PDF)", r.s === 200 && r.buf.equals(PDF) && /application\/pdf/.test(r.tip), `${r.s} ${r.tip}`);
  r = await hb("GET", `/api/oprema/${a2.j.stavka.id}/prilog/${prilog1?.id}`, undefined, S1);
  provjeri("dokument tuđe stavke → 404", r.s === 404, r.s);

  r = await h("GET", "/api/most/oprema/mape", undefined, {});
  provjeri("most bez tokena → 401", r.s === 401, r.s);
  r = await h("GET", "/api/most/oprema/mape", undefined, MOST);
  const ids = (r.j?.stavke || []).map((x) => x.id);
  provjeri("mape trebaju: strojevi i alat s dokumentom koji čeka; ne alat bez dokumenta ni rashodovan", r.s === 200 && ids.includes(stroj1.id) && ids.includes(a2.j.stavka.id) && !ids.includes(novi.id) && r.j.stavke.find((x) => x.id === stroj1.id).naziv === "Savijačica", JSON.stringify(r.j));
  r = await h("GET", "/api/most/oprema/prilozi-cekaju", undefined, MOST);
  provjeri("dokument ne ide mostu dok stavka nema mapu", r.s === 200 && r.j.prilozi.length === 0, JSON.stringify(r.j));
  r = await h("POST", "/api/most/oprema/mape", { rezultati: [{ id: stroj1.id, mapa: "Z:\\ECON_TRAJNO\\Econ_Alat\\Inventar\\1 Savijačica" }, { id: a2.j.stavka.id, mapa: "Z:\\ECON_TRAJNO\\..\\Windows" }] }, MOST);
  provjeri("most javlja mape; putanja s '..' se ne prima", r.s === 200 && r.j.upisano === 1, JSON.stringify(r.j));
  r = await h("GET", `/api/oprema/${a2.j.stavka.id}/prilozi`, undefined, S1);
  const rs1 = await h("GET", `/api/oprema/${stroj1.id}/prilozi`, undefined, S1);
  provjeri("ERP vidi mapu stroja i grešku mape alata", rs1.j?.mapaZ === "Z:\\ECON_TRAJNO\\Econ_Alat\\Inventar\\1 Savijačica" && r.j?.mapaZ === "" && /stvorena/.test(r.j?.mapaGreska || ""), `${JSON.stringify(rs1.j?.mapaZ)} ${JSON.stringify(r.j)}`);
  r = await h("GET", "/api/oprema", undefined, S1);
  provjeri("popis stavki nosi mapu", r.j?.stavke?.find((x) => x.id === stroj1.id)?.mapaZ.endsWith("1 Savijačica"), JSON.stringify(r.j?.stavke?.find((x) => x.id === stroj1.id)));
  r = await h("GET", "/api/most/oprema/prilozi-cekaju", undefined, MOST);
  provjeri("sad most dobiva dokument stroja s mapom (ne i alata bez mape)", r.s === 200 && r.j.prilozi.length === 1 && r.j.prilozi[0].id === prilog1?.id && r.j.prilozi[0].mapa.endsWith("1 Savijačica"), JSON.stringify(r.j));
  r = await hb("GET", `/api/most/oprema/prilog/${prilog1?.id}`, undefined, MOST);
  provjeri("most preuzima sadržaj", r.s === 200 && r.buf.equals(PDF), r.s);
  r = await h("POST", `/api/most/oprema/prilog/${prilog1?.id}/rezultat`, { status: "spremljeno", putanja: "Z:\\ECON_TRAJNO\\Econ_Alat\\Inventar\\1 Savijačica\\x.pdf" }, MOST);
  const rz = await h("GET", `/api/oprema/${stroj1.id}/prilozi`, undefined, S1);
  provjeri("rezultat 'spremljeno' se vidi u ERP-u", r.s === 200 && rz.j.prilozi[0].zStatus === "spremljeno" && rz.j.prilozi[0].zPutanja.endsWith("x.pdf"), JSON.stringify(rz.j));
  for (let i = 0; i < 12; i++) await h("POST", `/api/most/oprema/prilog/${prilogAlata?.id}/rezultat`, { status: "greska", poruka: "nema prava" }, MOST);
  r = await h("GET", `/api/oprema/${a2.j.stavka.id}/prilozi`, undefined, S1);
  provjeri("nakon 12 neuspjelih pokušaja dokument je u grešci", r.j?.prilozi?.[0]?.zStatus === "greska" && r.j.prilozi[0].zGreska === "nema prava", JSON.stringify(r.j));
  r = await h("POST", `/api/oprema/${a2.j.stavka.id}/prilog/${prilogAlata?.id}/ponovi`, {}, S1);
  provjeri("Ponovi vraća dokument u red", r.s === 200 && r.j.prilozi[0].zStatus === "ceka", JSON.stringify(r.j));
  r = await h("DELETE", `/api/oprema/${stroj1.id}/prilog/${prilog1?.id}`, undefined, P1);
  provjeri("prokurist ne briše → 403", r.s === 403, r.s);
  r = await h("DELETE", `/api/oprema/${stroj1.id}/prilog/${prilog1?.id}`, undefined, S1);
  const rpov = await h("GET", `/api/oprema/${stroj1.id}/povijest`, undefined, S1);
  provjeri("brisanje iz ERP-a; povijest kaže da na Z: ostaje", r.s === 200 && r.j.prilozi.length === 0 && (rpov.j?.dogadaji || []).some((x) => /^Obrisan dokument: .* \(na Z: ostaje\)$/.test(x.opis)) && rpov.j.dogadaji.some((x) => /^Dodan dokument: /.test(x.opis)), JSON.stringify(rpov.j?.dogadaji?.slice(0, 3)));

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
