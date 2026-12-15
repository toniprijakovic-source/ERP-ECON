// Dorade plana proizvodnje (odluke korisnika 15.12.2026.) — čiste funkcije, bez Reacta (testovi: planDorade.test.js).
//  • K1 kapacitet strojeva iz stvarno upisanih sati: plan ne računa svaki stroj na 8 h/dan nego na prosjek sati upisanih na naloge te
//    faze u zadnjih 20 radnih dana (najmanje 8 h, najviše 24 h). Ručna iznimka za dan (kapacitetiDana) i dalje ima prednost.
//  • K2 kupaonice: sati već upisani na naloge kupaonica (po fazi) troše se na isporuke redom po datumu — najprije se oduzme normativ
//    komada koji su već spremni, ostatak "pokriva" najranije isporuke. Tako plan zna da su laser i savijanje za bliske isporuke gotovi.
//  • P2 projekt bez radnih naloga: nalozi se rade iz faza projekta (sati po fazi; dodaci zasebno), automatski kad projekt postane
//    Odobren / U izradi / Montaža, ili jednim klikom iz plana. Dok ih nema, plan računa s fazama projekta.
//  • P1 (samo upozorenje): nalog koji je potrošio 80 % / 100 % planiranih sati.

export const STATUSI_ZA_NALOGE = ["Odobren", "U izradi", "Montaža"];
export const DANA_ZA_KAPACITET = 20;
const r1 = (x) => Math.round(x * 10) / 10;
const pola = (x) => Math.round(x * 2) / 2;

// ---------------------------------------------------------------- K1
// radni(iso) → je li radni dan; minusDana(iso, n) → iso n kalendarskih dana ranije. Vraća { [stroj]: { satiDan, ukupno, dana, od, do } }.
export function stvarniKapacitetStrojeva({ satiPoNalogu = [], radniNalozi = [], strojevi = [], danas, radni, minusDana, dana = DANA_ZA_KAPACITET }) {
  const dani = [];
  let d = danas;
  for (let g = 0; dani.length < dana && g < 400; g++) { d = minusDana(d, 1); if (radni(d)) dani.push(d); }
  const skup = new Set(dani);
  const faza = new Map(radniNalozi.map((n) => [n.id, n.faza]));
  const out = {};
  strojevi.forEach((s) => { out[s] = { satiDan: 0, ukupno: 0, dana: dani.length, od: dani[dani.length - 1] || "", do: dani[0] || "" }; });
  satiPoNalogu.forEach((s) => {
    if (!skup.has(s.datum)) return;
    const f = faza.get(s.radniNalogId);
    if (f && out[f]) out[f].ukupno += Number(s.sati) || 0;
  });
  Object.values(out).forEach((o) => { o.ukupno = r1(o.ukupno); o.satiDan = o.dana ? pola(o.ukupno / o.dana) : 0; });
  return out;
}
// Osnovni sati stroja za dan u planu: stvarni prosjek, ali najmanje 8 h (jedna smjena) i najviše 24 h.
export const osnovniSatiStroja = (stvarno) => Math.min(24, Math.max(8, Number(stvarno?.satiDan) || 0));

// ---------------------------------------------------------------- K2
// odradjeno: { faza: sati } (upisano na nalozima projekta), spremno: { faza: sati } (normativ komada koji su već spremni/otpremljeni),
// serije: [{ datum, faze: { faza: sati } }] → iste serije, svaka s utroseno: { faza: sati } (najranije isporuke prve).
export function rasporediOdradjeno(serije, odradjeno = {}, spremno = {}) {
  const ostatak = {};
  Object.entries(odradjeno).forEach(([f, h]) => { ostatak[f] = Math.max(0, (Number(h) || 0) - (Number(spremno[f]) || 0)); });
  return [...serije].sort((a, b) => String(a.datum).localeCompare(String(b.datum))).map((s) => {
    const utroseno = {};
    Object.entries(s.faze || {}).forEach(([f, h]) => {
      const u = Math.min(Number(h) || 0, ostatak[f] || 0);
      if (u > 0) { utroseno[f] = u; ostatak[f] -= u; }
    });
    return { ...s, utroseno };
  });
}
// Datum za kupaonice bez datuma isporuke: nakon zadnje zakazane isporuke projekta, ne prije roka projekta ni prije danas + 10 radnih dana.
export const datumBezTermina = ({ rok, zadnjaIsporuka, najranije }) => [rok, zadnjaIsporuka, najranije].filter(Boolean).sort().pop();

// ---------------------------------------------------------------- P2
const zbrojFaza = (faze) => Object.values(faze || {}).reduce((a, h) => a + (Number(h) || 0), 0);
export const imaFaze = (projekt) => zbrojFaza(projekt?.faze) > 0;
// Treba li projektu napraviti naloge iz faza: nije kupaonica, status za proizvodnju, nema nijedan nalog, ima sate u fazama.
export const trebaNalogeIzFaza = (projekt, radniNalozi = []) => !!projekt && !projekt.koristiNormativ && STATUSI_ZA_NALOGE.includes(projekt.status)
  && imaFaze(projekt) && !radniNalozi.some((n) => n.projektId === projekt.id);
// Sati po fazi za osnovni dio i svaki dodatak (dodatak ima svoje faze; osnovna = ukupno − dodaci).
export function dijeloviFaza(projekt) {
  const dodaci = projekt?.dodaci || [];
  const osnovna = {};
  Object.entries(projekt?.faze || {}).forEach(([f, h]) => {
    const v = (Number(h) || 0) - dodaci.reduce((a, d) => a + (Number(d.faze?.[f]) || 0), 0);
    if (v > 0) osnovna[f] = v;
  });
  return [{ dodatakId: "", faze: osnovna }, ...dodaci.map((d) => ({ dodatakId: d.id, faze: Object.fromEntries(Object.entries(d.faze || {}).filter(([, h]) => Number(h) > 0).map(([f, h]) => [f, Number(h)])) }))];
}
// Novi nalozi iz faza (redoslijed faza = redoslijedFaza, ostale na kraju). pocetniBroj = idući redni broj naloga projekta.
export function naloziIzFaza(projekt, { uid, danas, pocetniBroj = 1, redoslijedFaza = [] }) {
  const red = (f) => { const i = redoslijedFaza.indexOf(f); return i < 0 ? 999 : i; };
  let broj = pocetniBroj;
  return dijeloviFaza(projekt).flatMap((dio) => Object.entries(dio.faze).sort((a, b) => red(a[0]) - red(b[0])).map(([faza, h]) => ({
    id: uid("rn"), broj: `${projekt.sifra}/${broj++}`, projektId: projekt.id, naziv: projekt.naziv, faza, zaduzenTim: "", status: "Planiran",
    planiranoSati: Math.round(h * 100) / 100, utrosenoSati: 0, datumPocetka: danas, datumZavrsetka: projekt.rokZavrsetka || danas,
    stavke: [], materijalIzdan: false, ovisiONalogId: null, ovisnostTip: "zavrsetak", ovisnostSati: 8,
    ...(dio.dodatakId ? { dodatakId: dio.dodatakId } : {}), izFaza: true,
  })));
}

// ---------------------------------------------------------------- P1 (upozorenje)
// Otvoreni nalozi aktivnih projekata koji su potrošili ≥ prag planiranih sati. razina "100" (≥ 100 %) ili "80".
// Nalozi s manje od minPlan sati (npr. 1 h na internom nalogu) se ne javljaju — postotak tamo ništa ne govori.
export const MIN_PLAN_ZA_UPOZORENJE = 8;
export function naloziPriKrajuSati(radniNalozi = [], projekti = [], { aktivan = () => true, prag = 0.8, minPlan = MIN_PLAN_ZA_UPOZORENJE } = {}) {
  const proj = new Map(projekti.map((p) => [p.id, p]));
  return radniNalozi.filter((n) => n.status !== "Završen" && (Number(n.planiranoSati) || 0) >= Math.max(minPlan, 0.01))
    .map((n) => ({ nalog: n, projekt: proj.get(n.projektId), plan: Number(n.planiranoSati) || 0, utroseno: Number(n.utrosenoSati) || 0 }))
    .filter((x) => x.projekt && aktivan(x.projekt) && x.utroseno >= prag * x.plan)
    .map((x) => ({ ...x, udio: x.utroseno / x.plan, razina: x.utroseno >= x.plan ? "100" : "80" }))
    .sort((a, b) => b.udio - a.udio);
}
