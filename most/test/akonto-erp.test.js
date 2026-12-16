// A-Konto iz ERP-a (varijanta B, 16.12.2026.): XRechnung (386) se slaže iz podataka avansa u ERP-u (racunErp), bez Konplastovog XML-a; Konplast IP
// s istim brojem samo se uspoređuje (poruka / UPOZORENJE). Kumulativ.json se za ERP avans ne stvara (kumulativ je u ERP obračunu).
// Uz to: popis avansnih računa u Konplastu (IP) i mape PREDUJAM za ERP (lib/avansi-konplast.js). Privremene mape i izmišljeni podaci.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import { Greska, izradi } from "../lib/pretvori.js";
import { racunIzErpa, usporediSKonplastom } from "../lib/akonto-erp.js";
import { obradi } from "../lib/obradi.js";
import { popisIp, popisPredujma, obradiAvanseKonplasta } from "../lib/avansi-konplast.js";

const mapa = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };
const baca = (fn) => { try { fn(); return null; } catch (e) { return e; } };
const god = new Date().getFullYear();

// Kakav racunErp šalje backend (akonto.js → racunErpAvansa); izmišljeni kupac i tvrtka.
const racunErp = {
  broj: "10/1/3", datum: `${god}-12-11`, vrijeme: "09:15", dospijece: `${god}-12-11`, opis: "Balkonanlage - Vorauszahlung", iznos: 25000, postotak: 25, osnovica: 100000, napomena: "",
  bisJetzt: 0, sifra: "RN 170-950", bv: "Musterstraße 1, Hamburg",
  kupac: { naziv: "Muster Bau GmbH", ulica: "Musterweg 2", posta: "22047", grad: "Hamburg", drzava: "DE", pdv: "DE123456789" },
  prodavatelj: { naziv: "Primjer d.o.o.", ulica: "Ulica 1", posta: "40000", grad: "Čakovec", drzava: "HR", pdvId: "HR12345678903", oib: "12345678903", email: "racuni@example.com", kontakt: "Test Osoba" },
  iban: "HR1210010051863000160", swift: "TESTHR2X", nedostaje: [],
};
const r = racunIzErpa(racunErp);
provjeri(r.tip === "386" && r.broj === "10/1/3" && r.linije.length === 1 && r.linije[0].iznos === 25000 && r.linije[0].porez === "K" && r.kupac.pdvKandidati[0] === "DE123456789", "racunIzErpa: avansni račun 386, jedna stavka, kupac s PDV brojem");
provjeri(r.napomena.includes("BV: Musterstraße 1, Hamburg") && r.napomena.includes("Projekt: RN 170-950") && r.dospijece === `${god}-12-11`, "racunIzErpa: BV i projekt u napomeni, Zahlungsziel = datum");
const e1 = baca(() => racunIzErpa({ ...racunErp, nedostaje: ["PDV broj kupca"] }));
provjeri(e1 instanceof Greska && /PDV broj kupca/.test(e1.message), "racunIzErpa: što nedostaje u ERP-u → jasna greška");
provjeri(baca(() => racunIzErpa({ ...racunErp, iznos: 0 })) instanceof Greska, "racunIzErpa: iznos 0 → greška");

const pdfAkonto = Buffer.from(await (await PDFDocument.create()).save());
const postavke = JSON.parse(fs.readFileSync(path.join(mapa, "postavke.json"), "utf8"));
const obracun = { auftragsNr: "4500999", list: {}, gesamtauftrag: 100000, vorauszahlung: { postotak: 25, osnovica: 100000, iznos: 25000 }, prilozi: [{ vrsta: "akonto", naziv: "RN 170-950 A-Konto Rechnung 10-1-3.pdf", mime: "application/pdf", bajtovi: pdfAkonto }], kumulativ: null, racunErp };
const x = await izradi(r, { prodavatelj: postavke.prodavatelj, eAdresa: "e-rechnung@example.com", referenca: "", sifra: "RN 170-950", kumulativ: null, obracun });
provjeri(x.xml.includes("<cbc:ID>10/1/3</cbc:ID>") && x.xml.includes("<cbc:InvoiceTypeCode>386</cbc:InvoiceTypeCode>") && x.xml.includes('<cbc:PayableAmount currencyID="EUR">25000.00</cbc:PayableAmount>'), "izradi: XRechnung 10/1/3, kupac plaća puni avans");
provjeri(x.xml.includes("<cbc:CityName>Hamburg</cbc:CityName><cbc:PostalZone>22047</cbc:PostalZone>") && x.xml.includes("<cbc:CompanyID>DE123456789</cbc:CompanyID>") && x.xml.includes("<cbc:ID>HR1210010051863000160</cbc:ID>"), "izradi: adresa i PDV kupca, IBAN tvrtke iz ERP-a");
provjeri(x.xml.includes('filename="RN 170-950 A-Konto Rechnung 10-1-3.pdf"') && x.xml.includes("<cac:OrderReference><cbc:ID>4500999</cbc:ID></cac:OrderReference>"), "izradi: prilog A-Konto PDF iz ERP-a i broj narudžbe kupca");

// Usporedba s Konplastom.
provjeri(/još nije upisan/.test(usporediSKonplastom(r, null)[0]), "usporedba: IP još ne postoji → poruka");
const ipIsti = { broj: "10/1/3", datum: `${god}-12-11`, linije: [{ iznos: 25000 }], kupac: { naziv: "Muster Bau GmbH", pdvKandidati: ["HRDE123456789"] } };
provjeri(/slaže se/.test(usporediSKonplastom(r, ipIsti)[0]), "usporedba: isti iznos, datum i kupac (Konplastov HR prefiks se zanemaruje) → slaže se");
const u = usporediSKonplastom(r, { ...ipIsti, datum: `${god}-12-12`, linije: [{ iznos: 24000 }] })[0];
provjeri(/^UPOZORENJE/.test(u) && /iznos/.test(u) && /datum/.test(u), "usporedba: drugi iznos i datum → UPOZORENJE");

// Cijeli tijek kroz obradi: projekt BEZ mape računa (stvara se "Fakture"), Konplast bez IP 10 → XRechnung iz ERP-a; zatim IP s drugim iznosom.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "econ-akonto-erp-"));
try {
  const korijen = path.join(tmp, "Projekti"), konplast = path.join(tmp, "Konplast");
  const mapaProjekta = path.join(korijen, "RN 170-950_Test");
  fs.mkdirSync(mapaProjekta, { recursive: true });
  fs.mkdirSync(path.join(konplast, String(god), "Dokumenti_IFA", "IP"), { recursive: true });
  const java = fs.existsSync(path.join(mapa, "alati", "java")) ? fs.readdirSync(path.join(mapa, "alati", "java")).map((d) => path.join(mapa, "alati", "java", d, "bin", "java.exe")).find((p) => fs.existsSync(p)) : null;
  let pozvano = 0;
  const okolina = { korijen, korijenKonplasta: konplast, postavke: { ...postavke, mapeRacuna: ["Fakture", "Rechnungen"] }, probno: false, primjeri: path.join(mapa, "primjeri"),
    java, jar: path.join(mapa, "alati", "validator.jar"), konfig: path.join(mapa, "alati", "konfig"), dohvatiObracun: async (sifra, broj) => { pozvano++; return broj === "10/1/3" ? obracun : null; },
    dohvatiProjektPodatke: async () => ({ bv: "Musterpunkt 1-5, Musterstraße, Hamburg", gewerk: "Balkonanlagen", kostenstelle: "30000001", gewerkenummer: "6600000-0001" }) };
  const z = { sifra: "RN 170-950", mapa: "", eAdresa: "e-rechnung@example.com", referenca: "", racunBroj: "10-1-3" };
  const rez = await obradi(z, okolina);
  provjeri(rez.poruke.some((p) => /iz ERP-a/.test(p)) && rez.poruke.some((p) => /još nije upisan/.test(p)), "obradi: A-Konto 10-1-3 iz ERP-a, Konplast još nema IP");
  provjeri(pozvano === 1, `obradi: obračun iz ERP-a dohvaćen jednom (${pozvano})`);
  const fakture = path.join(mapaProjekta, "Fakture");
  provjeri(fs.existsSync(path.join(fakture, "XRechnung")) && fs.readdirSync(path.join(fakture, "XRechnung")).some((f) => /^XRechnung_10-1-3/.test(f)), "obradi: mapa Fakture stvorena, XRechnung u njoj");
  provjeri(!fs.existsSync(path.join(fakture, "kumulativ.json")), "obradi: kumulativ.json se za ERP avans ne stvara");
  const xmlA = fs.readFileSync(path.join(fakture, "XRechnung", fs.readdirSync(path.join(fakture, "XRechnung")).find((f) => /^XRechnung_10-1-3.*\.xml$/.test(f))), "utf8");
  provjeri(xmlA.includes("<cbc:AccountingCost>30000001</cbc:AccountingCost>") && /BV: Musterpunkt 1-5, Musterstraße, Hamburg\nGewerk: Balkonanlagen\nKostenstelle: 30000001\nGewerkenummer: 6600000-0001/.test(xmlA) && !/Projekt: RN/.test(xmlA), "obradi: zaglavlje iz projekta (BV, Gewerk, Kostenstelle, Gewerkenummer) u napomeni, Kostenstelle u BT-19");
  provjeri(xmlA.includes("<cbc:ActualDeliveryDate>"), "obradi: avans u XML-u ipak ima datum i adresu isporuke (BR-IC-11/12), prikaz ih skriva");
  if (java) provjeri(rez.status === "Valjano", `Službena provjera: ${rez.status}${(rez.validacija?.greske || []).length ? " — " + rez.validacija.greske.map((g) => g.id).join(", ") : ""}`);
  else console.log("-- Java nije u most/alati/java — službena provjera preskočena");

  // Kolegica upiše IP 10/1/3 u Konplast s drugim iznosom → nova izrada javlja UPOZORENJE (XRechnung ostaje iz ERP-a).
  const izvor = fs.readFileSync(path.join(mapa, "primjeri", "konplast-13-1-8.xml"), "utf8");
  const ipXml = izvor.replaceAll("13/1/8", "10/1/3").replace("<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>", "<cbc:InvoiceTypeCode>386</cbc:InvoiceTypeCode>");
  const ipMapa = path.join(konplast, String(god), "Dokumenti_IFA", "IP", "000010");
  fs.mkdirSync(ipMapa, { recursive: true });
  fs.writeFileSync(path.join(ipMapa, "1_26-10-1-3.xml"), ipXml);
  const rez2 = await obradi(z, okolina);
  provjeri(rez2.poruke.some((p) => /^UPOZORENJE: avansni račun 10\/1\/3 u Konplastu razlikuje se/.test(p)), "obradi: IP u Konplastu s drugim iznosom → UPOZORENJE");
  provjeri(fs.readdirSync(ipMapa).join() === "1_26-10-1-3.xml", "obradi: u Konplast se ništa ne piše");

  // Stariji avans (u Konplastu, PDF u Wordu): ERP nema A-Konto PDF, IP 10/1/3 postoji → XRechnung kao dosad iz Konplasta.
  const rez3 = await obradi(z, { ...okolina, dohvatiObracun: async () => ({ ...obracun, prilozi: [] }) });
  provjeri(rez3.poruke.some((p) => /radi kao dosad iz Konplasta/.test(p)) && rez3.poruke.some((p) => /Konplast, avansni račun/.test(p)), "obradi: ERP bez A-Konto PDF-a, IP postoji → XRechnung iz Konplasta (kao prije)");
  // ERP nedostupan za avansni broj → greška (ne tiho iz Konplasta).
  const e3 = await obradi(z, { ...okolina, dohvatiObracun: async () => { throw new Error("ERP 503"); } }).then(() => null, (e) => e);
  provjeri(e3 instanceof Greska && /nije dohvaćen/.test(e3.message), "obradi: ERP nedostupan za N/1/3 → greška, ne Konplast");
  fs.renameSync(ipMapa, `${ipMapa}-skriven`);
  // Bez A-Konto PDF-a u ERP-u i bez IP-a → greška (XRechnung avansa mora nositi njemački PDF).
  const e2 = await obradi(z, { ...okolina, dohvatiObracun: async () => ({ ...obracun, prilozi: [] }) }).then(() => null, (e) => e);
  provjeri(e2 instanceof Greska && /Spremi i PDF/.test(e2.message), "obradi: avans bez A-Konto PDF-a i bez IP-a → greška s uputom");
  fs.renameSync(`${ipMapa}-skriven`, ipMapa);

  // ---- Popis za ERP: Konplast IP (stariji broj bez XML-a) i mapa PREDUJAM ----
  fs.mkdirSync(path.join(konplast, String(god), "Dokumenti_IFA", "IP", "000001"), { recursive: true });
  fs.writeFileSync(path.join(konplast, String(god), "Dokumenti_IFA", "IP", "000001", ".260122_085020.pdf"), "x");
  const p = popisIp(konplast, god);
  provjeri(p.dostupno && p.ip.length === 2 && p.ip[0].n === 1 && p.ip[0].xml === false && p.ip[1].n === 10 && p.ip[1].broj === "10/1/3" && p.ip[1].iznos > 0, "popisIp: broj bez XML-a i broj s XML-om (iznos, broj)");
  provjeri(!popisIp(konplast, god - 5).dostupno, "popisIp: godina bez mape → nedostupno");
  const korijenZ = path.join(tmp, "Z", "ECON_{godina}", "ECON_{godina}");
  const predujam = path.join(tmp, "Z", `ECON_${god}`, `ECON_${god}`, `Econ_${god}_Fakture`, `ECON_Fakture-RzP_${god}`, "PREDUJAM");
  fs.mkdirSync(predujam, { recursive: true });
  for (const n of [`Econ_8-1-3_170-298_${god}_RzP.rtf`, `Econ_9-1-3_170-332_${god}_RzP.rtf`, `Econ_10-1-3_170-950_${god}_RzP.pdf`, "Thumbs.db"]) fs.writeFileSync(path.join(predujam, n), "x");
  const okZ = { korijenDokumenata: korijenZ, korijenKonplasta: konplast, probno: false, postavke: {} };
  const pz = popisPredujma(okZ, god);
  provjeri(pz.dostupno && pz.predujam.map((x) => x.n).join() === "8,9,10", "popisPredujma: brojevi iz naziva (rtf i pdf), ostalo preskočeno");
  const poslano = [];
  const api = async (m, ruta, t) => { poslano.push({ ruta, t }); return { ok: true }; };
  const stanje = path.join(tmp, "avansi-stanje.json");
  const t0 = Date.now();
  provjeri(await obradiAvanseKonplasta(api, okZ, () => {}, { datotekaStanja: stanje, sad: t0, godina: god }) === true && poslano[0].ruta === "/api/most/avansi-konplast" && poslano[0].t.godine[String(god)].ip.length === 2, "avansi → ERP: prvi krug šalje");
  provjeri(await obradiAvanseKonplasta(api, okZ, () => {}, { datotekaStanja: stanje, sad: t0 + 60_000, godina: god }) === false, "avansi → ERP: bez promjene se ne šalje ponovno");
  provjeri(await obradiAvanseKonplasta(api, { ...okZ, probno: true }, () => {}, { datotekaStanja: stanje, sad: t0 + 99 * 60_000, godina: god }) === false, "avansi → ERP: probni most ne šalje");
  fs.writeFileSync(path.join(predujam, `Econ_11-1-3_170-951_${god}_RzP.pdf`), "x");
  provjeri(await obradiAvanseKonplasta(api, okZ, () => {}, { datotekaStanja: stanje, sad: t0 + 120_000, godina: god }) === true, "avansi → ERP: nova datoteka u PREDUJAM → šalje");
  provjeri(await obradiAvanseKonplasta(api, okZ, () => {}, { datotekaStanja: stanje, sad: t0 + 33 * 60_000, godina: god }) === true, "avansi → ERP: nakon 30 minuta šalje ponovno (znak života)");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (neuspjeh) { console.error(`${neuspjeh} provjera nije prošlo.`); process.exit(1); }
console.log("Sve provjere su prošle.");
