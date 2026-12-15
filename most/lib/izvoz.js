// Fakture-IZVOZ (ERP: Financije → Fakture-IZVOZ, backend/fakture-izvoz.js) — dio mosta:
//   • izvoz-skenovi  — popis skenova u "<mapa računa>\Otpremnice" (samo čitanje; ERP pokazuje koja otpremnica / CMR ima potpisani sken).
//   • izvoz-sken     — sken iz ERP-a → "<mapa računa>\Otpremnice\<OTP-30-11-2-26>.<pdf|jpg|png>"; postojeća datoteka se ne prepisuje
//                      (_rev1, _rev2…), nakon spremanja ERP briše svoju kopiju.
//   • izvoz-rechnung — jedan PDF kakav ide kupcu: Rechnung (str. 1–2 iz ERP-a) + potpisana potvrda Bauleitunga ili Aufmaßblatt + Abrechnungsblatt
//                      (obračun) + skenovi CMR-a i otpremnica redom kako su navedeni u ERP-u → "<mapa računa>\Rechnung Nr. 138-1-8.pdf" i
//                      "Z:\ECON_<g>\ECON_<g>\Econ_<g>_Fakture\ECON_Fakture-IZVOZ_<g>\Econ_Račun_138-1-8_170-298_<g>.pdf" (ni jedno se ne prepisuje: _rev1…).
//   • rechnungIzvozaZaXRechnung — za XRechnung: najnovija verzija tog PDF-a u mapi računa (prilaže se umjesto pojedinačnih priloga).
// Mapa računa = mapa projekta koja se zove "Fakture" / "07 Fakture" / "Rechnungen" (postavke.json → mapeRacuna); ako je nema, stvara se "Fakture".
import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { Greska } from "./pretvori.js";
import { nadjiMapuProjekta, nadjiMapeRacuna } from "./mapa.js";
import { spremiDokument } from "./dokumenti-z.js";

export const MAPA_SKENOVA = "Otpremnice";
const SLIKE = /\.(pdf|jpe?g|png)$/i;
const JE_OZNAKA = /^(OTP|CMR)-[0-9A-Z-]{3,36}$/;
// "OTP-30-11-2/26" i naziv datoteke "otp 30-11-2-26 potpisano.pdf" svode se na isti oblik za usporedbu.
export const normalizirajOznaku = (s) => String(s || "").toUpperCase().replace(/\.[A-Z]{3,4}$/, "").replace(/[\\/:*?"<>|\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
export const oznakaRacuna = (broj) => String(broj || "").trim().replace(/[\\/:*?"<>|\s]+/g, "-");
const brojRevizije = (ime) => { const m = /_rev(\d+)\.[a-z]+$/i.exec(ime); return m ? Number(m[1]) : 0; };

// Mapa računa projekta (prvo po redu iz postavke.json → mapeRacuna); stvori = napravi "Fakture" ako projekt nema nijednu.
export function mapaRacunaProjekta(okolina, z, { stvori = false } = {}) {
  const imena = okolina.postavke?.mapeRacuna || ["Fakture"];
  const mapaProjekta = nadjiMapuProjekta(okolina.korijen, z.sifra, z.mapa);
  let mape = [];
  try { mape = nadjiMapeRacuna(mapaProjekta, imena); } catch (e) { if (!stvori) throw e; }
  if (!mape.length) {
    const nova = path.join(mapaProjekta, imena[0]);
    if (!okolina.probno) fs.mkdirSync(nova, { recursive: true });
    return { mapaProjekta, mapaRacuna: nova };
  }
  const red = (m) => { const n = path.basename(m).toLowerCase().replace(/^\d{1,2}[ ._-]+/, ""); const i = imena.findIndex((x) => n.startsWith(x.toLowerCase())); return i === -1 ? 99 : i; };
  return { mapaProjekta, mapaRacuna: [...mape].sort((a, b) => red(a) - red(b))[0] };
}

// Skenovi u mapi: { datoteka, putanja, oznaka (normalizirani naziv) }.
export function skenoviUMapi(mapa) {
  if (!fs.existsSync(mapa)) return [];
  return fs.readdirSync(mapa, { withFileTypes: true }).filter((e) => e.isFile() && SLIKE.test(e.name))
    .map((e) => ({ datoteka: e.name, putanja: path.join(mapa, e.name), oznaka: normalizirajOznaku(e.name) }));
}
// Sken dokumenta: naziv počinje oznakom i iza nje nema još znamenke (OTP-30-11-2-26 ne smije pogoditi OTP-30-11-2-261); najnovija revizija.
export function skenDokumenta(skenovi, oznaka) {
  const o = normalizirajOznaku(oznaka);
  const pogodci = skenovi.filter((s) => s.oznaka === o || (s.oznaka.startsWith(o) && !/\d/.test(s.oznaka[o.length])));
  return pogodci.sort((a, b) => brojRevizije(b.datoteka) - brojRevizije(a.datoteka) || b.datoteka.length - a.datoteka.length)[0] || null;
}

// Zapis bez prepisivanja: naziv, pa naziv_rev1, _rev2…; isti sadržaj koji već postoji ne pravi duplikat.
export function zapisiBezPrepisivanja(mapa, naziv, bajtovi) {
  fs.mkdirSync(mapa, { recursive: true });
  const ext = path.extname(naziv), osnova = naziv.slice(0, -ext.length);
  for (const ime of [naziv, ...Array.from({ length: 50 }, (_, i) => `${osnova}_rev${i + 1}${ext}`)]) {
    const putanja = path.join(mapa, ime);
    try {
      fs.writeFileSync(putanja, bajtovi, { flag: "wx" });
      return { status: "spremljeno", putanja };
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (fs.statSync(putanja).size === bajtovi.length && fs.readFileSync(putanja).equals(bajtovi)) return { status: "postoji", putanja };
    }
  }
  throw new Greska(`U mapi ${mapa} već postoji 50 verzija datoteke ${naziv}.`);
}

// Spajanje dijelova u jedan PDF: PDF-ovi stranicu po stranicu, JPG/PNG kao stranica A4 (uspravno ili položeno prema slici).
export async function spojiPdf(dijelovi) {
  const izlaz = await PDFDocument.create();
  for (const d of dijelovi) {
    const b = d.bajtovi;
    if (!b?.length) continue;
    if (b.subarray(0, 5).toString("latin1") === "%PDF-") {
      const doc = await PDFDocument.load(b, { ignoreEncryption: true });
      (await izlaz.copyPages(doc, doc.getPageIndices())).forEach((s) => izlaz.addPage(s));
      continue;
    }
    const slika = b[0] === 0xff && b[1] === 0xd8 ? await izlaz.embedJpg(b) : await izlaz.embedPng(b);
    const polozeno = slika.width > slika.height;
    const [w, h] = polozeno ? [841.89, 595.28] : [595.28, 841.89];
    const m = 18, s = Math.min((w - 2 * m) / slika.width, (h - 2 * m) / slika.height);
    const stranica = izlaz.addPage([w, h]);
    stranica.drawImage(slika, { x: (w - slika.width * s) / 2, y: (h - slika.height * s) / 2, width: slika.width * s, height: slika.height * s });
  }
  return Buffer.from(await izlaz.save());
}

// ---------- Zadaci ----------
export async function popisSkenova(z, okolina) {
  const { mapaRacuna } = mapaRacunaProjekta(okolina, z);
  const mapa = path.join(mapaRacuna, MAPA_SKENOVA);
  const skenovi = skenoviUMapi(mapa).map((s) => s.datoteka).sort();
  return { status: "Gotovo", skenovi, mapaSkenova: mapa, poruke: [skenovi.length ? `Skenova u mapi: ${skenovi.length}` : `Mapa ${mapa} još nema skenova.`] };
}

export async function spremiSken(z, okolina, { apiBajtovi, api }) {
  const oznaka = normalizirajOznaku(z.oznaka);
  if (!JE_OZNAKA.test(oznaka)) throw new Greska("Neispravna oznaka dokumenta.");
  const nastavak = ["pdf", "jpg", "png"].includes(z.nastavak) ? z.nastavak : "pdf";
  const bajtovi = await apiBajtovi(`/api/most/izvoz/sken/${encodeURIComponent(z.skenId)}`);
  const { mapaRacuna } = mapaRacunaProjekta(okolina, z, { stvori: true });
  const mapa = okolina.probno ? path.join(okolina.probnoIzlaz, "skenovi", z.sifra.replace(/\s+/g, "-")) : path.join(mapaRacuna, MAPA_SKENOVA);
  const r = zapisiBezPrepisivanja(mapa, `${oznaka}.${nastavak}`, bajtovi);
  if (!okolina.probno) await api("DELETE", `/api/most/izvoz/sken/${encodeURIComponent(z.skenId)}`);
  return { status: "Gotovo", poruke: [`Sken ${oznaka} ${r.status === "postoji" ? "već je bio spremljen" : "spremljen"}: ${r.putanja}${okolina.probno ? " [PROBNO]" : ""}`], datoteke: [{ naziv: path.basename(r.putanja), putanja: r.putanja }], skenovi: skenoviUMapi(mapa).map((s) => s.datoteka).sort(), mapaSkenova: mapa };
}

// Nazivi gotovog Rechnunga: u mapi računa "Rechnung Nr. 138-1-8.pdf" (kao dosad), u ECON_Fakture-IZVOZ "Econ_Račun_138-1-8_170-298_2026.pdf".
export const nazivRechnunga = (broj) => `Rechnung Nr. ${oznakaRacuna(broj)}.pdf`;
export const nazivIzvoz = (broj, sifra, godina) => `Econ_Račun_${oznakaRacuna(broj)}_${String(sifra || "").replace(/^RN\s*/i, "").trim().replace(/[\\/:*?"<>|\s]+/g, "-")}_${godina}.pdf`;

export async function izradiRechnung(z, okolina, { apiBajtovi, dohvatiObracun }) {
  const poruke = [];
  const { mapaRacuna } = mapaRacunaProjekta(okolina, z, { stvori: true });
  const dijelovi = [{ naziv: "Rechnung", bajtovi: await apiBajtovi(`/api/most/izvoz/racun/${encodeURIComponent(z.izvozId)}/pdf`) }];
  // Obračunski list: potpisana potvrda Bauleitunga (ako je PDF/slika) — inače zamrznuti Aufmaßblatt — pa Abrechnungsblatt.
  if (z.vrstaRacuna === "obracun" && dohvatiObracun) {
    const ob = await dohvatiObracun(z.sifra, z.racunBroj);
    const pr = (v) => (ob?.prilozi || []).find((p) => p.vrsta === v && p.bajtovi?.length);
    const potvrda = pr("potpisano"), aufmass = pr("aufmass"), abrechnung = pr("abrechnung");
    if (potvrda) dijelovi.push({ naziv: "potpisani Aufmaß", bajtovi: potvrda.bajtovi }); else if (aufmass) dijelovi.push({ naziv: "Aufmaßblatt", bajtovi: aufmass.bajtovi });
    if (abrechnung) dijelovi.push({ naziv: "Abrechnungsblatt", bajtovi: abrechnung.bajtovi });
    if (!ob) poruke.push(`U obračunu ERP-a nema fakturiranog lista s računom ${z.racunBroj} — Rechnung je bez Aufmaß/Abrechnung.`);
  }
  // Skenovi CMR-a i otpremnica redom kako ih je ERP naveo.
  const skenovi = skenoviUMapi(path.join(mapaRacuna, MAPA_SKENOVA));
  const nedostaje = [];
  for (const d of z.dokumenti || []) {
    const s = skenDokumenta(skenovi, d.oznaka || d.broj);
    if (!s) { nedostaje.push(d.oznaka || normalizirajOznaku(d.broj)); continue; }
    dijelovi.push({ naziv: s.datoteka, bajtovi: fs.readFileSync(s.putanja) });
  }
  if (nedostaje.length) poruke.push(`Nema skena u mapi ${path.join(mapaRacuna, MAPA_SKENOVA)}: ${nedostaje.join(", ")} — Rechnung je spremljen bez njih; nakon učitavanja skena izradite ga ponovno.`);
  let pdf;
  try { pdf = await spojiPdf(dijelovi); } catch (e) { throw new Greska(`PDF se nije mogao složiti (${e.message}) — provjerite skenove (oštećen ili zaštićen PDF?).`); }
  const godina = Number(String(z.racunDatum || "").slice(0, 4)) || new Date().getFullYear();
  const datoteke = [];
  if (okolina.probno) {
    const mapa = path.join(okolina.probnoIzlaz, "izvoz", z.sifra.replace(/\s+/g, "-"));
    const r = zapisiBezPrepisivanja(mapa, nazivRechnunga(z.racunBroj), pdf);
    datoteke.push({ naziv: path.basename(r.putanja), putanja: r.putanja });
    poruke.push(`[PROBNO] Rechnung spremljen samo u ${r.putanja}.`);
  } else {
    const r1 = zapisiBezPrepisivanja(mapaRacuna, nazivRechnunga(z.racunBroj), pdf);
    const r2 = spremiDokument({ mapa: "faktureIzvoz", godina, naziv: nazivIzvoz(z.racunBroj, z.sifra, godina), nacin: "revizija" }, pdf, okolina);
    datoteke.push({ naziv: path.basename(r1.putanja), putanja: r1.putanja }, { naziv: path.basename(r2.putanja), putanja: r2.putanja });
    poruke.push(`Rechnung (${dijelovi.length} dijelova) spremljen: ${r1.putanja} i ${r2.putanja}.`);
  }
  return { status: "Gotovo", poruke, datoteke, nedostaje };
}

// Za XRechnung računa iz Fakture-IZVOZ: najnovija verzija "Rechnung Nr. <broj>.pdf" u mapi računa (ili null).
export function rechnungIzvozaZaXRechnung(mapeRacuna, broj) {
  const naziv = nazivRechnunga(broj), osnova = naziv.slice(0, -4).toLowerCase();
  const kandidati = [];
  for (const m of mapeRacuna) {
    if (!fs.existsSync(m)) continue;
    for (const e of fs.readdirSync(m, { withFileTypes: true })) {
      const n = e.name.toLowerCase();
      if (e.isFile() && (n === `${osnova}.pdf` || new RegExp(`^${osnova.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}_rev\\d+\\.pdf$`).test(n))) kandidati.push({ ime: e.name, putanja: path.join(m, e.name) });
    }
  }
  const zadnji = kandidati.sort((a, b) => brojRevizije(b.ime) - brojRevizije(a.ime))[0];
  return zadnji ? { naziv: zadnji.ime, putanja: zadnji.putanja, bajtovi: fs.readFileSync(zadnji.putanja) } : null;
}
