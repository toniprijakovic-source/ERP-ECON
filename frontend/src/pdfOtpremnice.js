// PDF otpremnice (vektorski tekst) — isti sadržaj kao ispis otpremnice u aplikaciji (OtpremnicaPrintModal): logo, broj, datum i mjesto,
// QR kod za fotografije utovara, kupac / narudžba (ili kooperant), projekt, napomena, tablica stavki do 20 redaka, potpisi i podnožje.
// Služi za spremanje u mapu Podloge\Otpremnice na Z: (dokumentiZ.js). Svi tekstovi i brojevi dolaze već pripremljeni iz aplikacije.
import { ucitajPdfMake } from "./pdfNabave";

// Zaglavlje tablice svijetlo sivo s crnim slovima, kao na ponudi i računu
const ZAGLAVLJE_POZADINA = "#f0f0f0";
const RAZMAK_REDOVA = 20; // ispis popunjava tablicu praznim redovima do 20

// podaci = { broj, datumTekst, mjesto, logo (data URL ili ""), djelatnost, tvrtka, jeKooperant, evidencijska (spojni profili, ne fakturira se), primatelj, narudzbe, projekt, napomena,
//            stavke: [{ naziv, opis, jm, kolicina, narudzba }], izdao, qrUrl }
export function definicijaPdfOtpremnice(podaci) {
  const t = podaci.tvrtka || {};
  const siva = "#555";
  const stavke = podaci.stavke || [];
  const praznih = Math.max(0, RAZMAK_REDOVA - stavke.length);
  const zaglavlje = ["Red.br. / RmNr", "Naziv / Name", "Jed. Mjere / Maße", "Količina / Menge"].map((x) => ({ text: x, bold: true, color: "#111", fillColor: ZAGLAVLJE_POZADINA, fontSize: 8.5 }));
  const redovi = [
    ...stavke.map((s, i) => [
      `${i + 1}.`,
      {
        stack: [
          { text: s.naziv || "" },
          ...(s.opis ? [{ text: s.opis, fontSize: 7.5, color: siva, margin: [0, 1, 0, 0] }] : []),
          ...(s.narudzba ? [{ text: `Narudžba / Bestellung: ${s.narudzba}`, fontSize: 7.5, color: siva, margin: [0, 1, 0, 0] }] : []),
        ],
      },
      s.jm || "",
      { text: String(s.kolicina ?? ""), font: "Roboto" },
    ]),
    ...Array.from({ length: praznih }, (_, i) => [`${stavke.length + i + 1}.`, " ", "", ""]),
  ];
  const podatak = (oznaka, vrijednost, podebljano = true) => [{ text: oznaka, color: siva }, { text: vrijednost || "—", bold: podebljano }];
  const podaciKupca = podaci.jeKooperant
    ? [podatak("Primatelj / Empfänger :", podaci.primatelj)]
    : [podatak("Kupac / Kunde :", podaci.primatelj), podatak("Narudžba / Bestellung :", podaci.narudzbe)];
  const potpis = (tekst) => ({ width: "30%", stack: [{ canvas: [{ type: "line", x1: 0, y1: 0, x2: 150, y2: 0, lineWidth: 0.8 }] }, { text: tekst, alignment: "center", fontSize: 8.5, margin: [0, 3, 0, 0] }] });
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
  return {
    pageSize: "A4",
    pageMargins: [36, 32, 36, 62],
    defaultStyle: { font: "Roboto", fontSize: 9.5, color: "#111" },
    info: { title: `Otpremnica ${podaci.broj}`, author: t.naziv || "" },
    footer: podnozje,
    content: [
      {
        columns: [
          {
            width: 200,
            stack: [
              ...(podaci.logo ? [{ image: podaci.logo, width: 150, margin: [0, 0, 0, 3] }] : [{ text: t.naziv || "", bold: true, fontSize: 14 }]),
              { text: "Projektiranje, izrada i montaža metalnih\nkonstrukcija i ventiliranih fasada", fontSize: 7.5, color: siva, lineHeight: 1.2 },
            ],
          },
          {
            width: "*",
            stack: [
              { text: [{ text: "OTPREMNICA / " }, { text: "LIEFERSCHEIN", italics: true }, { text: ` : ${podaci.broj}` }], bold: true, fontSize: 12.5, alignment: "right" },
              ...(podaci.evidencijska ? [{ text: [{ text: "Evidencijska — ne fakturira se / " }, { text: "Nur zur Dokumentation — keine Rechnung", italics: true }], bold: true, fontSize: 8.5, alignment: "right", margin: [0, 2, 0, 0] }] : []),
              {
                margin: [0, 8, 0, 0],
                columns: [
                  { width: "*", text: "" },
                  { width: "auto", table: { body: [[{ text: "Datum :", color: siva, alignment: "right" }, { text: podaci.datumTekst || "", bold: true }], [{ text: "Mjesto / Ort :", color: siva, alignment: "right" }, { text: podaci.mjesto || "", bold: true }]] }, layout: "noBorders" },
                ],
              },
              ...(podaci.qrUrl ? [{
                margin: [0, 6, 0, 0],
                columns: [
                  { width: "*", text: [{ text: "Fotografije utovara\nLadefotos\n" }, { text: "skeniraj mobitelom", fontSize: 6.5 }], fontSize: 7.5, color: siva, alignment: "right", margin: [0, 14, 6, 0] },
                  { width: 64, qr: podaci.qrUrl, fit: 64, eccLevel: "M" },
                ],
              }] : []),
            ],
          },
        ],
        margin: [0, 0, 0, 12],
      },
      { canvas: [{ type: "line", x1: 0, y1: 0, x2: 523, y2: 0, lineWidth: 0.6, lineColor: "#ddd" }] },
      { text: [t.adresa, t.telefon, t.email].filter(Boolean).join("  ·  "), fontSize: 8, color: "#333", margin: [0, 5, 0, 5] },
      { canvas: [{ type: "line", x1: 0, y1: 0, x2: 523, y2: 0, lineWidth: 0.6, lineColor: "#ddd" }], margin: [0, 0, 0, 12] },
      {
        table: { body: [...podaciKupca, podatak("Projekt :", podaci.projekt), ...(podaci.napomena ? [podatak("Napomena :", podaci.napomena, false)] : [])] },
        layout: "noBorders", margin: [0, 0, 0, 12],
      },
      {
        table: { headerRows: 1, widths: [44, "*", 74, 66], body: [zaglavlje, ...redovi] },
        layout: { hLineWidth: () => 0.6, vLineWidth: () => 0.6, hLineColor: () => "#333", vLineColor: () => "#333", paddingLeft: () => 5, paddingRight: () => 5, paddingTop: () => 3, paddingBottom: () => 3 },
        fontSize: 9, margin: [0, 0, 0, 26],
      },
      { columns: [potpis(`Izdao / Ausgestellt von${podaci.izdao ? ` — ${podaci.izdao}` : ""}`), { width: "5%", text: "" }, potpis("Otpremio / Versendet von"), { width: "5%", text: "" }, potpis("Zaprimio / Empfangen von")], unbreakable: true },
    ],
  };
}

export async function napraviPdfOtpremnice(podaci) {
  const pdfMake = await ucitajPdfMake();
  const buffer = await pdfMake.createPdf(definicijaPdfOtpremnice(podaci)).getBuffer();
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}
