// Iz koje narudžbe kupca je koja stavka otpremnice — jedna otpremnica smije nositi stavke iz više narudžbi (npr. tipski projekt RN 180-71:
// narudžba 1052600273 i dopunska 1052600353). Broj narudžbe na ispisu otpremnice, CMR-a i podloge te zaštita od brisanja narudžbe računaju
// se iz stavki, a ne samo iz jedne spremljene veze (narudzbaId) — tako su ispravne i otpremnice izdane prije ove provjere.
// Testirano u narudzbeOtpremnice.test.js.
import { nadjiStavkuNarudzbe, podlogaPokrivaStavku } from "./podlogeZaFakturu.js";

// Narudžbe projekta s onima spremljenima na dokumentu na početku: kod podudaranja po nazivu prednost ima spremljena narudžba.
const poredaj = (narudzbeProjekta, spremljeniIds) => {
  const prvo = (narudzbeProjekta || []).filter((n) => spremljeniIds.includes(n.id));
  return [...prvo, ...(narudzbeProjekta || []).filter((n) => !spremljeniIds.includes(n.id))];
};
const spremljeneVeze = (dok) => (Array.isArray(dok?.narudzbaIds) && dok.narudzbaIds.length ? dok.narudzbaIds : dok?.narudzbaId ? [dok.narudzbaId] : []);

// Za svaku stavku otpremnice: narudžba kupca iz koje je, ili null.
export function narudzbePoStavkama(otpremnica, projekt, narudzbeProjekta) {
  const redom = poredaj(narudzbeProjekta, spremljeneVeze(otpremnica));
  const sveStavke = [];
  const narudzbaStavke = new Map();
  redom.forEach((n) => (n.stavke || []).forEach((s) => { sveStavke.push(s); if (s.id && !narudzbaStavke.has(s.id)) narudzbaStavke.set(s.id, n); }));
  return (otpremnica?.stavke || []).map((s) => {
    const nst = nadjiStavkuNarudzbe(s, sveStavke, projekt);
    return (nst && narudzbaStavke.get(nst.id)) || null;
  });
}

const jedinstvene = (lista) => lista.filter((n, i) => n && lista.findIndex((x) => x && x.id === n.id) === i);

// Narudžbe na koje se otpremnica odnosi, redom kojim se pojavljuju u stavkama. Ako se ni za jednu stavku ne zna narudžba, vrijedi
// spremljena veza (narudzbaIds, odnosno narudzbaId).
export function narudzbeOtpremnice(otpremnica, projekt, narudzbeProjekta) {
  const izStavki = jedinstvene(narudzbePoStavkama(otpremnica, projekt, narudzbeProjekta));
  if (izStavki.length) return izStavki;
  return spremljeneVeze(otpremnica).map((id) => (narudzbeProjekta || []).find((n) => n.id === id)).filter(Boolean);
}

// Narudžbe na koje se odnosi podloga za fakturu: stavke otpremnica koje podloga obuhvaća (cijela otpremnica ili odabrane stavke).
export function narudzbePodloge(podloga, otpremnice, projekt, narudzbeProjekta) {
  const lista = [];
  (podloga?.otpremniceIds || []).forEach((oid) => {
    const o = (otpremnice || []).find((x) => x.id === oid);
    if (!o) return;
    const poStavkama = narudzbePoStavkama(o, projekt, narudzbeProjekta);
    (o.stavke || []).forEach((_, i) => { if (podlogaPokrivaStavku(podloga, oid, i)) lista.push(poStavkama[i]); });
  });
  const izStavki = jedinstvene(lista);
  if (izStavki.length) return izStavki;
  return spremljeneVeze(podloga).map((id) => (narudzbeProjekta || []).find((n) => n.id === id)).filter(Boolean);
}

// Brojevi narudžbi za zaglavlje dokumenta ("1052600273, 1052600353"), "—" ako ih nema.
export const brojeviNarudzbi = (narudzbe) => (narudzbe || []).map((n) => n.broj).filter(Boolean).join(", ") || "—";
