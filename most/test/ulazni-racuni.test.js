// Ulazni računi: čitanje UBL računa i odobrenja, preuzimanje iz (probne) Konplastove mape samo čitanjem, isti XML se ne šalje dvaput,
// stari računi se preskaču, spajanje originala s pečatom i stranicom raspodjele, spremanje u Fakture\Ovjereni računi\<god>-<mm>.
// Svi podaci su izmišljeni.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { procitajUlazniRacun, obradiUlazneRacune, spojiOvjereni, obradiOvjereneRacune } from "../lib/ulazni-racuni.js";
import { Greska } from "../lib/pretvori.js";

let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };
const baza = fs.mkdtempSync(path.join(os.tmpdir(), "econ-ulazni-"));

const pdfStranica = async (sirina, visina, tekst) => {
  const d = await PDFDocument.create();
  const s = d.addPage([sirina, visina]);
  s.drawText(tekst, { x: 10, y: visina - 20, size: 10, font: await d.embedFont(StandardFonts.Helvetica) });
  return Buffer.from(await d.save());
};
const xmlRacuna = ({ broj = "1-26-100-20-33", datum = "2026-11-28", korijen = "Invoice", pdf = null, iznos = "200.00" } = {}) => {
  const linija = korijen === "Invoice" ? "InvoiceLine" : "CreditNoteLine";
  const kol = korijen === "Invoice" ? "InvoicedQuantity" : "CreditedQuantity";
  return `<?xml version="1.0" encoding="UTF-8"?>
<${korijen} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${korijen}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>${broj}</cbc:ID><cbc:IssueDate>${datum}</cbc:IssueDate><cbc:DueDate>2026-12-28</cbc:DueDate>
  <cbc:Note>Izmišljena napomena</cbc:Note><cbc:Note>Vaša narudžba NAR-2026-076</cbc:Note>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cac:OrderReference><cbc:ID>e-mail 16.11.</cbc:ID></cac:OrderReference>
  ${pdf ? `<cac:AdditionalDocumentReference><cbc:ID>1</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="application/pdf" filename="racun.pdf">${pdf.toString("base64")}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>` : ""}
  <cac:AccountingSupplierParty><cac:Party><cbc:EndpointID schemeID="9934">12345678903</cbc:EndpointID>
    <cac:PostalAddress><cbc:StreetName>Izmišljena 1</cbc:StreetName><cbc:CityName>Čakovec</cbc:CityName><cbc:PostalZone>40000</cbc:PostalZone></cac:PostalAddress>
    <cac:PartyTaxScheme><cbc:CompanyID>HR12345678903</cbc:CompanyID></cac:PartyTaxScheme>
    <cac:PartyLegalEntity><cbc:RegistrationName>Izmišljeni čelik d.o.o.</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">50.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="EUR">${iznos}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="EUR">250.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="EUR">250.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:${linija}><cbc:ID>1</cbc:ID><cbc:${kol} unitCode="KGM">100</cbc:${kol}><cbc:LineExtensionAmount currencyID="EUR">190.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>CIJEV 60X60X3 S235</cbc:Name><cac:SellersItemIdentification><cbc:ID>045789</cbc:ID></cac:SellersItemIdentification><cac:ClassifiedTaxCategory><cbc:Percent>25</cbc:Percent></cac:ClassifiedTaxCategory></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">1.90</cbc:PriceAmount></cac:Price></cac:${linija}>
  <cac:${linija}><cbc:ID>2</cbc:ID><cbc:${kol} unitCode="H87">10</cbc:${kol}><cbc:LineExtensionAmount currencyID="EUR">10.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>VIJAK M12</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="EUR">1.00</cbc:PriceAmount></cac:Price></cac:${linija}>
</${korijen}>`;
};

try {
  const originalPdf = await pdfStranica(595, 842, "Izmisljeni racun 1-26-100");

  // ---------- Čitanje ----------
  const r = procitajUlazniRacun(xmlRacuna({ pdf: originalPdf }));
  provjeri(r.vrsta === "racun" && r.broj === "1-26-100-20-33" && r.datum === "2026-11-28" && r.dospijece === "2026-12-28", "osnovni podaci računa");
  provjeri(r.dobavljac.oib === "12345678903" && r.dobavljac.naziv === "Izmišljeni čelik d.o.o." && /Čakovec/.test(r.dobavljac.adresa), "dobavljač: OIB (bez HR) i naziv");
  provjeri(r.iznosi.neto === 200 && r.iznosi.pdv === 50 && r.iznosi.ukupno === 250, "iznosi");
  provjeri(r.stavke.length === 2 && r.stavke[0].jm === "kg" && r.stavke[0].kolicina === 100 && r.stavke[0].iznos === 190 && r.stavke[0].sifra === "045789" && r.stavke[1].jm === "kom", "stavke s jedinicama (KGM → kg, H87 → kom)");
  provjeri(r.narudzbaRef === "e-mail 16.11." && /NAR-2026-076/.test(r.napomena), "referenca i napomene");
  provjeri(r.pdf && r.pdf.bajtovi.equals(originalPdf), "ugrađeni PDF izvađen");
  const odobrenje = procitajUlazniRacun(xmlRacuna({ korijen: "CreditNote" }));
  provjeri(odobrenje.vrsta === "odobrenje" && odobrenje.iznosi.neto === -200 && odobrenje.stavke[0].iznos === -190 && odobrenje.stavke[0].kolicina === 100, "odobrenje (CreditNote): iznosi negativni, količina ostaje");
  let e = null; try { procitajUlazniRacun("<a><b></a>"); } catch (x) { e = x; }
  provjeri(e instanceof Greska, "neispravan XML → Greska");
  e = null; try { procitajUlazniRacun("<Narudzba/>"); } catch (x) { e = x; }
  provjeri(e instanceof Greska && /nije račun/.test(e.message), "XML koji nije račun → Greska");

  // ---------- Preuzimanje iz (probne) Konplastove mape ----------
  const konplast = path.join(baza, "Konplast", "1");
  const ufa = path.join(konplast, String(new Date().getFullYear()), "Dokumenti_UFA", "UFA");
  const mapa1 = path.join(ufa, "001491"), mapa2 = path.join(ufa, "001492"), mapa3 = path.join(ufa, "001493");
  [mapa1, mapa2, mapa3].forEach((m) => fs.mkdirSync(m, { recursive: true }));
  fs.writeFileSync(path.join(mapa1, "176456221.xml"), xmlRacuna({ pdf: originalPdf }));
  fs.writeFileSync(path.join(mapa1, "PRIMKA 510.pdf"), await pdfStranica(595, 842, "primka"));
  fs.writeFileSync(path.join(mapa3, "100.xml"), xmlRacuna({ broj: "STARI-1", datum: "2025-01-10" }));
  const sadrzajPrije = JSON.stringify([mapa1, mapa2, mapa3].map((m) => fs.readdirSync(m).map((f) => [f, fs.statSync(path.join(m, f)).size])));
  const pozivi = [];
  const pdfovi = [];
  let od = null;
  const api = async (metoda, ruta, tijelo) => {
    pozivi.push({ metoda, ruta, tijelo });
    if (ruta === "/api/most/ulazni-racuni/postavke") return { od };
    if (ruta === "/api/most/ulazni-racuni") return { id: `id-${tijelo.izvorKljuc.split("/").pop()}`, stanje: pozivi.filter((p) => p.tijelo?.sazetak === tijelo.sazetak).length > 1 ? "isti" : "novi", trebaPdf: !pdfovi.some((p) => p.ruta.includes(tijelo.izvorKljuc.split("/").pop())) };
    throw new Error(`neočekivano ${ruta}`);
  };
  const posaljiPdf = async (ruta, bajtovi) => { pdfovi.push({ ruta, bajtovi }); return { ok: true }; };
  const okolina = { korijenKonplasta: konplast, datotekaStanjaUlaznih: path.join(baza, "ulazni-racuni-stanje.json") };
  let n = await obradiUlazneRacune(api, posaljiPdf, okolina);
  provjeri(n === 0 && pozivi.length === 1, "bez datuma u ERP-u: ništa se ne preuzima");
  od = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  n = await obradiUlazneRacune(api, posaljiPdf, okolina);
  const poslani = pozivi.filter((p) => p.ruta === "/api/most/ulazni-racuni");
  provjeri(n === 1 && poslani.length === 1 && poslani[0].tijelo.izvorKljuc.endsWith("/UFA/001491"), "preuzet jedan račun (mapa bez XML-a čeka, stari račun iz 2025. preskočen)");
  provjeri(poslani[0].tijelo.racun.primke[0] === "510" && poslani[0].tijelo.racun.pdf === undefined && /^[a-f0-9]{64}$/.test(poslani[0].tijelo.sazetak), "šalje se broj primke i sažetak; PDF ide zasebno");
  provjeri(pdfovi.length === 1 && pdfovi[0].bajtovi.equals(originalPdf), "PDF poslan kao bajtovi");
  n = await obradiUlazneRacune(api, posaljiPdf, okolina);
  provjeri(n === 0 && pozivi.filter((p) => p.ruta === "/api/most/ulazni-racuni").length === 1, "drugi krug: ništa se ne šalje ponovno");
  fs.writeFileSync(path.join(mapa2, "200.xml"), xmlRacuna({ broj: "2-26-7", pdf: originalPdf }));
  n = await obradiUlazneRacune(api, posaljiPdf, okolina);
  provjeri(n === 1 && pozivi.filter((p) => p.ruta === "/api/most/ulazni-racuni").at(-1).tijelo.racun.broj === "2-26-7", "XML koji je naknadno stigao u mapu → poslan");
  const sadrzajPoslije = JSON.stringify([mapa1, mapa2, mapa3].map((m) => fs.readdirSync(m).filter((f) => f !== "200.xml").map((f) => [f, fs.statSync(path.join(m, f)).size])));
  provjeri(sadrzajPrije === sadrzajPoslije, "u Konplastovoj mapi ništa nije zapisano ni promijenjeno");

  // ---------- Spajanje i spremanje na Z: ----------
  const pecat = await pdfStranica(200, 60, "OVJERENO");
  const raspodjela = await pdfStranica(595, 842, "Raspodjela");
  const s = await spojiOvjereni({ original: originalPdf, pecat, raspodjela });
  const spojeni = await PDFDocument.load(s.bajtovi);
  provjeri(spojeni.getPageCount() === 2 && !s.upozorenje, "original (1) + stranica raspodjele (1), pečat na prvoj stranici");
  const s2 = await spojiOvjereni({ original: null, pecat, raspodjela });
  provjeri((await PDFDocument.load(s2.bajtovi)).getPageCount() === 1 && /Konplastu/.test(s2.upozorenje), "bez originala: samo stranica ovjere + upozorenje");
  const s3 = await spojiOvjereni({ original: Buffer.from("%PDF-1.4 pokvaren"), pecat, raspodjela });
  provjeri((await PDFDocument.load(s3.bajtovi)).getPageCount() === 1 && /ne može spojiti/.test(s3.upozorenje), "pokvaren original: samo stranica ovjere + upozorenje");

  const korijenZ = path.join(baza, "Z", "ECON_{godina}", "ECON_{godina}");
  fs.mkdirSync(path.join(baza, "Z", "ECON_2026", "ECON_2026"), { recursive: true });
  const rezultati = [];
  const api2 = async (metoda, ruta, tijelo) => {
    if (ruta === "/api/most/ulazni-racuni/za-z") return { racuni: [{ id: "r1", verzija: 1, naziv: "2026-11-28_Izmišljeni čelik d.o.o_1-26-100-20-33.pdf", godina: 2026, mjesec: "11", nacin: "novi" }] };
    if (ruta.endsWith("/z-rezultat")) { rezultati.push(tijelo); return { ok: true }; }
    throw new Error(`neočekivano ${ruta}`);
  };
  const bajtovi = async (ruta) => (ruta.endsWith("/original") ? originalPdf : ruta.endsWith("/pecat") ? pecat : raspodjela);
  await obradiOvjereneRacune(api2, bajtovi, { korijenDokumenata: korijenZ, probno: false, postavke: {} });
  const ocekivano = path.join(baza, "Z", "ECON_2026", "ECON_2026", "Econ_2026_Fakture", "Ovjereni računi", "2026-11", "2026-11-28_Izmišljeni čelik d.o.o_1-26-100-20-33.pdf");
  provjeri(rezultati[0]?.status === "spremljeno" && rezultati[0]?.putanja === ocekivano && fs.existsSync(ocekivano) && rezultati[0]?.verzija === 1, "spremljeno u Fakture\\Ovjereni računi\\2026-11 (mapa stvorena)");
  await obradiOvjereneRacune(async (m, ruta, t) => (ruta.endsWith("/za-z") ? { racuni: [{ id: "r1", verzija: 2, naziv: "2026-11-28_Izmišljeni čelik d.o.o_1-26-100-20-33.pdf", godina: 2026, mjesec: "11", nacin: "revizija" }] } : (rezultati.push(t), { ok: true })), async (ruta) => (ruta.endsWith("/pecat") ? await pdfStranica(200, 60, "OVJERENO 2") : ruta.endsWith("/original") ? originalPdf : raspodjela), { korijenDokumenata: korijenZ, probno: false, postavke: {} });
  provjeri(rezultati[1]?.status === "spremljeno" && rezultati[1]?.putanja.endsWith("_rev1.pdf") && fs.existsSync(ocekivano), "ponovna ovjera → _rev1, prvi ostaje");
  await obradiOvjereneRacune(async (m, ruta, t) => (ruta.endsWith("/za-z") ? { racuni: [{ id: "r2", verzija: 1, naziv: "x.pdf", godina: 2026, mjesec: "13", nacin: "novi" }] } : (rezultati.push(t), { ok: true })), bajtovi, { korijenDokumenata: korijenZ, probno: false, postavke: {} });
  provjeri(rezultati[2]?.status === "greska" && /mjesec/.test(rezultati[2]?.poruka), "neispravan mjesec → greška, ništa ne piše");
} catch (e) {
  console.error(e);
  neuspjeh++;
} finally {
  fs.rmSync(baza, { recursive: true, force: true });
}
console.log(neuspjeh ? `\n${neuspjeh} provjera NIJE prošlo.` : "\nSve provjere ulaznih računa prošle.");
process.exit(neuspjeh ? 1 : 0);
