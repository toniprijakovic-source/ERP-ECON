// Obavezni podaci koji drugdje nedostaju: masa na stavci narudžbe kupca (otpremnice, CMR, statistika isporuka) i OIB / PDV ID kupca
// (računi, XRechnung). Testirano u kvalitetaPodataka.test.js.
import { jeStranaDrzava } from "./statistikaIsporuka.js";
import { provjeriOib } from "./zastitaNaRadu.js";

const broj = (v) => Number(String(v ?? "").replace(",", ".")) || 0;

// Redni brojevi (od 1) stavki narudžbe bez mase koje nisu označene "bez mase" (usluga, transport…).
export const stavkeBezMase = (stavke) =>
  (stavke || []).map((s, i) => (!s.bezMase && !(broj(s.masaJed) > 0) ? i + 1 : 0)).filter(Boolean);

const norm = (t) => String(t || "").trim().toLowerCase().replace(/\s+/g, " ");

// Prijedlog mase za stavku iz ranijih narudžbi kupaca: ista šifra (ako je upisana), inače isti naziv; uzima se najnovija narudžba.
// Vraća { masa, broj } (broj narudžbe iz koje je masa) ili null.
export function prijedlogMase(stavka, narudzbe, osimNarudzbeId) {
  const sifra = norm(stavka?.sifra);
  const naziv = norm(stavka?.naziv);
  if (!sifra && !naziv) return null;
  let najbolji = null;
  for (const n of narudzbe || []) {
    if (n.id === osimNarudzbeId) continue;
    for (const s of n.stavke || []) {
      const masa = broj(s.masaJed);
      if (!(masa > 0)) continue;
      const pogodak = sifra ? norm(s.sifra) === sifra : norm(s.naziv) === naziv;
      if (!pogodak) continue;
      if (!najbolji || String(n.datum || "") > najbolji.datum) najbolji = { masa, broj: n.broj || "", datum: String(n.datum || "") };
    }
  }
  return najbolji ? { masa: najbolji.masa, broj: najbolji.broj } : null;
}

// OIB (Hrvatska, 11 znamenki s kontrolnom znamenkom, smije i "HR" ispred) ili PDV ID stranog kupca (oznaka države + broj, npr. DE123456789,
// ATU12345678, CHE123456789). Vraća null ako je ispravno, inače poruku.
export function provjeriPorezniBroj(vrijednost, drzava) {
  const v = String(vrijednost || "").toUpperCase().replace(/[\s.\-/]/g, "");
  const strani = jeStranaDrzava(drzava);
  if (!v) return strani ? "Upiši PDV ID kupca (npr. DE123456789)." : "Upiši OIB kupca (11 znamenki) ili PDV ID ako je kupac strani.";
  if (/^(HR)?\d{11}$/.test(v)) return provjeriOib(v.replace(/^HR/, "")) ? null : "OIB nije ispravan — kontrolna znamenka ne odgovara. Provjeri upisane znamenke.";
  if (/^\d+$/.test(v)) return strani && v.length >= 5 ? null : "OIB mora imati 11 znamenki.";
  if (/^[A-Z]{2,3}[0-9A-Z]{2,14}$/.test(v)) return null;
  return "PDV ID nije ispravan — upiši oznaku države i broj (npr. DE123456789).";
}
