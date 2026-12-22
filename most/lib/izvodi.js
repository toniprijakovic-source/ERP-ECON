// Bankovni izvodi → ERP (stanje na kontu). Most SAMO ČITA mape izvoda — nikad u njih ne piše. Čitanje i provjera izvoda: backend/izvodi.js.
//  • RBA: camt.053 XML u mapi godine i njezinim podmapama mjeseci (zadano \\192.168.100.250\econ-rba\{god}\<MM-GGGG>). PDF-ovi RBA se ne šalju.
//  • Deutsche Bank: dnevni PDF "Kontoauszug…" izravno u mapi (zadano Z: ECON_{god}\ECON-DE_{god}\Econ-DE_{god}_Banka\DB-Kto-AUSZÜGE),
//    bez podmapa (Monatsauszüge) i bez obračuna naknada (Abrechnung).
//  • Mape se mogu promijeniti u postavke.json: "mapeIzvoda": { "rba": "…{god}…", "db": "…{god}…" }.
//  • Što je poslano (veličina, vrijeme izmjene, sažetak) pamti se u izvodi-stanje.json pokraj mosta — ista datoteka se ne šalje dvaput.
//    Datoteka koju ERP odbije (400/413/415/422) ili koja 3 kruga zaredom dobije grešku poslužitelja (5xx) se ne šalje ponovno dok se ne
//    promijeni ili dok ERP ne javi novu inačicu čitača (tada se ponovno šalju SVE datoteke; ERP za nepromijenjene odgovori "isti").
//    Ostale greške (mreža, 401/403/404/429…) prekidaju krug — ista datoteka ide idući krug.
//  • Svaki krug ERP dobije stanje mape (vidi li most mapu, broj datoteka, zadnja datoteka) — tako se na kartici vidi i problem s pravima.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const ZADANE_MAPE = {
  rba: String.raw`\\192.168.100.250\econ-rba\{god}`,
  db: String.raw`\\192.168.100.250\econ\ECON_{god}\ECON-DE_{god}\Econ-DE_{god}_Banka\DB-Kto-AUSZÜGE`,
};
const NAJVISE_PO_KRUGU = 40; // slanja po krugu
const NAJVISE_5XX = 3; // uzastopnih grešaka poslužitelja za istu datoteku prije nego se preskoči
const ODBIJENO = new Set([400, 413, 415, 422]);
const statusIz = (poruka) => Number((String(poruka || "").match(/ → (\d{3}) /) || [])[1]) || 0;
const datumIzNaziva = (naziv) => (String(naziv).match(/(\d{4}-\d\d-\d\d)/) || [])[1] || "";
const jeDatotekaIzvoda = (racun, naziv) => (racun === "rba" ? /\.xml$/i.test(naziv) : /^Kontoauszug.*\.pdf$/i.test(naziv));

// Datoteke izvoda jednog računa u mapi jedne godine: [{ rel, puna, naziv }] (rel = put unutar mape, s kosom crtom) ili null ako mape nema.
// RBA: mapa godine i jedna razina podmapa (mjeseci); Deutsche Bank: samo sama mapa.
export function popisDatoteka(racun, mapa) {
  if (!fs.existsSync(mapa)) return null;
  const out = [];
  for (const e of fs.readdirSync(mapa, { withFileTypes: true })) {
    if (e.isFile() && jeDatotekaIzvoda(racun, e.name)) out.push({ rel: e.name, puna: path.join(mapa, e.name), naziv: e.name });
    else if (racun === "rba" && e.isDirectory()) {
      let unutra = [];
      try { unutra = fs.readdirSync(path.join(mapa, e.name), { withFileTypes: true }); } catch { continue; }
      for (const f of unutra) if (f.isFile() && jeDatotekaIzvoda(racun, f.name)) out.push({ rel: `${e.name}/${f.name}`, puna: path.join(mapa, e.name, f.name), naziv: f.name });
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

const citajStanje = (datoteka) => { try { return JSON.parse(fs.readFileSync(datoteka, "utf8")); } catch { return { datoteke: {} }; } };
const spremiStanje = (datoteka, stanje) => { const priv = `${datoteka}.tmp`; fs.writeFileSync(priv, JSON.stringify(stanje)); fs.renameSync(priv, datoteka); };

// Jedan krug. api(metoda, ruta, tijelo) = JSON; apiDatoteka(ruta, bajtovi) = PUT bajtova. Vraća broj novih/izmijenjenih izvoda.
export async function obradiIzvode(api, apiDatoteka, okolina, log = () => {}) {
  const { od = "", racuni = [], verzija = "" } = await api("GET", "/api/most/izvodi/postavke");
  const datotekaStanja = okolina.datotekaStanjaIzvoda;
  const stanje = citajStanje(datotekaStanja);
  stanje.datoteke = stanje.datoteke || {};
  stanje.nedostupno = stanje.nedostupno || {};
  // Nova inačica čitača u ERP-u: sve datoteke šalju se ponovno (i odbijene i već pročitane — novi čitač ih možda čita drukčije).
  if (verzija && stanje.verzija !== verzija) {
    if (stanje.verzija) stanje.datoteke = {};
    stanje.verzija = verzija;
  }
  const godina = new Date().getFullYear();
  const odGodine = Number(String(od).slice(0, 4)) || godina;
  let poslano = 0, pokusaja = 0;
  try {
    for (const racun of racuni) {
      const predlozak = okolina.mapeIzvoda?.[racun] || ZADANE_MAPE[racun];
      if (!predlozak) continue;
      let dostupno = false, broj = 0, zadnja = "", zadnjaMs = 0, greske = 0, poruka = "";
      const mapaPrikaz = predlozak.replaceAll("{god}", String(godina));
      // Mapa bez {god} je ista za sve godine — čita se jednom.
      const godine = predlozak.includes("{god}") ? [godina - 1, godina] : [godina];
      for (const god of godine) {
        if (god < odGodine) continue;
        const mapa = predlozak.replaceAll("{god}", String(god));
        let datoteke;
        try { datoteke = popisDatoteka(racun, mapa); } catch (e) { poruka = `Mapa ${mapa} se ne može čitati (${e.code || e.message}).`; continue; }
        if (!datoteke) continue;
        dostupno = true;
        for (const f of datoteke) {
          const dn = datumIzNaziva(f.naziv);
          if (dn && od && dn < od) continue;
          broj++;
          const kljuc = `${racun}/${god}/${f.rel}`;
          let st;
          try { st = fs.statSync(f.puna); } catch { continue; }
          if (st.mtimeMs >= zadnjaMs) { zadnjaMs = st.mtimeMs; zadnja = f.naziv; } // zadnja spremljena datoteka
          const z = stanje.datoteke[kljuc];
          if (z?.gotovo && z.mtimeMs === st.mtimeMs && z.velicina === st.size) { if (z.greska) greske++; continue; }
          if (pokusaja >= NAJVISE_PO_KRUGU) continue; // ostalo idući krug
          let bajtovi;
          try { bajtovi = fs.readFileSync(f.puna); } catch { continue; } // npr. datoteka se upravo sprema — idući krug
          const sazetak = crypto.createHash("sha256").update(bajtovi).digest("hex");
          if (z?.gotovo && z.sazetak === sazetak) { stanje.datoteke[kljuc] = { ...z, mtimeMs: st.mtimeMs, velicina: st.size }; if (z.greska) greske++; continue; }
          const ruta = `/api/most/izvodi?racun=${encodeURIComponent(racun)}&kljuc=${encodeURIComponent(kljuc)}&naziv=${encodeURIComponent(f.naziv)}`;
          pokusaja++;
          try {
            const odgovor = await apiDatoteka(ruta, bajtovi);
            stanje.datoteke[kljuc] = { mtimeMs: st.mtimeMs, velicina: st.size, sazetak, gotovo: true };
            if (odgovor?.stanje !== "isti") poslano++;
          } catch (e) {
            const status = statusIz(e.message);
            const greska = String(e.message).slice(0, 300);
            const pet = status >= 500 && status <= 599;
            const uzastopno = pet && z?.sazetak === sazetak ? (z.pokusaji5xx || 0) + 1 : 1;
            if (!ODBIJENO.has(status) && !(pet && uzastopno >= NAJVISE_5XX)) {
              // Mreža, prijava mosta, preopterećenje ili prvi 5xx: prekid kruga, ista datoteka idući krug (5xx se broji uz datoteku).
              if (pet) stanje.datoteke[kljuc] = { mtimeMs: st.mtimeMs, velicina: st.size, sazetak, gotovo: false, pokusaji5xx: uzastopno };
              throw e;
            }
            if (z?.greska !== greska) log(`Izvod ${kljuc}: ${pet ? `ERP ${uzastopno}× zaredom vratio grešku — preskače se dok se datoteka ne promijeni. ` : ""}${greska}`);
            stanje.datoteke[kljuc] = { mtimeMs: st.mtimeMs, velicina: st.size, sazetak, gotovo: true, greska };
            greske++;
          }
        }
      }
      // Bez pristupa mapi (npr. prava servisnog računa) most bi inače šutio — zabilježi jednom, a ERP to prikaže na kartici.
      if (!dostupno && !stanje.nedostupno[racun]) log(`Bankovni izvodi (${racun}): mapa ${mapaPrikaz} nije dostupna (postoji li i smije li je most čitati?).${poruka ? ` ${poruka}` : ""}`);
      stanje.nedostupno[racun] = !dostupno;
      // Stanje mape nije bitno za uvoz — ako slanje ne uspije, drugi račun se svejedno obrađuje.
      try { await api("POST", "/api/most/izvodi/stanje", { racun, dostupno, mapa: mapaPrikaz, brojDatoteka: broj, zadnja, greske, poruka }); } catch { /* idući krug */ }
    }
  } finally {
    spremiStanje(datotekaStanja, stanje);
  }
  if (poslano) log(`Bankovni izvodi → ERP: ${poslano}`);
  return poslano;
}
