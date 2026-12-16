// A-Konto Rechnung (avansni račun N/1/3) iz ERP-a — varijanta B (od 16.12.2026.):
//  • broj daje ERP: sljedeći po redu u godini = najveći od (avansi u obračunima projekata, Konplast IP, datoteke u mapi PREDUJAM na Z:) + 1;
//    prvi broj je redni, "/1/3" je oznaka avansnog računa (kao u Konplastu; /1/9 storno predujma i /1/8 izlazni inozemstvo ostaju u Konplastu)
//  • njemački A-Konto PDF (pdfAkonto.js) ide u Z:\…\Econ_<g>_Fakture\ECON_Fakture-RzP_<g>\PREDUJAM (dokumenti-z.js, vrsta "akonto")
//  • XRechnung (386) most radi odmah iz podataka ERP-a (racunErpAvansa → GET /api/most/obracun/racun), ne čeka Konplast
//  • kolegica isti broj, iznos i datum upisuje u Konplast (porezna, knjige); most svake 2 minute javlja što je u Konplastu (IP) i u mapi
//    PREDUJAM (most/lib/avansi-konplast.js → POST /api/most/avansi-konplast → most_stanje "avansiKonplast"), a ERP uspoređuje i upozorava
// Ovdje su čista pravila (bez baze), da ih koriste obracun.js, fakture-izvoz.js i testovi.
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
const DATUM = /^\d{4}-\d{2}-\d{2}$/;

// "10/1/3", "10-1-3", "10 / 1 / 3" → 10; sve drugo (npr. "9/1/8") → null.
const BROJ_AKONTA = /^(\d{1,6})\/1\/3$/;
const normalizirajBrojAkonta = (s) => String(s || "").trim().replace(/\s*[-/]\s*/g, "/").replace(/\s+/g, "");
const redniBrojAkonta = (s) => { const m = normalizirajBrojAkonta(s).match(BROJ_AKONTA); return m ? Number(m[1]) : null; };
// Godina avansa = godina datuma izdavanja (brojevi kreću od 1 svake godine); avans bez datuma pripada zadanoj (tekućoj) godini.
const godinaAvansa = (v, zadano) => (DATUM.test(String(v?.datum || "")) ? Number(String(v.datum).slice(0, 4)) : zadano);

// Sljedeći slobodni broj za godinu. obracuni = [{ projektId, podaci }], stanje = most_stanje "avansiKonplast" (ili null).
// Vraća { prijedlog: "10/1/3", n, izvori: { erp, konplast, z }, mostAzurirano, zauzeti: [n…] }.
function sljedeciBrojAkonta({ obracuni = [], stanje = null, godina, bezAvansa = null }) {
  const erp = [];
  for (const o of obracuni) {
    for (const v of o?.podaci?.vorauszahlungen || []) {
      if (bezAvansa && v.id === bezAvansa) continue;
      const n = redniBrojAkonta(v.racunBroj);
      if (n && godinaAvansa(v, godina) === godina) erp.push(n);
    }
  }
  const g = stanje?.godine?.[String(godina)] || {};
  const ip = (g.ip || []).map((x) => Number(x.n)).filter((n) => Number.isInteger(n) && n > 0);
  const z = (g.predujam || []).map((x) => Number(x.n)).filter((n) => Number.isInteger(n) && n > 0);
  const max = (a) => (a.length ? Math.max(...a) : 0);
  const n = Math.max(max(erp), max(ip), max(z)) + 1;
  return { prijedlog: `${n}/1/3`, n, godina, izvori: { erp: max(erp), konplast: g.dostupno?.ip === false ? null : max(ip), z: g.dostupno?.predujam === false ? null : max(z) }, mostAzurirano: stanje?.azurirano || null, zauzeti: [...new Set([...erp, ...ip, ...z])].sort((a, b) => a - b) };
}

// Isti broj ne smije imati dva avansa (u istoj godini) — ni na drugom projektu. Vraća poruku ili "".
function duplikatAkonta({ projektId, avansi, obracuni = [], projekti = [], stari = [], godina }) {
  const kljuc = (v) => { const n = redniBrojAkonta(v.racunBroj); return n ? `${godinaAvansa(v, godina)}:${n}` : String(v.racunBroj || "").trim() ? `x:${normalizirajBrojAkonta(v.racunBroj).toLowerCase()}` : ""; };
  const stariPoId = new Map((stari || []).map((v) => [v.id, kljuc(v)]));
  // Unutar projekta: dva avansa s istim brojem — samo ako je bar jedan od njih nov ili promijenjen (stari zapis ne blokira druga spremanja).
  const vidjeni = new Map();
  for (const v of avansi || []) {
    const k = kljuc(v);
    if (!k) continue;
    const prvi = vidjeni.get(k);
    if (prvi && (stariPoId.get(v.id) !== k || stariPoId.get(prvi.id) !== k)) return `Dva avansa ovog projekta imaju isti broj računa ${v.racunBroj}.`;
    if (!prvi) vidjeni.set(k, v);
  }
  for (const v of avansi || []) {
    const k = kljuc(v);
    if (!k || stariPoId.get(v.id) === k) continue; // provjerava se samo novi ili promijenjeni broj (stari zapisi ne smiju blokirati spremanje)
    for (const o of obracuni) {
      if (o.projektId === projektId) continue;
      const drugi = (o.podaci?.vorauszahlungen || []).find((x) => kljuc(x) === k);
      if (drugi) {
        const p = projekti.find((x) => x.id === o.projektId);
        return `Broj avansnog računa ${normalizirajBrojAkonta(v.racunBroj)} već ima avans na projektu ${p?.sifra || o.projektId} — upišite sljedeći slobodni broj.`;
      }
    }
  }
  return "";
}

// ---------- Adresa i država za XRechnung ----------
const DRZAVE = {
  njemacka: "DE", deutschland: "DE", germany: "DE", austrija: "AT", osterreich: "AT", austria: "AT", slovenija: "SI", slovenia: "SI", italija: "IT", italien: "IT", italy: "IT",
  madarska: "HU", hungary: "HU", francuska: "FR", france: "FR", nizozemska: "NL", niederlande: "NL", netherlands: "NL", belgija: "BE", belgien: "BE", belgium: "BE",
  ceska: "CZ", tschechien: "CZ", czechia: "CZ", slovacka: "SK", slowakei: "SK", slovakia: "SK", poljska: "PL", polen: "PL", poland: "PL", danska: "DK", danemark: "DK", denmark: "DK",
  svedska: "SE", schweden: "SE", sweden: "SE", luksemburg: "LU", luxemburg: "LU", luxembourg: "LU", spanjolska: "ES", spanien: "ES", spain: "ES", svicarska: "CH", schweiz: "CH", switzerland: "CH",
  hrvatska: "HR", kroatien: "HR", croatia: "HR", srbija: "RS", "bosna i hercegovina": "BA", rumunjska: "RO", rumanien: "RO", bugarska: "BG", grcka: "GR", finska: "FI", irska: "IE", portugal: "PT",
};
const bezDijakritika = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().trim();
const kodDrzave = (naziv) => DRZAVE[bezDijakritika(naziv)] || (/^[A-Z]{2}$/.test(String(naziv || "").trim()) ? String(naziv).trim() : "");
// Država kupca: polje "drzava" (hrvatski naziv), inače oznaka s početka PDV broja (DE…), inače zadnji dio adrese ("…, Deutschland").
function drzavaKupca(kupac) {
  const izPolja = kodDrzave(kupac?.drzava);
  if (izPolja) return izPolja;
  const pdv = String(kupac?.oib || "").replace(/\s+/g, "").toUpperCase().replace(/^HR(?=[A-Z]{2}\d)/, "");
  const m = pdv.match(/^([A-Z]{2})[0-9A-Z]/);
  if (m) return m[1] === "EL" ? "GR" : m[1];
  const dijelovi = String(kupac?.adresa || "").split(/\n|\||,/).map((x) => x.trim()).filter(Boolean);
  return kodDrzave(dijelovi[dijelovi.length - 1]) || "";
}
// "Friedrich-Ebert-Damm 202a | 22047 Hamburg", "Lerchenstrasse 28, 80995 München, Deutschland", više redaka → { ulica, posta, grad }.
function rastaviAdresu(adresa) {
  const dijelovi = String(adresa || "").split(/\n|\||,/).map((x) => x.trim()).filter(Boolean).filter((x) => !kodDrzave(x));
  const i = dijelovi.findIndex((x) => /^(?:[A-Z]{1,2}-)?\d{4,5}\s+\S/.test(x));
  if (i === -1) return { ulica: dijelovi[0] || "", posta: "", grad: dijelovi[1] || "" };
  const m = dijelovi[i].match(/^(?:[A-Z]{1,2}-)?(\d{4,5})\s+(.+)$/);
  return { ulica: dijelovi.slice(0, i).join(", "), posta: m[1], grad: m[2].trim() };
}
const normalizirajPdv = (s) => String(s || "").replace(/[\s.-]+/g, "").toUpperCase().replace(/^HR(?=[A-Z]{2}[0-9A-Z])/, "");

// Podaci za XRechnung avansa (most/lib/akonto-erp.js složi iz njih račun 386). nedostaje = što treba dopuniti prije XRechnunga.
function racunErpAvansa({ avans, ob, projekt, kupac, tvrtka, kontakt = "" }) {
  const t = tvrtka || {}, k = kupac || {};
  const broj = normalizirajBrojAkonta(avans?.racunBroj);
  const bv = tekst(((ob?.zaglavlje || []).find((z) => /^\s*bv\b/i.test(z?.oznaka || "") && String(z?.tekst || "").trim()) || {}).tekst, 200);
  const bisJetzt = r2((ob?.vorauszahlungen || []).filter((v) => v.id !== avans?.id && Number(v.rb) < Number(avans?.rb) && String(v.racunBroj || "").trim()).reduce((a, v) => a + (Number(v.iznos) || 0), 0));
  const adrK = rastaviAdresu(k.adresa), adrT = rastaviAdresu(t.adresa);
  const kupacR = { naziv: tekst(k.naziv, 200), ...adrK, drzava: drzavaKupca(k), pdv: normalizirajPdv(k.oib) };
  const prodavatelj = { naziv: tekst(t.naziv, 200), ...adrT, drzava: "HR", pdvId: normalizirajPdv(t.vatId) || (t.oib ? `HR${String(t.oib).replace(/\D/g, "")}` : ""), oib: tekst(t.oib, 20), email: tekst(t.email, 200), kontakt: tekst(kontakt, 120) || tekst(t.naziv, 200) };
  const nedostaje = [];
  if (!BROJ_AKONTA.test(broj)) nedostaje.push(`broj avansnog računa u obliku N/1/3 (upisano: ${avans?.racunBroj || "ništa"})`);
  if (!DATUM.test(String(avans?.datum || ""))) nedostaje.push("datum izdavanja avansa");
  if (!(Number(avans?.iznos) > 0)) nedostaje.push("iznos avansa");
  if (!kupacR.naziv) nedostaje.push("kupac projekta");
  else {
    if (!kupacR.ulica || !kupacR.posta || !kupacR.grad) nedostaje.push(`adresa kupca s ulicom, poštanskim brojem i mjestom (Kupci → ${kupacR.naziv}: "${tekst(k.adresa, 120)}")`);
    if (!kupacR.drzava) nedostaje.push(`država kupca (Kupci → ${kupacR.naziv})`);
    if (!kupacR.pdv) nedostaje.push(`PDV broj kupca (USt-IdNr., Kupci → ${kupacR.naziv} → OIB / PDV broj)`);
  }
  if (!prodavatelj.naziv || !prodavatelj.ulica || !prodavatelj.posta || !prodavatelj.grad) nedostaje.push("naziv i adresa tvrtke (Postavke tvrtke)");
  if (!prodavatelj.pdvId) nedostaje.push("PDV broj tvrtke (Postavke tvrtke → VAT ID)");
  if (!prodavatelj.email) nedostaje.push("e-mail tvrtke (Postavke tvrtke)");
  if (!String(t.iban || "").trim()) nedostaje.push("IBAN tvrtke (Postavke tvrtke)");
  return {
    broj, datum: String(avans?.datum || ""), vrijeme: String(avans?.vrijeme || ""), dospijece: DATUM.test(String(avans?.zahlungsziel || "")) ? avans.zahlungsziel : String(avans?.datum || ""),
    opis: tekst(avans?.opis, 200), iznos: r2(avans?.iznos), postotak: Number(avans?.postotak) || 0, osnovica: r2(avans?.osnovica), napomena: tekst(avans?.napomena, 600),
    bisJetzt, sifra: tekst(projekt?.sifra, 60), bv,
    kupac: kupacR, prodavatelj, iban: String(t.iban || "").replace(/\s+/g, "").toUpperCase(), swift: tekst(t.swift, 20),
    nedostaje,
  };
}

// ---------- Usporedba s Konplastom ----------
// stanje = most_stanje "avansiKonplast": { azurirano, godine: { "2026": { dostupno: { ip, predujam }, ip: [{ n, broj, datum, vrijeme, iznos, kupacNaziv,
// kupacPdv: [..], rn, xml }], predujam: [{ n, naziv }] } } }. Rezultat po avansu:
//   { status: "slaze" | "razlika" | "nema" | "bezXml" | "nepoznato", konplast: { broj, datum, iznos, kupac } | null, razlike: [...], poruka }
const rnBroj = (s) => (String(s || "").match(/(\d{3}-\d{1,4}(?:-\d{1,3})?)/) || [])[1] || "";
function usporediAkontoSKonplastom(avans, stanje, { kupac = null, sifra = "", godina, danas = "" } = {}) {
  const n = redniBrojAkonta(avans?.racunBroj);
  if (!n) return null;
  const god = godinaAvansa(avans, godina);
  const g = stanje?.godine?.[String(god)];
  const broj = `${n}/1/3`;
  if (!g || g.dostupno?.ip === false) return { status: "nepoznato", konplast: null, razlike: [], poruka: `Konplast još nije provjeren za ${god}. (most javlja stanje svake 2 minute).` };
  const ip = (g.ip || []).find((x) => Number(x.n) === n);
  if (!ip) {
    const dana = DATUM.test(String(avans?.datum || "")) && DATUM.test(danas) ? Math.round((Date.parse(danas) - Date.parse(avans.datum)) / 86400000) : 0;
    return { status: "nema", konplast: null, razlike: [], poruka: `Avansni račun ${broj} još nije upisan u Konplast${dana > 0 ? ` (izdan prije ${dana} ${dana === 1 ? "dan" : "dana"})` : ""} — upišite isti broj, iznos i datum.` };
  }
  const konplast = { broj: ip.broj || broj, datum: ip.datum || "", iznos: ip.iznos == null ? null : r2(ip.iznos), kupac: ip.kupacNaziv || "", rn: ip.rn || "" };
  if (ip.xml === false) return { status: "bezXml", konplast, razlike: [], poruka: `Konplast ima avansni račun ${broj}, ali bez XML-a — iznos i kupca nije moguće usporediti.` };
  const razlike = [];
  const de = (x) => (Number(x) || 0).toLocaleString("hr-HR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (konplast.iznos != null && Math.abs(konplast.iznos - r2(avans.iznos)) > 0.01) razlike.push(`iznos: ERP ${de(avans.iznos)} €, Konplast ${de(konplast.iznos)} €`);
  if (konplast.datum && avans.datum && konplast.datum !== avans.datum) razlike.push(`datum: ERP ${avans.datum.split("-").reverse().join(".")}., Konplast ${konplast.datum.split("-").reverse().join(".")}.`);
  const pdvErp = normalizirajPdv(kupac?.oib);
  const pdvK = (Array.isArray(ip.kupacPdv) ? ip.kupacPdv : [ip.kupacPdv]).map(normalizirajPdv).filter(Boolean);
  if (pdvErp && pdvK.length && !pdvK.includes(pdvErp)) razlike.push(`kupac: ERP ${kupac?.naziv || ""} (${pdvErp}), Konplast ${konplast.kupac || "?"} (${pdvK[0]})`);
  const rnErp = rnBroj(sifra), rnK = rnBroj(konplast.rn);
  if (rnErp && rnK && rnErp !== rnK) razlike.push(`projekt: ERP RN ${rnErp}, Konplast RN ${rnK}`);
  return razlike.length
    ? { status: "razlika", konplast, razlike, poruka: `Avansni račun ${broj} u Konplastu razlikuje se od ERP-a — ${razlike.join("; ")}.` }
    : { status: "slaze", konplast, razlike, poruka: `Avansni račun ${broj} je u Konplastu i slaže se s ERP-om.` };
}

// Usporedba za sve avanse s brojem: { [avansId]: rezultat }.
function usporedbeObracuna(ob, stanje, { kupac, sifra, godina, danas }) {
  const out = {};
  for (const v of ob?.vorauszahlungen || []) {
    const r = usporediAkontoSKonplastom(v, stanje, { kupac, sifra, godina, danas });
    if (r) out[v.id] = r;
  }
  return out;
}

// Ono što most javlja (POST /api/most/avansi-konplast) — samo očekivana polja i granice. prethodno = dosadašnje stanje: izvor koji most trenutno
// ne vidi (Z: ili Konplast nakratko nedostupan) zadržava zadnji poznati popis, da prijedlog broja ne padne na samo ERP.
function ocistiStanjeKonplasta(b, sada = new Date().toISOString(), prethodno = null) {
  const godine = {};
  for (const [god, g] of Object.entries(b?.godine && typeof b.godine === "object" ? b.godine : {}).slice(0, 4)) {
    if (!/^\d{4}$/.test(god)) continue;
    const ip = (Array.isArray(g?.ip) ? g.ip : []).slice(0, 3000).map((x) => ({
      n: Math.floor(Number(x?.n) || 0), broj: tekst(x?.broj, 40), datum: DATUM.test(String(x?.datum || "")) ? x.datum : "", vrijeme: tekst(x?.vrijeme, 10),
      iznos: x?.iznos == null || x?.iznos === "" || !Number.isFinite(Number(x.iznos)) ? null : r2(x.iznos), kupacNaziv: tekst(x?.kupacNaziv, 200),
      kupacPdv: (Array.isArray(x?.kupacPdv) ? x.kupacPdv : [x?.kupacPdv]).map((p) => tekst(p, 40)).filter(Boolean).slice(0, 3), rn: tekst(x?.rn, 40), xml: x?.xml !== false,
    })).filter((x) => x.n > 0 && x.n < 1e6);
    const predujam = (Array.isArray(g?.predujam) ? g.predujam : []).slice(0, 3000).map((x) => ({ n: Math.floor(Number(x?.n) || 0), naziv: tekst(x?.naziv, 160) })).filter((x) => x.n > 0 && x.n < 1e6);
    const dostupno = { ip: g?.dostupno?.ip !== false, predujam: g?.dostupno?.predujam !== false };
    const staro = prethodno?.godine?.[god];
    godine[god] = {
      dostupno: { ip: dostupno.ip || (!!staro?.ip?.length && staro.dostupno?.ip !== false), predujam: dostupno.predujam || (!!staro?.predujam?.length && staro.dostupno?.predujam !== false) },
      ip: dostupno.ip ? ip : staro?.ip || [], predujam: dostupno.predujam ? predujam : staro?.predujam || [],
      ...(!dostupno.ip || !dostupno.predujam ? { nedostupno: { ...(!dostupno.ip ? { ip: sada } : {}), ...(!dostupno.predujam ? { predujam: sada } : {}) } } : {}),
    };
  }
  return { azurirano: sada, godine };
}

module.exports = {
  normalizirajBrojAkonta, redniBrojAkonta, godinaAvansa, sljedeciBrojAkonta, duplikatAkonta, rastaviAdresu, drzavaKupca, normalizirajPdv,
  racunErpAvansa, usporediAkontoSKonplastom, usporedbeObracuna, ocistiStanjeKonplasta,
};
