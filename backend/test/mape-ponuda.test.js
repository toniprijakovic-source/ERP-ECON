// API test: mape ponuda (mape-ponuda.js) — popis ponuda za most (najnovija revizija, HR/INO/LASER, mapa kupca, šifra projekta, samo nove),
// javljanje mosta, putanje za poveznicu, pregled i uključivanje u Stanju servera, ovlasti. PRAVI server.js s lažnim pg-om (port 3110); izmišljeni podaci.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const PORT = Number(process.env.TEST_PORT_MP || 3110);
const TOKEN = "test-token-mosta-0123456789-abcdef";
const bcrypt = require("bcryptjs");
const { ponudeZaMape, pocetniPopis, ocistiJavljanje, osnovniBroj } = require("../mape-ponuda");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });
const P = (id, broj, o = {}) => ({ id, broj, naziv: "Ponuda", status: "U izradi", kupacId: "k1", trziste: "INO", ...o });
const seed = {
  zaposlenici: [zap("d1", "Direktor", "poz-direktor"), zap("pr1", "Prodaja", "poz-prodaja"), zap("r1", "Radnik", "poz-radnik")],
  pozicijeZaposlenika: [
    { id: "poz-direktor", naziv: "Direktor", moduli: ["dashboard", "direktor", "ponude"] },
    { id: "poz-prodaja", naziv: "Prodaja", moduli: ["dashboard", "ponude"] },
    { id: "poz-radnik", naziv: "Zaposlenik", moduli: ["dashboard"] },
  ],
  kupci: [{ id: "k1", naziv: "Musterbau GmbH", mapaPonuda: "Musterbau", mapaPonudaLaser: "3_Musterbau" }, { id: "k2", naziv: "Probna d.o.o." }],
  projekti: [{ id: "pr-1", sifra: "RN 170-999", naziv: "Probni", status: "Odobren" }],
  ponude: [P("a", "PON-2026-001", { status: "Poslana" })],
  ponudeLasera: [P("l1", "LAS-2026-001", { trziste: undefined, kupacId: "k2" })],
  slobodniZadaci: [],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-mp-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: TOKEN, SEED_FILE: seedPutanja }, cwd: mapa });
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
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + (typeof detalj === "string" ? detalj : JSON.stringify(detalj)) : ""}`); };
const M = { "X-Most-Token": TOKEN };

(async () => {
  console.log("\n— Čista logika");
  provjeri("osnovni broj", osnovniBroj("pon-2026-045_rev2") === "PON-2026-045" && osnovniBroj(" LAS-2026-003 ") === "LAS-2026-003");
  const lista = ponudeZaMape({
    ponude: [
      P("a", "PON-2026-045", { status: "Revizija" }), P("b", "PON-2026-045_rev2", { status: "Prihvaćena", projektId: "pr-1", naziv: "Nova" }), P("c", "PON-2026-045_rev1", { status: "Revizija" }),
      P("d", "PON-2026-046", { trziste: "HR", kupacId: "k2" }), P("e", "PON-2026-047", { trziste: "" }), P("f", "NEKI-BROJ"), P("g", "LAS-2026-009"),
    ],
    ponudeLasera: [P("l", "LAS-2026-010", { status: "Odbijena" })],
    kupci: seed.kupci, projekti: seed.projekti, pocetak: { postojeci: ["PON-2026-045"] },
  });
  const x = (b) => lista.find((y) => y.broj === b);
  provjeri("revizije: jedna stavka, najnovija verzija (status, naziv, šifra projekta)", lista.filter((y) => y.broj === "PON-2026-045").length === 1 && x("PON-2026-045").status === "Prihvaćena" && x("PON-2026-045").naziv === "Nova" && x("PON-2026-045").projektSifra === "RN 170-999", x("PON-2026-045"));
  provjeri("samo nove: na početnom popisu → nova=false", x("PON-2026-045").nova === false && x("PON-2026-046").nova === true);
  provjeri("HR/INO s ponude, prazno → null, laser → LASER", x("PON-2026-046").vrsta === "HR" && x("PON-2026-045").vrsta === "INO" && x("PON-2026-047").vrsta === null && x("LAS-2026-010").vrsta === "LASER");
  provjeri("mapa kupca: za ponude mapaPonuda, za laser mapaPonudaLaser", x("PON-2026-045").mapaKupca === "Musterbau" && x("LAS-2026-010").mapaKupca === "3_Musterbau" && x("PON-2026-046").mapaKupca === "" && x("PON-2026-046").kupac === "Probna d.o.o.");
  provjeri("krivi brojevi i LAS među običnim ponudama se ne šalju", !x("NEKI-BROJ") && !x("LAS-2026-009") && lista.length === 4, lista.map((y) => y.broj));
  provjeri("šifra projekta samo za prihvaćenu", ponudeZaMape({ ponude: [P("z", "PON-2026-050", { status: "Poslana", projektId: "pr-1" })], kupci: seed.kupci, projekti: seed.projekti }).at(0).projektSifra === "");
  provjeri("početni popis: osnovni brojevi bez duplikata", pocetniPopis({ ponude: [P("a", "PON-2026-001"), P("b", "PON-2026-001_rev1")], ponudeLasera: [P("c", "LAS-2026-002")] }).join() === "PON-2026-001,LAS-2026-002");
  const cj = ocistiJavljanje({ ukljuceno: 1, plan: [{ vrsta: "nova", broj: "PON-2026-050", do: "Z:\\P\\PON-2026-050_X", od: "smece" }, { vrsta: "premjesti", broj: "x", od: "relativno", do: "Z:\\b" }, { vrsta: "obrisi", od: "Z:\\a", do: "Z:\\b" }],
    mape: { "PON-2026-050": "Z:\\P\\PON-2026-050_X", krivo: "Z:\\a", "PON-2026-051": "relativno" }, mapeKupaca: [{ kupacId: "k1", vrsta: "INO", mapa: "B&O", izvor: "postojeca" }, { kupacId: "k1", vrsta: "XX", mapa: "a" }] });
  provjeri("javljanje mosta: samo dopuštene vrste, apsolutne putanje i brojevi", cj.ukljuceno === true && cj.plan.length === 1 && cj.plan[0].od === "" && Object.keys(cj.mape).join() === "PON-2026-050" && cj.mapeKupaca.length === 1, cj);

  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => ({ Authorization: `Bearer ${(await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip })).j?.token}` });
  const D = await prijava("d1", "198.51.100.131");
  const PR = await prijava("pr1", "198.51.100.132");
  const R = await prijava("r1", "198.51.100.133");

  console.log("\n— Most");
  provjeri("bez tokena mosta → 401", (await h("GET", "/api/most/ponude-za-mape")).s === 401);
  const g1 = await h("GET", "/api/most/ponude-za-mape", undefined, M);
  provjeri("popis za most: isključeno, postojeće ponude nisu nove", g1.s === 200 && g1.j.ukljuceno === false && g1.j.ponude.length === 2 && g1.j.ponude.every((y) => y.nova === false), g1.j);
  // Nova ponuda nakon pokretanja → nova
  const podaci = (await h("GET", "/api/data", undefined, D)).j;
  const nove = [...(podaci.ponude || []), P("n", "PON-2026-002", { kupacId: "k2", trziste: "HR" })];
  const sp = await h("PUT", "/api/data/ponude", nove, D);
  const g2 = await h("GET", "/api/most/ponude-za-mape", undefined, M);
  provjeri("ponuda napravljena nakon pokretanja je nova", sp.s === 200 && g2.j.ponude.find((y) => y.broj === "PON-2026-002")?.nova === true && g2.j.ponude.find((y) => y.broj === "PON-2026-001")?.nova === false, { sp: sp.s, p: g2.j?.ponude });
  const jav = await h("POST", "/api/most/mape-ponuda", { ukljuceno: false, plan: [{ vrsta: "statusna", od: "Z:\\INO\\IAB\\AKTIVNO", do: "Z:\\INO\\IAB\\U izradi" }, { vrsta: "nova", broj: "PON-2026-002", status: "U izradi", do: "Z:\\HR\\Probna\\U izradi\\PON-2026-002_Ponuda", kupac: "Probna", novaMapaKupca: true }],
    provedeno: [], ceka: [], preskoceno: [{ broj: "PON-2026-003", razlog: "Na ponudi nije odabrano HR ili INO" }], mape: { "PON-2026-001": "Z:\\INO\\Musterbau\\Poslano\\PON-2026-001_Ponuda" }, mapeKupaca: [{ kupacId: "k2", vrsta: "HR", mapa: "Probna", izvor: "nova" }] }, M);
  provjeri("javljanje mosta spremljeno", jav.s === 200 && jav.j.ok);

  console.log("\n— Aplikacija");
  provjeri("bez prijave → 401", (await h("GET", "/api/mape-ponuda")).s === 401);
  const mp = await h("GET", "/api/mape-ponuda", undefined, PR);
  provjeri("prodaja vidi putanje mapa i mape kupaca", mp.s === 200 && mp.j.mape["PON-2026-001"] === "Z:\\INO\\Musterbau\\Poslano\\PON-2026-001_Ponuda" && mp.j.mapeKupaca.length === 1, mp.j);
  // Nadzorna ploča čita ponude (KARTICE_MODULA.dashboard), pa putanje vidi svatko tko vidi ponude — ista ovlast kao za same ponude.
  provjeri("putanje prate ovlast čitanja ponuda (nadzorna ploča čita ponude)", (await h("GET", "/api/mape-ponuda", undefined, R)).s === 200);
  provjeri("prodaja ne vidi stanje servera → 403", (await h("GET", "/api/server/mape-ponuda", undefined, PR)).s === 403 && (await h("PUT", "/api/server/mape-ponuda", { ukljuceno: true }, PR)).s === 403);
  const s1 = await h("GET", "/api/server/mape-ponuda", undefined, D);
  provjeri("direktor: pregled (isključeno, plan, preskočeno, od kada)", s1.s === 200 && s1.j.postavke.ukljuceno === false && s1.j.plan.length === 2 && s1.j.preskoceno.length === 1 && !!s1.j.od && s1.j.brojMapa === 1, s1.j);
  provjeri("neispravna vrijednost → 400", (await h("PUT", "/api/server/mape-ponuda", { ukljuceno: "da" }, D)).s === 400);
  const u = await h("PUT", "/api/server/mape-ponuda", { ukljuceno: true }, D);
  provjeri("uključeno (s vremenom i tko)", u.s === 200 && u.j.postavke.ukljuceno === true && !!u.j.postavke.ukljucenoOd && u.j.postavke.promijenio?.id === "d1", u.j);
  provjeri("most dobiva ukljuceno=true", (await h("GET", "/api/most/ponude-za-mape", undefined, M)).j.ukljuceno === true);
  await h("POST", "/api/most/mape-ponuda", { ukljuceno: true, plan: [], provedeno: [{ vrsta: "nova", broj: "PON-2026-002", status: "U izradi", do: "Z:\\HR\\Probna\\U izradi\\PON-2026-002_Ponuda", vrijeme: "2026-12-14T08:00:00.000Z" }], ceka: [], preskoceno: [], mape: { "PON-2026-001": "Z:\\INO\\Musterbau\\Poslano\\PON-2026-001_Ponuda", "PON-2026-002": "Z:\\HR\\Probna\\U izradi\\PON-2026-002_Ponuda" } }, M);
  const s2 = await h("GET", "/api/server/mape-ponuda", undefined, D);
  provjeri("povijest provedenog i broj mapa", s2.j.povijest.length === 1 && s2.j.povijest[0].broj === "PON-2026-002" && s2.j.brojProvedenih === 1 && s2.j.brojMapa === 2 && s2.j.plan.length === 0, s2.j);
  const isk = await h("PUT", "/api/server/mape-ponuda", { ukljuceno: false }, D);
  provjeri("isključeno: zadržava od kada je bilo uključeno", isk.j.postavke.ukljuceno === false && isk.j.postavke.ukljucenoOd === u.j.postavke.ukljucenoOd);
  const greske = dnevnik.join("").split("\n").filter((l) => /Greška mapa ponuda/.test(l));
  provjeri("bez grešaka poslužitelja", greske.length === 0, greske);

  console.log(`\n${ok} prošlo, ${lose} palo`);
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
