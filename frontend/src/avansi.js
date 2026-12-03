// Avans po narudžbi kupca (od 2026-12): podloga za avansni račun prije isporuke i razmjerni odbitak u kasnijim podlogama.
// Čiste funkcije, bez Reacta (testovi: avansi.test.js).
//  • Avans je podloga za fakturu vrste "avans" (podlogeZaFakturu, bez otpremnica): iznos BEZ PDV-a = postotak × vrijednost narudžbe
//    (osnovica). Kolegica prema njoj izdaje avansni račun u Konplastu.
//  • Svaka obična podloga istog projekta predloži odbitak RAZMJERNO: za stavke narudžbe na koju glasi avans odbija se isti postotak
//    (avans / osnovica), a za avans "sve narudžbe projekta" svaka stavka narudžbe projekta. Odbitak nikad ne prelazi ono što je od
//    avansa preostalo. Kad je razmjerni odbitak gotovo jednak ostatku (do 1 €), predlaže se cijeli ostatak (zaokruživanje).
//  • Odbitak se upisuje u postojeće polje podloge "vorkasa" (Vorkasse): "Za platiti" = zbroj − odbitak, a faktura dobiva stavku s minusom.
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const broj = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };

export const jeAvans = (p) => p?.vrsta === "avans";
export const vrijednostNarudzbe = (n) => r2((n?.stavke || []).reduce((a, s) => a + broj(s.kolicina) * broj(s.cijena), 0));

// Stanje avansa projekta: iznos svih avansa, koliko je već odbijeno u običnim podlogama (bezPodloge = podloga koja se upravo uređuje),
// preostalo i stopa po narudžbi ({ [narudzbaId ili ""]: udio 0–1 }).
export function stanjeAvansaProjekta(podloge, projektId, { bezPodloge = null } = {}) {
  const svePodloge = (podloge || []).filter((p) => p.projektId === projektId);
  const avansi = svePodloge.filter(jeAvans);
  const iznos = r2(avansi.reduce((a, p) => a + broj(p.zbroj), 0));
  const odbijeno = r2(svePodloge.filter((p) => !jeAvans(p) && p.id !== bezPodloge).reduce((a, p) => a + broj(p.vorkasa), 0));
  const stope = {};
  avansi.forEach((a) => { const k = a.narudzbaId || ""; if (broj(a.osnovica) > 0) stope[k] = (stope[k] || 0) + broj(a.zbroj) / broj(a.osnovica); });
  return { avansi, iznos, odbijeno, preostalo: r2(Math.max(0, iznos - odbijeno)), stope };
}

// Prijedlog odbitka za podlogu: redovi = uključeni redovi podloge { kljuc (id stavke narudžbe), ukupno }, narudzbe = narudžbe projekta.
export function prijedlogOdbitka(stanje, redovi, narudzbe) {
  if (!stanje || stanje.preostalo <= 0) return { razmjerno: 0, ostatak: 0, osnovica: 0 };
  const narudzbaStavke = new Map();
  (narudzbe || []).forEach((n) => (n.stavke || []).forEach((s) => narudzbaStavke.set(s.id, n.id)));
  let razmjerno = 0, osnovica = 0;
  (redovi || []).forEach((r) => {
    const nid = narudzbaStavke.get(r.kljuc);
    if (!nid) return; // stavka bez veze s narudžbom ili dodatna stavka (transport…) — avans se na nju ne odbija
    const stopa = (stanje.stope[nid] || 0) + (stanje.stope[""] || 0);
    if (!stopa) return;
    osnovica += broj(r.ukupno);
    razmjerno += broj(r.ukupno) * stopa;
  });
  razmjerno = r2(Math.min(stanje.preostalo, Math.max(0, razmjerno)));
  if (razmjerno > 0 && stanje.preostalo - razmjerno < 1) razmjerno = stanje.preostalo;
  return { razmjerno, ostatak: stanje.preostalo, osnovica: r2(osnovica) };
}

// Opis stavke avansa na podlozi (ide i u fakturu): "Avans prema narudžbi br. 4711 — 30 % od 12.000,00 €".
export function opisAvansa({ brojeviNarudzbi, postotak, osnovica, fmt = (n) => String(n) }) {
  const p = Math.round(broj(postotak) * 100) / 100;
  return `Avans prema narudžbi${brojeviNarudzbi ? ` br. ${brojeviNarudzbi}` : ""} — ${String(p).replace(".", ",")} % od ${fmt(osnovica)} (bez PDV-a)`;
}

// Smije li se avans obrisati: ne ako je već odbijan u nekoj običnoj podlozi koja ga navodi (avansIds).
export const avansJeOdbijan = (podloge, avans) => (podloge || []).some((p) => !jeAvans(p) && (p.avansIds || []).includes(avans.id) && broj(p.vorkasa) > 0);
