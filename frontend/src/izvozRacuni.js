// Financije → Fakture-IZVOZ: čiste funkcije (bez preglednika) — što čeka Rechnung (potvrđeni obračunski listovi i podloge za fakturu
// inozemnih kupaca), uparivanje s računom iz Konplasta (RN + iznos), dokumenti koji idu uz račun (CMR + otpremnice) i podaci o isporuci
// (Lieferparität, Brutto, LKW, Fahrer, Lieferdaten), Zahlungsziel po kupcu, "Erstellt". Izgled PDF-a je u pdfRechnungIzvoz.js, spremanje u
// backend/fakture-izvoz.js, a slaganje s potpisanim skenovima i spremanje na Z: radi most (most/lib/izvoz.js). Testirano u izvozRacuni.test.js.
import { izracunLista, sortiraniListovi, prethodniList, rimski } from "./obracunSituacija.js";

const broj = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const ZADANI_ZAHLUNGSZIEL_DANA = 14;
// Podloge izrađene prije Fakture-IZVOZ fakturirane su Wordom — ne nude se (osim na zahtjev "Prikaži i starije podloge").
export const IZVOZ_POCETAK = "2026-12-15";

// Kupac iz inozemstva: upisana država koja nije Hrvatska (polje "Država" kod kupca, kao za Statistiku isporuka).
export const jeInozemniKupac = (kupac) => { const d = String(kupac?.drzava || "").trim(); return !!d && !/^(hr|hrv|hrvatska|croatia|kroatien)$/i.test(d); };
export const rnKod = (sifra) => String(sifra || "").replace(/^RN\s*/i, "").trim();
export const oznakaDokumenta = (b) => String(b || "").toUpperCase().replace(/[\\/:*?"<>|\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
export const datumDe = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}.${m[2]}.${m[1]}` : ""; };
export function dodajDane(iso, dana) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Math.round(broj(dana))));
  return d.toISOString().slice(0, 10);
}
export const danaZahlungsziel = (kupac) => (kupac?.zahlungszielDana === "" || kupac?.zahlungszielDana == null || !Number.isFinite(Number(kupac.zahlungszielDana)) ? ZADANI_ZAHLUNGSZIEL_DANA : Math.max(0, Math.round(Number(kupac.zahlungszielDana))));
export const zahlungsziel = (datum, kupac) => dodajDane(datum, danaZahlungsziel(kupac));
// "Erstellt": inicijali i vrijeme (Veronika Šupljika Zadravec, 08:42 → "VŠZ/08:42").
export const inicijali = (ime) => String(ime || "").trim().split(/\s+/).filter(Boolean).map((r) => r[0].toUpperCase()).join("");
export const erstellt = (ime, sada = new Date()) => `${inicijali(ime)}/${String(sada.getHours()).padStart(2, "0")}:${String(sada.getMinutes()).padStart(2, "0")}`;

// Računi iz Konplasta za projekt (RN u napomeni), najnoviji prvi; "odgovara" = isti iznos (±5 centi) kao što ERP očekuje.
export function konplastZaProjekt(konplast, projekt, iznos) {
  const kod = rnKod(projekt?.sifra);
  return (konplast || []).filter((r) => (r.rn || []).includes(kod))
    .map((r) => ({ ...r, odgovara: iznos !== undefined && Math.abs(broj(r.neto) - broj(iznos)) < 0.05 }))
    .sort((a, b) => String(b.datum).localeCompare(String(a.datum)) || String(b.broj).localeCompare(String(a.broj), undefined, { numeric: true }));
}
// Prijedlog računa: najnoviji račun projekta s istim iznosom koji još nema Rechnung.
export function predloziKonplast(konplast, projekt, iznos, racuniIzvoza) {
  const zauzeti = new Set((racuniIzvoza || []).map((r) => r.broj));
  return konplastZaProjekt(konplast, projekt, iznos).find((r) => r.odgovara && !zauzeti.has(r.broj)) || null;
}

// Što čeka Rechnung i što je izrađeno. Obračun: listovi "Potvrđeno" (čekaju) — za fakturirani list s Rechnungom vidi racuniIzvoza.
// Podloge: inozemni kupac, bez Rechnunga, od IZVOZ_POCETAK (ili sve, sStarijima).
export function kandidati({ obracuni, projekti, kupci, podloge, narudzbe, racuniIzvoza, sStarijima = false }) {
  const projektPoId = new Map((projekti || []).map((p) => [p.id, p]));
  const kupacPoId = new Map((kupci || []).map((k) => [k.id, k]));
  const imaRechnung = new Set((racuniIzvoza || []).map((r) => `${r.vrsta}:${r.izvorId}`));
  const out = [];
  (obracuni || []).forEach((o) => {
    const projekt = projektPoId.get(o.projektId);
    if (!projekt || !o.podaci) return;
    sortiraniListovi(o.podaci).filter((l) => l.status === "potvrdjeno").forEach((l) => {
      const iz = izracunLista(o.podaci, l);
      out.push({ kljuc: `obracun:${l.id}`, vrsta: "obracun", projekt, kupac: kupacPoId.get(projekt.kupacId) || null, obracun: o, list: l, iznos: iz.iznos, datum: l.datum || "",
        opis: `${l.konacni ? "Schlussrechnung" : `${brojAbschlaga(o.podaci, l)}. Abschlagsrechnung`} — Abrechnung ${rimski(l.rb)}` });
    });
  });
  (podloge || []).forEach((pd) => {
    if (imaRechnung.has(`podloga:${pd.id}`)) return;
    if (!sStarijima && String(pd.datum || "") < IZVOZ_POCETAK) return;
    const projekt = projektPoId.get(pd.projektId);
    if (!projekt) return;
    const kupacId = (narudzbe || []).find((n) => n.id === pd.narudzbaId)?.kupacId || projekt.kupacId;
    const kupac = kupacPoId.get(kupacId) || null;
    if (!jeInozemniKupac(kupac)) return;
    out.push({ kljuc: `podloga:${pd.id}`, vrsta: "podloga", projekt, kupac, podloga: pd, iznos: r2(pd.zaPlatiti ?? pd.zbroj), datum: pd.datum || "", opis: `Podloga ${pd.broj || ""}`.trim() });
  });
  return out.sort((a, b) => String(b.datum).localeCompare(String(a.datum)));
}

// Redni broj Abschlaga: fakturirani listovi prije ovoga + 1 (avansi se ne broje — kao u Konplastu i mostu).
export const brojAbschlaga = (obracun, list) => sortiraniListovi(obracun).filter((l) => l.status === "fakturirano" && broj(l.rb) < broj(list?.rb)).length + 1;

// Otpremnice koje se nude uz Rechnung (kupcu, ne kooperantu). Obračun: otpremnice projekta od datuma prethodnog lista (isključivo) do datuma
// ovog lista (uključivo), koje nisu već bile uz neki Rechnung; podloga: njezine otpremnice.
export function predlozeneOtpremnice({ vrsta, projekt, obracun, list, podloga, otpremnice, racuniIzvoza }) {
  const kupcu = (otpremnice || []).filter((o) => o.projektId === projekt?.id && o.vrsta !== "kooperant");
  if (vrsta === "podloga") return kupcu.filter((o) => (podloga?.otpremniceIds || []).includes(o.id)).map((o) => o.id);
  const vec = new Set((racuniIzvoza || []).filter((r) => r.projektId === projekt?.id).flatMap((r) => (r.podaci?.dokumenti || []).map((d) => d.oznaka)));
  const prev = obracun && list ? prethodniList(obracun, list) : null;
  const od = prev?.datum || "", doD = list?.datum || "9999-12-31";
  return kupcu.filter((o) => String(o.datum || "") > od && String(o.datum || "") <= doD && !vec.has(oznakaDokumenta(o.broj))).map((o) => o.id);
}

// Dokumenti (redom po datumu: CMR pa njegove otpremnice) i podaci o isporuci za odabrane otpremnice.
// tezina(o) → kg otpremnice (iz App.jsx), kad CMR nema bruto težinu.
export function isporukaRechnunga({ odabrane, otpremnice, cmr, dobavljaci, projekt, tezina = () => 0 }) {
  const sve = (otpremnice || []).filter((o) => (odabrane || []).includes(o.id)).sort((a, b) => String(a.datum).localeCompare(String(b.datum)) || String(a.broj).localeCompare(String(b.broj), undefined, { numeric: true }));
  const cmrZa = (o) => (cmr || []).find((c) => (c.otpremniceIds || []).includes(o.id)) || null;
  const dokumenti = [], cmrovi = [];
  sve.forEach((o) => {
    const c = cmrZa(o);
    if (c && !cmrovi.includes(c)) { cmrovi.push(c); dokumenti.push({ vrsta: "CMR", broj: c.broj, oznaka: oznakaDokumenta(c.broj), datum: c.datum || o.datum }); }
    dokumenti.push({ vrsta: "OTP", broj: o.broj, oznaka: oznakaDokumenta(o.broj), datum: o.datum });
  });
  const prijevoznik = (c) => (dobavljaci || []).find((d) => d.id === c.prijevoznikId)?.naziv || String(c.prijevoznikTekst || "").split("\n")[0].trim();
  const kg = cmrovi.length && cmrovi.every((c) => broj(String(c.brutoTezina).replace(",", ".")) > 0)
    ? cmrovi.reduce((a, c) => a + broj(String(c.brutoTezina).replace(",", ".")), 0)
    : sve.reduce((a, o) => a + broj(tezina(o)), 0);
  const jedinstveni = (niz) => niz.filter((x, i) => x && niz.indexOf(x) === i);
  const zadnjaLinija = String(projekt?.mjestoIsporuke || "").split("\n").map((l) => l.trim()).filter(Boolean).pop() || "";
  return {
    dokumenti,
    lieferparitaet: cmrovi[0]?.uvjetIsporuke || (zadnjaLinija ? `DAP: ${zadnjaLinija}` : ""),
    brutto: kg > 0 ? `${Math.round(kg).toLocaleString("de-DE")} kg` : "",
    lkw: jedinstveni(cmrovi.map((c) => String(c.registracija || "").trim())).join(", "),
    fahrer: jedinstveni(cmrovi.map(prijevoznik)).join(", "),
    lieferdaten: jedinstveni(sve.map((o) => datumDe(o.datum))).join(", "),
    lieferdatum: sve.length ? sve[sve.length - 1].datum : "",
  };
}

// Zadnji izrađeni Rechnung projekta (za zadani porez i opis stavke).
export const zadnjiRechnungProjekta = (racuniIzvoza, projektId) => (racuniIzvoza || []).filter((r) => r.projektId === projektId).sort((a, b) => String(b.kreirano).localeCompare(String(a.kreirano)))[0] || null;
