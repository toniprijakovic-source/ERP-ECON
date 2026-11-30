// Ponude (i ponude za laser): koliko dugo "Poslana" ponuda čeka odgovor kupca, razlog odbijanja i prijedlog šifre projekta usluge.
// Testirano u ponudeStatus.test.js.
export const DANA_ZA_PODSJETNIK = 14;
export const RAZLOZI_ODBIJANJA = ["Cijena", "Rok isporuke", "Kupac odabrao drugog ponuđača", "Projekt kupca otkazan ili odgođen", "Kupac se nije javio", "Ostalo"];

// Od kada ponuda čeka odgovor: kad je postavljena na "Poslana" (datumPoslano, bilježi se od 30.11.2026), inače kad je pripremljen
// e-mail kupcu, inače datum ponude.
export const poslanoOd = (p) => String(p?.datumPoslano || p?.emailPripremljen || p?.datum || "").slice(0, 10);
const danaIzmedju = (od, doDana) => {
  const a = Date.parse(`${od}T00:00:00Z`), b = Date.parse(`${doDana}T00:00:00Z`);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86400000) : null;
};
export const danaCekanja = (p, danas) => (p?.status === "Poslana" ? danaIzmedju(poslanoOd(p), danas) : null);

// Poslane ponude koje čekaju odgovor dulje od granice (zadano 14 dana), najdulje čekanje prvo. Revizijom zamijenjene ponude imaju
// status "Revizija", pa ovdje ne ulaze.
export const cekajuOdgovor = (ponude, danas, granica = DANA_ZA_PODSJETNIK) =>
  (ponude || [])
    .map((p) => ({ ponuda: p, dana: danaCekanja(p, danas) }))
    .filter((x) => x.dana !== null && x.dana >= granica)
    .sort((a, b) => b.dana - a.dana);

// Ponuda s novim statusom: datumStatusa uvijek; datumPoslano kad ponuda prelazi u "Poslana"; razlog samo uz "Odbijena" (drugi status ga briše).
export function sNovimStatusom(ponuda, status, danas, razlog = null) {
  const { razlogOdbijanja, razlogOdbijanjaNapomena, ...ostalo } = ponuda;
  return {
    ...ostalo,
    status,
    datumStatusa: danas,
    ...(status === "Poslana" && ponuda.status !== "Poslana" ? { datumPoslano: danas } : {}),
    ...(status === "Odbijena" ? { razlogOdbijanja: razlog?.razlog ?? razlogOdbijanja ?? "", razlogOdbijanjaNapomena: razlog?.napomena ?? razlogOdbijanjaNapomena ?? "" } : {}),
  };
}

// Usluge radione/lasera vode se kao RN 40-04-NN. Zadnji broj iz ERP-a (mape na Z: ERP ne vidi: posao može imati mapu "NN-…" bez projekta).
export function zadnjiBrojUsluge(projekti) {
  const brojevi = (projekti || []).map((p) => /^RN\s*40-04-0*(\d+)\s*$/i.exec(String(p.sifra || ""))).filter(Boolean).map((m) => Number(m[1]));
  return brojevi.length ? Math.max(...brojevi) : 0;
}
