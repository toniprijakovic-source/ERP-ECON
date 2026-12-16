// Obrada jednog zadatka iz ERP-a: mapa projekta → najnoviji XML računa → XRechnung (+ tablica kumulativa) → službena provjera → datoteke.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Greska, procitajKonplast, izradi } from "./pretvori.js";
import { nadjiMapuProjekta, nadjiMapeRacuna, nadjiRacune } from "./mapa.js";
import { validirajXml } from "./validator.js";
import { napraviPrikazPdf } from "./prikaz.js";
import { provjeriKumulativ } from "./kumulativ.js";
import { nadjiAnlagen } from "./anlagen.js";
import { rechnungIzvozaZaXRechnung, mapaRacunaProjekta } from "./izvoz.js";
import { racunIzErpa, usporediSKonplastom } from "./akonto-erp.js";

// Broj računa kako ga korisnik upiše: "133-1-8" (kao u nazivu datoteke / mape Anlagen) ili "133 / 1 / 8" znači isto što i Konplastov "133/1/8".
export const normalizirajBroj = (broj) => String(broj || "").trim().replace(/\s*[-/]\s*/g, "/");

// Račun koji nije kopiran u mapu računa projekta traži se u Konplastu, samo čitanjem —
// <korijen Konplasta>\<godina>\Dokumenti_IFA\<vrsta>\<redni broj, 6 znamenki>\*.xml, ove i prošle godine; XML mora nositi baš taj broj.
// Vrste: IP = avansni račun (A-Konto), IFB i IFZ = obični računi (iste mape čita i lib/izlazni-racuni.js).
const VRSTE_KONPLASTA = [["IP", "avansni račun"], ["IFZ", "račun"], ["IFB", "račun"]];
export function nadjiUKonplastu(broj, okolina, { vrste = VRSTE_KONPLASTA.map((v) => v[0]), godine = null } = {}) {
  const korijen = okolina.korijenKonplasta;
  const m = /^(\d{1,6})\//.exec(broj);
  if (!korijen || !m) return null;
  const godina = new Date().getFullYear();
  for (const god of godine || [godina, godina - 1]) {
    for (const [vrsta, opis] of VRSTE_KONPLASTA.filter(([v]) => vrste.includes(v))) {
      const dir = path.join(korijen, String(god), "Dokumenti_IFA", vrsta, m[1].padStart(6, "0"));
      let datoteke = [];
      try { datoteke = fs.readdirSync(dir).filter((x) => /\.xml$/i.test(x)); } catch { continue; }
      for (const x of datoteke) {
        const putanja = path.join(dir, x);
        try { const r = procitajKonplast(fs.readFileSync(putanja, "utf8")); if (normalizirajBroj(r.broj) === broj) return { putanja, broj: r.broj, datum: r.datum, opis }; } catch { /* nije račun */ }
      }
    }
  }
  return null;
}

// Postavke kumulativa (ugovor, avans, prijašnji računi) žive uz račune u kumulativ.json: prvo u mapi računa u kojoj je pronađen
// račun, a ako je tamo nema, u drugoj mapi računa istog projekta. Ako datoteke nema, račun se pretvara kao običan (bez
// kumulativa). U probnom načinu postoji rezervni primjer iz mape primjeri.
function ucitajKumulativ(mapeRacuna, sifra, okolina) {
  for (const mapa of mapeRacuna) {
    const datoteka = path.join(mapa, "kumulativ.json");
    if (fs.existsSync(datoteka)) return { cfg: JSON.parse(fs.readFileSync(datoteka, "utf8")), datoteka };
  }
  const primjer = path.join(okolina.primjeri, `kumulativ-${sifra.replace(/\s+/g, "-")}.json`);
  if (okolina.probno && fs.existsSync(primjer)) return { cfg: JSON.parse(fs.readFileSync(primjer, "utf8")), datoteka: null };
  return null;
}

// Računi nakon kojih je ovaj već unesen u niz ne smiju mijenjati povijest: dopušten je samo zadnji račun u nizu.
function nizDoRacuna(cfg, broj) {
  const i = cfg.racuni.findIndex((r) => r.broj === broj);
  if (i === -1) return cfg;
  if (i !== cfg.racuni.length - 1) throw new Greska(`Račun ${broj} nije zadnji u nizu u kumulativ.json — nakon njega već postoje noviji računi.`);
  return { ...cfg, racuni: cfg.racuni.slice(0, i) };
}

export async function obradi(zadatak, okolina) {
  const poruke = [];
  const trazeni = normalizirajBroj(zadatak.racunBroj);
  // Obračun iz ERP-a za zadani broj dohvaća se odmah: ako je to avans s brojem N/1/3 iz ERP-a (racunErp, varijanta B od 16.12.2026.),
  // XRechnung se slaže iz podataka avansa i ne traži se Konplastov XML (vidi lib/akonto-erp.js).
  let obracunRano = null, greskaRano = "", dohvacenRano = false;
  if (trazeni && okolina.dohvatiObracun) {
    try { obracunRano = await okolina.dohvatiObracun(zadatak.sifra, trazeni); dohvacenRano = true; } catch (e) { greskaRano = e.message; }
  }
  // Avansni broj (N/1/3) bez odgovora ERP-a ne smije se tiho napraviti iz Konplasta (drugi PDF i podaci, bez usporedbe) — ponovi kasnije.
  if (greskaRano && /^\d{1,6}\/1\/3$/.test(trazeni)) throw new Greska(`Obračun iz ERP-a nije dohvaćen (${greskaRano}) — avansni račun ${trazeni} radi se iz podataka ERP-a; pokušajte ponovno za minutu.`);
  let akontoErp = obracunRano?.racunErp || null;
  // Stariji avansi (izdani u Konplastu prije 16.12.2026., PDF u Wordu): ako ERP-u nedostaju podaci ili A-Konto PDF, a račun je u Konplastu (IP),
  // XRechnung se radi kao dosad iz Konplasta. Bez IP-a ostaje greška s uputom što dopuniti u ERP-u.
  if (akontoErp) {
    const imaPdf = (obracunRano?.prilozi || []).some((p) => p.vrsta === "akonto" && p.bajtovi?.length);
    const fali = [...(akontoErp.nedostaje || []), ...(imaPdf ? [] : ["A-Konto PDF (Obračun projekta → Spremi i PDF)"])];
    if (fali.length && nadjiUKonplastu(trazeni, okolina, { vrste: ["IP"] })) {
      poruke.push(`ERP-u za A-Konto ${trazeni} nedostaje: ${fali.join("; ")} — XRechnung se radi kao dosad iz Konplasta (avansni račun IP).`);
      akontoErp = null;
    }
  }

  let mapaProjekta, mapeRacuna, odabran, racun;
  if (akontoErp) {
    racun = racunIzErpa(akontoErp);
    // Mapa računa projekta ("Fakture" / "07 Fakture" / "Rechnungen"); ako je nema, stvara se — tamo idu XRechnung i kumulativ.json.
    const m = mapaRacunaProjekta(okolina, zadatak, { stvori: true });
    mapaProjekta = m.mapaProjekta;
    let ostale = [];
    try { ostale = nadjiMapeRacuna(mapaProjekta, okolina.postavke.mapeRacuna || ["Fakture"]); } catch { /* samo nova mapa */ }
    mapeRacuna = [m.mapaRacuna, ...ostale.filter((x) => x !== m.mapaRacuna)];
    odabran = { broj: racun.broj, datum: racun.datum, mapaRacuna: m.mapaRacuna, izErpa: true };
    poruke.push(`Račun: A-Konto ${racun.broj} od ${racun.datum} (iz ERP-a — avans u Obračunu projekta; Konplast se ne čeka)`);
    // Je li kolegica već upisala isti avansni račun u Konplast (IP, godina računa) — samo usporedba, XRechnung je iz ERP-a.
    const god = Number(String(racun.datum).slice(0, 4)) || new Date().getFullYear();
    let ip = null;
    try { const k = nadjiUKonplastu(trazeni, okolina, { vrste: ["IP"], godine: [god] }); if (k) ip = procitajKonplast(fs.readFileSync(k.putanja, "utf8")); } catch { ip = null; }
    poruke.push(...usporediSKonplastom(racun, ip));
  } else {
    mapaProjekta = nadjiMapuProjekta(okolina.korijen, zadatak.sifra, zadatak.mapa);
    mapeRacuna = nadjiMapeRacuna(mapaProjekta, okolina.postavke.mapeRacuna || ["Fakture"]);
    const racuni = nadjiRacune(mapeRacuna);
    // Zadani broj računa koji nije u mapi računa projekta (A-Konto ili običan račun čiji XML nije kopiran) traži se u Konplastu;
    // rezultat ide u mapu računa projekta. "133-1-8" i "133/1/8" su isti broj.
    odabran = trazeni ? racuni.find((r) => normalizirajBroj(r.broj) === trazeni) : racuni[0];
    if (!odabran && trazeni) {
      const k = nadjiUKonplastu(trazeni, okolina);
      if (k) {
        const mapaRacuna = mapeRacuna[0] || path.join(mapaProjekta, (okolina.postavke.mapeRacuna || ["Fakture"])[0]);
        odabran = { ...k, mapaRacuna, izKonplasta: true };
      }
    }
    if (!odabran && !racuni.length && !trazeni) throw new Greska(`U mapama računa nema XML računa (Konplast izvoz): ${mapeRacuna.map((m) => path.basename(m)).join(", ")}`);
    if (!odabran) throw new Greska(`Račun ${trazeni} nije pronađen ni u mapama računa (${mapeRacuna.map((m) => path.basename(m)).join(", ") || "nema ih"}) ni u Konplastu (avansni i obični računi ove i prošle godine).`);
    poruke.push(`Račun: ${odabran.broj} od ${odabran.datum} (${odabran.izKonplasta ? `Konplast, ${odabran.opis}` : path.relative(mapaProjekta, odabran.putanja)})`);
    racun = procitajKonplast(fs.readFileSync(odabran.putanja, "utf8"));
  }
  const jeAkonto = racun.tip === "386";
  const kum = ucitajKumulativ([odabran.mapaRacuna, ...mapeRacuna.filter((m) => m !== odabran.mapaRacuna)].filter((m) => fs.existsSync(m)), zadatak.sifra, okolina);

  // Obračun iz ERP-a za ovaj račun (broj narudžbe kupca, potvrda Bauleitunga, Aufmaß- i Abrechnungsblatt, kumulativ) — vidi backend/obracun.js. Ako ga
  // nema ili ERP nije dostupan, XRechnung se izrađuje kao dosad, bez tih priloga.
  let obracun = null;
  if (okolina.dohvatiObracun) {
    const isti = normalizirajBroj(racun.broj) === trazeni; // već dohvaćen na početku (isti broj) — ne dohvaća se ponovno
    try {
      if (isti && greskaRano) throw new Error(greskaRano);
      obracun = isti && dohvacenRano ? obracunRano : await okolina.dohvatiObracun(zadatak.sifra, racun.broj);
      if (!obracun) poruke.push(`U obračunu ERP-a nema fakturiranog lista s računom ${racun.broj} — XRechnung je bez Aufmaß/Abrechnung priloga.`);
    } catch (e) { poruke.push(`Obračun iz ERP-a nije dohvaćen (${e.message}) — XRechnung je bez Aufmaß/Abrechnung priloga.`); }
  }
  if (akontoErp && !(obracun?.prilozi || []).some((p) => p.vrsta === "akonto" && p.bajtovi?.length)) {
    throw new Greska(`A-Konto ${racun.broj}: u ERP-u još nema A-Konto PDF-a — u Obračunu projekta kliknite „Spremi i PDF” pa ponovno pokrenite XRechnung.`);
  }
  if (akontoErp?.bisJetzt > 0) poruke.push(`Napomena: na A-Konto PDF-u je „Bis jetzt fakturiert” ${akontoErp.bisJetzt.toLocaleString("hr-HR", { minimumFractionDigits: 2 })} € (raniji avansi projekta), a XRechnung nosi iznos ovog avansa (${akontoErp.iznos.toLocaleString("hr-HR", { minimumFractionDigits: 2 })} €) — provjerite da kupac plaća isto.`);
  // A-Konto ne ide kroz kumulativ (nema odbitka); nakon valjanog XRechnunga upisuje se u kumulativ.json kao avans (vidi dolje).
  // Bez kumulativ.json uz račune vrijedi kumulativ iz ERP obračuna (avansi i prijašnji računi; novi projekti i Fakture-IZVOZ) — ništa se ne zapisuje.
  const kumErp = !kum && !jeAkonto && obracun?.kumulativ?.racuni ? obracun.kumulativ : null;
  const cfg = jeAkonto ? null : kum ? nizDoRacuna(kum.cfg, racun.broj) : kumErp ? nizDoRacuna(kumErp, racun.broj) : null;
  poruke.push(jeAkonto ? "Način: A-Konto (avansni račun, Vorauszahlungsrechnung 386)" : kum ? "Način: Abschlag s kumulativom (kumulativ.json)" : kumErp ? "Način: Abschlag s kumulativom iz ERP obračuna" : "Način: običan račun (nema kumulativ.json)");
  // Zaštita: Abschlagsrechnung (stavka "... nach Abrechnungsblatt") bez kumulativ.json ne smije se spremiti kao običan račun — iznos za
  // platiti u XML-u (Konplast) nije onaj koji kupac plaća (odbitak avansa). U probnom načinu to je samo upozorenje.
  if (!cfg && !jeAkonto && racun.linije.some((l) => /abrechnungsblatt/i.test(l.naziv))) {
    const upozorenje = `Račun ${racun.broj} izgleda kao Abschlagsrechnung (stavka "nach Abrechnungsblatt"), a uz račune nema kumulativ.json — iznos za platiti u XRechnungu ne bi odgovarao PDF-u kupcu (odbitak avansa). Dodaj kumulativ.json (ugovor, avans, prijašnji računi).`;
    if (!okolina.probno) throw new Greska(upozorenje);
    poruke.push(`UPOZORENJE: ${upozorenje}`);
  }

  // Skenirani prilozi (otpremnice, CMR, Aufmaß) iz mape "Anlagen <broj>" uz račune.
  let anl = nadjiAnlagen([odabran.mapaRacuna, ...mapeRacuna.filter((m) => m !== odabran.mapaRacuna)].filter(Boolean), racun.broj);
  // Račun izrađen u Financije → Fakture-IZVOZ: prilog je gotov Rechnung PDF (Rechnung + Aufmaß/Abrechnung + skenovi CMR-a i otpremnica,
  // lib/izvoz.js) — umjesto pojedinačnih priloga obračuna i mape Anlagen, da kupac u XRechnungu dobije isto što i na papiru.
  if (okolina.dohvatiIzvoz) {
    let izvoz = null;
    try { izvoz = await okolina.dohvatiIzvoz(zadatak.sifra, racun.broj); } catch (e) { poruke.push(`Fakture-IZVOZ nije provjeren (${e.message}).`); }
    if (izvoz) {
      const rp = rechnungIzvozaZaXRechnung([odabran.mapaRacuna, ...mapeRacuna.filter((m) => m !== odabran.mapaRacuna)].filter(Boolean), racun.broj);
      if (rp) {
        anl = { mapa: null, datoteke: [{ naziv: rp.naziv, mime: "application/pdf", bajtovi: rp.bajtovi }], poruke: [`Prilog: ${rp.naziv} (Rechnung iz Fakture-IZVOZ).`] };
        if (obracun) obracun = { ...obracun, prilozi: [] };
      } else {
        poruke.push(`Račun ${racun.broj} je izrađen u Fakture-IZVOZ, ali u mapi računa još nema "Rechnung Nr. ${racun.broj.replace(/\//g, "-")}.pdf" — XRechnung je bez tog priloga (most ga sprema nakon "Izradi Rechnung").`);
      }
    }
  }
  poruke.push(...anl.poruke);
  if (zadatak.schluss) poruke.push("Označeno kao Schlussrechnung — odbija se sav preostali avans.");
  // Zaglavlje iz projekta (BV, Gewerk, Kostenstelle, Gewerkenummer — ERP Osnovni podaci); bez ERP-a račun ide bez njega, kao dosad.
  let projekt = null;
  if (okolina.dohvatiProjektPodatke) {
    try { projekt = await okolina.dohvatiProjektPodatke(zadatak.sifra); } catch (e) { poruke.push(`Podaci projekta (BV, Gewerk, Kostenstelle) nisu dohvaćeni iz ERP-a (${e.message}).`); }
  }
  const ishod = await izradi(racun, { projekt, prodavatelj: okolina.postavke.prodavatelj, eAdresa: zadatak.eAdresa, referenca: zadatak.referenca, sifra: zadatak.sifra, kumulativ: cfg, obracun, anlagen: anl.datoteke, schluss: !!zadatak.schluss });
  poruke.push(...ishod.poruke);

  // Provjera se radi u privremenoj mapi; u mapu računa ide samo gotov rezultat.
  const oznaka = racun.broj.replace(/[\\/:*?"<>|\s]+/g, "-"); // bez razmaka i zabranjenih znakova (validator ne podnosi razmak u nazivu datoteke)
  const privremena = fs.mkdtempSync(path.join(os.tmpdir(), "econ-most-"));
  try {
    const xmlPrivremeni = path.join(privremena, `XRechnung_${oznaka}.xml`);
    fs.writeFileSync(xmlPrivremeni, ishod.xml, "utf8");
    const val = await validirajXml({ java: okolina.java, jar: okolina.jar, konfig: okolina.konfig, xmlPutanja: xmlPrivremeni, izlaz: path.join(privremena, "izvjestaj") });
    if (val.pogreska) poruke.push(`Službena provjera nije provedena: ${val.pogreska}`);

    const mapaIzlaza = odabran.izKonplasta || odabran.izErpa ? odabran.mapaRacuna : path.dirname(odabran.putanja); // Konplast se nikad ne piše
    const izlaznaMapa = okolina.probno
      ? path.join(okolina.probnoIzlaz, zadatak.sifra.replace(/\s+/g, "-"), path.basename(mapaIzlaza))
      : path.join(mapaIzlaza, "XRechnung");
    fs.mkdirSync(izlaznaMapa, { recursive: true });

    const valjan = val.ocjena === "Valjano";
    const datoteke = [];
    const zapisi = (naziv, sadrzaj) => { const p = path.join(izlaznaMapa, naziv); fs.writeFileSync(p, sadrzaj); datoteke.push({ naziv, putanja: p }); };
    zapisi(`XRechnung_${oznaka}${valjan ? "" : "_NEVALJAN"}.xml`, ishod.xml);
    // Čitljiv PDF prikaz samog XRechnunga (za provjeru prije slanja); neuspjeh prikaza ne ruši izradu računa.
    try { zapisi(`XRechnung_${oznaka}${valjan ? "" : "_NEVALJAN"}_Ansicht.pdf`, await napraviPrikazPdf(ishod.xml)); } catch (e) { poruke.push(`PDF prikaz nije napravljen: ${e.message}`); }
    if (ishod.pdfBytes) zapisi(ishod.pdfNaziv, ishod.pdfBytes);
    if (val.izvjestajHtml) zapisi(`Pruefbericht_${oznaka}.html`, fs.readFileSync(val.izvjestajHtml));

    // A-Konto: nakon valjanog XRechnunga avans se upisuje u kumulativ.json (avans + zapis "aconto"), da kasniji Abschlag računi odbijaju
    // avans razmjerno. Ako kumulativa nema, napravi se iz obračuna ERP-a (ugovorena vrijednost); postojeći se prije izmjene kopira u .bak.
    // Avans iz ERP-a (izErpa): kasniji Abschlag računi ga odbijaju iz ERP obračuna (kumulativZaMost), pa se kumulativ.json NE stvara —
    // dopunjuje se samo postojeći (stari projekti koji još rade s kumulativ.json), da ne bi bila dva izvora kumulativa.
    if (valjan && ishod.akonto && !okolina.probno && odabran.izErpa && !kum?.datoteka) poruke.push(`A-Konto ${ishod.akonto.broj} je u ERP obračunu — kasniji Abschlag računi odbijaju ga iz ERP-a (kumulativ.json se ne stvara).`);
    if (valjan && ishod.akonto && !okolina.probno && (!odabran.izErpa || kum?.datoteka)) {
      try {
        const a = ishod.akonto;
        const datoteka = kum?.datoteka || path.join(odabran.mapaRacuna, "kumulativ.json");
        const stari = kum?.datoteka ? kum.cfg : null;
        const racuniK = [...(stari?.racuni || [])];
        if (!racuniK.some((r) => r.broj === a.broj)) racuniK.push({ oznaka: `R${racuniK.length + 1}`, vrsta: "aconto", broj: a.broj, datum: a.datum, iznos: a.iznos });
        const zbrojAvansa = racuniK.filter((r) => r.vrsta === "aconto").reduce((x, r) => x + (Number(r.iznos) || 0), 0);
        const gesamtauftrag = stari?.gesamtauftrag || obracun?.gesamtauftrag || 0;
        if (!gesamtauftrag) poruke.push("kumulativ.json nije napravljen: u obračunu ERP-a nema ugovorene vrijednosti — upišite kumulativ u kartici XRechnung.");
        else {
          const novi = provjeriKumulativ({ ...(stari || { _napomena: `Napravio most iz A-Konto računa ${a.broj} (${new Date().toISOString().slice(0, 10)}).`, projekt: zadatak.sifra }), gesamtauftrag, vorauszahlung: Math.max(Number(stari?.vorauszahlung) || 0, Math.round(zbrojAvansa * 100) / 100), racuni: racuniK });
          fs.mkdirSync(path.dirname(datoteka), { recursive: true });
          if (stari) fs.copyFileSync(datoteka, `${datoteka}.bak`);
          fs.writeFileSync(datoteka, JSON.stringify(novi, null, 2), "utf8");
          poruke.push(`A-Konto ${a.broj} je upisan u kumulativ.json (avans ${novi.vorauszahlung}) — kasniji Abschlag računi odbijaju ga razmjerno.`);
        }
      } catch (e) { poruke.push(`A-Konto nije upisan u kumulativ.json: ${e.message}`); }
    }

    // Račun ulazi u niz kumulativa tek kad je XRechnung valjan, i samo u pravom (ne probnom) načinu rada.
    if (valjan && kum?.datoteka && ishod.kumulativRacun && !okolina.probno) {
      const izvorni = kum.cfg;
      const i = izvorni.racuni.findIndex((r) => r.broj === racun.broj);
      const unos = { oznaka: i >= 0 ? izvorni.racuni[i].oznaka : `R${izvorni.racuni.length + 1}`, vrsta: "racun", ...ishod.kumulativRacun };
      if (i >= 0) izvorni.racuni[i] = unos; else izvorni.racuni.push(unos);
      fs.writeFileSync(kum.datoteka, JSON.stringify(izvorni, null, 2), "utf8");
      poruke.push(`Račun ${racun.broj} je upisan u kumulativ.json (${unos.oznaka}).`);
    }

    return {
      status: valjan ? "Valjano" : val.ocjena === "Nevaljano" ? "Nevaljano" : "Greška",
      poruke, sazetak: ishod.sazetak, kontrole: ishod.kontrole,
      validacija: { ocjena: val.ocjena, greske: val.greske, upozorenja: val.upozorenja },
      datoteke, izlaznaMapa, probno: !!okolina.probno,
    };
  } finally {
    fs.rmSync(privremena, { recursive: true, force: true });
  }
}
