// Saswell (Scinan) status termostata ("S00") i pomoćne funkcije za vrijednosti naredbi.
//
// Lokalno (TCP 2000) status izgleda ovako:
//   snaga,trenutna,zeljena,jedinica,odsutan,program,ventilator,rad,nacin[,min,max,tipNacina]
//   npr. "1,21.5,21.5,0,0,0,0,0,0,05,35"
// U oblaku je ispred toga još jedno polje (vrijeme u ms), pa se sve pomiče za jedno mjesto.
// Izvor: https://github.com/Skarbo/hass-scinan-thermostat (pyscinan, PROTOCOL.md).

export const MIN_TEMP = 5;
export const MAX_TEMP = 35;

// Kodovi naredbi (isti lokalno i u oblaku; u oblaku se šalju bez "S").
export const KOD = {
  STATUS: "00",
  SNAGA: "01",
  TEMPERATURA: "02",
  ODSUTAN: "03",
  NACIN: "12",
};

// Sustavni način (S12): 0 = ručno (komfor), 1 = raspored (auto), 2 = dan/noć.
export const NACIN = { RUCNO: 0, RASPORED: 1, DAN_NOC: 2 };

const broj = (v, i) => {
  const n = parseFloat(v[i]);
  return Number.isFinite(n) ? n : null;
};
const daNe = (v, i) => {
  const n = broj(v, i);
  return n === null ? null : n === 1;
};

/** Pročita status; vraća null ako to nije status termostata (nema temperatura). */
export function procitajStatus(sirovo, { oblak = false } = {}) {
  if (typeof sirovo !== "string" || !sirovo.trim()) return null;
  let v = sirovo.trim().split(",").map((s) => s.trim());
  let vrijeme = null;
  if (oblak) {
    const ms = Number(v[0]);
    if (Number.isFinite(ms) && ms > 1e11) vrijeme = new Date(ms).toISOString();
    v = v.slice(1);
  }
  const trenutna = broj(v, 1);
  const zeljena = broj(v, 2);
  if (v.length < 3 || trenutna === null || zeljena === null) return null;
  return {
    ukljucen: daNe(v, 0),
    trenutna,
    zeljena,
    jedinica: broj(v, 3), // 0 = °C
    odsutan: daNe(v, 4),
    program: daNe(v, 5),
    nacin: broj(v, 8),
    min: broj(v, 9) ?? MIN_TEMP,
    max: broj(v, 10) ?? MAX_TEMP,
    vrijeme,
    sirovo,
  };
}

/** Temperatura kako je termostat očekuje: koraci od 0,5, unutar granica, oblik "21.5" / "05.0". */
export function formatTemperature(t, min = MIN_TEMP, max = MAX_TEMP) {
  const n = Number(t);
  if (!Number.isFinite(n)) throw new Error("Temperatura nije broj.");
  const ogranicena = Math.min(Math.max(n, min), max);
  return (Math.round(ogranicena * 2) / 2).toFixed(1).padStart(4, "0");
}

/** Pokazuje li status uređaja da je naredba provedena (koristi se dok se čeka oblak). */
export function naredbaProvedena(u, kod, vrijednost) {
  if (!u || !u.podrzan) return false;
  if (kod === KOD.TEMPERATURA) return u.zeljena === Number(vrijednost);
  if (kod === KOD.ODSUTAN) return u.odsutan === (vrijednost === "1");
  if (kod === KOD.SNAGA) return u.ukljucen === (vrijednost === "1");
  if (kod === KOD.NACIN) return u.nacin === Number(vrijednost);
  return true;
}

/**
 * Jedan uređaj u obliku koji koriste server i aplikacija.
 * `podrzan` je false kad uređaj ne šalje status u poznatom obliku (npr. prijemnik bez termostata).
 */
export function napraviUredjaj({ id, naziv = null, tip = null, tvrtka = null, online = false, status = null, sirovo = null }) {
  const s = status;
  const grije = Boolean(
    online && s && s.ukljucen !== false && !s.odsutan && s.trenutna < s.zeljena,
  );
  return {
    id,
    naziv: naziv || id,
    tip,
    tvrtka,
    online: Boolean(online),
    podrzan: Boolean(s),
    ukljucen: s ? s.ukljucen : null,
    odsutan: s ? s.odsutan : null,
    program: s ? s.program : null,
    nacin: s ? s.nacin : null,
    trenutna: s ? s.trenutna : null,
    zeljena: s ? s.zeljena : null,
    min: s ? s.min : MIN_TEMP,
    max: s ? s.max : MAX_TEMP,
    // Termostat ne javlja radi li relej; ovo je procjena (trenutna < željena).
    grije,
    vrijemeStatusa: s ? s.vrijeme : null,
    sirovo: sirovo ?? (s ? s.sirovo : null),
  };
}
