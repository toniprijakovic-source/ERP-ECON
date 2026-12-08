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
provjeri("broj s putanjom se odbija", ime("ponudaLaser", { broj: "LAS-2026-001\\..\\x" }).status === 400 && ime("narudzbenica", { broj: "../NAR-2026-1" }).status === 400);

// ---------------- API ----------------
const seed = {
  zaposlenici: [zap("w1", "Ponude", "poz-pon"), zap("w2", "Nabava", "poz-nab"), zap("w3", "Proizvodnja", "poz-pro")],
  pozicijeZaposlenika: [
    { id: "poz-pon", naziv: "Ponude", moduli: ["ponude"] },
    { id: "poz-nab", naziv: "Nabava", moduli: ["nabava"] },
    { id: "poz-pro", naziv: "Proizvodnja", moduli: ["proizvodnja"] },
  ],
  ponude: [{ id: "pon1", broj: "PON-2026-040", status: "Poslana", trziste: "INO" }, { id: "pon2", broj: "PON-2026-041", status: "Poslana" }],
  narudzbenice: [{ id: "nar1", broj: "NAR-2026-076", status: "Poslano", stavke: [] }],
  projekti: [],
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

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
