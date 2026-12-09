// Test: obračun po situacijama (obracun.js). Čišćenje dokumenta (oblik, granice, isti id/redni broj), zatim API: tko čita (tko vidi projekte),
// tko sprema (tko mijenja projekte), verzija protiv zastarjelih kopija (409 + trenutno stanje), fakturirani list se ne mijenja i ne briše.
// Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3112); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const OB = require("../obracun");
const PORT = Number(process.env.TEST_PORT_OB || 3112);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const baca = (fn) => { try { fn(); return null; } catch (e) { return e; } };

const dokument = () => ({
  zaglavlje: [{ oznaka: "BV:", tekst: "Musterstraße 1" }],
  auftraggeber: "Kupac GmbH",
  grupe: [{ id: "g1", naziv: "Hauptauftrag", vrsta: "ugovor", popustPct: 3, stavke: [{ id: "n1", tip: "naslov", pozicija: "01.", opis: "Balkone" }, { id: "s1", tip: "stavka", pozicija: "01.01", opis: "Balkon", jm: "Stk", cijena: 1000, kolicina: 10 }] }],
  listovi: [{ id: "l1", rb: 1, datum: "2026-09-04", status: "nacrt", redovi: { s1: [{ kolicina: 5, posto: 80, dodatak: "(geliefert)" }], nepoznata: [{ kolicina: 1, posto: 100 }] } }],
});
const snimka = { grupe: [{ id: "g1", naziv: "Hauptauftrag", vrsta: "ugovor", zbroj: 4000, linije: [{ tip: "stavka", stavkaId: "s1", prvi: true, pozicija: "01.01", opis: "Balkon", jm: "Stk", cijena: 1000, kolicina: 5, posto: 80, iznos: 4000 }] }], ukupno: 4000, prethodno: 0, iznos: 4000 };

console.log("— Čišćenje dokumenta");
const c = OB.ocistiObracun({ ...dokument(), zlo: "<script>", grupe: [{ ...dokument().grupe[0], vrsta: "xyz", popustPct: 150 }] });
provjeri("nepoznata polja i redovi nepoznatih stavki odbačeni, vrsta/popust ograničeni", !("zlo" in c) && !c.listovi[0].redovi.nepoznata && c.grupe[0].vrsta === "ugovor" && c.grupe[0].popustPct === 100, JSON.stringify(c).slice(0, 300));
provjeri("Fertig % ograničen na 0–100", OB.ocistiObracun({ ...dokument(), listovi: [{ id: "l1", rb: 1, redovi: { s1: [{ kolicina: 1, posto: 180 }] } }] }).listovi[0].redovi.s1[0].posto === 100);
provjeri("isti id stavke → 400", baca(() => OB.ocistiObracun({ ...dokument(), grupe: [{ id: "g1", stavke: [{ id: "a" }, { id: "a" }] }] }))?.httpStatus === 400);
provjeri("isti redni broj lista → 400", baca(() => OB.ocistiObracun({ ...dokument(), listovi: [{ id: "a", rb: 1 }, { id: "b", rb: 1 }] }))?.httpStatus === 400);
provjeri("neispravan id → 400", baca(() => OB.ocistiObracun({ ...dokument(), grupe: [{ id: "x y;drop", stavke: [] }] }))?.httpStatus === 400);
provjeri("fakturirani list bez snimke ili broja računa → 400", baca(() => OB.ocistiObracun({ ...dokument(), listovi: [{ id: "a", rb: 1, status: "fakturirano", racunBroj: "1/1/8" }] }))?.httpStatus === 400 && baca(() => OB.ocistiObracun({ ...dokument(), listovi: [{ id: "a", rb: 1, status: "fakturirano", snimka }] }))?.httpStatus === 400);
const bezIznosa = OB.ocistiObracun({ ...dokument(), listovi: [{ id: "a", rb: 1, status: "fakturirano", racunBroj: "1/1/8", snimka }] });
provjeri("fakturirani bez iznosa računa → iznos iz snimke", bezIznosa.listovi[0].racunIznos === 4000, bezIznosa.listovi[0].racunIznos);

const seed = {
  zaposlenici: [zap("pro", "Projekti", "poz-pro"), zap("otp", "Otpremnice", "poz-otp"), zap("kup", "Kupci", "poz-kup")],
  pozicijeZaposlenika: [{ id: "poz-pro", naziv: "Voditelj projekta", moduli: ["projekti"] }, { id: "poz-otp", naziv: "Otprema", moduli: ["otpremnice"] }, { id: "poz-kup", naziv: "Kupci", moduli: ["partneri"] }],
  projekti: [{ id: "p1", sifra: "RN 170-900", naziv: "Test", status: "U izradi" }, { id: "p2", sifra: "RN 170-901", naziv: "Test 2", status: "U izradi" }],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-ob-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: "test-most-token-0123456789abcdef", SEED_FILE: seedPutanja }, cwd: mapa });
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

(async () => {
  await new Promise((res) => setTimeout(res, 1500));
  const prijava = async (id, ip) => { const x = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${x.j?.token}` }; };
  const PRO = await prijava("pro", "198.51.100.191"), OTP = await prijava("otp", "198.51.100.192"), KUP = await prijava("kup", "198.51.100.193");

  console.log("\n— Pristup");
  let x = await h("GET", "/api/obracun/projekt/p1");
  provjeri("bez prijave → 401", x.s === 401, x.s);
  x = await h("GET", "/api/obracun/projekt/p1", undefined, KUP);
  provjeri("pozicija bez projekata → 403", x.s === 403, x.s);
  x = await h("GET", "/api/obracun/projekt/p1", undefined, OTP);
  provjeri("tko vidi projekte čita; obračun još ne postoji (verzija 0)", x.s === 200 && x.j.podaci === null && x.j.verzija === 0, JSON.stringify(x.j));
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: dokument(), verzija: 0 }, OTP);
  provjeri("tko ne smije mijenjati projekte ne sprema → 403", x.s === 403, x.s);
  x = await h("GET", "/api/obracun/projekt/nema", undefined, PRO);
  provjeri("nepostojeći projekt → 404", x.s === 404, x.s);

  console.log("\n— Spremanje i verzije");
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: dokument(), verzija: 0 }, PRO);
  provjeri("prvo spremanje → verzija 1, autor upisan, očišćeno", x.s === 200 && x.j.verzija === 1 && x.j.izmijenio === "Test Projekti" && !x.j.podaci.listovi[0].redovi.nepoznata, JSON.stringify(x.j).slice(0, 200));
  const d2 = dokument(); d2.listovi[0].redovi.s1[0].kolicina = 7;
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: d2, verzija: 1 }, PRO);
  provjeri("izmjena s točnom verzijom → verzija 2", x.s === 200 && x.j.verzija === 2 && x.j.podaci.listovi[0].redovi.s1[0].kolicina === 7, JSON.stringify(x.j).slice(0, 200));
  const zastarjelo = dokument(); zastarjelo.listovi[0].redovi.s1[0].kolicina = 99;
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: zastarjelo, verzija: 1 }, PRO);
  provjeri("zastarjela kopija (verzija 1) → 409 s trenutnim stanjem, ništa prepisano", x.s === 409 && x.j.verzija === 2 && x.j.podaci.listovi[0].redovi.s1[0].kolicina === 7 && /promijenio/.test(x.j.error), JSON.stringify(x.j).slice(0, 200));
  x = await h("PUT", "/api/obracun/projekt/p2", { podaci: dokument(), verzija: 5 }, PRO);
  provjeri("novi obračun s verzijom ≠ 0 → 409", x.s === 409 && x.j.verzija === 0, x.s);
  x = await h("GET", "/api/obracun/projekt/p1", undefined, OTP);
  provjeri("čitanje nakon spremanja", x.s === 200 && x.j.verzija === 2, JSON.stringify(x.j).slice(0, 120));

  console.log("\n— Fakturirani list");
  const f = dokument(); f.listovi[0] = { ...f.listovi[0], status: "fakturirano", racunBroj: "1/1/8", racunIznos: 3900, snimka };
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: f, verzija: 2 }, PRO);
  provjeri("označen fakturiranim (verzija 3, iznos računa 3900)", x.s === 200 && x.j.verzija === 3 && x.j.podaci.listovi[0].racunIznos === 3900, JSON.stringify(x.j).slice(0, 200));
  const promjena = JSON.parse(JSON.stringify(f)); promjena.listovi[0].redovi.s1[0].kolicina = 50; promjena.listovi[0].snimka.ukupno = 1; promjena.listovi[0].racunIznos = 1; promjena.listovi[0].napomena = "ispravak napomene";
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: promjena, verzija: 3 }, PRO);
  const l = x.j?.podaci?.listovi?.[0];
  provjeri("dok je fakturiran: redovi, snimka i iznos ostaju spremljeni, napomena se smije mijenjati", x.s === 200 && l.redovi.s1[0].kolicina === 5 && l.snimka.ukupno === 4000 && l.racunIznos === 3900 && l.napomena === "ispravak napomene", JSON.stringify(l).slice(0, 300));
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: { ...dokument(), listovi: [] }, verzija: 4 }, PRO);
  provjeri("brisanje fakturiranog lista → 409", x.s === 409 && /obrisati/.test(x.j.error), JSON.stringify(x.j).slice(0, 160));
  const vrati = dokument(); vrati.listovi[0].status = "potvrdjeno";
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: vrati, verzija: 4 }, PRO);
  provjeri("povratak statusa pa izmjena je dopuštena (bez snimke)", x.s === 200 && x.j.podaci.listovi[0].status === "potvrdjeno" && !x.j.podaci.listovi[0].snimka, JSON.stringify(x.j).slice(0, 160));
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: { ...dokument(), listovi: [] }, verzija: 5 }, PRO);
  provjeri("nefakturirani list se smije obrisati", x.s === 200 && x.j.podaci.listovi.length === 0, x.s);
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: "nije objekt", verzija: 6 }, PRO);
  provjeri("neispravno tijelo → 400", x.s === 400, x.s);

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})();
