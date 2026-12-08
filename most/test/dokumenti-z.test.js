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

  let e = baci(() => spremiDokument({ mapa: "ponudeHR", godina: 2027, naziv: "PON-2027-001.pdf" }, PDF("x"), okolina));
  provjeri(e instanceof Greska && /Mapa godine ne postoji/.test(e.message) && !fs.existsSync(path.join(baza, "ECON_2027")), "mapa godine koja ne postoji se NE stvara");
  e = baci(() => spremiDokument({ mapa: "../../Windows", godina: 2026, naziv: "a.pdf" }, PDF("x"), okolina));
  provjeri(e instanceof Greska && /Nepoznata mapa/.test(e.message), "nepoznata oznaka mape → greška");
  e = baci(() => spremiDokument({ mapa: "toString", godina: 2026, naziv: "a.pdf" }, PDF("x"), okolina));
  provjeri(e instanceof Greska && /Nepoznata mapa/.test(e.message), "oznaka iz prototipa (toString) → greška");
  for (const los of ["..\\x.pdf", "a/b.pdf", "C:\\x.pdf", "x.exe", " x.pdf", "con.pdf", "a..pdf"]) {
    e = baci(() => spremiDokument({ mapa: "upiti", godina: 2026, naziv: los }, PDF("x"), okolina));
    provjeri(e instanceof Greska && /Neispravan naziv/.test(e.message), `naziv "${los}" se odbija`);
  }
  e = baci(() => spremiDokument({ mapa: "upiti", godina: 2026, naziv: "Upit 26-1.pdf" }, Buffer.from("nije pdf"), okolina));
  provjeri(e instanceof Greska && /nije PDF/.test(e.message), "sadržaj koji nije PDF se odbija");
  e = baci(() => spremiDokument({ mapa: "upiti", godina: "2026/../..", naziv: "Upit 26-1.pdf" }, PDF("x"), okolina));
  provjeri(e instanceof Greska && /godina/.test(e.message), "neispravna godina se odbija");

  // Probni način: ništa na Z:
  r = spremiDokument({ mapa: "upiti", godina: 2026, naziv: "Upit 26-132.pdf" }, PDF("p"), { ...okolina, probno: true });
  provjeri(r.putanja.startsWith(path.join(baza, "proba-izlaz")) && !fs.existsSync(path.join(god, "Econ_2026_Upiti", "Upit 26-132.pdf")), "probni način piše samo u proba-izlaz");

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
