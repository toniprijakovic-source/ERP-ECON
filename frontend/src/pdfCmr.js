// PDF CMR-a (međunarodni tovarni list) — isti obrazac kao ispis CMR-a u aplikaciji (cmrStranicaHtml u App.jsx): tri primjerka
// (pošiljatelj, primatelj, prijevoznik), polja 1–24 na istim mjestima na A4 (595 × 842 pt). Služi za spremanje u mapu
// Podloge\CMR-ispunjeno na Z: (dokumentiZ.js). Sve vrijednosti dolaze već pripremljene iz aplikacije.
import { ucitajPdfMake } from "./pdfNabave";

export const CMR_PRIMJERCI = [
  "Primjerak 1 — pošiljatelj / Exemplar 1 — Absender / Copy 1 — Sender",
  "Primjerak 2 — primatelj / Exemplar 2 — Empfänger / Copy 2 — Consignee",
  "Primjerak 3 — prijevoznik / Exemplar 3 — Frachtführer / Copy 3 — Carrier",
];
const MALI = 5.6;

// Tekst na zadanom mjestu (x, y u pt), po želji ograničen na širinu w.
const tekstNa = (x, y, w, sadrzaj, stil = {}) => ({ absolutePosition: { x, y }, columns: [{ width: w, text: sadrzaj, ...stil }] });
const oznaka = (x, y, w, de, en) => tekstNa(x, y, w, [{ text: `${de}\n`, color: "#222" }, { text: en, color: "#444" }], { fontSize: MALI, lineHeight: 1.15 });

// v = { posiljatelj, primatelj, prijevoznik, mjestoIsporuke, mjestoPreuzimanja, napomenePrijevoznika, dokumenti, oznake, brojKoleta,
//       vrstaPakiranja, opisRobe, statistickiBroj, tezina, volumen, upute, uvjetIsporuke, placanjeVozarine, mjestoIzdavanja, datumTekst,
//       posebniDogovori, izradio, broj }
function stranica(v, naslovPrimjerka, prva) {
  const linije = []; // canvas cijele stranice
  const tekstovi = [];
  const kutija = (n, de, en, x, y, w, h, vrijednost, o = {}) => {
    linije.push({ type: "rect", x, y, w, h, lineWidth: o.teska ? 1.6 : 0.8 });
    tekstovi.push(tekstNa(x + 3, y + 2, 11, n, { fontSize: 7, bold: true }), oznaka(x + 14, y + 2, w - 17, de, en));
    if (vrijednost) tekstovi.push(tekstNa(x + (o.lijevo ?? 5), y + (o.vrh ?? 22), w - (o.lijevo ?? 5) - 4, String(vrijednost), { fontSize: o.velicina || 9.5, lineHeight: 1.2 }));
  };
  // crne trake gore i dolje
  linije.push({ type: "rect", x: 0, y: 0, w: 595, h: 24, color: "#000" }, { type: "rect", x: 0, y: 800, w: 595, h: 42, color: "#000" });
  tekstovi.push(tekstNa(32, 8, 540, naslovPrimjerka, { fontSize: 8, color: "#fff" }));

  kutija("1", "Absender (Name, Adresse, Land)", "Sender (name, address, country)", 32, 40, 295, 64, v.posiljatelj);
  // zaglavlje CMR
  linije.push({ type: "rect", x: 327, y: 40, w: 240, h: 64, lineWidth: 0.8 }, { type: "rect", x: 531, y: 43, w: 30, h: 14, r: 7, lineWidth: 1 });
  tekstovi.push(
    tekstNa(332, 43, 190, "INTERNATIONALER FRACHTBRIEF\nINTERNATIONAL CONSIGNMENT NOTE", { fontSize: 7.5, bold: true, lineHeight: 1.15 }),
    tekstNa(531, 46, 30, "CMR", { fontSize: 8, bold: true, alignment: "center" }),
    tekstNa(327, 60, 234, `№ ${v.broj || ""}`, { fontSize: 10, bold: true, alignment: "right" }),
    tekstNa(332, 72, 112, "Diese Beförderung unterliegt, unbeschadet anders lautender Bestimmungen, dem Übereinkommen über den Vertrag über den internationalen Güterkraftverkehr (CMR).", { fontSize: MALI, lineHeight: 1.15 }),
    tekstNa(449, 72, 114, "This carriage is subject, notwithstanding any clause to the contrary, to the Convention on the Contract for the international Carriage of goods by road (CMR).", { fontSize: MALI, lineHeight: 1.15 }),
  );
  kutija("2", "Empfänger (Name, Adresse, Land)", "Consignee (name, address, country)", 32, 104, 295, 62, v.primatelj);
  kutija("16", "Frachtführer (Name, Adresse, Land)", "Carrier (name, address, country)", 327, 104, 240, 62, v.prijevoznik, { teska: true });
  kutija("3", "Auslieferort des Gutes (Ort, Land)", "Place of delivery of the goods (place, country)", 32, 166, 295, 62, v.mjestoIsporuke);
  kutija("17", "Nachfolgender Frachtführer (Name, Adresse, Land)", "Successive carriers (name, address, country)", 327, 166, 240, 62, "");
  kutija("4", "Ort und Datum der Übernahme des Gutes (Ort, Land, Datum)", "Place and date of taking over the goods (place, country, date)", 32, 228, 295, 48, v.mjestoPreuzimanja);
  kutija("18", "Vorbehalte und Bemerkungen der Frachtführer", "Carrier's reservations and observations", 327, 228, 240, 90, v.napomenePrijevoznika, { teska: true });
  kutija("5", "Beigefügte Dokumente", "Documents attached", 32, 276, 295, 42, v.dokumenti, { vrh: 17 });

  // roba (6–12)
  const kolone = [[0, 98, "6", "Kennzeichen u. Nummern", "Marks and Nos"], [98, 84, "7", "Anzahl der Pakete", "Number of packages"], [182, 88, "8", "Art der Verpackung", "Method of packing"], [270, 86, "9", "Bezeichnung des Gutes*", "Nature of the goods*"], [356, 58, "10", "Statistiknr.", "Statistical nr."], [414, 54, "11", "Bruttogew. kg", "Gross weight kg"], [468, 67, "12", "Volumen in m³", "Volume in m³"]];
  const robaV = [v.oznake, v.brojKoleta, v.vrstaPakiranja, v.opisRobe, v.statistickiBroj, v.tezina, v.volumen];
  linije.push({ type: "rect", x: 32, y: 318, w: 535, h: 176, lineWidth: 0.8 }, { type: "line", x1: 32, y1: 472, x2: 567, y2: 472, lineWidth: 0.8 });
  kolone.forEach(([dx, w, n, de, en], i) => {
    const x = 32 + dx;
    if (i > 0) linije.push({ type: "line", x1: x, y1: 318, x2: x, y2: 472, lineWidth: 0.8 });
    tekstovi.push(tekstNa(x + 3, 320, 11, n, { fontSize: 7, bold: true }), oznaka(x + 14, 320, w - 17, de, en));
    if (robaV[i]) tekstovi.push(tekstNa(x + 3, 344, w - 6, String(robaV[i]), { fontSize: 9, lineHeight: 1.2 }));
  });
  tekstovi.push(tekstNa(36, 474, 525, "UN-Nr. / UN No.      Ben. s. Nr. 9 / name s. nr. 9      Gefahrzettelmuster-Nr. / Hazard label sample no.      Verp.-Grp. / Pack. group     (*Bei gefährlichen Gütern: Klasse, UN-Nr., Verpackungsgruppe — In case of dangerous goods: class, UN number, packing group)", { fontSize: MALI, lineHeight: 1.15 }));

  kutija("13", "Anweisungen des Absenders (Zoll-, amtl. Behandlungen, Sondervorschriften, etc.)", "Sender's instructions (customs and other formalities)", 32, 494, 295, 134, v.upute);
  // 19 — naknade (prazna mreža, popunjava se ručno)
  const bx = 327, by = 494;
  linije.push({ type: "rect", x: bx, y: by, w: 240, h: 134, lineWidth: 0.8 }, { type: "line", x1: bx, y1: by + 26, x2: bx + 240, y2: by + 26, lineWidth: 0.8 });
  tekstovi.push(
    tekstNa(bx + 3, by + 2, 11, "19", { fontSize: 7, bold: true }),
    tekstNa(bx + 62, by + 3, 60, "Zu bezahlen vom\nTo be paid by", { fontSize: MALI, bold: true, lineHeight: 1.15 }),
    tekstNa(bx + 122, by + 3, 58, "Absender\nSender", { fontSize: MALI, alignment: "center", lineHeight: 1.15 }),
    tekstNa(bx + 150, by + 3, 50, "Währung\nCurrency", { fontSize: MALI, alignment: "center", lineHeight: 1.15 }),
    tekstNa(bx + 200, by + 3, 40, "Empfänger\nConsignee", { fontSize: MALI, alignment: "center", lineHeight: 1.15 }),
  );
  ["Fracht|Carriage", "Ermäßigung|Reductions", "Zwischensumme|Balance", "Zuschläge|Supplement charges", "Nebengebühren|Additional charges", "Sonstiges|Miscellaneous", "Gesamtbetrag|Total to be paid"].forEach((r, i) => {
    const [de, en] = r.split("|");
    const top = by + 30 + i * 13.5;
    linije.push({ type: "line", x1: bx, y1: top, x2: bx + 240, y2: top, lineWidth: 0.8 });
    tekstovi.push(tekstNa(bx + 3, top + 1, 58, `${de}\n${en}`, { fontSize: 5.2, lineHeight: 0.95 }));
  });
  [61, 121, 149, 177, 205].forEach((dx) => linije.push({ type: "line", x1: bx + dx, y1: by + 26, x2: bx + dx, y2: by + 122, lineWidth: 0.8 }));

  kutija("14", "Rückerstattung", "Cash on delivery", 32, 628, 535, 24, v.uvjetIsporuke, { vrh: 8, lijevo: 90 });
  kutija("15", "Frachtzahlungsanweisungen", "Instruction as to payment carriage", 32, 652, 295, 36, "");
  const x = (oznaceno) => (oznaceno ? "X" : "  ");
  tekstovi.push(tekstNa(46, 669, 270, [{ text: "Frei / Carriage paid: " }, { text: x(v.placanjeVozarine === "frei"), bold: true }, { text: "        Unfrei / Carriage forward: " }, { text: x(v.placanjeVozarine === "unfrei"), bold: true }], { fontSize: MALI }));
  kutija("21", "Ausgefertigt in", "Established in", 32, 688, 295, 26, "");
  tekstovi.push(tekstNa(94, 695, 100, v.mjestoIzdavanja || "", { fontSize: 10 }), tekstNa(202, 693, 30, "am / on", { fontSize: MALI }), tekstNa(232, 695, 90, v.datumTekst || "", { fontSize: 10 }));
  kutija("20", "Besondere Vereinbarungen", "Special agreements", 327, 652, 240, 62, v.posebniDogovori);
  kutija("22", "Signatur und Stempel des Absenders", "Signature and stamp of the sender", 32, 714, 215, 84, v.izradio, { vrh: 24, velicina: 10 });
  tekstovi.push(tekstNa(46, 781, 195, "Signatur und Stempel des Absenders\nSignature and stamp of the sender", { fontSize: MALI, lineHeight: 1.15 }));
  kutija("23", "Unterschrift und Stempel des Frachtführers", "Signature and stamp of the carrier", 247, 714, 190, 84, "", { teska: true });
  kutija("24", "Gut empfangen", "Goods received", 437, 714, 130, 84, "");
  tekstovi.push(
    tekstNa(442, 734, 120, "Ort / Place", { fontSize: MALI }),
    tekstNa(442, 748, 120, "am / on", { fontSize: MALI }),
    tekstNa(442, 781, 122, "Unterschrift und Stempel des Empfängers\nSignature and stamp of the consignee", { fontSize: MALI, lineHeight: 1.15 }),
    tekstNa(32, 806, 540, "Das CMR/IRU/Polen-Modell von 1976 für den internationalen Straßenverkehr entspricht den Regelungen der Internationalen Straßenverkehrsunion /IRU/.\nThe 1976 CMR/IRU/Poland model for international road transport complies with the rules of the International Road Transport Union /IRU/.", { fontSize: 5.8, color: "#fff", lineHeight: 1.4 }),
  );
  return [
    ...(prva ? [] : [{ text: "", pageBreak: "before" }]),
    { canvas: linije, absolutePosition: { x: 0, y: 0 } },
    ...tekstovi,
  ];
}

export function definicijaPdfCmr(v) {
  return {
    pageSize: "A4",
    pageMargins: [0, 0, 0, 0],
    defaultStyle: { font: "Roboto", fontSize: 9.5, color: "#000" },
    info: { title: `CMR ${v.broj || ""}`, author: v.autor || "" },
    content: CMR_PRIMJERCI.flatMap((naslov, i) => stranica(v, naslov, i === 0)),
  };
}

export async function napraviPdfCmr(v) {
  const pdfMake = await ucitajPdfMake();
  const buffer = await pdfMake.createPdf(definicijaPdfCmr(v)).getBuffer();
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}
