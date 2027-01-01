// PDF dokumenti iz ERP-a u zajedničke mape na Z: (preko poslužitelja i mosta — vidi backend/dokumenti-z.js i most/lib/dokumenti-z.js).
// Ovdje su pravila koja aplikacija treba prije slanja: HR ili INO za ponudu, jezik PDF-a, kada se dokument sprema i opis stanja za prikaz.
// Testirano u dokumentiZ.test.js.
import { jeStranaDrzava } from "./statistikaIsporuka.js";

export const TRZISTA = ["HR", "INO"];

// HR ili INO za ponudu: odabrano na ponudi → država kupca (ako je upisana) → zadnja ponuda istom kupcu s odabranim HR/INO → "" (treba odabrati).
export function zadanoTrziste(ponuda, kupac, ponude = []) {
  if (TRZISTA.includes(ponuda?.trziste)) return ponuda.trziste;
  const drzava = String(kupac?.drzava || "").trim();
  if (drzava) return jeStranaDrzava(drzava) ? "INO" : "HR";
  const prethodna = (ponude || [])
    .filter((p) => p && p.id !== ponuda?.id && p.kupacId && p.kupacId === ponuda?.kupacId && TRZISTA.includes(p.trziste))
    .sort((a, b) => String(b.datum || "").localeCompare(String(a.datum || "")))[0];
  return prethodna ? prethodna.trziste : "";
}

// Jezik PDF-a ponude za Z:: jezik odabran na ponudi ili u e-mailu kupcu (hr, de, en), inače INO = njemački, HR = hrvatski; laser zadano hrvatski.
export const JEZICI_PDF_PONUDE = ["hr", "de", "en"];
export function jezikPdfPonude(ponuda, laser = false) {
  if (JEZICI_PDF_PONUDE.includes(ponuda?.jezikPdf)) return ponuda.jezikPdf;
  if (laser) return "hr";
  return ponuda?.trziste === "INO" ? "de" : "hr";
}

// Kada se dokument sam sprema na Z: (stara = zapis prije izmjene ili null za novi).
//   ponuda (i laser): kad prvi put izađe iz "U izradi" u izdani status (Poslana, Revizija, Prihvaćena, Odbijena) — i kad ode ravno u "Prihvaćena"
//   narudžbenica: kad dobije status "Poslano" (ili iz "Nacrt" ode ravno na zaprimanje — tada je očito poslana)
//   otpremnica: kad je izdana (nova)
//   CMR: kad dobije status "Izdan" (novi CMR ga dobiva odmah)
//   narudžba za transport: kad dobije status "Poslano" (iz "Nacrt" ili nova odmah poslana / prevezena)
//   upit materijala: kad ručno izađe iz "Priprema" (Poslan, Zaprimanje ponuda, Zatvoreno), a nije poslan e-mailom iz aplikacije (tada je već na Z:)
// Kasnija izmjena ide ručno gumbom "Spremi izmjenu na Z:" u pregledu za ispis.
const IZDANE_PONUDE = ["Poslana", "Revizija", "Prihvaćena", "Odbijena"];
export function trebaSpremitiNaZ(vrsta, stara, nova) {
  if (!nova) return false;
  if (vrsta === "ponuda" || vrsta === "ponudaLaser") return IZDANE_PONUDE.includes(nova.status) && !IZDANE_PONUDE.includes(stara?.status);
  if (vrsta === "narudzbenica" || vrsta === "narudzbaTransport") return !!nova.status && nova.status !== "Nacrt" && (!stara || !stara.status || stara.status === "Nacrt");
  if (vrsta === "otpremnica") return !stara;
  if (vrsta === "cmr") return (nova.status || "Izdan") === "Izdan" && (!stara || (stara.status || "Izdan") !== "Izdan");
  if (vrsta === "upit") return (nova.status || "Priprema") !== "Priprema" && (!stara || (stara.status || "Priprema") === "Priprema") && !(nova.poslano || []).length;
  return false;
}

// Je li upit (materijala ili za transport) izdan: poslan e-mailom iz aplikacije, iz njega je kreirana narudžba za transport ili je status
// ručno izašao iz "Priprema". Upit u pripremi je nacrt — ispis ga ne sprema na Z: (upiti nemaju revizije na Z:, pa bi ondje trajno ostao nacrt,
// a kasnije poslana verzija završila bi kao "postoji"). Isti uvjet kao "izdan" u dnevnoj provjeri (backend/provjera-dokumenti-z.js).
export function upitIzdan(upit) {
  if (!upit) return false;
  return (upit.poslano || []).length > 0 || !!upit.narudzbaId || (upit.status || "Priprema") !== "Priprema";
}

// Kopija PDF-a ponude u mapu projekta (Narudžba): kad ponuda dobije projekt (novi projekt iz ponude, ponuda pridružena postojećem) ili kad postane
// "Prihvaćena", a već ima projekt. Ponovno spremanje iste ponude ne šalje ništa.
export function trebaKopijuPonudeUProjekt(stara, nova) {
  if (!nova?.projektId) return false;
  if (nova.projektId !== stara?.projektId) return true;
  return nova.status === "Prihvaćena" && stara?.status !== "Prihvaćena";
}

// Klik na "Ispis" u pregledu za ispis sprema dokument i na Z:, ako za njega još nema nijednog zapisa (ni spremljeno, ni postoji, ni čeka, ni greška).
// stanjeVrste = stanje svih dokumenata te vrste s poslužitelja (null dok nije učitano — tada se ništa ne šalje, da se ne pregazi revizija koja čeka most).
export function spremitiPriIspisu(stanjeVrste, id) {
  return !!id && !!stanjeVrste && typeof stanjeVrste === "object" && !stanjeVrste[id];
}

// A-Konto Rechnung (avans u obračunu projekta) → Z:\…\PREDUJAM: null = ne sprema se (nema broja ili se PDF nije promijenio),
// "novi" = prvi put s tim brojem (avans je dobio broj ili mu je broj promijenjen), "revizija" = isti broj, promijenjen sadržaj PDF-a (_rev1, _rev2…).
const POLJA_PDF_AKONTA = ["datum", "vrijeme", "opis", "osnovica", "postotak", "iznos", "rucno", "napomena", "zahlungsziel"];
const brojAkonta = (b) => String(b || "").trim().replace(/\s*[-/]\s*/g, "/");
export function nacinAkontoNaZ(stari, novi) {
  const broj = brojAkonta(novi?.racunBroj);
  if (!/^\d{1,6}\/1\/3$/.test(broj)) return null;
  if (!stari || brojAkonta(stari.racunBroj) !== broj) return "novi";
  return POLJA_PDF_AKONTA.some((k) => String(stari[k] ?? "") !== String(novi[k] ?? "")) ? "revizija" : null;
}

// Kratak opis stanja za prikaz uz dokument (s = stanje s poslužitelja, /api/dokumenti-z/stanje).
export function opisStanjaZ(s) {
  if (!s) return null;
  if (s.status === "spremljeno") return { tekst: "spremljeno na Z:", boja: "var(--green)", naslov: s.putanja };
  if (s.status === "postoji") return { tekst: "na Z: već postoji (nije prepisano)", boja: "var(--ink-soft)", naslov: s.putanja };
  if (s.status === "greska") return { tekst: s.odustao ? "Z: nije spremljeno" : "Z: greška, most pokušava ponovno", boja: "var(--rust)", naslov: s.greska, greska: true };
  return { tekst: "čeka spremanje na Z:", boja: "var(--ink-soft)", naslov: `${s.mapa || ""}\\${s.naziv || ""}` };
}

// PDF (Uint8Array iz pdfmake, ArrayBuffer ili Blob) → base64 za slanje poslužitelju (u dijelovima, da veliki PDF ne prepuni stog).
export async function blobUBase64(pdf) {
  const bajtovi = pdf instanceof Uint8Array ? pdf : pdf instanceof ArrayBuffer ? new Uint8Array(pdf) : new Uint8Array(await pdf.arrayBuffer());
  let s = "";
  for (let i = 0; i < bajtovi.length; i += 0x8000) s += String.fromCharCode.apply(null, bajtovi.subarray(i, i + 0x8000));
  return btoa(s);
}
