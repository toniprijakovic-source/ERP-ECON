// GENERIRANO iz frontend/src/pracenjeIzrade.js (node generiraj-pracenje-izracun.js) — ista pravila izračuna za poslužitelj (jutarnje zvonce,
// sažetak za Isporuke kupaonica). NE MIJENJATI RUČNO; test/pracenje-izracun.test.js provjerava usklađenost s izvorom.
// Praćenje izrade profila kupaonica — čisti izračuni za karticu projekta "Praćenje izrade", Plan rezanja (nestovi) i Savijanje profila.
// Podaci dolaze s /api/pracenje/projekt/:id (backend/pracenje.js): aktivna verzija SheetMetal Excela (profili, tipovi, potreba po tipu),
// aktivni nestovi po debljini, kvačice nestova, zapisi savijanja, postavke (veze tip → stranica, zamjene dijelova u nestu, preimenovanja).
// Ništa se ovdje ne sprema — stanje se uvijek izračunava iz zapisa.

const GRUPA_PROFIL = "profil";
const GRUPA_SPOJNI = "spojni";

const t = (v) => String(v ?? "").trim();
const veliko = (v) => t(v).toUpperCase();

// ---------------- Rezanje: dio iz nesta → profil (isto pravilo kao backend/pracenje-profila.js povezaniDio)
function povezaniDio(dio, nasa, profili, zamjene = {}) {
  const poEcon = new Map(), poNazivu = new Map();
  for (const p of profili || []) { if (p.econ) poEcon.set(veliko(p.econ), p); poNazivu.set(veliko(p.naziv), p); }
  const nadji = (v) => { const k = veliko(v); return k ? poEcon.get(k) || poNazivu.get(k) || null : null; };
  const rez = [];
  const dodaj = (p, komad = "") => { if (p && !rez.some((x) => x.kljuc === p.kljuc && x.komad === komad)) rez.push({ kljuc: p.kljuc, komad }); };
  const L = t(dio).match(/^(.*?)-(L\d+)$/i);
  if (L && nadji(L[1])) dodaj(nadji(L[1]), L[2].toUpperCase());
  else if (nadji(dio)) dodaj(nadji(dio));
  else if (nadji(nasa)) dodaj(nadji(nasa));
  else {
    const fp = t(dio).match(/_Flat-Pattern\d*_(.+?)_Sheet$/i);
    const cfg = fp ? fp[1] : "";
    const kand = cfg ? (profili || []).filter((p) => veliko(p.econ) === veliko(cfg) || veliko(p.naziv) === veliko(cfg) || veliko(p.naziv).endsWith(`-${veliko(cfg)}`)) : [];
    if (kand.length === 1) dodaj(kand[0]);
  }
  for (const k of zamjene[t(dio)] || []) dodaj((profili || []).find((x) => x.kljuc === k));
  return rez;
}

// Ključ kvačice: isti nest (debljina + ResultN) s istim sadržajem (otisak). Nest se reže na više ploča (ponavljanja) — kvačica po ploči.
const kljucNesta = (debljina, nest, otisak) => `${Number(debljina)}|${nest}|${otisak}`;
// ključ nesta → Map(broj ploče → kvačica)
function kvaciceMapa(kvacice) {
  const m = new Map();
  for (const k of kvacice || []) {
    if (k.ponisteno) continue;
    const kl = kljucNesta(k.debljina, k.nest, k.otisak);
    if (!m.has(kl)) m.set(kl, new Map());
    m.get(kl).set(Number(k.ploca) || 1, k);
  }
  return m;
}
const plocaNesta = (n) => (Number.isInteger(n?.ponavljanja) && n.ponavljanja >= 1 ? n.ponavljanja : 1);
// izrezanih ploča nesta (samo ploče 1…ponavljanja; kvačice viška nakon smanjenja broja ploča ne broje se)
function izrezanoPloca(kv, debljina, n) {
  const p = kv.get(kljucNesta(debljina, n.nest, n.otisak));
  if (!p) return 0;
  let c = 0;
  for (let i = 1; i <= plocaNesta(n); i++) if (p.has(i)) c++;
  return c;
}

// Stanje rezanja po profilu: { kljuc → { komadi: { "": {ploca, izrezanih, kom, izrezanoKom} | L1…}, ploca, izrezanih, nenestano, status } } i
// popis dijelova iz nesta koji nisu profili (Lim-Typ, daske, spojevi — samo prikaz). Broji se po pločama: nest s 14 ploča = 14 kvačica.
// status: "nema" (nije u nijednom nestu), "ceka", "djelomicno", "izrezano" (sve ploče svih nestova u kojima je svaki komad su kvačene).
// kom / izrezanoKom = komada u nestovima / na izrezanim pločama (novi izvoz zna komada po ploči; stari samo cijeli nest).
// nenestano = komada koje CypNest nije uspio nestati (stari izvoz, prvi broj U-N-F).
function stanjeRezanja(profili, nestDatoteke, kvacice, zamjene = {}) {
  const kv = kvaciceMapa(kvacice);
  const st = new Map((profili || []).map((p) => [p.kljuc, { komadi: {}, ploca: 0, izrezanih: 0, nenestano: 0, status: "nema" }]));
  const ostali = new Map();
  for (const f of nestDatoteke || []) {
    for (const n of f.podaci?.nestovi || []) {
      const ploca = plocaNesta(n);
      const izrezano = izrezanoPloca(kv, f.debljina, n);
      const uNestu = new Set();
      for (const d of n.dijelovi || []) {
        const veze = povezaniDio(d.dio, d.nasa, profili, zamjene);
        if (!veze.length) { const o = ostali.get(d.dio) || { dio: d.dio, debljina: f.debljina, qty: d.qty, nestovi: [] }; o.nestovi.push(n.nest); ostali.set(d.dio, o); continue; }
        for (const v of veze) {
          const s = st.get(v.kljuc);
          if (!s) continue;
          const k = s.komadi[v.komad] || (s.komadi[v.komad] = { ploca: 0, izrezanih: 0, kom: 0, izrezanoKom: 0, bezKomada: false });
          // komada znamo samo iz novog izvoza (komada po ploči); stari izvoz ima Qty za cijeli posao na svakom nestu → ne zbraja se
          if (d.poPloci != null) { k.kom += d.poPloci * ploca; k.izrezanoKom += d.poPloci * izrezano; } else k.bezKomada = true;
          // ploča se profilu broji jednom po nestu (L1 i L2 na istoj ploči = jedna ploča), komadu također jednom
          if (!uNestu.has(v.kljuc)) { uNestu.add(v.kljuc); s.ploca += ploca; s.izrezanih += izrezano; }
          const id = `${v.kljuc}|${v.komad}`;
          if (uNestu.has(id)) continue;
          uNestu.add(id);
          k.ploca += ploca; k.izrezanih += izrezano;
          if (d.nenestano > s.nenestano) s.nenestano = d.nenestano;
        }
      }
    }
  }
  const ukupnoProfila = new Map((profili || []).map((p) => [p.kljuc, Number(p.ukupno) || 0]));
  for (const [kljuc, s] of st) {
    const komadi = Object.values(s.komadi);
    // novi izvoz, profil bez komada (L1…): u nestovima manje komada nego treba (SheetMetal Ukupno) → nije sve nestano
    const cijeli = s.komadi[""];
    if (cijeli && !cijeli.bezKomada && komadi.length === 1 && cijeli.kom < (ukupnoProfila.get(kljuc) || 0)) s.nenestano = Math.max(s.nenestano, ukupnoProfila.get(kljuc) - cijeli.kom);
    s.status = !komadi.length ? "nema" : komadi.every((k) => k.izrezanih === k.ploca) ? "izrezano" : s.izrezanih ? "djelomicno" : "ceka";
    // CypNest nije nestao sve komade (prvi broj Unnest-Nesting-Finished): profil nije potpuno izrezan ni kad su svi nestovi kvačeni
    if (s.status === "izrezano" && s.nenestano > 0) s.status = "djelomicno";
  }
  return { poProfilu: st, ostali: [...ostali.values()] };
}

// ---------------- Savijanje
// Preimenovanje (ručno u ekranu razlika): stari ključ profila → novi; zapisi pod starim ključem broje se novom.
const kljucZapisa = (kljuc, preimenovanja = {}) => { let k = kljuc, i = 0; while (preimenovanja[k] && i++ < 10) k = preimenovanja[k]; return k; };
const PREDZNAK = { savijeno: 1, pocetno: 1, korekcija: 1, skart_savijanja: -1 };
// Savijeno po profilu: zbroj po komadu (L1, L2…); profil s komadima = parovi (L1+L2, L3+L4…) → za svaki par manji broj, zbrojeno preko parova.
function savijenoPoProfilu(zapisi, preimenovanja = {}) {
  const po = new Map();
  for (const z of zapisi || []) {
    if (z.ponisteno || !PREDZNAK[z.vrsta] || !z.kljuc) continue;
    const k = kljucZapisa(z.kljuc, preimenovanja);
    const s = po.get(k) || { komadi: {}, skart: 0, zadnji: "" };
    s.komadi[z.komad || ""] = (s.komadi[z.komad || ""] || 0) + PREDZNAK[z.vrsta] * Number(z.kolicina || 0);
    if (z.vrsta === "skart_savijanja") s.skart += Number(z.kolicina || 0);
    if (z.datumRada > s.zadnji) s.zadnji = z.datumRada;
    po.set(k, s);
  }
  for (const s of po.values()) s.savijeno = gotovihIzKomada(s.komadi);
  return po;
}
function gotovihIzKomada(komadi) {
  const L = Object.keys(komadi).filter((k) => /^L\d+$/.test(k));
  let ukupno = Math.max(0, komadi[""] || 0);
  if (L.length) {
    const brojevi = [...new Set(L.map((k) => Math.ceil(Number(k.slice(1)) / 2)))];
    for (const par of brojevi) ukupno += Math.max(0, Math.min(komadi[`L${par * 2 - 1}`] || 0, komadi[`L${par * 2}`] || 0));
  }
  return ukupno;
}

// ---------------- Potreba po rokovima (isporuke stranica u projektu) i upozorenja
// Komada profila po jednoj stranici: tipovi iz Excela vezani na stranicu. Više tipova na istu stranicu (npr. A1-TK i A1-TK-01 na jednoj
// stavki narudžbe) → prosjek težinski po broju kupaonica tipa, pa je zbroj preko svih stranica jednak zbroju iz Excela (ne precjenjuje se).
function potrebaPoStranici(podaci, veze) {
  const tipoviStranice = new Map();
  for (const tp of podaci?.tipovi || []) { const s = veze?.[tp.tip]; if (s) (tipoviStranice.get(s) || tipoviStranice.set(s, []).get(s)).push(tp); }
  const m = new Map();
  for (const [s, tipovi] of tipoviStranice) {
    const kupaonica = tipovi.reduce((a, tp) => a + (Number(tp.brojSklopova) || 0), 0);
    const tezina = new Map(tipovi.map((tp) => [tp.tip, kupaonica ? (Number(tp.brojSklopova) || 0) / kupaonica : 1 / tipovi.length]));
    const po = new Map();
    for (const r of podaci.potreba || []) if (tezina.has(r.tip)) po.set(r.kljuc, (po.get(r.kljuc) || 0) + r.uSklopu * tezina.get(r.tip));
    m.set(s, { tipovi: tipovi.map((tp) => tp.tip), po });
  }
  return m;
}
const ISP_STRANICA = "stavkeKomplet";
// Redci isporuka stranica projekta s rokom: [{ id, datum, komada, stranicaId, oznaka, pb, spremno, otpremljeno, potreba: Map }]
function rokoviStranica(projekt, podaci, veze) {
  const ps = potrebaPoStranici(podaci, veze);
  const stranice = new Map((projekt?.stavkeKomplet || []).map((s) => [s.id, s]));
  const pbovi = new Map((projekt?.proizvodniBrojevi || []).map((p) => [p.id, p]));
  return (projekt?.isporuke || []).filter((i) => i.grupa === ISP_STRANICA).map((i) => {
    const komada = Math.max(0, Number(i.komada) || 0);
    const p = ps.get(i.stavkaId);
    const potreba = new Map();
    if (p) for (const [k, n] of p.po) potreba.set(k, n * komada);
    return { id: i.id, datum: i.datum || "", komada, stranicaId: i.stavkaId, oznaka: t(stranice.get(i.stavkaId)?.oznaka), pb: pbovi.get(i.proizvodniBrojId)?.broj || "", spremno: !!i.isporuceno, otpremljeno: !!i.uOtpremniciId || !!i.zatvorenoBezOtpremnice, povezano: !!p, potreba };
  });
}
// Radni dani (pon–pet, bez praznika) od danas do datuma; prošli datum → negativno ili 0.
function radnihDanaDo(danasISO, datumISO, praznici = []) {
  if (!datumISO) return Infinity;
  const pr = new Set((praznici || []).map((p) => p.datum));
  const d0 = new Date(`${danasISO}T12:00:00Z`), d1 = new Date(`${datumISO}T12:00:00Z`);
  if (d1 <= d0) return -Math.round((d0 - d1) / 86400000);
  let n = 0;
  for (let d = new Date(d0); d < d1;) { d.setUTCDate(d.getUTCDate() + 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6 && !pr.has(d.toISOString().slice(0, 10))) n++; }
  return n;
}
// Upozorenja po rokovima: za svaki datum s otvorenim (nespremnim) stranicama zbraja se potreba svih stranica do tog datuma (uključujući već
// spremne/otpremljene — one su potrošile savijene profile) i uspoređuje sa savijenim. fali = potreba − savijeno (> 0).
// razina "kriticno": rezanje — profil nije izrezan, a rok je za ≤ pragRezanje radnih dana; savijanje — fali savijenih, a rok je za ≤ pragSavijanje.
function upozorenjaRokova({ projekt, podaci, veze, rezanje, savijeno, danas, praznici = [], pragRezanje = 2, pragSavijanje = 1 }) {
  const redovi = rokoviStranica(projekt, podaci, veze).filter((r) => r.datum && r.povezano).sort((a, b) => a.datum.localeCompare(b.datum));
  const profili = new Map((podaci?.profili || []).map((p) => [p.kljuc, p]));
  const kum = new Map();
  const datumi = [];
  let i = 0;
  while (i < redovi.length) {
    const datum = redovi[i].datum;
    const isti = [];
    while (i < redovi.length && redovi[i].datum === datum) isti.push(redovi[i++]);
    for (const r of isti) for (const [k, n] of r.potreba) kum.set(k, (kum.get(k) || 0) + n);
    const otvoreni = isti.filter((r) => !r.spremno && !r.otpremljeno);
    if (!otvoreni.length) continue;
    const dana = radnihDanaDo(danas, datum, praznici);
    const fali = [];
    for (const r of otvoreni) for (const k of r.potreba.keys()) {
      if (fali.some((f) => f.kljuc === k)) continue;
      const treba = kum.get(k) || 0;
      const imaSav = savijeno.get(k)?.savijeno || 0;
      const rez = rezanje.poProfilu.get(k);
      const nijeIzrezano = rez && rez.status !== "izrezano";
      const trebaKom = Math.ceil(treba - 1e-9);
      if (trebaKom > imaSav) fali.push({ kljuc: k, naziv: profili.get(k)?.naziv || k.split("|")[0], econ: profili.get(k)?.econ || "", treba: trebaKom, savijeno: imaSav, fali: trebaKom - imaSav, nijeIzrezano: !!nijeIzrezano, rezStatus: rez?.status || "nema" });
    }
    if (!fali.length) { datumi.push({ datum, dana, stranice: otvoreni, fali: [], razina: "ok" }); continue; }
    const kritRez = dana <= pragRezanje && fali.some((f) => f.nijeIzrezano);
    const kritSav = dana <= pragSavijanje;
    datumi.push({ datum, dana, stranice: otvoreni, fali: fali.sort((a, b) => b.fali - a.fali), razina: kritRez || kritSav ? "kriticno" : "fali", kritRez, kritSav });
  }
  return datumi;
}

// Ugrađeno (informativno): stranice označene kao spremne ili otpremljene × komada profila (samo grupa profil; spojni idu kupcu rastreseno).
function ugradjenoPoProfilu(projekt, podaci, veze) {
  const grupa = new Map((podaci?.profili || []).map((p) => [p.kljuc, p.grupa]));
  const m = new Map();
  for (const r of rokoviStranica(projekt, podaci, veze)) {
    if (!r.spremno && !r.otpremljeno) continue;
    for (const [k, n] of r.potreba) if (grupa.get(k) !== GRUPA_SPOJNI) m.set(k, (m.get(k) || 0) + n);
  }
  for (const [k, n] of m) m.set(k, Math.round(n));
  return m;
}

// ---------------- Razlike dviju verzija SheetMetal Excela (ekran potvrde nove verzije)
function razlikeVerzija(stara, nova) {
  const s = new Map((stara?.profili || []).map((p) => [p.kljuc, p]));
  const n = new Map((nova?.profili || []).map((p) => [p.kljuc, p]));
  const dodani = [], maknuti = [], kolicina = [], econ = [];
  for (const [k, p] of n) {
    const o = s.get(k);
    if (!o) { dodani.push(p); continue; }
    if (o.ukupno !== p.ukupno) kolicina.push({ kljuc: k, naziv: p.naziv, debljina: p.debljina, staro: o.ukupno, novo: p.ukupno });
    if (t(o.econ) !== t(p.econ)) econ.push({ kljuc: k, naziv: p.naziv, staro: o.econ, novo: p.econ });
  }
  for (const [k, p] of s) if (!n.has(k)) maknuti.push(p);
  const tipS = new Map((stara?.tipovi || []).map((x) => [x.tip, x.brojSklopova]));
  const tipovi = (nova?.tipovi || []).filter((x) => tipS.get(x.tip) !== x.brojSklopova).map((x) => ({ tip: x.tip, staro: tipS.get(x.tip) ?? 0, novo: x.brojSklopova }));
  for (const [tip, b] of tipS) if (!(nova?.tipovi || []).some((x) => x.tip === tip)) tipovi.push({ tip, staro: b, novo: 0 });
  return { dodani, maknuti, kolicina, econ, tipovi, bezRazlika: !dodani.length && !maknuti.length && !kolicina.length && !econ.length && !tipovi.length };
}

// ---------------- QR poveznica profila (savijanje): ?sav=<projektId>~<ključ u base64url>~<komad>
const b64u = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const odB64u = (s) => decodeURIComponent(escape(atob(String(s).replace(/-/g, "+").replace(/_/g, "/"))));
const kodSavijanja = (projektId, kljuc, komad = "") => `${projektId}~${b64u(kljuc)}~${komad}`;
function procitajKodSavijanja(kod) {
  const [projektId, k, komad = ""] = String(kod || "").split("~");
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(projektId || "") || !k) return null;
  try { const kljuc = odB64u(k); return kljuc.includes("|") ? { projektId, kljuc, komad: /^L\d{1,2}$/.test(komad) ? komad : "" } : null; } catch { return null; }
}

// Komadi profila za QR listu / unos: L1, L2… ako se profil reže u komadima (iz nestova), inače jedan redak bez komada.
const komadiProfila = (rezStanje) => { const k = Object.keys(rezStanje?.komadi || {}).filter((x) => x); return k.length ? k.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))) : [""]; };

// Prepoznavanje oznake iz dnevnog unosa: "99-8" = "99-008", ECON, naziv profila; više pogodaka → null (korisnik bira).
function nadjiProfilPoOznaci(tekst, profili) {
  const s = veliko(tekst).replace(/\s+/g, "");
  if (!s) return [];
  const L = s.match(/^(.*?)-?(L\d+)$/);
  const osnova = L ? L[1] : s;
  const komad = L ? L[2] : "";
  const norm = (v) => veliko(v).replace(/\s+/g, "").replace(/-0+(\d)/g, "-$1");
  const pog = (profili || []).filter((p) => norm(p.econ) === norm(osnova) || norm(p.naziv) === norm(osnova) || norm(p.oznaka) === norm(osnova));
  return pog.map((p) => ({ profil: p, komad }));
}

// ---------------- Tipovi iz Excela → stranice projekta (isto pravilo kao backend/pracenje-profila.js predloziVezeTipova)
const kratkiTip = (v) => t(v).replace(/\s+/g, " ").replace(/\(\s*[\w.-]*\s*\)\s*$/, "").replace(/^fb\s*-?\s*/i, "").replace(/^typ\s*/i, "").trim();
const normTip = (v) => kratkiTip(v).toUpperCase().replace(/[^A-Z0-9]+/g, "");
function predloziVezeTipova(tipovi, stranice) {
  const poNorm = new Map();
  for (const s of stranice || []) { const n = normTip(s.oznaka); if (n) poNorm.set(n, poNorm.has(n) ? null : s.id); }
  const veze = {};
  for (const tp of tipovi || []) { const id = poNorm.get(normTip(tp.tip)); if (id) veze[tp.tip] = id; }
  const dijelovi = (v) => kratkiTip(v).toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const zauzete = new Set(Object.values(veze));
  for (const tp of tipovi || []) {
    if (veze[tp.tip]) continue;
    const dt = new Set(dijelovi(tp.tip));
    let najbolja = [], max = 0;
    for (const s of stranice || []) {
      const ds = dijelovi(s.oznaka);
      if (!ds.length || zauzete.has(s.id) || !ds.every((d) => dt.has(d))) continue;
      if (ds.length > max) { max = ds.length; najbolja = [s.id]; } else if (ds.length === max) najbolja.push(s.id);
    }
    if (najbolja.length === 1) veze[tp.tip] = najbolja[0];
  }
  return veze;
}

module.exports = { GRUPA_PROFIL, GRUPA_SPOJNI, povezaniDio, kljucNesta, kvaciceMapa, plocaNesta, izrezanoPloca, stanjeRezanja, kljucZapisa, savijenoPoProfilu, gotovihIzKomada, potrebaPoStranici, rokoviStranica, radnihDanaDo, upozorenjaRokova, ugradjenoPoProfilu, razlikeVerzija, kodSavijanja, procitajKodSavijanja, komadiProfila, nadjiProfilPoOznaci, kratkiTip, normTip, predloziVezeTipova };
