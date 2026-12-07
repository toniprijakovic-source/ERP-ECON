// Spojni profili tipskih projekata (kupaonice po normativu) — kartica "Spojni" u detalju projekta.
// Spojni profili naručuju se posebno i otpremaju na EVIDENCIJSKOJ otpremnici (vrsta "evidencijska"): ne fakturira se, ne ulazi u
// podloge za fakturu ni u vrijednost isporuka. Uključeni su u cijenu stranica do PRAG_SPOJNIH (5 %) mase stranica projekta; iznad toga
// voditelj projekta dobiva zadatak, a kupac šalje novu narudžbu za višak (narudžba kupca s oznakom spojniVisak). Višak se otprema
// običnom otpremnicom na tu narudžbu (jedna stavka u kg; spojniStavke pamte koji su profili otišli) i fakturira kroz podlogu.
// Čiste funkcije — testirano u spojniProfili.test.js.
//   projekt.spojniProfili  = [{ id, naziv, masaJed (kg/kom), kolicina (kom) }]
//   projekt.spojniObavijest = { visakKg, postotak, datum } — višak u trenutku zadnje obavijesti voditelju (nova tek kad višak naraste)

export const PRAG_SPOJNIH = 0.05;
export const VRSTA_EVIDENCIJSKA = "evidencijska";
export const OZNAKA_ZADATKA_SPOJNIH = "spojni5";
export const jeEvidencijska = (o) => o?.vrsta === VRSTA_EVIDENCIJSKA;

const broj = (x) => { const n = Number(String(x ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const zaokruzi = (x, d = 3) => Math.round((Number(x) || 0) * 10 ** d) / 10 ** d;

// Masa stranica projekta: sve stranice (stavkeKomplet) iz taba Kupaonice — masa/kom × komada.
export const masaStranica = (projekt) => (projekt?.stavkeKomplet || []).reduce((s, x) => s + broj(x.masaJed) * broj(x.komada), 0);

// Isporučeno po spojnom profilu iz otpremnica projekta (evidencijske i otpremnice na narudžbu viška; kooperantske ne broje).
// Vraća Map spojniId → { komada, otpremnice: [{ broj, datum, komada, evidencijska }] }.
export function isporucenoSpojnih(projekt, otpremnice = []) {
  const rez = new Map();
  const dodaj = (o, spojniId, komada) => {
    if (!spojniId || !(komada > 0)) return;
    const r = rez.get(spojniId) || { komada: 0, otpremnice: [] };
    r.komada += komada;
    r.otpremnice.push({ broj: o.broj, datum: o.datum, komada, evidencijska: jeEvidencijska(o) });
    rez.set(spojniId, r);
  };
  (otpremnice || []).filter((o) => o.projektId === projekt?.id && o.vrsta !== "kooperant").forEach((o) => {
    (o.stavke || []).forEach((st) => {
      if (st.spojniId) dodaj(o, st.spojniId, broj(st.kolicina));
      (st.spojniStavke || []).forEach((x) => dodaj(o, x.spojniId, broj(x.kolicina)));
    });
  });
  return rez;
}

// Pregled kartice: redovi s ukupnom masom, isporučenim i ostatkom; zbrojevi; postotak prema masi stranica; višak iznad praga.
export function izracunSpojnih(projekt, otpremnice = []) {
  const isporuceno = isporucenoSpojnih(projekt, otpremnice);
  const redovi = (projekt?.spojniProfili || []).map((p) => {
    const masaJed = broj(p.masaJed), kolicina = broj(p.kolicina);
    const isp = isporuceno.get(p.id) || { komada: 0, otpremnice: [] };
    return { ...p, masaJed, kolicina, ukupnoKg: masaJed * kolicina, isporuceno: isp.komada, isporucenoKg: isp.komada * masaJed, ostalo: kolicina - isp.komada, otpremnice: isp.otpremnice };
  });
  const ukupnoKg = redovi.reduce((s, r) => s + r.ukupnoKg, 0);
  const isporucenoKg = redovi.reduce((s, r) => s + r.isporucenoKg, 0);
  const stranice = masaStranica(projekt);
  const postotak = stranice > 0 ? (ukupnoKg / stranice) * 100 : null;
  const dopustenoKg = zaokruzi(stranice * PRAG_SPOJNIH);
  const visakKg = stranice > 0 ? Math.max(0, zaokruzi(ukupnoKg - dopustenoKg)) : 0;
  return { redovi, ukupnoKg, isporucenoKg, masaStranica: stranice, postotak, dopustenoKg, visakKg, iznadPraga: stranice > 0 && ukupnoKg > dopustenoKg + 1e-9 };
}

// Treba li voditelju projekta poslati (novu) obavijest: iznad praga, a višak je veći od onoga o kojem je zadnji put obaviješten
// (tolerancija 0,5 kg da sitne izmjene ne stvaraju nove zadatke) i nema otvorenog zadatka o spojnim profilima.
export function trebaObavijestSpojnih(projekt, rez) {
  if (!rez?.iznadPraga || !projekt?.voditeljId) return false;
  const otvoren = (projekt.zadaci || []).some((z) => z.oznaka === OZNAKA_ZADATKA_SPOJNIH && !z.izvrseno);
  if (otvoren) return false;
  return rez.visakKg > broj(projekt.spojniObavijest?.visakKg) + 0.5;
}

const fmtKg = (x) => (Math.round((Number(x) || 0) * 10) / 10).toLocaleString("hr-HR");
const fmtPost = (x) => (Math.round((Number(x) || 0) * 10) / 10).toLocaleString("hr-HR");

// Zadatak u projektu dodijeljen voditelju (zvonce "Novi zadatak za tebe") + zapis o obavijesti. Vraća patch projekta.
export function patchObavijestiSpojnih(projekt, rez, { id, mojId, sada, danas }) {
  const zadatak = {
    id, oznaka: OZNAKA_ZADATKA_SPOJNIH,
    naziv: `Spojni profili ${fmtPost(rez.postotak)} % mase stranica (iznad 5 %) — višak ${fmtKg(rez.visakKg)} kg. Dogovoriti s kupcem novu narudžbu za višak (kartica Spojni → Narudžba za višak).`,
    izvrseno: false, izvrsioId: null, datumIzvrsenja: null, planiraniDatum: null,
    dodijeljenoId: projekt.voditeljId, zadaoId: mojId || null, zadanoDatum: sada, dodjelaVidjena: projekt.voditeljId === mojId,
  };
  return {
    zadaci: [...(projekt.zadaci || []), zadatak],
    spojniObavijest: { visakKg: zaokruzi(rez.visakKg, 1), postotak: zaokruzi(rez.postotak, 1), datum: danas },
  };
}

// Prijedlog narudžbe kupca za višak (otvara se u obrascu narudžbe; broj i cijenu upisuje korisnik kad kupac pošalje narudžbu).
export function prijedlogNarudzbeViska(projekt, rez, { stavkaId, danas }) {
  return {
    id: null, projektId: projekt.id, kupacId: projekt.kupacId || "", broj: "", datum: danas, spojniVisak: true,
    napomena: `Višak spojnih profila iznad 5 % mase stranica (${fmtPost(rez.postotak)} %).`,
    stavke: [{ id: stavkaId, sifra: "", naziv: "Spojni profili — višak iznad 5 % mase stranica", jm: "kg", kolicina: zaokruzi(rez.visakKg, 1), masaJed: 1, nacinCijene: "rucno", cijenaKg: 0, cijena: 0 }],
  };
}

// Narudžbe viška projekta i koliko je kg na njih već otpremljeno.
export function narudzbeViska(projekt, narudzbe = [], otpremnice = []) {
  return (narudzbe || []).filter((n) => n.projektId === projekt?.id && n.spojniVisak).map((n) => {
    const stavka = (n.stavke || [])[0] || null;
    const otpremljeno = (otpremnice || []).filter((o) => o.projektId === projekt.id && o.vrsta !== "kooperant")
      .flatMap((o) => o.stavke || []).filter((st) => stavka && st.narudzbaStavkaId === stavka.id).reduce((s, st) => s + broj(st.kolicina), 0);
    return { narudzba: n, stavka, naruceno: broj(stavka?.kolicina), otpremljeno, preostalo: broj(stavka?.kolicina) - otpremljeno };
  });
}

// Provjera količina za otpremu: cijeli broj > 0, ne više od ostatka. kolicine = { [spojniId]: "12" }. Vraća { odabrani, greske }.
export function provjeriOtpremuSpojnih(rez, kolicine) {
  const greske = {};
  const odabrani = [];
  rez.redovi.forEach((r) => {
    const t = String(kolicine?.[r.id] ?? "").trim();
    if (!t) return;
    const k = broj(t);
    if (!(k > 0) || !Number.isInteger(k)) { greske[r.id] = "Upiši cijeli broj komada."; return; }
    if (k > r.ostalo) { greske[r.id] = `Preostalo je ${Math.max(0, r.ostalo)} kom.`; return; }
    odabrani.push({ r, komada: k });
  });
  return { odabrani, greske };
}

// Stavke otpremnice: evidencijska = po jedan redak po profilu (spojniId, masaKg za CMR/statistiku);
// na narudžbu viška = jedan redak u kg (cijena iz narudžbe u podlozi), profili u opisu i u spojniStavke.
export function stavkeOtpremniceSpojnih(odabrani, { naVisak = null, idStavke }) {
  if (!naVisak) {
    return odabrani.map(({ r, komada }) => ({ id: idStavke(), spojniId: r.id, naziv: r.naziv, jm: "kom", kolicina: komada, masaKg: zaokruzi(r.masaJed * komada) }));
  }
  const kg = zaokruzi(odabrani.reduce((s, { r, komada }) => s + r.masaJed * komada, 0), 1);
  return [{
    id: idStavke(), narudzbaStavkaId: naVisak.stavka.id, naziv: naVisak.stavka.naziv, jm: naVisak.stavka.jm || "kg", kolicina: kg, masaKg: kg,
    opis: odabrani.map(({ r, komada }) => `${r.naziv} × ${komada}`).join(", "),
    spojniStavke: odabrani.map(({ r, komada }) => ({ spojniId: r.id, kolicina: komada })),
  }];
}
