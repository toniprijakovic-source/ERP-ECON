// Plan kupaonica i Typenaufstellung (lib/kupaonice.js): koje datoteke most šalje ERP-u (samo plan u korijenu mape termina, bez kolegnih A3 i
// podmapa; Typenaufstellung u korijenu mape projekta), ista datoteka se šalje jednom, promijenjena ponovno, greška se ponavlja tek nakon 30 min,
// probni način ništa ne šalje. Na Z: se jedino stariji planovi iz korijena mape termina premještaju u =OUT= (aktualni ostaje, ništa se ne
// prepisuje: isti sadržaj u =OUT= → kopija iz korijena se uklanja, drukčiji → _v2), ostale datoteke se ne diraju. Svi podaci su izmišljeni.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { obradiKupaonice, jePlan, jeTypen, premjestiStarijePlanove, datumPlana, datotekeNarudzbi, datotekeSheetMetala, datotekeNestova, jeSheetMetal } from "../lib/kupaonice.js";

let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };
const baza = fs.mkdtempSync(path.join(os.tmpdir(), "econ-kupaonice-"));
const pisi = (rel, sadrzaj) => { const f = path.join(baza, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, sadrzaj); return f; };
const popisSvega = () => { const out = []; const idi = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const p = path.join(d, e.name); if (e.isDirectory()) idi(p); else out.push(`${p}:${fs.statSync(p).size}`); }); idi(path.join(baza, "projekti")); return out.sort().join("|"); };

try {
  provjeri(jePlan("Plan Proizvodnje - 08.12.2026.pdf") && jePlan("PlanProizvodnje-13.04.2026.pdf") && jePlan("Plan proizvodnje 25.05.2026.PDF"), "nazivi planova kupca");
  provjeri(!jePlan("Plan_Proizvodnje_20_11_2026_A3.pdf") && !jePlan("Plan_Proizvodnje_19_10_2026_tablice.pdf") && !jePlan("Plan proizvodnje.msg") && !jePlan("Produktionsplan 2026.xlsx"), "kolegini A3, tablice, poruke i Excel se ne šalju");
  provjeri(jeTypen("Typenaufstellung Test V4.pdf") && jeTypen("Badtypenaufstellung_Fertigbäder_Test_REV02.pdf") && jeTypen("Specifikacija -Fertigbäder_Test – ECON.xlsx") && !jeTypen("~$Typenaufstellung.xlsx") && !jeTypen("FRK Typ B3.pdf"), "nazivi Typenaufstellunga");

  const korijen = path.join(baza, "projekti");
  pisi("projekti/RN 180 - termini isporuke/Plan Proizvodnje - 01.12.2026.pdf", "%PDF-1.4 plan 1");
  pisi("projekti/RN 180 - termini isporuke/Plan_Proizvodnje_01_12_2026_A3.pdf", "%PDF-1.4 a3");
  pisi("projekti/RN 180 - termini isporuke/=OUT=/Plan Proizvodnje - 01.11.2026.pdf", "%PDF-1.4 stari");
  pisi("projekti/RN 180-900_Kupac_Test (500-99)/Typenaufstellung Test.xlsx", "PK izmisljeno");
  pisi("projekti/RN 180-900_Kupac_Test (500-99)/3d/FRK Typ A.pdf", "%PDF-1.4 nacrt");
  pisi("projekti/RN 180-900_Kupac_Test (500-99)/Podmapa/Typenaufstellung stara.pdf", "%PDF-1.4 podmapa");
  const prije = popisSvega();

  const poslano = [];
  const api = async (m, ruta) => { if (ruta === "/api/most/kupaonice/projekti") return { projekti: [{ id: "p1", sifra: "RN 180-900", mapa: "" }, { id: "p2", sifra: "RN 180-901", mapa: "" }] }; throw new Error(ruta); };
  let odgovor = () => ({ id: "x", stanje: "primijenjen", poruka: "ok" });
  const posalji = async (ruta, bajtovi) => { poslano.push({ ruta, bajtovi: bajtovi.toString() }); return odgovor(ruta); };
  const datotekaStanja = path.join(baza, "kupaonice-stanje.json");
  const okolina = { korijen: [korijen, path.join(baza, "nepostojeci")], postavke: {}, probno: false };
  const zapis = [];
  const log = (...a) => zapis.push(a.join(" "));

  await obradiKupaonice(api, posalji, okolina, log, { datotekaStanja });
  const plan = poslano.filter((p) => /vrsta=plan/.test(p.ruta));
  const typen = poslano.filter((p) => /vrsta=typen/.test(p.ruta));
  provjeri(plan.length === 1 && plan[0].bajtovi === "%PDF-1.4 plan 1" && /naziv=Plan\+Proizvodnje\+-\+01\.12\.2026\.pdf/.test(plan[0].ruta), "poslan samo plan iz korijena mape termina (bez A3 i =OUT=)");
  provjeri(typen.length === 1 && /projektId=p1/.test(typen[0].ruta) && typen[0].bajtovi === "PK izmisljeno", "Typenaufstellung iz korijena mape projekta (bez nacrta i podmapa), projekt bez mape preskočen");
  provjeri(/izmijenjena=\d{4}-\d{2}-\d{2}T/.test(plan[0].ruta), "šalje se i vrijeme izmjene datoteke");

  poslano.length = 0;
  await obradiKupaonice(api, posalji, okolina, log, { datotekaStanja });
  provjeri(poslano.length === 0, "ista datoteka se ne šalje ponovno");

  pisi("projekti/RN 180 - termini isporuke/Plan Proizvodnje - 01.12.2026.pdf", "%PDF-1.4 plan 1 izmijenjen");
  await obradiKupaonice(api, posalji, okolina, log, { datotekaStanja });
  provjeri(poslano.length === 1 && poslano[0].bajtovi === "%PDF-1.4 plan 1 izmijenjen", "promijenjena datoteka se šalje ponovno");

  pisi("projekti/RN 180 - termini isporuke/Plan Proizvodnje - 08.12.2026.pdf", "%PDF-1.4 plan 2");
  poslano.length = 0;
  odgovor = () => { throw new Error("PUT /api/most/kupaonice/datoteka → 503"); };
  const sada = Date.now();
  await obradiKupaonice(api, posalji, okolina, log, { datotekaStanja, sada });
  await obradiKupaonice(api, posalji, okolina, log, { datotekaStanja, sada: sada + 60_000 });
  provjeri(poslano.length === 1 && zapis.filter((z) => /nije uspjelo/.test(z)).length === 1, "greška slanja: zapis jednom, bez ponavljanja odmah");
  odgovor = () => ({ id: "y", stanje: "primijenjen", poruka: "ok" });
  await obradiKupaonice(api, posalji, okolina, log, { datotekaStanja, sada: sada + 31 * 60_000 });
  provjeri(poslano.length === 2, "nakon 30 minuta se pokušava ponovno");

  pisi("projekti/RN 180 - termini isporuke/Plan Proizvodnje - 15.12.2026.pdf", "%PDF-1.4 plan 3");
  poslano.length = 0;
  await obradiKupaonice(api, posalji, { ...okolina, probno: true }, log, { datotekaStanja });
  provjeri(poslano.length === 0 && zapis.some((z) => /\[PROBNO\]/.test(z)), "probni način ništa ne šalje ERP-u");

  await obradiKupaonice(api, posalji, okolina, log, { datotekaStanja, sada: sada + 62 * 60_000 }); // pravi krug nakon probnog
  const termini = path.join(korijen, "RN 180 - termini isporuke");
  const uKorijenu = fs.readdirSync(termini).filter((x) => x !== "=OUT=").sort();
  const uOut = fs.readdirSync(path.join(termini, "=OUT=")).sort();
  provjeri(JSON.stringify(uKorijenu) === JSON.stringify(["Plan Proizvodnje - 15.12.2026.pdf"]), "u korijenu ostaje samo aktualni (najnoviji) plan: " + uKorijenu.join(", "));
  provjeri(uOut.includes("Plan Proizvodnje - 01.12.2026.pdf") && uOut.includes("Plan_Proizvodnje_01_12_2026_A3.pdf") && uOut.includes("Plan Proizvodnje - 08.12.2026.pdf") && uOut.includes("Plan Proizvodnje - 01.11.2026.pdf"), "stariji planovi i njihov A3 premješteni u =OUT= (ono što je bilo ostaje)");
  provjeri(fs.existsSync(path.join(korijen, "RN 180-900_Kupac_Test (500-99)", "Typenaufstellung Test.xlsx")), "mape projekata se ne diraju");

  // ---------- premještanje: pojedinosti ----------
  provjeri(datumPlana("Plan Proizvodnje - 08.12.2026.pdf") === "2026-12-08" && datumPlana("Plan_Proizvodnje_20_11_2026_A3.pdf") === "2026-11-20" && datumPlana("PlanProizvodnje-31.3.2026.pdf") === "2026-03-31" && datumPlana("Plan proizvodnje.msg") === "", "datum plana iz naziva");
  const m2 = path.join(baza, "m2");
  const pisiM = (ime, sadrzaj) => { fs.mkdirSync(path.dirname(path.join(m2, ime)), { recursive: true }); fs.writeFileSync(path.join(m2, ime), sadrzaj); };
  pisiM("Plan Proizvodnje - 20.11.2026.pdf", "%PDF stari");
  pisiM("Plan_Proizvodnje_20_11_2026_A3.pdf", "%PDF A3 isti");
  pisiM("=OUT=/Plan_Proizvodnje_20_11_2026_A3.pdf", "%PDF A3 isti");
  pisiM("=OUT=/Plan Proizvodnje - 20.11.2026.pdf", "%PDF neki drugi");
  pisiM("Plan Proizvodnje - 08.12.2026.pdf", "%PDF novi");
  pisiM("Plan_Proizvodnje_08_12_2026_A3.pdf", "%PDF novi A3");
  pisiM("Produktionsplan 2026.xlsx", "PK");
  pisiM("Plan proizvodnje.msg", "poruka");
  pisiM("Thumbs.db", "x");
  const zapis2 = [];
  const probno = premjestiStarijePlanove(m2, { probno: true, log: (x) => zapis2.push(x) });
  provjeri(probno.premjesteno === 0 && fs.existsSync(path.join(m2, "Plan Proizvodnje - 20.11.2026.pdf")) && zapis2.some((x) => /\[PROBNO\]/.test(x)), "probni način ništa ne premješta");
  const r2 = premjestiStarijePlanove(m2, { log: (x) => zapis2.push(x) });
  const k2 = fs.readdirSync(m2).filter((x) => x !== "=OUT=").sort();
  provjeri(r2.premjesteno === 1 && r2.uklonjeno === 1, "jedan premješten, jedan uklonjen kao isti: " + JSON.stringify(r2));
  provjeri(JSON.stringify(k2) === JSON.stringify(["Plan Proizvodnje - 08.12.2026.pdf", "Plan proizvodnje.msg", "Plan_Proizvodnje_08_12_2026_A3.pdf", "Produktionsplan 2026.xlsx", "Thumbs.db"]), "aktualni plan, A3 i ostale datoteke ostaju: " + k2.join(", "));
  provjeri(fs.readFileSync(path.join(m2, "=OUT=", "Plan Proizvodnje - 20.11.2026.pdf"), "utf8") === "%PDF neki drugi" && fs.readFileSync(path.join(m2, "=OUT=", "Plan Proizvodnje - 20.11.2026_v2.pdf"), "utf8") === "%PDF stari", "drukčiji sadržaj istog imena: postojeći se ne prepisuje, novi ide kao _v2");
  provjeri(fs.readFileSync(path.join(m2, "=OUT=", "Plan_Proizvodnje_20_11_2026_A3.pdf"), "utf8") === "%PDF A3 isti", "isti sadržaj u =OUT= ostaje netaknut");
  const r3 = premjestiStarijePlanove(m2, { log: () => {} });
  provjeri(r3.premjesteno === 0 && r3.uklonjeno === 0, "drugi krug: nema više ništa za premjestiti");

  // ---- narudžba kupca iz PDF-a (samo projekti s oznakom narudzbaIzPdfa)
  const kn = path.join(baza, "narudzbe");
  const pisiN = (rel, sadrzaj) => { const f = path.join(kn, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, sadrzaj); };
  pisiN("RN 180-910_BO_Test (500-91)/01 Narudžba/NA1-1052609991.pdf", "%PDF nar 1");
  pisiN("RN 180-910_BO_Test (500-91)/01 Narudžba/Thumbs.db", "x");
  pisiN("RN 180-910_BO_Test (500-91)/01 Narudžba/Narudzba.msg", "poruka");
  pisiN("RN 180-910_BO_Test (500-91)/01 Narudžba/Stare/NA1-stara.pdf", "%PDF podmapa");
  pisiN("RN 180-910_BO_Test (500-91)/Narudžbenica/NA1-1052609992.pdf", "%PDF nar 2");
  pisiN("RN 180-910_BO_Test (500-91)/02 Nacrti/NA1-nacrt.pdf", "%PDF nacrt");
  pisiN("RN 180-910_BO_Test (500-91)/NA1-u-korijenu.pdf", "%PDF korijen");
  pisiN("RN 180-911_Drugi (500-92)/01 Narudžba/NA1-1052609993.pdf", "%PDF drugi kupac");
  const nazivi = datotekeNarudzbi(path.join(kn, "RN 180-910_BO_Test (500-91)")).map((d) => d.naziv).sort();
  provjeri(JSON.stringify(nazivi) === JSON.stringify(["NA1-1052609991.pdf", "NA1-1052609992.pdf"]), "narudžbe: PDF-ovi iz podmapa \"…Narudžb…\" (bez podmapa, nacrta, korijena, .msg): " + nazivi.join(", "));
  const poslanoN = [];
  let stanjeOdg = "greska";
  const apiN = async () => ({ projekti: [{ id: "pn1", sifra: "RN 180-910", mapa: "", narudzbaIzPdfa: true }, { id: "pn2", sifra: "RN 180-911", mapa: "", narudzbaIzPdfa: false }] });
  const posaljiN = async (ruta) => { poslanoN.push(ruta); return { id: "n", stanje: /1052609991/.test(decodeURIComponent(ruta)) ? stanjeOdg : "postoji", poruka: "Narudžba nije upisana — test" }; };
  const okN = { korijen: [kn], postavke: {}, probno: false };
  const stanjeN = path.join(baza, "kupaonice-stanje-n.json");
  const zapisN = [];
  const t0 = Date.now();
  await obradiKupaonice(apiN, posaljiN, okN, (x) => zapisN.push(x), { datotekaStanja: stanjeN, sada: t0 });
  provjeri(poslanoN.length === 2 && poslanoN.every((r) => /vrsta=narudzba/.test(r) && /projektId=pn1/.test(r)), "narudžbe se šalju samo za projekt B&O Prelog: " + poslanoN.length);
  await obradiKupaonice(apiN, posaljiN, okN, (x) => zapisN.push(x), { datotekaStanja: stanjeN, sada: t0 + 60_000 });
  provjeri(poslanoN.length === 2, "drugi krug odmah: ništa se ne šalje ponovno");
  await obradiKupaonice(apiN, posaljiN, okN, (x) => zapisN.push(x), { datotekaStanja: stanjeN, sada: t0 + 31 * 60_000 });
  provjeri(poslanoN.length === 3 && /1052609991/.test(decodeURIComponent(poslanoN[2])), "narudžba s greškom u ERP-u ponovno se šalje nakon 30 min");
  provjeri(zapisN.filter((x) => /1052609991/.test(x)).length === 1, "ista poruka greške ispisuje se jednom");
  stanjeOdg = "upisana";
  await obradiKupaonice(apiN, posaljiN, okN, (x) => zapisN.push(x), { datotekaStanja: stanjeN, sada: t0 + 62 * 60_000 });
  await obradiKupaonice(apiN, posaljiN, okN, (x) => zapisN.push(x), { datotekaStanja: stanjeN, sada: t0 + 93 * 60_000 });
  provjeri(poslanoN.length === 4, "nakon upisa se više ne šalje: " + poslanoN.length);

  // ---------------- praćenje izrade: SheetMetal i nestovi
  provjeri(jeSheetMetal("SheetMetal_Kolicine.xlsx") && jeSheetMetal("Sheetmetal Kolicine_180-99.xlsx") && jeSheetMetal("SheetMetal_Količine_rev1.xlsx") && !jeSheetMetal("~$SheetMetal_Kolicine.xlsx") && !jeSheetMetal("Kolicine.xlsx") && !jeSheetMetal("SheetMetal_Kolicine (2).xlsx") && !jeSheetMetal("SheetMetal_Kolicine_STARO.xlsx"), "naziv SheetMetal Excela (bez kopija)");
  const kp = path.join(baza, "pracenje");
  const pp = (rel, s) => { const f = path.join(kp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
  const P = "RN 180-920_Test (500-99)";
  const sm = pp(`${P}/02 Nacrti/Za proizvodnju/Stranice/SheetMetal_Kolicine.xlsx`, "PK sm");
  pp(`${P}/02 Nacrti/Za proizvodnju/Stranice/=OUT=/SheetMetal_Kolicine.xlsx`, "PK stari");
  pp(`${P}/02 Nacrti/Za proizvodnju/Stare revizije/SheetMetal_Kolicine.xlsx`, "PK stara rev");
  const n1 = pp(`${P}/02 Nacrti/Laser za limove/1,00_180-920.xlsx`, "PK nest");
  pp(`${P}/02 Nacrti/Laser za limove/~$1,00_180-920.xlsx`, "lock");
  pp(`${P}/02 Nacrti/Laser za limove/Lim10.DXF`, "dxf");
  pp(`${P}/02 Nacrti/Laser za limove/stari/1,25_180-920.xlsx`, "PK podmapa");
  const staro = new Date(Date.now() - 10 * 60_000);
  for (const f of [sm, n1]) fs.utimesSync(f, staro, staro);
  provjeri(datotekeSheetMetala(path.join(kp, P)).map((d) => d.naziv).join() === "SheetMetal_Kolicine.xlsx", "SheetMetal samo iz Stranice (bez =OUT= i Stare revizije)");
  provjeri(datotekeNestova(path.join(kp, P)).map((d) => d.naziv).join() === "1,00_180-920.xlsx", "nestovi: .xlsx iz Laser za limove (bez ~$, DXF i podmapa)");
  provjeri(datotekeSheetMetala(path.join(kp, "nema")).length === 0, "projekt bez mape → ništa");
  const n2 = pp(`${P}/02 Nacrti/Laser za limove/1,25_180-920.xlsx`, "PK upravo spremljen");
  provjeri(!datotekeNestova(path.join(kp, P)).some((d) => d.naziv === "1,25_180-920.xlsx"), "datoteka mijenjana prije manje od 2 min se još ne šalje");
  fs.utimesSync(n2, staro, staro);
  const poslanoP = [];
  const apiP = async () => ({ projekti: [{ id: "pp1", sifra: "RN 180-920", mapa: "" }] });
  await obradiKupaonice(apiP, async (ruta) => { poslanoP.push(decodeURIComponent(ruta)); return { id: "x", stanje: "aktivna", poruka: "ok" }; }, { korijen: [kp], postavke: {}, probno: false }, () => {}, { datotekaStanja: path.join(baza, "st-p.json") });
  provjeri(poslanoP.filter((r) => /vrsta=sheetmetal/.test(r) && /projektId=pp1/.test(r)).length === 1 && poslanoP.filter((r) => /vrsta=nest/.test(r)).length === 2, "most šalje 1 SheetMetal i 2 nesta: " + poslanoP.length);
} catch (e) {
  console.error(e);
  neuspjeh++;
} finally {
  fs.rmSync(baza, { recursive: true, force: true });
}
console.log(neuspjeh ? `\n${neuspjeh} provjera NIJE prošlo.` : "\nSve provjere prošle.");
process.exit(neuspjeh ? 1 : 0);
