// Strojevi i alat (lib/inventar.js): mape stavki u Inventar i dokumenti iz ERP-a — na privremenoj mapi, bez ERP-a i bez Z:.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nazivMape, nadjiIliStvoriMapu, uskladiMapeInventara, spremiDokumentInventara, spremiDokumenteInventara } from "../lib/inventar.js";

let neuspjeh = 0;
const provjeri = (uvjet, opis, detalj) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}${!uvjet && detalj !== undefined ? `  → ${JSON.stringify(detalj)}` : ""}`); if (!uvjet) neuspjeh++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "econ-inventar-"));
const korijen = path.join(dir, "Inventar");
const okolina = { korijenInventara: korijen, probno: false, probnoIzlaz: path.join(dir, "proba"), postavke: {} };
const PDF = Buffer.from("%PDF-1.4\n% probni\n%%EOF\n");
const baca = (fn) => { try { fn(); return ""; } catch (e) { return e.message; } };

try {
  provjeri(nazivMape({ inv: "12", naziv: 'Brusilica 125/1400 "Makita"' }) === "12 Brusilica 125-1400 -Makita-", "naziv mape: broj + naziv bez nedopuštenih znakova", nazivMape({ inv: "12", naziv: 'Brusilica 125/1400 "Makita"' }));
  provjeri(/ne postoji/.test(baca(() => nadjiIliStvoriMapu({ inv: "1", naziv: "Savijačica" }, korijen))), "korijen Inventar se ne stvara sam");
  fs.mkdirSync(korijen);
  let r = nadjiIliStvoriMapu({ inv: "1", naziv: "Savijačica" }, korijen);
  provjeri(r.nova && r.mapa === path.join(korijen, "1 Savijačica") && fs.existsSync(r.mapa), "nova mapa stavke", r);
  r = nadjiIliStvoriMapu({ inv: "1", naziv: "Savijačica" }, korijen);
  provjeri(!r.nova && r.mapa === path.join(korijen, "1 Savijačica"), "ista stavka drugi put → postojeća mapa (npr. ERP nije primio prvi odgovor)", r);
  r = nadjiIliStvoriMapu({ inv: "10", naziv: "Pila" }, korijen);
  provjeri(r.nova && r.mapa === path.join(korijen, "10 Pila"), "broj 10 ne uzima mapu broja 1", r);
  fs.mkdirSync(path.join(korijen, "g5 kliješta"));
  r = nadjiIliStvoriMapu({ inv: "G5 2", naziv: "Bušilica" }, korijen);
  const r2 = nadjiIliStvoriMapu({ inv: "G5", naziv: "Kliješta" }, korijen);
  provjeri(r.nova && r.mapa === path.join(korijen, "G5 2 Bušilica") && r2.mapa === path.join(korijen, "g5 kliješta") && !r2.nova, "G5 2 i G5 ne dijele mapu; ime se uspoređuje bez obzira na velika i mala slova", [r, r2]);

  const mapa1 = path.join(korijen, "1 Savijačica");
  r = spremiDokumentInventara({ naziv: "2026-12-24 Račun popravka.pdf", mapa: mapa1 }, PDF, okolina);
  provjeri(r.status === "spremljeno" && fs.readFileSync(r.putanja).equals(PDF), "dokument u mapu stavke", r);
  r = spremiDokumentInventara({ naziv: "2026-12-24 Račun popravka.pdf", mapa: mapa1 }, PDF, okolina);
  provjeri(r.status === "postoji", "isti sadržaj drugi put → postoji (nema duplikata)", r);
  r = spremiDokumentInventara({ naziv: "2026-12-24 Račun popravka.pdf", mapa: mapa1 }, Buffer.concat([PDF, Buffer.from("x")]), okolina);
  provjeri(r.status === "spremljeno" && r.putanja.endsWith("2026-12-24 Račun popravka_rev1.pdf"), "drukčiji sadržaj istog imena → _rev1, ništa se ne prepisuje", r);
  provjeri(/nije u mapi Inventar/.test(baca(() => spremiDokumentInventara({ naziv: "a.pdf", mapa: path.join(dir, "drugdje") }, PDF, okolina))), "mapa izvan Inventara se odbija");
  provjeri(/nije u mapi Inventar/.test(baca(() => spremiDokumentInventara({ naziv: "a.pdf", mapa: path.join(mapa1, "podmapa") }, PDF, okolina))), "dublja podmapa se odbija");
  provjeri(/nije u mapi Inventar/.test(baca(() => spremiDokumentInventara({ naziv: "a.pdf", mapa: path.join(korijen, "..", "Inventar2", "x") }, PDF, okolina))), "putanja s .. se odbija");
  provjeri(/Neispravan naziv/.test(baca(() => spremiDokumentInventara({ naziv: "..\\a.pdf", mapa: mapa1 }, PDF, okolina))) && /Neispravan naziv/.test(baca(() => spremiDokumentInventara({ naziv: "a.exe", mapa: mapa1 }, PDF, okolina))), "naziv s putanjom ili kriva vrsta se odbija");
  provjeri(/ne odgovara/.test(baca(() => spremiDokumentInventara({ naziv: "a.png", mapa: mapa1 }, PDF, okolina))), "sadržaj mora odgovarati nastavku");
  fs.rmSync(path.join(korijen, "10 Pila"), { recursive: true });
  r = spremiDokumentInventara({ naziv: "g.jpg", mapa: path.join(korijen, "10 Pila") }, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]), okolina);
  provjeri(r.status === "spremljeno" && fs.existsSync(path.join(korijen, "10 Pila", "g.jpg")), "obrisana mapa stavke stvara se ponovno", r);

  // krug s lažnim ERP-om
  const poslano = [];
  const api = async (metoda, ruta, tijelo) => {
    poslano.push([metoda, ruta, tijelo]);
    if (ruta === "/api/most/oprema/mape" && metoda === "GET") return { stavke: [{ id: "s1", inv: "1", naziv: "Savijačica" }, { id: "s2", inv: "", naziv: "Bez broja" }, { id: "s3", inv: "33", naziv: "Kran" }] };
    if (ruta === "/api/most/oprema/prilozi-cekaju") return { prilozi: [{ id: "p1", naziv: "Garancija.pdf", mapa: path.join(korijen, "33 Kran") }, { id: "p2", naziv: "x.pdf", mapa: "C:\\Windows" }] };
    return { ok: true };
  };
  const log = [];
  r = await uskladiMapeInventara(api, okolina, (...a) => log.push(a.join(" ")));
  const post = poslano.find((x) => x[0] === "POST" && x[1] === "/api/most/oprema/mape");
  provjeri(post && post[2].rezultati.length === 3 && post[2].rezultati[0].mapa === mapa1 && /inventarni broj/.test(post[2].rezultati[1].greska) && post[2].rezultati[2].mapa === path.join(korijen, "33 Kran"), "krug mapa: putanje i greška po stavci javljene ERP-u", post);
  const n = await spremiDokumenteInventara(api, async () => PDF, okolina, (...a) => log.push(a.join(" ")));
  const rez = poslano.filter((x) => /\/rezultat$/.test(x[1]));
  provjeri(n === 2 && rez[0][2].status === "spremljeno" && rez[1][2].status === "greska", "krug dokumenata: dobar spremljen, onaj izvan Inventara greška", rez);

  poslano.length = 0;
  const bezZ = { ...okolina, korijenInventara: path.join(dir, "nema-Z") };
  const g1 = await uskladiMapeInventara(api, bezZ, () => {}).then(() => "", (e) => e.message);
  const g2 = await spremiDokumenteInventara(api, async () => PDF, bezZ, () => {}).then(() => "", (e) => e.message);
  provjeri(/nije spojen/.test(g1) && /nije spojen/.test(g2) && !poslano.some((x) => x[0] === "POST"), "Z: nije dostupan: krug se prekida bez javljanja ERP-u (pokušaji se ne troše)", [g1, g2, poslano]);
  poslano.length = 0;
  await uskladiMapeInventara(api, { ...okolina, probno: true }, () => {});
  await spremiDokumenteInventara(api, async () => PDF, { ...okolina, probno: true }, () => {});
  provjeri(!poslano.some((x) => x[0] === "POST"), "probni način: ERP-u se ništa ne javlja", poslano);
} catch (e) {
  console.error(e);
  neuspjeh++;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(neuspjeh ? `\n${neuspjeh} provjera nije prošlo.` : "\nSve provjere prošle.");
process.exit(neuspjeh ? 1 : 0);
