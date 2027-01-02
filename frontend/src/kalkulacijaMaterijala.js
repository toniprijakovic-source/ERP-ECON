// Kalkulacija materijala u ponudi: zadane cijene €/kg iz Cjenika rada, dodatak za otpad po stavci materijala,
// upozorenje na masu bez cijene i popis ranije korištenih "ostalih stavki" sa zadnjom cijenom.
// Čiste funkcije bez ovisnosti o aplikaciji (provjere: kalkulacijaMaterijala.test.js).

// Zadane cijene materijala (€/kg) čuvaju se u Cjeniku rada kao ravni brojčani ključevi "cijenaKg|<grupa kvalitete>|<vrsta>",
// jer se cjenik sprema kao objekt brojeva (spremanje svaku vrijednost pretvara u broj).
export const VRSTE_CIJENE_MATERIJALA = [
  { key: "profil", label: "Profili" },
  { key: "lim", label: "Limovi" },
];
export const kljucCijeneMaterijala = (grupa, vrsta) => `cijenaKg|${grupa}|${vrsta}`;

// Zadana cijena (€/kg) za grupu kvalitete i vrstu materijala; null kad nije upisana (ili je 0).
export const zadanaCijenaMaterijala = (cjenikRada, grupa, vrsta) => {
  const n = Number(cjenikRada?.[kljucCijeneMaterijala(grupa, vrsta)]);
  return Number.isFinite(n) && n > 0 ? n : null;
};

// Cijena stavke nakon promjene profila/lima, kvalitete ili načina unosa: ako je stara cijena prazna (0) ili jednaka
// zadanoj cijeni za staru stavku (dakle nije ručno upisana), preuzima se zadana cijena za novu stavku.
// Ručno upisana cijena ostaje. zadanaZa(stavka) vraća zadanu cijenu ili null.
export const cijenaNakonPromjene = (stara, nova, zadanaZa) => {
  const staraCijena = Number(stara?.cijenaKg) || 0;
  const zadanaStara = zadanaZa(stara);
  if (staraCijena !== 0 && staraCijena !== zadanaStara) return stara?.cijenaKg;
  const zadanaNova = zadanaZa(nova);
  return zadanaNova ?? stara?.cijenaKg ?? 0;
};

// Dodatak za otpad (%) upisan na stavci materijala; stare stavke bez polja = 0 % (cijena ostaje ista).
export const postotakOtpada = (s) => {
  const n = Number(s?.otpadPct);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
export const faktorOtpada = (s) => 1 + postotakOtpada(s) / 100;

const zaokruzi1 = (n) => Math.round(n * 10) / 10;

// Prijedlog otpada (%) po kataloškom tipu iz izračuna potrebnog materijala (kartica "Materijal"):
// profil = nabavljene šipke / potrebna dužina − 1, lim = upisani % otpada tog lima. { [katalogId]: postotak }
export const prijedlogOtpadaPoTipu = (potrebanMaterijal) => {
  const r = {};
  (potrebanMaterijal?.profili || []).forEach((p) => {
    const potrebno = Number(p.ukupnoPotrebno) || 0;
    const nabavljeno = Number(p.ukupnoNabavljeno) || 0;
    if (potrebno > 0 && nabavljeno >= potrebno) r[p.katalogId] = zaokruzi1((nabavljeno / potrebno - 1) * 100);
  });
  (potrebanMaterijal?.limovi || []).forEach((l) => {
    const n = Number(l.otpadPostotak);
    r[l.katalogId] = Number.isFinite(n) && n > 0 ? zaokruzi1(n) : 0;
  });
  return r;
};

// Prijedlog za jednu stavku: postotak ili null (ručni unos mase, komadni artikl ili tip bez izračuna).
export const prijedlogOtpadaStavke = (s, prijedlog) => (s?.nacinMase === "katalog" && s.katalogId && prijedlog?.[s.katalogId] != null ? prijedlog[s.katalogId] : null);

// Razlikuje li se upisani otpad stavke od prijedloga (više od 0,05 %).
export const otpadOdstupa = (s, prijedlog) => {
  const p = prijedlogOtpadaStavke(s, prijedlog);
  return p != null && Math.abs(p - postotakOtpada(s)) > 0.05;
};

// Primijeni prijedlog otpada na sve kataloške stavke svih pozicija (ostale stavke ostaju nepromijenjene).
export const primijeniOtpadNaPozicije = (pozicije, prijedlog) => (pozicije || []).map((p) => ({
  ...p,
  stavke: (p.stavke || []).map((s) => {
    const pr = prijedlogOtpadaStavke(s, prijedlog);
    return pr == null ? s : { ...s, otpadPct: pr };
  }),
}));

export const brojStavkiSOdstupanjemOtpada = (pozicije, prijedlog) => (pozicije || []).reduce((n, p) => n + (p.stavke || []).filter((s) => otpadOdstupa(s, prijedlog)).length, 0);

// Stavke materijala s masom, a bez cijene (materijal koji se ne bi naplatio). masaStavke(s) = masa jednog komada.
export const stavkeMaseBezCijene = (pozicije, masaStavke) => {
  const r = [];
  (pozicije || []).forEach((p) => (p.stavke || []).forEach((s, i) => {
    if ((Number(masaStavke(s)) || 0) > 0 && !((Number(s.cijenaKg) || 0) > 0)) r.push({ pozicijaId: p.id, oznaka: p.oznaka || "", stavkaId: s.id, redniBroj: i + 1 });
  }));
  return r;
};

// "Ostale stavke" (transport, statika, projektiranje…) iz ranijih ponuda: po opisu zadnja upisana cijena (po datumu ponude).
// Čitaju se stavke po pozicijama obične ponude i ostale stavke ponude za laser. [{ opis, jm, cijenaJed, datum }]
export const prijedloziOstalihStavki = (ponude) => {
  const m = new Map();
  [...(ponude || [])]
    .sort((a, b) => String(a?.datum || "").localeCompare(String(b?.datum || "")))
    .forEach((po) => {
      const redci = [...(po?.pozicije || []).flatMap((p) => p?.ostaleStavke || []), ...(po?.ostaleStavke || [])];
      redci.forEach((r) => {
        const opis = String(r?.opis || "").trim();
        const cijena = Number(r?.cijenaJed);
        if (!opis || !(Number.isFinite(cijena) && cijena > 0)) return;
        m.set(opis.toLowerCase(), { opis, jm: String(r?.jm || "kom"), cijenaJed: cijena, datum: po?.datum || "" });
      });
    });
  return [...m.values()].sort((a, b) => a.opis.localeCompare(b.opis, "hr"));
};

// Promjena opisa ostale stavke: kad opis odgovara ranijoj stavci, a cijena još nije upisana, preuzimaju se cijena i jedinica.
export const dopuniOstaluStavku = (redak, opis, prijedlozi) => {
  const poznata = (prijedlozi || []).find((x) => x.opis.toLowerCase() === String(opis || "").trim().toLowerCase());
  if (poznata && !((Number(redak?.cijenaJed) || 0) > 0)) return { ...redak, opis, cijenaJed: poznata.cijenaJed, jm: poznata.jm };
  return { ...redak, opis };
};
