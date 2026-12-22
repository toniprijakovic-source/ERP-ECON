// Bankovni izvodi: most samo čita mape izvoda i šalje datoteke ERP-u — RBA XML iz mape godine i podmapa mjeseci (PDF ne), Deutsche Bank samo
// "Kontoauszug*.pdf" izravno u mapi (Abrechnung i podmape ne), ista datoteka se ne šalje dvaput, odbijena (4xx) se ne šalje dok se ne promijeni
// ili dok ERP ne javi novu inačicu čitača, prekid veze (5xx) ponavlja se idući krug, datoteke prije datuma "od" se preskaču, a ERP svaki
// krug dobije stanje mape (i kad mape nema). Svi podaci su izmišljeni.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { obradiIzvode, popisDatoteka } from "../lib/izvodi.js";

let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };
const baza = fs.mkdtempSync(path.join(os.tmpdir(), "econ-izvodi-"));
const pisi = (rel, sadrzaj = "x") => { const f = path.join(baza, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, sadrzaj); return f; };
const god = new Date().getFullYear();

try {
  pisi(`rba/${god}/12-${god}/RBA-izvadak-1-${god}-12-15-camt.053.001.08.xml`, "<a/>");
  pisi(`rba/${god}/12-${god}/RBA-izvadak-1-${god}-12-15.pdf`, "%PDF-");
  pisi(`rba/${god}/12-${god}/RBA-izvadak-1-${god}-12-15-camt.053.001.08 (1).xml`, "<a/>");
  pisi(`rba/${god}/11-${god}/RBA-izvadak-1-${god}-11-30-camt.053.001.08.xml`, "<b/>");
  pisi(`rba/${god}/01-${god}/RBA-izvadak-1-${god - 1}-12-31-camt.053.001.08.xml`, "<staro/>"); // prije datuma "od"
  pisi(`db/${god}/Kontoauszug_1EUR_${god}-12-18_KK_1.pdf`, "%PDF-1");
  pisi(`db/${god}/Kontoauszug vom 13.01.${god} bis 14.01.${god}.pdf`, "%PDF-2");
  pisi(`db/${god}/Abrechnung_1EUR_${god}-09-30.pdf`, "%PDF-3");
  pisi(`db/${god}/Monatsauszüge/Kontoumsaetze_Januar.pdf`, "%PDF-4");
  pisi(`db/${god}/LOSE_1EUR_${god}-12-19.txt`, "x");

  provjeri(popisDatoteka("rba", path.join(baza, "rba", String(god))).map((f) => f.rel).join("|") === `01-${god}/RBA-izvadak-1-${god - 1}-12-31-camt.053.001.08.xml|11-${god}/RBA-izvadak-1-${god}-11-30-camt.053.001.08.xml|12-${god}/RBA-izvadak-1-${god}-12-15-camt.053.001.08 (1).xml|12-${god}/RBA-izvadak-1-${god}-12-15-camt.053.001.08.xml`, "RBA: samo XML, i u podmapama mjeseci");
  provjeri(popisDatoteka("db", path.join(baza, "db", String(god))).map((f) => f.naziv).sort().join("|") === `Kontoauszug vom 13.01.${god} bis 14.01.${god}.pdf|Kontoauszug_1EUR_${god}-12-18_KK_1.pdf`, "Deutsche Bank: samo Kontoauszug PDF u samoj mapi");
  provjeri(popisDatoteka("db", path.join(baza, "nema")) === null, "nepostojeća mapa → null");

  const poslano = [], stanja = [], zapisnik = [];
  let verzija = "1", odbij = new Set(), pad = false;
  const api = async (metoda, ruta, tijelo) => {
    if (ruta === "/api/most/izvodi/postavke") return { od: `${god}-01-01`, racuni: ["rba", "db"], verzija };
    if (ruta === "/api/most/izvodi/stanje") { stanja.push(tijelo); return { ok: true }; }
    throw new Error(`neočekivano ${metoda} ${ruta}`);
  };
  const apiDatoteka = async (ruta, bajtovi) => {
    const q = new URL(`http://x${ruta}`).searchParams;
    if (pad) throw new Error(`PUT /api/most/izvodi → 503 nedostupno`);
    if (odbij.has(q.get("naziv"))) throw new Error(`PUT /api/most/izvodi → 400 {"error":"Izvod nema broj."}`);
    poslano.push({ racun: q.get("racun"), kljuc: q.get("kljuc"), naziv: q.get("naziv"), velicina: bajtovi.length });
    return { stanje: "promijenjen" };
  };
  const okolina = { datotekaStanjaIzvoda: path.join(baza, "izvodi-stanje.json"), mapeIzvoda: { rba: path.join(baza, "rba", "{god}"), db: path.join(baza, "db", "{god}") } };
  const log = (...a) => zapisnik.push(a.join(" "));

  odbij = new Set([`Kontoauszug vom 13.01.${god} bis 14.01.${god}.pdf`]);
  let n = await obradiIzvode(api, apiDatoteka, okolina, log);
  provjeri(n === 4 && poslano.length === 4, `prvi krug: 3 RBA + 1 Deutsche Bank poslano (dobiveno ${poslano.length})`);
  provjeri(poslano.every((x) => x.kljuc.startsWith(`${x.racun}/${god}/`)) && poslano.some((x) => x.kljuc === `rba/${god}/12-${god}/RBA-izvadak-1-${god}-12-15-camt.053.001.08.xml`), "ključ = račun/godina/put unutar mape");
  provjeri(!poslano.some((x) => x.naziv.includes(`${god - 1}-12-31`)), "datoteka prije datuma \"od\" se ne šalje");
  provjeri(zapisnik.some((l) => l.includes("Izvod nema broj")), "odbijena datoteka zabilježena u zapisnik");
  const db1 = stanja.find((s) => s.racun === "db"), rba1 = stanja.find((s) => s.racun === "rba");
  provjeri(rba1?.dostupno === true && rba1.brojDatoteka === 3 && /\.xml$/.test(rba1.zadnja) && db1?.dostupno === true && db1.greske === 1, `stanje mape za ERP (${JSON.stringify(stanja)})`);

  poslano.length = 0; stanja.length = 0; zapisnik.length = 0;
  n = await obradiIzvode(api, apiDatoteka, okolina, log);
  provjeri(n === 0 && poslano.length === 0, "drugi krug: ništa novo, odbijena se ne šalje ponovno");
  provjeri(zapisnik.length === 0, "drugi krug: zapisnik šuti");

  verzija = "2"; odbij = new Set();
  n = await obradiIzvode(api, apiDatoteka, okolina, log);
  provjeri(poslano.length === 5 && poslano.some((x) => x.naziv.startsWith("Kontoauszug vom")), `nova inačica čitača → SVE datoteke poslane ponovno (i odbijena) (${poslano.length})`);

  poslano.length = 0;
  const f = path.join(baza, "db", String(god), `Kontoauszug_1EUR_${god}-12-18_KK_1.pdf`);
  fs.writeFileSync(f, "%PDF-1 izmijenjen");
  pad = true;
  let greska = "";
  try { await obradiIzvode(api, apiDatoteka, okolina, log); } catch (e) { greska = e.message; }
  provjeri(/503/.test(greska), "ERP nedostupan (5xx) → krug se prekida");
  pad = false;
  n = await obradiIzvode(api, apiDatoteka, okolina, log);
  provjeri(poslano.length === 1 && poslano[0].naziv === `Kontoauszug_1EUR_${god}-12-18_KK_1.pdf`, "idući krug: izmijenjena datoteka poslana");

  // "Otrovna" datoteka: 3 kruga zaredom 5xx → preskače se, ostale datoteke idu dalje.
  poslano.length = 0; zapisnik.length = 0;
  pisi(`rba/${god}/12-${god}/A-otrovna-${god}-12-16-camt.053.001.08.xml`, "<otrov/>");
  pisi(`rba/${god}/12-${god}/Z-nova-${god}-12-17-camt.053.001.08.xml`, "<nova/>");
  const stari = apiDatoteka;
  const otrovna = async (ruta, b) => { if (ruta.includes("A-otrovna")) throw new Error("PUT /api/most/izvodi → 500 {\"error\":\"Greška na poslužitelju\"}"); return stari(ruta, b); };
  let prekida = 0;
  for (let k = 0; k < 3; k++) { try { await obradiIzvode(api, otrovna, okolina, log); } catch { prekida++; } }
  provjeri(prekida === 2 && poslano.some((x) => x.naziv.startsWith("Z-nova")), `otrovna datoteka: 2 prekida, treći put preskočena i nova poslana (prekida ${prekida})`);
  provjeri(zapisnik.some((l) => l.includes("3× zaredom")), "otrovna datoteka zabilježena jednom");
  poslano.length = 0;
  await obradiIzvode(api, otrovna, okolina, log);
  provjeri(poslano.length === 0, "otrovna se više ne šalje");

  // 401 (npr. krivi token mosta): krug se prekida, datoteka se NE označava kao odbijena.
  pisi(`rba/${god}/12-${god}/Y-token-${god}-12-18-camt.053.001.08.xml`, "<t/>");
  const token = async (ruta, b) => { if (ruta.includes("Y-token")) throw new Error("PUT /api/most/izvodi → 401 {\"error\":\"Neispravan token mosta.\"}"); return stari(ruta, b); };
  greska = "";
  try { await obradiIzvode(api, token, okolina, log); } catch (e) { greska = e.message; }
  poslano.length = 0;
  await obradiIzvode(api, apiDatoteka, okolina, log);
  provjeri(/401/.test(greska) && poslano.some((x) => x.naziv.startsWith("Y-token")), "401 prekida krug, a datoteka ide čim prijava proradi");

  // Mapa koje nema (npr. prava): stanje "nedostupno" ide ERP-u svaki krug, zapisnik samo jednom.
  stanja.length = 0; zapisnik.length = 0;
  const okolina2 = { ...okolina, datotekaStanjaIzvoda: path.join(baza, "izvodi-stanje-2.json"), mapeIzvoda: { rba: path.join(baza, "nema", "{god}"), db: path.join(baza, "nema2", "{god}") } };
  await obradiIzvode(api, apiDatoteka, okolina2, log);
  await obradiIzvode(api, apiDatoteka, okolina2, log);
  provjeri(stanja.length === 4 && stanja.every((s) => s.dostupno === false), "nedostupna mapa: ERP dobiva stanje svaki krug");
  provjeri(zapisnik.filter((l) => l.includes("nije dostupna")).length === 2, "nedostupna mapa: zapisnik jednom po računu");
} finally {
  fs.rmSync(baza, { recursive: true, force: true });
}
if (neuspjeh) { console.log(`\n${neuspjeh} provjera nije prošlo.`); process.exit(1); }
console.log("\nSve provjere prošle.");
