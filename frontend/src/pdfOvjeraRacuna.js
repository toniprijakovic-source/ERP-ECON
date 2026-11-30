// PDF-ovi ovjere ulaznog računa (vidi ulazniRacuni.js i backend/ulazni-racuni.js). Izrađuju se u pregledniku odmah nakon ovjere:
//  • pečat — mala stranica (≈ 78 × 29 mm) koju most stavi u gornji desni kut prve stranice originalnog računa
//  • stranica raspodjele (A4) — podaci računa, tko je ovjerio, raspodjela po stavkama i zbroj po RN-u (ono što se knjiži); most je doda na kraj
// Most ih spaja s originalom i sprema u Econ_<god>_Fakture\Ovjereni računi\<god>-<mm>\. Svi tekstovi dolaze već pripremljeni iz aplikacije.
import { ucitajPdfMake } from "./pdfNabave";

const ZELENA = "#1F6B3A";
const SIVA = "#555";
const fmtIznos = (n) => (Number(n) || 0).toLocaleString("hr-HR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtKol = (n) => (Math.round((Number(n) || 0) * 10000) / 10000).toLocaleString("hr-HR", { maximumFractionDigits: 4 });
const fmtDatum = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join(".") + "." : "—");
export const fmtVrijeme = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.toLocaleDateString("hr-HR", { timeZone: "Europe/Zagreb", day: "2-digit", month: "2-digit", year: "numeric" }).replace(/\s/g, "")} u ${d.toLocaleTimeString("hr-HR", { timeZone: "Europe/Zagreb", hour: "2-digit", minute: "2-digit" })}`;
};

// ovjera = { ime, vrijeme (ISO), kod }; tvrtka = naziv tvrtke (kratko)
export function definicijaPecata({ ovjera, tvrtka = "" }) {
  return {
    pageSize: { width: 222, height: 82 },
    pageMargins: [2, 2, 2, 2],
    info: { title: "Pečat ovjere" },
    content: [{
      table: {
        widths: ["*"],
        body: [[{
          fillColor: "#F4FAF5",
          margin: [6, 4, 6, 4],
          stack: [
            { columns: [{ text: "OVJERENO", bold: true, fontSize: 12, color: ZELENA, characterSpacing: 1 }, { text: tvrtka, fontSize: 6.5, color: SIVA, alignment: "right", margin: [0, 3, 0, 0] }] },
            { text: ovjera?.ime || "—", bold: true, fontSize: 9, margin: [0, 2, 0, 0] },
            { text: fmtVrijeme(ovjera?.vrijeme), fontSize: 7.5 },
            { text: [{ text: "Kontrolni broj: ", color: SIVA }, { text: ovjera?.kod || "—", bold: true }], fontSize: 7.5 },
            { text: "Raspodjela po RN-u: zadnja stranica", fontSize: 6.3, color: SIVA, margin: [0, 1, 0, 0] },
          ],
        }]],
      },
      layout: { hLineColor: () => ZELENA, vLineColor: () => ZELENA, hLineWidth: () => 1.4, vLineWidth: () => 1.4 },
    }],
    defaultStyle: { fontSize: 8 },
  };
}

// racun = javni zapis računa; dijelovi = izracunajDijelove(...).dijelovi; nazivOdredista(dio) → tekst; zbroj = zbrojPoOdredistu(dijelovi);
// narudzbenice = ["NAR-2026-076", …]; nazivVeze(veza) → tekst ili ""; tvrtka = { naziv, adresa, oib }
export function definicijaRaspodjele({ racun, dijelovi = [], zbroj = [], nazivOdredista = () => "", nazivVeze = () => "", narudzbenice = [], tvrtka = {} }) {
  const ovjera = racun.ovjera || {};
  const podatak = (oznaka, vrijednost) => [{ text: oznaka, color: SIVA }, { text: vrijednost || "—", bold: true }];
  const zaglavlje = (tekstovi) => tekstovi.map((t, i) => ({ text: t, bold: true, color: "#fff", fillColor: ZELENA, fontSize: 8, alignment: i >= tekstovi.length - 1 ? "right" : "left" }));
  const ukupno = dijelovi.reduce((a, d) => a + (Number(d.iznos) || 0), 0);
  return {
    pageSize: "A4",
    pageMargins: [36, 40, 36, 44],
    info: { title: `Ovjera računa ${racun.broj || ""}` },
    footer: (str, ukupnoStr) => ({ columns: [{ text: `Ovjera ulaznog računa ${racun.broj || ""} · ${racun.dobavljac?.naziv || ""}`, fontSize: 7, color: SIVA }, { text: `${str}/${ukupnoStr}`, fontSize: 7, color: SIVA, alignment: "right" }], margin: [36, 14, 36, 0] }),
    content: [
      { columns: [{ text: racun.vrsta === "odobrenje" ? "OVJERA ODOBRENJA (UMANJENJA)" : "OVJERA ULAZNOG RAČUNA", fontSize: 15, bold: true, color: ZELENA }, { text: [tvrtka.naziv || "", tvrtka.oib ? `\nOIB ${tvrtka.oib}` : ""].join(""), fontSize: 8, color: SIVA, alignment: "right" }] },
      { canvas: [{ type: "line", x1: 0, y1: 4, x2: 523, y2: 4, lineWidth: 1, lineColor: ZELENA }], margin: [0, 0, 0, 8] },
      {
        columns: [
          {
            width: "60%",
            table: {
              widths: [78, "*"],
              body: [
                podatak("Dobavljač", racun.dobavljac?.naziv),
                podatak("OIB dobavljača", racun.dobavljac?.oib),
                podatak("Broj računa", racun.broj),
                podatak("Datum računa", fmtDatum(racun.datum)),
                podatak("Dospijeće", fmtDatum(racun.dospijece)),
                podatak("Narudžbenice", narudzbenice.join(", ")),
                podatak("Konplast", [racun.izvor?.kljuc, (racun.primke || []).length ? `primka ${racun.primke.join(", ")}` : ""].filter(Boolean).join(" · ")),
              ],
            },
            layout: "noBorders", fontSize: 8.5,
          },
          {
            width: "40%",
            stack: [
              {
                table: {
                  widths: ["*", "auto"],
                  body: [
                    [{ text: "Neto (bez PDV-a)", color: SIVA }, { text: `${fmtIznos(racun.iznosi?.neto)} €`, bold: true, alignment: "right" }],
                    [{ text: "PDV", color: SIVA }, { text: `${fmtIznos(racun.iznosi?.pdv)} €`, alignment: "right" }],
                    [{ text: "Ukupno", color: SIVA }, { text: `${fmtIznos(racun.iznosi?.ukupno)} €`, bold: true, alignment: "right" }],
                  ],
                },
                layout: "lightHorizontalLines", fontSize: 8.5,
              },
              {
                margin: [0, 8, 0, 0],
                table: {
                  widths: ["*"],
                  body: [[{
                    fillColor: "#F4FAF5", margin: [6, 4, 6, 4],
                    stack: [
                      { text: "OVJERENO", bold: true, fontSize: 11, color: ZELENA },
                      { text: ovjera.ime || "—", bold: true, fontSize: 9 },
                      { text: fmtVrijeme(ovjera.vrijeme), fontSize: 8 },
                      { text: [{ text: "Kontrolni broj: ", color: SIVA }, { text: ovjera.kod || "—", bold: true }], fontSize: 8 },
                    ],
                  }]],
                },
                layout: { hLineColor: () => ZELENA, vLineColor: () => ZELENA },
              },
            ],
          },
        ],
        columnGap: 14,
      },
      { text: "Za knjiženje po RN-u", bold: true, fontSize: 10.5, color: ZELENA, margin: [0, 14, 0, 4] },
      {
        table: {
          headerRows: 1, widths: ["*", 90],
          body: [
            zaglavlje(["RN / mjesto troška", "Iznos € (neto)"]),
            ...zbroj.map((z) => [{ text: nazivOdredista(z), fontSize: 8.5 }, { text: fmtIznos(z.iznos), alignment: "right", fontSize: 8.5 }]),
            [{ text: "Ukupno", bold: true, fontSize: 8.5 }, { text: fmtIznos(ukupno), bold: true, alignment: "right", fontSize: 8.5 }],
          ],
        },
        layout: "lightHorizontalLines",
      },
      { text: "Raspodjela po stavkama računa", bold: true, fontSize: 10.5, color: ZELENA, margin: [0, 14, 0, 4] },
      {
        table: {
          headerRows: 1, widths: [18, "*", 60, 150, 62],
          body: [
            zaglavlje(["#", "Stavka", "Količina", "RN / mjesto troška", "Iznos €"]),
            ...dijelovi.map((d) => [
              { text: String(d.rb), fontSize: 8 },
              { stack: [{ text: d.naziv || "", fontSize: 8 }, ...(nazivVeze(d.veza) ? [{ text: nazivVeze(d.veza), fontSize: 6.8, color: SIVA }] : [])] },
              { text: `${fmtKol(d.kolicina)}${d.jm ? ` ${d.jm}` : ""}`, fontSize: 8 },
              { text: nazivOdredista(d), fontSize: 8 },
              { text: fmtIznos(d.iznos), alignment: "right", fontSize: 8 },
            ]),
          ],
        },
        layout: "lightHorizontalLines",
      },
      ...(racun.iznosi?.popust ? [{ text: `Popust na razini računa (${fmtIznos(racun.iznosi.popust)} €) raspoređen je razmjerno na stavke.`, fontSize: 7.5, color: SIVA, margin: [0, 4, 0, 0] }] : []),
      ...((racun.povijest || []).some((p) => p.radnja === "Ovjeren" && p.tekst) ? [{ text: `Napomena ovjeravatelja: ${(racun.povijest || []).filter((p) => p.radnja === "Ovjeren").pop().tekst}`, fontSize: 8.5, margin: [0, 10, 0, 0] }] : []),
      { text: "Ovjera je provedena u ERP-u (Nabava – Ulazni računi); kontrolni broj se može provjeriti u ERP-u.", fontSize: 7, color: SIVA, margin: [0, 16, 0, 0] },
    ],
    defaultStyle: { fontSize: 8.5 },
  };
}

export async function napraviPdfOvjere(podaci) {
  const pdfMake = await ucitajPdfMake();
  const [pecat, raspodjela] = await Promise.all([
    pdfMake.createPdf(definicijaPecata({ ovjera: podaci.racun.ovjera, tvrtka: podaci.tvrtka?.naziv || "" })).getBuffer(),
    pdfMake.createPdf(definicijaRaspodjele(podaci)).getBuffer(),
  ]);
  return { pecat: new Uint8Array(pecat), raspodjela: new Uint8Array(raspodjela) };
}
