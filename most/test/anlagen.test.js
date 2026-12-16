// Prilozi iz mape "Anlagen <broj>" (lib/anlagen.js), Schlussrechnung i izgled prikaza (korekcije 14.12.2026). Privremena mapa, izmišljene datoteke.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import { nadjiAnlagen, oznakaRacuna } from "../lib/anlagen.js";
import { procitajKonplast, izradi } from "../lib/pretvori.js";
import { izracunaj } from "../lib/kumulativ.js";
import { napraviPrikazPdf } from "../lib/prikaz.js";

const mapa = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "most-anlagen-"));
try {
  // Probne datoteke: dvostranični PDF, PNG 1×1, Word (preskače se), prazna datoteka
  const doc = await PDFDocument.create(); doc.addPage(); doc.addPage();
  const pdfBajtovi = Buffer.from(await doc.save());
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const racuni = path.join(tmp, "Rechnungen");
  const anl = path.join(racuni, "Anlagen 107-1-8");
  fs.mkdirSync(anl, { recursive: true });
  fs.writeFileSync(path.join(anl, "10 CMR.png"), png);
  fs.writeFileSync(path.join(anl, "2 Lieferschein.pdf"), pdfBajtovi);
  fs.writeFileSync(path.join(anl, "Notiz.docx"), "x");
  fs.writeFileSync(path.join(anl, "leer.pdf"), "");

  provjeri(oznakaRacuna("107/1/8") === "107-1-8", "oznaka broja računa 107/1/8 → 107-1-8");
  const a = nadjiAnlagen([path.join(tmp, "nema"), racuni], "107/1/8");
  provjeri(a.mapa === anl, "mapa Anlagen pronađena u mapi računa");
  provjeri(a.datoteke.map((d) => d.naziv).join("|") === "2 Lieferschein.pdf|10 CMR.png", `redom po nazivu (brojevi prirodno): ${a.datoteke.map((d) => d.naziv).join(", ")}`);
  provjeri(a.poruke.some((p) => /Notiz\.docx je preskočen/.test(p)) && a.poruke.some((p) => /leer\.pdf je prazan/.test(p)), "Word i prazna datoteka preskočeni s porukom");
  provjeri(nadjiAnlagen([racuni], "9/1/3").datoteke.length === 0 && /Nema mape "Anlagen 9-1-3"/.test(nadjiAnlagen([racuni], "9/1/3").poruke[0]), "bez mape: nema priloga, poruka");
  fs.renameSync(anl, path.join(racuni, "anlagen_107-1-8"));
  provjeri(nadjiAnlagen([racuni], "107/1/8").datoteke.length === 2, "naziv mape: velika/mala slova i _ umjesto razmaka svejedno");

  // Izrada XRechnunga s prilozima (RN 170-288, 1. Abschlag)
  const racun = procitajKonplast(fs.readFileSync(path.join(mapa, "primjeri", "konplast-107-1-8.xml"), "utf8"));
  const cfg = JSON.parse(fs.readFileSync(path.join(mapa, "primjeri", "kumulativ-RN-170-288.json"), "utf8"));
  const postavke = JSON.parse(fs.readFileSync(path.join(mapa, "postavke.json"), "utf8"));
  const ctx = { prodavatelj: postavke.prodavatelj, eAdresa: "e-rechnung@example.com", referenca: "", sifra: "RN 170-288", kumulativ: cfg };
  const s = await izradi(racun, { ...ctx, anlagen: a.datoteke });
  provjeri((s.xml.match(/<cac:AdditionalDocumentReference>/g) || []).length === 3, "XML: Zahlungsspezifikation + 2 priloga (BG-24)");
  provjeri(s.xml.includes('filename="2 Lieferschein.pdf"') && s.xml.includes('mimeCode="image/png" filename="10 CMR.png"'), "XML: nazivi i vrste priloga");
  provjeri(s.xml.includes("<cbc:Note>BV:") && s.xml.includes("1. Abschlagsrechnung") && !s.xml.includes("Anrechnung der Vorauszahlung") && !s.xml.includes("Details siehe"), "napomena: BV, 1. Abschlagsrechnung; bez Anrechnung/Details");
  provjeri(/<cac:PaymentTerms><cbc:Note>Zahlungsziel: \d\d\.\d\d\.\d{4}<\/cbc:Note>/.test(s.xml) && !s.xml.includes("ohne Abzug"), "Zahlungsbedingungen bez \"ohne Abzug\"");
  const prikaz = await PDFDocument.load(await napraviPrikazPdf(s.xml));
  provjeri(prikaz.getPageCount() === 5, `prikaz: račun + Zahlungsspezifikation + 2 str. PDF priloga + slika = 5 stranica (${prikaz.getPageCount()})`);

  // Schlussrechnung: oznaka i odbitak SVEG preostalog avansa
  const k = izracunaj({ gesamtauftrag: 100000, vorauszahlung: 30000, racuni: [{ vrsta: "aconto", broj: "1", iznos: 30000 }, { vrsta: "racun", broj: "2", iznos: 42000, kumulativ: 60000 }] }, 30000, { schluss: true });
  provjeri(k.avansUkupno === 30000 && k.avansOvajRacun === 12000 && k.zaPlatiti === 18000 && k.rest === 18000, `Schluss: izvedba 90.000 < ugovora → odbija se preostalih 12.000 avansa, za platiti 18.000 (${k.zaPlatiti})`);
  const kA = izracunaj({ gesamtauftrag: 100000, vorauszahlung: 30000, racuni: [{ vrsta: "aconto", broj: "1", iznos: 30000 }, { vrsta: "racun", broj: "2", iznos: 42000, kumulativ: 60000 }] }, 30000);
  provjeri(kA.avansOvajRacun === 9000, "Abschlag (bez Schluss): razmjerno 9.000");
  const sch = await izradi(racun, { ...ctx, schluss: true });
  provjeri(sch.xml.includes("Schlussrechnung") && !sch.xml.includes("Abschlagsrechnung</cbc:Note>") && !/\n1\. Abschlagsrechnung/.test(sch.xml), "Schlussrechnung umjesto N. Abschlagsrechnung u napomeni");
  provjeri(sch.sazetak.restZuZahlen === 96636.47 && sch.sazetak.zaPlatiti === 149560, `Schluss RN 170-288: Endbetrag 149.560; Rest zu zahlen 149.560 − cijeli avans 52.923,53 = 96.636,47 (${sch.sazetak.restZuZahlen})`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (neuspjeh) { console.log(`\n${neuspjeh} provjera nije prošlo`); process.exit(1); }
console.log("\nSve provjere priloga prošle");
