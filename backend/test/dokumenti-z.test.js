// Test: PDF dokumenti za zajedničke mape na Z: (dokumenti-z.js). Ime i mapu određuje poslužitelj iz zapisa u bazi; ponuda bez HR/INO,
// ne-PDF i tuđa ovlast se odbijaju; novi PDF istog dokumenta zamjenjuje onaj koji još čeka; most preuzima samo oznaku mape, godinu i
// naziv te javlja rezultat. Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3107); izmišljeni podaci.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { odrediDokument } = require("../dokumenti-z");
const PORT = Number(process.env.TEST_PORT_DOKZ || 3107);
const MOST_TOKEN = "test-most-token-0123456789abcdef";
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };

// ---------------- Pravila imena (bez poslužitelja) ----------------
console.log("— Imena i mape");
const projekti = [{ id: "p1", sifra: "RN 170-298" }, { id: "p2", sifra: "RN 170-314" }];
const ime = (v, z) => { try { return odrediDokument(v, z, { projekti }); } catch (e) { return { greska: e.message, status: e.httpStatus }; } };
provjeri("ponuda INO", JSON.stringify(ime("ponuda", { broj: "PON-2026-040", trziste: "INO" })) === JSON.stringify({ naziv: "PON-2026-040.pdf", mapa: "ponudeINO", godina: 2026 }));
provjeri("revizija ponude HR zadržava broj iz ERP-a", ime("ponuda", { broj: "PON-2026-032_rev1", trziste: "HR" }).naziv === "PON-2026-032_rev1.pdf" && ime("ponuda", { broj: "PON-2026-032_rev1", trziste: "HR" }).mapa === "ponudeHR");
provjeri("ponuda bez HR/INO → 400 s porukom", ime("ponuda", { broj: "PON-2026-041" }).status === 400 && /HR ili INO/.test(ime("ponuda", { broj: "PON-2026-041" }).greska));
provjeri("laser uvijek u LASER", ime("ponudaLaser", { broj: "LAS-2026-042", trziste: "INO" }).mapa === "ponudeLaser" && ime("ponudaLaser", { broj: "LAS-2026-042" }).naziv === "LAS-2026-042.pdf");
provjeri("upit: 'Upit 26-132.pdf', godina 2026", JSON.stringify(ime("upit", { broj: "26-132" })) === JSON.stringify({ naziv: "Upit 26-132.pdf", mapa: "upiti", godina: 2026 }));
provjeri("upit za transport: 'UPIT ZA TRANSPORT TU-2026-027.pdf' u Upiti za transport", JSON.stringify(ime("upitTransport", { broj: "TU-2026-027" })) === JSON.stringify({ naziv: "UPIT ZA TRANSPORT TU-2026-027.pdf", mapa: "upitiTransport", godina: 2026 }));
provjeri("upit za transport s krivim brojem → 400", ime("upitTransport", { broj: "26-027" }).status === 400 && ime("upitTransport", { broj: "TU-2026-1/../x" }).status === 400);
provjeri("narudžbenica: 'Narudžba NAR-2026-076.pdf'", ime("narudzbenica", { broj: "NAR-2026-076" }).naziv === "Narudžba NAR-2026-076.pdf");
provjeri("otpremnica: kosa crta → _", JSON.stringify(ime("otpremnica", { broj: "OTP-30-11-2/26" })) === JSON.stringify({ naziv: "OTP-30-11-2_26.pdf", mapa: "otpremnice", godina: 2026 }));
provjeri("CMR s dva projekta", ime("cmr", { broj: "CMR-30-11-1/26", datum: "2026-11-30", projektIds: ["p1", "p2"] }).naziv === "261130_CMR_RN_170-298+RN_170-314.pdf");
provjeri("CMR s jednim projektom (stari zapis projektId)", ime("cmr", { broj: "CMR-30-11-1/26", datum: "2026-11-30", projektId: "p1" }).naziv === "261130_CMR_RN_170-298.pdf");
provjeri("potvrda narudžbe: Auftragsbestätigung_ 026-90-AB.pdf (razmak iza _), godina iz broja", JSON.stringify(ime("potvrda", { broj: "026-90-AB" })) === JSON.stringify({ naziv: "Auftragsbestätigung_ 026-90-AB.pdf", mapa: "potvrde", godina: 2026 }));
provjeri("potvrda s krivim brojem → 400", ime("potvrda", { broj: "26-90-AB" }).status === 400 && ime("potvrda", { broj: "026-90-AB/../x" }).status === 400);
provjeri("narudžba za transport: NARUDŽBA ZA TRANSPORT TN-2026-901.pdf", JSON.stringify(ime("narudzbaTransport", { broj: "TN-2026-901" })) === JSON.stringify({ naziv: "NARUDŽBA ZA TRANSPORT TN-2026-901.pdf", mapa: "narudzbeTransporta", godina: 2026 }));
provjeri("kopija ponude u projekt: mapa projekta + projektId", JSON.stringify(ime("ponudaProjekt", { broj: "PON-2026-903", projektId: "p1" })) === JSON.stringify({ naziv: "PON-2026-903.pdf", mapa: "projektNarudzba", godina: 2026, projektId: "p1" }) && ime("ponudaLaserProjekt", { broj: "LAS-2026-903", projektId: "p2" }).projektId === "p2");
provjeri("kopija ponude bez projekta (ili nepostojeći projekt) → 400", /nije vezana/.test(ime("ponudaProjekt", { broj: "PON-2026-904" }).greska || "") && ime("ponudaProjekt", { broj: "PON-2026-904", projektId: "nema" }).status === 400);
provjeri("razduženje: 11_studeni 2026..xlsx (ime kao Preuzmi Excel), siječanj s kvačicom", JSON.stringify(ime("razduzenje", { broj: "2026-11" })) === JSON.stringify({ naziv: "11_studeni 2026..xlsx", mapa: "razduzenja", godina: 2026 }) && ime("razduzenje", { broj: "2027-01" }).naziv === "01_siječanj 2027..xlsx" && ime("razduzenje", { broj: "2026-13" }).status === 400);
provjeri("prilog obračuna: naziv bez znakova koje Windows ne dopušta i bez točke na početku", ime("obracunProjekt", { naziv: "RN 170-901/Aufmaß: I.pdf", nastavak: "pdf", datum: "2026-12-09", projektId: "p1" }).naziv === "RN 170-901-Aufmaß- I.pdf" && ime("obracunProjekt", { naziv: "..skriveno", nastavak: "jpg", projektId: "p1" }).naziv === "skriveno.jpg" && ime("obracunProjekt", { naziv: "x", projektId: "p1", datum: "2026-12-09" }).mapa === "projektObracun");
provjeri("broj s putanjom se odbija", ime("ponudaLaser", { broj: "LAS-2026-001\\..\\x" }).status === 400 && ime("narudzbenica", { broj: "../NAR-2026-1" }).status === 400);

// ---------------- API ----------------
const seed = {
  zaposlenici: [zap("w1", "Ponude", "poz-pon"), zap("w2", "Nabava", "poz-nab"), zap("w3", "Proizvodnja", "poz-pro"), zap("w4", "Projekti", "poz-prj"), zap("w5", "Transport", "poz-tra"), zap("w6", "Otpremnice", "poz-otp"), zap("w7", "Direktor", "poz-direktor")],
  pozicijeZaposlenika: [
    { id: "poz-pon", naziv: "Ponude", moduli: ["ponude"] },
    { id: "poz-nab", naziv: "Nabava", moduli: ["nabava"] },
    { id: "poz-pro", naziv: "Proizvodnja", moduli: ["proizvodnja"] },
    { id: "poz-prj", naziv: "Projekti", moduli: ["projekti"] },
    { id: "poz-tra", naziv: "Transport", moduli: ["transporti"] },
    { id: "poz-otp", naziv: "Otpremnice", moduli: ["otpremnice"] },
    { id: "poz-direktor", naziv: "Direktor", moduli: ["dashboard", "direktor"] },
  ],
  ponude: [{ id: "pon1", broj: "PON-2026-040", status: "Poslana", trziste: "INO" }, { id: "pon2", broj: "PON-2026-041", status: "Poslana" },
    { id: "pon3", broj: "PON-2026-903", status: "Prihvaćena", trziste: "HR", projektId: "p1" }, { id: "pon4", broj: "PON-2026-904", status: "Prihvaćena", trziste: "HR" }],
  narudzbenice: [{ id: "nar1", broj: "NAR-2026-076", status: "Poslano", stavke: [] }],
  projekti: [{ id: "p1", sifra: "RN 170-901", mapa: "Z:\\ECON_2026\\ECON_2026\\Econ_2026_Projekti\\RN 170-901_Test" }],
  narudzbe: [{ id: "nk1", broj: "KUPAC-77", projektId: "p1", potvrda: { broj: "026-90-AB", datum: "2026-12-18" } }, { id: "nk2", broj: "KUPAC-78", projektId: "p1" }],
  narudzbeTransporta: [{ id: "tn1", broj: "TN-2026-901", status: "Poslano" }],
  otpremnice: [{ id: "otpa", broj: "OTP-01-12-1/26" }, { id: "otpb", broj: "OTP-01-12-1/26" }],
  __razduzenja: [{ kljuc: "2026-11", zakljucano: true }, { kljuc: "2026-12", zakljucano: false }],
  __obracuni: { p1: { listovi: [{ id: "lst1", rb: 1, datum: "2026-12-09", status: "nacrt", redovi: {} }, { id: "lst2", rb: 2, datum: "2026-12-12", status: "nacrt", redovi: {} }] } },
  __mostStanje: { provjeraZ: { vrijednost: { vrijeme: "2026-12-17T06:05:00.000Z", datum: "2026-12-17", ocisceno: "2026-12-17T06:05:00.000Z", nedostaju: [
    { vrsta: "otpremnica", kljuc: "otpremnice", id: "otpx", broj: "OTP-05-12-1/26", opis: "Otpremnica", datum: "2026-12-05", stanje: "nema" },
    { vrsta: "narudzbaTransport", kljuc: "narudzbeTransporta", id: "tn1", broj: "TN-2026-901", opis: "Narudžba za transport", datum: "2026-12-16", stanje: "nema" },
    { vrsta: "razduzenje", kljuc: "razduzenja", id: "2026-11", broj: "2026-11", opis: "Razduženje materijala", datum: "2026-12-16", stanje: "nema" },
  ] }, azurirano: "2026-12-17T06:05:00.000Z" } },
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-dokz-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN, SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); p.kill(); };
const dnevnik = [];
p.stdout.on("data", (d) => dnevnik.push(String(d)));
p.stderr.on("data", (d) => dnevnik.push(String(d)));
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : JSON.stringify(tijelo) });
    const buf = Buffer.from(await r.arrayBuffer());
    let j = null; try { j = JSON.parse(buf.toString("utf8")); } catch {}
    return { s: r.status, j, buf };
  } catch (e) { return { s: "PREKID", j: null }; }
};
const pdf = (tekst) => Buffer.from(`%PDF-1.3\n% ${tekst}\n%%EOF\n`, "latin1").toString("base64");
const xlsx = (tekst) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(`xlsx ${tekst}`.padEnd(40, "."), "latin1")]).toString("base64");
const jpg = (tekst) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tekst, "latin1")]);
const MOST = { "X-Most-Token": MOST_TOKEN };

(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const PON = await prijava("w1", "198.51.100.141"), NAB = await prijava("w2", "198.51.100.142"), PRO = await prijava("w3", "198.51.100.143");

  console.log("\n— Slanje PDF-a iz aplikacije");
  let r = await h("POST", "/api/dokumenti-z", { vrsta: "ponuda", dokumentId: "pon1", pdf: pdf("prva") });
  provjeri("bez prijave → 401", r.s === 401, r.s);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "ponuda", dokumentId: "pon1", pdf: pdf("prva") }, PRO);
  provjeri("pozicija bez ponuda → 403", r.s === 403, r.s);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "ponuda", dokumentId: "pon1", pdf: Buffer.from("nije pdf datoteka").toString("base64") }, PON);
  provjeri("ne-PDF → 400", r.s === 400, r.s);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "ponuda", dokumentId: "pon2", pdf: pdf("bez trzista") }, PON);
  provjeri("ponuda bez HR/INO → 400 s porukom", r.s === 400 && /HR ili INO/.test(r.j?.error || ""), `${r.s} ${r.j?.error}`);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "ponuda", dokumentId: "nema", pdf: pdf("x") }, PON);
  provjeri("nepostojeća ponuda → 404", r.s === 404, r.s);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "ponuda", dokumentId: "pon1", pdf: pdf("prva") }, PON);
  provjeri("ponuda INO prihvaćena (ime i mapa s poslužitelja)", r.s === 200 && r.j?.naziv === "PON-2026-040.pdf" && r.j?.mapa === "Ponude INO" && r.j?.nacin === "novi", JSON.stringify(r.j));
  r = await h("POST", "/api/dokumenti-z", { vrsta: "ponuda", dokumentId: "pon1", pdf: pdf("druga"), revizija: true }, PON);
  provjeri("ponuda ne dobiva _revN na Z: (revizije su u ERP-u)", r.s === 200 && r.j?.nacin === "novi", JSON.stringify(r.j));
  r = await h("POST", "/api/dokumenti-z", { vrsta: "narudzbenica", dokumentId: "nar1", pdf: pdf("narudzba"), revizija: true }, NAB);
  provjeri("narudžbenica, ručna izmjena → revizija", r.s === 200 && r.j?.naziv === "Narudžba NAR-2026-076.pdf" && r.j?.nacin === "revizija", JSON.stringify(r.j));

  console.log("\n— Most");
  r = await h("GET", "/api/most/dokumenti-z/cekaju");
  provjeri("bez tokena mosta → 401", r.s === 401, r.s);
  r = await h("GET", "/api/most/dokumenti-z/cekaju", undefined, MOST);
  const cekaju = r.j?.dokumenti || [];
  provjeri("čekaju 2 (drugi PDF iste ponude zamijenio je prvi)", r.s === 200 && cekaju.length === 2, JSON.stringify(cekaju));
  const dPon = cekaju.find((x) => x.vrsta === "ponuda"), dNar = cekaju.find((x) => x.vrsta === "narudzbenica");
  provjeri("most dobiva oznaku mape, godinu, naziv i način", dPon && dPon.mapa === "ponudeINO" && dPon.godina === 2026 && dPon.naziv === "PON-2026-040.pdf" && dPon.nacin === "novi" && dNar?.nacin === "revizija" && dNar?.mapa === "nabava", JSON.stringify(cekaju));
  r = await h("GET", `/api/most/dokumenti-z/${dPon?.id}`, undefined, MOST);
  provjeri("preuzimanje: zadnji PDF ponude", r.s === 200 && r.buf.toString("latin1").includes("druga"), r.s);
  r = await h("POST", `/api/most/dokumenti-z/${dPon?.id}/rezultat`, { status: "spremljeno", putanja: "Z:\\ECON_2026\\ECON_2026\\Econ_2026_Ponude\\ECON_Ponude_2026_INO\\PON-2026-040.pdf" }, MOST);
  provjeri("rezultat spremljeno", r.s === 200, r.s);
  r = await h("POST", `/api/most/dokumenti-z/${dNar?.id}/rezultat`, { status: "greska", poruka: "Mapa godine ne postoji." }, MOST);
  provjeri("rezultat greška", r.s === 200, r.s);

  console.log("\n— Stanje u aplikaciji");
  r = await h("GET", "/api/dokumenti-z/stanje?vrsta=ponuda", undefined, PON);
  const sp = r.j?.stanje?.pon1;
  provjeri("ponuda: spremljeno + putanja", r.s === 200 && sp?.status === "spremljeno" && /PON-2026-040\.pdf$/.test(sp?.putanja || "") && sp?.mapa === "Ponude INO", JSON.stringify(r.j));
  r = await h("GET", "/api/dokumenti-z/stanje?vrsta=narudzbenica", undefined, NAB);
  provjeri("narudžbenica: greška s porukom", r.s === 200 && r.j?.stanje?.nar1?.status === "greska" && /Mapa godine/.test(r.j?.stanje?.nar1?.greska || ""), JSON.stringify(r.j));
  r = await h("GET", "/api/dokumenti-z/stanje?vrsta=ponuda", undefined, NAB);
  provjeri("stanje ponuda bez ovlasti → 403", r.s === 403, r.s);
  r = await h("GET", "/api/most/dokumenti-z/cekaju", undefined, MOST);
  provjeri("nakon rezultata ništa ne čeka (greška čeka 10 min)", (r.j?.dokumenti || []).length === 0, JSON.stringify(r.j));

  const PRJ = await prijava("w4", "198.51.100.144"), TRA = await prijava("w5", "198.51.100.145"), OTP = await prijava("w6", "198.51.100.146"), DIR = await prijava("w7", "198.51.100.147");
  const cekaju2 = async () => (await h("GET", "/api/most/dokumenti-z/cekaju", undefined, MOST)).j?.dokumenti || [];
  const javi = (id, status, putanja = "Z:\\x") => h("POST", `/api/most/dokumenti-z/${id}/rezultat`, { status, putanja, poruka: status === "greska" ? "Test greška." : "" }, MOST);

  console.log("\n— Potvrda narudžbe (AB)");
  r = await h("POST", "/api/dokumenti-z", { vrsta: "potvrda", dokumentId: "nk1", pdf: pdf("ab") }, PON);
  provjeri("pozicija bez narudžbi kupca → 403", r.s === 403, r.s);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "potvrda", dokumentId: "nk2", pdf: pdf("ab") }, PRJ);
  provjeri("narudžba bez spremljene potvrde → 404 s porukom", r.s === 404 && /potvrdu/.test(r.j?.error || ""), `${r.s} ${r.j?.error}`);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "potvrda", dokumentId: "nk1", pdf: pdf("ab") }, PRJ);
  provjeri("potvrda: ime iz broja AB-a, mapa Potvrda narudžbe, način novi", r.s === 200 && r.j?.naziv === "Auftragsbestätigung_ 026-90-AB.pdf" && r.j?.mapa === "Potvrda narudžbe" && r.j?.nacin === "novi", JSON.stringify(r.j));
  r = await h("POST", "/api/dokumenti-z", { vrsta: "potvrda", dokumentId: "nk1", pdf: pdf("ab2"), revizija: true }, PRJ);
  provjeri("potvrda: \"Spremi izmjenu na Z:\" → revizija", r.s === 200 && r.j?.nacin === "revizija", JSON.stringify(r.j));
  r = await h("POST", "/api/dokumenti-z", { vrsta: "potvrda", dokumentId: "nk1", pdf: pdf("ab3") }, PRJ);
  provjeri("potvrda: automatsko spremanje dok revizija još čeka most → i dalje revizija (izmjena se ne gubi)", r.s === 200 && r.j?.nacin === "revizija", JSON.stringify(r.j));

  console.log("\n— Narudžba za transport, kopija ponude u projekt");
  r = await h("POST", "/api/dokumenti-z", { vrsta: "narudzbaTransport", dokumentId: "tn1", pdf: pdf("tn") }, TRA);
  provjeri("narudžba za transport: ime i mapa", r.s === 200 && r.j?.naziv === "NARUDŽBA ZA TRANSPORT TN-2026-901.pdf" && r.j?.mapa === "Nabava\\Narudzba za transport", JSON.stringify(r.j));
  r = await h("POST", "/api/dokumenti-z", { vrsta: "ponudaProjekt", dokumentId: "pon3", pdf: pdf("pon3") }, PON);
  provjeri("kopija ponude u mapu projekta", r.s === 200 && r.j?.naziv === "PON-2026-903.pdf" && r.j?.mapa === "Mapa projekta\\Narudžba" && r.j?.nacin === "novi", JSON.stringify(r.j));
  r = await h("POST", "/api/dokumenti-z", { vrsta: "ponudaProjekt", dokumentId: "pon4", pdf: pdf("pon4") }, PON);
  provjeri("ponuda bez projekta → 400", r.s === 400 && /nije vezana/.test(r.j?.error || ""), `${r.s} ${r.j?.error}`);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "obracunProjekt", dokumentId: "lst1_aufmass", pdf: pdf("a") }, PRJ);
  provjeri("Aufmaß se ne šalje iz aplikacije (sprema ga poslužitelj) → 400", r.s === 400 && /poslužitelj/.test(r.j?.error || ""), `${r.s} ${r.j?.error}`);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "__proto__", dokumentId: "x", pdf: pdf("a") }, PRJ);
  provjeri("vrsta iz prototipa → 400", r.s === 400, r.s);

  console.log("\n— Razduženje materijala (.xlsx)");
  r = await h("POST", "/api/dokumenti-z", { vrsta: "razduzenje", dokumentId: "2026-11", datoteka: xlsx("raz") }, PRJ);
  provjeri("nije direktor ni glavni administrator → 403", r.s === 403, r.s);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "razduzenje", dokumentId: "2026-12", datoteka: xlsx("raz") }, DIR);
  provjeri("mjesec nije zaključan → 409", r.s === 409 && /nije zaključan/.test(r.j?.error || ""), `${r.s} ${r.j?.error}`);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "razduzenje", dokumentId: "2026-10", datoteka: xlsx("raz") }, DIR);
  provjeri("mjesec ne postoji → 404", r.s === 404, r.s);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "razduzenje", dokumentId: "2026-11", datoteka: pdf("nije excel") }, DIR);
  provjeri("PDF umjesto Excela → 400", r.s === 400 && /Excel/.test(r.j?.error || ""), `${r.s} ${r.j?.error}`);
  r = await h("POST", "/api/dokumenti-z", { vrsta: "razduzenje", dokumentId: "2026-11", datoteka: xlsx("raz") }, DIR);
  provjeri("zaključan mjesec: 11_studeni 2026..xlsx u Knjigovodstvo", r.s === 200 && r.j?.naziv === "11_studeni 2026..xlsx" && r.j?.mapa === "Knjigovodstvo\\RAZDUŽENJA MATERIJALA" && r.j?.nacin === "novi", JSON.stringify(r.j));
  r = await h("POST", "/api/dokumenti-z", { vrsta: "razduzenje", dokumentId: "2026-11", pdf: xlsx("raz2"), revizija: true }, DIR);
  provjeri("ponovno zaključan mjesec → revizija (Excel smije i pod imenom pdf)", r.s === 200 && r.j?.nacin === "revizija", JSON.stringify(r.j));
  r = await h("GET", "/api/dokumenti-z/stanje?vrsta=razduzenje", undefined, DIR);
  provjeri("stanje razduženja: direktor vidi mjesec", r.s === 200 && r.j?.stanje?.["2026-11"]?.status === "ceka", JSON.stringify(r.j));
  r = await h("GET", "/api/dokumenti-z/stanje?vrsta=razduzenje", undefined, PRJ);
  provjeri("stanje razduženja za ostale → 403", r.s === 403, r.s);

  console.log("\n— F6: isti broj već je spremio drugi (obrisani) dokument");
  r = await h("POST", "/api/dokumenti-z", { vrsta: "otpremnica", dokumentId: "otpa", pdf: pdf("otp a") }, OTP);
  provjeri("prva otpremnica → novi", r.s === 200 && r.j?.nacin === "novi", JSON.stringify(r.j));
  let red = (await cekaju2()).find((x) => x.vrsta === "otpremnica");
  await javi(red?.id, "spremljeno", "Z:\\OTP-01-12-1_26.pdf");
  r = await h("POST", "/api/dokumenti-z", { vrsta: "otpremnica", dokumentId: "otpb", pdf: pdf("otp b") }, OTP);
  provjeri("druga otpremnica istog broja (isti naziv na Z:) → revizija, ne \"postoji\"", r.s === 200 && r.j?.naziv === "OTP-01-12-1_26.pdf" && r.j?.nacin === "revizija", JSON.stringify(r.j));

  console.log("\n— Most: mape u projektu i vrsta datoteke");
  let sve = await cekaju2();
  const dProj = sve.find((x) => x.vrsta === "ponudaProjekt"), dRaz = sve.find((x) => x.vrsta === "razduzenje"), dAb = sve.find((x) => x.vrsta === "potvrda");
  provjeri("kopija ponude: most dobiva šifru i upisanu mapu projekta (u trenutku preuzimanja)", dProj?.mapa === "projektNarudzba" && dProj?.projektId === "p1" && dProj?.sifra === "RN 170-901" && /RN 170-901_Test$/.test(dProj?.mapaProjekta || ""), JSON.stringify(dProj));
  provjeri("dokument izvan projekta nema šifru ni mapu projekta", dAb && !("sifra" in dAb) && !("mapaProjekta" in dAb) && dAb.nacin === "revizija", JSON.stringify(dAb));
  provjeri("razduženje: oznaka razduzenja, godina 2026, revizija", dRaz?.mapa === "razduzenja" && dRaz?.godina === 2026 && dRaz?.naziv === "11_studeni 2026..xlsx" && dRaz?.nacin === "revizija", JSON.stringify(dRaz));
  let rr = await fetch(`http://127.0.0.1:${PORT}/api/most/dokumenti-z/${dRaz?.id}`, { headers: MOST });
  provjeri("preuzimanje Excela: Content-Type xlsx i PK potpis", rr.status === 200 && /spreadsheetml/.test(rr.headers.get("content-type") || "") && Buffer.from(await rr.arrayBuffer()).subarray(0, 2).toString("latin1") === "PK", rr.status);
  rr = await fetch(`http://127.0.0.1:${PORT}/api/most/dokumenti-z/${dAb?.id}`, { headers: MOST });
  provjeri("preuzimanje PDF-a: Content-Type application/pdf", rr.status === 200 && /application\/pdf/.test(rr.headers.get("content-type") || ""), rr.status);
  await javi(dRaz?.id, "spremljeno", "Z:\\ECON_2026\\ECON_2026\\Econ_2026_Knjigovodstvo\\RAZDUŽENJA MATERIJALA\\11_studeni 2026_rev1.xlsx");
  r = await h("POST", "/api/dokumenti-z", { vrsta: "razduzenje", dokumentId: "2026-11", datoteka: xlsx("raz3"), revizija: false }, DIR);
  provjeri("razduženje mjeseca koji je već bio na Z: → revizija i bez zastavice iz aplikacije", r.s === 200 && r.j?.nacin === "revizija", JSON.stringify(r.j));
  await javi((await cekaju2()).find((x) => x.vrsta === "razduzenje")?.id, "spremljeno");

  console.log("\n— Ponovni pokušaj");
  const dTn = sve.find((x) => x.vrsta === "narudzbaTransport");
  await javi(dTn?.id, "greska");
  provjeri("nakon greške narudžba za transport ne čeka odmah", !(await cekaju2()).some((x) => x.vrsta === "narudzbaTransport"));
  r = await h("POST", "/api/dokumenti-z/ponovi", { vrsta: "narudzbaTransport", dokumentId: "tn1" }, PON);
  provjeri("ponovi bez ovlasti → 403", r.s === 403, r.s);
  r = await h("POST", "/api/dokumenti-z/ponovi", { vrsta: "narudzbaTransport", dokumentId: "tn1" }, TRA);
  provjeri("ponovi → 200 i dokument opet čeka most", r.s === 200 && (await cekaju2()).some((x) => x.vrsta === "narudzbaTransport"), `${r.s} ${JSON.stringify(r.j)}`);
  r = await h("POST", "/api/dokumenti-z/ponovi", { vrsta: "razduzenje", dokumentId: "2026-11" }, DIR);
  provjeri("ponovi za već spremljen dokument → 404", r.s === 404, r.s);

  console.log("\n— Aufmaß/Abrechnung: red za Z: puni poslužitelj pri spremanju priloga");
  const hp = async (ruta, bajtovi, tko) => { const res = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream", ...tko }, body: bajtovi }); let j = null; try { j = await res.json(); } catch {} return { s: res.status, j }; };
  r = await hp(`/api/obracun/projekt/p1/prilog?list=lst1&vrsta=potpisano&naziv=${encodeURIComponent("Freigabe: Bauleitung")}`, jpg("potvrda v1"), PRJ);
  provjeri("prilog potpisano (JPG) spremljen", r.s === 200, `${r.s} ${JSON.stringify(r.j)}`);
  let dOb = (await cekaju2()).find((x) => x.vrsta === "obracunProjekt");
  provjeri("red za Z: u mapu projekta Aufmaß, naziv priloga, šifra i mapa projekta", dOb?.mapa === "projektObracun" && dOb?.naziv === "Freigabe- Bauleitung.jpg" && dOb?.sifra === "RN 170-901" && dOb?.godina === 2026 && dOb?.nacin === "revizija", JSON.stringify(dOb));
  rr = await fetch(`http://127.0.0.1:${PORT}/api/most/dokumenti-z/${dOb?.id}`, { headers: MOST });
  provjeri("preuzimanje JPG-a: Content-Type image/jpeg", rr.status === 200 && /image\/jpeg/.test(rr.headers.get("content-type") || ""), rr.status);
  r = await h("GET", "/api/dokumenti-z/stanje?vrsta=obracunProjekt", undefined, PRJ);
  provjeri("stanje priloga obračuna po \"<list>_<vrsta>\"", r.s === 200 && r.j?.stanje?.lst1_potpisano?.status === "ceka" && r.j?.stanje?.lst1_potpisano?.mapa === "Mapa projekta\\Aufmaß, Abrechnungsblatt", JSON.stringify(r.j));
  await javi(dOb?.id, "spremljeno");
  r = await hp(`/api/obracun/projekt/p1/prilog?list=lst1&vrsta=potpisano&naziv=${encodeURIComponent("Freigabe: Bauleitung")}`, jpg("potvrda v2"), PRJ);
  dOb = (await cekaju2()).find((x) => x.vrsta === "obracunProjekt");
  provjeri("zamjenski prilog nakon spremanja na Z: → revizija", r.s === 200 && dOb?.nacin === "revizija", JSON.stringify(dOb));
  // Drugi list, datoteka istog imena (isti skener / IMG_0001.jpg s mobitela): ista mapa → revizija, da drugi sadržaj dobije _rev1, a ne "postoji".
  r = await hp(`/api/obracun/projekt/p1/prilog?list=lst2&vrsta=potpisano&naziv=${encodeURIComponent("Freigabe: Bauleitung")}`, jpg("potvrda lista II"), PRJ);
  const dOb2 = (await cekaju2()).find((x) => x.vrsta === "obracunProjekt" && x.id !== dOb?.id);
  provjeri("drugi list, isto ime datoteke → revizija (isto ime na Z:, most dodaje _rev1)", r.s === 200 && dOb2?.naziv === "Freigabe- Bauleitung.jpg" && dOb2?.nacin === "revizija", JSON.stringify(dOb2));
  // Brisanje potpisane potvrde prije nego je most preuzme → red za Z: se uklanja (obrisana datoteka ne smije završiti u mapi projekta).
  const pid2 = (r.j?.prilozi || []).find((x) => x.listId === "lst2" && x.vrsta === "potpisano")?.id;
  r = await h("DELETE", `/api/obracun/projekt/p1/prilog/${pid2}`, undefined, PRJ);
  const nakonBrisanja = (await cekaju2()).filter((x) => x.vrsta === "obracunProjekt");
  provjeri("obrisan prilog → red koji čeka most uklonjen, ostali ostaju", r.s === 200 && !nakonBrisanja.some((x) => x.id === dOb2?.id) && nakonBrisanja.some((x) => x.id === dOb?.id), `${r.s} ${JSON.stringify(nakonBrisanja)}`);

  console.log("\n— Dokumenti bez Z: (dnevna provjera)");
  r = await h("GET", "/api/dokumenti-z/nedostaju", undefined, PRJ);
  provjeri("bez pristupa stanju servera → 403", r.s === 403, r.s);
  r = await h("GET", "/api/dokumenti-z/nedostaju", undefined, DIR);
  const nd = r.j?.nedostaju || [];
  provjeri("direktor: popis iz zadnje provjere, datum i od", r.s === 200 && r.j?.datum === "2026-12-17" && r.j?.od === "2026-12-01", JSON.stringify(r.j));
  provjeri("razduženje koje je u međuvremenu spremljeno na Z: nije na popisu", !nd.some((x) => x.vrsta === "razduzenje"), JSON.stringify(nd));
  provjeri("narudžba za transport poslana nakon provjere → stanje \"ceka\"", nd.find((x) => x.id === "tn1")?.stanje === "ceka", JSON.stringify(nd));
  provjeri("otpremnica bez zapisa → \"nema\"; direktor bez ovlasti otpremnica → mozeSpremiti false", nd.find((x) => x.id === "otpx")?.stanje === "nema" && nd.find((x) => x.id === "otpx")?.mozeSpremiti === false && nd.find((x) => x.id === "otpx")?.kljuc === "otpremnice", JSON.stringify(nd));

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
