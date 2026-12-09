// Plan proizvodnje kupaonica i Typenaufstellung → ERP (backend/kupaonice-plan.js). Most samo ČITA Z: i šalje datoteke ERP-u; ERP ih čita,
// provjerava i (plan) odmah mijenja datume isporuka. Na Z: se ništa ne piše.
//   • plan: PDF-ovi "Plan Proizvodnje …" u korijenu mape "RN 180 - termini isporuke" (u projektima tekuće i dvije prethodne godine);
//     kolegini A3 izlazi i obrađene kopije ("_A3", "tablice", "svjetlije", "ZA PRINT") i podmape (npr. "=OUT=") se ne gledaju
//   • Typenaufstellung: Excel/PDF u korijenu mape svakog aktivnog tipskog projekta (naziv sadrži "Typenaufstellung"/"Badtypen…" ili
//     "Specifikacija … Fertigbäder")
//   • ista datoteka (veličina + vrijeme izmjene) šalje se jednom; ERP usto prepoznaje isti sadržaj. Greška se ponavlja nakon 30 min.
import fs from "node:fs";
import path from "node:path";
import { nadjiMapuProjekta } from "./mapa.js";

export const ZADANA_MAPA_TERMINA = "RN 180 - termini isporuke";
const MAX_VELICINA = 20 * 1024 * 1024;
const PONOVI_NAKON = 30 * 60_000;
export const jePlan = (ime) => /\.pdf$/i.test(ime) && /^plan[\s_-]*proizvodnje/i.test(ime) && !/(^|[\s_-])a3([\s_.-]|$)|tablice|svjetlij|za[\s_-]?print/i.test(ime);
export const jeTypen = (ime) => /\.(pdf|xlsx|xls)$/i.test(ime) && !/^~\$/.test(ime) && /(typen\s*-?aufstellung|badtypen|specifikacija.*fertigb)/i.test(ime);

function popis(mapa, uvjet) {
  let imena;
  try { imena = fs.readdirSync(mapa); } catch { return []; }
  const out = [];
  for (const ime of imena) {
    if (!uvjet(ime)) continue;
    const putanja = path.join(mapa, ime);
    try {
      const st = fs.statSync(putanja);
      if (!st.isFile() || st.size === 0 || st.size > MAX_VELICINA) continue;
      out.push({ putanja, naziv: ime, velicina: st.size, izmijenjena: st.mtime.toISOString() });
    } catch { /* datoteka nestala ili zaključana — idući krug */ }
  }
  return out.sort((a, b) => a.izmijenjena.localeCompare(b.izmijenjena));
}

export function datotekePlana(korijeni, mapaTermina = ZADANA_MAPA_TERMINA) {
  return (korijeni || []).flatMap((k) => popis(path.join(k, mapaTermina), jePlan));
}
export const datotekeTypena = (mapaProjekta) => popis(mapaProjekta, jeTypen);

const citajStanje = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; } };
const novaIliPromijenjena = (stanje, d, sada) => {
  const s = stanje[d.putanja];
  if (!s || s.velicina !== d.velicina || s.izmijenjena !== d.izmijenjena) return true;
  return !!s.greska && sada - (s.pokusaj || 0) >= PONOVI_NAKON;
};

// Jedan krug. posalji(ruta, bajtovi) šalje datoteku ERP-u (PUT, application/octet-stream) i vraća odgovor ERP-a.
export async function obradiKupaonice(api, posalji, okolina, log = () => {}, { datotekaStanja, sada = Date.now() } = {}) {
  const stanje = citajStanje(datotekaStanja);
  let promjena = false, poslano = 0;
  const salji = async (d, upit, opis) => {
    if (!novaIliPromijenjena(stanje, d, sada)) return;
    if (okolina.probno) {
      if (!stanje[d.putanja]?.probno) log(`[PROBNO] ${opis} ${d.naziv} se ne šalje ERP-u.`);
      stanje[d.putanja] = { velicina: d.velicina, izmijenjena: d.izmijenjena, probno: true };
      promjena = true;
      return;
    }
    try {
      const q = new URLSearchParams({ ...upit, naziv: d.naziv, putanja: d.putanja.replace(/\\/g, "/"), izmijenjena: d.izmijenjena });
      const r = await posalji(`/api/most/kupaonice/datoteka?${q}`, fs.readFileSync(d.putanja));
      poslano++;
      if (!r.ponovljeno) log(`${opis} ${d.naziv}: ${r.stanje} — ${r.poruka || ""}`);
      stanje[d.putanja] = { velicina: d.velicina, izmijenjena: d.izmijenjena, stanje: r.stanje, id: r.id };
    } catch (e) {
      if (!stanje[d.putanja]?.greska) log(`${opis} ${d.naziv}: slanje ERP-u nije uspjelo — ${e.message}`);
      stanje[d.putanja] = { velicina: d.velicina, izmijenjena: d.izmijenjena, greska: String(e.message).slice(0, 300), pokusaj: sada };
    }
    promjena = true;
  };

  for (const d of datotekePlana(okolina.korijen, okolina.postavke?.mapaTerminaKupaonica || ZADANA_MAPA_TERMINA)) await salji(d, { vrsta: "plan" }, "Plan kupaonica");

  const { projekti } = await api("GET", "/api/most/kupaonice/projekti");
  for (const p of projekti || []) {
    let mapa;
    try { mapa = nadjiMapuProjekta(okolina.korijen, String(p.sifra || "").trim(), p.mapa || ""); } catch { continue; }
    for (const d of datotekeTypena(mapa)) await salji(d, { vrsta: "typen", projektId: p.id }, `Typenaufstellung ${p.sifra}:`);
  }
  if (promjena && datotekaStanja) {
    try { fs.writeFileSync(datotekaStanja, JSON.stringify(stanje, null, 1), "utf8"); } catch (e) { log(`Stanje kupaonica se ne može spremiti: ${e.message}`); }
  }
  return { poslano };
}
