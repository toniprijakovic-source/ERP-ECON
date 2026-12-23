// Dokumenti iz ERP-a (ponude, upiti, narudžbenice, otpremnice, CMR, potvrde narudžbe, narudžbe za transport, Excel razduženja, kopije u mapi
// projekta) u zajedničke mape na Z: — vidi backend/dokumenti-z.js.
//
// ERP šalje samo OZNAKU mape (npr. "ponudeINO"), godinu i naziv datoteke; stvarne putanje su ovdje (ili u postavke.json → mapeDokumenata),
// pa ERP ne može narediti pisanje izvan ovih mapa. Pravila:
//   • samo dopuštene vrste datoteka po oznaci mape (zadano PDF; razduženje .xlsx; Aufmaß/Abrechnung u projektu PDF, JPG ili PNG) i
//     sadržaj mora odgovarati nastavku (potpis %PDF- / PK zip / JPEG / PNG); naziv bez putanje i zabranjenih znakova
//   • godina mora imati svoju mapu (Z:\ECON_<god>\ECON_<god>); unutar nje se stvaraju samo podmape koje fale (npr. Otpremnice\2027)
//   • mape u projektu (MAPE_U_PROJEKTU): mapa projekta se traži kao kod fotografija (lib/mapa.js) i mora biti UNUTAR korijena projekata;
//     mapa projekta se NIKAD ne stvara, stvara se samo podmapa (npr. "01 Narudžba") kad je nema
//   • postojeća datoteka se NIKAD ne prepisuje:
//       način "novi" (automatsko spremanje) — ako datoteka istog imena postoji, preskače se ("postoji")
//       način "revizija" (ručno "Spremi izmjenu na Z:") — sprema se kao sljedeća slobodna _rev1, _rev2…; isti sadržaj = već postoji
//   • u probnom načinu ništa ne ide na Z:, nego u proba-izlaz\dokumenti
import fs from "node:fs";
import path from "node:path";
import { Greska } from "./pretvori.js";
import { nadjiMapuProjektaUKorijenu } from "./mapa.js";

export const ZADANI_KORIJEN_DOKUMENATA = "Z:/ECON_{godina}/ECON_{godina}";
export const MAPE_DOKUMENATA = {
  ponudeHR: "Econ_{godina}_Ponude/ECON_Ponude_{godina}_HR",
  ponudeINO: "Econ_{godina}_Ponude/ECON_Ponude_{godina}_INO",
  ponudeLaser: "Econ_{godina}_Ponude/ECON_Ponude_{godina}_LASER",
  upiti: "Econ_{godina}_Upiti",
  upitiTransport: "Econ_{godina}_Upiti/Upiti za transport",
  nabava: "Econ_{godina}_Nabava",
  // Narudžbe za transport (TN-2026-029) — naziv mape na Z: je bez "ž".
  narudzbeTransporta: "Econ_{godina}_Nabava/Narudzba za transport",
  // Potvrde narudžbe (AB, Auftragsbestätigung_ 026-20-AB.pdf) — ista mapa u koju su se dosad spremale ručno iz preglednika.
  potvrde: "Econ_{godina}_Potvrda narudžbe",
  otpremnice: "Econ_{godina}_Podloge/Otpremnice/{godina}",
  cmr: "Econ_{godina}_Podloge/CMR-ispunjeno",
  // Ovjereni ulazni računi (original + pečat + stranica raspodjele, lib/ulazni-racuni.js), po mjesecu datuma računa.
  ovjereniRacuni: "Econ_{godina}_Fakture/Ovjereni računi/{godina}-{mjesec}",
  // Njemački Rechnungi iz ERP-a (Financije → Fakture-IZVOZ, lib/izvoz.js): ista mapa u kojoj su dosad bili Word računi.
  faktureIzvoz: "Econ_{godina}_Fakture/ECON_Fakture-IZVOZ_{godina}",
  // A3 plan proizvodnje kupaonica (ERP: Proizvodnja → Isporuke kupaonica): aktualni plan stoji u korijenu mape termina, a stariji
  // planovi (original kupca i A3) most premješta u =OUT= (lib/kupaonice.js → premjestiStarijePlanove).
  planKupaonica: "Econ_{godina}_Projekti/RN 180 - termini isporuke",
  // A-Konto Rechnung (avansni račun N/1/3) iz ERP-a — ista mapa u kojoj su dosad bili Word avansni računi (Econ_9-1-3_170-332_2026_RzP).
  predujam: "Econ_{godina}_Fakture/ECON_Fakture-RzP_{godina}/PREDUJAM",
  // Excel razduženja materijala zaključanog mjeseca (11_studeni 2026..xlsx); godina = godina mjeseca razduženja.
  razduzenja: "Econ_{godina}_Knjigovodstvo/RAZDUŽENJA MATERIJALA",
};
// Mape koje se mijenjaju od neke godine (ključ = prva godina). Od 2027. Podloge su u Z:\ECON_TRAJNO, a otpremnice i CMR imaju svoju
// godišnju mapu "Econ_2027_Otpremnice i CMR"; dokumenti s datumom iz 2026. i ranije i dalje idu u Podloge svoje godine.
export const MAPE_DOKUMENATA_OD_GODINE = {
  2027: {
    otpremnice: "Econ_{godina}_Otpremnice i CMR/Otpremnice",
    cmr: "Econ_{godina}_Otpremnice i CMR/CMR",
  },
};
// Mape za godinu: zadane, pa izmjene od godine (redom), pa postavke.json → mapeDokumenata.
export function mapeZaGodinu(godina, postavke) {
  const izmjene = Object.keys(MAPE_DOKUMENATA_OD_GODINE).map(Number).filter((g) => g <= godina).sort((a, b) => a - b)
    .map((g) => MAPE_DOKUMENATA_OD_GODINE[g]);
  return Object.assign({}, MAPE_DOKUMENATA, ...izmjene, postavke?.mapeDokumenata || {});
}
// Mape unutar mape projekta (ERP uz oznaku šalje šifru i upisanu "Mapu projekta"). Podmapa se traži po imenu bez početnog rednog broja
// ("01 Narudžba" → "narudžba", NFC i mala slova); prednost ima ime s rednim brojem (nova struktura), pa redoslijed imena. Ako je nema,
// stvara se "nova" — izravno u mapi projekta. Datoteke idu izravno u tu podmapu.
export const MAPE_U_PROJEKTU = {
  // Kopija ponude (PON-2026-047.pdf) uz narudžbu kupca: "01 Narudžba" (nova struktura), "Narudžba", "Bestellung" ili "Auftrag" (stari projekti).
  projektNarudzba: { imena: ["Narudžba", "Bestellung", "Auftrag"], nova: "01 Narudžba" },
  // Aufmaßblatt, Abrechnungsblatt i potpisana potvrda (obračun po situacijama u ERP-u, backend/obracun.js).
  projektObracun: { imena: ["Aufmaß, Abrechnungsblatt"], nova: "Aufmaß, Abrechnungsblatt" },
};
// Dopušteni nastavci po oznaci mape (zadano samo PDF).
const NASTAVCI = { razduzenja: [".xlsx"], projektObracun: [".pdf", ".jpg", ".png"] };
const POTPIS = {
  ".pdf": (b) => b.length > 8 && b.subarray(0, 5).toString("latin1") === "%PDF-",
  ".xlsx": (b) => b.length > 22 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04,
  ".jpg": (b) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  ".png": (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
};
const OPIS_VRSTE = { ".pdf": "PDF", ".xlsx": "Excel (.xlsx)", ".jpg": "JPEG slika", ".png": "PNG slika" };
const NAZIV = /^[^\\/:*?"<>|\u0000-\u001F]{1,140}\.(pdf|xlsx|jpg|png)$/i;
const REZERVIRANA = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const uGodinu = (s, godina) => String(s).split("{godina}").join(String(godina));
const unutar = (roditelj, dijete) => { const r = path.relative(roditelj, dijete); return !r || (r !== ".." && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r)); };
const kljucImena = (s) => String(s).normalize("NFC").toLowerCase().replace(/^\d{1,2}[ ._-]+/, "").trim();
const sigurnaSifra = (s) => String(s || "projekt").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "projekt";
const imaOznaku = (obj, oznaka) => Object.prototype.hasOwnProperty.call(obj, oznaka);

// Putanja mape dokumenta (oznaka iz MAPE_DOKUMENATA, godina, mjesec za mape po mjesecu) — bez stvaranja; { korijenGodine, odrediste }.
// Koriste je spremanje (ovdje) i čitanje mape PREDUJAM (lib/avansi-konplast.js).
export function mapaDokumenta(oznaka, godina, okolina, mjesec = "") {
  if (!Number.isInteger(godina) || godina < 2020 || godina > 2100) throw new Greska(`Neispravna godina: ${String(godina).slice(0, 10)}`);
  const mape = mapeZaGodinu(godina, okolina.postavke);
  const rel = imaOznaku(mape, oznaka) ? mape[oznaka] : null;
  if (!rel) throw new Greska(`Nepoznata mapa dokumenta: ${String(oznaka).slice(0, 40)}`);
  mjesec = String(mjesec ?? "");
  if (rel.includes("{mjesec}") && !/^(0[1-9]|1[0-2])$/.test(mjesec)) throw new Greska(`Neispravan mjesec: ${mjesec.slice(0, 10)}`);
  const relGodine = uGodinu(rel, godina).split("{mjesec}").join(mjesec);
  const korijenGodine = okolina.probno
    ? path.join(okolina.probnoIzlaz, "dokumenti", String(godina))
    : path.normalize(uGodinu(okolina.korijenDokumenata || okolina.postavke?.korijenDokumenata || ZADANI_KORIJEN_DOKUMENATA, godina));
  const odrediste = path.join(korijenGodine, ...relGodine.split(/[\\/]+/).filter(Boolean));
  if (!unutar(korijenGodine, odrediste)) throw new Greska("Odredišna mapa nije unutar mape godine.");
  return { korijenGodine, odrediste };
}

// Podmapa u mapi projekta po pravilu iz MAPE_U_PROJEKTU: postojeća (s rednim brojem ima prednost) ili ime nove (još ne postoji).
export function podmapaProjekta(mapaProjekta, pravilo) {
  const trazena = pravilo.imena.map(kljucImena);
  const mape = fs.readdirSync(mapaProjekta, { withFileTypes: true })
    .filter((e) => e.isDirectory() && trazena.includes(kljucImena(e.name)))
    .map((e) => ({ ime: e.name, sBrojem: /^\d{1,2}[ ._-]+/.test(e.name), red: trazena.indexOf(kljucImena(e.name)) }))
    .sort((a, b) => Number(b.sBrojem) - Number(a.sBrojem) || a.red - b.red || a.ime.localeCompare(b.ime));
  return mape.length ? { ime: mape[0].ime, postoji: true } : { ime: pravilo.nova, postoji: false };
}

// Odredišna mapa u projektu: d = { mapa (oznaka), sifra, mapaProjekta } iz ERP-a.
function mapaUProjektu(d, okolina) {
  const pravilo = MAPE_U_PROJEKTU[d.mapa];
  const sifra = String(d?.sifra || "").trim();
  if (!sifra) throw new Greska("Dokument nema šifru projekta — ne zna se u koju mapu projekta ide.");
  if (okolina.probno) {
    const odrediste = path.join(okolina.probnoIzlaz, "dokumenti", "projekti", sigurnaSifra(sifra), pravilo.nova);
    fs.mkdirSync(odrediste, { recursive: true });
    return odrediste;
  }
  const mapaProjekta = nadjiMapuProjektaUKorijenu(okolina.korijen, sifra, String(d?.mapaProjekta || ""), okolina.korijeniSigurni || okolina.korijen);
  const pod = podmapaProjekta(mapaProjekta, pravilo);
  const odrediste = path.join(mapaProjekta, pod.ime);
  if (path.resolve(path.dirname(odrediste)) !== path.resolve(mapaProjekta)) throw new Greska("Odredišna mapa nije unutar mape projekta.");
  if (!pod.postoji) {
    try { fs.mkdirSync(odrediste); } catch (e) { if (e.code !== "EEXIST") throw e; } // samo podmapa — mapa projekta već postoji
  }
  return odrediste;
}

// d = { mapa, godina, naziv, nacin, mjesec?, sifra?, mapaProjekta? } iz ERP-a. Vraća { status: "spremljeno" | "postoji", putanja }.
export function spremiDokument(d, bajtovi, okolina) {
  const naziv = String(d?.naziv || "");
  if (!NAZIV.test(naziv) || naziv !== naziv.trim() || naziv.startsWith(".") || REZERVIRANA.test(naziv)) throw new Greska(`Neispravan naziv datoteke: ${naziv.slice(0, 80)}`);
  const oznaka = String(d?.mapa || "");
  const nastavak = path.extname(naziv).toLowerCase();
  const dopusteni = imaOznaku(NASTAVCI, oznaka) ? NASTAVCI[oznaka] : [".pdf"];
  if (!dopusteni.includes(nastavak)) throw new Greska(`Neispravan naziv datoteke: ${naziv.slice(0, 80)} (u ovu mapu ide samo ${dopusteni.join(", ")})`);
  if (!Buffer.isBuffer(bajtovi) || !POTPIS[nastavak](bajtovi)) throw new Greska(`Sadržaj nije ${OPIS_VRSTE[nastavak]}.`);
  const godina = Number(d?.godina);
  if (!Number.isInteger(godina) || godina < 2020 || godina > 2100) throw new Greska(`Neispravna godina: ${String(d?.godina).slice(0, 10)}`);
  let odrediste;
  if (imaOznaku(MAPE_U_PROJEKTU, oznaka)) odrediste = mapaUProjektu(d, okolina);
  else {
    const m = mapaDokumenta(oznaka, godina, okolina, d?.mjesec ?? "");
    if (!okolina.probno && !fs.existsSync(m.korijenGodine)) throw new Greska(`Mapa godine ne postoji: ${m.korijenGodine} (je li Z: spojen?)`);
    odrediste = m.odrediste;
    fs.mkdirSync(odrediste, { recursive: true });
  }

  // Revizija: "Narudžba NAR-2026-076.pdf" → "…_rev1.pdf"; "11_studeni 2026..xlsx" → "11_studeni 2026_rev1.xlsx" (točke prije nastavka se ne ponavljaju).
  const prirodni = naziv.slice(-nastavak.length);
  const osnova = naziv.slice(0, -nastavak.length).replace(/\.+$/, "");
  const kandidati = d?.nacin === "revizija"
    ? [naziv, ...Array.from({ length: 50 }, (_, i) => `${osnova}_rev${i + 1}${prirodni}`)]
    : [naziv];
  for (const ime of kandidati) {
    const putanja = path.join(odrediste, ime);
    if (path.resolve(path.dirname(putanja)) !== path.resolve(odrediste)) throw new Greska(`Neispravan naziv datoteke: ${naziv.slice(0, 80)}`);
    try {
      fs.writeFileSync(putanja, bajtovi, { flag: "wx" });
      return { status: "spremljeno", putanja };
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      // Isti sadržaj već je tu (npr. ponovljen pokušaj nakon prekida veze) — nema duplikata.
      if (fs.statSync(putanja).size === bajtovi.length && fs.readFileSync(putanja).equals(bajtovi)) return { status: "postoji", putanja };
    }
  }
  if (d?.nacin === "revizija") throw new Greska(`U mapi ${odrediste} već postoji 50 revizija dokumenta ${naziv}.`);
  return { status: "postoji", putanja: path.join(odrediste, naziv), poruka: "Datoteka istog imena već je bila na Z: — nije prepisana." };
}

// Jedan krug: preuzmi dokumente koji čekaju, spremi ih i javi ERP-u rezultat. Greška jednog dokumenta ne zaustavlja ostale.
export async function obradiDokumenteZ(api, bajtovi, okolina, log = () => {}) {
  const { dokumenti } = await api("GET", "/api/most/dokumenti-z/cekaju");
  for (const d of dokumenti || []) {
    let rezultat;
    try {
      const sadrzaj = await bajtovi(`/api/most/dokumenti-z/${encodeURIComponent(d.id)}`);
      const r = spremiDokument(d, sadrzaj, okolina);
      if (okolina.probno) {
        log(`Dokument ${d.naziv} → ${r.putanja} [PROBNO — ništa nije spremljeno na Z:]`);
        rezultat = { status: "greska", poruka: "Probni način mosta: dokument je spremljen samo u mapu proba-izlaz, ne na Z:." };
      } else {
        log(`Dokument ${d.naziv} → ${r.putanja}${r.status === "postoji" ? " (već postojao — nije prepisan)" : ""}`);
        rezultat = { status: r.status, putanja: r.putanja, poruka: r.poruka || "" };
      }
    } catch (e) {
      const poruka = e instanceof Greska ? e.message : `Neočekivana greška: ${e.message}`;
      log(`Dokument ${d.naziv} → GREŠKA: ${poruka}`);
      rezultat = { status: "greska", poruka };
    }
    await api("POST", `/api/most/dokumenti-z/${encodeURIComponent(d.id)}/rezultat`, rezultat);
  }
  return (dokumenti || []).length;
}
