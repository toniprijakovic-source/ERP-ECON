// Konplastove PRIMKE (PDF uz ulazni račun) i obavijesti o knjiženju (OKI — odobrenja kupcu) → ERP. Vidi backend/konplast-primke.js i
// backend/izlazni-racuni.js.
//
// SAMO ČITANJE Konplasta (samo readdir/stat/readFile):
//  • primke: <korijen>\<god>\Dokumenti_UFA\UFA|UFF\<n>\PRIMKA*.pdf — svaka datoteka se šalje jednom (PUT /api/most/konplast/primka), ponovno
//    samo kad se promijeni (vrijeme izmjene ili veličina). Mapa računa (<god>/UFA/<n>) je veza s ulaznim računom u ovjeri.
//  • OKI: <korijen>\<god>\Dokumenti_IFA\OKI\<n>\*.pdf — Konplast pri svakom ispisu doda novi PDF, pa se šalje samo zadnji (najnoviji) ispis
//    (PUT /api/most/izlazni-racuni/oki); ERP ga zamijeni kad stigne noviji.
// PDF čita ERP (pdf.js na poslužitelju), most ništa ne tumači. Godine: od datuma "od" za izlazne račune (zadano 1.1.2026.). Stanje
// (što je poslano) u konplast-primke-stanje.json pokraj mosta.
import fs from "node:fs";
import path from "node:path";
import { ZADANI_KORIJEN_KONPLASTA } from "./ulazni-racuni.js";

const NAJVISE_PO_KRUGU = 40;
export const jePrimka = (naziv) => /^primka.*\.pdf$/i.test(naziv);
const jePdf = (naziv) => /\.pdf$/i.test(naziv);

const citajStanje = (datoteka) => { try { return JSON.parse(fs.readFileSync(datoteka, "utf8")); } catch { return { datoteke: {} }; } };
const spremiStanje = (datoteka, stanje) => { const priv = `${datoteka}.tmp`; fs.writeFileSync(priv, JSON.stringify(stanje)); fs.renameSync(priv, datoteka); };
const mape = (dir) => { try { return fs.readdirSync(dir).filter((m) => /^[0-9]{1,12}$/.test(m)).sort(); } catch { return []; } };

// Jedan krug. apiDatoteka(ruta, bajtovi) = PUT tijela kao octet-stream, vraća JSON. Vraća { primke, oki } — broj novih/izmijenjenih.
export async function obradiKonplastDokumente(api, apiDatoteka, okolina, log = () => {}) {
  const { od } = await api("GET", "/api/most/izlazni-racuni/postavke");
  if (!od) return { primke: 0, oki: 0 };
  const korijen = okolina.korijenKonplasta || ZADANI_KORIJEN_KONPLASTA;
  const datotekaStanja = okolina.datotekaStanjaPrimki;
  const stanje = citajStanje(datotekaStanja);
  stanje.datoteke = stanje.datoteke || {};
  const godina = new Date().getFullYear();
  const broj = { primke: 0, oki: 0 };
  let obradjeno = 0, dostupno = false;

  // Pošalji datoteku ako je nova ili promijenjena. ERP odbije (4xx) → zapamti grešku (ponovno tek kad se datoteka promijeni);
  // mreža ili 5xx → prekid kruga (stanje se spremi, ista datoteka ide idući krug).
  const posalji = async (kljuc, putanja, ruta, vrsta) => {
    let st;
    try { st = fs.statSync(putanja); } catch { return; }
    const z = stanje.datoteke[kljuc];
    if (z && z.mtimeMs === st.mtimeMs && z.velicina === st.size) return;
    obradjeno++;
    let bajtovi;
    try { bajtovi = fs.readFileSync(putanja); } catch (e) { log(`${kljuc}: nije pročitano (${e.message})`); return; }
    try {
      const odgovor = await apiDatoteka(ruta, bajtovi);
      stanje.datoteke[kljuc] = { mtimeMs: st.mtimeMs, velicina: st.size, naziv: path.basename(putanja) };
      if (odgovor?.stanje !== "isti") broj[vrsta]++;
    } catch (e) {
      if (/ → 4\d\d /.test(e.message || "")) {
        if (z?.greska !== e.message) log(`${kljuc}: ${e.message}`);
        stanje.datoteke[kljuc] = { mtimeMs: st.mtimeMs, velicina: st.size, naziv: path.basename(putanja), greska: e.message };
        return;
      }
      spremiStanje(datotekaStanja, stanje);
      throw e;
    }
  };

  for (const god of [godina - 1, godina]) {
    if (`${god}-12-31` < od) continue;
    // Primke uz ulazne račune
    for (const vrsta of ["UFA", "UFF"]) {
      const dir = path.join(korijen, String(god), "Dokumenti_UFA", vrsta);
      if (!fs.existsSync(dir)) continue;
      dostupno = true;
      for (const mapa of mape(dir)) {
        if (obradjeno >= NAJVISE_PO_KRUGU) break;
        let datoteke;
        try { datoteke = fs.readdirSync(path.join(dir, mapa)).filter(jePrimka).sort(); } catch { continue; }
        const racun = `${god}/${vrsta}/${mapa}`;
        for (const naziv of datoteke) {
          if (obradjeno >= NAJVISE_PO_KRUGU) break;
          await posalji(`${racun}/${naziv}`, path.join(dir, mapa, naziv), `/api/most/konplast/primka?racun=${encodeURIComponent(racun)}&naziv=${encodeURIComponent(naziv)}`, "primke");
        }
      }
    }
    // Obavijesti o knjiženju (odobrenja kupcu): zadnji ispis iz svake mape
    const dirOki = path.join(korijen, String(god), "Dokumenti_IFA", "OKI");
    if (fs.existsSync(dirOki)) {
      dostupno = true;
      for (const mapa of mape(dirOki)) {
        if (obradjeno >= NAJVISE_PO_KRUGU) break;
        let zadnji = null;
        try {
          for (const naziv of fs.readdirSync(path.join(dirOki, mapa)).filter(jePdf)) {
            const t = fs.statSync(path.join(dirOki, mapa, naziv)).mtimeMs;
            if (!zadnji || t > zadnji.t || (t === zadnji.t && naziv > zadnji.naziv)) zadnji = { naziv, t };
          }
        } catch { continue; }
        if (!zadnji) continue;
        const kljuc = `${god}/OKI/${mapa}`;
        if (stanje.datoteke[kljuc]?.naziv !== zadnji.naziv) delete stanje.datoteke[kljuc]; // noviji ispis → šalje se
        await posalji(kljuc, path.join(dirOki, mapa, zadnji.naziv), `/api/most/izlazni-racuni/oki?kljuc=${encodeURIComponent(kljuc)}&naziv=${encodeURIComponent(zadnji.naziv)}`, "oki");
      }
    }
  }
  if (!dostupno && !stanje.nedostupnoJavljeno) { log(`Primke / odobrenja: mapa ${path.join(korijen, String(godina))} nije dostupna (postoji li i smije li je most čitati?).`); stanje.nedostupnoJavljeno = true; }
  if (dostupno) delete stanje.nedostupnoJavljeno;
  spremiStanje(datotekaStanja, stanje);
  if (broj.primke) log(`Primke iz Konplasta → ERP: ${broj.primke}`);
  if (broj.oki) log(`Odobrenja kupcima (OKI) iz Konplasta → ERP: ${broj.oki}`);
  return broj;
}
