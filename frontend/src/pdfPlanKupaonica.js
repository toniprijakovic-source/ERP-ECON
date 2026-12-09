// A3 "Plan proizvodnje – po datumima isporuke" (kao dosadašnji ručni ispis): A3 položeno, dva stupca po četiri tjedna, u svakom tjednu
// ponedjeljak–petak s nalozima kupca i tipom ispod broja, boja po projektu, legenda s RN oznakama i "Ukupno naloga" ispod tjedna.
// Brojevi u zagradama i "(A)" iz plana kupca se ne prepisuju (odluka korisnika). Podaci: tjedniPlana / legendaPlana iz planKupaonica.js.
import { ucitajPdfMake } from "./pdfNabave.js";
import { tjedniPlana, legendaPlana } from "./planKupaonica.js";

const ZELENA = "#c4dfc4";
const NARANCASTA = "#f6b26b";
const datumHr = (iso) => { const [g, m, d] = String(iso || "").split("-"); return g ? `${d}.${m}.${g}.` : ""; };

function tablicaTjedna(t, bojaKoda) {
  const n = t.dani.length;
  const redova = Math.max(1, ...t.dani.map((d) => d.nalozi.length));
  const celija = (nalog) => (nalog
    ? { stack: [{ text: nalog.nalog, bold: true, fontSize: 9.5 }, { text: nalog.typ || " ", bold: true, fontSize: 8, color: "#222" }], alignment: "center", fillColor: bojaKoda(nalog.kod), margin: [0, 1, 0, 1] }
    : { text: "", border: [true, false, true, false] });
  const body = [
    [{ text: t.naslov, colSpan: n, bold: true, fontSize: 10, alignment: "center", fillColor: ZELENA, margin: [0, 2, 0, 2] }, ...Array(n - 1).fill({})],
    t.dani.map((d) => ({ text: d.naziv, bold: true, fontSize: 9, alignment: "center", fillColor: NARANCASTA })),
    ...Array.from({ length: redova }, (_, r) => t.dani.map((d) => celija(d.nalozi[r]))),
    [{ text: `Ukupno naloga: ${t.ukupno}`, colSpan: n, bold: true, fontSize: 9, alignment: "center", fillColor: ZELENA }, ...Array(n - 1).fill({})],
  ];
  return { table: { widths: Array(n).fill("*"), body, dontBreakRows: true }, layout: { hLineWidth: () => 0.6, vLineWidth: () => 0.6, hLineColor: () => "#666", vLineColor: () => "#666", paddingLeft: () => 2, paddingRight: () => 2, paddingTop: () => 1, paddingBottom: () => 1 }, margin: [0, 0, 0, 10], unbreakable: true };
}

// podaci = { naziv (datoteka plana), datum (plana), nalozi (s tipom i šifrom RN), tjedni }
export function definicijaPdfPlanaKupaonica({ datum, nalozi, tjedni, naslov = "Plan proizvodnje – po datumima isporuke" }) {
  const legenda = legendaPlana(nalozi);
  const bojaKoda = (kod) => legenda.find((x) => x.kod === String(Number(kod)))?.boja || "#ffffff";
  const sviTjedni = tjedniPlana(nalozi, tjedni);
  const stranice = [];
  for (let i = 0; i < Math.max(1, sviTjedni.length); i += 8) stranice.push(sviTjedni.slice(i, i + 8));
  const zaglavlje = {
    columns: [
      { width: "*", stack: [
        { text: naslov, bold: true, fontSize: 17, margin: [0, 0, 0, 4] },
        { columns: legenda.map((x) => ({ width: "auto", columns: [{ width: 16, canvas: [{ type: "rect", x: 0, y: 1, w: 14, h: 9, color: x.boja, lineColor: "#666", lineWidth: 0.5 }] }, { width: "auto", text: `${x.oznaka}${x.sifra ? ` – ${x.sifra}` : ""}`, fontSize: 9, margin: [3, 0, 14, 0] }] })) },
      ] },
      { width: "auto", text: datumHr(datum), fontSize: 10, alignment: "right", margin: [0, 20, 0, 0] },
    ],
    margin: [0, 0, 0, 10],
  };
  const content = [];
  stranice.forEach((tj, si) => {
    content.push({ ...zaglavlje, ...(si > 0 ? { pageBreak: "before" } : {}) });
    if (!tj.length) { content.push({ text: "Plan nema tjedana.", italics: true }); return; }
    content.push({ columns: [0, 1].map((k) => ({ width: "*", stack: tj.slice(k * 4, k * 4 + 4).map((t) => tablicaTjedna(t, bojaKoda)) })), columnGap: 18 });
  });
  return { pageSize: "A3", pageOrientation: "landscape", pageMargins: [24, 20, 24, 20], defaultStyle: { font: "Roboto", fontSize: 9 }, info: { title: `${naslov} ${datumHr(datum)}` }, content };
}

export async function napraviPdfPlanaKupaonica(podaci) {
  const pdfMake = await ucitajPdfMake();
  const buffer = await pdfMake.createPdf(definicijaPdfPlanaKupaonica(podaci)).getBuffer();
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}
export const nazivPdfPlanaKupaonica = (datum) => { const [g, m, d] = String(datum || "").split("-"); return g ? `Plan_Proizvodnje_${d}_${m}_${g}_A3.pdf` : "Plan_Proizvodnje_A3.pdf"; };
