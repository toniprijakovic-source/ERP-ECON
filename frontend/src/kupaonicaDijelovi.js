// Naljepnice i gotovost dijelova kupaonica: proizvodni broj (PB) = POD + stranice MK-1 … MK-n (komplet; n po tipu kompleta, zadano 4) + KROV.
// Naljepnica nosi B&O oznaku PB-a ("500-080-301"), tip i dio ("Typ 3, MK-1") i QR s poveznicom ?dio=<projekt>~<PB>~<dio>.
// Skeniranje (ručni skener uz prešu ili mobitel) upisuje gotovost na poslužitelju (backend/kupaonice-dijelovi.js), koji sam postavlja
// "spremno za otpremu": pod kad je skeniran pod, komplet kad su skenirane sve stranice (krov nije uvjet — isporučuje se kasnije, samo evidencija).
// Ručni skener radi kao tipkovnica s AMERIČKIM rasporedom (tvornička postavka); znak se čita iz fizičke tipke (KeyboardEvent.code), pa
// hrvatski raspored u Windowsima ne smeta (Y/Z, : / ? ~ inače izlaze krivo). Testirano u kupaonicaDijelovi.test.js.
import { kodProjekta } from "./planKupaonica.js";
import { kodIzKarticeOperatera } from "./karticaOperatera.js";

export const MAX_STRANICA = 9;
export const brojStranica = (stavka) => { const n = Number(stavka?.brojStranica); return Number.isInteger(n) && n >= 1 && n <= MAX_STRANICA ? n : 4; };
export const nazivDijela = (dio) => (dio === "pod" ? "POD" : dio === "krov" ? "KROV" : /^s\d$/.test(dio || "") ? `MK-${dio.slice(1)}` : String(dio || ""));

// "Stranica Typ 2B KU (500-80)", "Typ B3-TK", "2A GS" → "Typ 2B KU", "Typ B3-TK", "Typ 2A GS"
export const tipNaljepnice = (oznaka) => {
  const t = String(oznaka || "").trim().replace(/\s*\(\s*500\s*-\s*\d+\s*\)\s*$/, "").replace(/^(pod|stranic[ae]|str\.?|komplet)\s+/i, "").replace(/^typ\.?\s*/i, "").trim();
  return t ? `Typ ${t}` : "";
};

// B&O oznaka PB-a kao u njihovom planu proizvodnje: 500-<projekt 3 znamenke>-<PB 3 znamenke>; bez koda projekta u nazivu → "".
export const oznakaBO = (projekt, pb) => {
  const k = kodProjekta(projekt);
  const b = String(pb?.broj ?? "").trim();
  if (!k || !/^\d{1,4}$/.test(b)) return "";
  return `500-${k.padStart(3, "0")}-${b.padStart(3, "0")}`;
};

const ID = "[A-Za-z0-9_-]{1,80}";
export const kodDijela = (projektId, pbId, dio) => `${projektId}~${pbId}~${dio}`;
export const procitajKodDijela = (kod) => {
  const m = new RegExp(`^(${ID})~(${ID})~(pod|krov|s[1-9])$`).exec(String(kod || "").trim());
  return m ? { projektId: m[1], pbId: m[2], dio: m[3] } : null;
};
export const adresaDijela = (origin, kod) => `${origin}/?dio=${encodeURIComponent(kod)}`;

const komplet = (projekt, pb) => (projekt?.stavkeKomplet || []).find((s) => s.id === pb?.stranicaId) || null;
const pod = (projekt, pb) => (projekt?.stavkePod || []).find((s) => s.id === pb?.podId) || null;

// Dijelovi PB-a redom: pod, MK-1 … MK-n, krov — s tipom (pod: tip poda; stranice i krov: tip kompleta, nisu uvijek isti).
export function dijeloviPB(projekt, pb) {
  const out = [];
  if (pb?.podId) out.push({ dio: "pod", naziv: "POD", tip: tipNaljepnice(pod(projekt, pb)?.oznaka), grupa: "pod" });
  if (pb?.stranicaId) {
    const k = komplet(projekt, pb);
    const n = brojStranica(k);
    const tip = tipNaljepnice(k?.oznaka);
    for (let i = 1; i <= n; i++) out.push({ dio: `s${i}`, naziv: `MK-${i}`, tip, grupa: "stranice", redni: `${i}/${n}` });
    out.push({ dio: "krov", naziv: "KROV", tip, grupa: "krov" });
  }
  return out;
}

const datumPB = (projekt, pbId) => (projekt?.isporuke || []).filter((i) => i.proizvodniBrojId === pbId && i.datum).map((i) => i.datum).sort()[0] || "";
const prirodno = (a, b) => String(a).localeCompare(String(b), "hr", { numeric: true });

// Popis naljepnica za ispis: PB-ovi po datumu isporuke pa broju; unutar PB-a pod, stranice, krov (prema odabranim grupama).
export function naljepnicePB(projekt, pbIds, grupe = { pod: true, stranice: true, krov: true }, origin = "") {
  const skup = new Set(pbIds);
  return (projekt?.proizvodniBrojevi || []).filter((pb) => skup.has(pb.id))
    .sort((a, b) => (datumPB(projekt, a.id) || "9999").localeCompare(datumPB(projekt, b.id) || "9999") || prirodno(a.broj, b.broj))
    .flatMap((pb) => dijeloviPB(projekt, pb).filter((d) => grupe[d.grupa]).map((d) => ({
      ...d, pbId: pb.id, broj: String(pb.broj ?? ""), bo: oznakaBO(projekt, pb), rn: projekt.sifra || "",
      qr: adresaDijela(origin, kodDijela(projekt.id, pb.id, d.dio)),
    })));
}

// Stanje dijelova PB-a iz aktivnih zapisa poslužitelja ({ pbId, dio, vrsta, operaterIme, upisao, upisano, datum }).
export function stanjeDijelova(projekt, pb, zapisi) {
  const moji = (zapisi || []).filter((z) => z.pbId === pb?.id);
  const nadji = (dio, vrsta = "gotovo") => moji.find((z) => z.dio === dio && z.vrsta === vrsta) || null;
  const dijelovi = dijeloviPB(projekt, pb).map((d) => ({ ...d, zapis: nadji(d.dio) }));
  const stranice = dijelovi.filter((d) => d.grupa === "stranice");
  return {
    dijelovi,
    pod: dijelovi.find((d) => d.dio === "pod")?.zapis || null,
    stranicaGotovo: stranice.filter((d) => d.zapis).length,
    stranicaUkupno: stranice.length,
    krovGotov: nadji("krov"),
    krovIsporucen: nadji("krov", "isporuceno"),
    imaZapisa: moji.length > 0,
  };
}

// Što je skenirano: kartica operatera, QR lista savijanja (?sav=) ili naljepnica dijela kupaonice (?dio=).
export function prepoznajSken(tekst) {
  const t = String(tekst || "").trim();
  if (!t) return null;
  const op = kodIzKarticeOperatera(t);
  if (op) return { vrsta: "operater", kod: op };
  const param = (ime) => { const m = new RegExp(`[?&]${ime}=([^&#\\s]+)`).exec(t); if (!m) return ""; try { return decodeURIComponent(m[1]); } catch { return ""; } };
  const sav = param("sav");
  if (sav) return { vrsta: "savijanje", kod: sav };
  const dio = param("dio");
  if (dio) { const k = procitajKodDijela(dio); return k ? { vrsta: "dio", kod: dio, ...k } : { vrsta: "nepoznato", tekst: t }; }
  if (param("mb")) return { vrsta: "maticni", kod: param("mb") };
  return { vrsta: "nepoznato", tekst: t };
}

// Znak iz fizičke tipke uz američki raspored (skener je tvornički postavljen na US tipkovnicu).
const US = {
  Minus: ["-", "_"], Equal: ["=", "+"], BracketLeft: ["[", "{"], BracketRight: ["]", "}"], Backslash: ["\\", "|"], Semicolon: [";", ":"], Quote: ["'", "\""],
  Comma: [",", "<"], Period: [".", ">"], Slash: ["/", "?"], Backquote: ["`", "~"], Space: [" ", " "], IntlBackslash: ["\\", "|"],
  Digit1: ["1", "!"], Digit2: ["2", "@"], Digit3: ["3", "#"], Digit4: ["4", "$"], Digit5: ["5", "%"], Digit6: ["6", "^"], Digit7: ["7", "&"], Digit8: ["8", "*"], Digit9: ["9", "("], Digit0: ["0", ")"],
  NumpadDivide: ["/", "/"], NumpadMultiply: ["*", "*"], NumpadSubtract: ["-", "-"], NumpadAdd: ["+", "+"], NumpadDecimal: [".", "."],
};
export const znakIzTipke = (code, shift) => {
  const c = String(code || "");
  let m = /^Key([A-Z])$/.exec(c);
  if (m) return shift ? m[1] : m[1].toLowerCase();
  m = /^Numpad(\d)$/.exec(c);
  if (m) return m[1];
  const z = US[c];
  return z ? z[shift ? 1 : 0] : "";
};
// Tipke koje čovjek tipka u polje "komada" (ne pokreću čitanje skenera): znamenke, brisanje, strelice, Tab, Esc, Enter.
export const jeTipkaZaBroj = (code) => /^(Digit\d|Numpad\d|Backspace|Delete|Arrow\w+|Tab|Escape|Enter|NumpadEnter|Home|End)$/.test(String(code || ""));
