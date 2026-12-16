// Pretvorba Konplast XML → XRechnung na stvarnom računu 13/1/8 + službena provjera validatorom (ako je Java dostupna).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { procitajKonplast, izradi, Greska } from "../lib/pretvori.js";
import { validirajXml } from "../lib/validator.js";
import { PDFDocument } from "pdf-lib";
import { napraviPrikazPdf, sigurno } from "../lib/prikaz.js";

const mapa = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const xmlTekst = fs.readFileSync(path.join(mapa, "primjeri", "konplast-13-1-8.xml"), "utf8");
const cfg = JSON.parse(fs.readFileSync(path.join(mapa, "primjeri", "kumulativ-RN-170-208.json"), "utf8"));
const postavke = JSON.parse(fs.readFileSync(path.join(mapa, "postavke.json"), "utf8"));
const ctx = { prodavatelj: postavke.prodavatelj, eAdresa: "e-rechnung@example.com", referenca: "10322012-300700-0002", sifra: "RN 170-208" };

let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };

const racun = procitajKonplast(xmlTekst);
provjeri(racun.broj === "13/1/8" && racun.linije.length === 1 && racun.linije[0].iznos === 34204.05, "Čitanje: račun 13/1/8, jedna stavka 34.204,05");
provjeri(racun.kupac.posta === "83043" && racun.kupac.grad === "Bad Aibling", "Čitanje: poštanski broj i grad kupca razdvojeni");

// 1) Abschlag s kumulativom
const abschlag = await izradi(racun, { ...ctx, kumulativ: { ...cfg, racuni: cfg.racuni.filter((r) => r.broj !== "13/1/8") } });
provjeri(abschlag.sazetak.restZuZahlen === 24165.31 && abschlag.sazetak.zaPlatiti === 34204.05, "Abschlag: Endbetrag 34.204,05 (kao Rechnung), Rest zu zahlen 24.165,31 (Zahlungsspezifikation)");
provjeri(abschlag.kontrole.every((k) => k.ok), "Abschlag: sve vlastite kontrole prolaze");
provjeri(abschlag.xml.includes('<cbc:PayableAmount currencyID="EUR">34204.05</cbc:PayableAmount>') && !abschlag.xml.includes("PrepaidAmount"), "Abschlag: PayableAmount = Endbetrag, bez PrepaidAmount (avans je samo u Zahlungsspezifikationu)");
provjeri(abschlag.sazetak.bisJetzt > 0 ? abschlag.xml.includes(`<cbc:AllowanceTotalAmount currencyID="EUR">${abschlag.sazetak.bisJetzt.toFixed(2)}</cbc:AllowanceTotalAmount>`) && abschlag.xml.includes("<cbc:AllowanceChargeReason>bis jetzt abgerechnet</cbc:AllowanceChargeReason>") && abschlag.xml.includes(`<cbc:LineExtensionAmount currencyID="EUR">${abschlag.sazetak.kumulativ.toFixed(2)}</cbc:LineExtensionAmount>`) : !abschlag.xml.includes("AllowanceCharge"), `Abschlag: stavka = kumulativ, bis jetzt abgerechnet = raniji računi (${abschlag.sazetak.bisJetzt})`);
provjeri(abschlag.xml.includes("<cbc:ID>K</cbc:ID>") && !abschlag.xml.includes("HRDE814925276") && abschlag.xml.includes("DE814925276"), "PDV oznaka K i ispravan PDV broj kupca");

// 1b) RN 170-288: 1. Abschlagsrechnung s A-Konto avansom (30 %); PDF koji je otišao kupcu ima za platiti 104.692,00
const racun288 = procitajKonplast(fs.readFileSync(path.join(mapa, "primjeri", "konplast-107-1-8.xml"), "utf8"));
const cfg288 = JSON.parse(fs.readFileSync(path.join(mapa, "primjeri", "kumulativ-RN-170-288.json"), "utf8"));
const ctx288 = { ...ctx, referenca: "", sifra: "RN 170-288", kumulativ: cfg288 };
const abschlag288 = await izradi(racun288, ctx288);
provjeri(abschlag288.sazetak.restZuZahlen === 104692 && abschlag288.sazetak.avans === 44868, "RN 170-288: Rest zu zahlen 104.692,00, odbijeni avans 44.868,00 (kao Zahlungsspezifikation kupcu)");
provjeri(abschlag288.kumulativRacun.iznos === 104692, "RN 170-288: u kumulativ ide plaćeni iznos 104.692,00 (za odbitak avansa na sljedećim računima)");
provjeri(abschlag288.xml.includes("<cbc:BuyerReference>10326001-308900-0001</cbc:BuyerReference>"), "RN 170-288: referenca kupca iz \"Auftragsnummer\"");

// 1c) Čitljiv PDF prikaz XRechnunga
const pdfAbschlag = await napraviPrikazPdf(abschlag288.xml);
const pdfObican = await napraviPrikazPdf((await izradi(racun, { ...ctx, kumulativ: null })).xml);
provjeri(Buffer.from(pdfAbschlag).subarray(0, 4).toString() === "%PDF" && Buffer.from(pdfObican).subarray(0, 4).toString() === "%PDF", "PDF prikaz: nastaje za Abschlag i za običan račun");
const brojStranica = async (bajtovi) => (await PDFDocument.load(bajtovi)).getPageCount();
provjeri((await brojStranica(pdfAbschlag)) === 2, `PDF prikaz Abschlaga ima 2 stranice: račun + tablica kumulativa (${await brojStranica(pdfAbschlag)})`);
provjeri(sigurno("Čakovec, Đurđevac, Šupljika — ž") === "Cakovec, Djurdjevac, Šupljika — ž", `PDF prikaz: znakovi izvan WinAnsi zamijenjeni, š/ž/— ostaju (${sigurno("Čakovec, Đurđevac")})`);

// 2) Običan račun (bez kumulativa): iznos za platiti je Konplastov
const obican = await izradi(racun, { ...ctx, kumulativ: null });
provjeri(obican.sazetak.zaPlatiti === 34204.05 && !obican.xml.includes("PrepaidAmount"), "Običan račun: za platiti 34.204,05, bez odbitka avansa");

// 3) Odbijanja
const odbij = async (promjena, ocekivano, opis) => {
  try { await izradi({ ...racun, ...promjena }, { ...ctx, kumulativ: null }); provjeri(false, `${opis}: trebalo je odbiti`); }
  catch (e) { provjeri(e instanceof Greska && ocekivano.test(e.message), `${opis}: odbijeno (${e.message.slice(0, 60)})`); }
};
await odbij({ kupac: { ...racun.kupac, drzava: "HR" } }, /Hrvatskoj/, "Kupac u Hrvatskoj");
await odbij({ kupac: { ...racun.kupac, drzava: "US" } }, /izvan EU/, "Kupac izvan EU");
await odbij({ linije: racun.linije.map((l) => ({ ...l, porez: "S", postotak: 25 })) }, /PDV/, "Račun s PDV-om");
try { await izradi(racun, { ...ctx, eAdresa: "", kumulativ: null }); provjeri(false, "Bez e-adrese: trebalo je odbiti"); } catch (e) { provjeri(/e-adres/.test(e.message), "Bez e-adrese: odbijeno"); }

// 3b) Račun iz obračuna ERP-a (pravila kupaca od 2027.): broj narudžbe kupca (BT-13), napomena o potvrdi Bauleitunga, potvrda i obračunski listovi
// kao prilozi. Izmišljeni PDF-ovi i slika.
const malPdf = async (tekst) => { const d = await PDFDocument.create(); d.addPage([200, 100]).drawText(tekst, { x: 10, y: 50, size: 10 }); return Buffer.from(await d.save()); };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");
const obracunCtx = {
  auftragsNr: "4500123456", list: { rb: 3, potvrdio: "Hr. Muster (Bauleitung)", datumPotvrde: "2026-12-05" },
  prilozi: [
    { vrsta: "potpisano", naziv: "potvrda.png", mime: "image/png", bajtovi: png },
    { vrsta: "aufmass", naziv: "RN 170-208 Aufmaßblatt III.pdf", mime: "application/pdf", bajtovi: await malPdf("Aufmass III") },
    { vrsta: "abrechnung", naziv: "RN 170-208 Abrechnungsblatt III.pdf", mime: "application/pdf", bajtovi: await malPdf("Abrechnung III") },
    { vrsta: "abrechnung", naziv: "zlo.exe", mime: "application/x-msdownload", bajtovi: Buffer.from("MZ") },
  ],
};
const sObracunom = await izradi(racun, { ...ctx, kumulativ: { ...cfg, racuni: cfg.racuni.filter((r) => r.broj !== "13/1/8") }, obracun: obracunCtx });
provjeri(sObracunom.xml.includes("<cac:OrderReference><cbc:ID>4500123456</cbc:ID></cac:OrderReference>"), "Obračun: broj narudžbe kupca u OrderReference (BT-13)");
provjeri(sObracunom.xml.indexOf("<cac:OrderReference>") < sObracunom.xml.indexOf("<cac:BillingReference>") && sObracunom.xml.indexOf("<cbc:BuyerReference>") < sObracunom.xml.indexOf("<cac:OrderReference>"), "Obračun: OrderReference na mjestu po UBL redoslijedu");
provjeri((sObracunom.xml.match(/<cac:AdditionalDocumentReference>/g) || []).length === 4, "Obračun: Zahlungsspezifikation + potvrda + Aufmaß + Abrechnung (nedopušteni tip izostavljen)");
provjeri(sObracunom.xml.includes('mimeCode="image/png" filename="potvrda.png"') && sObracunom.xml.includes("Abrechnungsblatt (Abrechnung 3) zur Rechnung 13/1/8") && !sObracunom.xml.includes("zlo.exe"), "Obračun: prilozi s opisom i nazivom datoteke");
provjeri(sObracunom.xml.includes("Leistung mit der Bauleitung abgestimmt: Hr. Muster (Bauleitung) am 05.12.2026."), "Obračun: napomena o potvrdi Bauleitunga");
provjeri(sObracunom.poruke.some((p) => /broj narudžbe kupca 4500123456/.test(p)), "Obračun: poruka za korisnika");
provjeri(!(await izradi(racun, { ...ctx, kumulativ: null })).xml.includes("OrderReference"), "Bez obračuna: XRechnung kao dosad (bez OrderReference)");

// 4) Službena provjera (preskače se ako nema Jave u mapi alati)
const java = fs.readdirSync(path.join(mapa, "alati", "java")).map((d) => path.join(mapa, "alati", "java", d, "bin", "java.exe")).find((p) => fs.existsSync(p));
if (java) {
  for (const [naziv, ishod] of [["Abschlag", abschlag], ["Abschlag 288", abschlag288], ["Običan", obican], ["S obračunom", sObracunom]]) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "econ-test-"));
    const xmlP = path.join(tmp, `XRechnung_test_${naziv.replace(/\s+/g, "-")}.xml`);
    fs.writeFileSync(xmlP, ishod.xml, "utf8");
    const v = await validirajXml({ java, jar: path.join(mapa, "alati", "validator.jar"), konfig: path.join(mapa, "alati", "konfig"), xmlPutanja: xmlP, izlaz: path.join(tmp, "izv") });
    provjeri(v.ocjena === "Valjano", `Službeni validator (${naziv}): ${v.ocjena}${v.greske.length ? " — " + v.greske.map((g) => `${g.id}: ${g.tekst}`).join(" | ") : ""}${v.pogreska ? " — " + v.pogreska : ""}`);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
} else console.log("-- Java nije u most/alati/java — službena provjera preskočena");

if (neuspjeh) { console.error(`${neuspjeh} provjera nije prošlo.`); process.exit(1); }
console.log("Sve provjere su prošle.");
