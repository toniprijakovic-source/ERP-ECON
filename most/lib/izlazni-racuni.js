// Izlazni računi iz Konplasta → ERP (fakturirano i zarada po projektu). Vidi backend/izlazni-racuni.js.
//
// SAMO ČITANJE Konplasta: <korijen>\<god>\Dokumenti_IFA\IFB i \IFZ\<redni broj>\*.xml — svaki račun ima svoju mapu s UBL XML-om. Most nikad ne
// piše u Konplast (samo readdir/stat/readFile). Šalje se sve od datuma koji daje ERP (zadano 1.1.2026.); PDF se ne šalje (original je u
// Konplastu). Stanje (što je poslano) pamti se u izlazni-racuni-stanje.json pokraj mosta; isti XML (sažetak) se ne šalje dvaput, izmijenjeni
// (npr. Konplast ponovno zapiše račun) šalje se ponovno. Šifru RN-a iz napomene čita ERP, ne most — pravilo se mijenja bez restarta mosta.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Greska } from "./pretvori.js";
import { procitajUlazniRacun, ZADANI_KORIJEN_KONPLASTA } from "./ulazni-racuni.js";

const VRSTE = ["IFB", "IFZ"]; // IFM i ostale mape nemaju XML
const NAJVISE_PO_KRUGU = 60;

// UBL izlaznog računa → podaci za ERP (isti čitač kao za ulazne; kod izlaznog je kupac druga strana, a PDF se ne šalje).
export function procitajIzlazniRacun(xmlTekst) {
  const r = procitajUlazniRacun(xmlTekst);
  return {
    vrsta: r.vrsta, broj: r.broj, datum: r.datum, dospijece: r.dospijece, valuta: r.valuta, kupac: r.kupac,
    iznosi: { neto: r.iznosi.neto, pdv: r.iznosi.pdv, ukupno: r.iznosi.ukupno }, napomene: r.napomene,
    stavke: r.stavke.slice(0, 150).map((s) => ({ naziv: s.naziv, kolicina: s.kolicina, jm: s.jm, iznos: s.iznos })),
  };
}

const citajStanje = (datoteka) => { try { return JSON.parse(fs.readFileSync(datoteka, "utf8")); } catch { return { mape: {} }; } };
const spremiStanje = (datoteka, stanje) => { const priv = `${datoteka}.tmp`; fs.writeFileSync(priv, JSON.stringify(stanje)); fs.renameSync(priv, datoteka); };

// Jedan krug. api(metoda, ruta, tijelo) = JSON. Vraća broj poslanih računa.
export async function obradiIzlazneRacune(api, okolina, log = () => {}) {
  const { od } = await api("GET", "/api/most/izlazni-racuni/postavke");
  if (!od) return 0;
  const korijen = okolina.korijenKonplasta || ZADANI_KORIJEN_KONPLASTA;
  const datotekaStanja = okolina.datotekaStanjaIzlaznih;
  const stanje = citajStanje(datotekaStanja);
  stanje.mape = stanje.mape || {};
  const godina = new Date().getFullYear();
  let poslano = 0, dostupno = false;
  for (const god of [godina - 1, godina]) {
    if (`${god}-12-31` < od) continue;
    for (const vrsta of VRSTE) {
      const dir = path.join(korijen, String(god), "Dokumenti_IFA", vrsta);
      if (!fs.existsSync(dir)) continue;
      dostupno = true;
      for (const mapa of fs.readdirSync(dir).sort()) {
        if (poslano >= NAJVISE_PO_KRUGU) break;
        if (!/^[0-9]{1,12}$/.test(mapa)) continue;
        const kljuc = `${god}/${vrsta}/${mapa}`;
        const putanjaMape = path.join(dir, mapa);
        let st;
        try { st = fs.statSync(putanjaMape); } catch { continue; }
        if (!st.isDirectory()) continue;
        const zapamceno = stanje.mape[kljuc];
        if (zapamceno?.mtimeMs === st.mtimeMs && zapamceno.gotovo) continue;
        const zabiljeziGresku = (poruka) => {
          if (zapamceno?.greska !== poruka) log(`Izlazni račun ${kljuc}: ${poruka}`);
          stanje.mape[kljuc] = { mtimeMs: st.mtimeMs, gotovo: true, greska: poruka };
        };
        // 1) Čitanje mape i XML-a: svaka greška ovdje je greška tog računa — bilježi se i preskače (ponovno tek kad se mapa promijeni).
        let xmlNaziv, sazetak, racun;
        try {
          const xmlovi = fs.readdirSync(putanjaMape).filter((x) => /\.xml$/i.test(x)).map((x) => ({ x, s: fs.statSync(path.join(putanjaMape, x)) })).sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
          if (!xmlovi.length) { stanje.mape[kljuc] = { mtimeMs: st.mtimeMs, gotovo: false, napomena: "čeka XML" }; continue; }
          xmlNaziv = xmlovi[0].x;
          const xml = fs.readFileSync(path.join(putanjaMape, xmlNaziv));
          sazetak = crypto.createHash("sha256").update(xml).digest("hex");
          if (zapamceno?.sazetak === sazetak && zapamceno.gotovo) { stanje.mape[kljuc] = { ...zapamceno, mtimeMs: st.mtimeMs }; continue; }
          racun = procitajIzlazniRacun(xml.toString("utf8"));
        } catch (e) { zabiljeziGresku(e instanceof Greska ? e.message : `nije pročitan (${e.message})`); continue; }
        if (!racun.datum || racun.datum < od) { stanje.mape[kljuc] = { mtimeMs: st.mtimeMs, sazetak, gotovo: true, napomena: `prije ${od}` }; continue; }
        // 2) Slanje: ERP odbije račun (4xx) → greška računa; mreža ili 5xx → prekid kruga, isti račun ide idući krug.
        try {
          const odgovor = await api("POST", "/api/most/izlazni-racuni", { izvorKljuc: kljuc, sazetak, xmlNaziv, racun });
          stanje.mape[kljuc] = { mtimeMs: st.mtimeMs, sazetak, gotovo: true, id: odgovor.id };
          if (odgovor.stanje !== "isti") poslano++;
        } catch (e) {
          if (/ → 4\d\d /.test(e.message || "")) { zabiljeziGresku(e.message); continue; }
          spremiStanje(datotekaStanja, stanje);
          throw e;
        }
      }
    }
  }
  // Bez pristupa mapi (npr. prava servisnog računa) most bi inače šutio — zabilježi jednom.
  if (!dostupno && !stanje.nedostupnoJavljeno) { log(`Izlazni računi: mapa ${path.join(korijen, String(godina), "Dokumenti_IFA")} nije dostupna (postoji li i smije li je most čitati?).`); stanje.nedostupnoJavljeno = true; }
  if (dostupno) delete stanje.nedostupnoJavljeno;
  spremiStanje(datotekaStanja, stanje);
  if (poslano) log(`Izlazni računi iz Konplasta → ERP: ${poslano}`);
  return poslano;
}
