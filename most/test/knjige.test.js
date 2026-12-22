// Tablice knjigovodstva: most šalje specifikaciju i knjigu ulaznih samo kad se datoteka promijeni, čita ih u zasebnom procesu (ovdje zamjena),
// greška čitanja se bilježi jednom i ne ruši krug, nepostojeća datoteka se preskače, u siječnju se gleda i prošla godina. Svi podaci izmišljeni.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { obradiKnjige, procitajTablicu } from "../lib/knjige.js";

let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };
const baza = fs.mkdtempSync(path.join(os.tmpdir(), "econ-knjige-"));
try {
  fs.writeFileSync(path.join(baza, "spec-2026.xls"), "A");
  fs.writeFileSync(path.join(baza, "racuni-2026.xlsx"), "B");
  const poslano = [], zapisnik = [];
  let pad = false;
  const api = async (m, ruta, tijelo) => {
    if (ruta === "/api/most/knjige/postavke") return { vrste: ["izlazni", "ulazni"] };
    poslano.push(tijelo); return { stanje: "novi" };
  };
  const citaj = async (dat, list) => { if (pad) throw new Error("Datoteka je oštećena."); return { list, redovi: [[path.basename(dat), list]] }; };
  const okolina = { datotekaStanjaKnjiga: path.join(baza, "stanje.json"), knjige: { izlazni: path.join(baza, "spec-{god}.xls"), ulazni: path.join(baza, "racuni-{god}.xlsx") } };
  const log = (...a) => zapisnik.push(a.join(" "));
  const prosinac = new Date("2026-12-22T10:00:00");

  let n = await obradiKnjige(api, okolina, log, { citaj, sada: prosinac });
  provjeri(n === 2 && poslano.length === 2, "prvi krug: obje tablice poslane");
  provjeri(poslano[0].vrsta === "izlazni" && poslano[0].godina === 2026 && poslano[0].redovi[0][1] === "2026" && /^[a-f0-9]{64}$/.test(poslano[0].sazetak), "specifikacija: list godine, sažetak");
  provjeri(poslano[1].vrsta === "ulazni" && poslano[1].redovi[0][1] === "", "knjiga ulaznih: prvi list");
  poslano.length = 0;
  n = await obradiKnjige(api, okolina, log, { citaj, sada: prosinac });
  provjeri(n === 0 && poslano.length === 0, "drugi krug bez promjene: ništa");

  fs.writeFileSync(path.join(baza, "spec-2026.xls"), "A2");
  pad = true;
  n = await obradiKnjige(api, okolina, log, { citaj, sada: prosinac });
  provjeri(n === 0 && zapisnik.some((l) => l.includes("oštećena")), "greška čitanja: zabilježena, krug ne pada");
  zapisnik.length = 0;
  await obradiKnjige(api, okolina, log, { citaj, sada: prosinac });
  provjeri(zapisnik.length === 0, "ista greška se ne ponavlja u zapisniku");
  pad = false;
  fs.writeFileSync(path.join(baza, "spec-2026.xls"), "A333");
  n = await obradiKnjige(api, okolina, log, { citaj, sada: prosinac });
  provjeri(n === 1 && poslano.at(-1).vrsta === "izlazni", "nakon ispravka datoteke: poslana");

  poslano.length = 0;
  fs.writeFileSync(path.join(baza, "spec-2027.xls"), "C");
  n = await obradiKnjige(api, { ...okolina, datotekaStanjaKnjiga: path.join(baza, "stanje2.json") }, log, { citaj, sada: new Date("2027-01-05T10:00:00") });
  provjeri(poslano.some((x) => x.godina === 2026) && poslano.some((x) => x.godina === 2027) && !poslano.some((x) => x.vrsta === "ulazni" && x.godina === 2027), "siječanj: prošla i nova godina; nepostojeća datoteka 2027 preskočena");

  // ERP trajno odbije tablicu (400): ne šalje se ponovno dok se datoteka ne promijeni; mrežna greška prekida krug i ponavlja se.
  let odbij = "400", pokusaji = 0;
  const api2 = async (m, ruta) => {
    if (ruta === "/api/most/knjige/postavke") return { vrste: ["izlazni"] };
    pokusaji++;
    if (odbij === "400") throw new Error("POST /api/most/knjige → 400 Neispravni retci tablice.");
    if (odbij === "mreza") throw new Error("fetch failed");
    return { stanje: "novi" };
  };
  const ok3 = { ...okolina, datotekaStanjaKnjiga: path.join(baza, "stanje3.json") };
  zapisnik.length = 0;
  await obradiKnjige(api2, ok3, log, { citaj, sada: prosinac });
  await obradiKnjige(api2, ok3, log, { citaj, sada: prosinac });
  provjeri(pokusaji === 1 && zapisnik.some((l) => l.includes("odbio")), "odbijena tablica (400): jedan pokušaj, zabilježeno");
  fs.writeFileSync(path.join(baza, "spec-2026.xls"), "A4444");
  odbij = "mreza"; pokusaji = 0;
  let bacio = false;
  try { await obradiKnjige(api2, ok3, log, { citaj, sada: prosinac }); } catch { bacio = true; }
  odbij = ""; 
  await obradiKnjige(api2, ok3, log, { citaj, sada: prosinac });
  provjeri(bacio && pokusaji === 2, "mrežna greška: krug prekinut, idući krug ponovno šalje");

  // Pravi čitač u zasebnom procesu (mala .xlsx napravljena ovdje).
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Investitor", "broj"], ["Kupac", "5/1/15", 100]]), "2026");
  const f = path.join(baza, "prava.xlsx");
  fs.writeFileSync(f, XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
  const t = await procitajTablicu(f, "2026");
  provjeri(t.list === "2026" && t.redovi.length === 2 && t.redovi[1][1] === "5/1/15" && t.redovi[1][2] === 100, "zasebni proces čita list i vraća retke");
  let g = "";
  try { await procitajTablicu(path.join(baza, "nema.xlsx"), ""); } catch (e) { g = e.message; }
  provjeri(/ENOENT|no such file/i.test(g), "nepostojeća datoteka u čitaču → greška");
} finally {
  fs.rmSync(baza, { recursive: true, force: true });
}
if (neuspjeh) { console.log(`\n${neuspjeh} provjera nije prošlo.`); process.exit(1); }
console.log("\nSve provjere prošle.");
