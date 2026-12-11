// A-Konto (avansni račun, Konplast vrsta IP, InvoiceTypeCode 386) → XRechnung: XML se traži u Konplastu po broju računa (samo čitanje), XRechnung
// ide u mapu računa projekta (nikad u Konplast), kupac plaća puni avans (Konplast ga zapisuje kao već plaćen), njemački A-Konto PDF iz obračuna je
// prilog, a avans se upisuje u kumulativ.json (napravi se iz ugovorene vrijednosti obračuna) da ga kasniji Abschlag računi odbijaju razmjerno.
// Privremene mape i izmišljeni podaci (XML računa 13/1/8 iz primjera, preinačen u avansni račun 9/1/3).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import { procitajKonplast, izradi } from "../lib/pretvori.js";
import { obradi } from "../lib/obradi.js";

const mapa = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };

// Avansni račun kakav izvozi Konplast: vrsta 386, iznos je "već plaćen" (PrepaidAmount = iznos, za platiti 0).
const izvor = fs.readFileSync(path.join(mapa, "primjeri", "konplast-13-1-8.xml"), "utf8");
const akontoXml = izvor.replaceAll("13/1/8", "9/1/3").replace("<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>", "<cbc:InvoiceTypeCode>386</cbc:InvoiceTypeCode>")
  .replace(/<cbc:PayableAmount currencyID="EUR">[\d.]+<\/cbc:PayableAmount>/, '<cbc:PrepaidAmount currencyID="EUR">34204.05</cbc:PrepaidAmount><cbc:PayableAmount currencyID="EUR">0.00</cbc:PayableAmount>');
const racun = procitajKonplast(akontoXml);
provjeri(racun.tip === "386" && racun.unaprijedPlaceno === 34204.05 && racun.zaPlatitiKonplast === 0, "Čitanje: avansni račun 386, Konplast ga vodi kao plaćen");
const postavke = JSON.parse(fs.readFileSync(path.join(mapa, "postavke.json"), "utf8"));
const pdfAkonto = Buffer.from(await (await PDFDocument.create()).save());
const ctx = { prodavatelj: postavke.prodavatelj, eAdresa: "e-rechnung@example.com", referenca: "", sifra: "RN 170-208", kumulativ: null,
  obracun: { auftragsNr: "4500123", list: {}, gesamtauftrag: 114013.5, vorauszahlung: { postotak: 30, osnovica: 114013.5, iznos: 34204.05 }, prilozi: [{ vrsta: "akonto", naziv: "RN 170-208 A-Konto Rechnung 9-1-3.pdf", mime: "application/pdf", bajtovi: pdfAkonto }] } };
const x = await izradi(racun, ctx);
provjeri(x.xml.includes("<cbc:InvoiceTypeCode>386</cbc:InvoiceTypeCode>") && x.xml.includes('<cbc:PayableAmount currencyID="EUR">34204.05</cbc:PayableAmount>') && !x.xml.includes("PrepaidAmount"), "XRechnung: Vorauszahlungsrechnung, kupac plaća puni avans (bez PrepaidAmount)");
provjeri(x.xml.includes('filename="RN 170-208 A-Konto Rechnung 9-1-3.pdf"') && (x.xml.match(/<cac:AdditionalDocumentReference>/g) || []).length === 1, "XRechnung: prilog je njemački A-Konto PDF iz ERP-a (jednom)");
provjeri(x.xml.includes("A-Konto-Rechnung (Vorauszahlung) 30 % von 114.013,50 €") && x.xml.includes("<cac:OrderReference><cbc:ID>4500123</cbc:ID></cac:OrderReference>"), "XRechnung: napomena o avansu i broj narudžbe kupca");
provjeri(x.akonto?.iznos === 34204.05 && x.sazetak.nacin === "A-Konto (avansni račun)", "Rezultat: podaci avansa za kumulativ");

// Cijeli tijek kroz obradi: privremeni "Z:" (projekt s mapom Rechnungen) i privremeni Konplast (samo čitanje).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "econ-akonto-"));
const korijen = path.join(tmp, "Projekti"), konplast = path.join(tmp, "Konplast");
const rechnungen = path.join(korijen, "RN 170-208_Test", "Rechnungen");
fs.mkdirSync(rechnungen, { recursive: true });
const ipMapa = path.join(konplast, String(new Date().getFullYear()), "Dokumenti_IFA", "IP", "000009");
fs.mkdirSync(ipMapa, { recursive: true });
fs.writeFileSync(path.join(ipMapa, "1_26-9-1-3.xml"), akontoXml);
const java = fs.existsSync(path.join(mapa, "alati", "java")) ? fs.readdirSync(path.join(mapa, "alati", "java")).map((d) => path.join(mapa, "alati", "java", d, "bin", "java.exe")).find((p) => fs.existsSync(p)) : null;
const okolina = { korijen, korijenKonplasta: konplast, postavke: { ...postavke, mapeRacuna: ["Rechnungen", "Fakture"] }, probno: false, primjeri: path.join(mapa, "primjeri"),
  java, jar: path.join(mapa, "alati", "validator.jar"), konfig: path.join(mapa, "alati", "konfig"), dohvatiObracun: async () => ctx.obracun };
try {
  const r = await obradi({ sifra: "RN 170-208", mapa: "", eAdresa: "e-rechnung@example.com", referenca: "", racunBroj: "9/1/3" }, okolina);
  provjeri(r.poruke.some((p) => /Konplast, avansni račun/.test(p)), "Obrada: račun 9/1/3 pronađen u Konplastu (nije bio u mapi projekta)");
  provjeri(fs.existsSync(path.join(rechnungen, "XRechnung")) && fs.readdirSync(path.join(rechnungen, "XRechnung")).some((f) => /^XRechnung_9-1-3/.test(f)), "Obrada: XRechnung je u mapi računa projekta");
  provjeri(fs.readdirSync(ipMapa).join() === "1_26-9-1-3.xml", "Obrada: u Konplast se ništa ne piše");
  if (java) {
    provjeri(r.status === "Valjano", `Službena provjera: ${r.status}${(r.validacija?.greske || []).length ? " — " + r.validacija.greske.map((g) => g.id).join(", ") : ""}`);
    const kum = JSON.parse(fs.readFileSync(path.join(rechnungen, "kumulativ.json"), "utf8"));
    provjeri(kum.gesamtauftrag === 114013.5 && kum.vorauszahlung === 34204.05 && kum.racuni.length === 1 && kum.racuni[0].vrsta === "aconto" && kum.racuni[0].broj === "9/1/3", "Kumulativ: napravljen iz obračuna (ugovor, avans, zapis aconto)");
    await obradi({ sifra: "RN 170-208", mapa: "", eAdresa: "e-rechnung@example.com", referenca: "", racunBroj: "9/1/3" }, okolina);
    const kum2 = JSON.parse(fs.readFileSync(path.join(rechnungen, "kumulativ.json"), "utf8"));
    provjeri(kum2.racuni.length === 1 && fs.existsSync(path.join(rechnungen, "kumulativ.json.bak")), "Kumulativ: ponovna izrada ne dodaje avans dvaput, stari se čuva kao .bak");
  } else console.log("-- Java nije u most/alati/java — provjera kumulativa preskočena");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (neuspjeh) { console.error(`${neuspjeh} provjera nije prošlo.`); process.exit(1); }
console.log("Sve provjere su prošle.");
