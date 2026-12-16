// PDF dokumenti iz ERP-a (ponude, upiti, narudžbenice, otpremnice, CMR) u zajedničke mape na Z: — vidi backend/dokumenti-z.js.
//
// ERP šalje samo OZNAKU mape (npr. "ponudeINO"), godinu i naziv datoteke; stvarne putanje su ovdje (ili u postavke.json → mapeDokumenata),
// pa ERP ne može narediti pisanje izvan ovih mapa. Pravila:
//   • samo PDF (provjera potpisa %PDF-), naziv bez putanje i zabranjenih znakova
//   • godina mora imati svoju mapu (Z:\ECON_<god>\ECON_<god>); unutar nje se stvaraju samo podmape koje fale (npr. Otpremnice\2027)
//   • postojeća datoteka se NIKAD ne prepisuje:
//       način "novi" (automatsko spremanje) — ako datoteka istog imena postoji, preskače se ("postoji")
//       način "revizija" (ručno "Spremi izmjenu na Z:") — sprema se kao sljedeća slobodna _rev1, _rev2…; isti sadržaj = već postoji
//   • u probnom načinu ništa ne ide na Z:, nego u proba-izlaz\dokumenti
import fs from "node:fs";
import path from "node:path";
import { Greska } from "./pretvori.js";

export const ZADANI_KORIJEN_DOKUMENATA = "Z:/ECON_{godina}/ECON_{godina}";
export const MAPE_DOKUMENATA = {
  ponudeHR: "Econ_{godina}_Ponude/ECON_Ponude_{godina}_HR",
  ponudeINO: "Econ_{godina}_Ponude/ECON_Ponude_{godina}_INO",
  ponudeLaser: "Econ_{godina}_Ponude/ECON_Ponude_{godina}_LASER",
  upiti: "Econ_{godina}_Upiti",
  upitiTransport: "Econ_{godina}_Upiti/Upiti za transport",
  nabava: "Econ_{godina}_Nabava",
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
};
const NAZIV = /^[^\\/:*?"<>|\u0000-\u001F]{1,140}\.pdf$/i;
const REZERVIRANA = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const jePdf = (b) => Buffer.isBuffer(b) && b.length > 8 && b.subarray(0, 5).toString("latin1") === "%PDF-";
const uGodinu = (s, godina) => String(s).split("{godina}").join(String(godina));
const unutar = (roditelj, dijete) => { const r = path.relative(roditelj, dijete); return !r || (!r.startsWith("..") && !path.isAbsolute(r)); };

// Putanja mape dokumenta (oznaka iz MAPE_DOKUMENATA, godina, mjesec za mape po mjesecu) — bez stvaranja; { korijenGodine, odrediste }.
// Koriste je spremanje (ovdje) i čitanje mape PREDUJAM (lib/avansi-konplast.js).
export function mapaDokumenta(oznaka, godina, okolina, mjesec = "") {
  if (!Number.isInteger(godina) || godina < 2020 || godina > 2100) throw new Greska(`Neispravna godina: ${String(godina).slice(0, 10)}`);
  const mape = { ...MAPE_DOKUMENATA, ...(okolina.postavke?.mapeDokumenata || {}) };
  const rel = Object.prototype.hasOwnProperty.call(mape, oznaka) ? mape[oznaka] : null;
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

// d = { mapa, godina, naziv, nacin } iz ERP-a. Vraća { status: "spremljeno" | "postoji", putanja }.
export function spremiDokument(d, bajtovi, okolina) {
  if (!jePdf(bajtovi)) throw new Greska("Sadržaj nije PDF.");
  const naziv = String(d?.naziv || "");
  if (!NAZIV.test(naziv) || naziv !== naziv.trim() || naziv.includes("..") || REZERVIRANA.test(naziv)) throw new Greska(`Neispravan naziv datoteke: ${naziv.slice(0, 80)}`);
  const godina = Number(d?.godina);
  if (!Number.isInteger(godina) || godina < 2020 || godina > 2100) throw new Greska(`Neispravna godina: ${String(d?.godina).slice(0, 10)}`);
  const { korijenGodine, odrediste } = mapaDokumenta(d?.mapa, godina, okolina, d?.mjesec ?? "");
  if (!okolina.probno && !fs.existsSync(korijenGodine)) throw new Greska(`Mapa godine ne postoji: ${korijenGodine} (je li Z: spojen?)`);
  fs.mkdirSync(odrediste, { recursive: true });

  const osnova = naziv.slice(0, -4);
  const kandidati = d?.nacin === "revizija"
    ? [naziv, ...Array.from({ length: 50 }, (_, i) => `${osnova}_rev${i + 1}.pdf`)]
    : [naziv];
  for (const ime of kandidati) {
    const putanja = path.join(odrediste, ime);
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
