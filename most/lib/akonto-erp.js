// A-Konto Rechnung (avansni račun N/1/3) iz podataka ERP-a — varijanta B (od 16.12.2026.): XRechnung (386) se radi odmah, bez čekanja da
// kolegica upiše račun u Konplast. Podatke (avans, kupac, tvrtka, IBAN) priprema backend/akonto.js → racunErpAvansa i šalje ih uz obračun
// (GET /api/most/obracun/racun → racunErp); ovdje se od njih slaže isti oblik računa koji inače daje procitajKonplast (pretvori.js), pa izrada
// XRechnunga, provjera i spremanje ostaju isti. Kad je račun već u Konplastu (IP), poruke javljaju slaže li se s ERP-om.
import { Greska } from "./pretvori.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const iznosHr = (n) => `${(Number(n) || 0).toLocaleString("hr-HR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const datumHr = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}.` : String(d || ""));
const pdv = (s) => String(s || "").replace(/[\s.-]+/g, "").toUpperCase().replace(/^HR(?=[A-Z]{2}[0-9A-Z])/, "");

export function racunIzErpa(e) {
  if (!e?.broj) throw new Greska("ERP nije poslao broj avansnog računa.");
  if (Array.isArray(e.nedostaje) && e.nedostaje.length) throw new Greska(`A-Konto ${e.broj}: za XRechnung u ERP-u nedostaje — ${e.nedostaje.join("; ")}. Dopunite pa ponovno pokrenite XRechnung.`);
  const iznos = r2(e.iznos);
  if (!(iznos > 0)) throw new Greska(`A-Konto ${e.broj}: iznos avansa je 0.`);
  const k = e.kupac || {}, t = e.prodavatelj || {};
  return {
    broj: String(e.broj), datum: String(e.datum || ""), vrijeme: String(e.vrijeme || ""), dospijece: String(e.dospijece || e.datum || ""), tip: "386",
    napomena: [e.bv ? `BV: ${e.bv}` : "", e.sifra ? `Projekt: ${e.sifra}` : "", e.napomena || ""].filter(Boolean).join("\n"),
    valuta: "EUR", isporuka: "", imaPopustNaRacunu: false, unaprijedPlaceno: 0, zaPlatitiKonplast: null,
    prodavatelj: { naziv: t.naziv || "", ulica: t.ulica || "", grad: t.grad || "", posta: t.posta || "", drzava: t.drzava || "HR", pdvId: t.pdvId || "", oib: t.oib || "", email: t.email || "", kontakt: t.kontakt || t.naziv || "" },
    kupac: { naziv: k.naziv || "", ulica: k.ulica || "", grad: k.grad || "", posta: k.posta || "", drzava: k.drzava || "", pdvKandidati: [k.pdv].filter(Boolean) },
    iban: String(e.iban || ""),
    linije: [{ id: "1", kolicina: 1, jedinica: "C62", iznos, naziv: e.opis || "Vorauszahlung", opis: "", cijena: iznos, osnovnaKolicina: 1, porez: "K", postotak: 0, imaPopust: false }],
    pdfPrilog: null,
  };
}

// ERP-ov račun (racunIzErpa) naspram Konplastovog IP-a s istim brojem (procitajKonplast) ili null (još nije upisan). Vraća poruke za rezultat.
export function usporediSKonplastom(racun, ip) {
  if (!ip) return [`Konplast: avansni račun ${racun.broj} još nije upisan — kolegica ga upisuje s istim brojem, iznosom i datumom; ERP ga uspoređuje kad se pojavi (Obračun projekta, Fakture-IZVOZ).`];
  const razlike = [];
  const iznosErp = r2(racun.linije.reduce((a, l) => a + l.iznos, 0)), iznosK = r2((ip.linije || []).reduce((a, l) => a + (Number(l.iznos) || 0), 0));
  if (Math.abs(iznosErp - iznosK) > 0.01) razlike.push(`iznos ERP ${iznosHr(iznosErp)}, Konplast ${iznosHr(iznosK)}`);
  if (ip.datum && ip.datum !== racun.datum) razlike.push(`datum ERP ${datumHr(racun.datum)}, Konplast ${datumHr(ip.datum)}`);
  const pdvErp = pdv(racun.kupac.pdvKandidati[0]);
  const pdvK = (ip.kupac?.pdvKandidati || []).map(pdv).filter(Boolean);
  if (pdvErp && pdvK.length && !pdvK.includes(pdvErp)) razlike.push(`kupac ERP ${racun.kupac.naziv} (${pdvErp}), Konplast ${ip.kupac?.naziv || "?"} (${pdvK[0]})`);
  return razlike.length
    ? [`UPOZORENJE: avansni račun ${racun.broj} u Konplastu razlikuje se od ERP-a — ${razlike.join("; ")}. XRechnung je napravljen iz ERP-a; uskladite Konplast ili avans u ERP-u.`]
    : [`Konplast: avansni račun ${racun.broj} je upisan i slaže se s ERP-om (iznos, datum, kupac).`];
}
