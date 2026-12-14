// Prilozi XRechnunga iz mape "Anlagen <broj računa>" (npr. "Anlagen 107-1-8") u mapi računa projekta (odluka 14.12.2026):
// korisnik u nju ubaci skenirane dokumente (potpisani Aufmaß, otpremnice/Lieferscheine, CMR), a most ih sve ugradi u XRechnung
// (BG-24) redom po nazivu datoteke. Samo čitanje; dopušteni su PDF, JPG i PNG (ostalo se preskače s porukom).
import fs from "node:fs";
import path from "node:path";

const MIME = { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };
export const UPOZORENJE_MB = 10;

// Oznaka broja računa u nazivu mape: 107/1/8 → 107-1-8.
export const oznakaRacuna = (broj) => String(broj || "").trim().replace(/[\\/:*?"<>|\s]+/g, "-");
const normaliziraj = (s) => s.toLowerCase().replace(/[\s_-]+/g, "-");

export function nadjiAnlagen(mapeRacuna, brojRacuna) {
  const trazeno = normaliziraj(`anlagen-${oznakaRacuna(brojRacuna)}`);
  const poruke = [];
  let mapa = null;
  for (const m of mapeRacuna || []) {
    let stavke = [];
    try { stavke = fs.readdirSync(m, { withFileTypes: true }); } catch { continue; }
    const d = stavke.find((e) => e.isDirectory() && normaliziraj(e.name) === trazeno);
    if (d) { mapa = path.join(m, d.name); break; }
  }
  if (!mapa) return { mapa: null, datoteke: [], poruke: [`Nema mape "Anlagen ${oznakaRacuna(brojRacuna)}" uz račune — XRechnung je bez skeniranih priloga (otpremnice, CMR, Aufmaß).`] };
  const datoteke = [];
  const imena = fs.readdirSync(mapa, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, "de", { numeric: true, sensitivity: "base" }));
  for (const naziv of imena) {
    if (naziv.startsWith("~$") || naziv.startsWith(".") || /^thumbs\.db$/i.test(naziv)) continue;
    const mime = MIME[path.extname(naziv).toLowerCase()];
    if (!mime) { poruke.push(`Prilog ${naziv} je preskočen — dopušteni su samo PDF, JPG i PNG.`); continue; }
    const bajtovi = fs.readFileSync(path.join(mapa, naziv));
    if (!bajtovi.length) { poruke.push(`Prilog ${naziv} je prazan i preskočen.`); continue; }
    datoteke.push({ naziv, mime, bajtovi });
  }
  const ukupnoMb = datoteke.reduce((s, d) => s + d.bajtovi.length, 0) / 1048576;
  poruke.unshift(datoteke.length
    ? `Prilozi iz mape "${path.basename(mapa)}": ${datoteke.length} (${ukupnoMb.toFixed(1).replace(".", ",")} MB) — ${datoteke.map((d) => d.naziv).join(", ")}.`
    : `Mapa "${path.basename(mapa)}" je prazna — XRechnung je bez skeniranih priloga.`);
  if (ukupnoMb > UPOZORENJE_MB) poruke.push(`Prilozi su veliki (${ukupnoMb.toFixed(1).replace(".", ",")} MB; u XML-u oko trećinu više) — neki primatelji e-računa primaju najviše 10–15 MB. Smanjite skenove (npr. 150 dpi, crno-bijelo).`);
  return { mapa, datoteke, poruke };
}
