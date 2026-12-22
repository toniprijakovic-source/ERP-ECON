// Upit materijala → "Ponude dobavljača": izvoz u Excel i PDF (za usporedbu i arhivu). Isti brojevi kao na ekranu (UpitDetaljModal):
// ukupno = količina (kg ili m, prema jedinici cijene) × cijena + dodatak; najjeftinija ponuda stavke označena, odabrana ponuda označena.
// Uz popis po stavkama ide usporedba "stavke × dobavljači" sa zbrojem po dobavljaču (zbroj samo za stavke koje je dobavljač ponudio).
import { ucitajPdfMake } from "./pdfNabave.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// upit = { broj, datum, stavke: [{ id, ponude, odabranaPonudaId, … }] }; pomoc = { nazivStavke(s), tezina(s) (kg ili null), ukupno(s, p) (€ ili null), dobavljac(id) }
export function podaciUsporedbe(upit, pomoc) {
  const stavke = (upit?.stavke || []).map((s) => {
    const ponude = (s.ponude || []).map((p) => ({ dobavljacId: p.dobavljacId, dobavljac: pomoc.dobavljac(p.dobavljacId), cijena: Number(p.cijena) || 0, jedinica: p.jedinicaCijene === "m" ? "€/m" : "€/kg", dodatak: Number(p.dodatak) || 0, ukupno: pomoc.ukupno(s, p), napomena: String(p.napomena || ""), odabrana: s.odabranaPonudaId === p.id }));
    const min = ponude.reduce((m, p) => (p.ukupno != null && (m == null || p.ukupno < m) ? p.ukupno : m), null);
    ponude.forEach((p) => { p.ukupno = p.ukupno == null ? null : r2(p.ukupno); p.najjeftinija = p.ukupno != null && min != null && p.ukupno === r2(min); });
    const t = pomoc.tezina(s);
    return { naziv: pomoc.nazivStavke(s), tezina: t == null ? null : r2(t), ponude };
  });
  // Dobavljači redom prvog pojavljivanja; u matrici po stavci najniža ponuda tog dobavljača (ako je ponudio više puta).
  const dobavljaci = [];
  stavke.forEach((s) => s.ponude.forEach((p) => { if (!dobavljaci.some((d) => d.id === p.dobavljacId)) dobavljaci.push({ id: p.dobavljacId, naziv: p.dobavljac }); }));
  const matrica = stavke.map((s) => dobavljaci.map((d) => {
    const vr = s.ponude.filter((p) => p.dobavljacId === d.id && p.ukupno != null).map((p) => p.ukupno);
    return vr.length ? Math.min(...vr) : null;
  }));
  const zbrojevi = dobavljaci.map((_, j) => ({ iznos: r2(matrica.reduce((a, red) => a + (red[j] ?? 0), 0)), stavki: matrica.filter((red) => red[j] != null).length }));
  const odabrano = r2(stavke.reduce((a, s) => a + (s.ponude.find((p) => p.odabrana)?.ukupno ?? 0), 0));
  return { broj: upit?.broj || "", datum: upit?.datum || "", stavke, dobavljaci, matrica, zbrojevi, odabrano, brojStavki: stavke.length };
}

export const nazivDatotekeUsporedbe = (broj, nastavak) => `Ponude dobavljaca - Upit ${String(broj || "").replace(/[\\/:*?"<>|]+/g, "-")}.${nastavak}`;

// Excel: list "Ponude" (redak po ponudi) i list "Usporedba" (stavke × dobavljači, zbroj). XLSX = modul "xlsx".
export function napraviExcelUsporedbe(XLSX, u, datumTekst = "") {
  const ponude = [
    [`Ponude dobavljača — Upit ${u.broj}`], [datumTekst ? `Datum upita: ${datumTekst}` : ""], [],
    ["Stavka", "Težina (kg)", "Dobavljač", "Cijena", "Jedinica", "Dodatak (€)", "Ukupno (€)", "Najjeftinija", "Odabrana", "Napomena"],
  ];
  u.stavke.forEach((s) => {
    if (!s.ponude.length) ponude.push([s.naziv, s.tezina ?? "", "(nema ponuda)"]);
    s.ponude.forEach((p) => ponude.push([s.naziv, s.tezina ?? "", p.dobavljac, p.cijena, p.jedinica, p.dodatak, p.ukupno ?? "", p.najjeftinija ? "da" : "", p.odabrana ? "da" : "", p.napomena]));
  });
  const usporedba = [
    [`Usporedba po dobavljačima — Upit ${u.broj}`], [],
    ["Stavka", ...u.dobavljaci.map((d) => d.naziv)],
    ...u.stavke.map((s, i) => [s.naziv, ...u.matrica[i].map((v) => v ?? "")]),
    ["UKUPNO", ...u.zbrojevi.map((z) => z.iznos)],
    ["Ponuđeno stavki", ...u.zbrojevi.map((z) => `${z.stavki} / ${u.brojStavki}`)],
    [], ["Zbroj odabranih ponuda (€)", u.odabrano],
  ];
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet(ponude);
  ws1["!cols"] = [{ wch: 42 }, { wch: 11 }, { wch: 30 }, { wch: 9 }, { wch: 9 }, { wch: 11 }, { wch: 12 }, { wch: 11 }, { wch: 9 }, { wch: 30 }];
  const ws2 = XLSX.utils.aoa_to_sheet(usporedba);
  ws2["!cols"] = [{ wch: 42 }, ...u.dobavljaci.map(() => ({ wch: 18 }))];
  XLSX.utils.book_append_sheet(wb, ws1, "Ponude");
  XLSX.utils.book_append_sheet(wb, ws2, "Usporedba");
  return wb;
}

// PDF (A4 položeno): po stavci tablica ponuda, zatim usporedba po dobavljačima. fmt = (broj) → "1.234,56 €".
export async function napraviPdfUsporedbe(u, { tvrtka, datumTekst = "", fmt }) {
  const pdfMake = await ucitajPdfMake();
  const siva = "#555";
  const zaglavlje = (tekstovi) => tekstovi.map((t, i) => ({ text: t, bold: true, fillColor: "#f0f0f0", fontSize: 8, alignment: i >= 2 && i <= 5 ? "right" : "left" }));
  const raspored = { hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => "#999", vLineColor: () => "#999", paddingLeft: () => 3, paddingRight: () => 3, paddingTop: () => 2, paddingBottom: () => 2 };
  const blokovi = u.stavke.flatMap((s) => [
    { text: [{ text: s.naziv, bold: true }, s.tezina != null ? { text: `   ·   ${s.tezina.toLocaleString("hr-HR")} kg`, color: siva } : ""], fontSize: 9.5, margin: [0, 8, 0, 3] },
    s.ponude.length ? {
      table: {
        headerRows: 1, dontBreakRows: true, widths: [30, "*", 50, 34, 52, 62, "*"],
        body: [zaglavlje(["Odab.", "Dobavljač", "Cijena", "Jed.", "Dodatak", "Ukupno", "Napomena"]), ...s.ponude.map((p) => [
          { text: p.odabrana ? "da" : "", fontSize: 8, bold: true },
          { text: p.dobavljac, fontSize: 8, bold: p.odabrana },
          { text: p.cijena.toLocaleString("hr-HR", { minimumFractionDigits: 2, maximumFractionDigits: 4 }), fontSize: 8, alignment: "right" },
          { text: p.jedinica, fontSize: 8 },
          { text: p.dodatak ? fmt(p.dodatak) : "", fontSize: 8, alignment: "right" },
          { text: p.ukupno == null ? "—" : fmt(p.ukupno), fontSize: 8, alignment: "right", bold: p.najjeftinija, color: p.najjeftinija ? "#1b7a2f" : "#000" },
          { text: p.napomena, fontSize: 7.5, color: siva },
        ])],
      },
      layout: raspored,
    } : { text: "Nema ponuda.", fontSize: 8, color: siva },
  ]);
  const usporedba = u.dobavljaci.length ? [
    { text: "Usporedba po dobavljačima", bold: true, fontSize: 10.5, margin: [0, 14, 0, 4], pageBreak: u.stavke.length > 6 ? "before" : undefined },
    {
      table: {
        headerRows: 1, dontBreakRows: true, widths: ["*", ...u.dobavljaci.map(() => Math.max(48, Math.min(90, Math.floor(560 / u.dobavljaci.length))))],
        body: [
          [{ text: "Stavka", bold: true, fillColor: "#f0f0f0", fontSize: 7.5 }, ...u.dobavljaci.map((d) => ({ text: d.naziv, bold: true, fillColor: "#f0f0f0", fontSize: 7, alignment: "right" }))],
          ...u.stavke.map((s, i) => {
            const red = u.matrica[i];
            const min = red.filter((v) => v != null).reduce((m, v) => (m == null || v < m ? v : m), null);
            return [{ text: s.naziv, fontSize: 7.5 }, ...red.map((v) => ({ text: v == null ? "—" : fmt(v), fontSize: 7.5, alignment: "right", bold: v != null && v === min, color: v != null && v === min ? "#1b7a2f" : "#000" }))];
          }),
          [{ text: "UKUPNO", bold: true, fontSize: 8 }, ...u.zbrojevi.map((z) => ({ text: fmt(z.iznos), bold: true, fontSize: 8, alignment: "right" }))],
          [{ text: "Ponuđeno stavki", fontSize: 7.5, color: siva }, ...u.zbrojevi.map((z) => ({ text: `${z.stavki} / ${u.brojStavki}`, fontSize: 7.5, color: siva, alignment: "right" }))],
        ],
      },
      layout: raspored,
    },
    { text: `Zbroj odabranih ponuda: ${fmt(u.odabrano)}   ·   Odab. = odabrana ponuda   ·   zeleno = najjeftinija za stavku (s dodatkom)`, fontSize: 7.5, color: siva, margin: [0, 6, 0, 0] },
  ] : [];
  const dd = {
    pageSize: "A4", pageOrientation: "landscape", pageMargins: [30, 30, 30, 34],
    info: { title: `Ponude dobavljača — Upit ${u.broj}`, author: tvrtka?.naziv || "" },
    defaultStyle: { font: "Roboto", fontSize: 9 },
    footer: (str, uk) => ({ text: `${tvrtka?.naziv || ""}   ·   Upit ${u.broj}   ·   ${str}/${uk}`, fontSize: 7, color: siva, alignment: "center", margin: [0, 10, 0, 0] }),
    content: [
      { columns: [{ text: `Ponude dobavljača — Upit ${u.broj}`, bold: true, fontSize: 13 }, { text: datumTekst ? `Datum upita: ${datumTekst}` : "", alignment: "right", fontSize: 9, color: siva }] },
      ...blokovi,
      ...usporedba,
    ],
  };
  const buffer = await pdfMake.createPdf(dd).getBuffer();
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}
