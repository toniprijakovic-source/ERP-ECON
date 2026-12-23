// Obračunski list kao PDF na njemačkom (vektorski tekst): Aufmaßblatt (samo količine + potpisi, ide kupcu na potvrdu) i Abrechnungsblatt
// (količina × E.P. × Fertig % = G.P., zbrojevi po grupi, Gesamt Summe, Bis jetzt fakturiert, iznos ovog računa). Raspored je isti kao u
// dosadašnjem Excelu "<RN>_Aufmaß, Abrechnungsblatt.xls". Izračun daje obracunSituacija.js (fakturirani list = njegova snimka).
import { ucitajPdfMake } from "./pdfNabave.js";
import { izracunLista, rimski, nalogaNaListu, tekstNaloga, jeRedakAuftraga, zaglavljeSProjektom, tekstPopustaGrupe } from "./obracunSituacija.js";

const de = (n, dec = 2) => (Number(n) || 0).toLocaleString("de-DE", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const deKol = (n) => (Number(n) || 0).toLocaleString("de-DE", { maximumFractionDigits: 3 });
export const datumDe = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}.${m[2]}.${m[1]}` : ""; };

export const naslovPdfObracuna = (vrsta, list) => {
  const osnovno = `${vrsta === "aufmass" ? "Aufmaßblatt" : "Abrechnungsblatt"} ${rimski(list?.rb)}`;
  return list?.konacni ? `${osnovno} – Schlussrechnung` : osnovno;
};
export const nazivDatotekePdfObracuna = (vrsta, list, projekt) =>
  `${String(projekt?.sifra || "RN").replace(/[\\/:*?"<>|]+/g, "-").trim()} ${naslovPdfObracuna(vrsta, list).replace(" – ", " ")} ${datumDe(list?.datum)}.pdf`.replace(/\s+/g, " ");

// Zaglavlje lista (i Rechnunga iz Fakture-IZVOZ): ispod BV ide broj narudžbe kupca (Auftrags-Nr.) — svi nalozi na koje se odnose stavke lista
// (glavni ugovor, Nachträge). Redak "Auftrags-Nr." iz zaglavlja tada se ne ponavlja (njegova oznaka ostaje, a broj je već u popisu naloga).
export function zaglavljeLista(obracun, list) {
  const nalozi = nalogaNaListu(obracun, list);
  const retciZaglavlja = (obracun?.zaglavlje || []).filter((z) => z.oznaka || z.tekst);
  if (!nalozi.length) return retciZaglavlja;
  const oznakaNaloga = (retciZaglavlja.find(jeRedakAuftraga) || {}).oznaka || "Auftrags-Nr.:";
  const zaglavlje = retciZaglavlja.filter((z) => !jeRedakAuftraga(z));
  const iBv = zaglavlje.findIndex((z) => /^\s*BV\b/i.test(z.oznaka || ""));
  zaglavlje.splice(iBv + 1, 0, { oznaka: oznakaNaloga, tekst: tekstNaloga(nalozi) });
  return zaglavlje;
}

// Čista funkcija: definicija dokumenta za pdfmake (testira se bez preglednika). vrsta = "aufmass" | "abrechnung".
export function definicijaPdfObracuna({ vrsta, obracun, list, tvrtka, projekt }) {
  const t = tvrtka || {};
  const cijene = vrsta !== "aufmass";
  const iz = izracunLista(obracun, list);
  const siva = "#555";
  const viseGrupa = iz.grupe.filter((g) => g.linije.length).length > 1;
  const brojStupaca = cijene ? 7 : 5;
  const prazno = (n) => Array.from({ length: n }, () => "");
  const zaglavljeTablice = (cijene ? ["Pos. Nr.", "Leistungsbeschreibung", "Menge", "Einheit", "E.P. (€)", "Fertig (%)", "G.P. (€)"] : ["Pos. Nr.", "Leistungsbeschreibung", "Menge", "Einheit", "Fertig (%)"])
    .map((x, i) => ({ text: x, bold: true, fillColor: "#EEF1F4", alignment: i >= 2 && i !== 3 ? "right" : "left" }));
  const tijelo = [zaglavljeTablice];
  iz.grupe.forEach((g) => {
    if (!g.linije.length) return;
    if (viseGrupa) tijelo.push([{ text: g.naziv || "", bold: true, colSpan: brojStupaca, margin: [0, 4, 0, 0] }, ...prazno(brojStupaca - 1)]);
    g.linije.forEach((l) => {
      if (l.tip === "naslov") { tijelo.push([{ text: l.pozicija || "", bold: true }, { text: l.opis || "", bold: true, colSpan: brojStupaca - 1 }, ...prazno(brojStupaca - 2)]); return; }
      const opis = [l.opis, l.dodatak].filter(Boolean).join(" ");
      const red = [{ text: l.prvi ? l.pozicija : "", noWrap: true }, opis, { text: deKol(l.kolicina), alignment: "right" }, l.jm || ""];
      // Aufmaßblatt pokazuje Fertig % kao i Abrechnungsblatt (količina 8 × 80 % — kupac potvrđuje i stupanj gotovosti).
      if (cijene) red.push({ text: de(l.cijena), alignment: "right" }, { text: `${deKol(l.posto)} %`, alignment: "right" }, { text: de(l.iznos), alignment: "right" });
      else red.push({ text: `${deKol(l.posto)} %`, alignment: "right" });
      tijelo.push(red);
    });
    if (cijene) tijelo.push([{ text: `Summe${viseGrupa && g.naziv ? ` ${g.naziv}` : ""}:`, bold: true, alignment: "right", colSpan: 6 }, ...prazno(5), { text: de(g.zbroj), bold: true, alignment: "right" }]);
    // Popust grupe (Nachlass) — stariji fakturirani listovi (snimka bez popusta) ostaju kakvi su bili.
    if (cijene && Number(g.popust) > 0) {
      tijelo.push([{ text: `${tekstPopustaGrupe(g)}:`, alignment: "right", colSpan: 6 }, ...prazno(5), { text: `-${de(g.popust)}`, alignment: "right" }]);
      tijelo.push([{ text: `Summe${viseGrupa && g.naziv ? ` ${g.naziv}` : ""} nach Nachlass:`, bold: true, alignment: "right", colSpan: 6 }, ...prazno(5), { text: de(g.neto), bold: true, alignment: "right" }]);
    }
  });
  const zbrojevi = [];
  if (cijene) {
    const red = (naziv, v, jako) => [{ text: naziv, alignment: "right", bold: jako }, { text: `${de(v)} €`, alignment: "right", bold: jako }];
    zbrojevi.push(red("Gesamt Summe:", iz.ukupno, !iz.prethodno));
    if (iz.prethodno || (Number(list?.rb) || 0) > 1) { zbrojevi.push(red("Bis jetzt fakturiert:", iz.prethodno, false)); zbrojevi.push(red("Gesamt:", iz.iznos, true)); }
  }
  const potpisi = {
    unbreakable: true, margin: [0, 36, 0, 0],
    columns: [
      { width: "*", stack: [{ text: "_______________________________" }, { text: `Unterschrift Fa. ${t.naziv || "Econ"}`, fontSize: 8.5, color: siva, margin: [0, 3, 0, 0] }] },
      { width: "*", stack: [{ text: "_______________________________" }, { text: `Unterschrift ${obracun?.auftraggeber || "Auftraggeber"}`, fontSize: 8.5, color: siva, margin: [0, 3, 0, 0] }] },
    ],
  };
  const naslov = naslovPdfObracuna(vrsta, list);
  const zaglavlje = zaglavljeLista({ ...obracun, zaglavlje: zaglavljeSProjektom(obracun?.zaglavlje, projekt) }, list); // BV/Gewerk iz projekta (Osnovni podaci)
  return {
    pageSize: "A4",
    pageMargins: [36, 36, 36, 44],
    defaultStyle: { font: "Roboto", fontSize: 9, color: "#111" },
    info: { title: `${naslov} ${projekt?.sifra || ""}`.trim(), author: t.naziv || "" },
    footer: (str, ukupno) => ({ margin: [36, 8, 36, 0], columns: [{ text: `${t.naziv || ""}${projekt?.sifra ? ` · ${projekt.sifra}` : ""}`, fontSize: 7, color: siva }, { text: `Seite ${str}/${ukupno}`, alignment: "right", fontSize: 7, color: siva }] }),
    content: [
      {
        columns: [
          { width: "*", stack: [{ text: t.naziv || "", bold: true, fontSize: 11 }, { text: [t.adresa, t.telefon, t.email].filter(Boolean).join(" · "), fontSize: 7.5, color: siva }] },
          { width: 150, text: `Datum: ${datumDe(list?.datum)}`, alignment: "right" },
        ],
        margin: [0, 0, 0, 12],
      },
      { table: { widths: [80, "*"], body: zaglavlje.map((z) => [{ text: z.oznaka || "", bold: true }, z.tekst || ""]) }, layout: "noBorders", margin: [0, 0, 0, 10] },
      { columns: [{ width: "*", text: naslov, bold: true, fontSize: 13 }, { width: 150, text: `Stand: ${datumDe(list?.datum)}`, alignment: "right", margin: [0, 3, 0, 0] }], margin: [0, 0, 0, 8] },
      {
        table: { headerRows: 1, widths: cijene ? [50, "*", 40, 34, 56, 44, 66] : [56, "*", 56, 50, 56], body: tijelo },
        layout: { hLineWidth: (i, node) => (i === 0 || i === 1 || i === node.table.body.length ? 0.8 : 0.3), vLineWidth: () => 0, hLineColor: () => "#9AA3AD", paddingTop: () => 2.5, paddingBottom: () => 2.5 },
      },
      ...(zbrojevi.length ? [{ table: { widths: ["*", 100], body: zbrojevi }, layout: "noBorders", margin: [0, 8, 0, 0] }] : []),
      // Kupci od 2027. traže da je obračun prije računa usuglašen s Bauleitungom — na listu se vidi tko je i kada potvrdio.
      ...(list?.potvrdio && list?.datumPotvrde ? [{ text: [{ text: "Mit der Bauleitung abgestimmt: ", color: siva }, { text: `${list.potvrdio}, ${datumDe(list.datumPotvrde)}`, bold: true }], fontSize: 8.5, margin: [0, 10, 0, 0] }] : []),
      ...(vrsta === "aufmass" ? [potpisi] : []),
    ],
  };
}

export async function napraviPdfObracuna(podaci) {
  const pdfMake = await ucitajPdfMake();
  const buffer = await pdfMake.createPdf(definicijaPdfObracuna(podaci)).getBuffer();
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}
