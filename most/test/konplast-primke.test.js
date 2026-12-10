// Test: most šalje Konplastove primke (PDF uz ulazni račun) i zadnji ispis obavijesti o knjiženju (OKI) u ERP — samo čita, svaka datoteka
// jednom, ponovno kad se promijeni, greška ERP-a (4xx) se pamti, prekid veze prekida krug. Svi podaci su izmišljeni.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { obradiKonplastDokumente, jePrimka } from "../lib/konplast-primke.js";

let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };
const baza = fs.mkdtempSync(path.join(os.tmpdir(), "econ-primke-"));
const pisi = (rel, sadrzaj, vrijeme) => { const f = path.join(baza, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, sadrzaj); if (vrijeme) fs.utimesSync(f, vrijeme, vrijeme); };

try {
  provjeri(jePrimka("PRIMKA 510.pdf") && jePrimka("primka 166 - 167 .PDF") && !jePrimka("racun.pdf") && !jePrimka("PRIMKA 1.xml"), "prepoznavanje primke po nazivu");
  const god = new Date().getFullYear();
  pisi(`${god}/Dokumenti_UFA/UFA/001500/1_R-1.xml`, "<Invoice/>");
  pisi(`${god}/Dokumenti_UFA/UFA/001500/racun.pdf`, "%PDF-1.4 racun");
  pisi(`${god}/Dokumenti_UFA/UFA/001500/PRIMKA 176 - 177.pdf`, "%PDF-1.4 primka 176");
  pisi(`${god}/Dokumenti_UFA/UFF/000010/PRIMKA 300.pdf`, "%PDF-1.4 primka 300");
  pisi(`${god}/Dokumenti_UFA/UFA/001501/racun.pdf`, "%PDF-1.4 bez primke");
  pisi(`${god}/Dokumenti_IFA/OKI/000004/.261105_075716.pdf`, "%PDF-1.4 oki prvi", new Date(Date.now() - 60_000));
  pisi(`${god}/Dokumenti_IFA/OKI/000004/.261106_112529.pdf`, "%PDF-1.4 oki zadnji", new Date(Date.now() - 1_000));

  const poslano = [];
  let odgovor = () => ({ stanje: "novi" });
  const apiDatoteka = async (ruta, bajtovi) => { poslano.push({ ruta: decodeURIComponent(ruta), tijelo: bajtovi.toString("latin1") }); return odgovor(ruta); };
  const api = async (metoda, ruta) => { if (ruta === "/api/most/izlazni-racuni/postavke") return { od: `${god}-01-01` }; throw new Error("neočekivano " + ruta); };
  const stanjeDat = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "econ-primke-stanje-")), "konplast-primke-stanje.json");
  const okolina = { korijenKonplasta: baza, datotekaStanjaPrimki: stanjeDat };
  const zapis = [];
  let n = await obradiKonplastDokumente(api, apiDatoteka, okolina, (...a) => zapis.push(a.join(" ")));
  const rute = poslano.map((p) => p.ruta).sort();
  provjeri(n.primke === 2 && n.oki === 1 && poslano.length === 3, `poslane 2 primke i 1 OKI (${rute.join(" | ")})`);
  provjeri(rute.some((r) => r === `/api/most/konplast/primka?racun=${god}/UFA/001500&naziv=PRIMKA 176 - 177.pdf`) && rute.some((r) => r.includes(`racun=${god}/UFF/000010`)), "primka nosi mapu računa (UFA i UFF)");
  provjeri(!poslano.some((p) => /racun\.pdf|\.xml/.test(p.ruta)), "račun i XML se ne šalju (samo primke)");
  const oki = poslano.find((p) => p.ruta.includes("/oki?"));
  provjeri(oki && oki.ruta === `/api/most/izlazni-racuni/oki?kljuc=${god}/OKI/000004&naziv=.261106_112529.pdf` && oki.tijelo.includes("oki zadnji"), "OKI: šalje se samo zadnji ispis");
  provjeri(zapis.some((z) => /Primke iz Konplasta → ERP: 2/.test(z)) && zapis.some((z) => /OKI.*→ ERP: 1/.test(z)), "zapisnik");

  poslano.length = 0; zapis.length = 0;
  n = await obradiKonplastDokumente(api, apiDatoteka, okolina, (...a) => zapis.push(a.join(" ")));
  provjeri(poslano.length === 0 && n.primke === 0 && zapis.length === 0, "drugi krug: ništa se ne šalje");

  // novi ispis OKI → šalje se; izmijenjena primka → šalje se ponovno
  pisi(`${god}/Dokumenti_IFA/OKI/000004/.261107_090000.pdf`, "%PDF-1.4 oki treci", new Date(Date.now() + 5_000));
  pisi(`${god}/Dokumenti_UFA/UFF/000010/PRIMKA 300.pdf`, "%PDF-1.4 primka 300 ispravljena");
  odgovor = () => ({ stanje: "izmijenjen" });
  n = await obradiKonplastDokumente(api, apiDatoteka, okolina);
  provjeri(poslano.length === 2 && poslano.some((p) => p.ruta.includes(".261107_090000.pdf")) && poslano.some((p) => p.tijelo.includes("ispravljena")), "novi ispis OKI i izmijenjena primka poslani ponovno");

  // ERP odbije (4xx) → zapamti, ne ponavlja; prekid veze → krug staje, ide idući put
  poslano.length = 0; zapis.length = 0;
  pisi(`${god}/Dokumenti_UFA/UFA/001502/PRIMKA 400.pdf`, "%PDF-1.4 losa");
  odgovor = () => { throw new Error("PUT /api/most/konplast/primka → 400 U PDF-u nije prepoznata nijedna primka."); };
  await obradiKonplastDokumente(api, apiDatoteka, okolina, (...a) => zapis.push(a.join(" ")));
  provjeri(zapis.some((z) => /001502\/PRIMKA 400\.pdf: .*→ 400/.test(z)), "odbijena primka zabilježena");
  poslano.length = 0; zapis.length = 0;
  await obradiKonplastDokumente(api, apiDatoteka, okolina, (...a) => zapis.push(a.join(" ")));
  provjeri(poslano.length === 0 && zapis.length === 0, "odbijena primka se ne šalje ponovno dok se ne promijeni");
  pisi(`${god}/Dokumenti_UFA/UFA/001503/PRIMKA 401.pdf`, "%PDF-1.4 nova");
  odgovor = () => { throw new Error("fetch failed"); };
  let baceno = false;
  try { await obradiKonplastDokumente(api, apiDatoteka, okolina); } catch { baceno = true; }
  odgovor = () => ({ stanje: "novi" });
  poslano.length = 0;
  n = await obradiKonplastDokumente(api, apiDatoteka, okolina);
  provjeri(baceno && poslano.length === 1 && poslano[0].ruta.includes("001503"), "prekid veze: krug staje, primka ide idući krug");

  // nedostupna mapa → jedan zapis
  const zapis2 = [];
  const okolina2 = { korijenKonplasta: path.join(baza, "nema"), datotekaStanjaPrimki: path.join(path.dirname(stanjeDat), "drugo.json") };
  await obradiKonplastDokumente(api, apiDatoteka, okolina2, (...a) => zapis2.push(a.join(" ")));
  await obradiKonplastDokumente(api, apiDatoteka, okolina2, (...a) => zapis2.push(a.join(" ")));
  provjeri(zapis2.length === 1 && /nije dostupna/.test(zapis2[0]), "nedostupna mapa zabilježena jednom");
  // bez datuma "od" → ništa
  n = await obradiKonplastDokumente(async () => ({ od: null }), apiDatoteka, okolina);
  provjeri(n.primke === 0 && n.oki === 0, "bez datuma \"od\" ništa se ne radi");
} finally {
  try { fs.rmSync(baza, { recursive: true, force: true }); } catch { /* privremena mapa */ }
}
console.log(neuspjeh ? `\n${neuspjeh} provjera NIJE prošlo` : "\nSve provjere prošle");
process.exit(neuspjeh ? 1 : 0);
