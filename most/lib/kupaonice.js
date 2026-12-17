// Plan proizvodnje kupaonica i Typenaufstellung → ERP (backend/kupaonice-plan.js). Most čita Z: i šalje datoteke ERP-u; ERP ih čita,
// provjerava i (plan) odmah mijenja datume isporuka.
//   • plan: PDF-ovi "Plan Proizvodnje …" u korijenu mape "RN 180 - termini isporuke" (u projektima tekuće i dvije prethodne godine);
//     A3 izlazi i obrađene kopije ("_A3", "tablice", "svjetlije", "ZA PRINT") i podmape (npr. "=OUT=") se ne šalju
//   • Typenaufstellung: Excel/PDF u korijenu mape svakog aktivnog tipskog projekta (naziv sadrži "Typenaufstellung"/"Badtypen…" ili
//     "Specifikacija … Fertigbäder")
//   • narudžba kupca (samo projekti kupca B&O Prelog, oznaka narudzbaIzPdfa iz ERP-a): svaki PDF u podmapi prve razine čiji naziv sadrži
//     "narud" ("01 Narudžba", "Narudžba", "Narudžbenica"); ERP prepoznaje narudžbenicu, ostalo preskače (backend/kupaonice-narudzba.js).
//     Ako ERP vrati grešku (npr. normativ bez €/kg), ista datoteka se ponovno šalje nakon 30 min — ERP je tada ponovno obradi.
//   • praćenje izrade profila (backend/pracenje.js): SheetMetal_Kolicine.xlsx iz "02 Nacrti\Za proizvodnju\Stranice" i nestovi lasera
//     (.xlsx) iz "02 Nacrti\Laser za limove" — samo te mape, bez podmapa (=OUT=, Stare revizije); datoteka se šalje tek kad se 2 min ne mijenja.
//   • ista datoteka (veličina + vrijeme izmjene) šalje se jednom; ERP usto prepoznaje isti sadržaj. Greška se ponavlja nakon 30 min.
//   • JEDINO PISANJE NA Z: (dogovor 10.12.2026.): u korijenu mape termina ostaje samo aktualni plan (najnoviji datum u nazivu — original
//     kupca, A3 iz ERP-a i ostale izvedenice istog datuma); planske datoteke starijeg datuma premještaju se u "=OUT=". Ništa se ne prepisuje:
//     ako u =OUT= već postoji datoteka istog imena i istog sadržaja, kopija iz korijena se uklanja; ako je sadržaj drukčiji, sprema se kao _v2…
import fs from "node:fs";
import path from "node:path";
import { nadjiMapuProjekta } from "./mapa.js";
import { normIme } from "./dokumenti.js";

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
// Podmapa po imenima razina bez obzira na broj ispred ("02 Nacrti" = "Nacrti"), velika slova i dijakritike.
export function podmapa(mapa, razine) {
  let tren = mapa;
  for (const r of razine) {
    let d;
    try { d = fs.readdirSync(tren, { withFileTypes: true }).find((x) => x.isDirectory() && normIme(x.name) === normIme(r)); } catch { return null; }
    if (!d) return null;
    tren = path.join(tren, d.name);
  }
  return tren;
}
// "SheetMetal_Kolicine.xlsx", "SheetMetal_Kolicine_199-01.xlsx", "…_rev1.xlsx" — kopije ("(2)", "_STARO", "kopija") se ne šalju
export const jeSheetMetal = (ime) => /^sheet\s*metal[_\s-]*koli[cč]in[a-zčć]*([_\s-]*\d+-\d+)?([_\s-]*rev\.?\s*\d+)?\.xlsx$/i.test(String(ime).normalize("NFC"));
export const jeNest = (ime) => /\.xlsx$/i.test(ime) && !/^~\$/.test(ime);
export const MIRNO_MS = 2 * 60_000;
const mirna = (sada) => (d) => sada - Date.parse(d.izmijenjena) >= MIRNO_MS;
export const datotekeSheetMetala = (mapaProjekta, sada = Date.now()) => { const m = podmapa(mapaProjekta, ["Nacrti", "Za proizvodnju", "Stranice"]); return m ? popis(m, jeSheetMetal).filter(mirna(sada)) : []; };
export const datotekeNestova = (mapaProjekta, sada = Date.now()) => { const m = podmapa(mapaProjekta, ["Nacrti", "Laser za limove"]); return m ? popis(m, jeNest).filter(mirna(sada)) : []; };
export const jeMapaNarudzbe = (ime) => /narud/i.test(ime) && !/^=OUT=$/i.test(ime);
export const jePdfNarudzbe = (ime) => /\.pdf$/i.test(ime) && !/^~\$/.test(ime);
export function datotekeNarudzbi(mapaProjekta) {
  let mape;
  try { mape = fs.readdirSync(mapaProjekta, { withFileTypes: true }).filter((d) => d.isDirectory() && jeMapaNarudzbe(d.name)); } catch { return []; }
  return mape.flatMap((d) => popis(path.join(mapaProjekta, d.name), jePdfNarudzbe));
}

// ---------------- stariji planovi → =OUT=
export const MAPA_STARIH = "=OUT=";
// Datum plana iz naziva: "Plan Proizvodnje - 08.12.2026.pdf", "PlanProizvodnje-31.3.2026.pdf", "Plan_Proizvodnje_20_11_2026_A3.pdf" → ISO.
export function datumPlana(ime) {
  const m = String(ime || "").match(/(\d{1,2})[._-](\d{1,2})[._-](\d{4})/);
  if (!m) return "";
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  return d.getUTCDate() === +m[1] && d.getUTCMonth() === +m[2] - 1 ? d.toISOString().slice(0, 10) : "";
}
export const jePlanskaDatoteka = (ime) => /\.pdf$/i.test(ime) && /^plan[\s_-]*proizvodnje/i.test(ime) && !!datumPlana(ime);
const javljeno = new Set();
const javiJednom = (log, kljuc, poruka) => { if (!javljeno.has(kljuc)) { javljeno.add(kljuc); log(poruka); } };

// U korijenu mape termina ostavi samo planske datoteke najnovijeg datuma; starije premjesti u =OUT=. Vraća { premjesteno, uklonjeno }.
export function premjestiStarijePlanove(mapa, { probno = false, log = () => {} } = {}) {
  let imena;
  try { imena = fs.readdirSync(mapa); } catch { return { premjesteno: 0, uklonjeno: 0 }; }
  const planovi = imena.filter(jePlanskaDatoteka).filter((ime) => { try { return fs.statSync(path.join(mapa, ime)).isFile(); } catch { return false; } });
  if (planovi.length < 2) return { premjesteno: 0, uklonjeno: 0 };
  const najnoviji = planovi.map(datumPlana).sort().pop();
  const stari = planovi.filter((ime) => datumPlana(ime) < najnoviji);
  let premjesteno = 0, uklonjeno = 0;
  if (!stari.length) return { premjesteno, uklonjeno };
  const cilj = path.join(mapa, MAPA_STARIH);
  if (probno) { stari.forEach((ime) => javiJednom(log, `probno|${mapa}|${ime}`, `[PROBNO] Stariji plan ${ime} bi se premjestio u ${MAPA_STARIH}.`)); return { premjesteno, uklonjeno }; }
  fs.mkdirSync(cilj, { recursive: true });
  for (const ime of stari) {
    const izvor = path.join(mapa, ime);
    try {
      const sadrzaj = fs.readFileSync(izvor);
      const osnova = ime.slice(0, -4), nastavak = ime.slice(-4);
      let odrediste = null, isti = false;
      for (let k = 1; k <= 20; k++) {
        const kandidat = path.join(cilj, k === 1 ? ime : `${osnova}_v${k}${nastavak}`);
        if (!fs.existsSync(kandidat)) { odrediste = kandidat; break; }
        if (fs.readFileSync(kandidat).equals(sadrzaj)) { isti = true; break; }
      }
      if (isti) {
        fs.unlinkSync(izvor); // ista datoteka (bajt po bajt) već je u =OUT= — u korijenu ostaje samo aktualni plan
        uklonjeno++;
        log(`Stariji plan ${ime} već je u ${MAPA_STARIH} (isti sadržaj) — uklonjen iz korijena mape termina.`);
        continue;
      }
      if (!odrediste) { javiJednom(log, `puno|${izvor}`, `Stariji plan ${ime}: u ${MAPA_STARIH} već postoji 20 inačica — nije premješten.`); continue; }
      fs.renameSync(izvor, odrediste);
      premjesteno++;
      log(`Stariji plan ${ime} premješten u ${MAPA_STARIH}${path.basename(odrediste) !== ime ? ` kao ${path.basename(odrediste)}` : ""}.`);
    } catch (e) {
      javiJednom(log, `greska|${izvor}|${e.code || e.message}`, `Stariji plan ${ime} nije premješten u ${MAPA_STARIH} (${e.code || e.message}) — pokušat će se ponovno.`);
    }
  }
  return { premjesteno, uklonjeno };
}

const citajStanje = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; } };
const novaIliPromijenjena = (stanje, d, sada) => {
  const s = stanje[d.putanja];
  if (!s || s.velicina !== d.velicina || s.izmijenjena !== d.izmijenjena) return true;
  return (!!s.greska || !!s.ponovi) && sada - (s.pokusaj || 0) >= PONOVI_NAKON;
};

// Jedan krug. posalji(ruta, bajtovi) šalje datoteku ERP-u (PUT, application/octet-stream) i vraća odgovor ERP-a.
export async function obradiKupaonice(api, posalji, okolina, log = () => {}, { datotekaStanja, sada = Date.now() } = {}) {
  const stanje = citajStanje(datotekaStanja);
  let promjena = false, poslano = 0;
  const salji = async (d, upit, opis) => {
    // datoteka viđena u probnom načinu šalje se kad se probni način isključi
    if (!novaIliPromijenjena(stanje, d, sada) && !(stanje[d.putanja]?.probno && !okolina.probno)) return;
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
      const staro = stanje[d.putanja];
      // narudžba s greškom u ERP-u: ponovno slanje nakon 30 min; ista poruka se ne ispisuje ponovno
      const ponovi = upit.vrsta === "narudzba" && r.stanje === "greska";
      if (!r.ponovljeno && !(staro?.ponovi && staro.poruka === r.poruka)) log(`${opis} ${d.naziv}: ${r.stanje} — ${r.poruka || ""}`);
      stanje[d.putanja] = { velicina: d.velicina, izmijenjena: d.izmijenjena, stanje: r.stanje, id: r.id, ...(ponovi ? { ponovi: true, pokusaj: sada, poruka: String(r.poruka || "").slice(0, 300) } : {}) };
    } catch (e) {
      if (!stanje[d.putanja]?.greska) log(`${opis} ${d.naziv}: slanje ERP-u nije uspjelo — ${e.message}`);
      stanje[d.putanja] = { velicina: d.velicina, izmijenjena: d.izmijenjena, greska: String(e.message).slice(0, 300), pokusaj: sada };
    }
    promjena = true;
  };

  const mapaTermina = okolina.postavke?.mapaTerminaKupaonica || ZADANA_MAPA_TERMINA;
  for (const d of datotekePlana(okolina.korijen, mapaTermina)) await salji(d, { vrsta: "plan" }, "Plan kupaonica");
  // tek nakon slanja: stariji planovi iz korijena u =OUT= (aktualni ostaje)
  for (const k of okolina.korijen || []) premjestiStarijePlanove(path.join(k, mapaTermina), { probno: okolina.probno, log });

  const { projekti } = await api("GET", "/api/most/kupaonice/projekti");
  for (const p of projekti || []) {
    let mapa;
    try { mapa = nadjiMapuProjekta(okolina.korijen, String(p.sifra || "").trim(), p.mapa || ""); } catch { continue; }
    for (const d of datotekeTypena(mapa)) await salji(d, { vrsta: "typen", projektId: p.id }, `Typenaufstellung ${p.sifra}:`);
    if (p.narudzbaIzPdfa) for (const d of datotekeNarudzbi(mapa)) await salji(d, { vrsta: "narudzba", projektId: p.id }, `Narudžba ${p.sifra}:`);
    for (const d of datotekeSheetMetala(mapa, sada)) await salji(d, { vrsta: "sheetmetal", projektId: p.id }, `SheetMetal ${p.sifra}:`);
    for (const d of datotekeNestova(mapa, sada)) await salji(d, { vrsta: "nest", projektId: p.id }, `Nest ${p.sifra}:`);
  }
  if (promjena && datotekaStanja) {
    try { fs.writeFileSync(datotekaStanja, JSON.stringify(stanje, null, 1), "utf8"); } catch (e) { log(`Stanje kupaonica se ne može spremiti: ${e.message}`); }
  }
  return { poslano };
}
