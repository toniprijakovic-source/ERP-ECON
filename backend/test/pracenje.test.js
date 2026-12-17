// API test: praćenje izrade profila kupaonica (pracenje.js) — most šalje SheetMetal_Kolicine.xlsx i nestove (kupaonice-plan.js prosljeđuje),
// verzije (prva aktivna, sljedeća čeka potvrdu), postavke (veze tipova, zamjene), kvačice nestova (revizije nesta, otisak), zapisi savijanja
// (ponovljeni unos, poništenje, ostalo), ovlasti. PRAVI server.js s lažnim pg-om (port 3118); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const XLSX = require("xlsx");
const PORT = Number(process.env.TEST_PORT_PRACENJE || 3118);
const TAJNA = "test-tajna-samo-za-lokalni-test-0123456789";
const MOST = "test-most-token-samo-za-lokalni-test-0123";
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const SUTRA = (() => { const d = new Date(Date.now() + 24 * 3600 * 1000); return d.toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" }); })();
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });

const excel = (listovi) => { const wb = XLSX.utils.book_new(); for (const [ime, aoa] of listovi) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), ime); return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }); };
const UK = (kolicina = 30) => [["Naziv profila / konfiguracija", "Debljina mm", "Ukupno kom", "Stari DXF", "ECON", "Novi DXF", "UNESI OZNAKU"], ["99-VP10A", "1.5 mm", kolicina, "", "99-001", "", "99-001"], ["US3", "1.5 mm", 12, "", "US3", "", "99-002"], ["99-KUO-H", "1.25 mm", 3, "", "99-003", "", "99-003"]];
const DET = (n = 3) => [["Glavni sklop", "Broj sklopova", "Naziv profila / konfiguracija", "Part", "Debljina mm", "Masa kg", "Component description", "Materijal", "Kolicina u sklopu", "Ukupno kom"],
  ["FB-Typ A1-TK (99)", n, "99-VP10A", "", "1.5 mm", 2, "", "", 10, n * 10], ["FB-Typ A1-TK (99)", n, "US3", "", "1.5 mm", 0.3, "", "", 4, n * 4], ["FB-Typ A1-TK (99)", n, "99-KUO-H", "", "1.25 mm", 5, "", "", 1, n]];
const SM1 = excel([["Detaljno", DET()], ["Ukupno", UK()]]);
const SM2 = excel([["Detaljno", DET(4)], ["Ukupno", UK(40).map((r, i) => (i === 2 ? ["US3", "1.5 mm", 16, "", "US3", "", "99-002"] : i === 3 ? ["99-KUO-H", "1.25 mm", 4, "", "99-003", "", "99-003"] : r))]]);
const NH = ["Job", "Unnest-Nesting-Finished", "RN", "Naša oznaka", "Part name", "Qty", "Thickness(mm)", "Material", "Job Name"];
const NEST = (dodatni = []) => excel([["Result1-1,5_mm_199-01-  DX51D", [NH, ["", "0-0-30", "", "", "99-001-L1", 30, 1.5, "DX51D", "1,5_mm_199-01"], ["", "0-0-30", "", "", "99-001-L2", 30, 1.5, "DX51D", "1,5_mm_199-01"]]],
  ["Result2-1,5_mm_199-01-  DX51D", [NH, ["", "0-0-12", "", "", "US3", 12, 1.5, "DX51D", "1,5_mm_199-01"], ...dodatni]]]);

const seed = {
  zaposlenici: [zap("v1", "Voditelj", "poz-projekti"), zap("l1", "Laser", "poz-laser"), zap("b1", "Presa", "poz-presa"), zap("c1", "Citac", "poz-citac"), zap("u1", "Ured", "poz-ured")],
  pozicijeZaposlenika: [
    { id: "poz-projekti", naziv: "Projekti", moduli: ["dashboard", "projekti"] },
    { id: "poz-laser", naziv: "Operater lasera", moduli: ["dashboard", "proizvodnja"], karticeDozvole: { proizvodnja: { savijanje: { pristup: false, izmjene: false } } } },
    { id: "poz-presa", naziv: "Preša", moduli: ["dashboard", "proizvodnja"], karticeDozvole: { proizvodnja: { rezanje: { pristup: false, izmjene: false } } } },
    { id: "poz-citac", naziv: "Samo čita", moduli: ["dashboard", "proizvodnja"], karticeDozvole: { proizvodnja: { savijanje: { pristup: true, izmjene: false }, rezanje: { pristup: true, izmjene: false } } } },
    { id: "poz-ured", naziv: "Ured", moduli: ["dashboard"] },
  ],
  projekti: [{ id: "p1", sifra: "RN 199-01", naziv: "Kupaonice test", status: "U izradi", koristiNormativ: true, stavkeKomplet: [{ id: "s1", oznaka: "A1-TK", komada: 3 }],
    isporuke: [{ id: "i1", grupa: "stavkeKomplet", stavkaId: "s1", komada: 1, datum: SUTRA, isporuceno: false }, { id: "i2", grupa: "stavkeKomplet", stavkaId: "s1", komada: 1, datum: "2099-01-15", isporuceno: false }] }],
  slobodniZadaci: [],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-pracenje-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: TAJNA, DATABASE_URL: "fake://lokalno", MOST_TOKEN: MOST, SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); p.kill(); };
const dnevnik = [];
p.stdout.on("data", (d) => dnevnik.push(String(d)));
p.stderr.on("data", (d) => dnevnik.push(String(d)));
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const sirovo = Buffer.isBuffer(tijelo);
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": sirovo ? "application/octet-stream" : "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : sirovo ? tijelo : JSON.stringify(tijelo) });
    const buf = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(buf.toString("utf8")); } catch {}
    return { s: r.status, j };
  } catch (e) { return { s: "PREKID", j: null }; }
};
let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const pauza = (ms) => new Promise((r) => setTimeout(r, ms));
const MOSTH = { "X-Most-Token": MOST };
const kratko = (r) => `${r.s} ${JSON.stringify(r.j)?.slice(0, 200)}`;
const most = (vrsta, naziv, bajtovi) => h("PUT", `/api/most/kupaonice/datoteka?vrsta=${vrsta}&projektId=p1&naziv=${encodeURIComponent(naziv)}&putanja=Z%3A%2Ftest%2F${encodeURIComponent(naziv)}`, bajtovi, MOSTH);

(async () => {
  await pauza(1800);
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const V = await prijava("v1", "198.51.100.171"), L = await prijava("l1", "198.51.100.172"), B = await prijava("b1", "198.51.100.173"), C = await prijava("c1", "198.51.100.174"), U = await prijava("u1", "198.51.100.175");
  let r;

  console.log("— SheetMetal Excel preko mosta");
  r = await most("sheetmetal", "SheetMetal_Kolicine.xlsx", SM1);
  provjeri("prva verzija → aktivna", r.s === 200 && r.j.stanje === "aktivna" && /3 profila, 1 tipova kupaonica \(3 kom\)/.test(r.j.poruka), kratko(r));
  r = await most("sheetmetal", "SheetMetal_Kolicine.xlsx", SM1);
  provjeri("ista datoteka ponovno → ponovljeno, ništa novo", r.s === 200 && r.j.ponovljeno === true);
  r = await most("sheetmetal", "Krivi.xlsx", excel([["List1", [["Naziv", "Količina [kom]"], ["Pod", 3]]]]));
  provjeri("Excel bez kartica Ukupno/Detaljno → zapis s greškom (ne ruši)", r.s === 200 && r.j.stanje === "greska" && /Ukupno/.test(r.j.poruka), kratko(r));
  r = await h("PUT", "/api/most/kupaonice/datoteka?vrsta=sheetmetal&projektId=p1&naziv=x.xlsx", SM1, {});
  provjeri("bez tokena mosta → 401", r.s === 401);
  r = await h("PUT", "/api/most/kupaonice/datoteka?vrsta=sheetmetal&projektId=nema&naziv=x.xlsx", SM2, MOSTH);
  provjeri("nepoznat projekt → 404", r.s === 404, kratko(r));
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, V);
  provjeri("projekt: aktivna verzija s profilima i tipovima", r.s === 200 && r.j.aktivna?.podaci?.profili?.length === 3 && r.j.aktivna.podaci.tipovi[0].brojSklopova === 3 && !r.j.ceka, kratko(r));
  r = await most("sheetmetal", "SheetMetal_Kolicine.xlsx", SM2);
  provjeri("druga verzija → čeka potvrdu", r.s === 200 && r.j.stanje === "ceka" && /čeka potvrdu/.test(r.j.poruka), kratko(r));
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, V);
  const vid = r.j?.ceka?.id;
  provjeri("aktivna ostaje stara, nova čeka", r.j?.aktivna?.podaci?.profili?.find((x) => x.naziv === "99-VP10A")?.ukupno === 30 && r.j?.ceka?.podaci?.profili?.find((x) => x.naziv === "99-VP10A")?.ukupno === 40);
  r = await h("POST", `/api/pracenje/projekt/p1/verzija/${vid}`, { odluka: "prihvati" }, C);
  provjeri("tko ne mijenja projekte ne prihvaća verziju → 403", r.s === 403);
  r = await h("POST", `/api/pracenje/projekt/p1/verzija/${vid}`, { odluka: "prihvati" }, V);
  provjeri("prihvat → nova aktivna, stara zamijenjena", r.s === 200 && r.j.aktivna?.id === vid && !r.j.ceka && r.j.povijest.some((x) => x.stanje === "zamijenjena"), kratko(r));
  r = await h("POST", `/api/pracenje/projekt/p1/verzija/${vid}`, { odluka: "odbij" }, V);
  provjeri("odluka o verziji koja više ne čeka → 409", r.s === 409);
  r = await h("PUT", "/api/kupaonice/datoteka?vrsta=sheetmetal&projektId=p1&naziv=rucno.xlsx", excel([["Detaljno", DET(5)], ["Ukupno", UK(50).slice(0, 2)]]), V);
  provjeri("ručno učitavanje (preglednik) → čeka potvrdu", r.s === 200 && r.j.stanje === "ceka", kratko(r));
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, V);
  r = await h("POST", `/api/pracenje/projekt/p1/verzija/${r.j.ceka.id}`, { odluka: "odbij" }, V);
  provjeri("odbijena verzija: aktivna ostaje ista", r.s === 200 && r.j.aktivna?.id === vid && !r.j.ceka && r.j.povijest.some((x) => x.stanje === "odbijena"));

  console.log("— Postavke projekta");
  r = await h("PUT", "/api/pracenje/postavka", { projektId: "p1", vrsta: "veza", kljuc: "FB-Typ A1-TK (99)", vrijednost: "s1" }, V);
  provjeri("veza tipa → stranica", r.s === 200 && r.j.postavke.veze["FB-Typ A1-TK (99)"] === "s1", kratko(r));
  r = await h("PUT", "/api/pracenje/postavka", { projektId: "p1", vrsta: "zamjena", kljuc: "US3", vrijednost: ["99-KUO-H|1.25", "99-KUO-H|1.25", ""] }, V);
  provjeri("zamjena dijela iz nesta (bez ponavljanja i praznih)", r.s === 200 && JSON.stringify(r.j.postavke.zamjene.US3) === JSON.stringify(["99-KUO-H|1.25"]));
  r = await h("PUT", "/api/pracenje/postavka", { projektId: "p1", vrsta: "zamjena", kljuc: "US3", vrijednost: null }, V);
  provjeri("brisanje postavke", r.s === 200 && !r.j.postavke.zamjene.US3);
  r = await h("PUT", "/api/pracenje/postavka", { projektId: "p1", vrsta: "veza", kljuc: "x", vrijednost: "s1" }, C);
  provjeri("postavke mijenja samo tko mijenja projekte → 403", r.s === 403);
  r = await h("PUT", "/api/pracenje/postavka", { projektId: "", vrsta: "globalno", kljuc: "pragRezanje", vrijednost: 2 }, V);
  provjeri("globalni prag rezanja", r.s === 200);
  r = await h("PUT", "/api/pracenje/postavka", { projektId: "", vrsta: "globalno", kljuc: "primatelji", vrijednost: ["v1", "l1", "b1"] }, V);
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, V);
  provjeri("globalno: prag 2, najviše 2 primatelja", r.j.globalno.pragRezanje === 2 && r.j.globalno.primatelji.length === 2, JSON.stringify(r.j.globalno));

  console.log("— Nestovi i kvačice");
  r = await most("nest", "1,50_199-01.xlsx", NEST());
  provjeri("nest 1,5 mm → aktivna, 2 nesta", r.s === 200 && r.j.stanje === "aktivna" && /2 nestova, 1.5 mm/.test(r.j.poruka), kratko(r));
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, L);
  const n2 = r.j?.nestovi?.[0]?.podaci?.nestovi?.[1];
  provjeri("operater lasera vidi nestove (otisak, dijelovi)", r.s === 200 && r.j.nestovi.length === 1 && n2?.nest === "Result2" && !!n2.otisak && r.j.prava.rezanje === true && r.j.prava.savijanje === false, kratko(r));
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 1.5, nest: "Result2", datumRezanja: "2026-12-17" }, B);
  provjeri("preša (bez Plana rezanja) ne kvači nest → 403", r.s === 403);
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 1.5, nest: "Result2" }, L);
  provjeri("kvačica bez datuma rezanja → 400", r.s === 400);
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 1.5, nest: "Result2", datumRezanja: "2026-12-17" }, L);
  provjeri("kvačica nesta Result2", r.s === 200 && r.j.kvacice.length === 1 && r.j.kvacice[0].nest === "Result2" && r.j.kvacice[0].upisaoId === "l1", kratko(r));
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 1.5, nest: "Result2", datumRezanja: "2026-12-17" }, L);
  provjeri("ponovljena kvačica istog nesta se ne udvostručuje", r.s === 200 && r.j.kvacice.length === 1);
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 1.5, nest: "Result9", datumRezanja: "2026-12-17" }, L);
  provjeri("nepostojeći nest → 404", r.s === 404);
  r = await most("nest", "1,50_199-01_rev1.xlsx", NEST([["", "0-0-3", "", "", "99-003", 3, 1.5, "DX51D", "1,5_mm_199-01"]]));
  provjeri("revizija nesta _rev1 → aktivna, stara zamijenjena", r.s === 200 && r.j.stanje === "aktivna" && /revizija 1/.test(r.j.poruka), kratko(r));
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, V);
  const novi2 = r.j.nestovi[0].podaci.nestovi[1];
  provjeri("promijenjen sadržaj Result2 → novi otisak (stara kvačica ne vrijedi za njega)", r.j.nestovi.length === 1 && r.j.nestovi[0].rev === 1 && novi2.otisak !== n2.otisak && r.j.kvacice[0].otisak === n2.otisak);
  r = await most("nest", "1,50_199-01.xlsx", NEST([["", "0-0-1", "", "", "Probni", 1, 1.5, "DX51D", "1,5_mm_199-01"]]));
  provjeri("starija revizija (bez _rev) nakon _rev1 → stariji, ne koristi se", r.s === 200 && r.j.stanje === "stariji", kratko(r));
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 1.5, nest: "Result2", datumRezanja: "2026-12-18" }, L);
  const kvNova = r.j?.kvacice?.find((k) => k.otisak === novi2.otisak);
  provjeri("kvačica novog sadržaja Result2", r.s === 200 && !!kvNova);
  r = await h("PUT", "/api/pracenje/postavka", { projektId: "", vrsta: "globalno", kljuc: "primatelji", vrijednost: ["v1"] }, V);
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, L);
  provjeri("prava: operater ne smije odznačiti, osoba sa zvonca smije", r.j.prava.odznacuje === false);
  r = await h("POST", `/api/pracenje/kvacica/${kvNova.id}/ponisti`, {}, C);
  provjeri("odznačavanje: tko nije na zvoncu → 403", r.s === 403);
  r = await h("POST", `/api/pracenje/kvacica/${kvNova.id}/ponisti`, {}, L);
  provjeri("operater ne može odznačiti ni svoju kvačicu odmah → 403", r.s === 403 && /Postavki upozorenja/.test(r.j?.error || ""), kratko(r));
  r = await h("POST", `/api/pracenje/kvacica/${kvNova.id}/ponisti`, {}, V);
  provjeri("osoba iz Postavki upozorenja odznačava", r.s === 200 && !r.j.kvacice.some((k) => k.id === kvNova.id) && r.j.prava.odznacuje === true);
  r = await h("PUT", "/api/pracenje/postavka", { projektId: "", vrsta: "globalno", kljuc: "primatelji", vrijednost: ["v1", "l1"] }, V);

  console.log("— Novi izvoz nesta (ploče)");
  const NOVI = (ploca1 = 3) => excel([
    ["Nest result info-Part list", [["Nest result info-Part list"], ["Nest Result1/2"], ["Thickness(mm)", "Material", "Number of cuts", "Plate width(mm)", "Plate length(mm)", "Nest Result Thumbnail"], ["2.00", "DX51D", String(ploca1), "1250.00", "2500.00"], ["Amount", "Part name"], ["4", "99-004"], ["1", "Lim-X"],
      ["Nest Result2/2"], ["Thickness(mm)", "Material", "Number of cuts", "Plate width(mm)", "Plate length(mm)", "Nest Result Thumbnail"], ["2.00", "DX51D", "1", "1500.00", "3000.00"], ["Amount", "Part name"], ["2", "99-004"]]],
    ["Summary-Part info", [["Summary-Part info"], ["Gas", "Thickness(mm)", "Material", "Marker", "Amount", "Contour Qty", "Marking contour Qty", "Bounding box width(mm)", "Bounding box length(mm)", "Part name"], ["N2", "2.00", "DX51D", "0", String(4 * ploca1 + 2), "1", "1", "1", "1", "99-004"], ["N2", "2.00", "DX51D", "0", String(ploca1), "1", "1", "1", "1", "Lim-X"]]],
  ]);
  r = await most("nest", "2,00_199-01.xlsx", NOVI());
  provjeri("novi izvoz → aktivna, 2 nesta, 2 mm, bez upozorenja", r.s === 200 && r.j.stanje === "aktivna" && /^2 nestova, 2 mm\.$/.test(r.j.poruka), kratko(r));
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, L);
  const f2 = r.j.nestovi.find((x) => x.debljina === 2);
  provjeri("nest Result1: 3 ploče 1250×2500, 4 kom po ploči = 12", f2?.podaci?.format === "ploce" && f2.podaci.nestovi[0].ponavljanja === 3 && f2.podaci.nestovi[0].ploca === "1250×2500" && f2.podaci.nestovi[0].dijelovi[0].qty === 12, JSON.stringify(f2?.podaci?.nestovi?.[0]));
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 2, nest: "Result1", ploca: 2, datumRezanja: "2026-12-18" }, L);
  provjeri("kvačica ploče 2/3", r.s === 200 && r.j.kvacice.some((k) => k.debljina === 2 && k.nest === "Result1" && k.ploca === 2), kratko(r));
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 2, nest: "Result1", ploca: 2, datumRezanja: "2026-12-18" }, L);
  provjeri("ista ploča dvaput → jedna kvačica", r.s === 200 && r.j.kvacice.filter((k) => k.debljina === 2).length === 1);
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 2, nest: "Result1", ploca: 4, datumRezanja: "2026-12-18" }, L);
  provjeri("ploča 4 kad nest ima 3 → 400", r.s === 400, kratko(r));
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 2, nest: "Result1", ploca: 1.5, datumRezanja: "2026-12-18" }, L);
  provjeri("ploča mora biti cijeli broj → 400", r.s === 400);
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 2, nest: "Result1", datumRezanja: "2026-12-18" }, L);
  provjeri("stara stranica (bez broja ploče) za nest s više ploča → 400 osvježite", r.s === 400 && /osvježite stranicu/i.test(r.j?.error || ""), kratko(r));
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 2, nest: "Result2", datumRezanja: "2026-12-18" }, L);
  provjeri("bez broja ploče za nest s jednom pločom = ploča 1", r.s === 200 && r.j.kvacice.some((k) => k.debljina === 2 && k.nest === "Result2" && k.ploca === 1));
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 2, nest: "Result1", ploca: 1, datumRezanja: "2026-12-18" }, L);
  provjeri("ploča 1 nesta Result1", r.s === 200 && r.j.kvacice.filter((k) => k.debljina === 2 && k.nest === "Result1").map((k) => k.ploca).sort().join() === "1,2");
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 2, nest: "Result1", ploce: [1, 2, 3, 3], datumRezanja: "2026-12-18" }, L);
  provjeri("sve preostale ploče odjednom (ploce) → 3 kvačice, bez dvostrukih", r.s === 200 && r.j.kvacice.filter((k) => k.debljina === 2 && k.nest === "Result1").map((k) => k.ploca).sort().join() === "1,2,3", kratko(r));
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 2, nest: "Result1", ploce: [3, 9], datumRezanja: "2026-12-18" }, L);
  provjeri("ploce s nepostojećom pločom → 400, ništa upisano", r.s === 400);
  const kv3 = (await h("GET", "/api/pracenje/projekt/p1", undefined, V)).j.kvacice.find((k) => k.debljina === 2 && k.ploca === 3);
  r = await h("POST", `/api/pracenje/kvacica/${kv3.id}/ponisti`, {}, V);
  provjeri("osoba sa zvonca odznačava ploču 3", r.s === 200 && r.j.kvacice.filter((k) => k.debljina === 2 && k.nest === "Result1").length === 2);
  r = await most("nest", "2,00_199-01.xlsx", NOVI(5));
  provjeri("isti naziv, više ploča (5) → nova datoteka aktivna", r.s === 200 && r.j.stanje === "aktivna", kratko(r));
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, L);
  const f3 = r.j.nestovi.find((x) => x.debljina === 2);
  provjeri("isti raspored ploče → isti otisak, kvačice ostaju (2 od 5)", f3.podaci.nestovi[0].ponavljanja === 5 && f3.podaci.nestovi[0].otisak === f2.podaci.nestovi[0].otisak && r.j.kvacice.filter((k) => k.debljina === 2 && k.nest === "Result1").length === 2);
  const DRUGI = excel([["Nest result info-Part list", [["Nest Result1/1"], ["Thickness(mm)", "Material", "Number of cuts", "Plate width(mm)", "Plate length(mm)"], ["2.00", "DX51D", "5", "1250.00", "2500.00"], ["Amount", "Part name"], ["6", "99-004"]]]]);
  r = await most("nest", "2,00_199-01_rev1.xlsx", DRUGI);
  provjeri("nova revizija s drugim rasporedom → upozorenje o 3 kvačice koje više ne vrijede", r.s === 200 && r.j.stanje === "aktivna" && /POZOR: 3 kvačica/.test(r.j.poruka), kratko(r));
  r = await h("GET", "/api/pracenje/nestovi", undefined, L);
  const n15 = r.j?.nestovi?.find((x) => x.debljina === 1.5), n20 = r.j?.nestovi?.find((x) => x.debljina === 2);
  provjeri("aktivni nestovi svih projekata (za Plan rezanja), s brojem ploča", r.s === 200 && r.j.nestovi.length === 2 && n15?.projektId === "p1" && n15.broj === 2 && n15.ploca === 2 && n20?.ploca === 5, kratko(r));

  console.log("— Zapisi savijanja");
  const zp = (id, extra = {}) => ({ zahtjevId: id, projektId: "p1", kljuc: "99-VP10A|1.5", komad: "L1", vrsta: "savijeno", kolicina: 10, operaterId: "b1", datumRada: "2026-12-17", izvor: "qr", ...extra });
  r = await h("POST", "/api/pracenje/zapisi", { zapisi: [zp("z1")] }, L);
  provjeri("operater lasera (bez kartice Savijanje) ne upisuje savijanje → 403", r.s === 403);
  r = await h("POST", "/api/pracenje/zapisi", { zapisi: [zp("z1")] }, C);
  provjeri("samo čitanje kartice Savijanje → 403", r.s === 403);
  r = await h("POST", "/api/pracenje/zapisi", { zapisi: [zp("z1"), zp("z2", { komad: "L2", kolicina: 8 })] }, B);
  provjeri("preša upisuje 2 zapisa", r.s === 200 && r.j.novih === 2, kratko(r));
  r = await h("POST", "/api/pracenje/zapisi", { zapisi: [zp("z1"), zp("z3", { kljuc: "US3|1.5", komad: "", kolicina: 4 })] }, B);
  provjeri("ponovljeni broj unosa (z1) se ne broji dvaput", r.s === 200 && r.j.novih === 1 && r.j.ponovljenih === 1);
  r = await h("POST", "/api/pracenje/zapisi", { zapisi: [zp("z4", { kljuc: "NEMA|1" })] }, B);
  provjeri("profil koji nije u aktivnom popisu → 400", r.s === 400 && /nije u aktivnom popisu/.test(r.j?.error || ""));
  r = await h("POST", "/api/pracenje/zapisi", { zapisi: [zp("z5", { kolicina: -3 })] }, B);
  provjeri("negativna količina za savijanje → 400 (samo korekcija smije)", r.s === 400);
  r = await h("POST", "/api/pracenje/zapisi", { zapisi: [zp("z6", { vrsta: "korekcija", kolicina: -2, komad: "" })] }, B);
  provjeri("korekcija −2", r.s === 200 && r.j.novih === 1);
  r = await h("POST", "/api/pracenje/zapisi", { zapisi: [zp("z7", { vrsta: "ostalo", projektId: "", kljuc: "", tekst: "" })] }, B);
  provjeri("ostalo savijanje bez opisa → 400", r.s === 400);
  r = await h("POST", "/api/pracenje/zapisi", { zapisi: [zp("z7", { vrsta: "ostalo", projektId: "", kljuc: "", komad: "", tekst: "RN 40-04-12 kutnik 50x50" })] }, B);
  provjeri("ostalo savijanje (izvan kupaonica)", r.s === 200 && r.j.novih === 1);
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, V);
  provjeri("projekt vidi 4 zapisa (ostalo nije vezano uz projekt)", r.s === 200 && r.j.zapisi.length === 4 && r.j.zapisi.every((z) => z.upisao === "Test Presa"));
  r = await h("GET", "/api/pracenje/zapisi?od=2026-12-17&do=2026-12-17", undefined, B);
  provjeri("dnevni pregled: 5 zapisa (s ostalim)", r.s === 200 && r.j.zapisi.length === 5);
  const z1 = r.j.zapisi.find((z) => z.komad === "L1");
  r = await h("POST", `/api/pracenje/zapisi/${z1.id}/ponisti`, {}, C);
  provjeri("tuđi zapis ne poništava tko samo čita → 403", r.s === 403);
  r = await h("POST", `/api/pracenje/zapisi/${z1.id}/ponisti`, {}, B);
  provjeri("preša poništava svoj zapis (ostaje u povijesti kao poništen)", r.s === 200);
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, V);
  provjeri("poništeni zapis je i dalje u popisu, označen", r.j.zapisi.find((z) => z.id === z1.id)?.ponisteno && r.j.zapisi.find((z) => z.id === z1.id)?.ponistio === "Test Presa");
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, U);
  provjeri("bez pristupa projektima ni proizvodnji → 403", r.s === 403);
  r = await h("GET", "/api/pracenje/projekt/p1");
  provjeri("bez prijave → 401", r.s === 401);

  console.log("— Sažetak i jutarnje zvonce");
  r = await h("GET", "/api/pracenje/sazetak", undefined, V);
  const sz = r.j?.projekti?.find((x) => x.projektId === "p1");
  provjeri("sažetak: isporuka sutra kojoj fale profili → kritično", r.s === 200 && sz?.upozorenja?.[0]?.razina === "kriticno" && sz.upozorenja[0].datum === SUTRA && sz.nepovezanih === 0, kratko(r));
  r = await h("POST", "/api/pracenje/zvonce", {}, B);
  provjeri("zvonce ručno pokreće samo tko mijenja projekte → 403", r.s === 403);
  r = await h("POST", "/api/pracenje/zvonce", {}, V);
  provjeri("zvonce: zadatak za 2 primatelja", r.s === 200 && r.j.poslano === 2 && r.j.projekata === 1, kratko(r));
  r = await h("GET", "/api/data/slobodniZadaci", undefined, V);
  const zz = (r.j || []).filter((x) => x.pracenjeKljuc === "pracenje|p1");
  provjeri("zadatak u zvoncu (sustav) s rokom u nazivu — voditelj vidi svoj (zadatke drugih vide samo upravitelji)", zz.length === 1 && zz[0].zadaoId === "sustav" && zz[0].dodijeljenoId === "v1" && /RN 199-01/.test(zz[0].naziv) && /fali 2 profila/.test(zz[0].naziv), JSON.stringify(zz.map((x) => x.naziv)));
  r = await h("POST", "/api/pracenje/zvonce", {}, V);
  r = await h("GET", "/api/data/slobodniZadaci", undefined, V);
  provjeri("ponovno zvonce ažurira isti zadatak (ne gomila)", (r.j || []).filter((x) => x.pracenjeKljuc === "pracenje|p1").length === 1);

  console.log("— Ispravci nakon provjere");
  r = await h("PUT", "/api/kupaonice/datoteka?vrsta=nest&projektId=p1&naziv=1,50_199-01_rev9.xlsx", NEST(), B);
  provjeri("ručno učitavanje nesta: Proizvodnja (bez izmjena projekata) → 403", r.s === 403, kratko(r));
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, V);
  const aktV = r.j.aktivna;
  const istiSadrzaj = excel([["Ukupno", UK(40).map((x, i) => (i === 2 ? ["US3", "1.5 mm", 16, "", "US3", "", "99-002"] : i === 3 ? ["99-KUO-H", "1.25 mm", 4, "", "99-003", "", "99-003"] : x))], ["Detaljno", DET(4)]]);
  r = await most("sheetmetal", "SheetMetal_Kolicine.xlsx", istiSadrzaj);
  provjeri("ponovno spremljen Excel s istim sadržajem → 'ista', ne traži potvrdu", r.s === 200 && r.j.stanje === "ista", kratko(r));
  r = await most("nest", "1,00_199-02.xlsx", excel([["Result1-1_mm_199-02-  DX51D", [NH, ["", "0-0-1", "", "", "99-003", 3, 1, "DX51D", "1_mm_199-02"]]]]));
  provjeri("nest drugog projekta (Job Name 199-02) u mapi RN 199-01 → greška", r.s === 200 && r.j.stanje === "greska" && /199-02/.test(r.j.poruka), kratko(r));
  r = await most("nest", "1,50_199-01_B.xlsx", excel([["Result1-1,5_mm_199-01-  DX51D", [NH, ["", "0-0-3", "", "", "99-003", 3, 1.5, "DX51D", "1,5_mm_199-01"]]]]));
  provjeri("druga nest datoteka iste debljine (drugi posao) vrijedi usporedo", r.s === 200 && r.j.stanje === "aktivna");
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, V);
  const nB = r.j.nestovi.find((f) => /_B/.test(f.naziv));
  provjeri("dvije aktivne nest datoteke 1,5 mm", r.j.nestovi.filter((f) => f.debljina === 1.5).length === 2 && !!nB);
  r = await h("POST", "/api/pracenje/kvacica", { projektId: "p1", debljina: 1.5, nest: "Result1", datumRezanja: "2026-12-18", datotekaId: nB.id }, L);
  provjeri("kvačica nesta iz druge datoteke (datotekaId)", r.s === 200 && r.j.kvacice.some((k) => k.nest === "Result1" && k.otisak === nB.podaci.nestovi[0].otisak));
  r = await h("POST", `/api/pracenje/datoteka/${nB.id}/aktivnost`, { projektId: "p1", aktivna: false }, L);
  provjeri("isključivanje nest datoteke samo tko mijenja projekte → 403", r.s === 403);
  r = await h("POST", `/api/pracenje/datoteka/${nB.id}/aktivnost`, { projektId: "p1", aktivna: false }, V);
  provjeri("isključena nest datoteka više ne vrijedi", r.s === 200 && !r.j.nestovi.some((f) => f.id === nB.id));
  r = await h("POST", `/api/pracenje/datoteka/${nB.id}/aktivnost`, { projektId: "p1", aktivna: true }, V);
  provjeri("vraćena kao aktivna", r.s === 200 && r.j.nestovi.some((f) => f.id === nB.id));
  r = await most("sheetmetal", "SheetMetal_Kolicine.xlsx", SM1);
  provjeri("vraćena stara datoteka (bila zamijenjena) obrađuje se ponovno → čeka potvrdu", r.s === 200 && r.j.stanje === "ceka" && !r.j.ponovljeno, kratko(r));
  r = await h("GET", "/api/pracenje/projekt/p1", undefined, V);
  r = await h("POST", `/api/pracenje/projekt/p1/verzija/${r.j.ceka.id}`, { odluka: "prihvati", preimenovanja: { "STARI|1.5": "99-VP10A|1.5", "X|1": "NEMA|1" } }, V);
  provjeri("prihvat s preimenovanjem (samo prema profilima nove verzije)", r.s === 200 && r.j.postavke.preimenovanja["STARI|1.5"] === "99-VP10A|1.5" && !r.j.postavke.preimenovanja["X|1"], kratko(r));
  r = await h("PUT", "/api/pracenje/postavka", { projektId: "", vrsta: "globalno", kljuc: "zadnjeZvonce", vrijednost: null }, V);
  provjeri("brisanje nepoznate globalne postavke → 400", r.s === 400);
  r = await h("PUT", "/api/pracenje/postavka", { projektId: "", vrsta: "globalno", kljuc: "primatelji", vrijednost: ["v1"] }, V);
  r = await h("POST", "/api/pracenje/zvonce", {}, V);
  r = await h("GET", "/api/data/slobodniZadaci", undefined, V);
  provjeri("zvonce i dalje za v1 (otvoren zadatak se ažurira)", (r.j || []).filter((x) => x.pracenjeKljuc === "pracenje|p1" && !x.izvrseno).length === 1);
  r = await h("PUT", "/api/pracenje/postavka", { projektId: "", vrsta: "globalno", kljuc: "primatelji", vrijednost: ["l1"] }, V);
  r = await h("POST", "/api/pracenje/zvonce", {}, V);
  r = await h("GET", "/api/data/slobodniZadaci", undefined, V);
  provjeri("osoba maknuta s popisa zvonca → njezin zadatak zatvara sustav", (r.j || []).filter((x) => x.pracenjeKljuc === "pracenje|p1" && x.dodijeljenoId === "v1").every((x) => x.izvrseno && x.izvrsioId === "sustav") && (r.j || []).some((x) => x.pracenjeKljuc === "pracenje|p1"), JSON.stringify((r.j || []).filter((x) => x.pracenjeKljuc).map((x) => [x.dodijeljenoId, x.izvrseno])));

  console.log(`\nRezultat: ${ok} prošlo, ${lose} palo.`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
