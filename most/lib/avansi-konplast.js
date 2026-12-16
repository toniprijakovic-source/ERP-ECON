// Avansni računi (A-Konto, N/1/3) — što je u Konplastu i u mapi PREDUJAM na Z: → ERP (backend/akonto.js), svake 2 minute.
// ERP od 16.12.2026. sam daje broj avansnog računa (sljedeći po redu) i odmah radi XRechnung; kolegica isti račun upisuje u Konplast.
// Most ERP-u javlja:
//   • Konplast IP: <korijen Konplasta>\<god>\Dokumenti_IFA\IP\<redni broj, 6 znamenki>\*.xml — SAMO ČITANJE (readdir/stat/readFile);
//     za svaki broj: datum, iznos, kupac (naziv, PDV broj), RN iz napomene; mapa bez XML-a (stariji računi) javlja se samo brojem
//   • PREDUJAM: Z:\ECON_<g>\ECON_<g>\Econ_<g>_Fakture\ECON_Fakture-RzP_<g>\PREDUJAM — brojevi iz naziva Econ_<N>-1-3_…
// ERP iz toga predlaže sljedeći slobodni broj i uspoređuje avanse s Konplastom (iznos, datum, kupac, projekt). Šalje se samo kad se nešto
// promijeni (sažetak) ili barem svakih 30 minuta; stanje se pamti u avansi-konplast-stanje.json pokraj mosta.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { procitajKonplast } from "./pretvori.js";
import { mapaDokumenta } from "./dokumenti-z.js";
import { ZADANI_KORIJEN_KONPLASTA } from "./ulazni-racuni.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const PREDUJAM = /^Econ_(\d{1,6})-1-3_/i;
const SRCE_MS = 30 * 60_000;

// Avansni računi jedne godine u Konplastu: { dostupno, ip: [{ n, broj, datum, vrijeme, iznos, kupacNaziv, kupacPdv, rn, xml }] }.
export function popisIp(korijen, godina) {
  const dir = path.join(korijen, String(godina), "Dokumenti_IFA", "IP");
  let mape;
  try { mape = fs.readdirSync(dir, { withFileTypes: true }); } catch { return { dostupno: false, ip: [] }; }
  const ip = [];
  for (const e of mape) {
    if (!e.isDirectory() || !/^\d{1,8}$/.test(e.name)) continue;
    const n = Number(e.name);
    if (!(n > 0)) continue;
    const mapa = path.join(dir, e.name);
    let xmlovi = [];
    try { xmlovi = fs.readdirSync(mapa).filter((x) => /\.xml$/i.test(x)).map((x) => ({ x, t: fs.statSync(path.join(mapa, x)).mtimeMs })).sort((a, b) => b.t - a.t); } catch { xmlovi = []; }
    let zapis = null;
    for (const { x } of xmlovi) {
      try {
        const r = procitajKonplast(fs.readFileSync(path.join(mapa, x), "utf8"));
        zapis = {
          n, broj: r.broj, datum: r.datum, vrijeme: r.vrijeme, iznos: r2(r.linije.reduce((a, l) => a + l.iznos, 0)),
          kupacNaziv: r.kupac.naziv, kupacPdv: r.kupac.pdvKandidati.slice(0, 3), rn: (r.napomena.match(/RN\s*\d{3}-\d{1,4}(?:-\d{1,3})?/i) || [""])[0], xml: true,
        };
        break;
      } catch { /* nije čitljiv račun — sljedeći XML */ }
    }
    ip.push(zapis || { n, broj: `${n}/1/3`, xml: false });
  }
  return { dostupno: true, ip: ip.sort((a, b) => a.n - b.n) };
}

// Datoteke u mapi PREDUJAM jedne godine: { dostupno, predujam: [{ n, naziv }] }.
export function popisPredujma(okolina, godina) {
  let mapa;
  try { mapa = mapaDokumenta("predujam", godina, okolina).odrediste; } catch { return { dostupno: false, predujam: [] }; }
  let imena;
  try { imena = fs.readdirSync(mapa); } catch { return { dostupno: false, predujam: [] }; }
  const predujam = imena.map((naziv) => ({ naziv, m: naziv.match(PREDUJAM) })).filter((x) => x.m).map((x) => ({ n: Number(x.m[1]), naziv: x.naziv }));
  return { dostupno: true, predujam: predujam.sort((a, b) => a.n - b.n || a.naziv.localeCompare(b.naziv)) };
}

export function prikupiAvanse(okolina, godine) {
  const korijen = okolina.korijenKonplasta || ZADANI_KORIJEN_KONPLASTA;
  const out = {};
  for (const g of godine) {
    const k = popisIp(korijen, g), z = popisPredujma(okolina, g);
    out[String(g)] = { dostupno: { ip: k.dostupno, predujam: z.dostupno }, ip: k.ip, predujam: z.predujam };
  }
  return { godine: out };
}

// Jedan krug: prikupi (tekuća i prošla godina) i pošalji ERP-u ako se promijenilo ili je prošlo 30 minuta. Vraća true ako je poslano.
export async function obradiAvanseKonplasta(api, okolina, log = () => {}, { datotekaStanja, sad = Date.now(), godina = new Date().getFullYear() } = {}) {
  // Probni most (MOST_PROBNO=1) ne javlja ERP-u: mapa PREDUJAM mu je proba-izlaz, pa bi prepisao pravo stanje praznim popisom.
  if (okolina.probno) return false;
  const podaci = prikupiAvanse(okolina, [godina, godina - 1]);
  const sazetak = crypto.createHash("sha256").update(JSON.stringify(podaci)).digest("hex");
  let stanje = {};
  try { stanje = JSON.parse(fs.readFileSync(datotekaStanja, "utf8")); } catch { stanje = {}; }
  if (stanje.sazetak === sazetak && sad - (Number(stanje.poslano) || 0) < SRCE_MS) return false;
  await api("POST", "/api/most/avansi-konplast", podaci);
  if (stanje.sazetak !== sazetak) {
    const g = podaci.godine[String(godina)];
    log(`Avansni računi → ERP: Konplast IP ${g.dostupno.ip ? `do ${Math.max(0, ...g.ip.map((x) => x.n))}/1/3` : "nedostupan"}, PREDUJAM ${g.dostupno.predujam ? `do ${Math.max(0, ...g.predujam.map((x) => x.n))}` : "nedostupan"} (${godina}.)`);
  }
  if (datotekaStanja) {
    const priv = `${datotekaStanja}.tmp`;
    fs.writeFileSync(priv, JSON.stringify({ sazetak, poslano: sad }));
    fs.renameSync(priv, datotekaStanja);
  }
  return true;
}
