// Izlazni računi: čitanje UBL izlaznog računa (kupac, napomene zaglavlja), preuzimanje iz (probne) Konplastove mape samo čitanjem —
// IFB i IFZ, druge mape se ne gledaju, isti XML se ne šalje dvaput, stari računi se preskaču, greška jednog računa ne zaustavlja ostale,
// prekid veze s ERP-om ponavlja se idući krug. Svi podaci su izmišljeni.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { procitajIzlazniRacun, obradiIzlazneRacune } from "../lib/izlazni-racuni.js";

let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };
const baza = fs.mkdtempSync(path.join(os.tmpdir(), "econ-izlazni-"));

const GOD = new Date().getFullYear(); // datumi računa prate tekuću godinu (postavka "od" u testu je 1.1. tekuće godine)
const xmlIzlaznog = ({ broj = "241/1/15", datum = `${GOD}-11-30`, napomena = "RN 170-900", iznos = "1000.00" } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>${broj}</cbc:ID><cbc:IssueDate>${datum}</cbc:IssueDate><cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:Note>${napomena}</cbc:Note><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cbc:EndpointID schemeID="9934">99999999994</cbc:EndpointID>
    <cac:PartyLegalEntity><cbc:RegistrationName>Izmišljeni prodavatelj d.o.o.</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cbc:EndpointID schemeID="9934">12345678903</cbc:EndpointID>
    <cac:PartyLegalEntity><cbc:RegistrationName>Izmišljeni kupac d.o.o.</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
  <cac:PaymentTerms><cbc:Note>Uvjeti plaćanja prema dogovoru</cbc:Note></cac:PaymentTerms>
  <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">250.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="EUR">${iznos}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="EUR">1250.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="EUR">1250.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:Note>Prema narudžbi naručitelja, projekt RN 500-65</cbc:Note><cbc:InvoicedQuantity unitCode="H87">2</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="EUR">1000.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>Konstrukcija stranica, projekt naručitelja RN 500-65</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="EUR">500.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
</Invoice>`;

const pisi = (rel, sadrzaj) => { const f = path.join(baza, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, sadrzaj); };

try {
  // ---------- Čitanje ----------
  const r = procitajIzlazniRacun(xmlIzlaznog());
  provjeri(r.broj === "241/1/15" && r.datum === `${GOD}-11-30` && r.vrsta === "racun", "osnovni podaci");
  provjeri(r.kupac.oib === "12345678903" && r.kupac.naziv === "Izmišljeni kupac d.o.o.", "kupac (druga strana), ne prodavatelj");
  provjeri(r.napomene.length === 1 && r.napomene[0] === "RN 170-900", "napomene ZAGLAVLJA (bez napomene stavke i uvjeta plaćanja)");
  provjeri(r.iznosi.neto === 1000 && r.stavke.length === 1 && r.stavke[0].kolicina === 2 && r.stavke[0].jm === "kom", "iznosi i stavke");
  provjeri(!("pdf" in r) && !("dobavljac" in r), "PDF i dobavljač se ne šalju");

  // ---------- Preuzimanje ----------
  const god = new Date().getFullYear();
  pisi(`${god}/Dokumenti_IFA/IFB/000241/1_26-241-1-15.xml`, xmlIzlaznog({ datum: `${god}-11-30` }));
  pisi(`${god}/Dokumenti_IFA/IFB/000241/.racun.pdf`, "%PDF-1.3 izmišljeno");
  pisi(`${god}/Dokumenti_IFA/IFZ/000099/1_26-99-1-16.xml`, xmlIzlaznog({ broj: "99/1/16", napomena: "RN 140-900", datum: `${god}-11-30` }));
  pisi(`${god}/Dokumenti_IFA/IFZ/000100/1_26-100-1-16.xml`, "<Invoice><cbc:ID>neispravan"); // pokvaren XML
  pisi(`${god}/Dokumenti_IFA/IFB/000242/1_26-242-1-15.xml`, xmlIzlaznog({ broj: "242/1/15", datum: `${god - 1}-12-31` })); // prije početka
  pisi(`${god}/Dokumenti_IFA/IFB/000243/neka.pdf`, "%PDF-1.3"); // još bez XML-a
  pisi(`${god}/Dokumenti_IFA/IFM/000001/1_26-1-1-17.xml`, xmlIzlaznog({ broj: "1/1/17" })); // IFM se ne gleda
  pisi(`${god}/Dokumenti_IFA/TMP_UID_IFB_0101/x.xml`, xmlIzlaznog({ broj: "tmp" }));
  pisi(`${god}/Dokumenti_UFA/UFA/000001/ulazni.xml`, xmlIzlaznog({ broj: "ulazni" }));
  const prije = new Map(); // ništa se u "Konplastu" ne smije promijeniti
  const sveDatoteke = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? sveDatoteke(path.join(d, x.name)) : [path.join(d, x.name)]));
  sveDatoteke(baza).forEach((f) => prije.set(f, fs.statSync(f).mtimeMs));

  const poslani = [];
  let odgovorPost = (b) => ({ id: `id-${b.izvorKljuc}`, stanje: "novi" });
  const api = async (metoda, ruta, tijelo) => {
    if (metoda === "GET") return { od: `${god}-01-01` };
    const o = odgovorPost(tijelo);
    if (o instanceof Error) throw o;
    poslani.push(tijelo);
    return o;
  };
  const zapis = [];
  const stanjeDat = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "econ-izlazni-stanje-")), "izlazni-racuni-stanje.json");
  const okolina = { korijenKonplasta: baza, datotekaStanjaIzlaznih: stanjeDat };
  let n = await obradiIzlazneRacune(api, okolina, (...a) => zapis.push(a.join(" ")));
  const kljucevi = poslani.map((x) => x.izvorKljuc).sort();
  provjeri(n === 2 && JSON.stringify(kljucevi) === JSON.stringify([`${god}/IFB/000241`, `${god}/IFZ/000099`]), `poslana 2 računa iz IFB i IFZ (${kljucevi.join(", ")})`);
  provjeri(poslani.every((x) => /^[a-f0-9]{64}$/.test(x.sazetak) && x.racun.napomene.length), "sažetak XML-a i napomene poslani");
  provjeri(zapis.some((z) => /IFZ\/000100/.test(z)) && zapis.some((z) => /→ ERP: 2/.test(z)), "pokvaren XML zabilježen u zapisnik, ostali poslani");
  const stanje = JSON.parse(fs.readFileSync(stanjeDat, "utf8"));
  provjeri(stanje.mape[`${god}/IFB/000242`]?.napomena?.startsWith("prije") && stanje.mape[`${god}/IFB/000243`]?.napomena === "čeka XML", "stari račun preskočen, mapa bez XML-a čeka");

  poslani.length = 0; zapis.length = 0;
  n = await obradiIzlazneRacune(api, okolina, (...a) => zapis.push(a.join(" ")));
  provjeri(n === 0 && poslani.length === 0 && zapis.length === 0, "drugi krug: ništa se ne šalje ni ne bilježi ponovno");

  // izmijenjen XML (Konplast ponovno zapiše račun) → šalje se ponovno
  await new Promise((res) => setTimeout(res, 20));
  pisi(`${god}/Dokumenti_IFA/IFB/000241/1_26-241-1-15.xml`, xmlIzlaznog({ iznos: "1100.00" }));
  fs.utimesSync(path.join(baza, `${god}/Dokumenti_IFA/IFB/000241`), new Date(), new Date(Date.now() + 5000));
  odgovorPost = (b) => ({ id: `id-${b.izvorKljuc}`, stanje: "izmijenjen" });
  n = await obradiIzlazneRacune(api, okolina);
  provjeri(n === 1 && poslani.length === 1 && poslani[0].racun.iznosi.neto === 1100, "izmijenjen XML poslan ponovno");

  // ERP odbije račun (4xx) → greška tog računa, ne ponavlja se; prekid veze → krug staje, isti račun ide idući put
  pisi(`${god}/Dokumenti_IFA/IFB/000250/a.xml`, xmlIzlaznog({ broj: "250/1/15" }));
  pisi(`${god}/Dokumenti_IFA/IFB/000251/b.xml`, xmlIzlaznog({ broj: "251/1/15" }));
  odgovorPost = (b) => (b.izvorKljuc.endsWith("000250") ? new Error("POST /api/most/izlazni-racuni → 400 {\"error\":\"Račun nema datum.\"}") : new Error("fetch failed"));
  let bacio = null;
  try { await obradiIzlazneRacune(api, okolina, (...a) => zapis.push(a.join(" "))); } catch (x) { bacio = x; }
  const st2 = JSON.parse(fs.readFileSync(stanjeDat, "utf8"));
  provjeri(st2.mape[`${god}/IFB/000250`]?.greska?.includes("400") && st2.mape[`${god}/IFB/000250`]?.gotovo === true, "4xx: račun označen greškom, ne šalje se ponovno");
  provjeri(bacio?.message === "fetch failed" && !st2.mape[`${god}/IFB/000251`], "prekid veze: krug prekinut, račun nije označen");
  odgovorPost = (b) => ({ id: `id-${b.izvorKljuc}`, stanje: "novi" });
  poslani.length = 0;
  n = await obradiIzlazneRacune(api, okolina);
  provjeri(n === 1 && poslani[0]?.izvorKljuc === `${god}/IFB/000251`, "idući krug: račun nakon prekida poslan, onaj s 4xx ne");

  // nedostupna mapa → jedna obavijest, ne svaki krug
  const zapisN = [];
  const okolinaN = { korijenKonplasta: path.join(baza, "nema"), datotekaStanjaIzlaznih: stanjeDat + ".n" };
  await obradiIzlazneRacune(api, okolinaN, (...a) => zapisN.push(a.join(" ")));
  await obradiIzlazneRacune(api, okolinaN, (...a) => zapisN.push(a.join(" ")));
  provjeri(zapisN.length === 1 && /nije dostupna/.test(zapisN[0]), "nedostupna mapa zabilježena samo jednom");

  // ERP bez datuma → ništa
  const n0 = await obradiIzlazneRacune(async () => ({ od: null }), okolina);
  provjeri(n0 === 0, "bez datuma iz ERP-a preuzimanje je isključeno");

  const nepromijenjeno = [...prije.entries()].every(([f, m]) => f.includes("000241") || (fs.existsSync(f) && fs.statSync(f).mtimeMs === m));
  provjeri(nepromijenjeno, "u mapi \"Konplasta\" most ništa nije promijenio");
} catch (e) {
  console.error(e);
  neuspjeh++;
} finally {
  fs.rmSync(baza, { recursive: true, force: true });
}
console.log(neuspjeh ? `\n${neuspjeh} provjera NIJE prošlo` : "\nSve provjere izlaznih računa prošle.");
process.exit(neuspjeh ? 1 : 0);
