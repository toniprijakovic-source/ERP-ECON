// PDF "Rechnung" za inozemne kupce (Financije → Fakture-IZVOZ) — isti izgled kao dosadašnji Word (npr. Econ_Račun_138-1-8_170-298_2026.rtf):
// str. 1: adresa kupca u okviru, podaci tvrtke uz logotip, Datum / Lieferdatum / Zahlungsziel / Erstellt, "Rechnungs-Nr: 138/1/8 (3. Abschlagsrechnung)",
// zaglavlje obračuna (BV, Auftrags-Nr., Kostenstelle, Leistung…), RN, tablica stavki (obračun: jedna stavka "… nach Abrechnungsblatt", Summe Netto,
// bis jetzt abgerechnet, Endbetrag; podloga: stavke otpremnica), napomena o PDV-u, Lieferparität / Brutto / LKW / Fahrer / Lieferdaten, Durch / Direktor;
// str. 2 (obračun s avansom ili prijašnjim računima): ZAHLUNGSSPEZIFIKATION (obracunSituacija.js → zahlungsspezifikacija).
// Aufmaß, Abrechnung i potpisane skenove CMR-a i otpremnica dodaje most kod spremanja na Z: (most/lib/izvoz.js). Podatke priprema App.jsx.
import { ucitajPdfMake } from "./pdfNabave.js";
import { TEKST_OSLOBODJENJA } from "./pdfAkonto.js";

const de = (n) => (Number(n) || 0).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const deKol = (n) => (Number(n) || 0).toLocaleString("de-DE", { maximumFractionDigits: 3 });
const datumDe = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : "");
const postotakDe = (p) => `${(Math.round((Number(p) || 0) * 100) / 100).toLocaleString("de-DE")}%`;

// Napomena o PDV-u: isporuka robe u EU (kao A-Konto) ili prijenos porezne obveze za radove (§ 13b UStG, kao Rechnung 138/1/8).
export const TEKST_POREZA = {
  lieferung: TEKST_OSLOBODJENJA,
  "13b": [TEKST_OSLOBODJENJA[0], "Steuerschuldnerschaft des Leistungsempfängers gemäß § 13b UStG", TEKST_OSLOBODJENJA[2]],
};
export const NAZIVI_POREZA = { lieferung: "Isporuka robe u EU (Steuerfreie innergemeinschaftliche Lieferung)", "13b": "Radovi / montaža (§ 13b UStG – Steuerschuldnerschaft des Leistungsempfängers)" };

// Naziv datoteke za preuzimanje (most na Z: sprema "Rechnung Nr. 138-1-8.pdf" s prilozima).
export const nazivPdfRechnunga = (broj) => `Rechnung Nr. ${String(broj || "Entwurf").replace(/\//g, "-")}.pdf`;

// p = { broj, datum, lieferdatum, zahlungsziel, erstellt, durch, naslov ("3. Abschlagsrechnung" / "Schlussrechnung" / ""), schluss,
//       kupac: { naziv, adresa, vatId }, zaglavlje: [{ oznaka, tekst }], sifra, stavke: [{ pozicija, opis, jm, kolicina, cijena, iznos }],
//       zbroj: { summeNetto, bisJetzt, endbetrag, vorkasse }, porez: "lieferung"|"13b", isporuka: { lieferparitaet, brutto, lkw, fahrer, lieferdaten },
//       zahlung (zahlungsspezifikacija ili null), opisZahlung (npr. "Balkon"), tvrtka (postavkeTvrtke), logo (data URL) }
export function definicijaPdfRechnunga(p) {
  const t = p.tvrtka || {};
  const k = p.kupac || {};
  const nacrt = !String(p.broj || "").trim();
  const adresaTvrtke = String(t.adresa || "").split(/\n|,\s*(?=\d{5})/).map((x) => x.trim()).filter(Boolean);
  const zaglavlje = (p.zaglavlje || []).filter((z) => z.oznaka && z.tekst);
  const isp = p.isporuka || {};
  const z = p.zbroj || {};
  const red = (oznaka, vrijednost, { jako = false, podvuci = false } = {}) => [{ text: oznaka, alignment: "right", bold: jako, decoration: podvuci ? "underline" : undefined }, { text: vrijednost, alignment: "right", bold: jako }];
  // Popust narudžbe (Nachlass) na podlozi: Zwischensumme (stavke) i redak popusta prije Summe Netto.
  const zbrojevi = Number(z.nachlass?.iznos) > 0
    ? [red("Zwischensumme", de(z.nachlass.prije)), red(z.nachlass.natpis || "abzgl. Nachlass", `- ${de(z.nachlass.iznos)}`, { podvuci: true })]
    : [];
  zbrojevi.push(red("Summe Netto", de(z.summeNetto), { jako: true }));
  if (Number(z.bisJetzt)) zbrojevi.push(red("bis jetzt abgerechnet", de(z.bisJetzt), { podvuci: true }));
  if (Number(z.vorkasse)) zbrojevi.push(red("abzüglich Vorkasse", `- ${de(z.vorkasse)}`, { podvuci: true }));
  if (Number(z.bisJetzt) || Number(z.vorkasse)) zbrojevi.push(red("Endbetrag", de(z.endbetrag), { jako: true }));
  const podatakIsporuke = (oznaka, vrijednost) => (vrijednost ? [{ text: oznaka, bold: true, alignment: "right" }, { text: vrijednost }] : null);
  const isporukaRedovi = [podatakIsporuke("Lieferparität:", isp.lieferparitaet), podatakIsporuke("Brutto:", isp.brutto), podatakIsporuke("LKW - Nr:", isp.lkw), podatakIsporuke("Fahrer:", isp.fahrer), podatakIsporuke("Lieferdaten:", isp.lieferdaten)].filter(Boolean);
  const zs = p.zahlung || null;
  const naslovRacuna = p.schluss ? "Schlussrechnung-Nr:" : "Rechnungs-Nr:";

  const content = [
    {
      columns: [
        {
          width: "*",
          stack: [
            { text: `${t.naziv || "ECON d.o.o."} | ${adresaTvrtke.join(" | ")} | HR`, fontSize: 7.5, decoration: "underline", margin: [0, 34, 0, 6] },
            {
              table: { widths: [240], body: [[{ stack: [k.naziv || "", ...String(k.adresa || "").split(/\n|,\s*/).map((x) => x.trim()).filter(Boolean)].map((x) => ({ text: x, fontSize: 12.5, margin: [0, 1, 0, 1] })), margin: [8, 8, 8, 12] }]] },
              layout: { hLineWidth: () => 0.8, vLineWidth: () => 0.8, hLineColor: () => "#555", vLineColor: () => "#555" },
            },
            ...(k.vatId ? [{ text: `PDV-ID-Nr.: ${k.vatId}`, fontSize: 8.5, margin: [0, 10, 0, 0] }] : []),
          ],
        },
        {
          width: 190,
          stack: [
            ...(p.logo ? [{ image: p.logo, width: 170, alignment: "right", margin: [0, 0, 0, 4] }] : []),
            { text: t.naziv || "ECON d.o.o.", bold: true, italics: true, fontSize: 9 },
            ...adresaTvrtke.map((x) => ({ text: x, italics: true, fontSize: 8 })),
            ...(t.telefon ? [{ text: `Telefon: ${t.telefon}`, italics: true, fontSize: 8 }] : []),
            ...(t.faks ? [{ text: `Telefax: ${t.faks}`, italics: true, fontSize: 8 }] : []),
            ...(t.email ? [{ text: `e-mail: ${t.email}`, italics: true, fontSize: 8 }] : []),
            ...(t.iban ? [{ text: `IBAN: ${t.iban}`, italics: true, bold: true, fontSize: 8 }] : []),
            ...(t.swift ? [{ text: `SWIFT: ${t.swift}`, italics: true, bold: true, fontSize: 8 }] : []),
            {
              margin: [0, 18, 0, 0],
              table: { widths: [70, "*"], body: [["Datum:", datumDe(p.datum)], ["Lieferdatum:", datumDe(p.lieferdatum)], ["Zahlungsziel:", datumDe(p.zahlungsziel)], ["Erstellt:", p.erstellt || ""]] },
              layout: "noBorders",
            },
          ],
        },
      ],
    },
    {
      margin: [24, 14, 0, 0],
      stack: [
        { columns: [{ width: 150, text: naslovRacuna, fontSize: 14 }, { width: "*", text: p.broj || "— (Entwurf)", fontSize: 14, bold: true }] },
        ...(p.naslov && !p.schluss ? [{ text: `(${p.naslov})`, fontSize: 9 }] : []),
      ],
    },
    ...(zaglavlje.length ? [{ margin: [24, 14, 0, 0], stack: zaglavlje.map((x) => ({ text: [{ text: `${String(x.oznaka).replace(/:?\s*$/, ":")} `, bold: true }, x.tekst], fontSize: 10.5 })) }] : []),
    ...(p.sifra ? [{ text: p.sifra, bold: true, fontSize: 10, margin: [30, 12, 0, 0] }] : []),
    {
      margin: [0, 10, 0, 0],
      table: {
        headerRows: 1,
        widths: [48, "*", 40, 40, 72, 76],
        body: [
          ["Pos.-Nr.", "Beschreibung", "Einheit", "Menge", "E- Preis\n(€)", "Gesamt\n(€)"].map((x, i) => ({ text: x, bold: true, italics: true, color: "#1F3F8F", alignment: i === 1 ? "center" : i >= 4 ? "center" : "left" })),
          ...(p.stavke || []).map((s, i) => [
            { text: String(s.pozicija || i + 1), alignment: "right" }, { text: s.opis || "" }, { text: s.jm || "", alignment: "center" },
            { text: deKol(s.kolicina), alignment: "center" }, { text: de(s.cijena), alignment: "right" }, { text: de(s.iznos), alignment: "right" },
          ]),
        ],
      },
      layout: { hLineWidth: (i, node) => (i === 0 || i === 1 || i === node.table.body.length ? 0.9 : 0.3), vLineWidth: () => 0.6, paddingTop: () => 4, paddingBottom: () => 4 },
    },
    { margin: [0, 4, 0, 0], columns: [{ width: "*", text: "" }, { width: 240, table: { widths: ["*", 90], body: zbrojevi }, layout: "noBorders" }] },
    { margin: [0, 28, 0, 0], fontSize: 8.5, stack: (TEKST_POREZA[p.porez] || TEKST_POREZA.lieferung).map((x) => ({ text: x })) },
    ...(isporukaRedovi.length ? [{ margin: [0, 18, 0, 0], fontSize: 9, table: { widths: [80, "*"], body: isporukaRedovi }, layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingTop: () => 0.5, paddingBottom: () => 0.5 } }] : []),
  ];

  if (zs) {
    const rz = (a, b, c, d, opt = {}) => [{ text: a, ...opt.a }, { text: b, colSpan: 2, ...opt.b }, "", { text: c, alignment: "right", ...opt.c }, { text: d, alignment: "right", ...opt.d }];
    const tijelo = [
      [{ text: "ZAHLUNGSSPEZIFIKATION", bold: true, colSpan: 5 }, "", "", "", ""],
      [{ text: "Brutto gesamt:", bold: true, colSpan: 5 }, "", "", "", ""],
      ...(zs.avans > 0 ? [rz(postotakDe(zs.postotak), "Materialvorauszahlung Gesamtauftrag", `${de(zs.ugovor)} €`, `${de(zs.avans)} €`)] : []),
      [{ text: "1 | kpl", alignment: "center" }, { text: p.opisZahlung || "Leistung" }, { text: `${de(zs.kumulativ)} €`, alignment: "right" }, { text: `${de(zs.odbijenoUkupno)} €`, alignment: "right" }, { text: `${de(zs.neto)} €`, alignment: "right" }],
      [{ text: "A: Endbetrag (Brutto gesamt)", bold: true, alignment: "right", colSpan: 4 }, "", "", "", { text: `${de(zs.A)} €`, bold: true, alignment: "right" }],
      [{ text: "Geleistete Zahlungen:", bold: true, fontSize: 10.5, colSpan: 5 }, "", "", "", ""],
      ...(zs.aconto.length ? [[{ text: "A-Konto Rechnungen:", bold: true, colSpan: 5 }, "", "", "", ""], ...zs.aconto.map((a) => [{ text: a.oznaka, alignment: "center" }, { text: `Nr. ${a.broj}${a.datum ? ` vom ${datumDe(a.datum)}` : ""}`, colSpan: 3 }, "", "", { text: `${de(a.iznos)} €`, alignment: "right" }])] : []),
      ...(zs.racuni.length ? [[{ text: "Rechnungen:", bold: true, colSpan: 5 }, "", "", "", ""], ...zs.racuni.map((a) => [{ text: a.oznaka, alignment: "center" }, { text: `Nr. ${a.broj}${a.datum ? ` vom ${datumDe(a.datum)}` : ""}`, colSpan: 3 }, "", "", { text: `${de(a.iznos)} €`, alignment: "right" }])] : []),
      [{ text: "B: Endbetrag (Geleistete Zahlungen)", bold: true, alignment: "right", colSpan: 4 }, "", "", "", { text: `${de(zs.B)} €`, bold: true, alignment: "right" }],
      [{ text: "Rest zu Zahlen(A-B):", bold: true, fontSize: 11, alignment: "right", colSpan: 4 }, "", "", "", { text: `${de(zs.rest)} €`, bold: true, fontSize: 11, decoration: "underline", alignment: "right" }],
    ];
    content.push({ pageBreak: "before", margin: [0, 40, 0, 0], table: { widths: [56, "*", 80, 80, 86], body: tijelo }, layout: { hLineWidth: () => 0.6, vLineWidth: () => 0.6, paddingTop: () => 2.5, paddingBottom: () => 2.5 }, fontSize: 9.5 });
  }

  return {
    pageSize: "A4",
    pageMargins: [48, 40, 48, 96],
    defaultStyle: { font: "Roboto", fontSize: 9.5, color: "#000" },
    info: { title: `Rechnung ${p.broj || "Entwurf"}${p.sifra ? ` ${p.sifra}` : ""}`, author: t.naziv || "" },
    ...(nacrt ? { watermark: { text: "ENTWURF", color: "#C8C8C8", opacity: 0.35, bold: true } } : {}),
    footer: (stranica, ukupno) => ({
      margin: [48, 4, 48, 0], fontSize: 6.8, color: "#333",
      stack: [
        { columns: [{ text: p.durch ? `Durch: ${p.durch}` : "", fontSize: 9.5 }, { text: t.uprava ? `Direktor: ${t.uprava}` : "", fontSize: 9.5, alignment: "right" }] },
        { canvas: [{ type: "line", x1: 0, y1: 3, x2: 499, y2: 3, lineWidth: 0.6 }], margin: [0, 0, 0, 3] },
        { columns: [
          { width: "*", text: [
            `OIB: ${t.oib || ""} | MB: ${t.mb || ""} | VAT-ID: ${t.vatId || ""}\n`,
            `IBAN: ${t.iban || ""} | SWIFT: ${t.swift || ""}\n`,
            `Gerichtsstand: ${t.sud || ""} | MBS: ${t.mbs || ""}${t.temeljniKapital ? ` | Grundkapital: ${t.temeljniKapital}` : ""}${t.uprava ? ` | Geschäftsführung: ${t.uprava}` : ""}`,
          ] },
          { width: 60, text: `Seite ${stranica}/${ukupno}`, alignment: "right", bold: true },
        ] },
      ],
    }),
    content,
  };
}

export async function napraviPdfRechnunga(p) {
  const pdfMake = await ucitajPdfMake();
  const buffer = await pdfMake.createPdf(definicijaPdfRechnunga(p)).getBuffer();
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}
