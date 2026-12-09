// Plan kupaonica i Typenaufstellung (lib/kupaonice.js): koje datoteke most šalje ERP-u (samo plan u korijenu mape termina, bez kolegnih A3 i
// podmapa; Typenaufstellung u korijenu mape projekta), ista datoteka se šalje jednom, promijenjena ponovno, greška se ponavlja tek nakon 30 min,
// probni način ništa ne šalje, na Z: se ništa ne piše. Svi podaci su izmišljeni.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { obradiKupaonice, jePlan, jeTypen } from "../lib/kupaonice.js";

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

  provjeri(popisSvega().split("|").filter((x) => !/15\.12\.2026|08\.12\.2026|01\.12\.2026/.test(x)).join("|") === prije.split("|").filter((x) => !/01\.12\.2026\.pdf/.test(x) || /A3/.test(x)).join("|"), "na Z: se ništa ne piše (osim datoteka koje je test sam dodao)");
} catch (e) {
  console.error(e);
  neuspjeh++;
} finally {
  fs.rmSync(baza, { recursive: true, force: true });
}
console.log(neuspjeh ? `\n${neuspjeh} provjera NIJE prošlo.` : "\nSve provjere prošle.");
process.exit(neuspjeh ? 1 : 0);
