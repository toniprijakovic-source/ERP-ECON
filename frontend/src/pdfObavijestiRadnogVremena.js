// PDF "OBAVIJEST O RADNOM VREMENU" za oglasnu ploču — isti izgled kao dosadašnji Word predložak: A4 položeno, logotip s djelatnošću gore lijevo,
// veliki naslov, redak "- 03.10.2026. – RADNA SUBOTA" (ili razdoblje produženog radnog vremena) i tablica imena obveznih radnika u dva stupca
// (s praznim recima za dopisivanje rukom), ili "OBAVEZNO ZA SVE ZAPOSLENIKE". Podatke priprema App.jsx (obavijestiRadnogVremena.js).
import { ucitajPdfMake } from "./pdfNabave.js";

const PLAVA = "#2E3E8C";
const OKVIR = "#222";

// podaci = { datumi, opis, radnoVrijeme, napomena, obavezniSvi, imena: ["Prezime Ime", …], logo (data URL ili ""), tvrtka, izdao, izdano }
export function definicijaPdfObavijesti(podaci) {
  const t = podaci.tvrtka || {};
  const imena = podaci.imena || [];
  // Više imena → tri stupca, manja slova i zbijeniji naslov, da sve stane na jednu stranicu (radiona i kooperanti zajedno ≈ 45 ljudi).
  // Jedan prazan redak za dopisivanje rukom ostaje dok popis nije predug; najmanje 6 redaka kao u predlošku.
  const stupaca = imena.length > 45 ? 4 : imena.length > 24 ? 3 : 2;
  const punih = Math.ceil(imena.length / stupaca);
  const redaka = Math.max(6, punih + (punih < 16 ? 1 : 0));
  const zbijeno = redaka > 9;
  const velicina = redaka > 15 ? 11 : zbijeno ? 12 : 14;
  const sirina = { 2: 250, 3: 215, 4: 178 }[stupaca];
  const tijelo = Array.from({ length: redaka }, (_, r) => Array.from({ length: stupaca }, (_, s) => ({ text: imena[r * stupaca + s] || " ", alignment: "center", fontSize: velicina })));

  const zaglavlje = {
    width: 250,
    stack: [
      ...(podaci.logo ? [{ image: podaci.logo, width: zbijeno ? 170 : 210, alignment: "center", margin: [0, 0, 0, 4] }] : [{ text: t.naziv || "ECON d.o.o.", bold: true, fontSize: 18, alignment: "center", color: PLAVA }]),
      { text: "Projektiranje, izrada i montaža metalnih konstrukcija i\nventiliranih fasada", fontSize: 8.5, color: PLAVA, alignment: "center", lineHeight: 1.15 },
    ],
  };

  // Redak s datumom, radno vrijeme i "OBAVEZNO ZA SVE ZAPOSLENIKE" pišu se istim slovima: podebljano i iste veličine (želja korisnika 11.12.2026).
  const RETKA = zbijeno ? 19 : 24;
  const popis = podaci.obavezniSvi
    ? { text: "OBAVEZNO ZA SVE ZAPOSLENIKE", bold: true, fontSize: RETKA, alignment: "center", margin: [0, 30, 0, 0] }
    : {
      margin: [0, zbijeno ? 14 : 26, 0, 0],
      columns: [
        { width: "*", text: "" },
        {
          width: "auto",
          table: { widths: Array(stupaca).fill(sirina), body: tijelo, dontBreakRows: true },
          layout: { hLineWidth: () => 0.7, vLineWidth: () => 0.7, hLineColor: () => OKVIR, vLineColor: () => OKVIR, paddingTop: () => 1.5, paddingBottom: () => 1.5 },
        },
        { width: "*", text: "" },
      ],
    };

  return {
    pageSize: "A4",
    pageOrientation: "landscape",
    pageMargins: [40, 30, 40, 34],
    defaultStyle: { font: "Roboto", fontSize: 12, color: "#000" },
    info: { title: `Obavijest o radnom vremenu – ${podaci.datumi} ${podaci.opis}`, author: t.naziv || "" },
    footer: () => ({
      margin: [40, 8, 40, 0], fontSize: 7.5, color: "#777",
      text: [podaci.izdano ? `Izdano ${podaci.izdano}` : "", podaci.izdao ? ` · ${podaci.izdao}` : ""].join(""),
    }),
    content: [
      { columns: [zaglavlje, { width: "*", text: "" }] },
      { text: "OBAVIJEST O RADNOM VREMENU", bold: true, fontSize: zbijeno ? 28 : 34, alignment: "center", margin: [0, zbijeno ? 10 : 26, 0, 0] },
      { text: `- ${podaci.datumi} – ${podaci.opis}`, bold: true, fontSize: RETKA, alignment: "center", margin: [0, zbijeno ? 12 : 30, 0, 0] },
      ...(podaci.radnoVrijeme ? [{ text: `Radno vrijeme: ${podaci.radnoVrijeme}`, bold: true, fontSize: RETKA, alignment: "center", margin: [0, zbijeno ? 4 : 8, 0, 0] }] : []),
      popis,
      ...(podaci.napomena ? [{ text: podaci.napomena, fontSize: zbijeno ? 11 : 13, alignment: "center", margin: [60, zbijeno ? 8 : 18, 60, 0] }] : []),
    ],
  };
}

export async function napraviPdfObavijestiRadnogVremena(podaci) {
  const pdfMake = await ucitajPdfMake();
  const buffer = await pdfMake.createPdf(definicijaPdfObavijesti(podaci)).getBuffer();
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}
