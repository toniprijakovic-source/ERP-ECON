// PDF "A-Konto Rechnung" (avansni račun za njemačke kupce) — isti izgled kao dosadašnji dokument (npr. A-Konto Rechnung Nr. 6/1/3, RN 170-288):
// adresa kupca u okviru, podaci tvrtke desno uz logotip, broj računa iz Konplasta (avansni račun IP), BV / Auftragsnummer / Gewerk iz zaglavlja
// obračuna, jedna stavka "… - Vorauszahlung" (Menge = postotak, E-Preis = ugovorena vrijednost, Gesamt = avans), Summe 1, Bis jetzt fakturiert,
// Summe 2, USt 0 (oslobođeno, isporuka u EU), Gesamt zu zahlen, napomena o oslobođenju i pravni podaci tvrtke u podnožju.
// Korekcija 16.12.2026. (kao avansni račun u Konplastu): "Datum und Uhrzeit" (datum i vrijeme izdavanja), bez Lieferdatuma, Zahlungsziel = datum
// izdavanja (kao DueDate u Konplastu → isti u XRechnungu). Dorada 16.12.: ispod iznosa uputa za uplatu (IBAN/SWIFT), pa nakon dva prazna retka tekst
// oslobođenja PDV-a — jedno ispod drugog, ista veličina slova kao ostatak računa.
// Podatke priprema App.jsx (obracunSituacija.js → noviAvans, prijasnjiAvansi); ovdje je samo izgled.
import { ucitajPdfMake } from "./pdfNabave.js";
import { zaglavljeSProjektom, jeRedakAuftraga } from "./obracunSituacija.js";

const de = (n) => (Number(n) || 0).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const datumDe = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}.` : "");
const vrijemeOk = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ""));
const postotakDe = (p) => `${(Math.round((Number(p) || 0) * 100) / 100).toLocaleString("de-DE")}%`;

export const TEKST_OSLOBODJENJA = [
  "-Artikel: 1– Oslobođeno PDV-a temeljem članka 41.stavak 1.točka Zakona o PDV-u;",
  "Steuerfreie innergemeinschaftliche Lieferung;",
  "The value added tax not calculated in accordance with ART.41.,Par.1,item of a VAT",
];

// Naziv datoteke: "RN 170-288 A-Konto Rechnung 6-1-3.pdf"
export const nazivPdfAkonto = (avans, projekt) => `${projekt?.sifra ? `${projekt.sifra} ` : ""}A-Konto Rechnung ${String(avans?.racunBroj || "Entwurf").replace(/\//g, "-")}.pdf`;

// podaci = { avans: { racunBroj, datum, vrijeme ("HH:MM"), zahlungsziel (prazno = datum izdavanja), opis, osnovica, postotak, iznos }, bisJetzt, kupac: { naziv, adresa, oib }, zaglavlje: [{ oznaka, tekst }],
//            projekt: { sifra }, tvrtka (postavkeTvrtke), logo (data URL ili ""), izradio }
export function definicijaPdfAkonto(podaci) {
  const t = podaci.tvrtka || {};
  const a = podaci.avans || {};
  const k = podaci.kupac || {};
  const bisJetzt = Number(podaci.bisJetzt) || 0;
  const summe1 = Number(a.iznos) || 0;
  const summe2 = Math.round((summe1 - bisJetzt) * 100) / 100;
  const nacrt = !String(a.racunBroj || "").trim();
  const adresaTvrtke = String(t.adresa || "").split(/\n|,\s*(?=\d{5})/).map((x) => x.trim()).filter(Boolean);
  // BV i Gewerk iz projekta (Osnovni podaci) ako su upisani; broj narudžbe kupca ispisuje se kao "KST:" (korisnik 16.12.2026.).
  const zaglavlje = zaglavljeSProjektom(podaci.zaglavlje, podaci.projekt).filter((z) => z.tekst && /bv|bauvorhaben|auftrag|bestell|gewerk|kst/i.test(z.oznaka || ""))
    .map((z) => (jeRedakAuftraga(z) ? { ...z, oznaka: "KST:" } : z));
  const red = (oznaka, vrijednost, jako) => [{ text: oznaka, alignment: "right", italics: true, bold: jako }, { text: vrijednost, alignment: "right", italics: true, bold: jako }];
  return {
    pageSize: "A4",
    pageMargins: [48, 40, 48, 80],
    defaultStyle: { font: "Roboto", fontSize: 9.5, color: "#000" },
    info: { title: `A-Konto Rechnung ${a.racunBroj || "Entwurf"}${podaci.projekt?.sifra ? ` ${podaci.projekt.sifra}` : ""}`, author: t.naziv || "" },
    ...(nacrt ? { watermark: { text: "ENTWURF", color: "#C8C8C8", opacity: 0.35, bold: true } } : {}),
    footer: (stranica, ukupno) => ({
      margin: [48, 6, 48, 0], fontSize: 6.8, color: "#333",
      stack: [
        { columns: [{ text: podaci.izradio ? `Durch: ${podaci.izradio}` : "", fontSize: 9 }, { text: t.uprava ? `Direktor: ${t.uprava}` : "", fontSize: 9, alignment: "right" }] },
        { canvas: [{ type: "line", x1: 0, y1: 3, x2: 499, y2: 3, lineWidth: 0.6 }], margin: [0, 0, 0, 3] },
        { columns: [
          { width: "*", text: [
            `OIB: ${t.oib || ""} | MB: ${t.mb || ""} | VAT-ID: ${t.vatId || ""}\n`,
            `IBAN: ${t.iban || ""} | SWIFT: ${t.swift || ""}\n`,
            `Gerichtsstand: ${t.sud || ""} | MBS: ${t.mbs || ""}${t.temeljniKapital ? ` | Grundkapital: ${t.temeljniKapital}` : ""}${t.uprava ? ` | Geschäftsführung: ${t.uprava}` : ""}`,
          ] },
          { width: 70, text: `Seite: ${stranica} of ${ukupno}`, alignment: "right", bold: true },
        ] },
      ],
    }),
    content: [
      {
        columns: [
          {
            width: "*",
            stack: [
              { text: `${t.naziv || "ECON d.o.o."} | ${adresaTvrtke.join(" | ")} | HR`, fontSize: 7.5, margin: [0, 34, 0, 6] },
              {
                table: { widths: [230], body: [[{ stack: [k.naziv || "", ...String(k.adresa || "").split(/\n/).map((x) => x.trim()).filter(Boolean)].map((x) => ({ text: x, fontSize: 12 })), margin: [8, 8, 8, 14] }]] },
                layout: { hLineWidth: () => 0.8, vLineWidth: () => 0.8, hLineColor: () => "#555", vLineColor: () => "#555" },
              },
              ...(k.oib ? [{ text: `USt-IdNr.: ${k.oib}`, fontSize: 8.5, margin: [0, 10, 0, 0] }] : []),
            ],
          },
          {
            width: 190,
            stack: [
              ...(podaci.logo ? [{ image: podaci.logo, width: 170, alignment: "right", margin: [0, 0, 0, 4] }] : []),
              { text: t.naziv || "ECON d.o.o.", bold: true, italics: true, fontSize: 9 },
              ...adresaTvrtke.map((x) => ({ text: x, italics: true, fontSize: 8 })),
              ...(t.telefon ? [{ text: `Telefon: ${t.telefon}`, italics: true, fontSize: 8 }] : []),
              ...(t.faks ? [{ text: `Telefax: ${t.faks}`, italics: true, fontSize: 8 }] : []),
              ...(t.email ? [{ text: `e-mail: ${t.email}`, italics: true, fontSize: 8 }] : []),
              ...(t.iban ? [{ text: `IBAN: ${t.iban}`, italics: true, bold: true, fontSize: 8 }] : []),
              ...(t.swift ? [{ text: `SWIFT: ${t.swift}`, italics: true, bold: true, fontSize: 8 }] : []),
            ],
          },
        ],
      },
      {
        margin: [0, 22, 0, 0],
        columns: [
          { width: "*", text: [{ text: "A-Konto Rechnung Nr.:  ", fontSize: 13 }, { text: a.racunBroj || "— (Entwurf)", fontSize: 13, bold: true }], margin: [0, 26, 0, 0] },
          {
            width: 190,
            table: { widths: [92, "*"], body: [["Datum und Uhrzeit:", `${datumDe(a.datum)}${vrijemeOk(a.vrijeme) ? ` ${a.vrijeme}` : ""}`], ["Zahlungsziel:", datumDe(a.zahlungsziel || a.datum)], ["Erstellt:", podaci.izradio || ""]] },
            layout: "noBorders",
          },
        ],
      },
      ...(zaglavlje.length ? [{ margin: [0, 10, 0, 0], stack: zaglavlje.map((z) => ({ text: [{ text: `${String(z.oznaka).replace(/:?\s*$/, ":")} `, bold: true }, z.tekst], fontSize: 9.5 })) }] : []),
      ...(podaci.projekt?.sifra ? [{ text: podaci.projekt.sifra.replace(/^RN\s*/i, "RN\n"), margin: [0, 10, 0, 0] }] : []),
      {
        margin: [0, 14, 0, 0],
        table: {
          headerRows: 1,
          widths: [44, "*", 60, 92, 80],
          body: [
            ["Pos.-Nr.", "Bezeichnung", "Menge", "E-Preis", "Gesamt (€)"].map((x, i) => ({ text: x, bold: true, alignment: i === 1 || i === 2 ? "center" : i === 0 ? "left" : "right" })),
            [{ text: "1", alignment: "center" }, { text: a.opis || "Vorauszahlung" }, { text: postotakDe(a.postotak), alignment: "center" }, { text: `${de(a.osnovica)} €`, alignment: "right" }, { text: `${de(a.iznos)} €`, alignment: "right" }],
          ],
        },
        layout: { hLineWidth: (i, node) => (i === 1 || i === node.table.body.length ? 1 : 0), vLineWidth: () => 0, paddingTop: () => 3, paddingBottom: () => 3 },
      },
      {
        margin: [0, 10, 0, 0],
        columns: [
          { width: "*", text: "" },
          {
            width: 230,
            table: { widths: ["*", 80], body: [red("Summe 1(€)=", de(summe1)), red("Bis jetzt fakturiert (€)=", de(bisJetzt)), red("Summe 2(€)=", de(summe2)), red("25 % USt =", de(0)), red("Gesamt zu zahlen (€)=", de(summe2), true)] },
            layout: { hLineWidth: (i, node) => (i === 2 || i === 4 ? 0.7 : i === node.table.body.length - 1 ? 1.2 : 0), vLineWidth: () => 0, paddingTop: () => 1.5, paddingBottom: () => 1.5 },
          },
        ],
      },
      // Uputa za uplatu, dva prazna retka, oslobođenje PDV-a — sve jedno ispod drugog, ista veličina slova (zadanih 9,5).
      {
        margin: [0, 30, 0, 0],
        stack: [
          { text: "Bitte überweisen Sie den Betrag auf unser Konto:" },
          ...(t.iban ? [{ text: `IBAN: ${t.iban}` }] : []),
          ...(t.swift ? [{ text: `SWIFT: ${t.swift}` }] : []),
          { text: " " }, { text: " " },
          ...TEKST_OSLOBODJENJA.map((x) => ({ text: x })),
        ],
      },
      ...(a.napomena ? [{ text: a.napomena, margin: [0, 16, 0, 0] }] : []),
    ],
  };
}

export async function napraviPdfAkonto(podaci) {
  const pdfMake = await ucitajPdfMake();
  const buffer = await pdfMake.createPdf(definicijaPdfAkonto(podaci)).getBuffer();
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}
