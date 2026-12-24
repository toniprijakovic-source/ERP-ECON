// Strojevi i alat (ERP → Strojevi i alat, backend/oprema.js): mapa svake stavke na Z: i dokumenti iz ERP-a u nju.
//   Z:\ECON_TRAJNO\Econ_Alat\Inventar\<inv. broj> <naziv>   (korijen: postavke.json → korijenInventara ili KORIJEN_INVENTARA)
// Pravila:
//   • korijen Inventar se NE stvara (ručno ga stvara administrator); most stvara samo mapu stavke izravno u njemu
//   • mapa stavke je "<broj> <naziv>" (točno ime; postojeća istog imena se koristi). ERP pamti putanju, pa kasnija promjena naziva ili broja
//     ne mijenja mapu. Ako mapu netko obriše ili preimenuje u Exploreru, most kod sljedećeg dokumenta stvori zapamćenu ponovno (ništa se ne gubi)
//   • ERP javlja samo putanju mape koju je most sam stvorio/našao; dokument ide samo u mapu koja je izravno u korijenu Inventar
//   • kad korijen nije dostupan (Z: nije spojen), krug se preskače bez javljanja ERP-u — pokušaji se ne troše
//   • dokumenti: samo PDF/JPG/PNG (sadržaj mora odgovarati nastavku), naziv bez putanje; postojeća datoteka se NIKAD ne prepisuje
//     (isti sadržaj = "postoji", drukčiji = _rev1, _rev2…); most ništa ne briše
//   • u probnom načinu mape idu u proba-izlaz\inventar, a ERP-u se ništa ne javlja
import fs from "node:fs";
import path from "node:path";
import { Greska } from "./pretvori.js";
import { sigurnoIme } from "./dokumenti.js";

export const ZADANI_KORIJEN_INVENTARA = "Z:/ECON_TRAJNO/Econ_Alat/Inventar";
const NAZIV = /^[^\\/:*?"<>|\u0000-\u001F]{1,140}\.(pdf|jpg|png)$/i;
const REZERVIRANA = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const POTPIS = {
  ".pdf": (b) => b.length > 8 && b.subarray(0, 5).toString("latin1") === "%PDF-",
  ".jpg": (b) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  ".png": (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
};
const kljuc = (s) => String(s).normalize("NFC").toUpperCase();
const izravnoU = (roditelj, dijete) => path.resolve(path.dirname(dijete)).toLowerCase() === path.resolve(roditelj).toLowerCase();

export const korijenInventara = (okolina) => (okolina.probno
  ? path.join(okolina.probnoIzlaz, "inventar")
  : path.normalize(okolina.korijenInventara || okolina.postavke?.korijenInventara || ZADANI_KORIJEN_INVENTARA));

// "12 Brusilica kutna Makita"; inventarni broj i naziv bez znakova koje Windows ne dopušta.
export function nazivMape(s) {
  const inv = sigurnoIme(s?.inv, 20);
  if (!inv) throw new Greska("Stavka nema inventarni broj.");
  return sigurnoIme(`${inv} ${s?.naziv || ""}`, 90) || inv;
}

// Postojeća mapa stavke (po broju) ili nova; vraća { mapa, nova }.
export function nadjiIliStvoriMapu(s, korijen, { probno = false } = {}) {
  if (!fs.existsSync(korijen)) {
    if (!probno) throw new Greska(`Mapa ${korijen} ne postoji (stvoriti je ručno; je li Z: spojen?)`);
    fs.mkdirSync(korijen, { recursive: true });
  }
  const ime = nazivMape(s);
  const postojeca = fs.readdirSync(korijen, { withFileTypes: true }).find((e) => e.isDirectory() && kljuc(e.name) === kljuc(ime))?.name;
  const mapa = path.join(korijen, postojeca || ime);
  if (!izravnoU(korijen, mapa)) throw new Greska("Mapa stavke nije izravno u mapi Inventar.");
  if (!postojeca) {
    try { fs.mkdirSync(mapa); } catch (e) {
      if (e.code === "EPERM" || e.code === "EACCES") throw new Greska(`Nema prava pisanja u ${korijen}`);
      if (e.code !== "EEXIST") throw e;
    }
  }
  return { mapa, nova: !postojeca };
}

// Jedan krug: ERP daje stavke bez mape (strojevi odmah, alat kad ima dokument), most stvara/nalazi mape i javlja putanje.
export async function uskladiMapeInventara(api, okolina, log = () => {}) {
  const { stavke } = await api("GET", "/api/most/oprema/mape");
  if (!stavke?.length) return { rezultati: [] };
  const korijen = korijenInventara(okolina);
  if (!okolina.probno && !fs.existsSync(korijen)) throw new Greska(`Mapa ${korijen} ne postoji ili Z: nije spojen`);
  const rezultati = [];
  const greske = new Map();
  for (const s of stavke) {
    try {
      const r = nadjiIliStvoriMapu(s, korijen, { probno: okolina.probno });
      rezultati.push({ id: s.id, mapa: r.mapa });
      if (r.nova) log(`${okolina.probno ? "[PROBNO] " : ""}Mapa stroja/alata: ${r.mapa}`);
    } catch (e) {
      const poruka = e instanceof Greska ? e.message : `Neočekivana greška: ${e.message}`;
      rezultati.push({ id: s.id, greska: poruka });
      greske.set(poruka, (greske.get(poruka) || 0) + 1);
    }
  }
  for (const [poruka, broj] of greske) log(`Mape strojeva i alata: ${poruka}${broj > 1 ? ` (${broj} stavki)` : ""}`);
  if (!okolina.probno) await api("POST", "/api/most/oprema/mape", { rezultati });
  return { rezultati };
}

// d = { naziv, mapa } iz ERP-a. Vraća { status: "spremljeno" | "postoji", putanja }.
export function spremiDokumentInventara(d, bajtovi, okolina) {
  const naziv = String(d?.naziv || "");
  if (!NAZIV.test(naziv) || naziv !== naziv.trim() || naziv.startsWith(".") || REZERVIRANA.test(naziv)) throw new Greska(`Neispravan naziv datoteke: ${naziv.slice(0, 80)}`);
  const nastavak = path.extname(naziv).toLowerCase();
  if (!Buffer.isBuffer(bajtovi) || !POTPIS[nastavak](bajtovi)) throw new Greska(`Sadržaj ne odgovara vrsti datoteke ${naziv.slice(0, 80)}.`);
  const korijen = korijenInventara(okolina);
  const mapa = path.normalize(String(d?.mapa || ""));
  if (!d?.mapa || !izravnoU(korijen, mapa)) throw new Greska(`Mapa stavke nije u mapi Inventar: ${String(d?.mapa || "").slice(0, 160)}`);
  if (!fs.existsSync(korijen)) throw new Greska(`Mapa ${korijen} ne postoji (je li Z: spojen?)`);
  if (!fs.existsSync(mapa)) fs.mkdirSync(mapa); // netko je obrisao mapu stavke — stvara se ponovno (izravno u korijenu)
  const osnova = naziv.slice(0, -nastavak.length).replace(/\.+$/, "");
  const prirodni = naziv.slice(-nastavak.length);
  for (const ime of [naziv, ...Array.from({ length: 50 }, (_, i) => `${osnova}_rev${i + 1}${prirodni}`)]) {
    const putanja = path.join(mapa, ime);
    if (!izravnoU(mapa, putanja)) throw new Greska(`Neispravan naziv datoteke: ${naziv.slice(0, 80)}`);
    try {
      fs.writeFileSync(putanja, bajtovi, { flag: "wx" });
      return { status: "spremljeno", putanja };
    } catch (e) {
      if (e.code === "EPERM" || e.code === "EACCES") throw new Greska(`Nema prava pisanja u ${mapa}`);
      if (e.code !== "EEXIST") throw e;
      if (fs.statSync(putanja).size === bajtovi.length && fs.readFileSync(putanja).equals(bajtovi)) return { status: "postoji", putanja };
    }
  }
  throw new Greska(`U mapi ${mapa} već postoji 50 inačica dokumenta ${naziv}.`);
}

// Jedan krug: dokumenti koji čekaju (stavka već ima mapu) → u mapu stavke, rezultat ERP-u. Greška jednog ne zaustavlja ostale.
const javljeniProbni = new Set();
export async function spremiDokumenteInventara(api, bajtovi, okolina, log = () => {}) {
  const { prilozi } = await api("GET", "/api/most/oprema/prilozi-cekaju");
  const korijen = korijenInventara(okolina);
  if ((prilozi || []).length && !okolina.probno && !fs.existsSync(korijen)) throw new Greska(`Mapa ${korijen} ne postoji ili Z: nije spojen`);
  for (const d of prilozi || []) {
    if (okolina.probno) {
      if (!javljeniProbni.has(d.id)) log(`[PROBNO] Dokument stroja/alata ${d.naziv} → ${d.mapa} (ništa nije spremljeno)`);
      javljeniProbni.add(d.id);
      continue;
    }
    let rezultat;
    try {
      const sadrzaj = await bajtovi(`/api/most/oprema/prilog/${encodeURIComponent(d.id)}`);
      const r = spremiDokumentInventara(d, sadrzaj, okolina);
      log(`Dokument stroja/alata ${d.naziv} → ${r.putanja}${r.status === "postoji" ? " (već postojao)" : ""}`);
      rezultat = { status: r.status, putanja: r.putanja };
    } catch (e) {
      const poruka = e instanceof Greska ? e.message : `Neočekivana greška: ${e.message}`;
      log(`Dokument stroja/alata ${d.naziv} → GREŠKA: ${poruka}`);
      rezultat = { status: "greska", poruka };
    }
    await api("POST", `/api/most/oprema/prilog/${encodeURIComponent(d.id)}/rezultat`, rezultat);
  }
  return (prilozi || []).length;
}
