// Naredbe iz aplikacije prevedene u naredbe termostata. Rade s bilo kojim upravljačem
// (oblak, lokalno, demo): svaki ima uredjaj(id) i naredba(id, kod, vrijednost).

import { KOD, NACIN, formatTemperature } from "./status.js";

export const NACINI = ["rucno", "raspored", "odsutan", "iskljuceno"];

function trazi(upravljac, id) {
  const u = upravljac.uredjaj(id);
  if (!u) throw Object.assign(new Error("Taj termostat ne postoji."), { status: 404 });
  if (!u.podrzan) throw Object.assign(new Error("Ovaj uređaj ne šalje status termostata, pa se njime ne može upravljati."), { status: 409 });
  return u;
}

/** Način rada kako ga prikazuje aplikacija. */
export function nacinUredjaja(u) {
  if (!u || !u.podrzan) return null;
  if (u.ukljucen === false) return "iskljuceno";
  if (u.odsutan) return "odsutan";
  if (u.nacin === NACIN.RASPORED || (u.nacin == null && u.program)) return "raspored";
  return "rucno";
}

export async function postaviTemperaturu(upravljac, id, temperatura) {
  const u = trazi(upravljac, id);
  if (u.ukljucen === false) throw Object.assign(new Error("Termostat je isključen. Prvo ga uključi."), { status: 409 });
  const vrijednost = formatTemperature(temperatura, u.min, u.max);
  return { uredjaj: await upravljac.naredba(id, KOD.TEMPERATURA, vrijednost) };
}

export async function postaviNacin(upravljac, id, nacin) {
  if (!NACINI.includes(nacin)) throw Object.assign(new Error("Nepoznat način rada."), { status: 400 });
  let u = trazi(upravljac, id);

  if (nacin === "iskljuceno") {
    u = await upravljac.naredba(id, KOD.SNAGA, "0");
    if (u.ukljucen === false) return { uredjaj: u };
    // Neki Saswell termostati ne prihvaćaju gašenje na daljinu — tada je "isključeno" zaštita od smrzavanja.
    if (!u.odsutan) u = await upravljac.naredba(id, KOD.ODSUTAN, "1");
    return {
      uredjaj: u,
      napomena: "Ovaj termostat se ne može ugasiti na daljinu, pa je uključen način Odsutan (zaštita od smrzavanja, 5 °C).",
    };
  }

  if (u.ukljucen === false) u = await upravljac.naredba(id, KOD.SNAGA, "1");
  if (nacin === "odsutan") {
    if (!u.odsutan) u = await upravljac.naredba(id, KOD.ODSUTAN, "1");
    return { uredjaj: u };
  }
  if (u.odsutan) u = await upravljac.naredba(id, KOD.ODSUTAN, "0");
  const zeljeni = nacin === "raspored" ? NACIN.RASPORED : NACIN.RUCNO;
  if (u.nacin !== zeljeni) u = await upravljac.naredba(id, KOD.NACIN, String(zeljeni));
  return { uredjaj: u };
}
