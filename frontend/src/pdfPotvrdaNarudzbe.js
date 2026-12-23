// PDF potvrde narudžbe (Auftragsbestätigung, AB) — isti sadržaj i raspored kao ispis u aplikaciji (PotvrdaNarudzbeModal): logo, kupac s adresom,
// podaci tvrtke desno, naslov s brojem, Zu Hd. / BV / Bestell-Nummer / Lieferanschrift i datum, pozdrav, tablica stavki (Pos, Bezeichnung, Menge,
// EP, GP), Gesamtsumme, voditelj projekta, Anmerkungen, potpis i podnožje s podacima tvrtke na svakoj stranici.
// Služi za spremanje u mapu Potvrda narudžbe na Z: (dokumentiZ.js). Podaci se pripremaju u podaciPotvrdeNarudzbe (čista funkcija, testirana).
import { ucitajPdfMake } from "./pdfNabave.js";

const ZAGLAVLJE_POZADINA = "#f0f0f0";
const PLAVA_POVEZNICA = "#1F4E9A";
const SIVA = "#555";
// px iz ispisa (CSS) → pt u PDF-u
const pt = (px) => Math.round(px * 0.75 * 100) / 100;

const tekstRetka = (v) => String(v ?? "").trim();
// Datum "2026-12-17" → "17.12.2026" (kao na ispisu: bez točke na kraju).
const datumTocke = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}.${m[2]}.${m[1]}` : "—"; };

// Nachlass (popust) upisan na potvrdi (potvrda.nachlass, postotak 0–100; neispravno = bez popusta). Iznos popusta zaokružen na cent,
// kao u narudžbi kupca (npr. 2,00 % od 123.456,78 = 2.469,14). Vraća { postotak, prije, iznos, nakon }.
export function nachlassPotvrde(ukupno, potvrda) {
  const prije = Number(ukupno) || 0;
  const n = Number(String(potvrda?.nachlass ?? "").replace(",", "."));
  const postotak = Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
  const iznos = Math.round(prije * postotak) / 100;
  return { postotak, prije, iznos, nakon: Math.round((prije - iznos) * 100) / 100 };
}
// Postotak za ispis: "2,00 %".
export const tekstNachlassa = (postotak) => `${Number(postotak || 0).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;

// Podaci za PDF iz narudžbe kupca i spremljene potvrde (narudzba.potvrda — s već razriješenim BV-om i Lieferanschriftom).
// fmtIznos = isti format iznosa kao ispis (fmtCurDec u aplikaciji). Stavke su žive iz narudžbe, kao na ispisu.
export function podaciPotvrdeNarudzbe({ narudzba, potvrda, kupac, tvrtka, zaposlenici = [], logo = "", fmtIznos = (n) => String(n) }) {
  const p = potvrda || {};
  const stavke = (narudzba?.stavke || []).map((st, i) => {
    const kolicina = Number(String(st.kolicina ?? "").replace(",", ".")) || 0;
    const cijena = Number(st.cijena) || 0;
    const jm = tekstRetka(st.jm);
    return {
      rb: i + 1, naziv: st.naziv || "", opis: tekstRetka(st.opis), iznos: kolicina * cijena,
      menge: `${kolicina.toLocaleString("de-DE")} ${jm}`.trim(), ep: `${fmtIznos(cijena)}${jm ? `/${jm}` : ""}`, gp: fmtIznos(kolicina * cijena),
    };
  });
  const nl = nachlassPotvrde(stavke.reduce((a, s) => a + s.iznos, 0), p);
  const kontakt = tekstRetka(p.kontakt);
  const prezime = kontakt.split(/\s+/).pop();
  const pozdrav = !kontakt ? "Sehr geehrte Damen und Herren," : p.titula === "frau" ? `Sehr geehrte Frau ${prezime},` : `Sehr geehrter Herr ${prezime},`;
  const osoba = (id) => (id ? (zaposlenici || []).find((z) => z.id === id) : null);
  const vod = osoba(p.voditeljId);
  const izr = osoba(p.izradioId);
  const voditelj = vod ? { ime: `${vod.ime || ""} ${vod.prezime || ""}`.trim(), telefon: tekstRetka(vod.telefon), email: tekstRetka(vod.email) } : null;
  const potpisnik = izr ? { ime: `${izr.ime || ""} ${izr.prezime || ""}`.trim(), telefon: tekstRetka(izr.telefon), email: tekstRetka(izr.email) } : null;
  return {
    broj: tekstRetka(p.broj), datumTekst: datumTocke(p.datum), logo: logo || "", tvrtka: tvrtka || {},
    kupacNaziv: kupac?.naziv || "—", kupacAdresa: String(kupac?.adresa || "").split(/\s*\|\s*|\n+/).filter(Boolean),
    kontakt2: tekstRetka(p.kontakt2), bv: tekstRetka(p.bv), projektNr: tekstRetka(p.projektNr), lieferanschrift: tekstRetka(p.lieferanschrift),
    pozdrav, stavke, ukupno: fmtIznos(nl.nakon),
    nachlass: nl.postotak > 0 ? { zwischensumme: fmtIznos(nl.prije), tekst: `abzgl. ${tekstNachlassa(nl.postotak)} Nachlass:`, iznos: `-${fmtIznos(nl.iznos)}` } : null,
    voditelj, projektnoVodstvo: !!(voditelj && (voditelj.telefon || voditelj.email)),
    napomene: tekstRetka(p.napomene), potpisnik, potpisnikJeVoditelj: !!(vod && izr && vod.id === izr.id),
  };
}

// E-adrese u tekstu kao poveznice mailto: (kao na ispisu — klik u PDF-u otvara e-poštu).
const sPoveznicama = (tekst) => String(tekst || "").split(/([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g).filter((d) => d !== "")
  .map((d) => (/^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(d) ? { text: d, link: `mailto:${d}`, color: PLAVA_POVEZNICA } : d));

export function definicijaPdfPotvrdeNarudzbe(d) {
  const t = d.tvrtka || {};
  const naslovStupca = (x, desno = false) => ({ text: x, bold: true, color: "#111", fillColor: ZAGLAVLJE_POZADINA, ...(desno ? { alignment: "right" } : {}) });
  const redovi = d.stavke.length
    ? d.stavke.map((s) => [
      `${s.rb}.`,
      { stack: [{ text: s.naziv }, ...(s.opis ? [{ text: s.opis, fontSize: pt(10), color: "#444", margin: [0, 1.5, 0, 0] }] : [])] },
      { text: s.menge, alignment: "right", noWrap: true },
      { text: s.ep, alignment: "right", noWrap: true },
      { text: s.gp, alignment: "right", noWrap: true },
    ])
    : [[{ text: "Narudžba nema stavki.", colSpan: 5, alignment: "center", color: "#777" }, "", "", "", ""]];
  const podnozje = () => ({
    margin: [36, 0, 36, 16],
    stack: [
      { canvas: [{ type: "line", x1: 0, y1: 0, x2: 523, y2: 0, lineWidth: 0.6, lineColor: "#999" }] },
      {
        margin: [0, 4, 0, 0], fontSize: 7, color: "#333", lineHeight: 1.25,
        text: [
          { text: "OIB: ", bold: true }, `${t.oib || ""} | `, { text: "MB: ", bold: true }, `${t.mb || ""} | `, { text: "VAT-ID: ", bold: true }, `${t.vatId || ""} | `, { text: "Žiro račun: ", bold: true }, `${t.ziroRacun || ""}\n`,
          { text: "IBAN: ", bold: true }, `${t.iban || ""} | `, { text: "SWIFT: ", bold: true }, `${t.swift || ""} | Poduzeće je upisano na ${t.sud || ""}, `, { text: "MBS: ", bold: true }, `${t.mbs || ""} | `, { text: "Temeljni kapital: ", bold: true }, `${t.temeljniKapital || ""} | `, { text: "Uprava: ", bold: true }, `${t.uprava || ""}`,
        ],
      },
    ],
  });
  const desniStupac = [
    ...(t.djelatnost ? [{ text: t.djelatnost, fontSize: pt(9), color: SIVA, margin: [0, 0, 0, pt(6)] }] : []),
    { text: t.naziv || "", bold: true },
    ...(t.adresa ? [{ text: t.adresa }] : []),
    ...(t.telefon ? [{ text: `Tel. ${t.telefon}` }] : []),
    ...(t.faks ? [{ text: `Fax ${t.faks}` }] : []),
    ...(t.email ? [{ text: sPoveznicama(t.email) }] : []),
    ...(t.podruznica ? [{ text: sPoveznicama(t.podruznica), margin: [0, pt(10), 0, 0] }] : []),
    ...(t.web ? [{ text: t.web, margin: [0, pt(6), 0, 0] }] : []),
  ];
  const blokLijevo = [
    ...(d.kontakt2 ? [{ text: `Zu Hd. ${d.kontakt2}`, bold: true }] : []),
    ...(d.bv ? [{ text: `BV: ${d.bv}` }] : []),
    ...(d.projektNr ? [{ text: `Bestell-Nummer: ${d.projektNr}` }] : []),
    ...(d.lieferanschrift ? [{ text: `Lieferanschrift: ${d.lieferanschrift}` }] : []),
  ];
  const v = d.voditelj;
  const s = d.potpisnik;
  return {
    pageSize: "A4",
    pageMargins: [36, 32, 36, 62],
    defaultStyle: { font: "Roboto", fontSize: pt(11), color: "#111" },
    info: { title: `Auftragsbestätigung_ ${d.broj}`, author: t.naziv || "" },
    footer: podnozje,
    content: [
      {
        columnGap: 18,
        columns: [
          {
            width: "*",
            stack: [
              ...(d.logo ? [{ image: d.logo, width: pt(190), margin: [0, 0, 0, pt(28)] }] : [{ text: t.naziv || "", bold: true, fontSize: 14, margin: [0, 0, 0, pt(28)] }]),
              { text: d.kupacNaziv, bold: true, fontSize: pt(15) },
              ...d.kupacAdresa.map((r) => ({ text: r, fontSize: pt(14) })),
            ],
          },
          { width: pt(210), fontSize: pt(9.5), lineHeight: 1.3, stack: desniStupac },
        ],
        margin: [0, 0, 0, pt(18)],
      },
      { text: `AUFTRAGSBESTÄTIGUNG: ${d.broj}`, bold: true, fontSize: pt(17), margin: [0, 0, 0, pt(10)] },
      {
        columnGap: 15,
        columns: [
          { width: "*", lineHeight: 1.4, stack: blokLijevo.length ? blokLijevo : [{ text: "" }] },
          { width: "auto", text: `Datum: ${d.datumTekst}` },
        ],
        margin: [0, 0, 0, pt(16)],
      },
      { text: d.pozdrav, margin: [0, 0, 0, pt(6)] },
      { text: "vielen Dank für Ihre Bestellung. Gemäß unserem Angebot erbringen wir folgende Leistungen:", margin: [0, 0, 0, pt(14)] },
      {
        table: {
          headerRows: 1, widths: [pt(38), "*", pt(80), pt(100), pt(100)],
          body: [[naslovStupca("Pos"), naslovStupca("Bezeichnung / Werkstoff / Norm"), naslovStupca("Menge", true), naslovStupca("EP", true), naslovStupca("GP", true)], ...redovi],
        },
        layout: { hLineWidth: () => 0.75, vLineWidth: () => 0.75, hLineColor: () => "#333", vLineColor: () => "#333", paddingLeft: () => pt(7), paddingRight: () => pt(7), paddingTop: () => pt(5), paddingBottom: () => pt(5) },
        fontSize: pt(11.5), margin: [0, 0, 0, pt(6)],
      },
      ...(d.nachlass ? [
        { columnGap: pt(24), columns: [{ width: "*", text: "" }, { width: "auto", text: "Zwischensumme:" }, { width: pt(100), text: d.nachlass.zwischensumme, alignment: "right" }], fontSize: pt(11.5), margin: [0, 0, 0, 2] },
        { columnGap: pt(24), columns: [{ width: "*", text: "" }, { width: "auto", text: d.nachlass.tekst }, { width: pt(100), text: d.nachlass.iznos, alignment: "right" }], fontSize: pt(11.5), margin: [0, 0, 0, pt(4)] },
      ] : []),
      {
        columnGap: pt(24),
        columns: [{ width: "*", text: "" }, { width: "auto", text: "Gesamtsumme:" }, { width: pt(100), text: d.ukupno, alignment: "right" }],
        bold: true, fontSize: pt(12), margin: [0, 0, 0, 2],
      },
      { text: "Preisstellung exkl. MwSt.", alignment: "right", fontSize: pt(9.5), color: SIVA, margin: [0, 0, 0, pt(14)] },
      ...(v ? [{
        text: [
          { text: "Ihr Ansprechpartner bei ECON: ", bold: true }, { text: v.ime, bold: true },
          ...(v.telefon ? [` · Mobil: ${v.telefon}`] : []),
          ...(v.email ? [" · E-Mail: ", { text: v.email, link: `mailto:${v.email}`, color: PLAVA_POVEZNICA }] : []),
        ],
        margin: [0, 0, 0, pt(16)],
      }] : []),
      ...(d.napomene ? [{
        stack: [{ text: "ANMERKUNGEN:", bold: true, margin: [0, 0, 0, pt(6)] }, { text: d.napomene, lineHeight: 1.4, margin: [pt(24), 0, 0, 0] }],
        margin: [0, 0, 0, pt(20)],
      }] : []),
      ...(d.projektnoVodstvo ? [{ text: "Für Rückfragen zu diesem Auftrag steht Ihnen unsere Projektleitung direkt zur Verfügung.", margin: [0, 0, 0, pt(16)] }] : []),
      {
        unbreakable: true, lineHeight: 1.3,
        stack: [
          { text: "Mit freundlichen Grüßen" },
          { text: t.naziv || "", bold: true, margin: [0, pt(10), 0, 0] },
          ...(s ? [
            { text: s.ime },
            // Potpisnik je ujedno voditelj: kontakti su već u retku "Ihr Ansprechpartner bei ECON" — ne ponavljaju se.
            ...(!d.potpisnikJeVoditelj && s.telefon ? [{ text: `Mobil: ${s.telefon}`, fontSize: pt(10) }] : []),
            ...(!d.potpisnikJeVoditelj && s.email ? [{ text: ["e-Mail: ", { text: s.email, link: `mailto:${s.email}`, color: PLAVA_POVEZNICA }], fontSize: pt(10) }] : []),
          ] : []),
        ],
      },
    ],
  };
}

export async function napraviPdfPotvrdeNarudzbe(podaci) {
  const pdfMake = await ucitajPdfMake();
  const buffer = await pdfMake.createPdf(definicijaPdfPotvrdeNarudzbe(podaci)).getBuffer();
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}
