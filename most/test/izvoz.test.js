// Fakture-IZVOZ u mostu (lib/izvoz.js + obradi.js): oznake i skenovi otpremnica/CMR-a, zapis bez prepisivanja, spajanje PDF-a i slika,
// izrada Rechnunga (mapa računa + ECON_Fakture-IZVOZ), popis i spremanje skena, XRechnung s kumulativom iz ERP obračuna i gotovim
// Rechnung PDF-om kao prilogom. Privremene mape; računi iz mape primjeri, ostalo izmišljeno.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import * as IZ from "../lib/izvoz.js";
import { obradi } from "../lib/obradi.js";

const mapa = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };
const pdfStranica = async (n = 1) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i++) d.addPage([595, 842]); return Buffer.from(await d.save()); };
// Najmanji valjani PNG (1×1) za sken kao sliku.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const brojStranica = async (b) => (await PDFDocument.load(b)).getPageCount();

provjeri(IZ.normalizirajOznaku("OTP-30-11-2/26") === "OTP-30-11-2-26" && IZ.normalizirajOznaku("otp 30-11-2-26 potpisano.pdf") === "OTP-30-11-2-26-POTPISANO", "Oznaka: broj dokumenta i naziv datoteke u istom obliku");
const skenovi = [{ datoteka: "OTP-30-11-2-261.pdf" }, { datoteka: "OTP-30-11-2-26.pdf" }, { datoteka: "OTP-30-11-2-26_rev2.pdf" }, { datoteka: "CMR 30-11-1-26 potpisan.jpg" }].map((s) => ({ ...s, oznaka: IZ.normalizirajOznaku(s.datoteka) }));
provjeri(IZ.skenDokumenta(skenovi, "OTP-30-11-2/26")?.datoteka === "OTP-30-11-2-26_rev2.pdf", "Sken: najnovija revizija, OTP-30-11-2-261 ne pogađa OTP-30-11-2-26");
provjeri(IZ.skenDokumenta(skenovi, "CMR-30-11-1/26")?.datoteka === "CMR 30-11-1-26 potpisan.jpg" && IZ.skenDokumenta(skenovi, "CMR-01-12-1/26") === null, "Sken: naziv s razmacima i dodatkom; nepostojeći → null");
provjeri(IZ.nazivRechnunga("138/1/8") === "Rechnung Nr. 138-1-8.pdf" && IZ.nazivIzvoz("138/1/8", "RN 170-298", 2026) === "Econ_Račun_138-1-8_170-298_2026.pdf", "Nazivi: kao dosadašnji Rechnung u mapi računa i Word u ECON_Fakture-IZVOZ");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "econ-izvoz-"));
try {
  // Zapis bez prepisivanja.
  const zm = path.join(tmp, "zapis");
  const a = IZ.zapisiBezPrepisivanja(zm, "R.pdf", Buffer.from("%PDF-a")), b = IZ.zapisiBezPrepisivanja(zm, "R.pdf", Buffer.from("%PDF-b")), c = IZ.zapisiBezPrepisivanja(zm, "R.pdf", Buffer.from("%PDF-b"));
  provjeri(path.basename(a.putanja) === "R.pdf" && path.basename(b.putanja) === "R_rev1.pdf" && c.status === "postoji" && fs.readFileSync(a.putanja, "latin1") === "%PDF-a", "Zapis: postojeća datoteka ostaje, nova verzija _rev1, isti sadržaj se ne ponavlja");

  // Spajanje PDF-a i slike.
  const spojeno = await IZ.spojiPdf([{ bajtovi: await pdfStranica(2) }, { bajtovi: PNG }, { bajtovi: await pdfStranica(1) }]);
  provjeri(await brojStranica(spojeno) === 4, "Spajanje: 2 + slika (1 stranica) + 1 = 4 stranice");

  // Projekt na "Z:" s mapom računa i skenovima; mapa godine za ECON_Fakture-IZVOZ.
  const korijen = path.join(tmp, "Projekti");
  const fakture = path.join(korijen, "RN 170-999_Test", "07 Fakture");
  fs.mkdirSync(path.join(fakture, "Otpremnice"), { recursive: true });
  fs.writeFileSync(path.join(fakture, "Otpremnice", "CMR-30-11-1-26.png"), PNG);
  fs.writeFileSync(path.join(fakture, "Otpremnice", "OTP-30-11-2-26.pdf"), await pdfStranica(1));
  const korijenDok = path.join(tmp, "Z", "ECON_{godina}", "ECON_{godina}");
  fs.mkdirSync(path.join(tmp, "Z", "ECON_2026", "ECON_2026"), { recursive: true });
  const postavke = JSON.parse(fs.readFileSync(path.join(mapa, "postavke.json"), "utf8"));
  const okolina = { korijen, korijenDokumenata: korijenDok, postavke: { ...postavke, mapeRacuna: ["Fakture", "Rechnungen"] }, probno: false, primjeri: path.join(tmp, "nema") };
  const z = { sifra: "RN 170-999", mapa: "", racunBroj: "13/1/8", racunDatum: "2026-12-14", izvozId: "iz-1", vrstaRacuna: "obracun", izvorId: "l2",
    dokumenti: [{ vrsta: "CMR", oznaka: "CMR-30-11-1-26" }, { vrsta: "OTP", oznaka: "OTP-30-11-2-26" }, { vrsta: "OTP", oznaka: "OTP-01-12-1-26" }] };

  const popis = await IZ.popisSkenova(z, okolina);
  provjeri(popis.skenovi.join() === "CMR-30-11-1-26.png,OTP-30-11-2-26.pdf" && popis.mapaSkenova.endsWith(path.join("07 Fakture", "Otpremnice")), "Popis skenova u <07 Fakture>\\Otpremnice");

  const rechnung = await pdfStranica(2), aufmass = await pdfStranica(1), abrechnung = await pdfStranica(1);
  const apiBajtovi = async (ruta) => { if (ruta.includes("/izvoz/racun/iz-1/pdf")) return rechnung; if (ruta.includes("/izvoz/sken/sk-1")) return PNG; throw new Error(`neočekivano ${ruta}`); };
  const dohvatiObracun = async () => ({ prilozi: [{ vrsta: "aufmass", bajtovi: aufmass }, { vrsta: "abrechnung", bajtovi: abrechnung }] });
  const r = await IZ.izradiRechnung(z, okolina, { apiBajtovi, dohvatiObracun });
  const uProjektu = path.join(fakture, "Rechnung Nr. 13-1-8.pdf");
  const uIzvozu = path.join(tmp, "Z", "ECON_2026", "ECON_2026", "Econ_2026_Fakture", "ECON_Fakture-IZVOZ_2026", "Econ_Račun_13-1-8_170-999_2026.pdf");
  provjeri(r.status === "Gotovo" && fs.existsSync(uProjektu) && fs.existsSync(uIzvozu), "Rechnung spremljen u mapu računa projekta i u ECON_Fakture-IZVOZ_2026");
  provjeri(await brojStranica(fs.readFileSync(uProjektu)) === 2 + 1 + 1 + 1 + 1, "Rechnung: 2 str. + Aufmaß + Abrechnung + CMR (slika) + otpremnica = 6 stranica");
  provjeri(r.nedostaje.join() === "OTP-01-12-1-26" && r.poruke.some((p) => /Nema skena/.test(p)), "Rechnung: javlja otpremnicu bez skena");
  const r2 = await IZ.izradiRechnung(z, okolina, { apiBajtovi, dohvatiObracun: async () => ({ prilozi: [{ vrsta: "potpisano", bajtovi: await pdfStranica(2) }, { vrsta: "aufmass", bajtovi: aufmass }, { vrsta: "abrechnung", bajtovi: abrechnung }] }) });
  provjeri(r2.datoteke.some((d) => d.naziv === "Rechnung Nr. 13-1-8_rev1.pdf") && await brojStranica(fs.readFileSync(path.join(fakture, "Rechnung Nr. 13-1-8_rev1.pdf"))) === 7, "Ponovna izrada: _rev1 (potpisana potvrda od 2 str. umjesto Aufmaßblatta = 7 str.), prvi ostaje");

  // Spremanje skena iz ERP-a.
  const obrisano = [];
  const s = await IZ.spremiSken({ ...z, skenId: "sk-1", oznaka: "OTP-01-12-1/26", nastavak: "png" }, okolina, { apiBajtovi, api: async (m, ruta) => { obrisano.push(`${m} ${ruta}`); } });
  provjeri(fs.existsSync(path.join(fakture, "Otpremnice", "OTP-01-12-1-26.png")) && obrisano.join() === "DELETE /api/most/izvoz/sken/sk-1" && s.skenovi.includes("OTP-01-12-1-26.png"), "Sken iz ERP-a spremljen u Otpremnice, ERP briše svoju kopiju");
  let greska = ""; try { await IZ.spremiSken({ ...z, skenId: "sk-1", oznaka: "../zlo", nastavak: "pdf" }, okolina, { apiBajtovi, api: async () => {} }); } catch (e) { greska = e.message; }
  provjeri(/Neispravna oznaka/.test(greska), "Sken s neispravnom oznakom se odbija");

  // XRechnung: račun 13/1/8 iz primjera, bez kumulativ.json — kumulativ iz ERP obračuna, prilog = gotov Rechnung iz Fakture-IZVOZ.
  fs.copyFileSync(path.join(mapa, "primjeri", "konplast-13-1-8.xml"), path.join(fakture, "1_26-13-1-8.xml"));
  const cfg = JSON.parse(fs.readFileSync(path.join(mapa, "primjeri", "kumulativ-RN-170-208.json"), "utf8"));
  const kumulativErp = { gesamtauftrag: cfg.gesamtauftrag, vorauszahlung: cfg.vorauszahlung, racuni: cfg.racuni.filter((x) => x.broj !== "13/1/8"), izvor: "ERP" };
  const java = fs.existsSync(path.join(mapa, "alati", "java")) ? fs.readdirSync(path.join(mapa, "alati", "java")).map((d) => path.join(mapa, "alati", "java", d, "bin", "java.exe")).find((p) => fs.existsSync(p)) : null;
  const okX = { ...okolina, probno: true, probnoIzlaz: path.join(tmp, "proba"), java, jar: path.join(mapa, "alati", "validator.jar"), konfig: path.join(mapa, "alati", "konfig"),
    dohvatiObracun: async () => ({ auftragsNr: "4500-1", list: { rb: 3 }, prilozi: [{ vrsta: "abrechnung", naziv: "Abrechnungsblatt III.pdf", mime: "application/pdf", bajtovi: abrechnung }], kumulativ: kumulativErp }),
    dohvatiIzvoz: async () => ({ nadjeno: true, id: "iz-1" }) };
  const x = await obradi({ sifra: "RN 170-999", mapa: "", eAdresa: "e-rechnung@example.com", referenca: "", racunBroj: "13/1/8" }, okX);
  provjeri(x.poruke.includes("Način: Abschlag s kumulativom iz ERP obračuna"), "XRechnung: bez kumulativ.json koristi kumulativ iz ERP obračuna");
  provjeri(x.poruke.some((p) => p === "Prilog: Rechnung Nr. 13-1-8_rev1.pdf (Rechnung iz Fakture-IZVOZ).") , "XRechnung: prilog je najnovija verzija Rechnunga iz Fakture-IZVOZ");
  const xml = fs.readFileSync(x.datoteke.find((d) => /^XRechnung_.*\.xml$/.test(d.naziv)).putanja, "utf8");
  provjeri((xml.match(/<cac:AdditionalDocumentReference>/g) || []).length === 2 && xml.includes('filename="Zahlungsspezifikation_13-1-8.pdf"') && xml.includes('filename="Rechnung Nr. 13-1-8_rev1.pdf"') && !xml.includes("Abrechnungsblatt III.pdf"), "XRechnung: prilozi = tablica kumulativa mosta + gotov Rechnung, bez pojedinačnog Abrechnungsblatta");
  provjeri(xml.includes('<cbc:PayableAmount currencyID="EUR">'), "XRechnung: iznos za platiti iz kumulativa");
  if (java) provjeri(x.status === "Valjano", `Službena provjera (ERP kumulativ + Rechnung prilog): ${x.status}${(x.validacija?.greske || []).length ? " — " + x.validacija.greske.map((g) => g.id).join(", ") : ""}`);
  else console.log("-- Java nije u most/alati/java — službena provjera preskočena");
  provjeri(!fs.existsSync(path.join(fakture, "kumulativ.json")), "XRechnung s ERP kumulativom ne zapisuje kumulativ.json");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (neuspjeh) { console.error(`${neuspjeh} provjera nije prošlo.`); process.exit(1); }
console.log("Sve provjere su prošle.");
