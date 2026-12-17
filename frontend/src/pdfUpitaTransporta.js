// Upit za transport kao PDF datoteka (vektorski tekst) za privitak e-pošte prijevoznicima i za mapu Upiti\Upiti za transport na Z:.
// Sadržaj je isti kao "Pregled za ispis — Upit za transport" u aplikaciji (TransportPrintModal) — oba koriste odjeljciTransporta.
import { ucitajPdfMake } from "./pdfNabave.js";

// Težina s jedinicom: "2400" → "2400 kg"; ako je jedinica već upisana ("200kg", "2,4 t"), ostaje kako je upisano.
const sJedinicom = (tezina) => { const s = String(tezina || "").trim(); return !s ? "" : /[a-zščćžđ]\s*$/i.test(s) ? s : `${s} kg`; };

// Čista funkcija: redovi upita/narudžbe za transport po odjeljcima, samo popunjena polja. redovi = [[naziv, vrijednost]].
export function odjeljciTransporta(d, fmtDatum) {
  const r = (naziv, v) => (v ? [[naziv, String(v)]] : []);
  return {
    utovar: [
      ...r("Tvrtka utovara", d.utovarTvrtka), ...r("Adresa utovara", d.utovarAdresa),
      ...r("Datum utovara", d.utovarDatum ? fmtDatum(d.utovarDatum) : ""), ...r("Vrijeme utovara", d.utovarVrijeme),
      ...r("Teret", d.teret), ...r("Težina", sJedinicom(d.tezina)),
      ...r(d.prostorVrsta === "palete" ? "Veličina paleta i količina" : "Potreban utovarni prostor", d.prostor),
    ],
    istovar: [
      ...r("Tvrtka istovara", d.istovarTvrtka), ...r("Mjesto istovara", d.istovarMjesto),
      ...r("Datum istovara", d.istovarDatum ? fmtDatum(d.istovarDatum) : ""), ...r("Vrijeme istovara", d.istovarVrijeme),
    ],
    kontakt: [...r("Osoba", d.kontaktOsoba), ...r("E-mail", d.kontaktEmail), ...r("Kontakt", d.kontaktTelefon)],
    posebni: [d.rampa ? "Istovarna rampa" : "", d.megaSleper ? "Mega šleper" : ""].filter(Boolean),
  };
}

// Kratki sažetak za tekst e-pošte (PDF je u privitku): utovar i istovar u jednom retku, samo ono što je upisano.
export function sazetakUpitaTransporta(d, fmtDatum) {
  const zadnje = (t) => String(t || "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean).slice(-1)[0] || "";
  const red = (naziv, mjesto, datum) => { const dijelovi = [mjesto, datum ? fmtDatum(datum) : ""].filter(Boolean); return dijelovi.length ? `${naziv}: ${dijelovi.join(", ")}` : ""; };
  return [red("Utovar", zadnje(d.utovarAdresa) || d.utovarTvrtka, d.utovarDatum), red("Istovar", zadnje(d.istovarMjesto) || d.istovarTvrtka, d.istovarDatum), d.teret ? `Teret: ${d.teret}${sJedinicom(d.tezina) ? ` (${sJedinicom(d.tezina)})` : ""}` : ""].filter(Boolean);
}

const popis = (redovi) => ({ ul: redovi.map(([naziv, v]) => ({ text: [`${naziv}: `, { text: v, bold: true }] })), margin: [0, 0, 0, 10] });

// Čista funkcija: definicija dokumenta za pdfmake (testira se bez preglednika). d = zapis upita za transport, ili narudžbe za transport uz
// tip "Narudžba" (prijevoznik, dogovorena cijena i drugi tekst — isto kao "Pregled za ispis — Narudžba za transport").
export function definicijaPdfUpitaTransporta({ d, tvrtka, izradioIme = "", fmtDatum, tip = "Upit", prijevoznikIme = "", fmtIznos = (v) => `${v} €` }) {
  const t = tvrtka || {};
  const jeNarudzba = tip === "Narudžba";
  const naslov = jeNarudzba ? "NARUDŽBA ZA TRANSPORT" : "UPIT ZA TRANSPORT";
  const siva = "#555";
  const o = odjeljciTransporta(d, fmtDatum);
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
  const odjeljak = (naslov, redovi) => (redovi.length ? [{ text: naslov, bold: true, margin: [0, 0, 0, 3] }, popis(redovi)] : []);
  return {
    pageSize: "A4",
    pageMargins: [36, 36, 36, 62],
    defaultStyle: { font: "Roboto", fontSize: 10, color: "#111" },
    info: { title: `${naslov} ${d.broj}`, author: t.naziv || "" },
    footer: podnozje,
    content: [
      {
        columns: [
          { width: "*", stack: [{ text: naslov, bold: true, fontSize: 14 }, ...(jeNarudzba && prijevoznikIme ? [{ text: [`Prijevoznik: `, { text: prijevoznikIme, bold: true }], fontSize: 10.5, margin: [0, 6, 0, 0] }] : [])] },
          {
            width: 230, alignment: "right", fontSize: 8.5, lineHeight: 1.3,
            stack: [{ text: t.naziv || "", bold: true, fontSize: 11 }, { text: t.djelatnost || "", color: siva, fontSize: 8, margin: [0, 0, 0, 3] }, t.adresa || "", t.telefon || "", t.email || "", t.web || ""].filter((x) => x !== ""),
          },
        ],
        margin: [0, 0, 0, 14],
      },
      {
        table: { body: [["Datum:", fmtDatum(d.datum)], ["Izradio:", izradioIme], [jeNarudzba ? "Narudžba broj:" : "Upit broj:", String(d.broj || "")]].map(([a, b]) => [{ text: a, color: siva }, { text: b || "", bold: true }]) },
        layout: "noBorders", margin: [0, 0, 0, 14],
      },
      { text: "Poštovani," },
      { text: jeNarudzba ? "Temeljem Vaše ponude naručujemo sljedeći transport:" : "Molim ponudu za sljedeći transport:", margin: [0, 6, 0, 10] },
      ...odjeljak("Utovar:", o.utovar),
      ...odjeljak("Istovar:", o.istovar),
      ...odjeljak("Kontakt na gradilištu:", o.kontakt),
      ...(o.posebni.length ? [{ text: "Posebni zahtjevi:", bold: true, margin: [0, 0, 0, 3] }, { ul: o.posebni, margin: [0, 0, 0, 10] }] : []),
      ...(String(d.napomena || "").trim() ? [{ text: [{ text: "Napomena: ", bold: true }, String(d.napomena).trim()], margin: [0, 0, 0, 10] }] : []),
      ...(jeNarudzba && Number(d.cijena) > 0 ? [{ text: ["Dogovorena cijena transporta: ", { text: fmtIznos(Number(d.cijena)), bold: true }, d.napomenaPonude ? ` (${d.napomenaPonude})` : ""], margin: [0, 0, 0, 10] }] : []),
      {
        unbreakable: true, margin: [0, 6, 0, 0],
        stack: [
          jeNarudzba ? "Molimo Vas da nam potvrdite narudžbu i izvijestite nas o vozilu i vozaču." : "Molimo Vas da nam pošaljete ponudu s cijenom.",
          "Za eventualne potrebne informacije stojimo Vam na raspolaganju!",
          { text: "S poštovanjem,", margin: [0, 8, 0, 0] },
          { text: t.naziv || "", bold: true, margin: [0, 6, 0, 0] },
          izradioIme || "",
        ],
      },
    ],
  };
}

export async function napraviPdfUpitaTransporta(podaci) {
  const pdfMake = await ucitajPdfMake();
  const buffer = await pdfMake.createPdf(definicijaPdfUpitaTransporta(podaci)).getBuffer();
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}
