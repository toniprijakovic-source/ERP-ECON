// API test: novi zadatak na projektu s nadzorne ploče (projekt-zadatak.js, POST /api/projekti/:projektId/zadatak).
// PRAVI server.js s lažnim pg-om u memoriji (port 3112); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const PORT = Number(process.env.TEST_PORT_PZ || 3112);
const bcrypt = require("bcryptjs");
const { noviZadatakProjekta } = require("../projekt-zadatak");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const seed = {
  zaposlenici: [
    { id: "w1", ime: "Ana", prezime: "Voditeljica", status: "Aktivan", pozicijaId: "poz-proj", lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" },
    { id: "w2", ime: "Ivo", prezime: "Otpremnik", status: "Aktivan", pozicijaId: "poz-otp", lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" },
  ],
  pozicijeZaposlenika: [{ id: "poz-proj", naziv: "Projekti", moduli: ["projekti"] }, { id: "poz-otp", naziv: "Otpremnik", moduli: ["otpremnice"] }],
  projekti: [
    { id: "p1", sifra: "RN 99-01", naziv: "Probni projekt", status: "U izradi", zadaci: [{ id: "zad-staro", naziv: "Postojeći", izvrseno: false }] },
    { id: "p2", sifra: "RN 99-02", naziv: "Gotov projekt", status: "Arhiviran" },
  ],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-pz-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: "", SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); p.kill(); };
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : JSON.stringify(tijelo) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    return { s: r.status, j };
  } catch { return { s: "PREKID", j: null }; }
};
let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + (typeof detalj === "string" ? detalj : JSON.stringify(detalj)) : ""}`); };
const status = (fn) => { try { fn(); return 0; } catch (e) { return e.httpStatus || -1; } };

(async () => {
  console.log("\n— Čista logika");
  const sada = new Date("2026-12-14T10:00:00Z");
  const z = noviZadatakProjekta(seed.projekti[0], { naziv: "  Provjeri nacrte  ", planiraniDatum: "2026-12-20", napomena: " hitno " }, { zaposlenikId: "w1", id: "z1", sada });
  provjeri("zadatak sebi: naziv obrezan, dodijeljen meni, viđen", z.naziv === "Provjeri nacrte" && z.dodijeljenoId === "w1" && z.dodjelaVidjena === true && z.zadaoId === "w1", z);
  provjeri("rok i napomena", z.planiraniDatum === "2026-12-20" && z.napomena === "hitno" && z.napomenaAutorId === "w1" && z.napomenaDatum === "2026-12-14", z);
  const z2 = noviZadatakProjekta(seed.projekti[0], { naziv: "Za drugoga", dodijeljenoId: "w2" }, { zaposlenikId: "w1", id: "z2", sada });
  provjeri("zadatak drugome: obavijest (dodjelaVidjena false), bez roka i napomene", z2.dodijeljenoId === "w2" && z2.dodjelaVidjena === false && z2.planiraniDatum === null && !("napomena" in z2), z2);
  provjeri("prazan naziv → 400", status(() => noviZadatakProjekta(seed.projekti[0], { naziv: "  " }, { zaposlenikId: "w1" })) === 400);
  provjeri("neispravan datum → 400", status(() => noviZadatakProjekta(seed.projekti[0], { naziv: "x", planiraniDatum: "20.12.2026" }, { zaposlenikId: "w1" })) === 400);
  provjeri("arhiviran projekt → 409", status(() => noviZadatakProjekta(seed.projekti[1], { naziv: "x" }, { zaposlenikId: "w1" })) === 409);
  provjeri("nepostojeći projekt → 404", status(() => noviZadatakProjekta(undefined, { naziv: "x" }, { zaposlenikId: "w1" })) === 404);

  console.log("\n— POST /api/projekti/:projektId/zadatak");
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => ({ Authorization: `Bearer ${(await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip })).j?.token}` });
  const A = await prijava("w1", "198.51.100.151");
  const B = await prijava("w2", "198.51.100.152");
  provjeri("bez prijave → 401", (await h("POST", "/api/projekti/p1/zadatak", { naziv: "x" })).s === 401);
  provjeri("bez prava na projekte → 403", (await h("POST", "/api/projekti/p1/zadatak", { naziv: "x" }, B)).s === 403);
  const r1 = await h("POST", "/api/projekti/p1/zadatak", { naziv: "Naruči vijke", dodijeljenoId: "w2", planiraniDatum: "2026-12-18", zadaoId: "netko-drugi", izvrseno: true }, A);
  provjeri("dodano → 200; zadao i izvršeno postavlja poslužitelj", r1.s === 200 && r1.j?.zadatak?.zadaoId === "w1" && r1.j?.zadatak?.izvrseno === false && /^zad/.test(r1.j?.zadatak?.id || ""), r1);
  provjeri("nepostojeći zaposlenik → 400", (await h("POST", "/api/projekti/p1/zadatak", { naziv: "x", dodijeljenoId: "nema" }, A)).s === 400);
  provjeri("arhiviran projekt → 409", (await h("POST", "/api/projekti/p2/zadatak", { naziv: "x" }, A)).s === 409);
  provjeri("nepostojeći projekt → 404", (await h("POST", "/api/projekti/nema/zadatak", { naziv: "x" }, A)).s === 404);
  const lista = (await h("GET", "/api/data/projekti", undefined, A)).j;
  const projekti = Array.isArray(lista) ? lista : lista?.value || [];
  const zadaci = projekti.find((x) => x.id === "p1")?.zadaci || [];
  provjeri("u bazi: stari zadatak ostao, novi dodan na kraj", zadaci.length === 2 && zadaci[0].id === "zad-staro" && zadaci[1].naziv === "Naruči vijke" && zadaci[1].dodijeljenoId === "w2", zadaci);

  console.log(`\n${ok} prošlo, ${lose} palo`);
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
