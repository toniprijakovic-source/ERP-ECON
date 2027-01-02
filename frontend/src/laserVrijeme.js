// Vrijeme laserskog rezanja iz duljine reza i broja probijanja + priprema lima/šipke.
// Parametri (ključ parametriLasera) po laseru: tablica redaka { grupa kvalitete, debljina (mm), brzina (mm/s), probijanje (s) } i
// priprema lima (min po ploči) odnosno šipke (min po šipki). Čiste funkcije bez ovisnosti o aplikaciji (provjere: laserVrijeme.test.js).

export const LASERI = [
  { key: "plocasti", label: "Laser za limove", operacija: "laserLimovi", jedinicaPripreme: "ploči" },
  { key: "cijevni", label: "Laser za profile", operacija: "laserProfili", jedinicaPripreme: "šipki" },
];
export const ZAMJENSKA_GRUPA = "Konstrukcijski čelik";
const GUSTOCA_CELIKA_KG_M2_PO_MM = 7.85; // masa lima 1 mm u kg/m² (katalog limova je za čelik)

const broj = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const zaokruzi = (n, d = 1) => { const f = 10 ** d; return Math.round(n * f) / f; };

export const prazniParametriLasera = () => ({
  plocasti: { redovi: [], pripremaMinPoPloci: 0, plocaDuzinaMM: 3000, plocaSirinaMM: 1500 },
  cijevni: { redovi: [], pripremaMinPoSipki: 0, duljinaSipkeMM: 6000 },
});

// Spremljeni parametri dopunjeni zadanim vrijednostima; retci bez debljine ili brzine se ne koriste u izračunu.
export const normalizirajParametre = (p) => {
  const z = prazniParametriLasera();
  const redovi = (niz) => (Array.isArray(niz) ? niz : []).map((r) => ({
    grupa: String(r?.grupa || ZAMJENSKA_GRUPA), debljinaMM: broj(r?.debljinaMM), brzinaMmS: broj(r?.brzinaMmS), probijanjeS: broj(r?.probijanjeS),
  }));
  const pl = p?.plocasti || {}, ci = p?.cijevni || {};
  return {
    plocasti: { redovi: redovi(pl.redovi), pripremaMinPoPloci: broj(pl.pripremaMinPoPloci), plocaDuzinaMM: broj(pl.plocaDuzinaMM) || z.plocasti.plocaDuzinaMM, plocaSirinaMM: broj(pl.plocaSirinaMM) || z.plocasti.plocaSirinaMM },
    cijevni: { redovi: redovi(ci.redovi), pripremaMinPoSipki: broj(ci.pripremaMinPoSipki), duljinaSipkeMM: broj(ci.duljinaSipkeMM) || z.cijevni.duljinaSipkeMM },
  };
};

// Brzina i vrijeme probijanja za laser, grupu kvalitete i debljinu: linearno između susjednih debljina u tablici; ispod najmanje i iznad najveće
// debljine uzima se rubni redak (izvanRaspona). Grupa bez redaka koristi konstrukcijski čelik (zamjenskaGrupa). null kad nema podataka.
export const parametriReza = (parametri, laser, grupa, debljinaMM) => {
  const svi = (normalizirajParametre(parametri)[laser]?.redovi || []).filter((r) => r.debljinaMM > 0 && r.brzinaMmS > 0);
  let redovi = svi.filter((r) => r.grupa === grupa);
  let zamjenskaGrupa = false;
  if (!redovi.length) { redovi = svi.filter((r) => r.grupa === ZAMJENSKA_GRUPA); zamjenskaGrupa = redovi.length > 0 && grupa !== ZAMJENSKA_GRUPA; }
  if (!redovi.length) return null;
  redovi.sort((a, b) => a.debljinaMM - b.debljinaMM);
  const t = broj(debljinaMM);
  const prvi = redovi[0], zadnji = redovi[redovi.length - 1];
  if (t <= prvi.debljinaMM) return { brzinaMmS: prvi.brzinaMmS, probijanjeS: prvi.probijanjeS, izvanRaspona: t < prvi.debljinaMM, zamjenskaGrupa };
  if (t >= zadnji.debljinaMM) return { brzinaMmS: zadnji.brzinaMmS, probijanjeS: zadnji.probijanjeS, izvanRaspona: t > zadnji.debljinaMM, zamjenskaGrupa };
  const i = redovi.findIndex((r) => r.debljinaMM >= t);
  const a = redovi[i - 1], b = redovi[i];
  const k = (t - a.debljinaMM) / (b.debljinaMM - a.debljinaMM);
  return { brzinaMmS: a.brzinaMmS + k * (b.brzinaMmS - a.brzinaMmS), probijanjeS: a.probijanjeS + k * (b.probijanjeS - a.probijanjeS), izvanRaspona: false, zamjenskaGrupa };
};

// Minute rezanja: duljina reza / brzina + probijanja × vrijeme probijanja.
export const vrijemeRezaMin = (rezMm, probijanja, par) => {
  if (!par || !(par.brzinaMmS > 0)) return null;
  return (broj(rezMm) / par.brzinaMmS + broj(probijanja) * broj(par.probijanjeS)) / 60;
};

// Priprema lima po komadu dijela: udio ploče (površina dijela s otpadom / površina ploče) × minute pripreme po ploči.
export const pripremaLimaMinPoKomadu = (povrsinaMM2, otpadPct, parametri) => {
  const p = normalizirajParametre(parametri).plocasti;
  const ploca = p.plocaDuzinaMM * p.plocaSirinaMM;
  if (!(p.pripremaMinPoPloci > 0) || !(ploca > 0)) return 0;
  return (broj(povrsinaMM2) * (1 + Math.max(0, broj(otpadPct)) / 100) / ploca) * p.pripremaMinPoPloci;
};
// Priprema šipke po komadu: udio šipke (dužina komada s otpadom / dužina šipke) × minute pripreme po šipki.
export const pripremaSipkeMinPoKomadu = (duljinaMM, otpadPct, parametri) => {
  const p = normalizirajParametre(parametri).cijevni;
  if (!(p.pripremaMinPoSipki > 0) || !(p.duljinaSipkeMM > 0)) return 0;
  return (broj(duljinaMM) * (1 + Math.max(0, broj(otpadPct)) / 100) / p.duljinaSipkeMM) * p.pripremaMinPoSipki;
};

// Brojevi iz oznake profila ("40×40×3", "Ø21.3x2,5", "200×30").
// Samo dimenzijski dio oznake ("40×40×3" iz "40x40x3 S355"), da oznaka materijala ili norme ne postane debljina.
const brojeviOznake = (oznaka) => {
  const t = String(oznaka || "").replace(/,/g, ".");
  const dim = t.match(/\d+(?:\.\d+)?(?:\s*[x×*]\s*\d+(?:\.\d+)?)+/i);
  return ((dim ? dim[0] : t).match(/\d+(?:\.\d+)?/g) || []).map(Number);
};

// Debljina za laser iz kataloga: lim = kg/m² ÷ 7,85; cijevi i kutnici = zadnji broj oznake (stijenka); plosnato = drugi broj. Ostalo (HEA, IPE…) null.
export const debljinaIzKataloga = (entry) => {
  if (!entry) return null;
  if (entry.jedinica === "kg/m2") { const v = broj(entry.vrijednost); return v > 0 ? zaokruzi(v / GUSTOCA_CELIKA_KG_M2_PO_MM, 1) : null; }
  const tip = String(entry.tip || "").toLowerCase();
  const b = brojeviOznake(entry.oznaka);
  if (/cijev|kutni/.test(tip) && b.length >= 2) return b[b.length - 1];
  if (/plosnato/.test(tip) && b.length >= 2) return b[1];
  return null;
};

// Vanjski opseg cijevi (mm) za prijedlog ravnih krajeva; null za ostale profile.
export const opsegProfila = (entry) => {
  const tip = String(entry?.tip || "").toLowerCase();
  const b = brojeviOznake(entry?.oznaka);
  if (/kvadratna cijev/.test(tip) && b.length >= 1) return 4 * b[0];
  if (/pravokutna cijev/.test(tip) && b.length >= 2) return 2 * (b[0] + b[1]);
  if (/okrugla cijev/.test(tip) && b.length >= 1) return Math.PI * b[0];
  return null;
};
// Ravni krajevi komada cijevi: dva reza po cijelom opsegu i dva probijanja.
export const ravniKrajevi = (entry) => { const o = opsegProfila(entry); return o ? { rezMm: zaokruzi(2 * o, 0), probijanja: 2 } : null; };

export const imaLaserPodatke = (s) => broj(s?.rezMm) > 0 || broj(s?.probijanja) > 0;

// Laser kojim se reže kataloška stavka pozicije: lim → pločasti, profil (kg/m) → cijevni; ručni unos i komadni artikl → null.
export const laserStavke = (s, katalog) => {
  if (s?.nacinMase !== "katalog") return null;
  const e = (katalog || []).find((k) => k.id === s.katalogId);
  if (e?.jedinica === "kg/m2") return "plocasti";
  if (e?.jedinica === "kg/m") return "cijevni";
  return null;
};

// Minute lasera za jedan komad stavke materijala (rezanje + udio pripreme lima/šipke), bez množenja s brojem komada stavke.
// { laser, min, debljinaMM, par } ili null kad stavka nema podatke za laser. min je null kad nema debljine ili parametara.
export const laserStavkeMin = (s, { katalog, grupaZa, parametri }) => {
  if (!imaLaserPodatke(s)) return null;
  const laser = laserStavke(s, katalog);
  if (!laser) return null;
  const e = (katalog || []).find((k) => k.id === s.katalogId);
  const debljinaMM = broj(s.debljinaLaserMM) > 0 ? broj(s.debljinaLaserMM) : debljinaIzKataloga(e);
  if (!(debljinaMM > 0)) return { laser, min: null, debljinaMM: null, par: null, razlog: "debljina" };
  const par = parametriReza(parametri, laser, grupaZa(s.kvaliteta || "celik"), debljinaMM);
  const rez = vrijemeRezaMin(s.rezMm, s.probijanja, par);
  if (rez == null) return { laser, min: null, debljinaMM, par: null, razlog: "parametri" };
  const priprema = laser === "plocasti"
    ? pripremaLimaMinPoKomadu(broj(s.sirinaMM) * broj(s.duzinaMM), s.otpadPct, parametri)
    : pripremaSipkeMinPoKomadu(broj(s.dimenzija) * 1000, s.otpadPct, parametri);
  return { laser, min: rez + priprema, rezMin: rez, pripremaMin: priprema, debljinaMM, par };
};

// Minute po komadu pozicije za operacije laserLimovi/laserProfili: zbroj stavki s podacima za laser × komada stavke (zaokruženo na 0,01 min).
// { [operacija]: { min, nedostaje } } samo za lasere koje pozicija koristi. nedostaje = stavke bez debljine ili parametara, a kod lasera za limove
// i limovi bez reza i probijanja (lim se u pravilu reže laserom, pa bi zbroj bez njih bio premalen). Profil bez reza se ne broji (reže se pilom).
export const laserMinPozicije = (p, ctx) => {
  const r = {};
  const red = (op) => (r[op] || (r[op] = { min: 0, nedostaje: 0 }));
  (p?.stavke || []).forEach((s) => {
    const x = laserStavkeMin(s, ctx);
    if (!x) return;
    const v = red(LASERI.find((l) => l.key === x.laser).operacija);
    if (x.min == null) v.nedostaje += 1;
    else v.min += x.min * (broj(s.komada) || 1);
  });
  if (r.laserLimovi) (p?.stavke || []).forEach((s) => { if (!imaLaserPodatke(s) && laserStavke(s, ctx.katalog) === "plocasti") r.laserLimovi.nedostaje += 1; });
  Object.values(r).forEach((v) => { v.min = zaokruzi(v.min, 2); });
  return r;
};

// Je li laser na poziciji na ručnom unosu: izričito odabrano (true), ili još nije odlučeno (undefined), a minute su već upisane —
// tako izračun nikad ne prepiše minute koje je netko ranije ručno upisao. false = izračun iz reza uključen.
export const laserRucnoZa = (p, op) => p?.laserRucno?.[op] === true || (p?.laserRucno?.[op] === undefined && broj(p?.operacijeMin?.[op]) > 0);

// Pozicija s minutama lasera upisanima iz izračuna (samo pozicije "po komadu", laseri koji nisu na ručnom unosu i bez stavki kojima nedostaju podaci).
// Upis zapamti izbor (laserRucno[op] = false). Kad izračunati laser izgubi podatke (obrisan rez ili stavka), automatski upisane minute se brišu.
export const pozicijaSLaserom = (p, ctx) => {
  if (!p?.operacijeMin) return p;
  const izr = laserMinPozicije(p, ctx);
  let promjena = false;
  const operacijeMin = { ...p.operacijeMin };
  const laserRucno = { ...(p.laserRucno || {}) };
  LASERI.forEach(({ operacija: op }) => {
    const v = izr[op];
    if (v) {
      if (laserRucnoZa(p, op) || v.nedostaje > 0) return;
      if (laserRucno[op] !== false) { laserRucno[op] = false; promjena = true; }
      if (broj(operacijeMin[op]) !== v.min) { operacijeMin[op] = v.min; promjena = true; }
    } else if (p.laserRucno?.[op] === false) {
      operacijeMin[op] = 0;
      delete laserRucno[op];
      promjena = true;
    }
  });
  return promjena ? { ...p, operacijeMin, laserRucno } : p;
};

const povrsinaFormata = (s) => (s.formati || []).reduce((z, f) => z + broj(f.duzinaMM) * broj(f.sirinaMM) * broj(f.komada), 0);
const duljinaFormata = (s) => (s.formati || []).reduce((z, f) => z + broj(f.duzinaMM) * broj(f.komada), 0);
const racunaSe = (s) => imaLaserPodatke(s) && !s.vrijemeRucno;

// Ukupna površina (pločasti) i dužina (cijevni) formata svih stavki ponude za laser kojima se vrijeme računa iz reza — za podjelu pripreme.
export const ukupnoZaPripremu = (stavke) => (stavke || []).filter(racunaSe).reduce((z, s) => {
  if (s.tipLasera === "cijevni") z.cijevni += duljinaFormata(s); else z.plocasti += povrsinaFormata(s);
  return z;
}, { plocasti: 0, cijevni: 0 });

// Ponuda za laser: stavka s podacima o dijelu (broj dijelova, rez i probijanja po dijelu) → minute rezanja i pripreme.
// Priprema: cijele ploče (šipke) za sve stavke ponude koje se računaju iz reza (ukupno), podijeljene na stavke prema udjelu površine (dužine) —
// deset malih dijelova s jedne ploče dobije ukupno pripremu jedne ploče. Bez "ukupno" računa se samo za tu stavku. null kad priprema nije zadana.
// Debljina: pločasti iz (prvog) formata, jer ona određuje i masu; cijevni iz polja stavke (formati cijevi nemaju stijenku).
export const vrijemeStavkeLasera = (s, { parametri, grupaZa, ukupno = null }) => {
  if (!imaLaserPodatke(s)) return null;
  const laser = s.tipLasera === "cijevni" ? "cijevni" : "plocasti";
  const prvi = (s.formati || [])[0] || {};
  const debljinaMM = laser === "plocasti" ? broj(prvi.debljinaMM) : broj(s.debljinaMM);
  const komadaFormata = (s.formati || []).reduce((z, f) => z + broj(f.komada), 0);
  const bezBrojaDijelova = !(broj(s.brojDijelova) > 0) && komadaFormata > 1;
  if (!(debljinaMM > 0)) return { rezanjeMin: null, pripremaMin: null, razlog: "debljina", laser, bezBrojaDijelova };
  const par = parametriReza(parametri, laser, grupaZa(s.kvaliteta || prvi.kvaliteta || "celik"), debljinaMM);
  const poDijelu = vrijemeRezaMin(s.rezMm, s.probijanja, par);
  if (poDijelu == null) return { rezanjeMin: null, pripremaMin: null, razlog: "parametri", laser, bezBrojaDijelova };
  const rezanjeMin = zaokruzi(poDijelu * Math.max(1, broj(s.brojDijelova) || 1), 1);
  const p = normalizirajParametre(parametri)[laser];
  const vlastito = laser === "plocasti" ? povrsinaFormata(s) : duljinaFormata(s);
  const ukupnoLaser = Math.max(vlastito, broj(ukupno?.[laser]));
  const jedinica = laser === "plocasti" ? p.plocaDuzinaMM * p.plocaSirinaMM : p.duljinaSipkeMM;
  const minPo = laser === "plocasti" ? p.pripremaMinPoPloci : p.pripremaMinPoSipki;
  let pripremaMin = null;
  if (minPo > 0 && jedinica > 0 && vlastito > 0) pripremaMin = zaokruzi(Math.ceil(ukupnoLaser / jedinica - 1e-9) * minPo * (vlastito / ukupnoLaser), 1);
  return { rezanjeMin, pripremaMin, par, debljinaMM, laser, bezBrojaDijelova };
};

// Debljina lima iz imena DXF datoteke: prvo oznaka "t5", "t=5", "s5" ili "debljina 5"; inače ZADNJI broj uz "mm" koji nije veći od 50 mm
// (prvi je često dimenzija, npr. "Prirubnica D200mm 5mm"). 0 kad se ne može pročitati.
export const debljinaIzImenaDatoteke = (ime) => {
  const t = String(ime || "").replace(/\.dxf$/i, "");
  const oznaka = /(?:^|[\s_\-(])(?:t|s|deb(?:ljina)?)\s*=?\s*(\d+(?:[.,]\d+)?)\s*(?:mm)?(?=$|[\s_\-)])/i.exec(t);
  if (oznaka) { const v = broj(oznaka[1]); if (v > 0 && v <= 50) return v; }
  const mm = [...t.matchAll(/(\d+(?:[.,]\d+)?)\s*mm(?![a-z])/gi)].map((m) => broj(m[1])).filter((v) => v > 0 && v <= 50);
  return mm.length ? mm[mm.length - 1] : 0;
};
