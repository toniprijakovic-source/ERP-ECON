// ECON most: povezuje ERP (na internetu) s mapama na Z:. Samo se JAVLJA ERP-u (izlazna veza), ne otvara nikakav ulaz.
// Svakih nekoliko sekundi pita ERP ima li zadataka "Kreiraj XRechnung", obradi ih lokalno i vrati rezultat.
// Pokretanje: node most.js   (postavke u .env, vidi .env.example)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Greska } from "./lib/pretvori.js";
import { obradi } from "./lib/obradi.js";
import { citajKumulativ, spremiKumulativ } from "./lib/kumulativ-zadaci.js";
import { popisXRechnunga, obrisiXRechnung } from "./lib/xrechnung-popis.js";
import { korijeniPoKalendaru } from "./lib/mapa.js";
import { obradiUtovar, obradiMontazu } from "./lib/utovar.js";
import { obradiNesukladnosti } from "./lib/nesukladnosti.js";
import { procitajMapiranja, osigurajPogone, opisPogona } from "./lib/pogoni.js";
import { prikupiStanje } from "./lib/stanje.js";
import { uskladiMapeProjekata } from "./lib/mape-projekata.js";
import { uskladiStrukturu, pratiDokumente } from "./lib/dokumenti.js";
import { uskladiArhivu } from "./lib/arhiva.js";
import { uskladiMapePonuda } from "./lib/mape-ponuda.js";
import { obradiDokumenteZ } from "./lib/dokumenti-z.js";
import { uskladiMapeInventara, spremiDokumenteInventara } from "./lib/inventar.js";
import { obradiUlazneRacune, obradiOvjereneRacune, ZADANI_KORIJEN_KONPLASTA } from "./lib/ulazni-racuni.js";
import { obradiIzlazneRacune } from "./lib/izlazni-racuni.js";
import { obradiKupaonice } from "./lib/kupaonice.js";
import { popisSkenova, spremiSken, izradiRechnung } from "./lib/izvoz.js";
import { obradiKonplastDokumente } from "./lib/konplast-primke.js";
import { obradiAvanseKonplasta } from "./lib/avansi-konplast.js";
import { obradiIzvode } from "./lib/izvodi.js";
import { obradiKnjige } from "./lib/knjige.js";

const mapaMosta = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(mapaMosta, ".env")); } catch { /* .env nije obavezan ako su varijable već postavljene */ }

const API = (process.env.ERP_API_URL || "").replace(/\/$/, "");
const TOKEN = process.env.MOST_TOKEN || "";
if (!API || TOKEN.length < 24) { console.error("Postavi ERP_API_URL i MOST_TOKEN (najmanje 24 znaka) u most/.env — vidi .env.example."); process.exit(1); }

const nadjiJavu = () => {
  if (process.env.JAVA_EXE) return process.env.JAVA_EXE;
  const dir = path.join(mapaMosta, "alati", "java");
  const jdk = fs.existsSync(dir) ? fs.readdirSync(dir).find((d) => fs.existsSync(path.join(dir, d, "bin", "java.exe"))) : null;
  return jdk ? path.join(dir, jdk, "bin", "java.exe") : "java";
};
// Korijeni projekata prate kalendar (vidi lib/mapa.js korijeniPoKalendaru): nakon 1.1. most sam prelazi na novu godinu bez restarta.
const kalendarKorijena = korijeniPoKalendaru(process.env.KORIJEN_PROJEKTI, {
  naPromjenu: (g, k) => log(`Nova godina ${g}: korijeni projekata su sada ${k.join(" ; ")}`),
});
const okolina = {
  get korijen() { return kalendarKorijena.korijen(); }, // popis korijena: tekuća godina i dvije prethodne (vidi lib/mapa.js)
  // Dokumenti iz ERP-a u mapi projekta (lib/dokumenti-z.js) smiju se pisati samo unutar korijena projekata (sve godine od 2020.).
  get korijeniSigurni() { return kalendarKorijena.sigurni(); },
  probno: process.env.MOST_PROBNO === "1",
  probnoIzlaz: path.join(mapaMosta, "proba-izlaz"),
  primjeri: path.join(mapaMosta, "primjeri"),
  java: nadjiJavu(),
  jar: path.join(mapaMosta, "alati", "validator.jar"),
  konfig: path.join(mapaMosta, "alati", "konfig"),
  postavke: JSON.parse(fs.readFileSync(path.join(mapaMosta, "postavke.json"), "utf8")),
};
// Mapa nesukladnosti (ISO zapisi): KORIJEN_NESUKLADNOSTI iz .env ili postavke.json → mapaNesukladnosti (mora postojati; most stvara samo podmape godine i nesukladnosti).
okolina.korijenNesukladnosti = process.env.KORIJEN_NESUKLADNOSTI || okolina.postavke.mapaNesukladnosti || "";
// PDF dokumenti iz ERP-a (ponude, upiti, narudžbenice, otpremnice, CMR): korijen godine (zadano Z:/ECON_{godina}/ECON_{godina}), vidi lib/dokumenti-z.js.
okolina.korijenDokumenata = process.env.KORIJEN_DOKUMENATA || okolina.postavke.korijenDokumenata || "";
// Strojevi i alat: mape stavki i dokumenti (zadano Z:/ECON_TRAJNO/Econ_Alat/Inventar — mora postojati), vidi lib/inventar.js.
okolina.korijenInventara = process.env.KORIJEN_INVENTARA || okolina.postavke.korijenInventara || "";
// Ulazni računi: Konplastova mapa Kipos_dokumenti\1 (SAMO ČITANJE; zadano \\192.168.100.250\Konplast\podaci\Kipos_dokumenti\1) i stanje preuzimanja (lib/ulazni-racuni.js).
okolina.korijenKonplasta = process.env.KORIJEN_KONPLASTA || okolina.postavke.korijenKonplasta || ZADANI_KORIJEN_KONPLASTA; // isti zadani korijen koriste i XRechnung (lib/obradi.js) i preuzimanja
okolina.datotekaStanjaUlaznih = path.join(mapaMosta, "ulazni-racuni-stanje.json");
okolina.datotekaStanjaIzlaznih = path.join(mapaMosta, "izlazni-racuni-stanje.json");
// Konplastove primke (materijal po RN-u) i obavijesti o knjiženju (odobrenja kupcu) → ERP: što je već poslano (lib/konplast-primke.js).
okolina.datotekaStanjaPrimki = path.join(mapaMosta, "konplast-primke-stanje.json");
// Avansni računi (A-Konto N/1/3): što je u Konplastu (IP) i u mapi PREDUJAM → ERP (prijedlog broja, usporedba), lib/avansi-konplast.js.
const datotekaStanjaAvansa = path.join(mapaMosta, "avansi-konplast-stanje.json");
// Bankovni izvodi (RBA camt.053 XML, Deutsche Bank PDF) → ERP, stanje na kontu (lib/izvodi.js); mape iz postavke.json "mapeIzvoda" ili zadane.
okolina.datotekaStanjaIzvoda = path.join(mapaMosta, "izvodi-stanje.json");
okolina.mapeIzvoda = okolina.postavke.mapeIzvoda || {};
// Specifikacija faktura (knjigovodstvo naplate) i knjiga ulaznih računa (knjigovodstvo ulaznih) → ERP (lib/knjige.js); putovi iz postavke.json "knjige" ili zadani (Z:).
okolina.datotekaStanjaKnjiga = path.join(mapaMosta, "knjige-stanje.json");
okolina.knjige = okolina.postavke.knjige || {};
// Mapa sigurnosnih kopija (ista kao BACKUP_MAPA programa za kopije) — most iz nje samo čita stanje kopija za ERP (Stanje servera).
const mapaKopija = process.env.MAPA_KOPIJA || okolina.postavke.mapaKopija || "";
const pokrenut = new Date().toISOString();
// Adresa aplikacije za prečac "Otvori u ERP-u.url" u novim mapama projekata (lib/dokumenti.js).
const erpUrl = (process.env.ERP_APP_URL || okolina.postavke.erpAppUrl || "https://erp-econ.vercel.app").replace(/\/$/, "");
const datotekaStanjaDokumenata = path.join(mapaMosta, "dokumenti-stanje.json");
// Plan proizvodnje kupaonica i Typenaufstellung → ERP (lib/kupaonice.js): što je već poslano.
const datotekaStanjaKupaonica = path.join(mapaMosta, "kupaonice-stanje.json");

// Ispis ide na konzolu i u most-zapisnik.log (UTF-8; pri 1 MB se stari zapisnik premjesti u .old).
const datotekaZapisnika = path.join(mapaMosta, "most-zapisnik.log");
const log = (...a) => {
  const redak = `${new Date().toLocaleString("hr-HR")} ${a.join(" ")}`;
  console.log(redak);
  try {
    if (fs.existsSync(datotekaZapisnika) && fs.statSync(datotekaZapisnika).size > 1_000_000) fs.renameSync(datotekaZapisnika, `${datotekaZapisnika}.old`);
    fs.appendFileSync(datotekaZapisnika, `${redak}\n`, "utf8");
  } catch { /* zapisnik nije kritičan */ }
};
async function api(metoda, ruta, tijelo) {
  const res = await fetch(`${API}${ruta}`, { method: metoda, headers: { "Content-Type": "application/json", "X-Most-Token": TOKEN }, body: tijelo ? JSON.stringify(tijelo) : undefined });
  if (!res.ok) throw new Error(`${metoda} ${ruta} → ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

// Slanje PDF-a (original ulaznog računa) kao bajtovi.
async function apiPdf(ruta, bajtovi) {
  const res = await fetch(`${API}${ruta}`, { method: "PUT", headers: { "Content-Type": "application/pdf", "X-Most-Token": TOKEN }, body: bajtovi });
  if (!res.ok) throw new Error(`PUT ${ruta} → ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

// Slanje datoteke (plan proizvodnje kupaonica, Typenaufstellung) kao bajtovi; ERP vraća rezultat obrade.
async function apiDatoteka(ruta, bajtovi) {
  const res = await fetch(`${API}${ruta}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream", "X-Most-Token": TOKEN }, body: bajtovi });
  if (!res.ok) throw new Error(`PUT ${ruta.split("?")[0]} → ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

// Preuzimanje datoteke (fotografije utovara) kao bajtovi.
async function apiBajtovi(ruta) {
  const res = await fetch(`${API}${ruta}`, { headers: { "X-Most-Token": TOKEN } });
  if (!res.ok) throw new Error(`GET ${ruta} → ${res.status} ${(await res.text()).slice(0, 200)}`);
  return Buffer.from(await res.arrayBuffer());
}

// Obračun iz ERP-a za račun (fakturirani obračunski list s tim brojem): broj narudžbe kupca, potvrda Bauleitunga i prilozi (bajtovi) za XRechnung.
async function dohvatiObracun(sifra, broj) {
  const r = await api("GET", `/api/most/obracun/racun?sifra=${encodeURIComponent(sifra)}&broj=${encodeURIComponent(broj)}`);
  if (!r?.nadjeno) return null;
  const prilozi = [];
  for (const p of r.prilozi || []) prilozi.push({ ...p, bajtovi: await apiBajtovi(`/api/most/obracun/prilog/${encodeURIComponent(p.id)}`) });
  // racunErp: avans s brojem N/1/3 iz ERP-a — XRechnung se slaže iz tih podataka (lib/akonto-erp.js), bez Konplastovog XML-a.
  return { auftragsNr: r.auftragsNr || "", list: r.list || {}, vorauszahlung: r.vorauszahlung || null, gesamtauftrag: Number(r.gesamtauftrag) || 0, prilozi, kumulativ: r.kumulativ || null, racunErp: r.racunErp || null };
}

// Zaglavlje XRechnunga iz projekta (Osnovni podaci): { bv, gewerk, kostenstelle, gewerkenummer } ili null.
async function dohvatiProjektPodatke(sifra) {
  const r = await api("GET", `/api/most/projekt-podaci?sifra=${encodeURIComponent(sifra)}`);
  return r?.nadjeno ? { bv: r.bv || "", gewerk: r.gewerk || "", kostenstelle: r.kostenstelle || "", gewerkenummer: r.gewerkenummer || "" } : null;
}

// Je li račun izrađen u Fakture-IZVOZ (ERP) — tada XRechnung prilaže gotov Rechnung PDF iz mape računa (lib/izvoz.js).
async function dohvatiIzvoz(sifra, broj) {
  const r = await api("GET", `/api/most/izvoz/racun?sifra=${encodeURIComponent(sifra)}&broj=${encodeURIComponent(broj)}`);
  return r?.nadjeno ? r : null;
}

async function obradiZadatak(z) {
  const vrsta = z.vrsta || "xrechnung";
  log(`Zadatak ${z.id.slice(0, 8)}: ${z.sifra} (${vrsta})${okolina.probno ? " [PROBNO — ništa se ne piše na Z:]" : ""}`);
  let rezultat;
  try {
    rezultat = vrsta === "kumulativ-citaj" ? await citajKumulativ(z, okolina)
      : vrsta === "kumulativ-spremi" ? await spremiKumulativ(z, okolina)
      : vrsta === "xrechnung-popis" ? await popisXRechnunga(z, okolina)
      : vrsta === "xrechnung-obrisi" ? await obrisiXRechnung(z, okolina)
      : vrsta === "izvoz-skenovi" ? await popisSkenova(z, okolina)
      : vrsta === "izvoz-sken" ? await spremiSken(z, okolina, { apiBajtovi, api })
      : vrsta === "izvoz-rechnung" ? await izradiRechnung(z, okolina, { apiBajtovi, dohvatiObracun })
      : await obradi(z, { ...okolina, dohvatiObracun, dohvatiIzvoz, dohvatiProjektPodatke });
  } catch (e) {
    if (!(e instanceof Greska)) console.error(e);
    rezultat = { status: "Greška", poruke: [e instanceof Greska ? e.message : `Neočekivana greška: ${e.message}`] };
  }
  log(`  → ${rezultat.status}${rezultat.validacija ? ` (provjera: ${rezultat.validacija.ocjena})` : ""}`);
  await api("POST", `/api/most/zadaci/${z.id}/rezultat`, rezultat);
}

// Na serveru (servisni račun bez spojenih pogona) most sam spaja Z: za svoju sesiju — vidi lib/pogoni.js i MAPIRAJ_POGONE u .env.
// Provjera najviše jednom u minuti; u zapisnik ide samo promjena stanja.
let mapiranja = [];
try { mapiranja = procitajMapiranja(process.env.MAPIRAJ_POGONE); } catch (e) { log(e.message); process.exit(1); }
const stanjePogona = new Map();
let zadnjaProvjeraPogona = 0;
const provjeriPogone = () => {
  if (!mapiranja.length || Date.now() - zadnjaProvjeraPogona < 60_000) return;
  zadnjaProvjeraPogona = Date.now();
  for (const r of osigurajPogone(mapiranja)) {
    const opis = opisPogona(r);
    if (stanjePogona.get(r.slovo)?.opis !== opis) log(opis);
    stanjePogona.set(r.slovo, { opis, ok: r.stanje !== "greska" });
  }
};

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) process.on(signal, () => { log(`Primljen signal ${signal} — most staje.`); process.exit(0); });
log(`ECON most pokrenut. ERP: ${API} | Korijen: ${okolina.korijen.join(" ; ")} | Java: ${okolina.java}${mapaKopija ? ` | Kopije: ${mapaKopija}` : ""}${okolina.probno ? " | PROBNI NAČIN" : ""}${mapiranja.length ? ` | Pogoni: ${mapiranja.map((m) => `${m.slovo}=${m.cilj}`).join(" ; ")}` : ""}`);
let greskaPrijavljena = false;
let greskaUtovaraPrijavljena = false;
let greskaDokumenataZPrijavljena = false;
// Izvještaj o serveru svake minute, traženje mapa projekata svakih 10 minuta, struktura mapa novih projekata svake minute i pregled
// mapa aktivnih projekata svakih 5 minuta, uz premještanje mapa arhiviranih projekata u Arhivu (greška se u zapisnik upisuje jednom, do oporavka).
let zadnjeStanje = 0, zadnjeMape = 0, zadnjaStruktura = 0, zadnjiDokumenti = 0, zadnjiUlazni = 0, zadnjiOvjereni = 0, zadnjiIzlazni = 0, zadnjeKupaonice = 0, zadnjePrimke = 0, zadnjiAvansi = 0, zadnjiIzvodi = 0, zadnjeKnjige = 0;
let greskaUlaznih = false, greskaOvjerenih = false, greskaIzlaznih = false, greskaKupaonica = false, greskaPrimki = false, greskaAvansa = false, greskaIzvoda = false, greskaKnjiga = false;
let greskaStanja = false, greskaMapa = false, greskaStrukture = false, greskaInventara = false, greskaDokumenata = false, greskaArhive = false, greskaMapaPonuda = false;
for (;;) {
  provjeriPogone();
  try {
    const { zadaci } = await api("GET", "/api/most/zadaci");
    greskaPrijavljena = false;
    for (const z of zadaci) await obradiZadatak(z);
  } catch (e) {
    if (!greskaPrijavljena) log("Veza s ERP-om nije uspjela:", e.message);
    greskaPrijavljena = true;
  }
  // Fotografije utovara i montaže (mobitel → ERP → mapa projekta na Z:): zasebno od zadataka, da greška jednog ne zaustavi drugo.
  try {
    await obradiUtovar(api, apiBajtovi, okolina, log);
    await obradiMontazu(api, apiBajtovi, okolina, log);
    await obradiNesukladnosti(api, apiBajtovi, okolina, log);
    greskaUtovaraPrijavljena = false;
  } catch (e) {
    if (!greskaUtovaraPrijavljena && !greskaPrijavljena) log("Fotografije (utovar/montaža): veza s ERP-om nije uspjela:", e.message);
    greskaUtovaraPrijavljena = true;
  }
  // PDF dokumenti iz ERP-a u zajedničke mape na Z: (zasebno, da greška ne zaustavi fotografije ni zadatke).
  try {
    await obradiDokumenteZ(api, apiBajtovi, okolina, log);
    greskaDokumenataZPrijavljena = false;
  } catch (e) {
    if (!greskaDokumenataZPrijavljena && !greskaPrijavljena) log("PDF dokumenti na Z:: veza s ERP-om nije uspjela:", e.message);
    greskaDokumenataZPrijavljena = true;
  }
  // Ulazni računi iz Konplasta → ERP (svake 2 minute) i ovjereni s pečatom → Z: (svakih 30 s); zasebno, da greška ne zaustavi ostalo.
  if (Date.now() - zadnjiUlazni >= 2 * 60_000) {
    zadnjiUlazni = Date.now();
    try {
      await obradiUlazneRacune(api, apiPdf, okolina, log);
      greskaUlaznih = false;
    } catch (e) {
      if (!greskaUlaznih && !greskaPrijavljena) log("Ulazni računi iz Konplasta: nije uspjelo:", e.message);
      greskaUlaznih = true;
    }
  }
  // Izlazni računi iz Konplasta → ERP (fakturirano i zarada po projektu), svake 2 minute; zasebno, da greška ne zaustavi ostalo.
  if (Date.now() - zadnjiIzlazni >= 2 * 60_000) {
    zadnjiIzlazni = Date.now();
    try {
      await obradiIzlazneRacune(api, okolina, log);
      greskaIzlaznih = false;
    } catch (e) {
      if (!greskaIzlaznih && !greskaPrijavljena) log("Izlazni računi iz Konplasta: nije uspjelo:", e.message);
      greskaIzlaznih = true;
    }
  }
  // Konplastove primke (PDF uz ulazni račun) i obavijesti o knjiženju (OKI) → ERP, svake 2 minute; zasebno, da greška ne zaustavi ostalo.
  if (Date.now() - zadnjePrimke >= 2 * 60_000) {
    zadnjePrimke = Date.now();
    try {
      await obradiKonplastDokumente(api, apiDatoteka, okolina, log);
      greskaPrimki = false;
    } catch (e) {
      if (!greskaPrimki && !greskaPrijavljena) log("Primke / odobrenja iz Konplasta: nije uspjelo:", e.message);
      greskaPrimki = true;
    }
  }
  // Avansni računi: Konplast IP + mapa PREDUJAM → ERP (prijedlog sljedećeg broja, usporedba s avansima), svake 2 minute; samo čitanje.
  if (Date.now() - zadnjiAvansi >= 2 * 60_000) {
    zadnjiAvansi = Date.now();
    try {
      await obradiAvanseKonplasta(api, okolina, log, { datotekaStanja: datotekaStanjaAvansa });
      greskaAvansa = false;
    } catch (e) {
      if (!greskaAvansa && !greskaPrijavljena) log("Avansni računi (Konplast / PREDUJAM): nije uspjelo:", e.message);
      greskaAvansa = true;
    }
  }
  // Bankovni izvodi → ERP (stanje na kontu), svake 2 minute; samo čitanje mapa izvoda; zasebno, da greška ne zaustavi ostalo.
  if (Date.now() - zadnjiIzvodi >= 2 * 60_000) {
    zadnjiIzvodi = Date.now();
    try {
      await obradiIzvode(api, apiDatoteka, okolina, log);
      greskaIzvoda = false;
    } catch (e) {
      if (!greskaIzvoda && !greskaPrijavljena) log("Bankovni izvodi: nije uspjelo:", e.message);
      greskaIzvoda = true;
    }
  }
  // Specifikacija faktura i knjiga ulaznih računa → ERP, svakih 5 minuta (samo kad se datoteka promijeni); samo čitanje.
  if (Date.now() - zadnjeKnjige >= 5 * 60_000) {
    zadnjeKnjige = Date.now();
    try {
      await obradiKnjige(api, okolina, log);
      greskaKnjiga = false;
    } catch (e) {
      if (!greskaKnjiga && !greskaPrijavljena) log("Tablice knjigovodstva (specifikacija / ulazni): nije uspjelo:", e.message);
      greskaKnjiga = true;
    }
  }
  // Plan proizvodnje kupaonica i Typenaufstellung → ERP, svake 2 minute (samo čitanje Z:); zasebno, da greška ne zaustavi ostalo.
  if (Date.now() - zadnjeKupaonice >= 2 * 60_000) {
    zadnjeKupaonice = Date.now();
    try {
      await obradiKupaonice(api, apiDatoteka, okolina, log, { datotekaStanja: datotekaStanjaKupaonica });
      greskaKupaonica = false;
    } catch (e) {
      if (!greskaKupaonica && !greskaPrijavljena) log("Plan kupaonica / Typenaufstellung: nije uspjelo:", e.message);
      greskaKupaonica = true;
    }
  }
  if (Date.now() - zadnjiOvjereni >= 30_000) {
    zadnjiOvjereni = Date.now();
    try {
      await obradiOvjereneRacune(api, apiBajtovi, okolina, log);
      greskaOvjerenih = false;
    } catch (e) {
      if (!greskaOvjerenih && !greskaPrijavljena) log("Ovjereni računi na Z:: nije uspjelo:", e.message);
      greskaOvjerenih = true;
    }
  }
  if (Date.now() - zadnjeStanje >= 60_000) {
    zadnjeStanje = Date.now();
    try {
      const pogoni = [...stanjePogona.entries()].map(([slovo, x]) => ({ slovo, ok: x.ok, opis: x.opis }));
      await api("POST", "/api/most/stanje", prikupiStanje({ korijeni: okolina.korijen, mapaKopija, pogoni, pokrenut, probno: okolina.probno }));
      greskaStanja = false;
    } catch (e) {
      if (!greskaStanja && !greskaPrijavljena) log("Izvještaj o serveru: slanje ERP-u nije uspjelo:", e.message);
      greskaStanja = true;
    }
  }
  if (Date.now() - zadnjeMape >= 10 * 60_000) {
    zadnjeMape = Date.now();
    try {
      await uskladiMapeProjekata(api, okolina, log);
      greskaMapa = false;
    } catch (e) {
      if (!greskaMapa && !greskaPrijavljena) log("Mape projekata: nije uspjelo:", e.message);
      greskaMapa = true;
    }
  }
  if (Date.now() - zadnjaStruktura >= 60_000) {
    zadnjaStruktura = Date.now();
    try {
      await uskladiStrukturu(api, okolina, log, erpUrl);
      greskaStrukture = false;
    } catch (e) {
      if (!greskaStrukture && !greskaPrijavljena) log("Struktura mapa novih projekata: nije uspjelo:", e.message);
      greskaStrukture = true;
    }
    // Strojevi i alat: mape stavki na Z: pa dokumenti iz ERP-a u njih (zasebno, da greška ne zaustavi strukturu projekata).
    try {
      await uskladiMapeInventara(api, okolina, log);
      await spremiDokumenteInventara(api, apiBajtovi, okolina, log);
      greskaInventara = false;
    } catch (e) {
      if (!greskaInventara && !greskaPrijavljena) log("Mape i dokumenti strojeva i alata: nije uspjelo:", e.message);
      greskaInventara = true;
    }
  }
  if (Date.now() - zadnjiDokumenti >= 5 * 60_000) {
    zadnjiDokumenti = Date.now();
    // Arhiva prije pregleda mapa, da pregled već vidi mape na novom mjestu.
    try {
      await uskladiArhivu(api, okolina, log);
      greskaArhive = false;
    } catch (e) {
      if (!greskaArhive && !greskaPrijavljena) log("Arhiva mapa projekata: nije uspjelo:", e.message);
      greskaArhive = true;
    }
    // Mape ponuda (lib/mape-ponuda.js): mapa po ponudi u mapi kupca i statusa, premještanje kad se status promijeni.
    try {
      await uskladiMapePonuda(api, okolina, log);
      greskaMapaPonuda = false;
    } catch (e) {
      if (!greskaMapaPonuda && !greskaPrijavljena) log("Mape ponuda: nije uspjelo:", e.message);
      greskaMapaPonuda = true;
    }
    try {
      const pocetak = Date.now();
      const r = await pratiDokumente(api, okolina, log, { datotekaStanja: datotekaStanjaDokumenata });
      if (Date.now() - pocetak > 30_000) log(`Pregled mapa projekata trajao je ${Math.round((Date.now() - pocetak) / 1000)} s (${r.projekti || 0} projekata).`);
      greskaDokumenata = false;
    } catch (e) {
      if (!greskaDokumenata && !greskaPrijavljena) log("Pregled mapa projekata: nije uspjelo:", e.message);
      greskaDokumenata = true;
    }
  }
  await new Promise((r) => setTimeout(r, 5000));
}
