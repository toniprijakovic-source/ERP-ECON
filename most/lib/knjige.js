// Tablice knjigovodstva → ERP (Financije → Računi naplata / Računi ulazni). Most SAMO ČITA; vidi backend/racuni-knjige.js.
//  • izlazni = Fakture_Specifikacija_<god>.xls (knjigovodstvo naplate), list "<god>";  ulazni = Econ_Racuni_<god>.xlsx (knjigovodstvo ulaznih), prvi list.
//  • Putovi u postavke.json "knjige": { "izlazni": "…{god}…", "ulazni": "…{god}…" } ili zadani (Z: na serveru = D:\econ).
//  • Provjera svakih 5 min (most.js): ako se veličina ili vrijeme izmjene promijenilo, datoteka se pročita u ZASEBNOM procesu (knjige-citaj.mjs,
//    velika tablica treba puno memorije) i retci (prvih 14 stupaca) idu ERP-u. Ista datoteka (sažetak) se ne šalje dvaput.
//  • U prva tri mjeseca čita se i prošla godina (u nju se još upisuju plaćanja); ERP spaja novu i prošlu godinu.
//  • Tablica koju ERP odbije (400/413/415/422) ili koja 3 kruga zaredom dobije grešku poslužitelja ne šalje se ponovno dok se ne promijeni;
//    neuspjelo čitanje (npr. datoteka uhvaćena usred spremanja) pokušava se još 2 kruga, pa čeka promjenu.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const ZADANE_KNJIGE = {
  izlazni: { put: "Z:/ECON_{god}/ECON_{god}/Econ_{god}_Fakture/Fakture_Specifikacija_{god}.xls", list: "{god}" },
  ulazni: { put: "Z:/ECON_{god}/ECON_{god}/Econ_{god}_Knjigovodstvo/Econ_Racuni_{god}.xlsx", list: "" },
};
const CITAC = path.join(path.dirname(fileURLToPath(import.meta.url)), "knjige-citaj.mjs");
const ROK_MS = 3 * 60 * 1000;
const NAJVISE_POKUSAJA = 3;
const ODBIJENO = new Set([400, 413, 415, 422]);
const statusIz = (poruka) => Number((String(poruka || "").match(/ → (\d{3}) /) || [])[1]) || 0;

// Pokreni čitač u zasebnom procesu; vraća { list, redovi }.
export function procitajTablicu(datoteka, list, { node = process.execPath, citac = CITAC } = {}) {
  return new Promise((ok, ne) => {
    const p = spawn(node, ["--max-old-space-size=2048", citac, datoteka, list || ""], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const izlaz = [], greske = [];
    p.stdout.on("data", (d) => izlaz.push(d));
    p.stderr.on("data", (d) => greske.push(d));
    const t = setTimeout(() => { p.kill(); ne(new Error("Čitanje tablice traje predugo.")); }, ROK_MS);
    p.on("error", (e) => { clearTimeout(t); ne(e); });
    p.on("close", (kod) => {
      clearTimeout(t);
      if (kod !== 0) return ne(new Error(Buffer.concat(greske).toString("utf8").slice(0, 300) || `čitač je završio s kodom ${kod}`));
      try { ok(JSON.parse(Buffer.concat(izlaz).toString("utf8"))); } catch (e) { ne(new Error(`Čitač nije vratio ispravan JSON (${e.message}).`)); }
    });
  });
}

const citajStanje = (datoteka) => { try { return JSON.parse(fs.readFileSync(datoteka, "utf8")); } catch { return { datoteke: {} }; } };
const spremiStanje = (datoteka, stanje) => { const priv = `${datoteka}.tmp`; fs.writeFileSync(priv, JSON.stringify(stanje)); fs.renameSync(priv, datoteka); };

// Jedan krug. api(metoda, ruta, tijelo) = JSON. citaj = zamjena za procitajTablicu (testovi). Vraća broj poslanih tablica.
export async function obradiKnjige(api, okolina, log = () => {}, { citaj = procitajTablicu, sada = new Date() } = {}) {
  const { vrste = [] } = await api("GET", "/api/most/knjige/postavke");
  const stanje = citajStanje(okolina.datotekaStanjaKnjiga);
  stanje.datoteke = stanje.datoteke || {};
  const godina = sada.getFullYear();
  const godine = sada.getMonth() < 3 ? [godina - 1, godina] : [godina];
  const obradjeno = new Set(); // put bez {god} → ista datoteka samo jednom
  let poslano = 0;
  try {
    for (const vrsta of vrste) {
      const zad = ZADANE_KNJIGE[vrsta];
      if (!zad) continue;
      const predlozak = okolina.knjige?.[vrsta] || zad.put;
      for (const god of godine) {
        const datoteka = predlozak.replaceAll("{god}", String(god));
        if (obradjeno.has(datoteka)) continue;
        obradjeno.add(datoteka);
        let st;
        try { st = fs.statSync(datoteka); } catch { continue; } // datoteke (još) nema
        const kljuc = `${vrsta}|${god}`;
        const z = stanje.datoteke[kljuc];
        const ista = z && z.mtimeMs === st.mtimeMs && z.velicina === st.size;
        if (ista && !(z.greska && (z.pokusaja || 0) < NAJVISE_POKUSAJA)) continue;
        const pokusaja = ista ? (z.pokusaja || 0) + 1 : 1;
        let bajtovi;
        try { bajtovi = fs.readFileSync(datoteka); } catch (e) { if (z?.greska !== e.code) log(`Tablica ${path.basename(datoteka)}: ne može se pročitati (${e.code || e.message}) — idući krug.`); stanje.datoteke[kljuc] = { ...z, greska: e.code }; continue; }
        const sazetak = crypto.createHash("sha256").update(bajtovi).digest("hex");
        if (z?.sazetak === sazetak) { stanje.datoteke[kljuc] = { ...z, mtimeMs: st.mtimeMs, velicina: st.size }; continue; }
        let procitano;
        try { procitano = await citaj(datoteka, (zad.list || "").replaceAll("{god}", String(god))); } catch (e) {
          const poruka = String(e.message).slice(0, 200);
          if (z?.greska !== poruka) log(`Tablica ${path.basename(datoteka)}: ${poruka}`);
          stanje.datoteke[kljuc] = { mtimeMs: st.mtimeMs, velicina: st.size, greska: poruka, pokusaja };
          continue;
        }
        let odg;
        try {
          odg = await api("POST", "/api/most/knjige", { vrsta, godina: god, datoteka: path.basename(datoteka), izmijenjeno: new Date(st.mtimeMs).toISOString(), sazetak, redovi: procitano.redovi });
        } catch (e) {
          const status = statusIz(e.message);
          const pet = status >= 500 && status <= 599;
          const uzastopno = pet && z?.sazetakSlanja === sazetak ? (z.pokusaji5xx || 0) + 1 : 1;
          // Mreža, prijava mosta ili prvi 5xx: prekid kruga, ista tablica idući krug. Trajno odbijena: čeka promjenu datoteke.
          if (!ODBIJENO.has(status) && !(pet && uzastopno >= NAJVISE_POKUSAJA)) {
            if (pet) stanje.datoteke[kljuc] = { ...z, sazetakSlanja: sazetak, pokusaji5xx: uzastopno };
            throw e;
          }
          const poruka = `ERP je odbio tablicu: ${String(e.message).slice(0, 200)}`;
          log(`Tablica ${path.basename(datoteka)}: ${poruka} — ne šalje se ponovno dok se datoteka ne promijeni.`);
          stanje.datoteke[kljuc] = { mtimeMs: st.mtimeMs, velicina: st.size, greska: poruka, pokusaja: NAJVISE_POKUSAJA };
          continue;
        }
        stanje.datoteke[kljuc] = { mtimeMs: st.mtimeMs, velicina: st.size, sazetak };
        if (odg?.stanje !== "isti") { poslano++; log(`Tablica ${path.basename(datoteka)} → ERP (${procitano.redovi.length} redaka).`); }
      }
    }
  } finally {
    spremiStanje(okolina.datotekaStanjaKnjiga, stanje);
  }
  return poslano;
}
