// Običan račun čiji XML nije kopiran u mapu računa projekta: most ga traži u Konplastu (IFZ/IFB, kao i avansni u IP), samo čitanjem.
// Broj se može upisati i s crticama ("133-1-8", kao u nazivu datoteke i mape Anlagen) — isto je što i Konplastov "133/1/8".
// Privremene mape i izmišljeni podaci (XML računa 13/1/8 iz primjera, preinačen u druge brojeve).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { obradi, normalizirajBroj } from "../lib/obradi.js";

const mapa = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };

provjeri(normalizirajBroj("133-1-8") === "133/1/8" && normalizirajBroj(" 133 / 1 / 8 ") === "133/1/8" && normalizirajBroj("133/1/8") === "133/1/8" && normalizirajBroj("") === "", "Broj: crtice i razmaci → Konplastov oblik");

const izvor = fs.readFileSync(path.join(mapa, "primjeri", "konplast-13-1-8.xml"), "utf8");
const sBrojem = (broj) => izvor.replaceAll("13/1/8", broj);
const postavke = JSON.parse(fs.readFileSync(path.join(mapa, "postavke.json"), "utf8"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "econ-konplast-racun-"));
const korijen = path.join(tmp, "Projekti"), konplast = path.join(tmp, "Konplast"), izlaz = path.join(tmp, "Probno");
const rechnungen = path.join(korijen, "RN 170-999_Test", "Rechnungen");
fs.mkdirSync(rechnungen, { recursive: true });
const god = String(new Date().getFullYear());
const mapaKonplasta = (vrsta, redni) => { const d = path.join(konplast, god, "Dokumenti_IFA", vrsta, redni); fs.mkdirSync(d, { recursive: true }); return d; };
// Isti redni broj u dvije vrste (kao u stvarnom Konplastu: IFZ\000133 = 133/1/8, IFB\000133 = 133/1/15).
const ifz = mapaKonplasta("IFZ", "000133");
fs.writeFileSync(path.join(ifz, "1_26-133-1-8.xml"), sBrojem("133/1/8"));
const ifb = mapaKonplasta("IFB", "000133");
fs.writeFileSync(path.join(ifb, "1_26-133-1-15.xml"), sBrojem("133/1/15"));
// U mapi računa projekta je samo stariji račun 12/1/8.
fs.writeFileSync(path.join(rechnungen, "1_26-12-1-8.xml"), sBrojem("12/1/8"));
const prijeKonplasta = JSON.stringify([fs.readdirSync(ifz), fs.readdirSync(ifb)]);

const okolina = { korijen, korijenKonplasta: konplast, postavke: { ...postavke, mapeRacuna: ["Rechnungen", "Fakture"] }, probno: true, probnoIzlaz: izlaz,
  primjeri: path.join(tmp, "nema-primjera"), java: null, jar: "", konfig: "" };
const zadatak = (racunBroj) => ({ sifra: "RN 170-999", mapa: "", eAdresa: "e-rechnung@example.com", referenca: "", racunBroj });

try {
  const r1 = await obradi(zadatak("133-1-8"), okolina);
  provjeri(r1.poruke.some((p) => /^Račun: 133\/1\/8 od .*\(Konplast, račun\)$/.test(p)), "Upisano 133-1-8: pronađen 133/1/8 u Konplastu (IFZ), kao običan račun");

  const r2 = await obradi(zadatak("133/1/15"), okolina);
  provjeri(r2.poruke.some((p) => /^Račun: 133\/1\/15 od .*\(Konplast, račun\)$/.test(p)), "Isti redni broj u IFB: pronađen baš 133/1/15");

  const r3 = await obradi(zadatak("12-1-8"), okolina);
  provjeri(r3.poruke.some((p) => /^Račun: 12\/1\/8 od .*\(Rechnungen[\\/]1_26-12-1-8\.xml\)$/.test(p)), "Upisano 12-1-8: pronađen u mapi računa projekta (prednost pred Konplastom)");

  const r4 = await obradi(zadatak(""), okolina);
  provjeri(r4.poruke.some((p) => /^Račun: 12\/1\/8 od /.test(p)), "Prazan broj: najnoviji račun iz mape računa (Konplast se ne pretražuje)");

  let greska = "";
  try { await obradi(zadatak("999-1-8"), okolina); } catch (e) { greska = e.message; }
  provjeri(/Račun 999\/1\/8 nije pronađen .* ni u Konplastu/.test(greska), `Nepostojeći broj: jasna greška (${greska.slice(0, 90)}…)`);

  provjeri(JSON.stringify([fs.readdirSync(ifz), fs.readdirSync(ifb)]) === prijeKonplasta, "U Konplast se ništa ne piše");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (neuspjeh) { console.error(`${neuspjeh} provjera nije prošlo.`); process.exit(1); }
console.log("Sve provjere su prošle.");
