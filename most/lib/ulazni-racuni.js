// Ulazni računi iz Konplasta → ERP (ovjera) i ovjereni računi s pečatom → Z:. Vidi backend/ulazni-racuni.js.
//
// 1) PREUZIMANJE (samo čitanje Konplasta): <korijen>\<god>\Dokumenti_UFA\UFA\<redni broj>\*.xml — svaki račun ima svoju mapu s UBL XML-om
//    (hrvatski eRačun, ugrađeni PDF) i ponekad PDF-om primke ("PRIMKA 510.pdf"). Most NIKAD ne piše u Konplast: samo readdir/stat/readFile.
//    Uzimaju se XML-ovi koji su se pojavili od datuma koji je postavljen u ERP-u (Postavke ovjere → "Preuzimanje od"), a datum računa im nije
//    stariji od 75 dana prije tog datuma (Konplast zna ponovno zapisati stare XML-ove; oni su već ovjereni na papiru). Stanje (što je poslano)
//    pamti se u ulazni-racuni-stanje.json pokraj mosta; isti XML (sažetak) se ne šalje dvaput, izmijenjeni se šalje ponovno.
// 2) OVJERENI NA Z:: ERP daje pečat (mala stranica) i stranicu raspodjele (PDF iz aplikacije); most pečat stavi u gornji desni kut prve
//    stranice originala, doda stranicu raspodjele i spremi u Econ_<god>_Fakture\Ovjereni računi\<god>-<mm>\ (mapa se stvara sama; postojeća
//    datoteka se nikad ne prepisuje — ponovna ovjera ide kao _rev1…).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { PDFDocument } from "pdf-lib";
import { Greska } from "./pretvori.js";
import { spremiDokument } from "./dokumenti-z.js";

export const ZADANI_KORIJEN_KONPLASTA = "//192.168.100.250/Konplast/podaci/Kipos_dokumenti/1";
const STARIJI_OD_DANA = 75;
const NAJVISE_PO_KRUGU = 30;

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", removeNSPrefix: true, parseTagValue: false, trimValues: true });
const niz = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const tekst = (v) => (v == null ? "" : typeof v === "object" ? String(v["#text"] ?? "") : String(v));
const broj = (v) => { const n = Number(tekst(v)); return Number.isFinite(n) ? n : 0; };
const oibIz = (...kandidati) => {
  for (const k of kandidati) { const d = tekst(k).replace(/\D/g, ""); if (d.length >= 11) return d.slice(-11); }
  return "";
};
// Oznake jedinica (UN/ECE) → kratko za prikaz; nepoznate ostaju kakve jesu.
const JEDINICE = { H87: "kom", C62: "kom", EA: "kom", NMP: "kom", KGM: "kg", TNE: "t", MTR: "m", MTK: "m²", MTQ: "m³", LTR: "l", HUR: "h", KWH: "kWh", PR: "par", SET: "set", XPK: "pak", XBX: "kutija", XRO: "rola", MON: "mj", DAY: "dan", KMT: "km", LS: "paušal" };

// ---------- Čitanje XML-a ulaznog računa ----------
export function procitajUlazniRacun(xmlTekst) {
  const cist = String(xmlTekst).replace(/^﻿/, "");
  if (XMLValidator.validate(cist) !== true) throw new Greska("XML nije ispravno oblikovan.");
  const doc = parser.parse(cist);
  const jeCreditNote = !!doc.CreditNote;
  const inv = doc.Invoice || doc.CreditNote;
  if (!inv) throw new Greska("Datoteka nije račun (UBL Invoice ili CreditNote).");
  const predznak = jeCreditNote ? -1 : 1; // u CreditNote su iznosi pozitivni, a znače umanjenje

  const prod = inv.AccountingSupplierParty?.Party || {};
  const kup = inv.AccountingCustomerParty?.Party || {}; // za izlazne račune (izlazni-racuni.js): kupac je druga strana
  const zbroj = inv.LegalMonetaryTotal || {};
  const porez = niz(inv.TaxTotal).find((t) => t.TaxAmount != null);
  const linije = niz(jeCreditNote ? inv.CreditNoteLine : inv.InvoiceLine).map((l) => {
    const q = jeCreditNote ? l.CreditedQuantity : l.InvoicedQuantity;
    const kod = q?.["@_unitCode"] || "";
    return {
      naziv: tekst(l.Item?.Name), opis: tekst(l.Item?.Description), sifra: tekst(l.Item?.SellersItemIdentification?.ID),
      kolicina: broj(q), jm: JEDINICE[kod] || kod, cijena: broj(l.Price?.PriceAmount),
      iznos: predznak * broj(l.LineExtensionAmount), pdv: broj(l.Item?.ClassifiedTaxCategory?.Percent),
    };
  });
  // Dodaci i popusti na razini cijelog računa (npr. naknada za ceste, dostava; popust na fakturu). Dodatak postaje zasebna stavka (raspoređuje se
  // kao i ostale, npr. na opći RN); popust ostaje u neto iznosu i ERP ga razmjerno raspoređuje na stavke.
  let popust = 0;
  niz(inv.AllowanceCharge).forEach((a) => {
    const iznos = predznak * broj(a.Amount);
    if (!iznos) return;
    if (tekst(a.ChargeIndicator).trim() === "true") linije.push({ naziv: `Dodatak na računu: ${tekst(a.AllowanceChargeReason) || tekst(a.AllowanceChargeReasonCode) || "bez opisa"}`, opis: "", sifra: "", kolicina: 1, jm: "", cijena: iznos, iznos, pdv: broj(a.TaxCategory?.Percent) });
    else popust += iznos;
  });
  const prilozi = niz(inv.AdditionalDocumentReference).map((r) => r.Attachment?.EmbeddedDocumentBinaryObject).filter(Boolean);
  const pdfPrilog = prilozi.find((o) => /pdf/i.test(o["@_mimeCode"] || "") || /\.pdf$/i.test(o["@_filename"] || ""));
  const neto = predznak * broj(zbroj.TaxExclusiveAmount);
  const ukupno = predznak * broj(zbroj.TaxInclusiveAmount);
  return {
    vrsta: jeCreditNote || tekst(inv.InvoiceTypeCode) === "381" || ukupno < 0 ? "odobrenje" : "racun",
    broj: tekst(inv.ID), datum: tekst(inv.IssueDate), dospijece: tekst(inv.DueDate) || tekst(niz(inv.PaymentMeans)[0]?.PaymentDueDate),
    isporuka: tekst(inv.Delivery?.ActualDeliveryDate), valuta: tekst(inv.DocumentCurrencyCode) || "EUR",
    dobavljac: {
      oib: oibIz(prod.PartyLegalEntity?.CompanyID, prod.PartyTaxScheme?.CompanyID, prod.EndpointID),
      naziv: tekst(prod.PartyLegalEntity?.RegistrationName) || tekst(prod.PartyName?.Name),
      adresa: [tekst(prod.PostalAddress?.StreetName), [tekst(prod.PostalAddress?.PostalZone), tekst(prod.PostalAddress?.CityName)].filter(Boolean).join(" ")].filter(Boolean).join(", "),
    },
    iznosi: { neto, pdv: predznak * broj(porez?.TaxAmount), ukupno, zaPlatiti: predznak * broj(zbroj.PayableAmount), popust: Math.round(popust * 100) / 100 },
    kupac: { oib: oibIz(kup.PartyLegalEntity?.CompanyID, kup.PartyTaxScheme?.CompanyID, kup.EndpointID), naziv: tekst(kup.PartyLegalEntity?.RegistrationName) || tekst(kup.PartyName?.Name) },
    narudzbaRef: tekst(inv.OrderReference?.ID), napomene: niz(inv.Note).map(tekst).filter(Boolean), napomena: niz(inv.Note).map(tekst).filter(Boolean).join(" | "),
    stavke: linije,
    pdf: pdfPrilog ? { naziv: pdfPrilog["@_filename"] || "racun.pdf", bajtovi: Buffer.from(tekst(pdfPrilog).replace(/\s+/g, ""), "base64") } : null,
  };
}

const jePdf = (b) => Buffer.isBuffer(b) && b.length > 8 && b.subarray(0, 5).toString("latin1") === "%PDF-";
const citajStanje = (datoteka) => { try { return JSON.parse(fs.readFileSync(datoteka, "utf8")); } catch { return { mape: {} }; } };
const spremiStanje = (datoteka, stanje) => { const priv = `${datoteka}.tmp`; fs.writeFileSync(priv, JSON.stringify(stanje)); fs.renameSync(priv, datoteka); };

// Jedan krug preuzimanja. api(metoda, ruta, tijelo) = JSON; posaljiPdf(ruta, bajtovi) = PUT application/pdf. Vraća broj poslanih računa.
export async function obradiUlazneRacune(api, posaljiPdf, okolina, log = () => {}) {
  const { od } = await api("GET", "/api/most/ulazni-racuni/postavke");
  if (!od) return 0; // u ERP-u još nije uključeno preuzimanje
  const odMs = Date.parse(`${od}T00:00:00`);
  const najstarijiDatum = new Date(odMs - STARIJI_OD_DANA * 864e5).toISOString().slice(0, 10);
  const korijen = okolina.korijenKonplasta || ZADANI_KORIJEN_KONPLASTA;
  const datotekaStanja = okolina.datotekaStanjaUlaznih;
  const stanje = citajStanje(datotekaStanja);
  stanje.mape = stanje.mape || {};
  const godina = new Date().getFullYear();
  let poslano = 0;
  for (const god of [godina - 1, godina]) {
    const dir = path.join(korijen, String(god), "Dokumenti_UFA", "UFA");
    if (!fs.existsSync(dir)) continue;
    for (const mapa of fs.readdirSync(dir).sort()) {
      if (poslano >= NAJVISE_PO_KRUGU) break;
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(mapa)) continue;
      const kljuc = `${god}/UFA/${mapa}`;
      const putanjaMape = path.join(dir, mapa);
      let st;
      try { st = fs.statSync(putanjaMape); } catch { continue; }
      if (!st.isDirectory() || st.mtimeMs < odMs) continue;
      const zapamceno = stanje.mape[kljuc];
      if (zapamceno?.mtimeMs === st.mtimeMs && zapamceno.gotovo) continue;
      try {
        const datoteke = fs.readdirSync(putanjaMape);
        const xmlovi = datoteke.filter((x) => /\.xml$/i.test(x)).map((x) => ({ x, s: fs.statSync(path.join(putanjaMape, x)) })).sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
        if (!xmlovi.length) { stanje.mape[kljuc] = { mtimeMs: st.mtimeMs, gotovo: false, napomena: "čeka XML" }; continue; }
        const { x: xmlNaziv, s: xmlStat } = xmlovi[0];
        if (xmlStat.mtimeMs < odMs) { stanje.mape[kljuc] = { mtimeMs: st.mtimeMs, gotovo: true, napomena: "XML prije početka preuzimanja" }; continue; }
        const xml = fs.readFileSync(path.join(putanjaMape, xmlNaziv));
        const sazetak = crypto.createHash("sha256").update(xml).digest("hex");
        if (zapamceno?.sazetak === sazetak && zapamceno.gotovo) { stanje.mape[kljuc] = { ...zapamceno, mtimeMs: st.mtimeMs }; continue; }
        const racun = procitajUlazniRacun(xml.toString("utf8"));
        if (racun.datum && racun.datum < najstarijiDatum) { stanje.mape[kljuc] = { mtimeMs: st.mtimeMs, sazetak, gotovo: true, napomena: `stari račun (${racun.datum})` }; continue; }
        const primke = datoteke.map((dat) => (dat.match(/^PRIMKA\s*([\d\s,-]+?)\s*\.pdf$/i) || [])[1]).filter(Boolean).map((p) => p.trim());
        // PDF: ugrađeni u XML; inače prvi PDF u mapi koji nije primka.
        let pdf = racun.pdf?.bajtovi && jePdf(racun.pdf.bajtovi) ? racun.pdf : null;
        if (!pdf) {
          const ime = datoteke.find((dat) => /\.pdf$/i.test(dat) && !/^primka/i.test(dat) && !dat.startsWith("."));
          if (ime) { const b = fs.readFileSync(path.join(putanjaMape, ime)); if (jePdf(b)) pdf = { naziv: ime, bajtovi: b }; }
        }
        const { pdf: _ugradjen, ...podaci } = racun;
        const odgovor = await api("POST", "/api/most/ulazni-racuni", { izvorKljuc: kljuc, sazetak, xmlNaziv, pdfNaziv: pdf?.naziv || "", racun: { ...podaci, primke } });
        if (odgovor.trebaPdf && pdf) await posaljiPdf(`/api/most/ulazni-racuni/${encodeURIComponent(odgovor.id)}/pdf`, pdf.bajtovi);
        // Gotovo i kad PDF-a nema (račun je u ERP-u, original se gleda u Konplastu) — inače bi se isti račun slao svaki krug.
        stanje.mape[kljuc] = { mtimeMs: st.mtimeMs, sazetak, gotovo: true, id: odgovor.id, ...(pdf ? {} : { napomena: "bez PDF-a" }) };
        if (odgovor.stanje !== "isti") { poslano++; log(`Ulazni račun ${racun.broj} (${racun.dobavljac.naziv}) iz ${kljuc} → ERP (${odgovor.stanje})${pdf ? "" : " — BEZ PDF-a"}`); }
      } catch (e) {
        const poruka = e instanceof Greska ? e.message : e.message;
        if (zapamceno?.greska !== poruka) log(`Ulazni račun ${kljuc}: ${poruka}`);
        stanje.mape[kljuc] = { mtimeMs: st.mtimeMs, gotovo: e instanceof Greska, greska: poruka };
        if (!(e instanceof Greska)) { spremiStanje(datotekaStanja, stanje); throw e; } // veza s ERP-om: prekini krug, pokušaj za 5 min
      }
    }
  }
  spremiStanje(datotekaStanja, stanje);
  return poslano;
}

// ---------- Ovjereni račun: original + pečat + stranica raspodjele ----------
export async function spojiOvjereni({ original, pecat, raspodjela }) {
  const pecatDoc = await PDFDocument.load(pecat);
  const raspDoc = await PDFDocument.load(raspodjela);
  const dodajRaspodjelu = async (izlaz) => (await izlaz.copyPages(raspDoc, raspDoc.getPageIndices())).forEach((s) => izlaz.addPage(s));
  let upozorenje = "";
  if (original && jePdf(original)) {
    try {
      const orig = await PDFDocument.load(original, { ignoreEncryption: true });
      if (orig.isEncrypted) throw new Error("original je zaštićen lozinkom");
      const izlaz = await PDFDocument.create();
      (await izlaz.copyPages(orig, orig.getPageIndices())).forEach((s) => izlaz.addPage(s));
      const prva = izlaz.getPage(0);
      if ((prva.getRotation().angle % 360) === 0) {
        const [ugradjen] = await izlaz.embedPdf(pecatDoc, [0]);
        const okvir = prva.getCropBox();
        const sirina = Math.min(ugradjen.width, okvir.width * 0.42);
        const omjer = sirina / ugradjen.width;
        prva.drawPage(ugradjen, { x: okvir.x + okvir.width - sirina - 12, y: okvir.y + okvir.height - ugradjen.height * omjer - 12, width: sirina, height: ugradjen.height * omjer });
      } else upozorenje = "Prva stranica originala je zakrenuta — pečat je samo na stranici ovjere.";
      await dodajRaspodjelu(izlaz);
      return { bajtovi: Buffer.from(await izlaz.save()), upozorenje };
    } catch (e) {
      upozorenje = `Original se ne može spojiti (${e.message}) — spremljena je samo stranica ovjere; original je u Konplastu.`;
    }
  } else upozorenje = "Original više nije u ERP-u — spremljena je samo stranica ovjere; original je u Konplastu.";
  const izlaz = await PDFDocument.create();
  await dodajRaspodjelu(izlaz);
  return { bajtovi: Buffer.from(await izlaz.save()), upozorenje };
}

// Jedan krug spremanja ovjerenih računa na Z:. Greška jednog računa ne zaustavlja ostale.
export async function obradiOvjereneRacune(api, bajtovi, okolina, log = () => {}) {
  const { racuni } = await api("GET", "/api/most/ulazni-racuni/za-z");
  for (const r of racuni || []) {
    let rezultat;
    try {
      const preuzmi = async (vrsta, obavezno) => { try { return await bajtovi(`/api/most/ulazni-racuni/${encodeURIComponent(r.id)}/datoteka/${vrsta}`); } catch (e) { if (obavezno) throw e; return null; } };
      const [original, pecat, raspodjela] = [await preuzmi("original", false), await preuzmi("pecat", true), await preuzmi("raspodjela", true)];
      const { bajtovi: spojeno, upozorenje } = await spojiOvjereni({ original, pecat, raspodjela });
      const s = spremiDokument({ mapa: "ovjereniRacuni", godina: r.godina, mjesec: r.mjesec, naziv: r.naziv, nacin: r.nacin }, spojeno, okolina);
      if (okolina.probno) {
        log(`Ovjereni račun ${r.naziv} → ${s.putanja} [PROBNO — ništa nije spremljeno na Z:]`);
        rezultat = { status: "greska", poruka: "Probni način mosta: spremljeno samo u mapu proba-izlaz, ne na Z:." };
      } else {
        log(`Ovjereni račun ${r.naziv} → ${s.putanja}${s.status === "postoji" ? " (već postojao)" : ""}${upozorenje ? ` — ${upozorenje}` : ""}`);
        rezultat = { status: s.status, verzija: r.verzija, putanja: s.putanja, poruka: upozorenje };
      }
    } catch (e) {
      const poruka = e instanceof Greska ? e.message : `Neočekivana greška: ${e.message}`;
      log(`Ovjereni račun ${r.naziv} → GREŠKA: ${poruka}`);
      rezultat = { status: "greska", poruka };
    }
    await api("POST", `/api/most/ulazni-racuni/${encodeURIComponent(r.id)}/z-rezultat`, rezultat);
  }
  return (racuni || []).length;
}
