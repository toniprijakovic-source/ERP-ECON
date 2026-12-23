// PDF dokumenti iz ERP-a u zajedničke mape na Z: — mapa po oznaci i godini, nikad prepisivanje, revizije _revN, sigurnosna pravila, probni način.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spremiDokument, obradiDokumenteZ } from "../lib/dokumenti-z.js";
import { Greska } from "../lib/pretvori.js";

let neuspjeh = 0;
const provjeri = (uvjet, opis) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}`); if (!uvjet) neuspjeh++; };
const baza = fs.mkdtempSync(path.join(os.tmpdir(), "econ-dokz-"));
const korijen = path.join(baza, "ECON_{godina}", "ECON_{godina}");
const god = path.join(baza, "ECON_2026", "ECON_2026");
fs.mkdirSync(path.join(god, "Econ_2026_Ponude", "ECON_Ponude_2026_INO"), { recursive: true });
fs.mkdirSync(path.join(god, "Econ_2026_Nabava"), { recursive: true });
const okolina = { korijenDokumenata: korijen, probno: false, probnoIzlaz: path.join(baza, "proba-izlaz"), postavke: {} };
const PDF = (s) => Buffer.from(`%PDF-1.3\n% ${s}\n%%EOF\n`, "latin1");
const baci = (fn) => { try { fn(); return null; } catch (e) { return e; } };

try {
  let r = spremiDokument({ mapa: "ponudeINO", godina: 2026, naziv: "PON-2026-040.pdf", nacin: "novi" }, PDF("a"), okolina);
  const ponINO = path.join(god, "Econ_2026_Ponude", "ECON_Ponude_2026_INO", "PON-2026-040.pdf");
  provjeri(r.status === "spremljeno" && r.putanja === ponINO && fs.readFileSync(ponINO).equals(PDF("a")), "ponuda INO ide u Econ_2026_Ponude\\ECON_Ponude_2026_INO");

  r = spremiDokument({ mapa: "ponudeINO", godina: 2026, naziv: "PON-2026-040.pdf", nacin: "novi" }, PDF("a"), okolina);
  provjeri(r.status === "postoji" && !r.poruka, "isti sadržaj ponovno = već postoji, bez duplikata");
  r = spremiDokument({ mapa: "ponudeINO", godina: 2026, naziv: "PON-2026-040.pdf", nacin: "novi" }, PDF("drukčije"), okolina);
  provjeri(r.status === "postoji" && /nije prepisana/.test(r.poruka) && fs.readFileSync(ponINO).equals(PDF("a")), "automatsko spremanje: postojeća datoteka drugog sadržaja se NE prepisuje");
  provjeri(fs.readdirSync(path.dirname(ponINO)).length === 1, "u mapi INO i dalje jedna datoteka");

  const nar = path.join(god, "Econ_2026_Nabava");
  r = spremiDokument({ mapa: "nabava", godina: 2026, naziv: "Narudžba NAR-2026-076.pdf", nacin: "novi" }, PDF("v0"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(nar, "Narudžba NAR-2026-076.pdf"), "narudžbenica s dijakritikom u nazivu");
  r = spremiDokument({ mapa: "nabava", godina: 2026, naziv: "Narudžba NAR-2026-076.pdf", nacin: "revizija" }, PDF("v1"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja.endsWith("Narudžba NAR-2026-076_rev1.pdf"), "ručna izmjena → _rev1");
  r = spremiDokument({ mapa: "nabava", godina: 2026, naziv: "Narudžba NAR-2026-076.pdf", nacin: "revizija" }, PDF("v2"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja.endsWith("_rev2.pdf") && fs.readFileSync(path.join(nar, "Narudžba NAR-2026-076.pdf")).equals(PDF("v0")), "sljedeća izmjena → _rev2, original netaknut");
  r = spremiDokument({ mapa: "nabava", godina: 2026, naziv: "Narudžba NAR-2026-076.pdf", nacin: "revizija" }, PDF("v1"), okolina);
  provjeri(r.status === "postoji" && r.putanja.endsWith("_rev1.pdf"), "izmjena istog sadržaja kao _rev1 → već postoji");

  r = spremiDokument({ mapa: "upitiTransport", godina: 2026, naziv: "UPIT ZA TRANSPORT TU-2026-027.pdf", nacin: "novi" }, PDF("t"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(god, "Econ_2026_Upiti", "Upiti za transport", "UPIT ZA TRANSPORT TU-2026-027.pdf"), "upit za transport: Econ_2026_Upiti\\Upiti za transport");

  r = spremiDokument({ mapa: "otpremnice", godina: 2026, naziv: "OTP-30-11-2_26.pdf", nacin: "novi" }, PDF("o"), okolina);
  provjeri(r.putanja === path.join(god, "Econ_2026_Podloge", "Otpremnice", "2026", "OTP-30-11-2_26.pdf"), "otpremnica: Podloge\\Otpremnice\\<godina> (podmape koje fale se stvaraju unutar godine)");

  // Od 2027. otpremnice i CMR idu u Econ_<god>_Otpremnice i CMR (Podloge su u ECON_TRAJNO); 2026. ostaje u Podlogama.
  const god27 = path.join(baza, "ECON_2027", "ECON_2027");
  fs.mkdirSync(god27, { recursive: true });
  r = spremiDokument({ mapa: "otpremnice", godina: 2027, naziv: "OTP-04-01-1_27.pdf", nacin: "novi" }, PDF("o27"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(god27, "Econ_2027_Otpremnice i CMR", "Otpremnice", "OTP-04-01-1_27.pdf"), "otpremnica 2027.: Econ_2027_Otpremnice i CMR\\Otpremnice");
  r = spremiDokument({ mapa: "cmr", godina: 2027, naziv: "270104_CMR_RN_170-330.pdf", nacin: "novi" }, PDF("c27"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(god27, "Econ_2027_Otpremnice i CMR", "CMR", "270104_CMR_RN_170-330.pdf"), "CMR 2027.: Econ_2027_Otpremnice i CMR\\CMR");
  provjeri(!fs.existsSync(path.join(god27, "Econ_2027_Podloge")), "u 2027. se NE stvara Econ_2027_Podloge");
  r = spremiDokument({ mapa: "cmr", godina: 2026, naziv: "261230_CMR_RN_170-298.pdf", nacin: "novi" }, PDF("c26"), okolina);
  provjeri(r.putanja === path.join(god, "Econ_2026_Podloge", "CMR-ispunjeno", "261230_CMR_RN_170-298.pdf"), "CMR s datumom iz 2026. i dalje ide u Podloge\\CMR-ispunjeno 2026.");
  r = spremiDokument({ mapa: "nabava", godina: 2027, naziv: "Narudžba NAR-2027-001.pdf", nacin: "novi" }, PDF("n27"), okolina);
  provjeri(r.putanja === path.join(god27, "Econ_2027_Nabava", "Narudžba NAR-2027-001.pdf"), "ostale mape u 2027. nepromijenjene (Nabava)");
  fs.rmSync(path.join(baza, "ECON_2027"), { recursive: true, force: true }); // dalje se provjerava da se mapa 2027. ne stvara sama

  let e = baci(() => spremiDokument({ mapa: "ponudeHR", godina: 2027, naziv: "PON-2027-001.pdf" }, PDF("x"), okolina));
  provjeri(e instanceof Greska && /Mapa godine ne postoji/.test(e.message) && !fs.existsSync(path.join(baza, "ECON_2027")), "mapa godine koja ne postoji se NE stvara");
  e = baci(() => spremiDokument({ mapa: "../../Windows", godina: 2026, naziv: "a.pdf" }, PDF("x"), okolina));
  provjeri(e instanceof Greska && /Nepoznata mapa/.test(e.message), "nepoznata oznaka mape → greška");
  e = baci(() => spremiDokument({ mapa: "toString", godina: 2026, naziv: "a.pdf" }, PDF("x"), okolina));
  provjeri(e instanceof Greska && /Nepoznata mapa/.test(e.message), "oznaka iz prototipa (toString) → greška");
  for (const los of ["..\\x.pdf", "a/b.pdf", "C:\\x.pdf", "x.exe", " x.pdf", "con.pdf", "..pdf", ".x.pdf", "Upit 26-1.xlsx", "Upit 26-1.jpg"]) {
    e = baci(() => spremiDokument({ mapa: "upiti", godina: 2026, naziv: los }, PDF("x"), okolina));
    provjeri(e instanceof Greska && /Neispravan naziv/.test(e.message), `naziv "${los}" se odbija`);
  }
  e = baci(() => spremiDokument({ mapa: "upiti", godina: 2026, naziv: "Upit 26-1.pdf" }, Buffer.from("nije pdf"), okolina));
  provjeri(e instanceof Greska && /nije PDF/.test(e.message), "sadržaj koji nije PDF se odbija");
  e = baci(() => spremiDokument({ mapa: "upiti", godina: "2026/../..", naziv: "Upit 26-1.pdf" }, PDF("x"), okolina));
  provjeri(e instanceof Greska && /godina/.test(e.message), "neispravna godina se odbija");

  // Točke u nazivu nisu putanja: "a..pdf" je dopušten naziv (razduženje ima "2026..xlsx").
  r = spremiDokument({ mapa: "upiti", godina: 2026, naziv: "Upit 26-9..pdf" }, PDF("tocke"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(god, "Econ_2026_Upiti", "Upit 26-9..pdf"), "dvije točke prije nastavka su dopuštene (ostaju u istoj mapi)");

  // Probni način: ništa na Z:
  r = spremiDokument({ mapa: "upiti", godina: 2026, naziv: "Upit 26-132.pdf" }, PDF("p"), { ...okolina, probno: true });
  provjeri(r.putanja.startsWith(path.join(baza, "proba-izlaz")) && !fs.existsSync(path.join(god, "Econ_2026_Upiti", "Upit 26-132.pdf")), "probni način piše samo u proba-izlaz");

  // ---------- Nove mape godine: potvrde narudžbe, narudžbe za transport, Excel razduženja ----------
  r = spremiDokument({ mapa: "potvrde", godina: 2026, naziv: "Auftragsbestätigung_ 026-90-AB.pdf", nacin: "novi" }, PDF("ab"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(god, "Econ_2026_Potvrda narudžbe".normalize("NFC"), "Auftragsbestätigung_ 026-90-AB.pdf"), "potvrda narudžbe: Econ_2026_Potvrda narudžbe (NFC, razmak iza _)");
  r = spremiDokument({ mapa: "potvrde", godina: 2026, naziv: "Auftragsbestätigung_ 026-90-AB.pdf", nacin: "revizija" }, PDF("ab2"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja.endsWith("Auftragsbestätigung_ 026-90-AB_rev1.pdf"), "izmjena potvrde → _rev1");
  r = spremiDokument({ mapa: "narudzbeTransporta", godina: 2026, naziv: "NARUDŽBA ZA TRANSPORT TN-2026-900.pdf", nacin: "novi" }, PDF("tn"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(god, "Econ_2026_Nabava", "Narudzba za transport", "NARUDŽBA ZA TRANSPORT TN-2026-900.pdf"), "narudžba za transport: Econ_2026_Nabava\\Narudzba za transport (mapa bez ž)");
  const XLSX = (s) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(`xlsx ${s} `.padEnd(40, "."), "latin1")]);
  const mapaRaz = path.join(god, "Econ_2026_Knjigovodstvo", "RAZDUŽENJA MATERIJALA");
  r = spremiDokument({ mapa: "razduzenja", godina: 2026, naziv: "11_studeni 2026..xlsx", nacin: "novi" }, XLSX("v0"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(mapaRaz, "11_studeni 2026..xlsx"), "razduženje: .xlsx s dvije točke u Knjigovodstvo\\RAZDUŽENJA MATERIJALA");
  r = spremiDokument({ mapa: "razduzenja", godina: 2026, naziv: "11_studeni 2026..xlsx", nacin: "revizija" }, XLSX("v1"), okolina);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(mapaRaz, "11_studeni 2026_rev1.xlsx"), "ponovno zaključan mjesec → 11_studeni 2026_rev1.xlsx (ne …x_rev1.pdf)", r.putanja);
  e = baci(() => spremiDokument({ mapa: "razduzenja", godina: 2026, naziv: "12_prosinac 2026..xlsx" }, PDF("x"), okolina));
  provjeri(e instanceof Greska && /nije Excel/.test(e.message), "PDF sadržaj pod nazivom .xlsx se odbija");
  e = baci(() => spremiDokument({ mapa: "razduzenja", godina: 2026, naziv: "12_prosinac 2026.pdf" }, PDF("x"), okolina));
  provjeri(e instanceof Greska && /samo \.xlsx/.test(e.message), "u mapu razduženja ide samo .xlsx");
  e = baci(() => spremiDokument({ mapa: "nabava", godina: 2026, naziv: "Narudžba NAR-2026-1.xlsx" }, XLSX("x"), okolina));
  provjeri(e instanceof Greska && /samo \.pdf/.test(e.message), "u ostale mape ide samo PDF");

  // ---------- Mape u projektu: kopija ponude (Narudžba) i Aufmaß/Abrechnung ----------
  const projRoot = path.join(baza, "ECON_2026", "ECON_2026", "Econ_2026_Projekti");
  const pNovi = path.join(projRoot, "RN 170-901_Kupac A_Nova struktura");
  fs.mkdirSync(path.join(pNovi, "01 Narudžba"), { recursive: true });
  fs.mkdirSync(path.join(pNovi, "Narudžba"), { recursive: true });
  const pStari = path.join(projRoot, "RN 170-902_Kupac B_Stari");
  fs.mkdirSync(path.join(pStari, "Bestellung"), { recursive: true });
  fs.mkdirSync(path.join(pStari, "aufmaß, abrechnungsblatt"), { recursive: true });
  const pPrazan = path.join(projRoot, "RN 170-903_Kupac C");
  fs.mkdirSync(pPrazan, { recursive: true });
  const izvan = path.join(baza, "Izvan", "RN 170-904_Kupac D");
  fs.mkdirSync(izvan, { recursive: true });
  const ok2 = { ...okolina, korijen: [projRoot], korijeniSigurni: [projRoot] };
  r = spremiDokument({ mapa: "projektNarudzba", godina: 2026, naziv: "PON-2026-901.pdf", nacin: "novi", sifra: "RN 170-901", mapaProjekta: "" }, PDF("pon"), ok2);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(pNovi, "01 Narudžba", "PON-2026-901.pdf"), "ponuda u projekt: \"01 Narudžba\" ima prednost pred \"Narudžba\"", r.putanja);
  r = spremiDokument({ mapa: "projektNarudzba", godina: 2026, naziv: "PON-2026-902.pdf", nacin: "novi", sifra: "RN 170-902", mapaProjekta: pStari }, PDF("pon2"), ok2);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(pStari, "Bestellung", "PON-2026-902.pdf"), "stari projekt: postojeća mapa Bestellung (upisana Mapa projekta)");
  r = spremiDokument({ mapa: "projektNarudzba", godina: 2026, naziv: "LAS-2026-903.pdf", nacin: "novi", sifra: "RN 170-903" }, PDF("las"), ok2);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(pPrazan, "01 Narudžba", "LAS-2026-903.pdf"), "projekt bez mape narudžbe → stvara se \"01 Narudžba\"");
  r = spremiDokument({ mapa: "projektNarudzba", godina: 2026, naziv: "PON-2026-901.pdf", nacin: "novi", sifra: "RN 170-901" }, PDF("drukčija"), ok2);
  provjeri(r.status === "postoji" && fs.readFileSync(path.join(pNovi, "01 Narudžba", "PON-2026-901.pdf")).equals(PDF("pon")), "ručno spremljena ponuda u projektu se ne prepisuje");
  e = baci(() => spremiDokument({ mapa: "projektNarudzba", godina: 2026, naziv: "PON-2026-904.pdf", sifra: "RN 170-904", mapaProjekta: izvan }, PDF("x"), ok2));
  provjeri(e instanceof Greska && /nije unutar korijena/.test(e.message) && fs.readdirSync(izvan).length === 0, "upisana Mapa projekta izvan korijena projekata → greška, ništa se ne piše");
  e = baci(() => spremiDokument({ mapa: "projektNarudzba", godina: 2026, naziv: "PON-2026-905.pdf", sifra: "RN 170-905", mapaProjekta: projRoot }, PDF("x"), ok2));
  provjeri(e instanceof Greska && /nije unutar korijena|nema mape/.test(e.message) && !fs.existsSync(path.join(projRoot, "01 Narudžba")), "sam korijen projekata nije mapa projekta");
  e = baci(() => spremiDokument({ mapa: "projektNarudzba", godina: 2026, naziv: "PON-2026-906.pdf", sifra: "RN 170-906" }, PDF("x"), ok2));
  provjeri(e instanceof Greska && e.kod === "nema" && !fs.readdirSync(projRoot).some((n) => n.startsWith("RN 170-906")), "projekt bez mape na Z: → greška \"nema\", mapa projekta se NE stvara");
  e = baci(() => spremiDokument({ mapa: "projektNarudzba", godina: 2026, naziv: "PON-2026-907.pdf", sifra: "" }, PDF("x"), ok2));
  provjeri(e instanceof Greska && /šifru projekta/.test(e.message), "bez šifre projekta → greška");
  r = spremiDokument({ mapa: "projektObracun", godina: 2026, naziv: "RN 170-902 Aufmaßblatt II 09.12.2026.pdf", nacin: "novi", sifra: "RN 170-902" }, PDF("auf"), ok2);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(pStari, "aufmaß, abrechnungsblatt", "RN 170-902 Aufmaßblatt II 09.12.2026.pdf"), "Aufmaß: postojeća mapa po imenu (mala slova), datoteka izravno u njoj", r.putanja);
  const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);
  r = spremiDokument({ mapa: "projektObracun", godina: 2026, naziv: "FREIGABE.jpg", nacin: "novi", sifra: "RN 170-902" }, JPG, ok2);
  provjeri(r.status === "spremljeno" && r.putanja.endsWith(path.join("aufmaß, abrechnungsblatt", "FREIGABE.jpg")), "potpisana potvrda smije biti JPG");
  r = spremiDokument({ mapa: "projektObracun", godina: 2026, naziv: "RN 170-901 Abrechnungsblatt I 01.12.2026.pdf", nacin: "novi", sifra: "RN 170-901" }, PDF("abr"), ok2);
  provjeri(r.status === "spremljeno" && r.putanja === path.join(pNovi, "Aufmaß, Abrechnungsblatt", "RN 170-901 Abrechnungsblatt I 01.12.2026.pdf"), "nova struktura bez mape Aufmaß → stvara se \"Aufmaß, Abrechnungsblatt\" u korijenu projekta");
  e = baci(() => spremiDokument({ mapa: "projektObracun", godina: 2026, naziv: "FREIGABE.png", sifra: "RN 170-902" }, JPG, ok2));
  provjeri(e instanceof Greska && /nije PNG/.test(e.message), "JPEG sadržaj pod nazivom .png se odbija");
  e = baci(() => spremiDokument({ mapa: "projektNarudzba", godina: 2026, naziv: "PON-2026-901.jpg", sifra: "RN 170-901" }, JPG, ok2));
  provjeri(e instanceof Greska && /samo \.pdf/.test(e.message), "u mapu narudžbe projekta ide samo PDF");
  r = spremiDokument({ mapa: "projektNarudzba", godina: 2026, naziv: "PON-2026-908.pdf", sifra: "RN 170-908" }, PDF("p"), { ...ok2, probno: true });
  provjeri(r.putanja === path.join(baza, "proba-izlaz", "dokumenti", "projekti", "RN-170-908", "01 Narudžba", "PON-2026-908.pdf"), "probni način: mapa projekta u proba-izlaz\\dokumenti\\projekti", r.putanja);

  // Krug s ERP-om (lažni api): uspjeh, postojeća datoteka i greška javljaju se ERP-u.
  const poslano = [];
  const red = [
    { id: "d1", mapa: "ponudeINO", godina: 2026, naziv: "PON-2026-041.pdf", nacin: "novi" },
    { id: "d2", mapa: "ponudeINO", godina: 2026, naziv: "PON-2026-040.pdf", nacin: "novi" },
    { id: "d3", mapa: "ponudeHR", godina: 2030, naziv: "PON-2030-001.pdf", nacin: "novi" },
  ];
  const api = async (metoda, ruta, tijelo) => { if (metoda === "GET") return { dokumenti: red }; poslano.push({ ruta, ...tijelo }); return { ok: true }; };
  const n = await obradiDokumenteZ(api, async (ruta) => PDF(ruta), okolina);
  provjeri(n === 3 && poslano.length === 3, "krug: sva tri dokumenta javljena ERP-u");
  provjeri(poslano[0].status === "spremljeno" && poslano[0].ruta === "/api/most/dokumenti-z/d1/rezultat", "novi dokument → spremljeno");
  provjeri(poslano[1].status === "postoji" && /nije prepisana/.test(poslano[1].poruka), "postojeći naziv → postoji (nije prepisan)");
  provjeri(poslano[2].status === "greska" && /Mapa godine/.test(poslano[2].poruka), "mapa godine ne postoji → greška");
} catch (e) {
  console.error(e);
  neuspjeh++;
} finally {
  fs.rmSync(baza, { recursive: true, force: true });
}
console.log(neuspjeh ? `\n${neuspjeh} provjera NIJE prošlo` : "\nSve provjere prošle.");
process.exit(neuspjeh ? 1 : 0);
