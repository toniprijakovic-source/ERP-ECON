// Nachlass (popust) narudžbe kupca — postotak na razini cijele narudžbe (narudzba.nachlass, upisuje se u narudžbi ili u potvrdi narudžbe).
// Jedinične cijene stavki ostaju kakve jesu (iz njih se kod kupaonica računa i masa), a popust se oduzima od zbroja: vrijednost narudžbe,
// avans, podloge za fakturu, isporučena vrijednost i projekcija računaju se nakon popusta. Čiste funkcije (testovi: nachlassNarudzbe.test.js).
//   • starija potvrda narudžbe mogla je imati popust samo na sebi (narudzba.potvrda.nachlass) — koristi se dok narudžba nema svoj
//   • iznos popusta zaokružuje se na cent, kao u narudžbi kupca (npr. 2,00 % od 123.456,78 = 2.469,14)
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const broj = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };

// Postotak popusta 0–100 (prazno ili neispravno = bez popusta).
export const ogranicenPostotak = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0; };
export const postotakNachlassa = (n) => ogranicenPostotak(n && n.nachlass !== undefined && n.nachlass !== null ? n.nachlass : n?.potvrda?.nachlass);

// Popust na iznos: { postotak, prije, iznos, nakon }.
export function popustNaIznos(prije, postotak) {
  const p = r2(prije), post = ogranicenPostotak(postotak);
  const iznos = Math.round(p * post) / 100;
  return { postotak: post, prije: p, iznos, nakon: r2(p - iznos) };
}
export const brutoNarudzbe = (n) => r2((n?.stavke || []).reduce((a, s) => a + broj(s.kolicina) * broj(s.cijena), 0));
export const iznosiNarudzbe = (n) => popustNaIznos(brutoNarudzbe(n), postotakNachlassa(n));
export const netoNarudzbe = (n) => iznosiNarudzbe(n).nakon;
export const netoNarudzbi = (narudzbe) => r2((narudzbe || []).reduce((a, n) => a + netoNarudzbe(n), 0));
// Faktor za vrijednosti izvedene iz cijena narudžbe (otpremljeno, isporučeno): 0,98 za 2 %.
export const faktorNachlassa = (n) => 1 - postotakNachlassa(n) / 100;
// Postotak za ispis: "2,00 %".
export const tekstNachlassa = (postotak) => `${Number(postotak || 0).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;

// Popust podloge za fakturu: redovi = uključeni redovi podloge { kljuc (id stavke narudžbe), ukupno }. Popust se računa po narudžbi
// (svaka sa svojim postotkom); dodatne stavke (transport…) i stavke bez veze s narudžbom nemaju popust.
// Vraća { iznos, postotak (isti za sve — inače null), osnovica (stavke s popustom), poNarudzbi: [{ narudzbaId, broj, postotak, osnovica, iznos }] }.
export function nachlassPodloge(redovi, narudzbe) {
  const poStavci = new Map();
  (narudzbe || []).forEach((n) => (n.stavke || []).forEach((s) => poStavci.set(s.id, n)));
  const grupe = new Map();
  (redovi || []).forEach((r) => {
    const n = poStavci.get(r.kljuc);
    const p = n ? postotakNachlassa(n) : 0;
    if (!p) return;
    const g = grupe.get(n.id) || { narudzbaId: n.id, broj: n.broj || "", postotak: p, osnovica: 0 };
    g.osnovica += broj(r.ukupno);
    grupe.set(n.id, g);
  });
  const poNarudzbi = [...grupe.values()].map((g) => ({ ...g, ...popustNaIznos(g.osnovica, g.postotak), osnovica: r2(g.osnovica) }))
    .map(({ prije, nakon, ...g }) => g);
  const postoci = [...new Set(poNarudzbi.map((g) => g.postotak))];
  return {
    iznos: r2(poNarudzbi.reduce((a, g) => a + g.iznos, 0)),
    postotak: postoci.length === 1 ? postoci[0] : null,
    osnovica: r2(poNarudzbi.reduce((a, g) => a + g.osnovica, 0)),
    poNarudzbi,
  };
}
// Natpis retka popusta na podlozi / Rechnungu: "abzgl. 2,00 % Nachlass" (različiti postoci: "abzgl. Nachlass"). Kad podloga ima i stavke bez
// popusta (transport…), dodaje se osnovica — "abzgl. 2,00 % Nachlass auf 10.000,00 €" — da kupac može provjeriti iznos.
const imaDrugihStavki = (n) => Number(n?.osnovica) > 0 && Number(n?.prije) - Number(n.osnovica) > 0.005;
export const natpisNachlassa = (nachlass, fmt = (x) => String(x)) =>
  `${nachlass?.postotak ? `abzgl. ${tekstNachlassa(nachlass.postotak)} Nachlass` : "abzgl. Nachlass"}${imaDrugihStavki(nachlass) ? ` auf ${fmt(nachlass.osnovica)}` : ""}`;
// Hrvatski natpis za domaću fakturu: "Popust narudžbe 2,00 % (od 10.000,00 €)".
export const natpisNachlassaHr = (nachlass, fmt = (x) => String(x)) =>
  `Popust narudžbe${nachlass?.postotak ? ` ${tekstNachlassa(nachlass.postotak)}` : ""}${imaDrugihStavki(nachlass) ? ` (od ${fmt(nachlass.osnovica)})` : ""}`;
