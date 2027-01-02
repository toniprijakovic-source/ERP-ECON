// Grupe proizvoda u ponudama (K3; u kodu "obitelj", u aplikaciji "grupa proizvoda"): prijedlog minuta rada po operaciji iz ranijih ponuda iste grupe (min/kg) i
// traženje sličnih ranijih ponuda. Čiste funkcije bez Reacta — masa pozicije i id-evi dolaze izvana (masaFn, noviId).

export const OBITELJI = [
  { key: "balkon", label: "Balkon / Laubengang / terasa" },
  { key: "ograda", label: "Ograda / rukohvat" },
  { key: "konzola", label: "Konzola" },
  { key: "greda", label: "Greda / stup / nosač" },
  { key: "nadstresnica", label: "Nadstrešnica / carport" },
];
export const BEZ_OBITELJI = "bez";
// Najmanje ranijih pozicija obitelji (i barem 2 različite ponude) da bi se prijedlog prikazao (s manje je medijan nepouzdan).
export const MIN_UZORAK = 3;
// Odstupanje upisanih minuta od prijedloga iznad kojega se stavka označava (±25 %).
export const PRAG_ODSTUPANJA = 0.25;

const N = (x) => Number(x) || 0;
const labelObitelji = (key) => OBITELJI.find((o) => o.key === key)?.label || "";
export const nazivObitelji = labelObitelji;

// Uzorci po grupi. Hrvatski korijeni (^) moraju biti na početku riječi ("dogradnja" nije ograda, "pristup" nije stup);
// njemački se traže i unutar složenica, s preglasom ili bez njega (ä/ae).
const UZORCI_GRUPA = [
  ["konzola", /kragstahl|kragarm|konsol|halter|^konzol/g],
  ["ograda", /gel(?:a|ä|ae)nder|^ogra[dđ]|absturz|br(?:u|ü|ue)stung|handlauf|^rukohvat|railing/g],
  ["balkon", /balkon|laubengang|loggia|teras|walkway/g],
  ["nadstresnica", /carport|^nadstre|(?:u|ü|ue)berdach|vordach|canopy/g],
  ["greda", /st(?:u|ü|ue)tz|^stup|tr(?:a|ä|ae)ger|^nosa[čc]|^gred|beam|column|riegel/g],
];
// Hrvatski pridjevi ("balkonska ograda", "terasna nadstrešnica") opisuju sljedeću riječ — ne određuju grupu.
const PRIDJEV = /^(?:balkonsk|terasn|ogradn|stupn)/;

// Grupa iz teksta (HR i DE): odlučuje PRVA riječ koja pripada nekoj grupi ("Geländer für Balkone" = ograda, "Balkon inkl. Geländer" = balkon),
// a unutar složenice njezin ZADNJI dio ("Balkongeländer" = ograda, "Balkonkonsole" = konzola, "Terrassenüberdachung" = nadstrešnica).
export const prepoznajObitelj = (tekst) => {
  const rijeciTeksta = String(tekst || "").toLowerCase().normalize("NFC").split(/[^a-z0-9äöüßčćžšđ]+/).filter(Boolean);
  for (const w of rijeciTeksta) {
    if (PRIDJEV.test(w)) continue;
    let najbolji = null;
    for (const [key, re] of UZORCI_GRUPA) {
      for (const m of w.matchAll(re)) if (!najbolji || m.index > najbolji.index) najbolji = { key, index: m.index };
    }
    if (najbolji) return najbolji.key;
  }
  // samo pridjev bez imenice ("Balkonska", "Terasna") — ipak pokaži grupu
  for (const w of rijeciTeksta) { if (/^balkonsk|^terasn/.test(w)) return "balkon"; }
  return null;
};

// Grupa stavke: izričito odabrana (p.grupaProizvoda), "bez" = namjerno bez obitelji, inače prepoznata iz naziva stavke pa iz naziva ponude.
export const obiteljPozicije = (p, ponuda) => {
  if (p?.grupaProizvoda === BEZ_OBITELJI) return { key: null, auto: false };
  if (p?.grupaProizvoda && OBITELJI.some((o) => o.key === p.grupaProizvoda)) return { key: p.grupaProizvoda, auto: false };
  const key = prepoznajObitelj(p?.naziv) || prepoznajObitelj(p?.opis) || prepoznajObitelj(ponuda?.naziv);
  return { key, auto: true };
};

// Minute za 1 komad po operaciji: nove stavke imaju operacijeMin, starije ukupne sate (operacije) za cijelu količinu.
export const minuteZaKomad = (p, opKeys) => {
  if (p?.operacijeMin) return Object.fromEntries(opKeys.map((k) => [k, N(p.operacijeMin[k])]));
  const kol = N(p?.kolicina);
  if (!p?.operacije || kol <= 0) return null;
  return Object.fromEntries(opKeys.map((k) => [k, (N(p.operacije[k]) * 60) / kol]));
};
const zbroj = (o) => Object.values(o || {}).reduce((s, v) => s + N(v), 0);

const medijan = (a) => {
  const s = [...a].sort((x, y) => x - y);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
// Kvantil s linearnom interpolacijom (za [4, 4, 6]: p25 = 4, p75 = 5).
const kvantil = (a, f) => {
  const s = [...a].sort((x, y) => x - y);
  if (!s.length) return null;
  const i = (s.length - 1) * f, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};

const brojRevizije = (broj) => Number((String(broj || "").match(/_rev(\d+)$/i) || [])[1] || 0);
export const osnovniBroj = (broj) => String(broj || "").replace(/_rev\d+$/i, "");

// Od svake ponude (osnovnog broja) samo zadnja revizija — da se ista kalkulacija ne broji više puta. Ponuda s
// osnovnim brojem `iskljuciBroj` (ona koja se upravo uređuje, sa svim revizijama) ne ulazi.
export const zadnjeRevizije = (ponude, iskljuciBroj = null) => {
  const iskljuci = iskljuciBroj ? osnovniBroj(iskljuciBroj) : null;
  const m = new Map();
  (ponude || []).forEach((p) => {
    if (!p || !p.broj) return;
    const b = osnovniBroj(p.broj);
    if (iskljuci && b === iskljuci) return;
    const staro = m.get(b);
    if (!staro || brojRevizije(p.broj) > brojRevizije(staro.broj)) m.set(b, p);
  });
  return [...m.values()];
};

// Norme po obitelji iz ranijih ponuda: medijan min/kg (ukupno po komadu / masa komada) i udio svake operacije u tom vremenu.
// Ulaze samo stavke s masom i upisanim minutama. Dodatne operacije (slobodan naziv) ne ulaze. Ista kalkulacija (kopirana ponuda ili
// kopirana stavka: ista grupa, masa i minute) broji se jednom — inače bi kopija izgledala kao potvrda iz druge ponude.
export const izracunajNormeObitelji = (ponude, masaFn, opKeys, iskljuciBroj = null) => {
  const po = {};
  const vidjeno = new Set();
  zadnjeRevizije(ponude, iskljuciBroj).forEach((ponuda) => (ponuda.pozicije || []).forEach((p) => {
    const { key } = obiteljPozicije(p, ponuda);
    if (!key) return;
    const kg = N(masaFn(p));
    const min = minuteZaKomad(p, opKeys);
    const ukupno = zbroj(min);
    if (kg <= 0 || !min || ukupno <= 0) return;
    const otisak = [key, kg.toFixed(1), ...opKeys.map((k) => N(min[k]).toFixed(2))].join("|");
    if (vidjeno.has(otisak)) return;
    vidjeno.add(otisak);
    (po[key] = po[key] || []).push({ kg, min, ukupno, broj: osnovniBroj(ponuda.broj) });
  }));
  const norme = {};
  Object.entries(po).forEach(([key, redovi]) => {
    const minPoKg = redovi.map((r) => r.ukupno / r.kg);
    const udioZbroj = Object.fromEntries(opKeys.map((k) => [k, 0]));
    let sveukupno = 0;
    redovi.forEach((r) => { opKeys.forEach((k) => { udioZbroj[k] += r.min[k] / r.kg; }); sveukupno += r.ukupno / r.kg; });
    norme[key] = {
      n: redovi.length,
      ponuda: new Set(redovi.map((r) => r.broj)).size,
      minPoKg: medijan(minPoKg),
      p25: kvantil(minPoKg, 0.25),
      p75: kvantil(minPoKg, 0.75),
      udio: Object.fromEntries(opKeys.map((k) => [k, sveukupno > 0 ? udioZbroj[k] / sveukupno : 0])),
    };
  });
  return norme;
};

// Zaokruženje predloženih minuta: ispod 1 min na 0,05, ispod 10 min na 0,5, inače na cijelu minutu.
export const zaokruziMin = (x) => {
  const v = N(x);
  if (v <= 0) return 0;
  if (v < 1) return Math.max(0.05, Math.round(v * 20) / 20);
  if (v < 10) return Math.round(v * 2) / 2;
  return Math.round(v);
};

// Prijedlog minuta za stavku: min/kg obitelji × masa komada, raspodijeljeno po udjelu operacija. null kad nema obitelji,
// mase ili dovoljno ranijih stavki. `preskoci` = operacije koje se ne predlažu (npr. laser izračunat iz reza).
export const prijedlogMinuta = (p, ponuda, norme, masaKg, opKeys, preskoci = []) => {
  const { key, auto } = obiteljPozicije(p, ponuda);
  const norma = key ? norme?.[key] : null;
  const kg = N(masaKg);
  if (!norma || norma.n < MIN_UZORAK || norma.ponuda < 2 || !(norma.minPoKg > 0) || kg <= 0) return null;
  const preskok = new Set(preskoci);
  const poOperaciji = {};
  opKeys.forEach((k) => { if (!preskok.has(k)) { const v = zaokruziMin(norma.minPoKg * kg * (norma.udio[k] || 0)); if (v > 0) poOperaciji[k] = v; } });
  const ukupno = zbroj(poOperaciji);
  if (ukupno <= 0) return null;
  // ukupnoSve: cijeli prijedlog prije izostavljanja operacija (min/kg × masa), za prikaz računa na kartici
  const ukupnoSve = zaokruziMin(norma.minPoKg * kg);
  return { obitelj: key, auto, n: norma.n, ponuda: norma.ponuda, minPoKg: norma.minPoKg, p25: norma.p25, p75: norma.p75, kg, poOperaciji, ukupno, ukupnoSve };
};

// Usporedba upisanih minuta (bez preskočenih operacija) s prijedlogom: odstupa kad ništa nije upisano ili je razlika veća od praga.
// "prazno" = nema minuta ni u operacijama ni u dodatnim operacijama (samo takve popunjava "Popuni prazne prijedlogom").
export const usporedbaSPrijedlogom = (p, prijedlog, opKeys, preskoci = []) => {
  if (!prijedlog || !p?.operacijeMin) return null;
  const preskok = new Set(preskoci);
  const upisano = opKeys.filter((k) => !preskok.has(k)).reduce((s, k) => s + N(p.operacijeMin[k]), 0);
  const razlika = prijedlog.ukupno > 0 ? upisano / prijedlog.ukupno - 1 : 0;
  const dodatno = (p.dodatneOperacije || []).reduce((s, o) => s + N(o.minKom), 0);
  return { upisano, razlika, prazno: upisano <= 0 && dodatno <= 0, odstupa: upisano <= 0 || Math.abs(razlika) > PRAG_ODSTUPANJA };
};

// Oznaka laserRucno za minute lasera upisane iz prijedloga: nisu ručne, pa ih izračun iz reza smije zamijeniti čim stavka dobije podatke o rezu.
export const LASER_PROCJENA = "prijedlog";

// Prijedlog upisan u stavku: predložene operacije dobivaju prijedlog, ostale (osim preskočenih) 0. Preskočene ostaju kakve jesu.
// Operacije lasera (laserKljucevi) dobivaju oznaku LASER_PROCJENA, da ih kasnije izračun iz reza može preuzeti.
export const primijeniPrijedlog = (p, prijedlog, opKeys, preskoci = [], laserKljucevi = []) => {
  if (!prijedlog || !p?.operacijeMin) return p;
  const preskok = new Set(preskoci);
  const operacijeMin = { ...p.operacijeMin };
  opKeys.forEach((k) => { if (!preskok.has(k)) operacijeMin[k] = prijedlog.poOperaciji[k] || 0; });
  const laserRucno = { ...(p.laserRucno || {}) };
  let laserPromjena = false;
  laserKljucevi.forEach((k) => {
    if (preskok.has(k)) return;
    if (operacijeMin[k] > 0) { laserRucno[k] = LASER_PROCJENA; laserPromjena = true; }
    else if (k in laserRucno && laserRucno[k] !== false) { delete laserRucno[k]; laserPromjena = true; }
  });
  return laserPromjena ? { ...p, operacijeMin, laserRucno } : { ...p, operacijeMin };
};

/* ------------------------------ Slične ranije ponude ------------------------------ */

const RIJECI_BEZ_ZNACENJA = new Set(["ponuda", "angebot", "stavka", "pozicija", "prema", "nach", "und", "für", "fuer", "mit", "der", "die", "das", "von", "zone", "haus", "bauvorhaben", "projekt"]);
const rijeci = (tekst) => new Set(String(tekst || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .split(/[^a-z0-9ß]+/).filter((w) => w.length >= 4 && !/^\d+$/.test(w) && !RIJECI_BEZ_ZNACENJA.has(w)));
const jaccard = (a, b) => {
  if (!a.size || !b.size) return 0;
  let zaj = 0;
  a.forEach((x) => { if (b.has(x)) zaj += 1; });
  return zaj / (a.size + b.size - zaj);
};
const masaPonude = (ponuda, masaFn) => (ponuda.pozicije || []).reduce((s, p) => s + N(masaFn(p)) * N(p.kolicina), 0);
const obiteljiPonude = (ponuda) => new Set((ponuda.pozicije || []).map((p) => obiteljPozicije(p, ponuda).key).filter(Boolean));
const tekstPonude = (ponuda) => [ponuda.naziv, ...(ponuda.pozicije || []).map((p) => `${p.naziv || ""} ${p.opis || ""}`)].join(" ");

// Ranije ponude najsličnije zadanoj: isti kupac, iste grupe proizvoda, slična ukupna masa i zajedničke riječi u nazivima.
// Vraća najviše `koliko` ponuda s bodovima (0–1) i razlozima sličnosti. Ista ponuda i njezine revizije ne ulaze.
export const slicnePonude = (trenutna, ponude, masaFn, koliko = 10) => {
  const obT = obiteljiPonude(trenutna);
  const rijT = rijeci(tekstPonude(trenutna));
  const masaT = masaPonude(trenutna, masaFn);
  const rezultat = [];
  zadnjeRevizije(ponude, trenutna.broj).forEach((ponuda) => {
    if (ponuda.id && ponuda.id === trenutna.id) return;
    if (!(ponuda.pozicije || []).length) return;
    const razlozi = [];
    let bodovi = 0;
    const istiKupac = !!trenutna.kupacId && ponuda.kupacId === trenutna.kupacId;
    if (istiKupac) { bodovi += 0.25; razlozi.push("isti kupac"); }
    const obP = obiteljiPonude(ponuda);
    const zajednickeOb = [...obT].filter((k) => obP.has(k));
    const jOb = jaccard(obT, obP);
    if (jOb > 0) { bodovi += 0.35 * jOb; razlozi.push(zajednickeOb.map(labelObitelji).join(", ")); }
    const masaP = masaPonude(ponuda, masaFn);
    if (masaT > 0 && masaP > 0) {
      const omjer = Math.max(masaT, masaP) / Math.min(masaT, masaP);
      const slicnostMase = Math.max(0, 1 - Math.log10(omjer)); // ista masa 1, 10× razlika 0
      if (slicnostMase > 0) { bodovi += 0.2 * slicnostMase; if (omjer <= 1.5) razlozi.push("slična masa"); }
    }
    const jRij = jaccard(rijT, rijeci(tekstPonude(ponuda)));
    if (jRij > 0) { bodovi += 0.2 * Math.min(1, jRij * 3); if (jRij >= 0.15) razlozi.push("sličan naziv"); }
    if (bodovi < 0.1 || (!istiKupac && jOb === 0 && jRij === 0)) return;
    if (!razlozi.length) razlozi.push("djelomično (naziv ili masa)");
    rezultat.push({ ponuda, bodovi: Math.round(bodovi * 100) / 100, razlozi, masaKg: masaP, obitelji: [...obP] });
  });
  return rezultat.sort((a, b) => b.bodovi - a.bodovi || String(b.ponuda.datum || "").localeCompare(String(a.ponuda.datum || ""))).slice(0, koliko);
};

// Kopija stavke iz druge ponude: novi id-evi, a stara stavka u satima (cijela količina) pretvara se u minute po komadu
// kad ciljna ponuda radi u minutama. Oznaka ostaje, osim kad je već zauzeta.
export const kopijaPozicijeIzPonude = (izvor, { uMinutama, zauzeteOznake = [], noviId, opKeys }) => {
  const kopija = JSON.parse(JSON.stringify(izvor));
  kopija.id = noviId("poz");
  ["stavke", "stavkeAKZ", "materijalStavke", "ostaleStavke", "dodatneOperacije"].forEach((k) => { if (Array.isArray(kopija[k])) kopija[k] = kopija[k].map((r) => ({ ...r, id: noviId("k") })); });
  delete kopija.projektId;
  const kol = N(kopija.kolicina);
  const r4 = (x) => Math.round(x * 10000) / 10000;
  if (uMinutama && !kopija.operacijeMin && kopija.operacije) {
    // Stavka u satima bez količine: sati se uzimaju kao za 1 komad (inače bi sve minute postale 0).
    const dijeli = kol > 0 ? kol : 1;
    kopija.operacijeMin = Object.fromEntries(opKeys.map((k) => [k, r4((N(kopija.operacije[k]) * 60) / dijeli)]));
    delete kopija.operacije;
    kopija.dodatneOperacije = (kopija.dodatneOperacije || []).map((o) => {
      const { sati, ...ost } = o;
      return { ...ost, minKom: r4((N(sati) * 60) / dijeli) };
    });
  } else if (!uMinutama && kopija.operacijeMin) {
    kopija.operacije = Object.fromEntries(opKeys.map((k) => [k, r4((N(kopija.operacijeMin[k]) * kol) / 60)]));
    delete kopija.operacijeMin;
    delete kopija.laserRucno;
    kopija.dodatneOperacije = (kopija.dodatneOperacije || []).map((o) => {
      const { minKom, ...ost } = o;
      return { ...ost, sati: r4((N(minKom) * kol) / 60) };
    });
  }
  const zauzete = new Set(zauzeteOznake);
  if (!kopija.oznaka || zauzete.has(kopija.oznaka)) {
    const baza = izvor.oznaka || "Stavka";
    let i = 2;
    while (zauzete.has(`${baza} (${i})`)) i += 1;
    kopija.oznaka = zauzete.has(baza) || !izvor.oznaka ? `${baza} (${i})` : baza;
  }
  return kopija;
};
