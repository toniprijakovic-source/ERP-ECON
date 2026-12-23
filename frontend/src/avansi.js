// Avans po narudžbi kupca (od 2026-12): podloga za avansni račun prije isporuke i razmjerni odbitak u kasnijim podlogama.
// Čiste funkcije, bez Reacta (testovi: avansi.test.js).
//  • Avans je podloga za fakturu vrste "avans" (podlogeZaFakturu, bez otpremnica): iznos BEZ PDV-a = postotak × vrijednost narudžbe
//    (osnovica). Kolegica prema njoj izdaje avansni račun u Konplastu.
//  • Svaka obična podloga istog projekta predloži odbitak RAZMJERNO: za stavke narudžbe na koju glasi avans odbija se isti postotak
//    (avans / osnovica), a za avans "sve narudžbe projekta" svaka stavka narudžbe projekta. Odbitak nikad ne prelazi ono što je od
//    avansa preostalo. Kad je razmjerni odbitak gotovo jednak ostatku (do 1 €), predlaže se cijeli ostatak (zaokruživanje).
//  • Odbitak se upisuje u postojeće polje podloge "vorkasa" (Vorkasse): "Za platiti" = zbroj − odbitak, a faktura dobiva stavku s minusom.
//  • Popust narudžbe (Nachlass, nachlassNarudzbe.js): osnovica avansa je vrijednost NAKON popusta. Razmjerni odbitak = udio isporučenog
//    u narudžbi × avans: stopa se računa prema BRUTO vrijednosti narudžbe u trenutku avansa (avans.osnovicaBruto; stariji avans nema
//    popust pa mu je osnovica bruto) i množi bruto stavkama — tako se cijeli avans odbije i kad se popust upiše ili promijeni kasnije.
import { netoNarudzbe, postotakNachlassa, tekstNachlassa } from "./nachlassNarudzbe.js";
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const broj = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };

export const jeAvans = (p) => p?.vrsta === "avans";
// Vrijednost narudžbe nakon popusta (Nachlass) — osnovica avansa.
export const vrijednostNarudzbe = (n) => netoNarudzbe(n);
// Postotak popusta zajednički odabranim narudžbama (za opis avansa): isti za sve = taj postotak (0 = bez popusta); različiti = null.
export const zajednickiNachlass = (narudzbe) => { const p = [...new Set((narudzbe || []).map(postotakNachlassa))]; return p.length <= 1 ? (p[0] || 0) : null; };

// Stanje avansa projekta: iznos svih avansa, koliko je već odbijeno u običnim podlogama (bezPodloge = podloga koja se upravo uređuje),
// preostalo i stopa po narudžbi ({ [narudzbaId ili ""]: udio 0–1 }).
export function stanjeAvansaProjekta(podloge, projektId, { bezPodloge = null } = {}) {
  const svePodloge = (podloge || []).filter((p) => p.projektId === projektId);
  const avansi = svePodloge.filter(jeAvans);
  const iznos = r2(avansi.reduce((a, p) => a + broj(p.zbroj), 0));
  const odbijeno = r2(svePodloge.filter((p) => !jeAvans(p) && p.id !== bezPodloge).reduce((a, p) => a + broj(p.vorkasa), 0));
  const stope = {};
  avansi.forEach((a) => { const k = a.narudzbaId || ""; const osn = broj(a.osnovicaBruto) || broj(a.osnovica); if (osn > 0) stope[k] = (stope[k] || 0) + broj(a.zbroj) / osn; });
  return { avansi, iznos, odbijeno, preostalo: r2(Math.max(0, iznos - odbijeno)), stope };
}

// Prijedlog odbitka za podlogu: redovi = uključeni redovi podloge { kljuc (id stavke narudžbe), ukupno }, narudzbe = narudžbe projekta.
export function prijedlogOdbitka(stanje, redovi, narudzbe) {
  if (!stanje || stanje.preostalo <= 0) return { razmjerno: 0, ostatak: 0, osnovica: 0 };
  const narudzbaStavke = new Map();
  (narudzbe || []).forEach((n) => (n.stavke || []).forEach((s) => narudzbaStavke.set(s.id, n)));
  let razmjerno = 0, osnovica = 0;
  (redovi || []).forEach((r) => {
    const n = narudzbaStavke.get(r.kljuc);
    if (!n) return; // stavka bez veze s narudžbom ili dodatna stavka (transport…) — avans se na nju ne odbija
    const stopa = (stanje.stope[n.id] || 0) + (stanje.stope[""] || 0);
    if (!stopa) return;
    osnovica += broj(r.ukupno); // bruto stavka (stopa je prema bruto vrijednosti narudžbe)
    razmjerno += broj(r.ukupno) * stopa;
  });
  razmjerno = r2(Math.min(stanje.preostalo, Math.max(0, razmjerno)));
  if (razmjerno > 0 && stanje.preostalo - razmjerno < 1) razmjerno = stanje.preostalo;
  return { razmjerno, ostatak: stanje.preostalo, osnovica: r2(osnovica) };
}

// Opis stavke avansa na podlozi (ide i u fakturu): "Avans prema narudžbi br. 4711 — 30 % od 12.000,00 €".
export function opisAvansa({ brojeviNarudzbi, postotak, osnovica, nachlass = 0, fmt = (n) => String(n) }) {
  const p = Math.round(broj(postotak) * 100) / 100;
  const popust = nachlass === null ? " (nakon popusta narudžbi)" : nachlass ? ` (nakon ${tekstNachlassa(nachlass)} popusta)` : "";
  return `Avans prema narudžbi${brojeviNarudzbi ? ` br. ${brojeviNarudzbi}` : ""} — ${String(p).replace(".", ",")} % od ${fmt(osnovica)}${popust} (bez PDV-a)`;
}

// Smije li se avans obrisati: ne ako je već odbijan u nekoj običnoj podlozi koja ga navodi (avansIds).
export const avansJeOdbijan = (podloge, avans) => (podloge || []).some((p) => !jeAvans(p) && (p.avansIds || []).includes(avans.id) && broj(p.vorkasa) > 0);
