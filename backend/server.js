// ČELIK-MONT / Econ ERP — backend
// Arhitektura: frontend (erp.jsx) zadržava SVU poslovnu logiku (kalkulacije,
// PDF ispis, raspored proizvodnje) — mijenjaju se samo dva mjesta:
//   1. početno učitavanje baze (umjesto window.storage.get za svaki ključ)
//   2. update() funkcija (umjesto window.storage.set)
// Vidi PRIJELAZ-NA-PRAVU-APLIKACIJU.md za točan dijff tih dviju funkcija.

const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { zadrziPlanskeDatume } = require("./kupaonice-plan");
const { zadrziSpremno } = require("./kupaonice-dijelovi-logika");
// Pečat kvačice "spremno za otpremu" (kupaonice-dijelovi-logika.js): ime onoga tko sprema i vrijeme poslužitelja.
const pecatSpremno = async (zaposlenikId) => { const z = ((await ucitajKljuc("zaposlenici")) || []).find((x) => x.id === zaposlenikId); return { vrijeme: new Date().toISOString(), tko: z ? `${z.ime || ""} ${z.prezime || ""}`.trim() : "", tkoId: zaposlenikId || "" }; };
require("dotenv").config();

const app = express();
app.disable("x-powered-by");
// Render (Cloudflare + balanser) stoji ispred poslužitelja; req.ip je tako adresa koju vidi prvi posrednik, a ne adresa balansera.
app.set("trust proxy", 1);
app.use(cors());
app.use(express.json({ limit: "5mb" }));
app.use((req, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); next(); });

// Express 4 ne hvata greške iz async ruta: odbijeno obećanje (npr. bcrypt.compare bez lozinke) ostaje neuhvaćeno i u Nodeu 15+
// RUŠI CIJELI PROCES — jedan neispravan zahtjev bez prijave bi spustio ERP i kiosk. Zato se svaka funkcija predana
// app.get/post/put/patch/delete omota tako da greška ide u zajednički error handler na kraju (JSON 500) umjesto rušenja.
["get", "post", "put", "patch", "delete"].forEach((metoda) => {
  const izvorna = app[metoda].bind(app);
  app[metoda] = (...args) => {
    if (metoda === "get" && args.length === 1) return izvorna(...args); // app.get("postavka")
    return izvorna(...args.map((a) => (typeof a !== "function" ? a : (req, res, next) => {
      try {
        const r = a(req, res, next);
        if (r && typeof r.catch === "function") r.catch(next);
      } catch (e) { next(e); }
    })));
  };
});

// Adresa klijenta za ograničenja pokušaja. Na Renderu svaki zahtjev prolazi kroz Cloudflare, koji CF-Connecting-IP uvijek
// sam postavi (klijentova vrijednost se prepisuje); inače (lokalno) vrijedi req.ip. Prvi unos X-Forwarded-For se NE koristi
// jer ga klijent može lažirati.
const klijentIp = (req) => String(req.headers["cf-connecting-ip"] || req.ip || req.socket.remoteAddress || "nepoznat").trim();
// Brojač NEUSPJELIH pokušaja po adresi u kliznom prozoru (u memoriji; restart ga briše, ali restart se više ne može izazvati zahtjevom).
const brojacNeuspjelih = (maxPokusaja, prozorMs) => {
  const mapa = new Map();
  setInterval(() => { const sada = Date.now(); mapa.forEach((t, k) => { const ostaju = t.filter((x) => sada - x < prozorMs); if (ostaju.length) mapa.set(k, ostaju); else mapa.delete(k); }); }, prozorMs).unref();
  const nedavni = (k) => (mapa.get(k) || []).filter((x) => Date.now() - x < prozorMs);
  return {
    blokiran: (k) => nedavni(k).length >= maxPokusaja,
    zabiljezi: (k) => { if (mapa.size > 20000) mapa.clear(); mapa.set(k, [...nedavni(k), Date.now()]); },
  };
};
const neuspjeliLogin = brojacNeuspjelih(30, 10 * 60 * 1000); // ukupno po adresi, preko svih računa (uz postojećih 5 po računu)
const neuspjeliKiosk = brojacNeuspjelih(30, 10 * 60 * 1000); // neprepoznate kartice po adresi

// ---------- Evidencija aktivnosti u aplikaciji (vidi tablicu aktivnost_dan; pregled samo za glavnog administratora) ----------
// Izmjene: svaki uspješan upis (PUT/POST/DELETE) prijavljenog korisnika broji se po danu i po ključu podataka. Ne bilježe se
// prijava, kiosk, obavijesti i sama evidencija aktivnosti. Radi se nakon odgovora, pa ne usporava rad i ne smije srušiti zahtjev.
const danZagreb = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });
app.use((req, res, next) => {
  if (!["PUT", "POST", "DELETE", "PATCH"].includes(req.method) || !req.path.startsWith("/api/")) return next();
  res.on("finish", () => {
    try {
      if (res.statusCode >= 400 || !req.zaposlenikId) return;
      const dijelovi = req.path.split("/").filter(Boolean);
      const kljuc = dijelovi[1] === "data" ? dijelovi[2] : dijelovi[1];
      if (!kljuc || ["aktivnost", "auth", "kiosk", "obavijesti"].includes(kljuc)) return;
      pool.query(
        `INSERT INTO aktivnost_dan (zaposlenik_id, dan, izmjene, izmjene_kljucevi, zadnja) VALUES ($1, $2, 1, jsonb_build_object($3::text, 1), now())
         ON CONFLICT (zaposlenik_id, dan) DO UPDATE SET izmjene = aktivnost_dan.izmjene + 1,
           izmjene_kljucevi = jsonb_set(aktivnost_dan.izmjene_kljucevi, ARRAY[$3::text], to_jsonb(COALESCE((aktivnost_dan.izmjene_kljucevi->>$3::text)::int, 0) + 1))`,
        [req.zaposlenikId, danZagreb(), String(kljuc).slice(0, 40)]
      ).catch(() => {});
    } catch { /* bilježenje nikad ne smije utjecati na zahtjev */ }
  });
  next();
});

// Veza prema bazi se drži otvorenom (idle 10 min + redovit SELECT 1): kiosk skenira rijetko, a nova
// veza prema Supabase poolera košta ~0,3-0,8 s koje bi osoba čekala ispred čitača.
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL?.includes("supabase") ? { rejectUnauthorized: false } : undefined, idleTimeoutMillis: 10 * 60 * 1000, keepAlive: true });
setInterval(() => { pool.query("SELECT 1").catch(() => {}); }, 30 * 1000);

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) { console.error("JWT_SECRET nije postavljen u .env — vidi .env.example"); process.exit(1); }

const DOZVOLJENI_KLJUCEVI = [
  "kupci", "dobavljaci", "materijali", "projekti", "narudzbenice", "ponude",
  "radniNalozi", "fakture", "cjenikRada", "katalogProfila", "pozicijeZaposlenika",
  "zaposlenici", "standardniZadaci", "programiRezanja", "kapacitetiDana",
  "postavkeTvrtke", "upitiNabave", "radniCentri", "evidencijaRada",
  "narudzbe", "otpremnice", "podlogeZaFakturu", "normativi",
  "postavkePlaca", "praznici", "kvaliteteMaterijala", "ponudeLasera", "doplaciPlaca",
  "satiPoNalogu", "izdatnice", "cmr", "slobodniZadaci", "planProizvodnje", "nedovrsenaProizvodnja", "rezervacije", "maticnaKnjiga", "upitiTransporta", "narudzbeTransporta", "godisnjiOdmor", "xrechnungPostavke",
  "kadrovskiPodaci", "radnaMjesta", "uputnice", "pregledi", "zastitaPostavke", "prijedlozi", "statistikaIsporuka", "potrosniMaterijal", "potrosniPostavke",
  "korekcijeSati", "cjenikLasera", "obavijestiRadnogVremena", "parametriLasera",
];

// Svaki modul (isti "moduli" popis kao u pozicijeZaposlenika) dijeli se na kartice — iste
// kartice/tabove koje App.jsx prikazuje unutar tog modula. Za svaku karticu je popisano koje
// ključeve ta kartica čita i koje smije mijenjati. Pozicija po zadanom ima puni pristup (čitanje
// i izmjene) svakoj kartici modula koji joj je dodijeljen — vidi dozvolaZaKarticu() — a admin to
// može suziti po poziciji preko pozicija.karticeDozvole (postavljeno kroz "Pozicije" ekran).
const KARTICE_MODULA = {
  dashboard: {
    pregled: { citanje: ["cjenikRada", "fakture", "materijali", "ponude", "projekti", "radniNalozi", "slobodniZadaci"], pisanje: [] },
  },
  // Direktorski pregled (od 2026-11): samo pregled najvećih aktivnih projekata i iznimki (rokovi, sati naspram plana, materijal, isporuka, podloge za
  // fakturu, ponude bez odgovora). Ništa ne piše. Vrijednosti projekata, sati i obračun su osjetljivi, pa modul po zadanom dobivaju samo direktor i
  // glavni administrator (migrirajDirektorskiPregled), a ostalima ga izričito dodjeljuje admin u Zaposlenici → Pozicije.
  direktor: {
    pregled: { citanje: ["projekti", "radniNalozi", "narudzbe", "otpremnice", "cmr", "narudzbenice", "izdatnice", "podlogeZaFakturu", "ponude", "kupci", "zaposlenici"], pisanje: [] },
    // Stanje servera ECON-R550 (most, sigurnosne kopije, probna obnova, disk, mape projekata) i tko prima upozorenja: podaci idu rutama
    // /api/server/* (most-veza.js, ovlast = ova kartica), ovdje samo popis zaposlenika za izbor primatelja.
    server: { citanje: ["zaposlenici"], pisanje: [] },
  },
  skladiste: {
    zalihe: { citanje: ["materijali", "katalogProfila", "kvaliteteMaterijala", "projekti", "izdatnice", "zaposlenici", "rezervacije", "narudzbenice", "dobavljaci", "postavkeTvrtke", "maticnaKnjiga", "potrosniMaterijal", "potrosniPostavke"], pisanje: ["materijali", "izdatnice", "rezervacije"] },
    // Potrošnja potrošnog materijala po radniku/mjesecu/godini (dnevnik je u tablici potrosni_dnevnik, čita ga ruta /api/potrosni/potrosnja); storno traži izmjene ove kartice.
    potrosnja: { citanje: ["zaposlenici", "potrosniMaterijal"], pisanje: [] },
    katalog: { citanje: ["katalogProfila"], pisanje: ["katalogProfila"] },
    kvaliteta: { citanje: ["kvaliteteMaterijala"], pisanje: ["kvaliteteMaterijala"] },
    izdatnice: { citanje: ["izdatnice", "materijali", "projekti", "zaposlenici", "rezervacije", "maticnaKnjiga"], pisanje: ["izdatnice", "materijali", "rezervacije"] },
  },
  nabava: {
    // Zaprimanje namjenskog materijala (stavka s projektom) odmah radi izdatnicu na projekt, po cijeni s narudžbenice (iz upita).
    narudzbenice: { citanje: ["narudzbenice", "dobavljaci", "katalogProfila", "materijali", "projekti", "kvaliteteMaterijala", "rezervacije", "postavkeTvrtke", "maticnaKnjiga", "potrosniMaterijal", "izdatnice", "upitiNabave"], pisanje: ["narudzbenice", "materijali", "rezervacije", "maticnaKnjiga", "izdatnice"] },
    upiti: { citanje: ["upitiNabave", "dobavljaci", "materijali", "kvaliteteMaterijala", "katalogProfila", "projekti", "narudzbenice"], pisanje: ["upitiNabave", "narudzbenice", "materijali"] },
    postavke: { citanje: ["postavkeTvrtke"], pisanje: ["postavkeTvrtke"] },
    // Ulazni računi iz Konplasta i njihova ovjera (ulazni-racuni.js): računi su u SQL tablici i idu rutama /api/ulazni-racuni/* (ovlast = ova kartica;
    // ovjeravatelj vidi svoje račune i bez nje). Ovdje samo podaci za izbornike i procjenu s narudžbenica (veza stavke računa ↔ stavke narudžbenice).
    ulazniracuni: { citanje: ["dobavljaci", "narudzbenice", "projekti", "narudzbeTransporta", "upitiNabave", "materijali", "katalogProfila", "kvaliteteMaterijala"], pisanje: [] },
  },
  proizvodnja: {
    tablica: { citanje: ["radniNalozi", "projekti", "materijali", "katalogProfila", "narudzbenice", "satiPoNalogu", "izdatnice", "zaposlenici", "rezervacije", "maticnaKnjiga"], pisanje: ["radniNalozi", "materijali", "izdatnice", "rezervacije"] },
    // Plan proizvodnje (nekad "Gantogram"): uz naloge čita i postavke plana, praznike i sate po nalozima;
    // piše sate po nalozima (dnevni unos voditelja proizvodnje), projekte (hitno / na čekanju,
    // završna obrada, faze, "spremno za otpremu" kupaonica) i postavke plana. Normativ i odsutnosti
    // ne čita izravno nego preko /api/plan/podaci (bez cijena i bez vrste odsutnosti).
    gantogram: { citanje: ["radniNalozi", "radniCentri", "kapacitetiDana", "projekti", "zaposlenici", "planProizvodnje", "praznici", "satiPoNalogu"], pisanje: ["radniNalozi", "radniCentri", "kapacitetiDana", "planProizvodnje", "satiPoNalogu", "projekti"] },
    // Stvarno utrošeni materijal programa s radnim nalogom projekta ide na projekt izdatnicom (najprije iz već izdanog namjenskog materijala).
    rezanje: { citanje: ["programiRezanja", "katalogProfila", "materijali", "radniNalozi", "zaposlenici", "evidencijaRada", "izdatnice", "maticnaKnjiga", "projekti"], pisanje: ["programiRezanja", "kapacitetiDana", "materijali", "izdatnice"] },
    isporuke: { citanje: ["projekti"], pisanje: ["projekti"] },
    // Savijanje profila kupaonica (pracenje.js): dnevni unos i QR unos savijanja na tabletu kod preše. Zapisi su u tablici pracenje_zapisi,
    // a iz app_data se samo čitaju projekti (popis profila, rokovi) i zaposlenici (operateri).
    savijanje: { citanje: ["projekti", "zaposlenici"], pisanje: [] },
    // Obavijest o radnom vremenu (radna subota / produženo radno vrijeme s obveznim radnicima, PDF za oglasnu ploču) — obavijesti-radnog-vremena.js.
    // Izmjene po zadanom samo voditelj proizvodnje i uprava (IZMJENE_ZADANO_SAMO); ostali s modulom karticu vide.
    obavijesti: { citanje: ["obavijestiRadnogVremena", "zaposlenici"], pisanje: ["obavijestiRadnogVremena"] },
  },
  // Projekti i Ponude su od 2026-10 zasebni moduli (prije jedan "Projekti i ponude"), kao i
  // Otpremnice i CMR naspram Financija (prije jedan "Otpremnice i fakturiranje").
  projekti: {
    projekti: { citanje: ["cjenikRada", "katalogProfila", "kupci", "materijali", "projekti", "radniNalozi", "standardniZadaci", "narudzbe", "otpremnice", "normativi", "zaposlenici", "upitiNabave", "kvaliteteMaterijala", "narudzbenice", "dobavljaci", "narudzbeTransporta", "cmr"], pisanje: ["projekti", "standardniZadaci", "narudzbe", "otpremnice", "normativi", "materijali", "radniNalozi", "upitiNabave"] },
    // Kalendar isporuka: samo pregled termina isporuke svih projekata (termini su polje projekta; isporučeno se računa iz narudžbi i otpremnica).
    kalendar: { citanje: ["projekti", "narudzbe", "otpremnice", "kupci", "zaposlenici"], pisanje: [] },
    zavrseni: { citanje: ["projekti", "radniNalozi", "kupci", "narudzbe"], pisanje: [] },
    // Popis potvrda narudžbe (Auftragsbestätigung) — potvrda se sprema na narudžbu kupca.
    potvrde: { citanje: ["narudzbe", "projekti", "kupci", "zaposlenici", "postavkeTvrtke"], pisanje: ["narudzbe"] },
  },
  ponude: {
    // Parametri lasera (parametriLasera): brzina i probijanje po debljini + priprema lima/šipke — zajednički za obične ponude i ponude za laser.
    ponude: { citanje: ["cjenikRada", "katalogProfila", "materijali", "ponude", "kupci", "kvaliteteMaterijala", "narudzbenice", "parametriLasera"], pisanje: ["ponude", "cjenikRada", "materijali", "projekti", "radniNalozi", "parametriLasera"] },
    // Cjenik rada za laser (cjenikLasera) je zaseban i neovisan o cjeniku običnih ponuda (cjenikRada): nova ponuda za laser preuzima satnice iz njega.
    laser: { citanje: ["ponudeLasera", "kupci", "kvaliteteMaterijala", "postavkeTvrtke", "cjenikLasera", "parametriLasera"], pisanje: ["ponudeLasera", "cjenikLasera", "parametriLasera"] },
  },
  otpremnice: {
    otpremnice: { citanje: ["otpremnice", "projekti", "kupci", "narudzbe", "podlogeZaFakturu"], pisanje: ["otpremnice"] },
    cmr: { citanje: ["cmr", "otpremnice", "projekti", "kupci", "dobavljaci", "narudzbe", "postavkeTvrtke"], pisanje: ["cmr"] },
    // Statistika isporuka (kg inozemstvo/tuzemstvo po mjesecu): samo pregled postojećih otpremnica i CMR-ova.
    statistika: { citanje: ["otpremnice", "cmr", "narudzbe", "kupci", "projekti", "postavkeTvrtke", "statistikaIsporuka"], pisanje: ["otpremnice", "statistikaIsporuka"] },
  },
  // Financije (ključ ostaje "fakturiranje" zbog postojećih pozicija).
  fakturiranje: {
    // Faktura se veže uz podlogu za fakturu (faktura.podlogaId) pa kartice Fakture i Podloge čitaju oba popisa.
    fakture: { citanje: ["fakture", "kupci", "projekti", "podlogeZaFakturu", "narudzbe", "otpremnice"], pisanje: ["fakture"] },
    podloge: { citanje: ["podlogeZaFakturu", "projekti", "materijali", "otpremnice", "narudzbe", "kupci", "fakture"], pisanje: ["podlogeZaFakturu", "otpremnice"] },
    // Fakturirano po mjesecima: samo pregled zbroja podloga za fakturu (po mjesecu, kupcu), naplaćenosti (status vezane fakture) i ispis podloge.
    fakturirano: { citanje: ["podlogeZaFakturu", "projekti", "otpremnice", "narudzbe", "kupci", "fakture"], pisanje: [] },
    // XRechnung: postavke po projektu (e-adresa kupca za račune, referenca kupca) u xrechnungPostavke. Zadaci za lokalni "most"
    // idu posebnim rutama /api/xrechnung/* (dozvola = čitanje/pisanje xrechnungPostavke), a most se prijavljuje tajnom MOST_TOKEN.
    xrechnung: { citanje: ["projekti", "kupci", "xrechnungPostavke"], pisanje: ["xrechnungPostavke"] },
    // Fakture-IZVOZ (od 12/2026): njemački Rechnung iz ERP-a (obračunski listovi i podloge inozemnih kupaca) + XRechnung. Računi, skenovi i
    // fakturiranje lista idu rutama /api/izvoz/* (fakture-izvoz.js, ovlast = ova kartica); ovdje podaci za izračun i ispis (otpremnice, CMR,
    // narudžbe, kupci s Zahlungszielom, postavke tvrtke, zaposlenici za "Durch"). Piše samo e-adresu kupca za XRechnung (xrechnungPostavke).
    izvoz: { citanje: ["projekti", "kupci", "otpremnice", "cmr", "narudzbe", "podlogeZaFakturu", "postavkeTvrtke", "zaposlenici", "xrechnungPostavke"], pisanje: ["xrechnungPostavke"] },
    // Razduženje materijala (zadano isključeno, ZADANO_ISKLJUCENE): izračun u pregledniku treba izdatnice, materijale, troškove računa
    // (narudzbenice) i nedovršenu proizvodnju; zapis mjeseca ide rutama /api/razduzenje (backend/razduzenje.js).
    razduzenje: { citanje: ["projekti", "izdatnice", "materijali", "narudzbenice", "nedovrsenaProizvodnja", "otpremnice", "narudzbe"], pisanje: [] },
    nedovrsena: { citanje: ["nedovrsenaProizvodnja", "projekti", "radniNalozi", "satiPoNalogu", "izdatnice", "materijali", "otpremnice", "narudzbe", "kupci", "dobavljaci", "narudzbeTransporta", "narudzbenice"], pisanje: ["nedovrsenaProizvodnja"] },
    analiza: { citanje: ["projekti", "radniNalozi", "ponude", "izdatnice", "materijali", "kupci", "cjenikRada", "katalogProfila", "kvaliteteMaterijala", "narudzbenice"], pisanje: [] },
    // Produktivnost (kg/h): po projektima masa ÷ sati upisani na naloge, po mjesecima isporučena masa ÷ sati
    // radione s kioska. Piše samo ručno upisanu masu projekta (projekt.masaKonstrukcijeKg).
    produktivnost: { citanje: ["projekti", "radniNalozi", "satiPoNalogu", "narudzbe", "otpremnice", "normativi", "katalogProfila", "kvaliteteMaterijala", "kupci", "evidencijaRada", "postavkePlaca"], pisanje: ["projekti"] },
    // Projekcija prihoda i troškova: narudžbe kupca, otpremnice, projekti (rokovi, dodaci, kupaonice), plan proizvodnje
    // (nalozi, praznici, kapaciteti, postavke, normativ, odsutnosti iz evidencije), narudžbenice i ponude (materijal),
    // transport. Piše samo postavke projekcije (trošak sata, % materijala, fiksni troškovi, ručni raspored) u nedovrsenaProizvodnja.
    projekcija: { citanje: ["nedovrsenaProizvodnja", "projekti", "narudzbe", "otpremnice", "kupci", "normativi", "radniNalozi", "satiPoNalogu", "planProizvodnje", "praznici", "kapacitetiDana", "evidencijaRada", "postavkePlaca", "narudzbenice", "materijali", "ponude", "cjenikRada", "katalogProfila", "kvaliteteMaterijala", "narudzbeTransporta", "postavkeTvrtke"], pisanje: ["nedovrsenaProizvodnja"] },
  },
  // Transporti (od 2026-10): upiti prijevoznicima, narudžbe za transport (+ CMR iz narudžbe).
  transporti: {
    upiti: { citanje: ["upitiTransporta", "narudzbeTransporta", "dobavljaci", "projekti", "kupci", "zaposlenici", "postavkeTvrtke"], pisanje: ["upitiTransporta", "narudzbeTransporta"] },
    narudzbe: { citanje: ["narudzbeTransporta", "upitiTransporta", "cmr", "otpremnice", "dobavljaci", "projekti", "kupci", "narudzbe", "zaposlenici", "postavkeTvrtke"], pisanje: ["narudzbeTransporta", "cmr"] },
  },
  // Kontrola kvalitete (od 2026-10): matična knjiga materijala i popis ugrađenog materijala po projektu.
  kontrola: {
    maticna: { citanje: ["maticnaKnjiga", "materijali", "dobavljaci", "narudzbenice", "projekti", "kvaliteteMaterijala", "izdatnice", "postavkeTvrtke"], pisanje: ["maticnaKnjiga"] },
    ugradeni: { citanje: ["maticnaKnjiga", "izdatnice", "projekti", "materijali", "kupci", "zaposlenici", "radniNalozi", "postavkeTvrtke"], pisanje: [] },
    // Nesukladnosti i popravne radnje (ISO 9001): zapisi su u SQL tablicama (nesukladnosti.js), ovdje samo podaci za izbornike; pisanje ide rutama /api/nesukladnosti/*.
    nesukladnosti: { citanje: ["projekti", "dobavljaci", "kupci", "zaposlenici"], pisanje: [] },
  },
  partneri: {
    kupci: { citanje: ["kupci"], pisanje: ["kupci"] },
    dobavljaci: { citanje: ["dobavljaci"], pisanje: ["dobavljaci"] },
  },
  // Evidencija sati (odvojeno od modula Zaposlenici od 24.10.2026.): evidencija rada i sati po nalozima.
  evidencijasati: {
    // korekcijeSati (skinuti sati radnika, korekcije-sati.js): čitaju ih evidencija, sati po nalozima i obračun da svugdje budu korigirani sati;
    // piše ih samo PUT /api/korekcijeSati/patch uz posebnu dozvolu (karticeDozvole.evidencijasati.skidanjesati, po zadanom isključena).
    evidencija: { citanje: ["evidencijaRada", "postavkePlaca", "praznici", "korekcijeSati"], pisanje: ["evidencijaRada"] },
    satinalozi: { citanje: ["evidencijaRada", "postavkePlaca", "radniNalozi", "zaposlenici", "satiPoNalogu", "korekcijeSati"], pisanje: ["satiPoNalogu", "radniNalozi"] },
  },
  zaposlenici: {
    zaposlenici: { citanje: ["zaposlenici"], pisanje: ["zaposlenici"] },
    pozicije: { citanje: ["pozicijeZaposlenika"], pisanje: ["pozicijeZaposlenika"] },
    // godisnjiOdmor: stanje godišnjeg (tko je u minusu) i zamjena prekovremenih za dane godišnjeg — zamjena se upisuje u Obračunu plaća,
    // a sprema uz godišnji odmor (ne uz plaćne podatke), da je vide i uloge kojima je Obračun isključen.
    obracun: { citanje: ["evidencijaRada", "postavkePlaca", "praznici", "zaposlenici", "doplaciPlaca", "postavkeTvrtke", "godisnjiOdmor", "korekcijeSati"], pisanje: ["postavkePlaca", "praznici", "doplaciPlaca", "godisnjiOdmor"] },
    // Godišnji odmor: pravo na dane (staž izvan Econa, složenost, preneseno, korekcija — upis u godisnjiOdmor) i iskorišteni
    // dani iz evidencije rada (godišnji i detašman - godišnji), uz praznike i pozicije za skupine radiona / režija.
    godisnji: { citanje: ["godisnjiOdmor", "evidencijaRada", "praznici", "zaposlenici", "pozicijeZaposlenika", "postavkeTvrtke"], pisanje: ["godisnjiOdmor"] },
  },
  // Zaštita na radu. Liječnički pregledi (uputnice RA-1): kadrovski podaci radnika (OIB, datum rođenja… uz id zaposlenika), predlošci radnih
  // mjesta iz Procjene rizika, izdane uputnice, rezultati pregleda i postavke. To su osobni i zdravstveni podaci, pa ih ne dobiva nitko tko nema ovaj
  // modul (a modul se dodjeljuje izričito, po poziciji). Staž prije dolaska čita se iz Godišnjeg odmora. Kasnije: kartica Zaštitna oprema.
  // Strojevi i alat: registar strojeva i alata (inventarni broj, status, zaduženje, povijest) je u tablicama oprema / oprema_dogadaji — čitaju ga i mijenjaju
  // samo rute /api/oprema/* (oprema.js) po pravima ovih kartica; app_data ključeve kartice ne trebaju (zaposlenici su uvijek čitljivi).
  oprema: {
    strojevi: { citanje: [], pisanje: [] },
    alati: { citanje: [], pisanje: [] },
    odrzavanje: { citanje: [], pisanje: [] },
  },
  zastita: {
    lijecnicki: { citanje: ["kadrovskiPodaci", "radnaMjesta", "uputnice", "pregledi", "zastitaPostavke", "zaposlenici", "pozicijeZaposlenika", "postavkeTvrtke", "godisnjiOdmor"], pisanje: ["kadrovskiPodaci", "radnaMjesta", "uputnice", "pregledi", "zastitaPostavke"] },
  },
};

// Ključevi koje App.jsx čita na najvišoj razini (zaglavlje, navigacija, prijava) —
// potrebni SVAKOM prijavljenom zaposleniku bez obzira na modul, inače se aplikacija
// uopće ne može ispravno prikazati (ime tvrtke, vlastita pozicija/navigacija).
// Zadatke svih zaposlenika (slobodniZadaci) vide samo ove pozicije; ostali dobivaju samo zadatke
// koji su njima dodijeljeni ili koje su sami dodali.
// Prokurist (poz-prokurist) vidi sve kao direktor, ali ima samoPregled: ništa ne mijenja (vidi samoPregledSmije).
const POZICIJE_SVI_ZADACI = ["poz-direktor", "poz-administrator", "poz-prokurist"];
// Ove pozicije smiju zadavati zadatke drugima s nadzorne ploče i bez pristupa projektima (npr. voditelj proizvodnje).
const POZICIJE_ZADAVANJE_ZADATAKA = ["poz-voditelj-proizvodnje"];
const filtrirajSlobodneZadatke = (zadaci, pozicija, zaposlenikId) => (Array.isArray(zadaci) && !POZICIJE_SVI_ZADACI.includes(pozicija?.id)
  ? zadaci.filter((z) => z.dodijeljenoId === zaposlenikId || z.kreiraoId === zaposlenikId)
  : zadaci);

// Prijedlozi korisnika (poboljšanja aplikacije): svatko šalje svoje i vidi samo svoje; direktor i glavni administrator vide sve i odgovaraju.
// Dodaje ih samo PUT /api/prijedlozi/patch (autora, vrijeme i status postavlja poslužitelj), nikad cijeli popis.
const PRIJEDLOG_STATUSI = ["Novo", "U razmatranju", "Planirano", "Gotovo", "Odbijeno"];
const filtrirajPrijedloge = (prijedlozi, pozicija, zaposlenikId) => (Array.isArray(prijedlozi) && !POZICIJE_SVI_ZADACI.includes(pozicija?.id)
  ? prijedlozi.filter((p) => p.kreiraoId === zaposlenikId)
  : prijedlozi);

const UVIJEK_CITLJIVO = ["zaposlenici", "pozicijeZaposlenika", "postavkeTvrtke", "prijedlozi"];

// Ključevi čija je vrijednost objekt (ne niz) — koristi se za ispravan "prazan" placeholder.
const OBJEKT_KLJUCEVI = new Set(["cjenikRada", "cjenikLasera", "parametriLasera", "postavkeTvrtke", "normativi", "postavkePlaca", "planProizvodnje", "nedovrsenaProizvodnja", "godisnjiOdmor", "xrechnungPostavke", "zastitaPostavke", "statistikaIsporuka", "potrosniPostavke"]);
// Popisi koji se spremaju SAMO ciljano (PUT /api/<ključ>/patch): zastarjeli preglednik ne smije cijelim popisom prepisati uputnice (brojevi, snimke
// izdanih uputnica) ni osobne podatke radnika. Ostalo (zastitaPostavke) se sprema kao cijeli objekt.
// Potrošni materijal (artikli i odgovorna osoba): stanje mijenjaju samo rute /api/potrosni/* i kiosk, nikad cijeli popis iz preglednika (vidi potrosni-rute.js).
const SAMO_CILJANO = new Set(["kadrovskiPodaci", "radnaMjesta", "uputnice", "pregledi", "prijedlozi", "potrosniMaterijal", "potrosniPostavke", "korekcijeSati", "obavijestiRadnogVremena"]);

async function ucitajPozicijuZaposlenika(zaposlenikId) {
  const [zaposlenici, pozicije] = await Promise.all([ucitajKljuc("zaposlenici"), ucitajKljuc("pozicijeZaposlenika")]);
  const zaposlenik = (zaposlenici || []).find((z) => z.id === zaposlenikId);
  return (pozicije || []).find((p) => p.id === zaposlenik?.pozicijaId) || null;
}

// Kartice kojima izmjene po zadanom (dok ih admin izričito ne uključi ili isključi u Zaposlenici → Pozicije) imaju samo navedene pozicije
// (po nazivu); ostale pozicije s modulom karticu vide, ali je ne mijenjaju. Obavijest o radnom vremenu: modul Proizvodnja imaju i radnici
// (pozicija Zaposlenik, Operater na laseru), a obavijest objavljuje voditelj proizvodnje. Isti popis je u App.jsx.
const IZMJENE_ZADANO_SAMO = { proizvodnja: { obavijesti: ["voditelj proizvodnje", "direktor", "glavni administrator", "direktor i glavni administrator", "administrator"] } };

// Dozvola za jednu karticu jednog modula — po zadanom TRUE (naslijeđeno od dodjele modula),
// osim ako je admin za tu točno tu poziciju/modul/karticu eksplicitno postavio false (ili kartica ima IZMJENE_ZADANO_SAMO).
// Kartice koje se vide samo uz izričito uključenu kvačicu (isto kao zadano: false u App.jsx KARTICE_MODULA).
const ZADANO_ISKLJUCENE = { fakturiranje: ["razduzenje"] };
function dozvolaZaKarticu(pozicija, modulKey, karticaKey) {
  const eksplicitno = pozicija?.karticeDozvole?.[modulKey]?.[karticaKey];
  if (ZADANO_ISKLJUCENE[modulKey]?.includes(karticaKey) && eksplicitno?.pristup !== true) return { pristup: false, izmjene: false };
  const samo = IZMJENE_ZADANO_SAMO[modulKey]?.[karticaKey];
  const zadanoIzmjene = !samo || samo.includes(String(pozicija?.naziv || "").trim().toLowerCase());
  return { pristup: eksplicitno?.pristup !== false, izmjene: pozicija?.samoPregled === true ? false : eksplicitno?.izmjene === undefined ? zadanoIzmjene : eksplicitno.izmjene !== false };
}

// Za danu poziciju izračunava skup ključeva koje smije ČITATI i skup koje smije MIJENJATI,
// obilazeći module pozicije i unutar svakog module njegove kartice (uz gornju dozvolu).
function izracunajDozvoljeneKljuceve(pozicija) {
  const moduli = pozicija?.moduli?.length ? pozicija.moduli : ["dashboard"];
  const citljivo = new Set(UVIJEK_CITLJIVO);
  const pisivo = new Set();
  moduli.forEach((modulKey) => {
    const kartice = KARTICE_MODULA[modulKey];
    if (!kartice) return;
    Object.entries(kartice).forEach(([karticaKey, def]) => {
      const { pristup, izmjene } = dozvolaZaKarticu(pozicija, modulKey, karticaKey);
      if (!pristup) return;
      def.citanje.forEach((k) => citljivo.add(k));
      def.pisanje.forEach((k) => { citljivo.add(k); if (izmjene) pisivo.add(k); });
    });
  });
  return { citljivo, pisivo };
}

// ---------- pomoćne funkcije ----------
async function ucitajKljuc(key) {
  const r = await pool.query("SELECT value FROM app_data WHERE key = $1", [key]);
  return r.rows[0]?.value ?? null;
}
async function spremiKljuc(key, value) {
  await pool.query(
    `INSERT INTO app_data (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [key, JSON.stringify(value)]
  );
}

// Radni nalozi se iz preglednika spremaju kao CIJELI popis, a preglednik ih učita samo jednom (pri
// otvaranju aplikacije) — sesija otvorena prije nego što je nalogu promijenjena oznaka ili naziv bi
// pri sljedećem spremanju bilo čega vratila staru vrijednost. Zato poslužitelj kod svake promjene
// oznake/naziva zapamti prethodnu vrijednost (prethodniBroj / prethodniNaziv), a ako zatim stigne
// točno ta prethodna vrijednost od preglednika koji ne zna za promjenu, zadrži novu. Ostala polja
// (status, sati…) spremaju se kako su poslana. Namjernu promjenu natrag (npr. šifra projekta vraćena
// na staru) preglednik označi slanjem prethodne vrijednosti jednake trenutnoj, pa prolazi.
function zadrziNoveOznakeNaloga(dolazni, trenutni) {
  const trenutniPoId = new Map(trenutni.map((n) => [n.id, n]));
  return dolazni.map((n) => {
    const t = n && trenutniPoId.get(n.id);
    if (!t) return n;
    const rezultat = { ...n };
    for (const [polje, prethodno] of [["broj", "prethodniBroj"], ["naziv", "prethodniNaziv"]]) {
      if (n[polje] === t[polje]) {
        if (t[prethodno] !== undefined) rezultat[prethodno] = t[prethodno];
      } else if (t[prethodno] !== undefined && n[polje] === t[prethodno] && n[prethodno] !== t[polje]) {
        rezultat[polje] = t[polje];
        rezultat[prethodno] = t[prethodno];
      } else {
        rezultat[prethodno] = t[polje];
      }
    }
    return rezultat;
  });
}
// Utrošeni sati na radnom nalogu su izvedeni: zbroj zapisa u satiPoNalogu za taj nalog. Preglednik ih
// računa iz svoje kopije zapisa, koja može biti zastarjela (npr. ne zna za uvezene sate), pa ih poslužitelj
// kod svakog spremanja naloga ili sati ponovno izračuna iz zapisa u bazi.
const uskladiUtrosenoSati = (nalozi, sati) => {
  const zbroj = new Map();
  (sati || []).forEach((z) => zbroj.set(z.radniNalogId, (zbroj.get(z.radniNalogId) || 0) + (Number(z.sati) || 0)));
  // Nalog koji ima upisane sate, a još je "Planiran", automatski prelazi u "U tijeku" (svejedno kojim putem su sati upisani).
  // "Pauziran" i "Završen" se ne diraju.
  return nalozi.map((n) => {
    if (!(n && n.id)) return n;
    const utroseno = zbroj.get(n.id) || 0;
    return { ...n, utrosenoSati: utroseno, ...(utroseno > 0 && n.status === "Planiran" ? { status: "U tijeku" } : {}) };
  });
};
// Uvoz sati iz Excela nalozima otvorenim s preostalim satima povećao je plan za uvezene sate (planUvecanZaUvoz).
// Preglednik učitan prije uvoza šalje nalog bez tog polja i sa starim planom — tada ostaje plan s poslužitelja,
// inače bi plan proizvodnje mislio da je faza već gotova.
function zadrziUvozniPlan(dolazni, trenutni) {
  const poId = new Map(trenutni.map((n) => [n.id, n]));
  return dolazni.map((n) => {
    const t = n && poId.get(n.id);
    if (!t || t.planUvecanZaUvoz == null || n.planUvecanZaUvoz != null) return n;
    const stariPlan = (Number(t.planiranoSati) || 0) - Number(t.planUvecanZaUvoz);
    if (Math.abs((Number(n.planiranoSati) || 0) - stariPlan) < 0.01) return { ...n, planiranoSati: t.planiranoSati, planUvecanZaUvoz: t.planUvecanZaUvoz };
    return { ...n, planUvecanZaUvoz: t.planUvecanZaUvoz };
  });
}
const ucitajSatiPoNalogu = async (client) => (await client.query("SELECT value FROM app_data WHERE key = 'satiPoNalogu'")).rows[0]?.value || [];
// Nakon promjene sati: utrošeno na svim nalozima iz novih zapisa (piše se samo ako se nešto promijenilo).
async function uskladiNalogeSaSatima(client, sati) {
  const r = await client.query("SELECT value FROM app_data WHERE key = 'radniNalozi' FOR UPDATE");
  const nalozi = r.rows[0]?.value || [];
  const novi = uskladiUtrosenoSati(nalozi, sati);
  if (JSON.stringify(novi) !== JSON.stringify(nalozi)) {
    await client.query("UPDATE app_data SET value = $1, updated_at = now() WHERE key = 'radniNalozi'", [JSON.stringify(novi)]);
  }
}

async function spremiRadneNaloge(dolazni) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'radniNalozi' FOR UPDATE");
    const trenutni = r.rows[0]?.value || [];
    const rezultat = uskladiUtrosenoSati(zadrziUvozniPlan(zadrziNoveOznakeNaloga(dolazni, trenutni), trenutni), await ucitajSatiPoNalogu(client));
    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('radniNalozi', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(rezultat)]
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ---------- auth middleware ----------
// Račun stanice (status "Stanica", zaslon uz stroj bez čovjeka za tipkovnicom) dobiva prijavu na 30 dana, ali samo dok mu je pozicija
// "pozicija stanice": jedini modul Proizvodnja, od njegovih kartica pristup samo Savijanje profila, i ne smije mijenjati nijedan ključ podataka.
const jePozicijaStanice = (poz) => !!poz && Array.isArray(poz.moduli) && poz.moduli.length > 0 && poz.moduli.every((m) => m === "proizvodnja")
  && Object.keys(KARTICE_MODULA.proizvodnja).every((k) => k === "savijanje" || !dozvolaZaKarticu(poz, "proizvodnja", k).pristup)
  && izracunajDozvoljeneKljuceve(poz).pisivo.size === 0;
// Otisak lozinke u tokenu stanice: promjena lozinke odmah poništava stari token (npr. prepisan s uređaja).
const otisakLozinke = (z) => crypto.createHash("sha256").update(String(z?.lozinkaHash || z?.pinHash || z?.pin || "")).digest("hex").slice(0, 16);
// Token stanice (oznaka st) provjerava se na SVAKOM pozivu: račun mora i dalje biti aktivan račun stanice s uključenom prijavom, istom
// lozinkom i pozicijom stanice — inače 401 i stanica se vraća na ekran prijave (ponovna prijava daje običnih 12 h ili ništa).
async function prijavaStaniceVrijedi(p) {
  const [zaposlenici, pozicije] = await Promise.all([ucitajKljuc("zaposlenici"), ucitajKljuc("pozicijeZaposlenika")]);
  const z = (zaposlenici || []).find((x) => x && x.id === p.zaposlenikId);
  if (!z || z.status !== "Stanica" || !smijeUAplikaciju(z) || p.st !== otisakLozinke(z)) return false;
  return jePozicijaStanice((pozicije || []).find((x) => x.id === z.pozicijaId));
}
// Pozicija "samo pregled" (pozicija.samoPregled, npr. Prokurist) ne smije promijeniti NIŠTA, ni rutama koje ne gledaju kartice (ovjera računa,
// ciljevi KPI-ja, razduženje…). Zato se provjerava ovdje, na jednom mjestu, za svaki poziv koji nije čitanje. Iznimke: potvrda da je obavijest
// viđena, vlastiti prijedlog (bez uloge upravitelja) i bilježenje aktivnosti.
const SAMO_PREGLED_SMIJE = new Set(["PUT /api/obavijesti/potvrdi", "PUT /api/prijedlozi/patch", "POST /api/aktivnost/ping"]);
function zaustaviSamoPregled(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || SAMO_PREGLED_SMIJE.has(`${req.method} ${req.path.replace(/\/+$/, "")}`)) return next();
  ucitajPozicijuZaposlenika(req.zaposlenikId).then(
    (poz) => (poz?.samoPregled === true ? res.status(403).json({ error: "Vaša pozicija ima samo pregled — izmjene nisu moguće." }) : next()),
    () => res.status(503).json({ error: "Greška pri provjeri ovlasti — pokušajte ponovno." })
  );
}
function autentikacija(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Nedostaje token." });
  let p;
  try {
    p = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return res.status(401).json({ error: "Token nije valjan ili je istekao." });
  }
  req.zaposlenikId = p.zaposlenikId;
  if (!p.st) return zaustaviSamoPregled(req, res, next);
  prijavaStaniceVrijedi(p).then(
    (ok) => (ok ? zaustaviSamoPregled(req, res, next) : res.status(401).json({ error: "Prijava stanice više ne vrijedi — prijavite se ponovno." })),
    () => res.status(503).json({ error: "Greška pri provjeri prijave — pokušajte ponovno." })
  );
}

// Provjerava smije li prijavljeni zaposlenik MIJENJATI zadani ključ, prema karticama
// njegove pozicije (vidi izracunajDozvoljeneKljuceve/KARTICE_MODULA gore).
async function autorizacijaPisanja(req, res, next) {
  const key = req.params.key;
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { pisivo } = izracunajDozvoljeneKljuceve(pozicija);
  if (!pisivo.has(key)) {
    return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za mijenjanje ovih podataka." });
  }
  next();
}

// ---------- Tko se smije prijaviti u aplikaciju ----------
// Oznaka zaposlenik.prijavaUAplikaciju (uređuje se u Zaposlenici → "Izbornik za prijavu", ruta PUT /api/zaposlenici/prijava):
// false = nije u padajućem izborniku za prijavu i ne može se prijaviti. Bez oznake (stari zapisi) = dopušteno, da uvođenje
// ne zaključa nikoga; novi zaposlenik dobiva false (vidi PUT /api/data/zaposlenici). Kiosk (kartica) na ovo ne utječe.
// Što klijent smije vidjeti od zaposlenika: hashevi lozinki (i stari PIN) NIKAD — umjesto njih samo imaJakuLozinku; RFID kod je vjerodajnica
// za kiosk (?rfid=KOD), pa ga vide samo oni koji smiju uređivati zaposlenike. Hasheve upravlja isključivo poslužitelj
// (PUT /api/zaposlenici/:id/lozinka), a PUT /api/data/zaposlenici ih uvijek zadržava iz baze.
const ZAPOSLENIK_TAJNA_POLJA = ["lozinkaHash", "pinHash", "pin"];
// Podaci o plaći pojedinca (bodovi, satnica kooperanta, fiksni iznos, naknada za prijevoz) idu samo pozicijama s karticom Obračun plaća
// (vidiPlace, vidi smijeObracun); ostali ih ne dobivaju, a PUT /api/data/zaposlenici im ih ne dopušta mijenjati (zadržava se vrijednost iz baze).
const ZAPOSLENIK_PLACNA_POLJA = ["bodovi", "satnicaKooperant", "fiksniMjesecniIznos", "naknadaPrijevoz"];
const zaposleniciZaKlijenta = (popis, vidiKartice, vidiPlace = false) => (Array.isArray(popis) ? popis : []).map((z) => {
  if (!z || typeof z !== "object") return z;
  const { lozinkaHash, pinHash, pin, rfidKod, karticaPrese, ...ostalo } = z;
  if (!vidiPlace) ZAPOSLENIK_PLACNA_POLJA.forEach((k) => { delete ostalo[k]; });
  // karticaPrese = oznaka kartice na Weintek zaslonu uz prešu (kupaonice-dijelovi.js) — kao kiosk kod, vide je samo oni koji uređuju zaposlenike.
  return { ...ostalo, imaJakuLozinku: !!lozinkaHash, ...(vidiKartice && rfidKod !== undefined ? { rfidKod } : {}), ...(vidiKartice && karticaPrese !== undefined ? { karticaPrese } : {}) };
});
// Datum odlaska (zaposlenik.datumOdlaska = zadnji dan u tvrtki): od sljedećeg dana (po zagrebačkom datumu) zaposlenik se više ne može prijaviti
// ni otvoriti podatke, a kartica na kiosku ne bilježi dolazak, kao da je Neaktivan.
const otisao = (z) => !!z?.datumOdlaska && z.datumOdlaska < danZagreb();
const smijeUAplikaciju = (z) => !!z && z.status !== "Neaktivan" && !otisao(z) && z.prijavaUAplikaciju !== false;
const imaLozinku = (z) => !!(z.lozinkaHash || z.pinHash || (typeof z.pin === "string" && z.pin));

// ---------- Povijest korekcija (bodovi, radno vrijeme, plaće) ----------
// Tablica korekcije_bodova (stvara je pripremiKorekcije pri pokretanju). Zapis nastaje SAM na poslužitelju kad se spremi promjena
// praćenog polja zaposlenika (PUT /api/data/zaposlenici) ili vrijednosti boda (PUT /api/data/postavkePlaca), pa ne ovisi o tome
// hoće li netko zapamtiti da je nešto ispravio. Zapisi se ne brišu ni mijenjaju; jedino se naknadno upisuje razlog gdje ga nema.
// Razlog (neobavezan) dolazi u zaglavlju X-Korekcija-Razlog (URL-kodiran), a za zaposlenike uz X-Korekcija-Zaposlenik (čiji je zapis).
// Čitaju je samo pozicije s karticom Obračun plaća (u njoj su plaće). Greška pri bilježenju nikad ne smije spriječiti spremanje.
const PRACENA_POLJA_ZAPOSLENIKA = [
  { polje: "bodovi", naziv: "Bodovi", tip: "broj" },
  { polje: "radnoVrijeme", naziv: "Radno vrijeme", tip: "tekst" },
  { polje: "polaRadnoVrijemeOd", naziv: "Pola radnog vremena od", tip: "datum" },
  { polje: "fiksnaPlacaBezPolovice", naziv: "Bodovi su već iznos za pola radnog vremena", tip: "logicko" },
  { polje: "dodatniStazGodine", naziv: "Dodatni staž (godine)", tip: "broj" },
  { polje: "datumZaposlenja", naziv: "Zaposlen od", tip: "datum" },
  { polje: "datumOdlaska", naziv: "Datum odlaska", tip: "datum" },
  { polje: "satnicaKooperant", naziv: "Satnica kooperanta / praktikanta (€/h)", tip: "broj" },
  { polje: "fiksniMjesecniIznos", naziv: "Fiksni mjesečni iznos (€)", tip: "broj" },
  { polje: "naknadaPrijevoz", naziv: "Naknada za prijevoz (€)", tip: "broj" },
  { polje: "pozicijaId", naziv: "Pozicija", tip: "tekst" },
  { polje: "status", naziv: "Status", tip: "tekst" },
];
const PRACENA_POLJA_POSTAVKI = [
  { polje: "vrijednostBoda", naziv: "Vrijednost boda (€)", tip: "broj" },
  { polje: "dodatakStazPoGodini", naziv: "Dodatak na staž (€ po godini staža)", tip: "broj" },
  { polje: "fondSatiMjesec", naziv: "Godišnji fond sati (prosjek mjesečno)", tip: "broj" },
];
const tekstKorekcije = ({ polje, tip }, v, pozicije) => {
  if (polje === "radnoVrijeme") return v === "pola" ? "Pola radnog vremena" : "Puno radno vrijeme";
  if (polje === "status") return v === "Neaktivan" ? "Neaktivan" : v === "Stanica" ? "Stanica (račun zaslona)" : "Aktivan";
  if (polje === "pozicijaId") return (pozicije.find((p) => p.id === v)?.naziv) || "";
  if (tip === "broj") return String(Number(v) || 0);
  if (tip === "logicko") return v ? "Da" : "Ne";
  return v == null ? "" : String(v);
};
const imeZaposlenika = (z) => `${z?.prezime || ""} ${z?.ime || ""}`.trim();
function korekcijeZaposlenika(stari, novi, pozicije) {
  const redovi = [];
  const nazivPozicije = (z) => pozicije.find((p) => p.id === z.pozicijaId)?.naziv || "";
  const vidjeni = new Set();
  novi.forEach((z) => {
    if (!z || typeof z !== "object") return;
    vidjeni.add(z.id);
    const prije = stari.get(z.id);
    if (!prije) {
      const bodovi = Number(z.bodovi) || 0;
      redovi.push({ zaposlenikId: z.id, zaposlenik: imeZaposlenika(z), polje: "novi", naziv: "Novi zaposlenik", tip: "tekst", staro: "", novo: `${nazivPozicije(z)}${bodovi > 0 ? `, ${bodovi} bodova` : ""}` });
      return;
    }
    PRACENA_POLJA_ZAPOSLENIKA.forEach((def) => {
      const staro = tekstKorekcije(def, prije[def.polje], pozicije), novo = tekstKorekcije(def, z[def.polje], pozicije);
      if (staro !== novo) redovi.push({ zaposlenikId: z.id, zaposlenik: imeZaposlenika(z), polje: def.polje, naziv: def.naziv, tip: def.tip, staro, novo });
    });
  });
  stari.forEach((prije, id) => {
    if (vidjeni.has(id)) return;
    const bodovi = Number(prije.bodovi) || 0;
    redovi.push({ zaposlenikId: id, zaposlenik: imeZaposlenika(prije), polje: "uklonjen", naziv: "Zaposlenik uklonjen", tip: "tekst", staro: `${nazivPozicije(prije)}${bodovi > 0 ? `, ${bodovi} bodova` : ""}`, novo: "" });
  });
  return redovi;
}
function korekcijePostavki(stare, nove) {
  return PRACENA_POLJA_POSTAVKI.flatMap((def) => {
    const staro = tekstKorekcije(def, stare[def.polje], []), novo = tekstKorekcije(def, nove[def.polje], []);
    return staro !== novo ? [{ zaposlenikId: null, zaposlenik: "Svi zaposlenici", polje: def.polje, naziv: def.naziv, tip: def.tip, staro, novo }] : [];
  });
}
const razlogIzZaglavlja = (req) => {
  try { return decodeURIComponent(String(req.get("x-korekcija-razlog") || "")).trim().slice(0, 300) || null; } catch { return null; }
};
// Upis unutar transakcije klijenta; SAVEPOINT osigurava da neuspjeh bilježenja ne poništi samo spremanje podataka.
async function zapisiKorekcije(client, redovi, korisnik) {
  if (!redovi.length) return;
  try {
    await client.query("SAVEPOINT korekcije");
    const polja = 10;
    const params = [];
    const vrijednosti = redovi.map((r, i) => {
      params.push(r.zaposlenikId || null, r.zaposlenik || "", r.polje, r.naziv, r.tip, r.staro ?? "", r.novo ?? "", korisnik?.id || null, imeZaposlenika(korisnik), r.razlog || null);
      return `(${Array.from({ length: polja }, (_, k) => `$${i * polja + k + 1}`).join(",")})`;
    });
    await client.query(`INSERT INTO korekcije_bodova (zaposlenik_id, zaposlenik, polje, naziv, tip, staro, novo, korisnik_id, korisnik, razlog) VALUES ${vrijednosti.join(",")}`, params);
    await client.query("RELEASE SAVEPOINT korekcije");
    console.log(`Korekcije: ${redovi.length} zapisa (${redovi.map((r) => `${r.zaposlenik}: ${r.naziv} ${r.staro} → ${r.novo}`).join("; ")}), promijenio ${korisnik?.id}`);
  } catch (e) {
    console.error("Greška kod bilježenja korekcija (spremanje podataka nije ometeno):", e);
    await client.query("ROLLBACK TO SAVEPOINT korekcije").catch(() => {});
  }
}
// Kartica Obračun plaća modula Zaposlenici: pristup (čitanje) ili i izmjene.
const smijeObracun = (pozicija, zaIzmjene = false) => {
  if (!(pozicija?.moduli || []).includes("zaposlenici")) return false;
  const d = dozvolaZaKarticu(pozicija, "zaposlenici", "obracun");
  return d.pristup && (!zaIzmjene || d.izmjene);
};
// Gumbi na kartici Zaposlenici (izbornikprijave, popisbodova, povijestkorekcija) imaju zasebnu kvačicu u Pozicije (karticeDozvole.zaposlenici.<ključ>.pristup).
// Po zadanom su dopušteni (kao i kartice) i vrijede UZ pravo koje inače trebaju: oznaka ih samo sužava, nikad ne proširuje.
const smijeFunkciju = (pozicija, kljuc) => dozvolaZaKarticu(pozicija, "zaposlenici", kljuc).pristup;

// ---------- Popis zaposlenika za login ekran (bez PIN-a/pinHash-a, ne treba token — koristi se za padajući izbornik prije prijave) ----------
app.get("/api/auth/zaposlenici", async (req, res) => {
  const zaposlenici = (await ucitajKljuc("zaposlenici")) || [];
  const lista = zaposlenici
    .filter((z) => (z.status === "Aktivan" || z.status === "Stanica") && !otisao(z) && z.prijavaUAplikaciju !== false)
    .map((z) => ({ id: z.id, ime: z.ime, prezime: z.prezime })) // pozicija se ne otkriva prije prijave (izbornik je ne koristi)
    .sort((a, b) => (a.prezime + a.ime).localeCompare(b.prezime + b.ime, "hr"));
  res.json(lista);
});

// ---------- LOGIN ----------
// Podržava tri razine unatrag: novi lozinkaHash (jaka lozinka), stari pinHash
// (hashirani 4-znamenkasti PIN), i legacy plaintext pin — tim redom prioriteta.
// Ovo omogućuje postupnu migraciju zaposlenika na jače lozinke bez trenutnog
// zaključavanja svih dok im netko ne postavi novu lozinku (vidi PUT .../lozinka).
const pokusajiLogina = new Map(); // zaposlenikId -> [timestamps]
app.post("/api/auth/login", async (req, res) => {
  const zaposlenikId = req.body?.zaposlenikId;
  const lozinka = req.body?.lozinka ?? req.body?.pin;
  // Oba polja moraju biti tekst: bez lozinke se prije izvršavala usporedba undefined === undefined (račun bez lozinke je
  // prihvaćao prijavu) odnosno bcrypt.compare bacao grešku koja je rušila poslužitelj.
  if (typeof zaposlenikId !== "string" || zaposlenikId.length > 100 || typeof lozinka !== "string" || !lozinka || lozinka.length > 200) {
    return res.status(400).json({ error: "Odaberite zaposlenika i unesite lozinku." });
  }
  const ip = klijentIp(req);
  if (neuspjeliLogin.blokiran(ip)) return res.status(429).json({ error: "Previše neuspjelih pokušaja s ove adrese. Pokušaj ponovno za nekoliko minuta." });
  const zaposlenici = (await ucitajKljuc("zaposlenici")) || [];
  const zaposlenik = zaposlenici.find((z) => z.id === zaposlenikId);
  // Zaposlenik kojemu je prijava isključena odgovara kao da ne postoji (ne otkriva se da je to valjan račun).
  if (!zaposlenik || zaposlenik.prijavaUAplikaciju === false) { neuspjeliLogin.zabiljezi(ip); return res.status(401).json({ error: "Nepoznat zaposlenik." }); }

  const sada = Date.now();
  const pokusaji = (pokusajiLogina.get(zaposlenikId) || []).filter((t) => sada - t < 5 * 60 * 1000);
  if (pokusaji.length >= 5) return res.status(429).json({ error: "Previše pokušaja. Pokušaj ponovno za 5 minuta." });

  // Račun bez ikakve lozinke se ne može prijaviti; neaktivan zaposlenik također ne (popis za prijavu ih već izostavlja).
  if (!imaLozinku(zaposlenik)) return res.status(401).json({ error: "Za ovaj račun lozinka još nije postavljena. Obratite se administratoru." });
  if (zaposlenik.status === "Neaktivan" || otisao(zaposlenik)) return res.status(403).json({ error: "Račun nije aktivan." });
  const ispravan = zaposlenik.lozinkaHash ? await bcrypt.compare(lozinka, zaposlenik.lozinkaHash)
    : zaposlenik.pinHash ? await bcrypt.compare(lozinka, zaposlenik.pinHash)
    : lozinka === zaposlenik.pin;
  await pool.query("INSERT INTO login_log (zaposlenik_id, uspjesno) VALUES ($1,$2)", [zaposlenikId, ispravan]);
  if (!ispravan) {
    pokusaji.push(sada);
    pokusajiLogina.set(zaposlenikId, pokusaji);
    neuspjeliLogin.zabiljezi(ip);
    return res.status(401).json({ error: "Pogrešna lozinka." });
  }
  pokusajiLogina.delete(zaposlenikId);
  // Račun stanice s pozicijom stanice (jePozicijaStanice): prijava 30 dana s oznakom st, koja se provjerava na svakom pozivu (autentikacija).
  // Svi ostali (i status Stanica s drugačijom pozicijom): 12 h.
  const dugaPrijava = zaposlenik.status === "Stanica" && jePozicijaStanice(await ucitajPozicijuZaposlenika(zaposlenikId));
  const token = jwt.sign({ zaposlenikId, ...(dugaPrijava ? { st: otisakLozinke(zaposlenik) } : {}) }, JWT_SECRET, { expiresIn: dugaPrijava ? "30d" : "12h", algorithm: "HS256" });
  res.json({ token, zaposlenik: { id: zaposlenik.id, ime: zaposlenik.ime, prezime: zaposlenik.prezime, pozicijaId: zaposlenik.pozicijaId } });
});

// ---------- Postavljanje lozinke (zamjenjuje stari PIN) ----------
// Zasebna, autorizirana ruta — lozinka se hashira na backendu i NIKAD se ne
// sprema/vraća u čistom tekstu (za razliku od stare prakse gdje se PIN mijenjao
// kroz opću PUT /api/data/zaposlenici formu kao obično polje).
function lozinkaJeValjana(lozinka) {
  return typeof lozinka === "string" && lozinka.length >= 8
    && /[A-Za-z]/.test(lozinka) && /[0-9]/.test(lozinka) && /[^A-Za-z0-9]/.test(lozinka);
}
app.put("/api/zaposlenici/:id/lozinka", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  // pisivo uzima u obzir i je li modul Zaposlenici uopće dodijeljen poziciji (dozvolaZaKarticu sama po zadanom dopušta sve).
  if (!izracunajDozvoljeneKljuceve(pozicija).pisivo.has("zaposlenici")) return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za promjenu lozinki." });

  const { lozinka } = req.body;
  if (!lozinkaJeValjana(lozinka)) {
    return res.status(400).json({ error: "Lozinka mora imati najmanje 8 znakova te sadržavati slovo, broj i poseban znak." });
  }
  const zaposlenici = (await ucitajKljuc("zaposlenici")) || [];
  if (!zaposlenici.some((z) => z.id === req.params.id)) return res.status(404).json({ error: "Zaposlenik nije pronađen." });

  const lozinkaHash = await bcrypt.hash(lozinka, 10);
  const novi = zaposlenici.map((z) => {
    if (z.id !== req.params.id) return z;
    const { pin, pinHash, ...ostalo } = z;
    return { ...ostalo, lozinkaHash };
  });
  await spremiKljuc("zaposlenici", novi);
  console.log(`Lozinka postavljena: zaposlenik ${req.params.id}, postavio ${req.zaposlenikId}`);
  res.json({ ok: true });
});

// ---------- Izbornik za prijavu: tko se smije prijaviti u aplikaciju ----------
// Prima popis id-eva koji ostaju (svi ostali zaposlenici dobivaju false). Mijenja samo tu oznaku, na trenutnom zapisu u bazi
// (zaključanom), pa ne može prepisati tuđe izmjene zaposlenika. Zaštita od zaključavanja: pozivatelj ostaje u popisu i barem
// jedan aktivni glavni administrator s lozinkom mora ostati omogućen.
app.put("/api/zaposlenici/prijava", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  if (!izracunajDozvoljeneKljuceve(pozicija).pisivo.has("zaposlenici") || !smijeFunkciju(pozicija, "izbornikprijave")) return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za promjenu izbornika za prijavu." });
  const omoguceni = req.body?.omoguceni;
  if (!Array.isArray(omoguceni) || omoguceni.length > 1000 || omoguceni.some((id) => typeof id !== "string")) return res.status(400).json({ error: "Neispravan popis zaposlenika." });
  const skup = new Set(omoguceni);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'zaposlenici' FOR UPDATE");
    const zaposlenici = r.rows[0]?.value || [];
    const dopusteno = (z) => skup.has(z.id) && z.status !== "Neaktivan";
    let poruka = null;
    if (!zaposlenici.some((z) => z.id === req.zaposlenikId && dopusteno(z))) poruka = "Svoj račun ne možeš isključiti iz izbornika za prijavu.";
    else if (!zaposlenici.some((z) => dopusteno(z) && z.pozicijaId === "poz-administrator" && imaLozinku(z))) poruka = "U izborniku za prijavu mora ostati barem jedan glavni administrator s lozinkom.";
    if (poruka) { await client.query("ROLLBACK"); return res.status(400).json({ error: poruka }); }
    const novi = zaposlenici.map((z) => ({ ...z, prijavaUAplikaciju: dopusteno(z) }));
    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('zaposlenici', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(novi)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, omoguceno: novi.filter((z) => z.prijavaUAplikaciju).length });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
});

// ---------- KIOSK prijava dolaska/odlaska (bez potrebe za login/PIN) ----------
const KIOSK_BLOKADA_MIN = 3;
app.post("/api/kiosk/scan", async (req, res) => {
  // rfidKod mora biti tekst (broj ili objekt je prije rušio poslužitelj); neprepoznate kartice se broje po adresi
  // da se kodovi ne mogu pogađati.
  const sirovi = req.body?.rfidKod;
  if (sirovi != null && (typeof sirovi !== "string" || sirovi.length > 40)) return res.status(400).json({ error: "Kartica nije prepoznata." });
  const kod = (sirovi || "").trim().toUpperCase();
  if (!kod) return res.status(404).json({ error: "Kartica nije prepoznata." });
  const ipKiosk = klijentIp(req);
  if (neuspjeliKiosk.blokiran(ipKiosk)) return res.status(429).json({ error: "Previše neprepoznatih kartica — pokušaj ponovno za nekoliko minuta." });
  // Brzina je bitna (osoba čeka ispred čitača), a svaki upit prema bazi košta mrežno putovanje —
  // zato su ovdje samo DVA upita i baza sama filtrira i mijenja samo potrebno (ne prenosi se cijela
  // evidencija ni popis zaposlenika):
  //  1) jedan upit vraća zaposlenika s tom karticom i samo njegove zapise evidencije;
  //  2) jedan jedini UPDATE upis (dodaj dolazak / zatvori otvoreni zapis) koji se izvršava samo
  //     ako se u međuvremenu nije promijenilo stanje tog zaposlenika (broj zapisa, otvoren zapis).
  // Drugi istovremeni zahtjev čeka zaključani red, vidi da uvjet više ne vrijedi, ne upisuje ništa
  // i cijeli postupak ponavlja na svježim podacima — dakle nijedan upis se ne gubi niti dupla.
  try {
    for (let pokusaj = 0; pokusaj < 3; pokusaj++) {
      const r = await pool.query(
        `SELECT z.elem AS zaposlenik,
           (SELECT coalesce(jsonb_agg(e), '[]'::jsonb) FROM app_data a, jsonb_array_elements(a.value) e WHERE a.key = 'evidencijaRada' AND e->>'zaposlenikId' = z.elem->>'id') AS moji,
           (SELECT count(*) FROM app_data WHERE key = 'evidencijaRada') AS ima_red
         FROM (SELECT elem FROM app_data, jsonb_array_elements(value) elem WHERE key = 'zaposlenici' AND upper(elem->>'rfidKod') = $1 LIMIT 1) z`,
        [kod]
      );
      const red = r.rows[0];
      if (!red) { neuspjeliKiosk.zabiljezi(ipKiosk); return res.status(404).json({ error: "Kartica nije prepoznata." }); }
      const zaposlenik = red.zaposlenik;
      if (otisao(zaposlenik)) return res.status(403).json({ error: "Kartica više nije aktivna." });
      const moji = red.moji || [];
      const otvorena = moji.find((e) => !e.vrijemeOdlaska);
      const sada = new Date();

      // Blokada slučajnog dvostrukog očitanja kartice — ista osoba ne može ponovno
      // prijaviti dolazak/odlazak unutar KIOSK_BLOKADA_MIN minuta od svoje zadnje akcije.
      // Samo stvarni dolasci/odlasci koji su se već dogodili: cjelodnevni zapisi (godišnji, bolovanje…) i zapisi u
      // budućnosti (npr. unaprijed upisan godišnji, vrijeme 00:00) nisu "zadnje skeniranje" i ne smiju blokirati kiosk.
      const zadnjaAkcija = moji.reduce((naj, e) => {
        if ((e.vrsta || "rad") !== "rad") return naj;
        const vrijeme = e.vrijemeOdlaska || e.vrijemeDolaska;
        if (!vrijeme || new Date(vrijeme) > sada) return naj;
        return !naj || new Date(vrijeme) > new Date(naj) ? vrijeme : naj;
      }, null);
      if (zadnjaAkcija) {
        const proteklaMin = (sada - new Date(zadnjaAkcija)) / 60000;
        if (proteklaMin < KIOSK_BLOKADA_MIN) {
          // Ne samo "pričekaj" — javi i ŠTO je zadnja akcija bila i kada, da osoba vidi da je
          // njeno prethodno skeniranje stvarno uspjelo (a ne da izgleda kao nova greška).
          return res.status(429).json({
            error: "Već zabilježeno.",
            cooldown: true,
            zadnjaAkcija: { tip: otvorena ? "dolazak" : "odlazak", vrijeme: zadnjaAkcija },
            ime: zaposlenik.ime, prezime: zaposlenik.prezime,
          });
        }
      }

      const sadaISO = sada.toISOString();
      let odgovor, upisano;
      if (otvorena) {
        const u = await pool.query(
          `UPDATE app_data SET updated_at = now(), value = (
             SELECT coalesce(jsonb_agg(CASE WHEN e.elem->>'id' = $1 THEN e.elem || jsonb_build_object('vrijemeOdlaska', $2::text) ELSE e.elem END ORDER BY e.ord), '[]'::jsonb)
             FROM jsonb_array_elements(value) WITH ORDINALITY AS e(elem, ord))
           WHERE key = 'evidencijaRada'
             AND EXISTS (SELECT 1 FROM jsonb_array_elements(value) x WHERE x->>'id' = $1 AND x->>'vrijemeOdlaska' IS NULL)
             AND (SELECT count(*) FROM jsonb_array_elements(value) x WHERE x->>'zaposlenikId' = $3) = $4`,
          [otvorena.id, sadaISO, zaposlenik.id, moji.length]
        );
        upisano = u.rowCount === 1;
        odgovor = { tip: "odlazak", ime: zaposlenik.ime, prezime: zaposlenik.prezime, vrijeme: sadaISO, dolazak: otvorena.vrijemeDolaska };
      } else {
        const nova = { id: `evr-${Date.now()}`, zaposlenikId: zaposlenik.id, vrijemeDolaska: sadaISO, vrijemeOdlaska: null, vrsta: "rad", autoOdjava: false, potvrdenoRacunovodstvo: false, unioRucnoId: null };
        const u = Number(red.ima_red) > 0
          ? await pool.query(
              `UPDATE app_data SET value = value || $1::jsonb, updated_at = now()
               WHERE key = 'evidencijaRada'
                 AND (SELECT count(*) FROM jsonb_array_elements(value) x WHERE x->>'zaposlenikId' = $2) = $3`,
              [JSON.stringify([nova]), zaposlenik.id, moji.length]
            )
          : await pool.query("INSERT INTO app_data (key, value, updated_at) VALUES ('evidencijaRada', $1, now()) ON CONFLICT (key) DO NOTHING", [JSON.stringify([nova])]);
        upisano = u.rowCount === 1;
        odgovor = { tip: "dolazak", ime: zaposlenik.ime, prezime: zaposlenik.prezime, vrijeme: sadaISO };
      }
      if (upisano) {
        res.json(odgovor);
        if (odgovor.tip === "odlazak") podijeliZaboravljeneProgrameRezanja().catch(() => {});
        return;
      }
      // stanje tog zaposlenika se u međuvremenu promijenilo (istovremeno skeniranje) — ponovi na svježim podacima
    }
    res.status(503).json({ error: "Poslužitelj je zauzet — pokušaj ponovno." });
  } catch (e) {
    console.error("Greška kod kiosk skeniranja:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  }
});

// Lagana ruta bez upita u bazu — koristi je kiosk zaslon za povremeni "ping" da spriječi
// uspavljivanje besplatnog Render plana (usnivanje nakon 15 min neaktivnosti uzrokuje da prvi
// pravi zahtjev nakon toga čeka 30-50 s, što u gužvi na početku smjene izgleda kao da se
// prijava "ne registrira").
// (ruta /api/kiosk/ping je u kiosk-pracenje.js: isti brzi odgovor, uz zapis zadnjeg signala kioska)
// Vrijeme poslužitelja — preglednik iz njega računa koliko sat uređaja odstupa (npr. računalo na
// laseru s krivom vremenskom zonom), pa se početak/kraj rezanja bilježi prema poslužitelju.
// verzija = commit koji trenutno radi na Renderu (za provjeru je li nova verzija objavljena).
// Otkucaj aktivnosti: preglednik ga šalje svake minute dok je kartica otvorena i korisnik je nešto radio u zadnjih 5 minuta.
// Dva otkucaja unutar 45 s (npr. dvije kartice) broje se kao jedna minuta.
app.post("/api/aktivnost/ping", autentikacija, async (req, res) => {
  const modul = String(req.body?.modul || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "nepoznato";
  const uredaj = req.body?.uredaj === "mobitel" ? "mobitel" : "racunalo";
  try {
    await pool.query(
      `INSERT INTO aktivnost_dan (zaposlenik_id, dan, minuta, moduli, uredaj, zadnja) VALUES ($1, $2, 1, jsonb_build_object($3::text, 1), jsonb_build_object($4::text, 1), now())
       ON CONFLICT (zaposlenik_id, dan) DO UPDATE SET minuta = aktivnost_dan.minuta + 1,
         moduli = jsonb_set(aktivnost_dan.moduli, ARRAY[$3::text], to_jsonb(COALESCE((aktivnost_dan.moduli->>$3::text)::int, 0) + 1)),
         uredaj = jsonb_set(aktivnost_dan.uredaj, ARRAY[$4::text], to_jsonb(COALESCE((aktivnost_dan.uredaj->>$4::text)::int, 0) + 1)),
         zadnja = now()
       WHERE aktivnost_dan.zadnja < now() - interval '45 seconds'`,
      [req.zaposlenikId, danZagreb(), modul, uredaj]
    );
    res.json({ ok: true });
  } catch { res.status(500).json({ error: "Greška." }); }
});

// Pregled aktivnosti za mjesec (YYYY-MM): samo glavni administrator.
app.get("/api/aktivnost", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  if (pozicija?.id !== "poz-administrator") return res.status(403).json({ error: "Nemaš pristup." });
  const mjesec = /^\d{4}-\d{2}$/.test(String(req.query.mjesec || "")) ? req.query.mjesec : danZagreb().slice(0, 7);
  const od = `${mjesec}-01`;
  try {
    const [dani, prijave, zadnjePrijave, zadnjeAktivnosti, pocetak] = await Promise.all([
      pool.query("SELECT zaposlenik_id, to_char(dan, 'YYYY-MM-DD') AS dan, minuta, izmjene, moduli, uredaj, izmjene_kljucevi, zadnja FROM aktivnost_dan WHERE dan >= $1::date AND dan < ($1::date + interval '1 month') ORDER BY dan", [od]),
      pool.query("SELECT zaposlenik_id, count(*) FILTER (WHERE uspjesno)::int AS uspjesne, count(*) FILTER (WHERE NOT uspjesno)::int AS neuspjesne, array_agg(DISTINCT to_char(vrijeme AT TIME ZONE 'Europe/Zagreb', 'YYYY-MM-DD')) FILTER (WHERE uspjesno) AS dani FROM login_log WHERE (vrijeme AT TIME ZONE 'Europe/Zagreb') >= $1::timestamp AND (vrijeme AT TIME ZONE 'Europe/Zagreb') < ($1::timestamp + interval '1 month') GROUP BY zaposlenik_id", [od]),
      pool.query("SELECT zaposlenik_id, max(vrijeme) AS zadnja FROM login_log WHERE uspjesno GROUP BY zaposlenik_id"),
      pool.query("SELECT zaposlenik_id, max(zadnja) AS zadnja FROM aktivnost_dan GROUP BY zaposlenik_id"),
      pool.query("SELECT to_char(min(dan), 'YYYY-MM-DD') AS pocetak FROM aktivnost_dan"),
    ]);
    res.json({ mjesec, dani: dani.rows, prijave: prijave.rows, zadnjePrijave: zadnjePrijave.rows, zadnjeAktivnosti: zadnjeAktivnosti.rows, pocetakPracenja: pocetak.rows[0]?.pocetak || null });
  } catch (e) {
    console.error("Greška kod čitanja aktivnosti:", e);
    res.status(500).json({ error: "Greška kod čitanja aktivnosti." });
  }
});

app.get("/api/vrijeme", (req, res) => res.json({ sada: new Date().toISOString(), verzija: process.env.RENDER_GIT_COMMIT?.slice(0, 7) || null }));

// ---------- Javna kartica matičnog broja (QR kod s naljepnice materijala, bez prijave) ----------
// Isti podaci kao kartica u aplikaciji (materijal, šarža, atest, dobavljač, narudžbenica, količine, izdavanja na
// projekte) — bez cijena. Matični brojevi idu redom, pa je broj upita po IP adresi ograničen da se cijela knjiga
// ne može brzo pokupiti; skeniranje naljepnica u skladištu (i inventura) ostaje unutar ograničenja.
const JAVNO_UPITA = 120, JAVNO_PROZOR_MS = 10 * 60 * 1000;
const javniUpiti = new Map(); // ip -> [vremena upita]
setInterval(() => { const sada = Date.now(); javniUpiti.forEach((t, ip) => { const ostaju = t.filter((x) => sada - x < JAVNO_PROZOR_MS); if (ostaju.length) javniUpiti.set(ip, ostaju); else javniUpiti.delete(ip); }); }, JAVNO_PROZOR_MS);
const zaokruziKolicinu = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
// Isto kao netoPoMaticnim u App.jsx: povrat se oduzima od zadnje dodijeljenih matičnih brojeva stavke izdatnice.
const netoPoMaticnim = (st) => {
  const alok = (st.matBrojevi || []).map((a) => ({ ...a }));
  let vraceno = Number(st.kolicinaVraceno) || 0;
  for (let i = alok.length - 1; i >= 0 && vraceno > 0; i--) {
    const v = Math.min(alok[i].kolicina, vraceno);
    alok[i].kolicina = zaokruziKolicinu(alok[i].kolicina - v);
    vraceno -= v;
  }
  return alok.filter((a) => a.kolicina > 0.0005);
};
// Dimenzije matičnog broja s narudžbenice (isto kao dimenzijeStavkeNarudzbenice / dimenzijeMaticnog u aplikaciji): novi
// zapisi ih dobiju kod zaprimanja; za starije se traže na narudžbenici — kad je isti materijal na njoj u više formata,
// k-ti matični broj (po broju) pripada k-toj takvoj stavci.
const dimenzijeStavkeNarudzbenice = (n, s, i, materijali) => {
  const su = n.stavkeUpita && n.stavkeUpita.length === (n.stavke || []).length ? n.stavkeUpita[i] : null;
  const t = (v) => String(v ?? "").trim();
  if (su) return su.vrstaStavke === "lim" && t(su.sirinaMM) ? `${t(su.dimenzijaMM)} × ${t(su.sirinaMM)} mm` : t(su.dimenzijaMM) ? `${t(su.dimenzijaMM)} mm` : "";
  const mm = (v) => Math.round((Number(v) || 0) * 1000);
  if (s.nacinUnosa === "duzina" && Number(s.duzinaM) > 0) return `${mm(s.duzinaM)} mm`;
  if (s.nacinUnosa === "lim" && Number(s.duzinaM) > 0) return `${mm(s.duzinaM)} × ${mm(s.sirinaM)} mm`;
  return (materijali || []).find((x) => x.id === s.materijalId)?.dimenzije || "";
};
const dimenzijeMaticnog = (z, knjiga, narudzbenice, materijali) => {
  if (z.dimenzije) return z.dimenzije;
  const n = z.narudzbenicaId ? (narudzbenice || []).find((x) => x.id === z.narudzbenicaId) : null;
  if (!n) return "";
  const kand = (n.stavke || []).map((s, i) => ({ s, i })).filter(({ s }) => s.materijalId === z.materijalId);
  const dim = kand.map(({ s, i }) => dimenzijeStavkeNarudzbenice(n, s, i, materijali));
  if (dim.length && dim.every((d) => d === dim[0])) return dim[0];
  const lotovi = (knjiga || []).filter((x) => x.narudzbenicaId === n.id && x.materijalId === z.materijalId && x.izvor === "zaprimanje").sort((a, b) => (Number(a.broj) || 0) - (Number(b.broj) || 0));
  return lotovi.length === kand.length ? dim[lotovi.findIndex((x) => x.id === z.id)] || "" : "";
};
app.get("/api/javno/maticni/:broj", async (req, res) => {
  const ip = klijentIp(req); // ne prvi unos X-Forwarded-For: klijent ga može lažirati i tako zaobići ograničenje
  const sada = Date.now();
  const nedavni = (javniUpiti.get(ip) || []).filter((t) => sada - t < JAVNO_PROZOR_MS);
  if (nedavni.length >= JAVNO_UPITA) return res.status(429).json({ error: "Previše upita s ovog uređaja — pokušaj ponovno za nekoliko minuta." });
  nedavni.push(sada);
  javniUpiti.set(ip, nedavni);
  try {
    const [knjiga, dobavljaci, izdatnice, projekti, narudzbenice, materijali] = await Promise.all(["maticnaKnjiga", "dobavljaci", "izdatnice", "projekti", "narudzbenice", "materijali"].map(ucitajKljuc));
    const z = (knjiga || []).find((x) => String(x.broj) === String(req.params.broj).trim());
    if (!z) return res.status(404).json({ error: `Matični broj ${String(req.params.broj).slice(0, 20)} nije pronađen.` });
    let iskoristeno = 0;
    const izdano = [];
    (izdatnice || []).forEach((i) => (i.stavke || []).forEach((st) => netoPoMaticnim(st).filter((a) => a.maticniId === z.id).forEach((a) => {
      iskoristeno += a.kolicina;
      const p = (projekti || []).find((x) => x.id === i.projektId);
      izdano.push({ id: `${i.id}-${st.id}`, izdatnica: i.broj, datum: i.datum, projekt: p ? `${p.sifra} — ${p.naziv}` : "—", kolicina: a.kolicina, jm: st.jm || z.jm });
    })));
    izdano.sort((a, b) => String(a.datum).localeCompare(String(b.datum)));
    res.json({
      broj: z.broj, naziv: z.naziv, sifra: z.sifra, dimenzije: dimenzijeMaticnog(z, knjiga, narudzbenice, materijali), kvaliteta: z.kvaliteta, sarza: z.sarza, atestBroj: z.atestBroj, atestVrsta: z.atestVrsta,
      dobavljac: (dobavljaci || []).find((d) => d.id === z.dobavljacId)?.naziv || "", narudzbenicaBroj: z.narudzbenicaBroj, otpremnicaDobavljaca: z.otpremnicaDobavljaca || "", datum: z.datum,
      kolicinaPrimljeno: z.kolicinaPrimljeno, iskoristeno: zaokruziKolicinu(iskoristeno), preostalo: zaokruziKolicinu((Number(z.kolicinaPrimljeno) || 0) - iskoristeno),
      jm: z.jm, napomena: z.napomena, izdano,
    });
  } catch (e) {
    console.error("Greška kod javne kartice matičnog broja:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  }
});

// ---------- Ciljana izmjena evidencijaRada (Evidencija rada u glavnoj aplikaciji) ----------
// Obična PUT /api/data/evidencijaRada šalje CIJELI popis kakav ga je preglednik zadnji put
// dohvatio — ako je u međuvremenu (dok je taj preglednik otvoren) netko prijavio/odjavio
// dolazak na kiosku, taj zapis ne postoji u poslanom popisu pa se pri spremanju TIHO IZBRIŠE.
// Ova ruta umjesto toga prima samo ŠTO se mijenja (upsert: zapisi za dodati/izmijeniti po id-u,
// remove: id-evi za ukloniti) i primjenjuje to na TRENUTNI popis u bazi, zaključan istom
// SELECT ... FOR UPDATE transakcijom kao i kiosk skeniranje — tako da paralelna kiosk prijava i
// ručna izmjena u Evidenciji rada više ne mogu jedna drugu prepisati.
app.put("/api/evidencija/patch", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { pisivo } = izracunajDozvoljeneKljuceve(pozicija);
  if (!pisivo.has("evidencijaRada")) return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za mijenjanje evidencije." });

  const upsert = Array.isArray(req.body.upsert) ? req.body.upsert : [];
  const remove = Array.isArray(req.body.remove) ? req.body.remove : [];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'evidencijaRada' FOR UPDATE");
    const trenutno = r.rows[0]?.value || [];
    const removeSet = new Set(remove);
    const upsertMap = new Map(upsert.map((z) => [z.id, z]));
    const postojeciIds = new Set(trenutno.map((e) => e.id));
    const rezultat = trenutno
      .filter((e) => !removeSet.has(e.id))
      .map((e) => (upsertMap.has(e.id) ? upsertMap.get(e.id) : e));
    upsert.forEach((z) => { if (!postojeciIds.has(z.id)) rezultat.push(z); });

    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('evidencijaRada', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(rezultat)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, evidencijaRada: rezultat });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod izmjene evidencije:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// ---------- Ciljana izmjena JEDNOG projekta (po id-u) ----------
// Isti problem kao kod evidencije: projekt se u ProjektDetaljModalu uređuje često i u sitnim
// koracima (raspored isporuka, zadaci, stavke materijala) dok je stranica otvorena — obična PUT
// /api/data/projekti šalje CIJELI popis projekata kakav ga je preglednik zadnji put dohvatio, pa
// bi svaka takva sitna izmjena s malo starijom kopijom tiho prepisala nečiju noviju izmjenu na
// ISTOM ili DRUGOM projektu. Ova ruta prima samo koja polja se mijenjaju (patch) za JEDAN projekt
// i primjenjuje ih (plitko spajanje, kao {...postojeci, ...patch}) na trenutni zapis u bazi,
// zaključan cijelo vrijeme transakcije.
app.put("/api/projekti/:id/patch", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { pisivo } = izracunajDozvoljeneKljuceve(pozicija);
  if (!pisivo.has("projekti")) return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za mijenjanje projekata." });

  const patch = req.body.patch && typeof req.body.patch === "object" ? req.body.patch : {};
  const pecat = await pecatSpremno(req.zaposlenikId); // prije zaključavanja — unutar transakcije ne tražiti drugu vezu iz poola

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'projekti' FOR UPDATE");
    const trenutno = r.rows[0]?.value || [];
    if (!trenutno.some((p) => p.id === req.params.id)) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Projekt nije pronađen." });
    }
    // Datumi isporuke i rok koje je postavio plan proizvodnje kupaonica ne vraćaju se iz prozora učitanog prije plana (kupaonice-plan.js),
    // a ni kvačica "spremno za otpremu" koju je u međuvremenu postavilo skeniranje ili netko drugi (kupaonice-dijelovi-logika.js).
    const rezultat = trenutno.map((p) => (p.id === req.params.id ? zadrziSpremno(p, zadrziPlanskeDatume(p, { ...p, ...patch }), pecat) : p));

    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('projekti', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(rezultat)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, projekti: rezultat });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod izmjene projekta:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// ---------- Pridruživanje prihvaćene ponude POSTOJEĆEM projektu (dodatak umjesto novog projekta) ----------
// Dodatak iz ponude (vrijednost, planirani sati po fazama, pozicije, materijal, ostale stavke) računa preglednik (isti izračun kao pri
// "Pretvori u projekt"), a OVDJE se PRIBRAJA na zaključani, aktualni zapis projekta — ne zamjenjuje ga. Tako dva istodobna pridruživanja na
// zastarjelim kopijama preglednika ne mogu jedno drugom pregaziti vrijednost ili sate, a ista ponuda ne može dvaput ući u projekt.
// Radne naloge i vezu na ponudi (projektId) preglednik zatim sprema svojim ciljanim rutama (kao pri pretvorbi u projekt).
const ZATVORENI_STATUSI_PROJEKTA = ["Završen", "Arhiviran", "Otkazan"];
const ZABRANJENI_KLJUCEVI_FAZA = new Set(["__proto__", "constructor", "prototype"]);
const zaokruzi2Dodatak = (n) => Math.round(n * 100) / 100;
const greskaDodatka = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const jeObjektDodatka = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const konacanBroj = (x, naziv, najvise) => {
  const n = Number(x);
  if (x === "" || x === null || x === undefined || !Number.isFinite(n) || n < 0 || n > najvise) throw greskaDodatka(400, `Neispravan podatak: ${naziv}.`);
  return n;
};
// Provjera i čišćenje dodatka iz zahtjeva (ne vjeruje se obliku koji pošalje preglednik).
function ocistiDodatakPonude(dodatak) {
  if (!jeObjektDodatka(dodatak)) throw greskaDodatka(400, "Nedostaje dodatak iz ponude.");
  const vrijednost = konacanBroj(dodatak.vrijednost ?? 0, "vrijednost", 1e9);
  const faze = {};
  if (dodatak.faze !== undefined) {
    if (!jeObjektDodatka(dodatak.faze) || Object.keys(dodatak.faze).length > 60) throw greskaDodatka(400, "Neispravni planirani sati po fazama.");
    for (const [k, v] of Object.entries(dodatak.faze)) {
      if (ZABRANJENI_KLJUCEVI_FAZA.has(k) || k.length > 80) throw greskaDodatka(400, "Neispravan naziv faze.");
      faze[k] = konacanBroj(v, `sati faze ${k}`, 1e6);
    }
  }
  const popis = (kljuc) => {
    const a = dodatak[kljuc] ?? [];
    if (!Array.isArray(a) || a.length > 500 || !a.every(jeObjektDodatka)) throw greskaDodatka(400, `Neispravan popis: ${kljuc}.`);
    return a;
  };
  return { vrijednost, faze, pozicije: popis("pozicije"), materijalStavke: popis("materijalStavke"), ostaleStavke: popis("ostaleStavke") };
}
// Ponuda mora postojati, biti prihvaćena i ne smije već biti povezana s (postojećim) projektom.
function provjeriPonuduZaPridruzivanje(ponuda, projekti) {
  if (!ponuda) throw greskaDodatka(404, "Ponuda nije pronađena.");
  if (ponuda.status !== "Prihvaćena") throw greskaDodatka(409, `Ponuda ${ponuda.broj} nije prihvaćena.`);
  const povezan = ponuda.projektId ? (projekti || []).find((p) => p.id === ponuda.projektId) : null;
  if (povezan) throw greskaDodatka(409, `Ponuda ${ponuda.broj} je već povezana s projektom ${povezan.sifra}.`);
}
// Novi zapis projekta s pribrojenim dodatkom (ulazni projekt se ne mijenja). tip: "standard" | "laser".
function pridruziPonuduProjektu(projekt, ponuda, tip, dodatakIzZahtjeva, { danas, zaposlenikId } = {}) {
  if (!projekt) throw greskaDodatka(404, "Projekt nije pronađen.");
  if (ZATVORENI_STATUSI_PROJEKTA.includes(projekt.status)) throw greskaDodatka(409, `Projekt ${projekt.sifra} je ${{ "Završen": "završen", "Arhiviran": "arhiviran" }[projekt.status] || "otkazan"} — ponuda se može pridružiti samo aktivnom projektu.`);
  if ((projekt.pridruzenePonude || []).some((p) => p.id === ponuda.id) || projekt.izvorPonudaId === ponuda.id || projekt.izvorPonudaLaseraId === ponuda.id) {
    throw greskaDodatka(409, `Ponuda ${ponuda.broj} je već u projektu ${projekt.sifra}.`);
  }
  const dodatak = ocistiDodatakPonude(dodatakIzZahtjeva);
  const oznaci = (stavke) => stavke.map((s) => ({ ...s, izPonudeBroj: ponuda.broj }));
  const faze = { ...(jeObjektDodatka(projekt.faze) ? projekt.faze : {}) };
  for (const [k, sati] of Object.entries(dodatak.faze)) if (sati > 0) faze[k] = zaokruzi2Dodatak((Number(faze[k]) || 0) + sati);
  return {
    ...projekt,
    vrijednost: zaokruzi2Dodatak((Number(projekt.vrijednost) || 0) + dodatak.vrijednost),
    faze,
    pozicije: [...(projekt.pozicije || []), ...oznaci(dodatak.pozicije)],
    materijalStavke: [...(projekt.materijalStavke || []), ...oznaci(dodatak.materijalStavke)],
    ostaleStavke: [...(projekt.ostaleStavke || []), ...oznaci(dodatak.ostaleStavke)],
    pridruzenePonude: [...(projekt.pridruzenePonude || []), { id: ponuda.id, broj: ponuda.broj, tip: tip === "laser" ? "laser" : "standard", datum: ponuda.datum || "", vrijednost: dodatak.vrijednost, pridruzenoDatum: danas || "", pridruzioId: zaposlenikId || "" }],
  };
}
app.put("/api/projekti/:id/pridruzi-ponudu", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { pisivo } = izracunajDozvoljeneKljuceve(pozicija);
  if (!pisivo.has("projekti")) return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za mijenjanje projekata." });

  const tip = req.body.tip === "laser" ? "laser" : "standard";
  const kljucPonuda = tip === "laser" ? "ponudeLasera" : "ponude";
  const ponudaId = String(req.body.ponudaId || "");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'projekti' FOR UPDATE");
    const trenutno = r.rows[0]?.value || [];
    const projekt = trenutno.find((p) => p.id === req.params.id);
    const rp = await client.query("SELECT value FROM app_data WHERE key = $1 FOR UPDATE", [kljucPonuda]);
    const svePonude = rp.rows[0]?.value || [];
    const ponuda = svePonude.find((p) => p.id === ponudaId);
    provjeriPonuduZaPridruzivanje(ponuda, trenutno);
    const novi = pridruziPonuduProjektu(projekt, ponuda, tip, req.body.dodatak, { danas: new Date().toISOString().slice(0, 10), zaposlenikId: req.zaposlenikId });
    const rezultat = trenutno.map((p) => (p.id === novi.id ? novi : p));
    // Veza ponude s projektom upisuje se u ISTOJ transakciji, pa ponuda ne može ostati bez veze (ni ući u drugi projekt) ako preglednik prekine zahtjeve.
    const novePonude = svePonude.map((p) => (p.id === ponudaId ? { ...p, projektId: novi.id } : p));
    const upisi = (kljuc, vrijednost) => client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [kljuc, JSON.stringify(vrijednost)]
    );
    await upisi("projekti", rezultat);
    await upisi(kljucPonuda, novePonude);
    await client.query("COMMIT");
    res.json({ ok: true, projekti: rezultat, [kljucPonuda]: novePonude, projekt: novi });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    if (e?.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
    console.error("Greška kod pridruživanja ponude projektu:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// ---------- Ciljano označavanje zadatka projekta kao izvršenog (self-service) ----------
// Za razliku od /api/projekti/:id/patch (traži ovlaštenje za cijeli modul "projekti"), ovo
// dopušta zaposleniku da označi SVOJ dodijeljeni zadatak izvršenim bez obzira ima li uopće
// pristup modulu Projekti — obavijest o zadatku na nadzornoj ploči mora biti upotrebljiva
// svakome kome je zadatak dodijeljen, ne samo voditeljima projekata.
app.put("/api/projekti/:projektId/zadatak/:zadId/izvrseno", autentikacija, async (req, res) => {
  const izvrseno = !!req.body.izvrseno;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'projekti' FOR UPDATE");
    const trenutno = r.rows[0]?.value || [];
    const projekt = trenutno.find((p) => p.id === req.params.projektId);
    const zadatak = (projekt?.zadaci || []).find((z) => z.id === req.params.zadId);
    if (!projekt || !zadatak) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Zadatak nije pronađen." });
    }
    if (zadatak.dodijeljenoId !== req.zaposlenikId) {
      const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
      const { pisivo } = izracunajDozvoljeneKljuceve(pozicija);
      if (!pisivo.has("projekti")) {
        await client.query("ROLLBACK");
        return res.status(403).json({ error: "Ovaj zadatak nije dodijeljen tebi." });
      }
    }
    const rezultat = trenutno.map((p) => (p.id !== req.params.projektId ? p : {
      ...p,
      zadaci: (p.zadaci || []).map((z) => (z.id !== req.params.zadId ? z : {
        ...z, izvrseno,
        datumIzvrsenja: izvrseno ? (z.datumIzvrsenja || new Date().toISOString().slice(0, 10)) : null,
        izvrsioId: izvrseno ? (z.izvrsioId || req.zaposlenikId) : null,
        ...(izvrseno ? {} : { zavrsetakVidjenZadao: null, zavrsetakVidjenDatum: null }),
      })),
    }));
    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('projekti', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(rezultat)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, projekti: rezultat });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod označavanja zadatka:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// ---------- Novi zadatak na projektu s nadzorne ploče (izbornik aktualnih radnih naloga) ----------
// Dodaje JEDAN zadatak na zaključani zapis projekta (projekt-zadatak.js), da preglednik ne šalje cijeli popis zadataka
// iz možda zastarjele kopije. Pravo: isto kao dodavanje zadatka u detalju projekta (izmjena projekata).
app.post("/api/projekti/:projektId/zadatak", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  if (!izracunajDozvoljeneKljuceve(pozicija).pisivo.has("projekti")) return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za dodavanje zadataka na projekt." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'projekti' FOR UPDATE");
    const trenutno = r.rows[0]?.value || [];
    const projekt = trenutno.find((p) => p.id === req.params.projektId);
    const zadatak = noviZadatakProjekta(projekt, req.body, { zaposlenikId: req.zaposlenikId, id: "zad" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex") });
    if (zadatak.dodijeljenoId !== req.zaposlenikId) {
      const z = await client.query("SELECT value FROM app_data WHERE key = 'zaposlenici'");
      if (!(z.rows[0]?.value || []).some((x) => x.id === zadatak.dodijeljenoId)) throw Object.assign(new Error("Odabrani zaposlenik ne postoji."), { httpStatus: 400 });
    }
    const rezultat = trenutno.map((p) => (p.id !== projekt.id ? p : { ...p, zadaci: [...(p.zadaci || []), zadatak] }));
    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('projekti', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(rezultat)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, zadatak, projekti: rezultat });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
    console.error("Greška kod dodavanja zadatka na projekt:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// ---------- Kooperanti: sati po projektima za mjesec (Obračun plaća → Kooperanti → trošak po projektima) ----------
// Kartica Obračun plaća nema pravo čitati satiPoNalogu/radniNalozi/projekti (to bi otkrilo raspodjelu rada svih radnika), pa joj ova ruta daje SAMO
// sate kooperanata po projektu za traženi mjesec (bez novca — satnicu pomnoži preglednik). Pravo: isto kao kartica Obračun plaća (smijeObracun).
// Redak sati ide na projekt naloga; stalni posao s upisanim projektom (utovar, prijevozi…) na taj projekt; inače na stalni posao (ključ s:<id>).
app.get("/api/obracun/kooperanti-po-projektima", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  if (!smijeObracun(pozicija)) return res.status(403).json({ error: "Vaša pozicija nema pristup obračunu plaća." });
  const mjesec = String(req.query.mjesec || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mjesec)) return res.status(400).json({ error: "Neispravan mjesec." });
  const [zaposlenici, pozicije, sati, nalozi, projekti] = await Promise.all(["zaposlenici", "pozicijeZaposlenika", "satiPoNalogu", "radniNalozi", "projekti"].map(ucitajKljuc));
  const pozicijeKooperanata = new Set((pozicije || []).filter((p) => String(p.naziv || "").trim().toLowerCase() === "kooperant").map((p) => p.id));
  const kooperanti = new Set((zaposlenici || []).filter((z) => pozicijeKooperanata.has(z.pozicijaId)).map((z) => z.id));
  const projektNaloga = new Map((nalozi || []).map((n) => [n.id, n.projektId || ""]));
  const projektiPoId = new Map((projekti || []).map((p) => [p.id, p]));
  const zbroj = new Map(); // "zaposlenikId|ključ" -> sati
  (sati || []).forEach((s) => {
    const h = Number(s.sati) || 0;
    if (!(h > 0) || !kooperanti.has(s.zaposlenikId) || String(s.datum || "").slice(0, 7) !== mjesec) return;
    let kljuc;
    if (projektNaloga.has(s.radniNalogId)) kljuc = projektiPoId.has(projektNaloga.get(s.radniNalogId)) ? `p:${projektNaloga.get(s.radniNalogId)}` : "bez-projekta";
    else if (s.projektId && projektiPoId.has(s.projektId)) kljuc = `p:${s.projektId}`;
    else kljuc = `s:${s.radniNalogId}`;
    const k = `${s.zaposlenikId}|${kljuc}`;
    zbroj.set(k, (zbroj.get(k) || 0) + h);
  });
  const redovi = [...zbroj.entries()].map(([k, h]) => { const [zaposlenikId, kljuc] = k.split("|"); return { zaposlenikId, kljuc, sati: Math.round(h * 100) / 100 }; });
  const koristeni = new Set(redovi.filter((r) => r.kljuc.startsWith("p:")).map((r) => r.kljuc.slice(2)));
  res.json({ mjesec, projekti: [...koristeni].map((id) => ({ id, sifra: projektiPoId.get(id).sifra, naziv: projektiPoId.get(id).naziv })), redovi });
});

// ---------- Podaci za Plan proizvodnje ----------
// Plan treba (1) normativ kupaonica — samo učinak (kg/h) i raspodjelu sati po fazama, BEZ ugovorenih
// cijena — i (2) tko je kojih dana odsutan (godišnji, bolovanje…) — samo zaposlenik i datum, BEZ
// vrste odsutnosti. Zato ih ne čita izravno iz "normativi"/"evidencijaRada" (to bi svakome tko vidi
// plan otkrilo cijene i bolovanja), nego preko ove rute. Pravo: tko smije čitati planProizvodnje.
app.get("/api/plan/podaci", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { citljivo } = izracunajDozvoljeneKljuceve(pozicija);
  if (!citljivo.has("planProizvodnje")) return res.status(403).json({ error: "Vaša pozicija nema pristup planu proizvodnje." });
  const [normativi, evidencija, projekti, kupci, narudzbe] = await Promise.all([ucitajKljuc("normativi"), ucitajKljuc("evidencijaRada"), ucitajKljuc("projekti"), ucitajKljuc("kupci"), ucitajKljuc("narudzbe")]);
  // Za popis aktivnih projekata: samo naziv kupca i brojevi narudžbi kupca — bez ugovorenih cijena (zato ne čita izravno kupce i narudžbe).
  const nazivKupca = new Map((kupci || []).map((k) => [k.id, k.naziv]));
  const brojeviNarudzbi = {};
  (narudzbe || []).forEach((n) => { if (n.projektId && n.broj) (brojeviNarudzbi[n.projektId] = brojeviNarudzbi[n.projektId] || []).push(n.broj); });
  const odDatuma = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const odsutnosti = [];
  const vidjeno = new Set();
  (evidencija || []).forEach((e) => {
    const datum = (e.vrijemeDolaska || "").slice(0, 10);
    if ((e.vrsta || "rad") === "rad" || !datum || datum < odDatuma) return;
    const kljuc = `${e.zaposlenikId}|${datum}`;
    if (vidjeno.has(kljuc)) return;
    vidjeno.add(kljuc);
    odsutnosti.push({ zaposlenikId: e.zaposlenikId, datum });
  });
  res.json({
    normativ: { naziv: normativi?.naziv || "", grupe: (normativi?.grupe || []).map((g) => ({ kljuc: g.kljuc, naziv: g.naziv, ucinakKgH: Number(g.ucinakKgH) || 0, raspodjela: g.raspodjela || {} })) },
    // vlastiti normativi projekata — također samo učinak i raspodjela, bez cijena
    poProjektima: Object.fromEntries(Object.entries(normativi?.poProjektima || {}).map(([id, n]) => [id, { naziv: n?.naziv || "", grupe: (n?.grupe || []).map((g) => ({ kljuc: g.kljuc, naziv: g.naziv, ucinakKgH: Number(g.ucinakKgH) || 0, raspodjela: g.raspodjela || {} })) }])),
    odsutnosti,
    projektiPregled: Object.fromEntries((projekti || []).map((p) => [p.id, { kupac: nazivKupca.get(p.kupacId) || "", narudzbe: brojeviNarudzbi[p.id] || [] }])),
  });
});

// ---------- Most na serveru ECON-R550 (XRechnung, fotografije i nesukladnosti na Z:, stanje servera) ----------
// ERP je na internetu pa ne vidi mrežni disk Z:. MOST (most/most.js, na serveru pod servisnim računom) se sam javlja ovamo i obrađuje
// zadatke na serveru. Prijavljuje se tajnom MOST_TOKEN (zaglavlje X-Most-Token) — ništa se ne otvara prema vani.
// Red zadataka (XRechnung), izvještaj o serveru i automatska "Mapa projekta" su u most-veza.js; fotografije u utovar.js/montaza.js,
// nesukladnosti u nesukladnosti.js (iste provjere tokena).
const MOST_TOKEN = process.env.MOST_TOKEN || "";
const mostAutentikacija = (req, res, next) => {
  if (MOST_TOKEN.length < 24) return res.status(503).json({ error: "Most nije podešen (MOST_TOKEN nije postavljen na poslužitelju)." });
  const dan = Buffer.from(String(req.headers["x-most-token"] || ""));
  const tajna = Buffer.from(MOST_TOKEN);
  if (dan.length !== tajna.length || !crypto.timingSafeEqual(dan, tajna)) return res.status(401).json({ error: "Neispravan token mosta." });
  next();
};

// ---------- Obavijesti o zadacima (zvonce u aplikaciji) ----------
// Dvije vrste: "dodjela" — netko mi je zadao zadatak (dok ga ne potvrdim ili izvršim) i
// "zavrsetak" — netko je izvršio zadatak koji sam ja zadao (dok ne potvrdim "U redu"). Vrijedi samo
// za zadatke koji imaju zapisano tko ih je zadao (zadaoId — od uvođenja ove funkcije).
const obavijestiZadataka = (ja, projekti, slobodni) => {
  const out = [];
  const obradi = (z, izvor, p) => {
    if (!z.zadaoId) return;
    const baza = { izvor, projektId: p?.id || null, projektSifra: p?.sifra || "", projektNaziv: p?.naziv || "", zadId: z.id, naziv: z.naziv, planiraniDatum: z.planiraniDatum || null, napomena: z.napomena || null };
    if (z.dodijeljenoId === ja && z.zadaoId !== ja && !z.izvrseno && !z.dodjelaVidjena) out.push({ ...baza, vrsta: "dodjela", od: z.zadaoId, datum: z.zadanoDatum || null });
    if (z.zadaoId === ja && z.izvrseno && z.izvrsioId && z.izvrsioId !== ja && !z.zavrsetakVidjenZadao) out.push({ ...baza, vrsta: "zavrsetak", od: z.izvrsioId, datum: z.datumIzvrsenja || null });
  };
  (projekti || []).forEach((p) => (p.zadaci || []).forEach((z) => obradi(z, "projekt", p)));
  (slobodni || []).forEach((z) => obradi(z, "slobodni", null));
  return out.sort((a, b) => String(b.datum || "").localeCompare(String(a.datum || "")));
};
app.get("/api/obavijesti", autentikacija, async (req, res) => {
  const [projekti, slobodni] = await Promise.all([ucitajKljuc("projekti"), ucitajKljuc("slobodniZadaci")]);
  res.json({ obavijesti: obavijestiZadataka(req.zaposlenikId, projekti, slobodni) });
});
app.put("/api/obavijesti/potvrdi", autentikacija, async (req, res) => {
  const stavke = Array.isArray(req.body.stavke) ? req.body.stavke.slice(0, 500) : [];
  const ja = req.zaposlenikId;
  const danas = new Date().toISOString().slice(0, 10);
  const primijeni = (z, s) => {
    if (s.vrsta === "dodjela" && z.dodijeljenoId === ja) return { ...z, dodjelaVidjena: true };
    if (s.vrsta === "zavrsetak" && z.zadaoId === ja) return { ...z, zavrsetakVidjenZadao: true, zavrsetakVidjenDatum: danas };
    return z;
  };
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const projekti = (await client.query("SELECT value FROM app_data WHERE key = 'projekti' FOR UPDATE")).rows[0]?.value || [];
    const slobodni = (await client.query("SELECT value FROM app_data WHERE key = 'slobodniZadaci' FOR UPDATE")).rows[0]?.value || [];
    let promjenaP = false, promjenaS = false;
    const projektiNovi = projekti.map((p) => {
      const moje = stavke.filter((s) => s.izvor === "projekt" && s.projektId === p.id);
      if (!moje.length) return p;
      promjenaP = true;
      return { ...p, zadaci: (p.zadaci || []).map((z) => moje.filter((s) => s.zadId === z.id).reduce(primijeni, z)) };
    });
    const slobodniNovi = slobodni.map((z) => {
      const moje = stavke.filter((s) => s.izvor === "slobodni" && s.zadId === z.id);
      if (!moje.length) return z;
      promjenaS = true;
      return moje.reduce(primijeni, z);
    });
    const spremi = (kljuc, v) => client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [kljuc, JSON.stringify(v)]);
    if (promjenaP) await spremi("projekti", projektiNovi);
    if (promjenaS) await spremi("slobodniZadaci", slobodniNovi);
    await client.query("COMMIT");
    const pozicija = await ucitajPozicijuZaposlenika(ja);
    const { citljivo } = izracunajDozvoljeneKljuceve(pozicija);
    res.json({
      ok: true,
      ...(citljivo.has("projekti") ? { projekti: projektiNovi } : {}),
      ...(citljivo.has("slobodniZadaci") ? { slobodniZadaci: filtrirajSlobodneZadatke(slobodniNovi, pozicija, ja) } : {}),
      obavijesti: obavijestiZadataka(ja, projektiNovi, slobodniNovi),
    });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod potvrde obavijesti:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// ---------- Zadaci na nadzornoj ploči koji nisu vezani uz projekt ("slobodniZadaci") ----------
// Svaki zaposlenik smije dodati zadatak sebi ili bilo kome drugome i označiti svoje zadatke izvršenima
// (bez obzira na module); promijeniti kome je zadatak dodijeljen smije onaj tko ga je dodao. Tko ima
// pravo mijenjati projekte (i voditelj proizvodnje) smije uređivati/brisati bilo čiji zadatak.
// Isti oblik kao ostali patch endpointi (upsert po id-u + remove), primijenjen na
// trenutni zaključani popis u bazi, da istodobne izmjene ne prepišu jedna drugu.
app.put("/api/slobodniZadaci/patch", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const upravitelj = izracunajDozvoljeneKljuceve(pozicija).pisivo.has("projekti") || POZICIJE_ZADAVANJE_ZADATAKA.includes(pozicija?.id);
  const upsert = Array.isArray(req.body.upsert) ? req.body.upsert : [];
  const remove = Array.isArray(req.body.remove) ? req.body.remove : [];
  const danas = new Date().toISOString().slice(0, 10);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'slobodniZadaci' FOR UPDATE");
    const trenutno = r.rows[0]?.value || [];
    const postojeci = new Map(trenutno.map((z) => [z.id, z]));
    const mojeJe = (z) => z && (z.dodijeljenoId === req.zaposlenikId || z.kreiraoId === req.zaposlenikId);

    for (const u of upsert) {
      const staro = postojeci.get(u.id);
      if (!upravitelj && staro) {
        if (!mojeJe(staro)) {
          await client.query("ROLLBACK");
          return res.status(403).json({ error: "Mijenjati možeš samo zadatke koje si dodao ili koji su dodijeljeni tebi." });
        }
        if (u.dodijeljenoId !== staro.dodijeljenoId && staro.kreiraoId !== req.zaposlenikId) {
          await client.query("ROLLBACK");
          return res.status(403).json({ error: "Zadatak može nekome drugome dodijeliti samo osoba koja ga je dodala." });
        }
      }
    }
    for (const id of remove) {
      if (!upravitelj && postojeci.has(id) && postojeci.get(id).kreiraoId !== req.zaposlenikId) {
        await client.query("ROLLBACK");
        return res.status(403).json({ error: "Zadatak može obrisati samo osoba koja ga je dodala." });
      }
    }

    const removeSet = new Set(remove);
    const upsertMap = new Map(upsert.map((u) => [u.id, u]));
    const obradi = (u, staro) => {
      // novi zadatak uvijek pripada onome tko ga sprema (osim upravitelja), da se tuđe ime ne može podmetnuti kao autor
      const z = { ...u, kreiraoId: staro?.kreiraoId || (upravitelj ? u.kreiraoId : null) || req.zaposlenikId };
      // tko je zadao zadatak: kod novog zadatka uvijek onaj tko ga sprema (ako je zadao), kasnije se ne mijenja
      z.zadaoId = staro ? (staro.zadaoId || null) : (u.zadaoId ? req.zaposlenikId : null);
      z.dodjelaVidjena = !!(staro?.dodjelaVidjena || u.dodjelaVidjena);
      if (z.izvrseno) {
        z.datumIzvrsenja = staro?.datumIzvrsenja || z.datumIzvrsenja || danas; z.izvrsioId = staro?.izvrsioId || req.zaposlenikId;
        z.zavrsetakVidjenZadao = !!(staro?.zavrsetakVidjenZadao || u.zavrsetakVidjenZadao);
        z.zavrsetakVidjenDatum = staro?.zavrsetakVidjenDatum || u.zavrsetakVidjenDatum || null;
      } else { z.datumIzvrsenja = null; z.izvrsioId = null; z.zavrsetakVidjenZadao = null; z.zavrsetakVidjenDatum = null; }
      return z;
    };
    const rezultat = trenutno.filter((z) => !removeSet.has(z.id)).map((z) => (upsertMap.has(z.id) ? obradi(upsertMap.get(z.id), z) : z));
    upsert.forEach((u) => { if (!postojeci.has(u.id) && !removeSet.has(u.id)) rezultat.push(obradi(u, null)); });

    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('slobodniZadaci', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(rezultat)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, slobodniZadaci: filtrirajSlobodneZadatke(rezultat, pozicija, req.zaposlenikId) });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod izmjene zadataka:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// ---------- Napomena uz zadatak projekta (self-service) ----------
// Ista pravila kao kod označavanja izvršenim: napomenu smije upisati osoba kojoj je zadatak
// dodijeljen (i bez pristupa modulu Projekti, npr. s nadzorne ploče) ili tko smije mijenjati projekte.
app.put("/api/projekti/:projektId/zadatak/:zadId/napomena", autentikacija, async (req, res) => {
  const napomena = String(req.body.napomena ?? "").trim().slice(0, 2000) || null;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'projekti' FOR UPDATE");
    const trenutno = r.rows[0]?.value || [];
    const projekt = trenutno.find((p) => p.id === req.params.projektId);
    const zadatak = (projekt?.zadaci || []).find((z) => z.id === req.params.zadId);
    if (!projekt || !zadatak) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Zadatak nije pronađen." });
    }
    if (zadatak.dodijeljenoId !== req.zaposlenikId) {
      const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
      if (!izracunajDozvoljeneKljuceve(pozicija).pisivo.has("projekti")) {
        await client.query("ROLLBACK");
        return res.status(403).json({ error: "Ovaj zadatak nije dodijeljen tebi." });
      }
    }
    const danas = new Date().toISOString().slice(0, 10);
    const rezultat = trenutno.map((p) => (p.id !== req.params.projektId ? p : {
      ...p,
      zadaci: (p.zadaci || []).map((z) => (z.id !== req.params.zadId ? z : {
        ...z, napomena, napomenaAutorId: napomena ? req.zaposlenikId : null, napomenaDatum: napomena ? danas : null,
      })),
    }));
    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('projekti', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(rezultat)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, projekti: rezultat });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod napomene zadatka:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// ---------- Ciljana izmjena upitiNabave (Upiti materijala u Nabavi) ----------
// Isti oblik kao /api/evidencija/patch (upsert po id-u + remove) — ponuda dobavljača u jednom
// upitu uređuje se često i u sitnim koracima (cijena, jedinica, dodatak, napomena po svakoj
// ponudi), pa obična PUT /api/data/upitiNabave sa cijelim popisom nosi isti rizik tihog
// prepisivanja tuđe/novije izmjene kao i evidencijaRada/projekti.
app.put("/api/upiti/patch", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { pisivo } = izracunajDozvoljeneKljuceve(pozicija);
  if (!pisivo.has("upitiNabave")) return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za mijenjanje upita nabave." });

  const upsert = Array.isArray(req.body.upsert) ? req.body.upsert : [];
  const remove = Array.isArray(req.body.remove) ? req.body.remove : [];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'upitiNabave' FOR UPDATE");
    const trenutno = r.rows[0]?.value || [];
    const removeSet = new Set(remove);
    const upsertMap = new Map(upsert.map((u) => [u.id, u]));
    const postojeciIds = new Set(trenutno.map((u) => u.id));
    const rezultat = trenutno
      .filter((u) => !removeSet.has(u.id))
      .map((u) => (upsertMap.has(u.id) ? upsertMap.get(u.id) : u));
    upsert.forEach((u) => { if (!postojeciIds.has(u.id)) rezultat.push(u); });

    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('upitiNabave', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(rezultat)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, upitiNabave: rezultat });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod izmjene upita nabave:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// ---------- Ciljana izmjena popisa dokumenata s brojem (otpremnice, CMR): upsert po id-u + remove ----------
// Isti oblik kao /api/upiti/patch. Cijeli popis poslan iz zastarjele kopije preglednika znao je tiho
// obrisati dokument koji je netko drugi upravo izdao — a pritom bi novi dobio ISTI broj (broj se
// računao iz zastarjelog popisa). Zato server primjenjuje izmjenu na trenutni zaključani popis, a
// novi dokument čiji je broj već zauzet dobiva sljedeći slobodan broj. prilagodiUpsert (neobavezno)
// dobiva poslane zapise i trenutni popis prije spajanja (radni nalozi: zadrziNoveOznakeNaloga).
// poredaj (neobavezno) dobiva popis nakon spajanja i tijelo zahtjeva te vraća popis u konačnom redoslijedu (programi rezanja: red čekanja).
const patchPoIdHandler = (kljuc, brojRegex, naziv, prilagodiUpsert = (upsert) => upsert, sirinaBroja = 0, poSpremanju = null, poredaj = null) => async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { pisivo } = izracunajDozvoljeneKljuceve(pozicija);
  if (!pisivo.has(kljuc)) return res.status(403).json({ error: `Vaša pozicija nema ovlaštenje za mijenjanje: ${naziv}.` });

  const poslano = Array.isArray(req.body.upsert) ? req.body.upsert : [];
  const remove = Array.isArray(req.body.remove) ? req.body.remove : [];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = $1 FOR UPDATE", [kljuc]);
    const trenutno = r.rows[0]?.value || [];
    const upsert = await prilagodiUpsert(poslano, trenutno, client);
    const removeSet = new Set(remove);
    const upsertMap = new Map(upsert.map((u) => [u.id, u]));
    const postojeciIds = new Set(trenutno.map((u) => u.id));
    const rezultat = trenutno
      .filter((u) => !removeSet.has(u.id))
      .map((u) => (upsertMap.has(u.id) ? upsertMap.get(u.id) : u));
    const promijenjeniBrojevi = [];
    upsert.forEach((u) => {
      if (postojeciIds.has(u.id)) return;
      const m = brojRegex.exec(u.broj || "");
      if (m && rezultat.some((o) => o.broj === u.broj)) {
        const brojevi = rezultat.filter((o) => o.broj && o.broj.startsWith(m[1]) && o.broj.endsWith(m[3])).map((o) => parseInt(o.broj.slice(m[1].length, o.broj.length - m[3].length), 10)).filter((n) => !isNaN(n));
        const novi = `${m[1]}${String(Math.max(...brojevi) + 1).padStart(sirinaBroja, "0")}${m[3]}`;
        promijenjeniBrojevi.push({ id: u.id, staro: u.broj, novo: novi });
        rezultat.push({ ...u, broj: novi });
      } else {
        rezultat.push(u);
      }
    });

    const konacno = poredaj ? poredaj(rezultat, req.body) : rezultat;
    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [kljuc, JSON.stringify(konacno)]
    );
    // poSpremanju (neobavezno) može vratiti dodatna polja za odgovor (npr. otpremnice: projekti s ažuriranim isporukama)
    const dodatak = poSpremanju ? await poSpremanju(client, konacno) : null;
    await client.query("COMMIT");
    res.json({ ok: true, [kljuc]: konacno, promijenjeniBrojevi, ...(dodatak && typeof dodatak === "object" ? dodatak : {}) });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    // Provjere u prilagodiUpsert (npr. Zaštita na radu) vraćaju razumljivu poruku umjesto opće greške poslužitelja.
    if (e?.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
    console.error(`Greška kod izmjene (${kljuc}):`, e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
};
// ---------- Otpremnice tipskih projekata (kupaonice po normativu): provjera i vezanje isporuka na poslužitelju ----------
// Stavka nove otpremnice nosi isporukaIds (komadi iz rasporeda isporuka projekta). Preglednik je znao raditi sa zastarjelom kopijom projekta
// (isporuke bez oznake "već u otpremnici"), pa je isti komad dospio na dvije otpremnice (RN 180-73: OTP-16-10 i OTP-23-10), a drugi zahtjev
// (oznaka na isporukama) prepisivao je cijeli popis isporuka. Zato poslužitelj na TRENUTNIM zaključanim podacima:
//  1) odbija (409) novu otpremnicu čiji je komad već na drugoj otpremnici, nije spreman za otpremu, čija količina nije jednaka broju
//     odabranih komada ili bi ukupno otpremljeno po tipu premašilo naručeno;
//  2) sam postavlja uOtpremniciId na isporuke (i skida ga kad se otpremnica briše) u istoj transakciji.
const { provjeriIzmjeneOtpremnica } = require("./otpremnice-izmjene");
const { noviZadatakProjekta } = require("./projekt-zadatak");
const greskaOtpremnice = (poruka) => Object.assign(new Error(poruka), { httpStatus: 409 });
const nazivTipaIsporuke = (projekt, i) => `${i.grupa === "stavkePod" ? "Pod" : "Stranica"} — ${(projekt[i.grupa] || []).find((s) => s.id === i.stavkaId)?.oznaka || "(bez oznake)"}`;
function provjeriIsporukeNoveOtpremnice(nova, projekt, ostale) {
  const isporuke = new Map((projekt.isporuke || []).map((i) => [i.id, i]));
  const brojeviOstalih = new Map(ostale.map((o) => [o.id, o.broj]));
  const zauzete = new Map(); // isporukaId -> broj otpremnice na kojoj već stoji
  ostale.forEach((o) => (o.stavke || []).forEach((st) => (st.isporukaIds || []).forEach((id) => { if (!zauzete.has(id)) zauzete.set(id, o.broj); })));
  const uNovoj = new Set();
  const novoPoTipu = new Map();
  for (const st of nova.stavke || []) {
    const ids = st.isporukaIds || [];
    if (ids.length === 0) continue;
    let zbroj = 0;
    for (const id of ids) {
      const i = isporuke.get(id);
      if (!i) throw greskaOtpremnice("Neki odabrani komad više ne postoji u rasporedu isporuka projekta.");
      const naziv = nazivTipaIsporuke(projekt, i);
      const zauzeta = zauzete.get(id) || (i.uOtpremniciId && brojeviOstalih.has(i.uOtpremniciId) ? brojeviOstalih.get(i.uOtpremniciId) : null);
      if (zauzeta) throw greskaOtpremnice(`Komad „${naziv}” već je na otpremnici ${zauzeta}.`);
      if (uNovoj.has(id)) throw greskaOtpremnice(`Komad „${naziv}” upisan je dvaput na istoj otpremnici.`);
      uNovoj.add(id);
      if (!i.isporuceno) throw greskaOtpremnice(`Komad „${naziv}” nije označen kao spreman za otpremu.`);
      if (i.zatvorenoBezOtpremnice) throw greskaOtpremnice(`Komad „${naziv}” je zatvoren bez otpremnice (vratite ga u rasporedu isporuka ako ipak ide na otpremnicu).`);
      const komada = Number(i.komada) || 0;
      zbroj += komada;
      const k = `${i.grupa}|${i.stavkaId}`;
      novoPoTipu.set(k, (novoPoTipu.get(k) || 0) + komada);
    }
    const kolicina = Number(st.kolicina) || 0;
    if (kolicina !== zbroj) throw greskaOtpremnice(`Količina (${kolicina}) stavke „${st.naziv || ""}” mora biti jednaka broju odabranih komada (${zbroj}).`);
  }
  // Zbroj količina na otpremnicama po tipu ne smije premašiti naručeno. Kupac zbraja otpremnice, pa se broje dokumenti (količine na otpremnicama),
  // a ne različiti komadi: komad upisan na dvije otpremnice troši naručenu količinu dvaput (zato je ranije dupliciranje vidljivo i u ovoj provjeri).
  const vecPoTipu = new Map(); // "grupa|stavkaId" -> { komada, dupli }
  const viden = new Set();
  ostale.forEach((o) => (o.stavke || []).forEach((st) => {
    const prva = (st.isporukaIds || []).map((id) => isporuke.get(id)).find(Boolean);
    if (!prva) return;
    const k = `${prva.grupa}|${prva.stavkaId}`;
    const r = vecPoTipu.get(k) || { komada: 0, dupli: 0 };
    r.komada += Number(st.kolicina) || 0;
    [...new Set(st.isporukaIds)].forEach((id) => { const i = isporuke.get(id); if (!i) return; if (viden.has(id)) r.dupli += Number(i.komada) || 0; viden.add(id); });
    vecPoTipu.set(k, r);
  }));
  for (const [k, komadaNova] of novoPoTipu) {
    const [grupa, stavkaId] = k.split("|");
    const tip = (projekt[grupa] || []).find((s) => s.id === stavkaId);
    const naruceno = Number(tip?.komada) || 0;
    if (!tip || naruceno <= 0) continue;
    const { komada: vec, dupli } = vecPoTipu.get(k) || { komada: 0, dupli: 0 };
    if (vec + komadaNova > naruceno) throw greskaOtpremnice(`Tip „${grupa === "stavkePod" ? "Pod" : "Stranica"} — ${tip.oznaka || "(bez oznake)"}”: naručeno ${naruceno}, na otpremnicama već ${vec}, s ovom otpremnicom bilo bi ${vec + komadaNova}. Kupac ne smije dobiti otpremnice čiji zbroj premašuje narudžbu.${dupli > 0 ? ` Od toga na dvije otpremnice: ${dupli} ${dupli === 1 ? "komad" : "komada"}.` : ""}`);
  }
}
// Nakon spremanja: isporuke u novim otpremnicama dobivaju uOtpremniciId; isporuke obrisanih otpremnica se oslobađaju. Vraća { projekti } za odgovor.
async function vezIsporukaNaOtpremnice(client, nove, obrisaniIds, sveOtpremnice) {
  const poIsporuci = new Map();
  nove.forEach((o) => (o.stavke || []).forEach((st) => (st.isporukaIds || []).forEach((id) => poIsporuci.set(id, o.id))));
  if (poIsporuci.size === 0 && obrisaniIds.size === 0) return null;
  // komad koji je (zbog starih dvostrukih upisa) i na nekoj preostaloj otpremnici ne oslobađa se brisanjem druge, nego se oznaka prebacuje na nju
  const preostale = new Map();
  sveOtpremnice.forEach((o) => (o.stavke || []).forEach((st) => (st.isporukaIds || []).forEach((id) => { if (!preostale.has(id)) preostale.set(id, o.id); })));
  const r = await client.query("SELECT value FROM app_data WHERE key = 'projekti' FOR UPDATE");
  const projekti = r.rows[0]?.value;
  if (!Array.isArray(projekti)) return null;
  let promijenjeno = false;
  const rezultat = projekti.map((p) => {
    if (!Array.isArray(p.isporuke)) return p;
    let tu = false;
    const isporuke = p.isporuke.map((i) => {
      if (poIsporuci.has(i.id)) { if (i.uOtpremniciId === poIsporuci.get(i.id)) return i; tu = true; return { ...i, uOtpremniciId: poIsporuci.get(i.id) }; }
      if (i.uOtpremniciId && obrisaniIds.has(i.uOtpremniciId)) { tu = true; return { ...i, uOtpremniciId: preostale.get(i.id) || null }; }
      return i;
    });
    if (!tu) return p;
    promijenjeno = true;
    return { ...p, isporuke };
  });
  if (!promijenjeno) return null;
  await client.query("UPDATE app_data SET value = $1, updated_at = now() WHERE key = 'projekti'", [JSON.stringify(rezultat)]);
  return { projekti: rezultat };
}
app.put("/api/otpremnice/patch", autentikacija, (req, res) => {
  const obrisaniIds = new Set(Array.isArray(req.body.remove) ? req.body.remove : []);
  let nove = []; // nove otpremnice (id još ne postoji u bazi) iz ovog zahtjeva
  return patchPoIdHandler("otpremnice", /^(OTP-\d{2}-\d{2}-)(\d+)(\/\d{2})$/, "otpremnica", async (upsert, trenutno, client) => {
    // Izdana otpremnica se mijenja samo dok nije fakturirana; po stavci narudžbe ne više od naručenog (otpremnice-izmjene.js).
    const rp = await client.query("SELECT value FROM app_data WHERE key = 'podlogeZaFakturu'");
    const rn = await client.query("SELECT value FROM app_data WHERE key = 'narudzbe'");
    provjeriIzmjeneOtpremnica({ upsert, trenutno, obrisaniIds, podloge: rp.rows[0]?.value || [], narudzbe: rn.rows[0]?.value || [] });
    const postojeci = new Set(trenutno.map((o) => o.id));
    nove = upsert.filter((o) => !postojeci.has(o.id) && o.vrsta !== "kooperant" && (o.stavke || []).some((st) => (st.isporukaIds || []).length > 0));
    if (nove.length > 0) {
      const r = await client.query("SELECT value FROM app_data WHERE key = 'projekti'");
      const projekti = r.rows[0]?.value || [];
      const vecProvjerene = []; // više novih otpremnica u istom zahtjevu ne smije dijeliti isti komad
      for (const o of nove) {
        const projekt = projekti.find((p) => p.id === o.projektId);
        if (!projekt) continue; // bez projekta nema s čim usporediti
        provjeriIsporukeNoveOtpremnice(o, projekt, [...trenutno.filter((x) => x.id !== o.id && !obrisaniIds.has(x.id)), ...vecProvjerene]);
        vecProvjerene.push(o);
      }
    }
    return upsert;
  }, 0, (client, rezultat) => vezIsporukaNaOtpremnice(client, nove, obrisaniIds, rezultat))(req, res);
});
app.put("/api/cmr/patch", autentikacija, patchPoIdHandler("cmr", /^(CMR-\d{2}-\d{2}-)(\d+)(\/\d{2})$/, "CMR-a"));
// Radni nalozi: oznaka "<šifra projekta>/<broj>" — novi nalog čija je oznaka već zauzeta dobiva
// sljedeći slobodan broj tog projekta.
// Materijali i rezervacije: isto ciljano spremanje po id-u (nema broja dokumenta, pa se regex nikad ne podudara).
app.put("/api/materijali/patch", autentikacija, patchPoIdHandler("materijali", /^(?!)$/, "materijala"));
// Transporti: TU-GGGG-NNN (upit) i TN-GGGG-NNN (narudžba); zauzet broj dobiva sljedeći slobodan.
app.put("/api/upitiTransporta/patch", autentikacija, patchPoIdHandler("upitiTransporta", /^(TU-\d{4}-)(\d+)()$/, "upita za transport", (upsert) => upsert, 3));
// Narudžbenice (materijal dobavljačima): isto kao otpremnice — izmjena po id-u na trenutnom zaključanom popisu, a broj
// (NAR-2026-017) koji je u međuvremenu zauzet dobiva sljedeći slobodan. Prije je cijeli popis stizao iz zastarjelog
// preglednika pa je nova narudžbenica prepisivala postojeću s istim brojem.
app.put("/api/narudzbenice/patch", autentikacija, patchPoIdHandler("narudzbenice", /^(NAR-\d{4}-)(\d+)()$/, "narudžbenica", (upsert) => upsert, 3));
app.put("/api/narudzbeTransporta/patch", autentikacija, patchPoIdHandler("narudzbeTransporta", /^(TN-\d{4}-)(\d+)()$/, "narudžbi za transport", (upsert) => upsert, 3));
app.put("/api/rezervacije/patch", autentikacija, patchPoIdHandler("rezervacije", /^(?!)$/, "rezervacija"));
// Izdatnice (IZD-2026-021): izmjena po id-u na trenutnom zaključanom popisu, a broj koji je u međuvremenu zauzet dobiva sljedeći slobodan.
// Cijeli popis iz zastarjelog preglednika inače je brisao izdatnice koje su nastale nakon što je stranica učitana (npr. automatske izdatnice
// pri zaprimanju namjenskog materijala ili one koje je netko drugi upravo izdao).
const BROJ_IZDATNICE = /^(IZD-\d{4}-)(\d+)()$/;
app.put("/api/izdatnice/patch", autentikacija, patchPoIdHandler("izdatnice", BROJ_IZDATNICE, "izdatnica", (upsert) => upsert, 3));
// Stari preglednik (cijeli popis): poslani zapisi + oni s poslužitelja kojih u poslanom nema; nova izdatnica sa zauzetim brojem dobiva sljedeći slobodan.
function spojiStarePopiseIzdatnica(poslano, naPosluzitelju) {
  const poslaniIds = new Set(poslano.map((x) => x?.id));
  const postojeciIds = new Set(naPosluzitelju.map((x) => x.id));
  const rezultat = [...poslano.filter((x) => x && postojeciIds.has(x.id)), ...naPosluzitelju.filter((x) => !poslaniIds.has(x.id))];
  for (const nova of poslano.filter((x) => x && !postojeciIds.has(x.id))) {
    const m = BROJ_IZDATNICE.exec(nova.broj || "");
    if (m && rezultat.some((o) => o.broj === nova.broj)) {
      const brojevi = rezultat.map((o) => BROJ_IZDATNICE.exec(o.broj || "")).filter((x) => x && x[1] === m[1]).map((x) => parseInt(x[2], 10));
      rezultat.push({ ...nova, broj: `${m[1]}${String(Math.max(...brojevi) + 1).padStart(3, "0")}` });
    } else rezultat.push(nova);
  }
  return rezultat;
}
// Programi rezanja (Plan rezanja → lasera): izmjena po id-u na trenutnom zaključanom popisu. Cijeli popis iz zastarjelog preglednika (netko je dodao
// program dok je kartica bila otvorena odavno) vraćao je programe na staro stanje: 10.11.2026. program 180-74-90x90 vraćen je na "Pauzirano", pa se
// oko 2 h 15 min rezanja nije zabilježilo. Redoslijed popisa je red čekanja, pa preglednik uz izmjene šalje i redoslijed (id-eve) — samo kad ga je
// promijenio (pomak gore/dolje, nastavak umetnut iza podijeljenog programa). Redoslijed se primjenjuje samo na programe koje preglednik poznaje, na
// mjestima koja već zauzimaju; programi koje je netko drugi u međuvremenu dodao ostaju gdje jesu.
const poredajProgrameRezanja = (popis, tijelo) => {
  const ids = Array.isArray(tijelo?.redoslijed) ? tijelo.redoslijed.filter((x) => typeof x === "string").slice(0, 5000) : [];
  if (ids.length < 2) return popis;
  const mjesto = new Map();
  ids.forEach((id, i) => { if (!mjesto.has(id)) mjesto.set(id, i); });
  const zauzeta = [];
  popis.forEach((p, i) => { if (mjesto.has(p.id)) zauzeta.push(i); });
  const poredani = zauzeta.map((i) => popis[i]).sort((a, b) => mjesto.get(a.id) - mjesto.get(b.id));
  const rezultat = [...popis];
  zauzeta.forEach((m, k) => { rezultat[m] = poredani[k]; });
  return rezultat;
};
app.put("/api/programiRezanja/patch", autentikacija, patchPoIdHandler("programiRezanja", /^(?!)$/, "programa rezanja", (upsert) => upsert, 0, null, poredajProgrameRezanja));
// Matična knjiga: matični broj (od 3700, uzlazno) dodjeljuje isključivo poslužitelj, pod zaključanim popisom —
// preglednik sa zastarjelim popisom inače bi dvaput dobio isti broj. Broj postojećeg zapisa se ne može promijeniti.
const POCETNI_MATICNI_BROJ = 3700;
// Iznimka: materijal evidentiran prije matične knjige može ući s ranije dodijeljenim brojem (izvor "ranije",
// rucniBroj) — prihvaća se samo ako broj nije zauzet (inače dobiva sljedeći automatski) i ne pomiče slijed.
const dodijeliMaticneBrojeve = (poslano, trenutno) => {
  const postojeci = new Map(trenutno.map((z) => [z.id, z]));
  const zauzeti = new Set(trenutno.map((z) => Number(z.broj)).filter(Boolean));
  let iduci = Math.max(POCETNI_MATICNI_BROJ - 1, ...trenutno.filter((z) => z.izvor !== "ranije").map((z) => Number(z.broj) || 0)) + 1;
  return poslano.map((z) => {
    if (postojeci.has(z.id)) return { ...z, broj: postojeci.get(z.id).broj };
    const rucni = z.izvor === "ranije" ? Math.floor(Number(z.rucniBroj)) : NaN;
    if (rucni > 0 && !zauzeti.has(rucni)) {
      zauzeti.add(rucni);
      const { rucniBroj, ...ostalo } = z;
      return { ...ostalo, broj: rucni };
    }
    while (zauzeti.has(iduci)) iduci++;
    zauzeti.add(iduci);
    const { rucniBroj, ...ostalo } = z;
    return { ...ostalo, broj: iduci++ };
  });
};
app.put("/api/maticnaKnjiga/patch", autentikacija, patchPoIdHandler("maticnaKnjiga", /^(?!)$/, "matične knjige", dodijeliMaticneBrojeve));
app.put("/api/radniNalozi/patch", autentikacija, patchPoIdHandler("radniNalozi", /^(.*\/)(\d+)()$/, "radnih naloga",
  async (poslano, trenutno, client) => uskladiUtrosenoSati(zadrziUvozniPlan(zadrziNoveOznakeNaloga(poslano, trenutno), trenutno), await ucitajSatiPoNalogu(client))));
// Sati po nalozima (dnevni unos u Planu proizvodnje i Sati po nalozima, uvoz iz Excela): izmjena po id-u, pa
// zastarjela kopija u pregledniku više ne briše tuđe zapise; nakon spremanja se preračuna utrošeno na nalozima.
app.put("/api/satiPoNalogu/patch", autentikacija, patchPoIdHandler("satiPoNalogu", /^(?!)$/, "sati po nalozima", (upsert) => upsert, 0, uskladiNalogeSaSatima));
// Ponude (PON-2026-025) i ponude za lasersko rezanje (LAS-2026-003): izmjena po id-u na trenutnom popisu, pa kartica
// otvorena prije tuđe izmjene više ne vraća tuđe ponude na staro; nova ponuda čiji je broj u međuvremenu zauzet
// dobiva sljedeći slobodan broj.
app.put("/api/ponude/patch", autentikacija, patchPoIdHandler("ponude", /^(PON-\d{4}-)(\d+)()$/, "ponuda", (upsert) => upsert, 3));
app.put("/api/ponudeLasera/patch", autentikacija, patchPoIdHandler("ponudeLasera", /^(LAS-\d{4}-)(\d+)()$/, "ponuda za laser", (upsert) => upsert, 3));
// Narudžbe kupaca i podloge za fakturu: izmjena po id-u na trenutnom zaključanom popisu. Cijeli popis iz preglednika otvorenog odavno
// inače je tiho brisao narudžbu ili podlogu koju je netko drugi u međuvremenu unio. Broj narudžbe prepisuje se s narudžbe kupca (poslužitelj
// ga ne mijenja); broj podloge PDR-<šifra projekta>/N koji je u međuvremenu zauzet dobiva sljedeći slobodan.
app.put("/api/narudzbe/patch", autentikacija, patchPoIdHandler("narudzbe", /^(?!)$/, "narudžbi kupaca"));
// Stavke otpremnice koje podloga obuhvaća: "sve" (podloga bez stavkeOtpremnica za tu otpremnicu) ili skup indeksa; null = otpremnica nije u podlozi.
const stavkePodloge = (podloga, otpremnicaId) => {
  if (!(podloga?.otpremniceIds || []).includes(otpremnicaId)) return null;
  const odabrane = podloga.stavkeOtpremnica?.[otpremnicaId];
  return Array.isArray(odabrane) ? new Set(odabrane) : "sve";
};
// Nova podloga ne smije obuhvatiti stavku otpremnice koja je već u drugoj podlozi: dva otvorena prozora inače bi istu stavku fakturirala dvaput.
// Vraća prvo preklapanje { podloga, otpremnicaId } ili null. Provjeravaju se samo NOVE podloge (postojeće iz razdoblja prije provjere se ne diraju).
function preklapanjePodloga(nove, postojece) {
  const vec = [...postojece];
  for (const nova of nove) {
    for (const otpremnicaId of nova.otpremniceIds || []) {
      const moje = stavkePodloge(nova, otpremnicaId);
      for (const druga of vec) {
        const tude = stavkePodloge(druga, otpremnicaId);
        if (!moje || !tude) continue;
        if (moje === "sve" || tude === "sve" || [...moje].some((i) => tude.has(i))) return { podloga: druga, otpremnicaId };
      }
    }
    vec.push(nova);
  }
  return null;
}
app.put("/api/podlogeZaFakturu/patch", autentikacija, (req, res) => {
  const obrisani = new Set(Array.isArray(req.body.remove) ? req.body.remove : []);
  return patchPoIdHandler("podlogeZaFakturu", /^(PDR-.+\/)(\d+)()$/, "podloga za fakturu", async (upsert, trenutno, client) => {
    const postojeciIds = new Set(trenutno.map((p) => p.id));
    const preklapanje = preklapanjePodloga(upsert.filter((p) => !postojeciIds.has(p.id)), trenutno.filter((p) => !obrisani.has(p.id)));
    if (preklapanje) {
      const otpremnice = (await client.query("SELECT value FROM app_data WHERE key = 'otpremnice'")).rows[0]?.value || [];
      const brojOtp = otpremnice.find((o) => o.id === preklapanje.otpremnicaId)?.broj || "";
      throw Object.assign(new Error(`Otpremnica ${brojOtp || "s ovog projekta"} već je (barem djelomično) obračunata u podlozi ${preklapanje.podloga.broj || "(bez broja)"} — vjerojatno ju je netko upravo izradio. Podloga nije spremljena; provjerite popis podloga pa izradite novu samo za ono što je ostalo.`), { httpStatus: 409 });
    }
    return upsert;
  })(req, res);
});
// Kapaciteti strojeva po danu, katalog profila i dodaci na plaću: izmjena po id-u na trenutnom zaključanom popisu (prije cijeli popis iz
// preglednika, pa je stari prozor tiho vraćao tuđe izmjene). Kapacitet je jedan po stroju i danu, a dodatak na plaću jedan po zaposleniku i
// mjesecu: novi zapis za par koji je u međuvremenu upisao netko drugi (drugi prozor) spaja se s tim zapisom (zadržava njegov id), umjesto da
// nastane dvostruki. spoji(postojeci, novi) određuje koja polja novog zapisa prevladavaju.
const jedanZapisPoKljucu = (kljucZapisa, uklonjeni, spoji) => (poslano, trenutno) => {
  const ids = new Set(trenutno.map((z) => z.id));
  const poKljucu = new Map(trenutno.filter((z) => !uklonjeni.has(z.id)).map((z) => [kljucZapisa(z), z]));
  return poslano.map((z) => {
    if (!z || typeof z !== "object" || ids.has(z.id)) return z;
    const isti = poKljucu.get(kljucZapisa(z));
    return isti ? { ...spoji(isti, z), id: isti.id } : z;
  });
};
const uklonjeniIzZahtjeva = (req) => new Set(Array.isArray(req.body?.remove) ? req.body.remove : []);
app.put("/api/kapacitetiDana/patch", autentikacija, (req, res) =>
  patchPoIdHandler("kapacitetiDana", /^(?!)$/, "kapaciteta strojeva",
    jedanZapisPoKljucu((k) => `${k.stroj}|${k.datum}`, uklonjeniIzZahtjeva(req), (_postojeci, novi) => novi))(req, res));
app.put("/api/katalogProfila/patch", autentikacija, patchPoIdHandler("katalogProfila", /^(?!)$/, "kataloga profila"));
// Obavijest o radnom vremenu (Proizvodnja): poslužitelj provjerava zapis (subota, razdoblje, obvezni radnici) i bilježi tko ga je izradio — obavijesti-radnog-vremena.js.
app.put("/api/obavijestiRadnogVremena/patch", autentikacija, (req, res) =>
  patchPoIdHandler("obavijestiRadnogVremena", /^(?!)$/, "obavijesti o radnom vremenu", require("./obavijesti-radnog-vremena").prilagodiObavijesti(req.zaposlenikId))(req, res));
// Dodatak na plaću iz prozora koji zapis nije vidio nosi zadane nule za polja koja nije dirao — one ne smiju pobrisati tuđe upisane iznose.
const prazanDodatak = (v) => v === undefined || v === null || v === "" || v === 0 || v === "0";
app.put("/api/doplaciPlaca/patch", autentikacija, (req, res) =>
  patchPoIdHandler("doplaciPlaca", /^(?!)$/, "dodataka na plaću",
    jedanZapisPoKljucu((d) => `${d.zaposlenikId}|${d.mjesec}`, uklonjeniIzZahtjeva(req),
      (postojeci, novi) => ({ ...postojeci, ...Object.fromEntries(Object.entries(novi).filter(([, v]) => !prazanDodatak(v))) })))(req, res));

// Godišnji odmor je objekt { godine: { [godina]: { osnovniDani, evidencijaOd, …, zaposlenici: { [zaposlenikId]: {…} } } } }. Preglednik šalje
// samo promjene (put + vrijednost; null = brisanje), a poslužitelj ih upisuje u TRENUTNO stanje — zamjena upisana u Obračunu plaća i pravo na
// dane upisano u Godišnjem odmoru više ne brišu jedna drugu. Dopuštene putanje: [polje] (osim "godine"), ["godine", g, polje] (osim
// "zaposlenici") i ["godine", g, "zaposlenici", zaposlenikId].
const ZABRANJENI_KLJUCEVI = new Set(["__proto__", "constructor", "prototype"]);
function primijeniPromjeneGodisnjeg(trenutno, promjene) {
  if (!Array.isArray(promjene) || promjene.length > 5000) return { greska: "Neispravan popis promjena." };
  const rezultat = trenutno && typeof trenutno === "object" && !Array.isArray(trenutno) ? JSON.parse(JSON.stringify(trenutno)) : {};
  for (const p of promjene) {
    const put = p?.put;
    const valjan = Array.isArray(put) && put.every((d) => typeof d === "string" && d && d.length <= 100 && !ZABRANJENI_KLJUCEVI.has(d))
      && ((put.length === 1 && put[0] !== "godine")
        || (put.length === 3 && put[0] === "godine" && put[2] !== "zaposlenici")
        || (put.length === 4 && put[0] === "godine" && put[2] === "zaposlenici"));
    if (!valjan) return { greska: "Neispravna promjena godišnjeg odmora." };
    let cilj = rezultat;
    for (const dio of put.slice(0, -1)) {
      if (!cilj[dio] || typeof cilj[dio] !== "object" || Array.isArray(cilj[dio])) cilj[dio] = {};
      cilj = cilj[dio];
    }
    const zadnji = put[put.length - 1];
    if (p.vrijednost === null || p.vrijednost === undefined) delete cilj[zadnji];
    else cilj[zadnji] = p.vrijednost;
  }
  return { vrijednost: rezultat };
}
app.put("/api/godisnjiOdmor/patch", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { pisivo } = izracunajDozvoljeneKljuceve(pozicija);
  if (!pisivo.has("godisnjiOdmor")) return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za mijenjanje godišnjeg odmora." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'godisnjiOdmor' FOR UPDATE");
    const { greska, vrijednost } = primijeniPromjeneGodisnjeg(r.rows[0]?.value, req.body?.promjene);
    if (greska) { await client.query("ROLLBACK"); return res.status(400).json({ error: greska }); }
    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('godisnjiOdmor', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(vrijednost)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, godisnjiOdmor: vrijednost });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod spremanja godišnjeg odmora:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// ---------- Ciljana izmjena projekata (upsert po id-u + remove) ----------
// Isti oblik kao /api/evidencija/patch i /api/upiti/patch — dodavanje/uređivanje/brisanje CIJELOG
// projekta (kreiranje, uređivanje osnovnih podataka, ručno sortiranje, brisanje). Nadopunjuje
// /api/projekti/:id/patch (koji mijenja SAMO navedena polja jednog projekta, za česte sitne
// izmjene poput unosa dimenzija materijala) — ova ruta služi za operacije koje mijenjaju CIJELE
// zapise ili više projekata odjednom. Bez ovoga, ti pozivi su i dalje slali cijeli popis projekata
// prema zastarjeloj lokalnoj kopiji preglednika, pa je paralelna izmjena (npr. s kioska ili druge
// kartice) znala tiho nestati — točno ono što se dogodilo projektu RN 170-314.
app.put("/api/projekti/patch", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { pisivo } = izracunajDozvoljeneKljuceve(pozicija);
  if (!pisivo.has("projekti")) return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za mijenjanje projekata." });
  const pecat = await pecatSpremno(req.zaposlenikId); // prije zaključavanja (vidi /api/projekti/:id/patch)

  const upsert = Array.isArray(req.body.upsert) ? req.body.upsert : [];
  const remove = Array.isArray(req.body.remove) ? req.body.remove : [];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'projekti' FOR UPDATE");
    const trenutno = r.rows[0]?.value || [];
    const removeSet = new Set(remove);
    const upsertMap = new Map(upsert.map((p) => [p.id, p]));
    const postojeciIds = new Set(trenutno.map((p) => p.id));
    const rezultat = trenutno
      .filter((p) => !removeSet.has(p.id))
      .map((p) => (upsertMap.has(p.id) ? zadrziSpremno(p, zadrziPlanskeDatume(p, upsertMap.get(p.id)), pecat) : p));
    upsert.forEach((p) => { if (!postojeciIds.has(p.id)) rezultat.push(zadrziSpremno(null, p, pecat)); });

    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('projekti', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(rezultat)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, projekti: rezultat });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod izmjene projekata:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// ---------- podaci (sve zaštićeno loginom) ----------
// Vraća SVE ključeve odjednom — koristi se pri pokretanju aplikacije. Ključevi izvan
// zaposlenikovih dopuštenih kartica vraćaju se kao prazan placeholder (a ne izostavljeni)
// da frontend ne padne na db.<kljuc>.find/.filter — vidi izracunajDozvoljeneKljuceve().
app.get("/api/data", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { citljivo, pisivo } = izracunajDozvoljeneKljuceve(pozicija);

  const r = await pool.query("SELECT key, value FROM app_data");
  const stvarno = {};
  r.rows.forEach((row) => { stvarno[row.key] = row.value; });
  // Otvorena prijava (token vrijedi do 12 h; token stanice provjerava se već u autentikacija) prestaje čim zaposleniku isključe prijavu ili ga deaktiviraju, najkasnije pri sljedećem učitavanju podataka.
  if (!smijeUAplikaciju((stvarno.zaposlenici || []).find((z) => z.id === req.zaposlenikId))) return res.status(401).json({ error: "Prijava u aplikaciju nije omogućena za ovaj račun." });

  const rezultat = {};
  DOZVOLJENI_KLJUCEVI.forEach((key) => {
    rezultat[key] = citljivo.has(key) ? (stvarno[key] ?? (OBJEKT_KLJUCEVI.has(key) ? {} : [])) : (OBJEKT_KLJUCEVI.has(key) ? {} : []);
  });
  rezultat.slobodniZadaci = filtrirajSlobodneZadatke(rezultat.slobodniZadaci, pozicija, req.zaposlenikId);
  rezultat.prijedlozi = filtrirajPrijedloge(rezultat.prijedlozi, pozicija, req.zaposlenikId);
  rezultat.zaposlenici = zaposleniciZaKlijenta(rezultat.zaposlenici, pisivo.has("zaposlenici"), smijeObracun(pozicija));
  // Trošak projekata iz ovjerenih ulaznih računa (ulazni-racuni.js) — vide ga oni koji vide narudžbenice.
  rezultat.troskoviRacuna = citljivo.has("narudzbenice") ? await ulazniRacuni.troskoviZaPodatke() : [];
  res.json(rezultat);
});

app.get("/api/data/:key", autentikacija, async (req, res) => {
  const key = req.params.key;
  if (!DOZVOLJENI_KLJUCEVI.includes(key)) return res.status(400).json({ error: "Nepoznat ključ." });
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { citljivo, pisivo } = izracunajDozvoljeneKljuceve(pozicija);
  if (!citljivo.has(key)) return res.status(403).json({ error: "Vaša pozicija nema pristup ovim podacima." });
  const vrijednost = await ucitajKljuc(key);
  res.json(key === "slobodniZadaci" ? filtrirajSlobodneZadatke(vrijednost, pozicija, req.zaposlenikId)
    : key === "prijedlozi" ? filtrirajPrijedloge(vrijednost, pozicija, req.zaposlenikId)
    : key === "zaposlenici" ? zaposleniciZaKlijenta(vrijednost, pisivo.has("zaposlenici"), smijeObracun(pozicija))
    : vrijednost);
});

// ---------- Normativ kupaonica po projektu ----------
// Ključ "normativi" = { naziv, grupe: [pod, komplet], poProjektima: { [projektId]: { naziv, grupe } } }. Zadani normativ (naziv, grupe) vrijedi za projekte
// koji nemaju vlastiti zapis u poProjektima; projekt s vlastitim zapisom koristi njega. Promjena zadanog normativa NIKAD ne mijenja postojeće projekte:
// prije promjene svaki projekt po normativu koji još nema vlastiti normativ "zamrzava" se na dosadašnjim vrijednostima (ista transakcija).
// To vrijedi i za stare preglednike koji cijeli normativ spremaju običnim PUT /api/data/normativi (poProjektima im ne treba, ostaje u bazi).
// Cjenik rada za ponude za laser: samo poznata polja, brojevi ≥ 0, dodatak najviše 100 %.
const POLJA_CJENIKA_LASERA = ["plocastiEurH", "pripremaPlocastiEurH", "cijevniEurH", "pripremaCijevniEurH", "savijanjeEurH", "dodatakPct"];
function provjeriCjenikLasera(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return "Neispravan cjenik.";
  for (const k of Object.keys(c)) if (!POLJA_CJENIKA_LASERA.includes(k)) return `Nepoznato polje cjenika: ${k}.`;
  for (const k of POLJA_CJENIKA_LASERA) {
    if (c[k] === undefined) continue;
    const v = c[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return "Satnice i dodatak moraju biti brojevi veći ili jednaki 0.";
  }
  if (c.dodatakPct !== undefined && c.dodatakPct > 100) return "Dodatak može biti najviše 100 %.";
  return null;
}

// Parametri lasera: { plocasti: { redovi, pripremaMinPoPloci, plocaDuzinaMM, plocaSirinaMM }, cijevni: { redovi, pripremaMinPoSipki, duljinaSipkeMM } };
// redak = { grupa (tekst), debljinaMM, brzinaMmS, probijanjeS } — brojevi ≥ 0, najviše 300 redaka po laseru, samo poznata polja.
const POLJA_PARAMETARA_LASERA = { plocasti: ["redovi", "pripremaMinPoPloci", "plocaDuzinaMM", "plocaSirinaMM"], cijevni: ["redovi", "pripremaMinPoSipki", "duljinaSipkeMM"] };
const POLJA_RETKA_LASERA = ["grupa", "debljinaMM", "brzinaMmS", "probijanjeS"];
function provjeriParametreLasera(p) {
  const jeObjekt = (o) => o && typeof o === "object" && !Array.isArray(o);
  const jeBroj = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
  if (!jeObjekt(p)) return "Neispravni parametri lasera.";
  for (const k of Object.keys(p)) if (!Object.prototype.hasOwnProperty.call(POLJA_PARAMETARA_LASERA, k)) return `Nepoznat laser: ${k}.`;
  for (const [laser, polja] of Object.entries(POLJA_PARAMETARA_LASERA)) {
    const l = p[laser];
    if (l === undefined) continue;
    if (!jeObjekt(l)) return "Neispravni parametri lasera.";
    for (const k of Object.keys(l)) if (!polja.includes(k)) return `Nepoznato polje parametara lasera: ${k}.`;
    for (const k of polja) if (k !== "redovi" && l[k] !== undefined && !jeBroj(l[k])) return "Priprema i dimenzije moraju biti brojevi veći ili jednaki 0.";
    if (l.redovi === undefined) continue;
    if (!Array.isArray(l.redovi) || l.redovi.length > 300) return "Tablica parametara lasera nije ispravna (najviše 300 redaka).";
    for (const r of l.redovi) {
      if (!jeObjekt(r)) return "Neispravan redak parametara lasera.";
      for (const k of Object.keys(r)) if (!POLJA_RETKA_LASERA.includes(k)) return `Nepoznato polje retka: ${k}.`;
      if (typeof r.grupa !== "string" || r.grupa.length > 80) return "Grupa kvalitete mora biti tekst (najviše 80 znakova).";
      for (const k of ["debljinaMM", "brzinaMmS", "probijanjeS"]) if (!jeBroj(r[k])) return "Debljina, brzina i probijanje moraju biti brojevi veći ili jednaki 0.";
    }
  }
  return null;
}

function provjeriNormativ(n) {
  if (!n || typeof n !== "object" || !Array.isArray(n.grupe) || n.grupe.length === 0) return "Neispravan normativ.";
  for (const g of n.grupe) {
    if (!g || typeof g !== "object" || !["pod", "komplet"].includes(g.kljuc)) return "Neispravna grupa normativa.";
    const cijena = Number(g.cijenaKg), ucinak = Number(g.ucinakKgH);
    if (!Number.isFinite(cijena) || cijena < 0) return `Neispravna cijena za „${g.naziv || g.kljuc}”.`;
    if (!Number.isFinite(ucinak) || ucinak < 0) return `Neispravan učinak za „${g.naziv || g.kljuc}”.`;
    const zbroj = Object.values(g.raspodjela || {}).reduce((s, v) => s + (Number(v) || 0), 0);
    if (Math.abs(zbroj - 100) > 0.01) return `Raspodjela sati za „${g.naziv || g.kljuc}” ne daje 100% (${zbroj.toFixed(1)}%).`;
  }
  return null;
}
function primijeniNormativ(stari, projekti, { projektId, normativ, zadano } = {}) {
  const klon = (v) => JSON.parse(JSON.stringify(v));
  const baza = stari && typeof stari === "object" && !Array.isArray(stari) ? stari : {};
  const poProjektima = { ...(baza.poProjektima || {}) };
  const dosadasnji = { naziv: baza.naziv || "", grupe: Array.isArray(baza.grupe) ? baza.grupe : [] };
  let rezultat = { ...baza };
  if (zadano) {
    (projekti || []).filter((p) => p?.koristiNormativ && p.id && !poProjektima[p.id]).forEach((p) => { poProjektima[p.id] = klon(dosadasnji); });
    rezultat = { ...rezultat, naziv: zadano.naziv ?? dosadasnji.naziv, grupe: klon(zadano.grupe) };
  }
  if (projektId && normativ) poProjektima[projektId] = { naziv: normativ.naziv ?? dosadasnji.naziv, grupe: klon(normativ.grupe) };
  return { ...rezultat, poProjektima };
}
async function spremiNormativTransakcija(client, zahtjev) {
  const r = await client.query("SELECT value FROM app_data WHERE key = 'normativi' FOR UPDATE");
  const projekti = (await client.query("SELECT value FROM app_data WHERE key = 'projekti'")).rows[0]?.value || [];
  const novi = primijeniNormativ(r.rows[0]?.value, projekti, zahtjev);
  await client.query(
    `INSERT INTO app_data (key, value, updated_at) VALUES ('normativi', $1, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(novi)]
  );
  return novi;
}
// body: { projektId, normativ } — vlastiti normativ jednog projekta; neobavezno zadano — novi zadani normativ za nove projekte (ostali projekti se zamrzavaju).
app.put("/api/normativi/patch", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const { pisivo } = izracunajDozvoljeneKljuceve(pozicija);
  if (!pisivo.has("normativi")) return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za mijenjanje normativa." });
  const { projektId, normativ, zadano } = req.body || {};
  if (!projektId && !zadano) return res.status(400).json({ error: "Nije naveden projekt ni zadani normativ." });
  for (const n of [projektId ? normativ : null, zadano]) { if (n) { const greska = provjeriNormativ(n); if (greska) return res.status(400).json({ error: greska }); } }
  if (projektId && !normativ) return res.status(400).json({ error: "Nedostaje normativ projekta." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (projektId) {
      const projekti = (await client.query("SELECT value FROM app_data WHERE key = 'projekti'")).rows[0]?.value || [];
      if (!projekti.some((p) => p.id === projektId)) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Projekt nije pronađen." }); }
    }
    const novi = await spremiNormativTransakcija(client, { projektId, normativ, zadano });
    await client.query("COMMIT");
    res.json({ ok: true, normativi: novi });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod spremanja normativa:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

app.put("/api/data/:key", autentikacija, async (req, res, next) => {
  if (!DOZVOLJENI_KLJUCEVI.includes(req.params.key)) return res.status(400).json({ error: "Nepoznat ključ." });
  if (SAMO_CILJANO.has(req.params.key)) return res.status(400).json({ error: "Ovaj popis se sprema ciljano (PUT /api/<ključ>/patch), ne cijeli." });
  next();
}, autorizacijaPisanja, async (req, res) => {
  if (req.params.key === "radniNalozi") {
    if (!Array.isArray(req.body)) return res.status(400).json({ error: "Neispravan popis radnih naloga." });
    try {
      await spremiRadneNaloge(req.body);
    } catch (e) {
      console.error("Greška kod spremanja radnih naloga:", e);
      return res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
    return res.json({ ok: true });
  }
  // Stari preglednik sprema cijeli normativ: to je promjena zadanog normativa — postojeći projekti se zamrzavaju, a poProjektima ostaje (vidi gore).
  if (req.params.key === "normativi") {
    const greska = provjeriNormativ(req.body);
    if (greska) return res.status(400).json({ error: greska });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await spremiNormativTransakcija(client, { zadano: { naziv: req.body.naziv, grupe: req.body.grupe } });
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("Greška kod spremanja normativa:", e);
      return res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    } finally {
      client.release();
    }
    return res.json({ ok: true });
  }
  if (req.params.key === "cjenikLasera") {
    const greska = provjeriCjenikLasera(req.body);
    if (greska) return res.status(400).json({ error: greska });
  }
  if (req.params.key === "parametriLasera") {
    const greska = provjeriParametreLasera(req.body);
    if (greska) return res.status(400).json({ error: greska });
  }
  // Ponude, narudžbe kupaca, podloge, kapaciteti, katalog i dodaci na plaću iz preglednika sa starom verzijom aplikacije (cijeli popis): zapisi koji su na poslužitelju,
  // a nema ih u poslanom popisu, ostaju — nova verzija briše samo izričito, preko /api/<ključ>/patch (remove).
  if (["ponude", "ponudeLasera", "narudzbe", "podlogeZaFakturu", "kapacitetiDana", "katalogProfila", "doplaciPlaca"].includes(req.params.key)) {
    if (!Array.isArray(req.body)) return res.status(400).json({ error: "Neispravan popis." });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query("SELECT value FROM app_data WHERE key = $1 FOR UPDATE", [req.params.key]);
      const poslaniIds = new Set(req.body.map((p) => p?.id));
      const rezultat = [...req.body, ...(r.rows[0]?.value || []).filter((p) => !poslaniIds.has(p.id))];
      await client.query(
        `INSERT INTO app_data (key, value, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [req.params.key, JSON.stringify(rezultat)]
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      console.error(`Greška kod spremanja (${req.params.key}):`, e);
      return res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    } finally {
      client.release();
    }
    return res.json({ ok: true });
  }
  // Izdatnice iz preglednika sa starom verzijom aplikacije (cijeli popis): izdatnice koje su na poslužitelju, a nema ih u poslanom popisu,
  // ostaju (npr. automatske izdatnice pri zaprimanju namjenskog materijala); nova izdatnica s brojem koji je u međuvremenu zauzet dobiva
  // sljedeći slobodan. Nova verzija sprema samo izmjene preko /api/izdatnice/patch.
  if (req.params.key === "izdatnice") {
    if (!Array.isArray(req.body)) return res.status(400).json({ error: "Neispravan popis izdatnica." });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query("SELECT value FROM app_data WHERE key = 'izdatnice' FOR UPDATE");
      const naPosluzitelju = r.rows[0]?.value || [];
      const rezultat = spojiStarePopiseIzdatnica(req.body, naPosluzitelju);
      await client.query(
        `INSERT INTO app_data (key, value, updated_at) VALUES ('izdatnice', $1, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify(rezultat)]
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("Greška kod spremanja izdatnica:", e);
      return res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    } finally {
      client.release();
    }
    return res.json({ ok: true });
  }
  // Preglednik sa starom verzijom aplikacije šalje cijeli popis sati kakav je zapamtio — uvezeni zapisi
  // (izvor "uvoz") kojih u njemu nema ostaju; utrošeno na nalozima se preračuna.
  if (req.params.key === "satiPoNalogu") {
    if (!Array.isArray(req.body)) return res.status(400).json({ error: "Neispravan popis sati." });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query("SELECT value FROM app_data WHERE key = 'satiPoNalogu' FOR UPDATE");
      const poslaniIds = new Set(req.body.map((z) => z?.id));
      const rezultat = [...req.body, ...(r.rows[0]?.value || []).filter((z) => z.izvor === "uvoz" && !poslaniIds.has(z.id))];
      await client.query(
        `INSERT INTO app_data (key, value, updated_at) VALUES ('satiPoNalogu', $1, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify(rezultat)]
      );
      await uskladiNalogeSaSatima(client, rezultat);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("Greška kod spremanja sati po nalozima:", e);
      return res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    } finally {
      client.release();
    }
    return res.json({ ok: true });
  }
  // Oznaka "prijavaUAplikaciju" mijenja se samo preko PUT /api/zaposlenici/prijava (sa zaštitom od zaključavanja). Preglednik koji je
  // otvoren odavno šalje cijeli popis bez te oznake (ili sa starom), pa se ovdje za postojeće zaposlenike zadržava ona u bazi, a novi
  // zaposlenik počinje bez prava prijave dok ga administrator ne označi.
  if (req.params.key === "zaposlenici") {
    if (!Array.isArray(req.body)) return res.status(400).json({ error: "Neispravan popis zaposlenika." });
    // Podatke o plaći (bodovi i sl.) smije mijenjati samo tko smije mijenjati karticu Obračun plaća; za ostale ostaje vrijednost iz baze.
    const smijePlace = smijeObracun(await ucitajPozicijuZaposlenika(req.zaposlenikId), true);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query("SELECT value FROM app_data WHERE key = 'zaposlenici' FOR UPDATE");
      const stari = new Map((r.rows[0]?.value || []).map((z) => [z.id, z]));
      const rezultat = req.body.map((z) => {
        if (!z || typeof z !== "object") return z;
        // Klijent ne vidi (a time ni ne smije mijenjati) hasheve lozinki ni oznaku prijave: sve to ostaje onako kako je u bazi.
        // karticaPrese (Weintek uz prešu) mijenja samo POST /api/kupaonice/operater/povezi|odvezi — ovdje uvijek ostaje iz baze.
        const { prijavaUAplikaciju: _poslano, imaJakuLozinku: _izvedeno, lozinkaHash: _h, pinHash: _ph, pin: _pin, karticaPrese: _kp, ...ostalo } = z;
        const prije = stari.get(z.id);
        if (!smijePlace) ZAPOSLENIK_PLACNA_POLJA.forEach((k) => { if (prije?.[k] !== undefined) ostalo[k] = prije[k]; else delete ostalo[k]; });
        if (!prije) return { ...ostalo, prijavaUAplikaciju: false };
        const zadrzano = {};
        ZAPOSLENIK_TAJNA_POLJA.forEach((k) => { if (prije[k] !== undefined) zadrzano[k] = prije[k]; });
        if (prije.prijavaUAplikaciju !== undefined) zadrzano.prijavaUAplikaciju = prije.prijavaUAplikaciju;
        if (prije.karticaPrese !== undefined) zadrzano.karticaPrese = prije.karticaPrese;
        return { ...ostalo, ...zadrzano };
      });
      await client.query(
        `INSERT INTO app_data (key, value, updated_at) VALUES ('zaposlenici', $1, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify(rezultat)]
      );
      // Povijest korekcija: što se razlikuje od onoga što je do sada bilo u bazi (vidi korekcijeZaposlenika).
      const pozicije = (await client.query("SELECT value FROM app_data WHERE key = 'pozicijeZaposlenika'")).rows[0]?.value || [];
      const razlog = razlogIzZaglavlja(req), razlogZaposlenik = String(req.get("x-korekcija-zaposlenik") || "");
      const korekcije = korekcijeZaposlenika(stari, rezultat, Array.isArray(pozicije) ? pozicije : [])
        .map((k) => (razlog && k.zaposlenikId === razlogZaposlenik ? { ...k, razlog } : k));
      await zapisiKorekcije(client, korekcije, stari.get(req.zaposlenikId) || { id: req.zaposlenikId });
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    return res.json({ ok: true });
  }
  // Vrijednost boda, dodatak na staž i fond sati utječu na sve plaće — svaka promjena ide u povijest korekcija.
  if (req.params.key === "postavkePlaca" && req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query("SELECT value FROM app_data WHERE key = 'postavkePlaca' FOR UPDATE");
      const stare = r.rows[0]?.value;
      await client.query(
        `INSERT INTO app_data (key, value, updated_at) VALUES ('postavkePlaca', $1, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify(req.body)]
      );
      if (stare && typeof stare === "object") {
        const razlog = razlogIzZaglavlja(req);
        const korisnik = ((await client.query("SELECT value FROM app_data WHERE key = 'zaposlenici'")).rows[0]?.value || []).find((z) => z.id === req.zaposlenikId) || { id: req.zaposlenikId };
        await zapisiKorekcije(client, korekcijePostavki(stare, req.body).map((k) => (razlog ? { ...k, razlog } : k)), korisnik);
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    return res.json({ ok: true });
  }
  await spremiKljuc(req.params.key, req.body);
  res.json({ ok: true });
});

// ---------- Povijest korekcija: pregled i naknadni upis razloga ----------
app.get("/api/korekcije-bodova", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  if (!smijeObracun(pozicija) || !smijeFunkciju(pozicija, "povijestkorekcija")) return res.status(403).json({ error: "Vaša pozicija nema pristup povijesti korekcija." });
  const r = await pool.query("SELECT id, vrijeme, zaposlenik_id, zaposlenik, polje, naziv, tip, staro, novo, korisnik, razlog FROM korekcije_bodova ORDER BY vrijeme DESC, id DESC LIMIT 5000");
  res.json({ korekcije: r.rows.map((k) => ({ id: String(k.id), vrijeme: k.vrijeme, zaposlenikId: k.zaposlenik_id, zaposlenik: k.zaposlenik, polje: k.polje, naziv: k.naziv, tip: k.tip, staro: k.staro, novo: k.novo, korisnik: k.korisnik, razlog: k.razlog || "" })) });
});
// Razlog se može upisati samo ondje gdje ga još nema — postojeći zapisi se ne prepisuju.
app.put("/api/korekcije-bodova/:id/razlog", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  if (!smijeObracun(pozicija, true) || !smijeFunkciju(pozicija, "povijestkorekcija")) return res.status(403).json({ error: "Vaša pozicija nema ovlaštenje za izmjene obračuna plaća." });
  const razlog = typeof req.body?.razlog === "string" ? req.body.razlog.trim().slice(0, 300) : "";
  if (!razlog || !/^\d{1,18}$/.test(req.params.id)) return res.status(400).json({ error: "Neispravan zahtjev." });
  const r = await pool.query("UPDATE korekcije_bodova SET razlog = $1 WHERE id = $2 AND (razlog IS NULL OR razlog = '')", [razlog, req.params.id]);
  if (!r.rowCount) return res.status(409).json({ error: "Razlog je već upisan ili zapis ne postoji." });
  res.json({ ok: true });
});

// ---------- Automatska odjava zaostalih (nezavršenih) smjena ----------
// Prije se ova provjera pokretala SAMO u pregledniku, kad bi netko otvorio tab "Evidencija rada"
// u glavnoj aplikaciji — ako to nitko nije napravio na vrijeme (npr. cijeli dan zaokupljen nekim
// drugim problemom), otvorene smjene bi ostale otvorene satima dulje nego što je prag nalagao,
// iako bi se, kad se konačno provjeri, vrijeme odlaska ispravno izračunalo kao dolazak+prag.
// Ovdje se ista logika pokreće sama na serveru, neovisno o tome ima li itko aplikaciju otvorenu.
async function provjeriAutoOdjavu() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const [rE, rP] = await Promise.all([
      client.query("SELECT value FROM app_data WHERE key = 'evidencijaRada' FOR UPDATE"),
      client.query("SELECT value FROM app_data WHERE key = 'postavkePlaca'"),
    ]);
    const evidencija = rE.rows[0]?.value || [];
    const satiDoAutoOdjave = Number(rP.rows[0]?.value?.autoOdjavaSati) || 12;
    const sada = Date.now();
    let promijenjeno = false;
    const nova = evidencija.map((e) => {
      if (e.vrijemeOdlaska) return e;
      const proteklo = (sada - new Date(e.vrijemeDolaska).getTime()) / 3600000;
      if (proteklo < satiDoAutoOdjave) return e;
      promijenjeno = true;
      const auto = new Date(new Date(e.vrijemeDolaska).getTime() + satiDoAutoOdjave * 3600000);
      return { ...e, vrijemeOdlaska: auto.toISOString(), autoOdjava: true };
    });
    if (promijenjeno) {
      await client.query(
        `INSERT INTO app_data (key, value, updated_at) VALUES ('evidencijaRada', $1, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify(nova)]
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod automatske odjave:", e);
  } finally {
    client.release();
  }
}

// ---------- Automatska podjela programa rezanja nakon odjave operatera ----------
// Operater pokrene program na laseru, ode kući i zaboravi ga pauzirati/podijeliti — program ostaje
// "Početak" i stvarno vrijeme teče cijelu noć. Ovdje se takav program (status "Početak", operater
// više nema otvorenu smjenu, a zadnja odjava je poslije početka segmenta) dijeli na isti način kao
// gumb "Podijeli": postojeći se zatvara kao "Završeno" s vremenom odrađenim DO ODJAVE, a preostalo
// vrijeme ide u novi program-nastavak (broj/NN, "Na čekanju"). Pokreće se nakon svake odjave na
// kiosku i svakih 15 min (hvata i zaostale programe te automatske odjave).
const bazniBrojPrograma = (broj) => {
  const k = String(broj).lastIndexOf("/");
  if (k === -1) return String(broj);
  return /^\d+$/.test(String(broj).slice(k + 1)) ? String(broj).slice(0, k) : String(broj);
};
const sljedeciBrojNastavka = (programi, originalBroj) => {
  const baza = bazniBrojPrograma(originalBroj);
  let max = 0;
  programi.forEach((pr) => {
    if (pr.brojPrograma !== baza && bazniBrojPrograma(pr.brojPrograma) === baza) {
      const n = parseInt(pr.brojPrograma.slice(baza.length + 1), 10);
      if (!isNaN(n)) max = Math.max(max, n);
    }
  });
  return `${baza}/${String(max + 1).padStart(2, "0")}`;
};
let podjelaProgramaUTijeku = false;
async function podijeliZaboravljeneProgrameRezanja() {
  if (podjelaProgramaUTijeku) return;
  podjelaProgramaUTijeku = true;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const rP = await client.query("SELECT value FROM app_data WHERE key = 'programiRezanja' FOR UPDATE");
    const programi = rP.rows[0]?.value || [];
    const aktivni = programi.filter((pr) => pr.status === "Početak" && pr.segmentPocetak && (pr.operaterId || pr.pokrenuoId));
    if (aktivni.length === 0) { await client.query("COMMIT"); return; }
    const evidencija = (await client.query("SELECT value FROM app_data WHERE key = 'evidencijaRada'")).rows[0]?.value || [];
    const sada = new Date();
    let nova = [...programi];
    const dodani = [];
    let promijenjeno = false;
    for (const pr of aktivni) {
      const operaterId = pr.operaterId || pr.pokrenuoId;
      const moji = evidencija.filter((e) => e.zaposlenikId === operaterId);
      if (moji.length === 0 || moji.some((e) => !e.vrijemeOdlaska)) continue; // još je prijavljen (ili ga kiosk ne prati)
      const pocetak = new Date(pr.segmentPocetak).getTime();
      const odlazak = moji.reduce((naj, e) => Math.max(naj, new Date(e.vrijemeOdlaska).getTime()), 0);
      if (!(odlazak > pocetak) || odlazak > sada.getTime() + 60000) continue; // odjava je bila prije pokretanja programa
      const odlazakISO = new Date(odlazak).toISOString();
      const odradjenoMin = (Number(pr.odradjenoMin) || 0) + Math.max(0, Math.round((odlazak - pocetak) / 60000));
      const preostaloMin = Math.max(0, (Number(pr.trajanjeMin) || 0) - odradjenoMin);
      // Utrošak materijala se ne može znati: ako ima preostalog vremena, nedovršene stavke u cijelosti
      // prelaze na nastavak (skladište se ne mijenja, kao kod "Podijeli" s nula utrošenog); ako je
      // planirano vrijeme već potrošeno, program se zatvara s planiranim utroškom.
      const zatvorene = [], noveStavke = [];
      (pr.stavkeMaterijala || []).forEach((st) => {
        if (st.finalizirano) { zatvorene.push(st); return; }
        if (preostaloMin > 0) {
          zatvorene.push({ ...st, stvarnoKolicina: 0, finalizirano: true });
          noveStavke.push({ id: `prm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, materijalId: st.materijalId, planiranoKolicina: st.planiranoKolicina, stvarnoKolicina: null, finalizirano: false });
        } else {
          zatvorene.push({ ...st, stvarnoKolicina: st.planiranoKolicina, finalizirano: true });
        }
      });
      const zatvoren = { ...pr, status: "Završeno", zavrsetak: odlazakISO, odradjenoMin, segmentPocetak: null, zavrsioId: operaterId, stavkeMaterijala: zatvorene, autoPodijeljen: preostaloMin > 0 };
      nova = nova.map((x) => (x.id === pr.id ? zatvoren : x));
      if (preostaloMin > 0) {
        const broj = sljedeciBrojNastavka(nova, pr.brojPrograma);
        dodani.push({
          id: `pr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, stroj: pr.stroj, brojPrograma: broj,
          trajanjeMin: preostaloMin, radniNalogId: pr.radniNalogId, napomena: pr.napomena, status: "Na čekanju",
          stavkeMaterijala: noveStavke, operaterId: "", pokrenuoId: null, zavrsioId: null, segmentPocetak: null, odradjenoMin: 0, autoPodijeljen: true,
        });
        // nastavak ostaje na mjestu programa koji je podijeljen (odmah iza njega), ne ide na kraj reda
        nova.splice(nova.findIndex((x) => x.id === pr.id) + 1, 0, dodani[dodani.length - 1]);
      }
      promijenjeno = true;
      console.log(`Program rezanja ${pr.brojPrograma} automatski ${preostaloMin > 0 ? "podijeljen" : "zatvoren"} nakon odjave operatera ${operaterId} (${odlazakISO}).`);
    }
    if (promijenjeno) {
      await client.query(
        `INSERT INTO app_data (key, value, updated_at) VALUES ('programiRezanja', $1, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify(nova)]
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod automatske podjele programa rezanja:", e);
  } finally {
    client.release();
    podjelaProgramaUTijeku = false;
  }
}

// Tablica aktivnosti: jedan redak po korisniku i danu (minute aktivnosti, broj izmjena, minute po modulu i uređaju). Zaključana za
// Supabase Data API (RLS uključen, bez dozvola za anon/authenticated); čita se samo preko poslužitelja. Podaci se čuvaju 3 mjeseca.
async function pripremiAktivnost() {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS aktivnost_dan (
      zaposlenik_id text NOT NULL, dan date NOT NULL, minuta integer NOT NULL DEFAULT 0, izmjene integer NOT NULL DEFAULT 0,
      moduli jsonb NOT NULL DEFAULT '{}', uredaj jsonb NOT NULL DEFAULT '{}', izmjene_kljucevi jsonb NOT NULL DEFAULT '{}',
      zadnja timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (zaposlenik_id, dan))`);
    await pool.query("ALTER TABLE aktivnost_dan ENABLE ROW LEVEL SECURITY");
    await pool.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON aktivnost_dan FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON aktivnost_dan FROM authenticated; END IF; END $$");
    await pool.query("DELETE FROM aktivnost_dan WHERE dan < (current_date - interval '3 months')");
  } catch (e) {
    console.error("Greška kod pripreme tablice aktivnosti:", e);
  }
}

// Tablica povijesti korekcija (vidi PRACENA_POLJA_ZAPOSLENIKA): zaključana za Supabase Data API kao i aktivnost_dan, zapisi se ne brišu.
async function pripremiKorekcije() {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS korekcije_bodova (
      id bigserial PRIMARY KEY, vrijeme timestamptz NOT NULL DEFAULT now(),
      zaposlenik_id text, zaposlenik text NOT NULL DEFAULT '', polje text NOT NULL, naziv text NOT NULL, tip text NOT NULL DEFAULT 'tekst',
      staro text NOT NULL DEFAULT '', novo text NOT NULL DEFAULT '', korisnik_id text, korisnik text NOT NULL DEFAULT '', razlog text)`);
    await pool.query("CREATE INDEX IF NOT EXISTS idx_korekcije_bodova_vrijeme ON korekcije_bodova (vrijeme DESC)");
    await pool.query("ALTER TABLE korekcije_bodova ENABLE ROW LEVEL SECURITY");
    await pool.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON korekcije_bodova FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON korekcije_bodova FROM authenticated; END IF; END $$");
  } catch (e) {
    console.error("Greška kod pripreme tablice korekcija:", e);
  }
}

// Jednokratna (idempotentna) migracija: kartice Evidencija rada i Sati po nalozima prešle su iz modula Zaposlenici u novi modul
// Evidencija sati. Svaka pozicija koja ima modul Zaposlenici dobije i novi modul, a postavke tih kartica (pristup, izmjene,
// ograničenje po grupama) kopiraju se, pa nitko ne gubi ni dobiva pristup. Ako pozicija nema pristup ni jednoj od dvije kartice,
// modul joj se ne dodaje. Pozicije koje već imaju novi modul se ne diraju.
async function migrirajEvidencijaSati() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'pozicijeZaposlenika' FOR UPDATE");
    const pozicije = r.rows[0]?.value;
    if (!Array.isArray(pozicije)) { await client.query("ROLLBACK"); return; }
    let promijenjeno = 0;
    const nove = pozicije.map((p) => {
      const moduli = Array.isArray(p.moduli) ? p.moduli : [];
      if (!moduli.includes("zaposlenici") || moduli.includes("evidencijasati")) return p;
      const staro = p.karticeDozvole?.zaposlenici || {};
      const imaPristup = (k) => staro[k]?.pristup !== false;
      if (!imaPristup("evidencija") && !imaPristup("satinalozi")) return p;
      const kopija = {};
      ["evidencija", "satinalozi"].forEach((k) => { if (staro[k]) kopija[k] = staro[k]; });
      promijenjeno++;
      return { ...p, moduli: [...moduli, "evidencijasati"], karticeDozvole: { ...(p.karticeDozvole || {}), ...(Object.keys(kopija).length ? { evidencijasati: kopija } : {}) } };
    });
    if (promijenjeno > 0) {
      await client.query("UPDATE app_data SET value = $1, updated_at = now() WHERE key = 'pozicijeZaposlenika'", [JSON.stringify(nove)]);
      console.log(`Migracija: modul Evidencija sati dodan na ${promijenjeno} pozicija.`);
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod migracije modula Evidencija sati:", e);
  } finally {
    client.release();
  }
}

// ---------- Zaštita na radu: liječnički pregledi (uputnice RA-1) ----------
// Pravila koja ne smiju ovisiti o pregledniku: broj uputnice (dodjeljuje se ovdje, pod zaključavanjem popisa — bez rupa i ponavljanja, od 1 svake
// godine), ispravan OIB, odobren predložak radnog mjesta i nepromjenjivost izdane uputnice. Oblik podataka je isti kao u frontend/src/zastitaNaRadu.js.
// Ključevi kadrovskiPodaci, radnaMjesta, uputnice i pregledi spremaju se samo ciljano (po id-u); vidi SAMO_CILJANO i KARTICE_MODULA.zastita.
const ZNR_VRSTE = ["prethodni", "periodicki", "izvanredni"];
const RADNO_MJESTO_SADRZAJ = ["sifra", "naziv", "proces", "posebniUvjeti", "clanak", "tocke", "podtocke", "drugiPropis", "povecaniStaz", "kratakOpis", "strojevi", "predmetRada", "mjestoRada", "organizacija", "polozaj", "tereti", "vazno", "uvjeti", "kemijskeTvari", "biolosteStetnosti", "rokPeriodickogMjeseci"];
const greskaZahtjeva = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const znrTekst = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
const znrDatum = (v) => { const s = String(v ?? "").slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(`${s}T12:00:00Z`)) ? s : ""; };
const znrBroj = (v, max) => { const s = String(v ?? "").trim().replace(",", "."); if (s === "") return ""; const n = Number(s); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : ""; };
const znrPopis = (v, max = 30) => (Array.isArray(v) ? v.map((x) => znrTekst(x, 40)).filter(Boolean).slice(0, max) : []);
const znrBrojevi = (v) => (Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 1000))].sort((a, b) => a - b) : []);
const znrTereti = (t) => Object.fromEntries(["dizanje", "prenosenje", "guranje"].map((k) => [k, { oznaceno: !!t?.[k]?.oznaceno, kg: znrBroj(t?.[k]?.kg, 1000) }]));
const znrOib = (v) => String(v ?? "").replace(/\D/g, "").slice(0, 11);
// Kontrolna znamenka OIB-a (ISO 7064, MOD 11,10).
const oibIspravan = (v) => {
  const o = String(v ?? "").replace(/\D/g, "");
  if (o.length !== 11) return false;
  let a = 10;
  for (let i = 0; i < 10; i++) { a = (a + Number(o[i])) % 10; if (a === 0) a = 10; a = (a * 2) % 11; }
  let k = 11 - a;
  if (k === 10) k = 0;
  return k === Number(o[10]);
};
const ucitajKljucKlijent = async (client, key) => (await client.query("SELECT value FROM app_data WHERE key = $1", [key])).rows[0]?.value;
const znrIdZapisa = (u) => { if (!u || typeof u.id !== "string" || !u.id.trim()) throw greskaZahtjeva(400, "Neispravan zapis."); };

// Kadrovski podaci radnika (id zapisa = id zaposlenika): samo poznata polja, OIB s ispravnom kontrolnom znamenkom i jedinstven.
const prilagodiKadrovske = async (upsert, trenutno, client) => {
  const poznati = new Set(((await ucitajKljucKlijent(client, "zaposlenici")) || []).map((z) => z.id));
  const oibovi = new Map(trenutno.map((k) => [k.id, k.oib || ""]));
  const rezultat = upsert.map((u) => {
    znrIdZapisa(u);
    if (!poznati.has(u.id)) throw greskaZahtjeva(400, "Zaposlenik nije pronađen.");
    const oib = znrOib(u.oib);
    if (oib && !oibIspravan(oib)) throw greskaZahtjeva(400, "OIB nije ispravan (11 znamenki s ispravnom kontrolnom znamenkom).");
    oibovi.set(u.id, oib);
    return {
      id: u.id, oib, datumRodjenja: znrDatum(u.datumRodjenja), mjestoRodjenja: znrTekst(u.mjestoRodjenja, 80), imeRoditelja: znrTekst(u.imeRoditelja, 80),
      zanimanje: znrTekst(u.zanimanje, 80), skolskaSprema: znrTekst(u.skolskaSprema, 10), stazPrijeGodine: znrBroj(u.stazPrijeGodine, 60), stazPrijeMjeseci: znrBroj(u.stazPrijeMjeseci, 11),
      radnoMjestoId: znrTekst(u.radnoMjestoId, 40), dodatniPoslovi: znrPopis(u.dodatniPoslovi, 10), datumPocetkaNaRadnomMjestu: znrDatum(u.datumPocetkaNaRadnomMjestu), napomena: znrTekst(u.napomena, 500),
    };
  });
  const vidjeni = new Map();
  for (const [id, oib] of oibovi) {
    if (!oib) continue;
    if (vidjeni.has(oib) && vidjeni.get(oib) !== id) throw greskaZahtjeva(400, "Taj OIB već ima drugi zaposlenik.");
    vidjeni.set(oib, id);
  }
  return rezultat;
};

// Predlošci radnih mjesta. Odobrenje (osoba + datum) postavlja poslužitelj kad preglednik pošalje odobreno: true; svaka izmjena sadržaja
// poništava prijašnje odobrenje, a uputnica se može izdati samo s odobrenim predloškom.
const prilagodiRadnaMjesta = (zaposlenikId) => async (upsert, trenutno) => {
  const stara = new Map(trenutno.map((r) => [r.id, r]));
  const sada = new Date().toISOString();
  return upsert.map((u) => {
    znrIdZapisa(u);
    const novi = {
      id: znrTekst(u.id, 40), sifra: znrTekst(u.sifra, 20), naziv: znrTekst(u.naziv, 120), proces: znrTekst(u.proces, 60), posebniUvjeti: u.posebniUvjeti !== false,
      clanak: znrTekst(u.clanak, 20), tocke: znrBrojevi(u.tocke), podtocke: znrBrojevi(u.podtocke), drugiPropis: znrTekst(u.drugiPropis, 300), povecaniStaz: znrTekst(u.povecaniStaz, 300),
      kratakOpis: znrTekst(u.kratakOpis, 400), strojevi: znrTekst(u.strojevi, 400), predmetRada: znrTekst(u.predmetRada, 300),
      mjestoRada: znrPopis(u.mjestoRada), organizacija: znrPopis(u.organizacija), polozaj: znrPopis(u.polozaj), tereti: znrTereti(u.tereti), vazno: znrPopis(u.vazno), uvjeti: znrPopis(u.uvjeti),
      kemijskeTvari: znrTekst(u.kemijskeTvari, 300), biolosteStetnosti: znrTekst(u.biolosteStetnosti, 300), rokPeriodickogMjeseci: znrBroj(u.rokPeriodickogMjeseci, 120),
      izvor: znrTekst(u.izvor, 200), napomenaProvjere: znrTekst(u.napomenaProvjere, 1500),
    };
    if (!novi.naziv) throw greskaZahtjeva(400, "Radno mjesto mora imati naziv.");
    const staro = stara.get(novi.id);
    const sadrzajIsti = !!staro && RADNO_MJESTO_SADRZAJ.every((k) => JSON.stringify(staro[k]) === JSON.stringify(novi[k]));
    novi.odobreno = u.odobreno === true ? { osobaId: zaposlenikId, datum: sada } : sadrzajIsti && staro.odobreno ? staro.odobreno : null;
    return novi;
  });
};

// Polja uputnice kakva se ispisuju (snimka) — poslužitelj sprema samo poznata polja, a kod prethodnog pregleda uvijek prazni blok o posljednjem pregledu.
const ocistiPoljaUputnice = (p, vrsta) => {
  const o = p || {};
  const pr = o.posljednjiPregled;
  return {
    poslodavac: { naziv: znrTekst(o.poslodavac?.naziv, 120), adresa1: znrTekst(o.poslodavac?.adresa1, 120), adresa2: znrTekst(o.poslodavac?.adresa2, 120), oib: znrOib(o.poslodavac?.oib) },
    ime: znrTekst(o.ime, 80), prezime: znrTekst(o.prezime, 80), imeRoditelja: znrTekst(o.imeRoditelja, 80),
    datumRodjenja: znrDatum(o.datumRodjenja), mjestoRodjenja: znrTekst(o.mjestoRodjenja, 80), oib: znrOib(o.oib),
    zanimanje: znrTekst(o.zanimanje, 80), skolskaSprema: znrTekst(o.skolskaSprema, 10),
    posloviNaziv: znrTekst(o.posloviNaziv, 200), clanak: znrTekst(o.clanak, 20), tocke: znrTekst(o.tocke, 200), drugiPropis: znrTekst(o.drugiPropis, 300), povecaniStaz: znrTekst(o.povecaniStaz, 300),
    ukupniStaz: znrTekst(o.ukupniStaz, 20), stazNaPoslovima: vrsta === "prethodni" ? "" : znrTekst(o.stazNaPoslovima, 20),
    posljednjiPregled: vrsta === "prethodni" || !pr ? null : { datum: znrDatum(pr.datum), clanak: znrTekst(pr.clanak, 20), tocke: znrTekst(pr.tocke, 200), drugiPropis: znrTekst(pr.drugiPropis, 300), ocjena: znrTekst(pr.ocjena, 400) },
    kratakOpis: znrTekst(o.kratakOpis, 400), strojevi: znrTekst(o.strojevi, 400), predmetRada: znrTekst(o.predmetRada, 300),
    mjestoRada: znrPopis(o.mjestoRada), organizacija: znrPopis(o.organizacija), polozaj: znrPopis(o.polozaj), tereti: znrTereti(o.tereti), vazno: znrPopis(o.vazno), uvjeti: znrPopis(o.uvjeti),
    kemijskeTvari: znrTekst(o.kemijskeTvari, 300), biolosteStetnosti: znrTekst(o.biolosteStetnosti, 300),
  };
};
// Izdana uputnica: smije se upisati da je rezultat stigao (Obavljeno), to vratiti ili uputnicu obrisati. Dok čeka rezultat smije se i UREDITI
// (odluka 17.12.2026.: datum unutar iste godine i polja koja se ispisuju) — samo izričitim zahtjevom "uredi", pa stari prozor ne može ništa prepisati.
// Broj, radnik, vrsta i radno mjesto se ne mijenjaju; obavljena uputnica (ili ona s upisanim rezultatom) se ne uređuje.
// Prije izmjene čuva se dotadašnja verzija (izmjene[], najviše 20) — vidi se što je bilo ispisano. Uređivanje iz zastarjelog prozora (netko je
// uputnicu u međuvremenu već uredio) se odbija, da ne vrati stare podatke.
// Datum u drugoj godini (npr. uputnica pripremljena u prosincu za pregled u siječnju): uputnica dobiva sljedeći broj te godine (noviBroj),
// a stari broj ostaje zapisan u izmjene[] (odluka 17.12.2026.).
const urediUputnicu = (staro, u, zaposlenikId, sada, imaRezultat, noviBroj = null) => {
  if (staro.status !== "Čeka rezultat") throw greskaZahtjeva(400, `Uputnica ${staro.broj} više ne čeka rezultat — uređuje se samo uputnica koja čeka rezultat.`);
  if (staro.pregledId || imaRezultat) throw greskaZahtjeva(400, `Uputnica ${staro.broj} ima upisan rezultat pregleda — više se ne može uređivati.`);
  if ((staro.izmijenjenoU || null) !== (u.prethodnoIzmijenjeno || null)) throw greskaZahtjeva(409, `Uputnicu ${staro.broj} je u međuvremenu uredio netko drugi — zatvorite prozor, osvježite stranicu (F5) i uredite ponovno.`);
  const datum = znrDatum(u.datum) || staro.datum;
  const polja = ocistiPoljaUputnice(u.polja, staro.vrsta);
  if (!`${polja.ime}${polja.prezime}`.trim()) throw greskaZahtjeva(400, "Nedostaje ime i prezime.");
  if (!oibIspravan(polja.oib)) throw greskaZahtjeva(400, "OIB radnika nije ispravan.");
  if (!polja.datumRodjenja) throw greskaZahtjeva(400, "Nedostaje datum rođenja.");
  if (!polja.posloviNaziv) throw greskaZahtjeva(400, "Nedostaje radno mjesto.");
  const prije = { vrijeme: staro.izmijenjenoU || staro.izradenoU || null, osobaId: staro.izmijenioId || staro.izradioId || null, datum: staro.datum, polja: staro.polja, ...(noviBroj ? { broj: staro.broj } : {}) };
  return { ...staro, datum, polja, ...(noviBroj || {}), izmijenjenoU: sada, izmijenioId: zaposlenikId, izmjene: [...(staro.izmjene || []), prije].slice(-20) };
};
const promijeniUputnicu = (staro, u, zaposlenikId, sada) => {
  if (staro.status === "Poništena") return staro;
  if (u.status === "Obavljeno" && staro.status === "Čeka rezultat") return { ...staro, status: "Obavljeno", pregledId: znrTekst(u.pregledId, 60) || null };
  if (u.status === "Čeka rezultat" && staro.status === "Obavljeno") return { ...staro, status: "Čeka rezultat", pregledId: null };
  // stari prozor aplikacije (prije 16.12.2026.) još šalje status "Poništena" — poništena uputnica se sada briše, treba osvježiti stranicu
  if (u.status === "Poništena") throw greskaZahtjeva(400, "Uputnica se više ne poništava nego briše (gumb Obriši) — osvježite stranicu (F5) i pokušajte ponovno.");
  return staro;
};
// Nova uputnica: provjere, pa broj = (najveći broj te godine ili početni broj iz postavki) + 1. Povratni pokušaj istog id-a ne stvara drugu uputnicu.
// Poništavanje = BRISANJE (odluka 16.12.2026.): poništena uputnica se ne čuva i njezin broj se ne broji — ako je bila zadnja, sljedeća dobiva isti broj.
// Briše se samo uputnica koja čeka rezultat (ili stara, već poništena); obavljena ili ona na koju je upisan rezultat pregleda ne briše se.
const prilagodiUputnice = (req) => async (upsert, trenutno, client) => {
  const zaBrisanje = Array.isArray(req.body.remove) ? req.body.remove.map((id) => znrTekst(id, 60)).filter(Boolean) : [];
  if (zaBrisanje.length) {
    const pregledi = (await ucitajKljucKlijent(client, "pregledi")) || [];
    for (const id of zaBrisanje) {
      const u = trenutno.find((x) => x.id === id);
      if (!u) continue;
      if (u.status === "Obavljeno" || u.pregledId || pregledi.some((p) => p.uputnicaId === id)) throw greskaZahtjeva(400, `Uputnica ${u.broj} ima upisan rezultat pregleda — ne može se obrisati.`);
    }
  }
  const sada = new Date().toISOString();
  // uređivanje izdane uputnice: ne smije imati upisan rezultat pregleda (ni zaostali pregled vezan uz nju)
  const preglediZaUredi = upsert.some((u) => u && u.uredi === true) ? ((await ucitajKljucKlijent(client, "pregledi")) || []) : [];
  trenutno = trenutno.filter((u) => !zaBrisanje.includes(u.id)); // brojevi obrisanih se ne broje
  const stara = new Map(trenutno.map((u) => [u.id, u]));
  let kontekst = null;
  const brojaci = new Map();
  const rezultat = [];
  const ucitajKontekst = async () => {
    if (!kontekst) kontekst = { zaposlenici: (await ucitajKljucKlijent(client, "zaposlenici")) || [], radnaMjesta: (await ucitajKljucKlijent(client, "radnaMjesta")) || [], postavke: (await ucitajKljucKlijent(client, "zastitaPostavke")) || {} };
  };
  // sljedeći broj godine: najveći broj te godine (ili početni iz postavki) + 1; više uputnica u istom zahtjevu dobiva uzastopne brojeve
  const sljedeciBroj = async (godina) => {
    await ucitajKontekst();
    if (!brojaci.has(godina)) {
      if (trenutno.length === 0 && Object.keys(kontekst.postavke.pocetniBrojevi || {}).length === 0) throw greskaZahtjeva(400, "Prije prve uputnice upišite zadnji već izdani broj uputnice u postavkama (inače bi se brojevi ponovili).");
      brojaci.set(godina, Math.max(Number(kontekst.postavke.pocetniBrojevi?.[godina]) || 0, 0, ...trenutno.filter((x) => Number(x.godina) === godina).map((x) => Number(x.redniBroj) || 0)));
    }
    const redniBroj = brojaci.get(godina) + 1;
    brojaci.set(godina, redniBroj);
    return redniBroj;
  };
  for (const u of upsert) {
    znrIdZapisa(u);
    const staro = stara.get(u.id);
    if (staro && u.povezi === true && staro.kandidat && staro.status !== "Poništena") {
      // uputnica izdana osobi koja tada nije bila zaposlena: kad se zaposli, povezuje se s njezinim zapisom (snimka na uputnici se ne mijenja)
      const zaposlenici = (await ucitajKljucKlijent(client, "zaposlenici")) || [];
      if (!zaposlenici.some((z) => z.id === u.zaposlenikId)) throw greskaZahtjeva(400, "Zaposlenik nije pronađen.");
      rezultat.push({ ...staro, zaposlenikId: u.zaposlenikId, kandidat: false, povezanoU: sada, povezaoId: req.zaposlenikId });
      continue;
    }
    if (!staro && u.uredi === true) throw greskaZahtjeva(400, "Ta uputnica više ne postoji (obrisana je) — osvježite stranicu (F5).");
    if (staro && u.uredi === true) {
      const staraGodina = Number(staro.godina) || Number(String(staro.datum || "").slice(0, 4));
      const novaGodina = Number((znrDatum(u.datum) || staro.datum || "").slice(0, 4));
      let noviBroj = null;
      if (novaGodina && novaGodina !== staraGodina) {
        if (novaGodina < 2000 || novaGodina > 2100) throw greskaZahtjeva(400, "Neispravan datum uputnice.");
        const redniBroj = await sljedeciBroj(novaGodina);
        noviBroj = { godina: novaGodina, redniBroj, broj: `${redniBroj}/${novaGodina}` };
      }
      rezultat.push(urediUputnicu(staro, u, req.zaposlenikId, sada, preglediZaUredi.some((p) => p.uputnicaId === staro.id), noviBroj));
      continue;
    }
    if (staro) { rezultat.push(promijeniUputnicu(staro, u, req.zaposlenikId, sada)); continue; }
    await ucitajKontekst();
    const datum = znrDatum(u.datum);
    const godina = Number(datum.slice(0, 4));
    const polja = ocistiPoljaUputnice(u.polja, u.vrsta);
    if (!ZNR_VRSTE.includes(u.vrsta)) throw greskaZahtjeva(400, "Odaberite vrstu pregleda.");
    if (!datum || godina < 2000 || godina > 2100) throw greskaZahtjeva(400, "Nedostaje datum uputnice.");
    const kandidat = u.kandidat === true;
    if (kandidat && u.vrsta !== "prethodni") throw greskaZahtjeva(400, "Za osobu koja još nije zaposlena izrađuje se samo prethodni pregled.");
    if (!kandidat && !kontekst.zaposlenici.some((z) => z.id === u.zaposlenikId)) throw greskaZahtjeva(400, "Zaposlenik nije pronađen.");
    if (!`${polja.ime}${polja.prezime}`.trim()) throw greskaZahtjeva(400, "Nedostaje ime i prezime.");
    if (!oibIspravan(polja.oib)) throw greskaZahtjeva(400, "OIB radnika nije ispravan.");
    if (!polja.datumRodjenja) throw greskaZahtjeva(400, "Nedostaje datum rođenja.");
    if (!polja.posloviNaziv) throw greskaZahtjeva(400, "Nedostaje radno mjesto.");
    const radnoMjestoId = znrTekst(u.radnoMjestoId, 40);
    const dodatnaIds = znrPopis(u.dodatnaRadnaMjestaIds, 10);
    const predlosci = [radnoMjestoId, ...dodatnaIds].map((id) => kontekst.radnaMjesta.find((r) => r.id === id));
    if (!radnoMjestoId || predlosci.some((r) => !r)) throw greskaZahtjeva(400, "Radno mjesto nije pronađeno.");
    if (predlosci.some((r) => !r.odobreno)) throw greskaZahtjeva(400, "Predložak radnog mjesta još nije odobren — odobri ga u kartici Radna mjesta.");
    if (predlosci[0].posebniUvjeti === false && u.izricitoZatrazeno !== true) throw greskaZahtjeva(400, "Radno mjesto nije među poslovima s posebnim uvjetima rada — uputnica se za njega izrađuje samo na izričit zahtjev.");
    const redniBroj = await sljedeciBroj(godina);
    rezultat.push({
      id: u.id, broj: `${redniBroj}/${godina}`, redniBroj, godina, datum, izradenoU: sada, izradioId: req.zaposlenikId, zaposlenikId: kandidat ? null : u.zaposlenikId, ...(kandidat ? { kandidat: true } : {}), vrsta: u.vrsta,
      radnoMjestoId, dodatnaRadnaMjestaIds: dodatnaIds, prosliPregledId: znrTekst(u.prosliPregledId, 60) || null, izricitoZatrazeno: u.izricitoZatrazeno === true,
      polja, status: "Čeka rezultat", pregledId: null,
    });
  }
  return rezultat;
};
// Rezultati pregleda (uz uputnicu ili ručno upisani raniji pregledi): datum i ocjena su obavezni, autora i vrijeme upisa postavlja poslužitelj.
const prilagodiPregledi = (zaposlenikId) => async (upsert, trenutno, client) => {
  const poznati = new Set(((await ucitajKljucKlijent(client, "zaposlenici")) || []).map((z) => z.id));
  const uputniceKandidata = new Set(((await ucitajKljucKlijent(client, "uputnice")) || []).filter((x) => x.kandidat).map((x) => x.id));
  const stara = new Map(trenutno.map((p) => [p.id, p]));
  const sada = new Date().toISOString();
  return upsert.map((u) => {
    znrIdZapisa(u);
    // rezultat pregleda osobe koja još nije zaposlena veže se uz njezinu uputnicu; zaposlenik se upisuje pri povezivanju
    const zaKandidata = (u.zaposlenikId === null || u.zaposlenikId === undefined) && uputniceKandidata.has(znrTekst(u.uputnicaId, 60));
    if (!zaKandidata && !poznati.has(u.zaposlenikId)) throw greskaZahtjeva(400, "Zaposlenik nije pronađen.");
    const datumPregleda = znrDatum(u.datumPregleda);
    if (!datumPregleda) throw greskaZahtjeva(400, "Upišite datum pregleda.");
    const ocjena = znrTekst(u.ocjena, 400);
    if (!ocjena) throw greskaZahtjeva(400, "Upišite ocjenu zdravstvene sposobnosti.");
    const staro = stara.get(u.id);
    const uputnicaId = znrTekst(u.uputnicaId, 60) || null;
    return {
      id: u.id, zaposlenikId: zaKandidata ? null : u.zaposlenikId, uputnicaId, datumPregleda, clanak: znrTekst(u.clanak, 20), tocke: znrTekst(u.tocke, 200), drugiPropis: znrTekst(u.drugiPropis, 300),
      ocjena, datumSljedeceg: znrDatum(u.datumSljedeceg), izvor: uputnicaId ? "uputnica" : "rucno", unioId: staro?.unioId || zaposlenikId, unesenoU: staro?.unesenoU || sada,
    };
  });
};
app.put("/api/kadrovskiPodaci/patch", autentikacija, (req, res) => patchPoIdHandler("kadrovskiPodaci", /^(?!)$/, "kadrovskih podataka", prilagodiKadrovske)(req, res));
app.put("/api/radnaMjesta/patch", autentikacija, (req, res) => patchPoIdHandler("radnaMjesta", /^(?!)$/, "radnih mjesta", prilagodiRadnaMjesta(req.zaposlenikId))(req, res));
app.put("/api/uputnice/patch", autentikacija, (req, res) => patchPoIdHandler("uputnice", /^(?!)$/, "uputnica", prilagodiUputnice(req))(req, res));
app.put("/api/pregledi/patch", autentikacija, (req, res) => patchPoIdHandler("pregledi", /^(?!)$/, "pregleda", prilagodiPregledi(req.zaposlenikId))(req, res));

// ---------- Skidanje sati radniku (Sati po nalozima → Dnevni unos, posebna dozvola) — vidi korekcije-sati.js ----------
require("./korekcije-sati").registrirajKorekcijeSati(app, { pool, autentikacija, ucitajPozicijuZaposlenika });

// ---------- Prijedlozi korisnika ----------
// Svaki prijavljeni zaposlenik smije poslati prijedlog (uvijek na svoje ime), dok je status "Novo" smije ga ispraviti ili povući; direktor i glavni
// administrator vide sve, mijenjaju status i pišu odgovor. Autora, vrijeme i početni status postavlja poslužitelj.
app.put("/api/prijedlozi/patch", autentikacija, async (req, res) => {
  const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
  const upravitelj = POZICIJE_SVI_ZADACI.includes(pozicija?.id) && pozicija.samoPregled !== true;
  const upsert = Array.isArray(req.body.upsert) ? req.body.upsert.slice(0, 20) : [];
  const remove = Array.isArray(req.body.remove) ? req.body.remove.slice(0, 50) : [];
  const sada = new Date().toISOString();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'prijedlozi' FOR UPDATE");
    const trenutno = r.rows[0]?.value || [];
    const postojeci = new Map(trenutno.map((p) => [p.id, p]));
    const mojNovi = (p) => p.kreiraoId === req.zaposlenikId && p.status === "Novo";
    for (const id of remove) {
      const p = postojeci.get(id);
      if (p && !upravitelj && !mojNovi(p)) throw greskaZahtjeva(403, "Prijedlog možeš povući samo dok je u statusu Novo.");
    }
    const izmjene = new Map();
    let dodano = 0;
    for (const u of upsert) {
      znrIdZapisa(u);
      const staro = postojeci.get(u.id);
      if (!staro) {
        const tekst = znrTekst(u.tekst, 2000);
        if (!tekst) throw greskaZahtjeva(400, "Upiši prijedlog.");
        izmjene.set(u.id, { id: u.id, kreiraoId: req.zaposlenikId, datum: sada, modul: znrTekst(u.modul, 40).replace(/[^a-zA-Z0-9_-]/g, ""), tekst, status: "Novo", odgovor: "", odgovorioId: null, odgovorDatum: null });
        dodano++;
        continue;
      }
      if (upravitelj) {
        const novi = { ...staro };
        if (PRIJEDLOG_STATUSI.includes(u.status) && u.status !== staro.status) { novi.status = u.status; novi.statusDatum = sada; novi.statusPromijenioId = req.zaposlenikId; }
        if (typeof u.odgovor === "string" && znrTekst(u.odgovor, 2000) !== (staro.odgovor || "")) { novi.odgovor = znrTekst(u.odgovor, 2000); novi.odgovorioId = req.zaposlenikId; novi.odgovorDatum = sada; }
        izmjene.set(u.id, novi);
      } else if (mojNovi(staro)) {
        const tekst = znrTekst(u.tekst, 2000);
        if (!tekst) throw greskaZahtjeva(400, "Upiši prijedlog.");
        izmjene.set(u.id, { ...staro, tekst, modul: znrTekst(u.modul, 40).replace(/[^a-zA-Z0-9_-]/g, "") });
      } else {
        throw greskaZahtjeva(403, "Prijedlog možeš mijenjati samo dok je u statusu Novo.");
      }
    }
    if (dodano && trenutno.filter((p) => p.kreiraoId === req.zaposlenikId && Date.parse(p.datum) > Date.now() - 24 * 3600 * 1000).length + dodano > 20) throw greskaZahtjeva(429, "Previše prijedloga u jednom danu — pokušaj sutra.");
    const uklonjeni = new Set(remove);
    const rezultat = trenutno.filter((p) => !uklonjeni.has(p.id)).map((p) => izmjene.get(p.id) || p);
    izmjene.forEach((p, id) => { if (!postojeci.has(id) && !uklonjeni.has(id)) rezultat.push(p); });
    await client.query(
      `INSERT INTO app_data (key, value, updated_at) VALUES ('prijedlozi', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(rezultat)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, prijedlozi: filtrirajPrijedloge(rezultat, pozicija, req.zaposlenikId) });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    if (e?.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
    console.error("Greška kod izmjene prijedloga:", e);
    res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
  } finally {
    client.release();
  }
});

// Jednokratna (idempotentna) migracija: modul Zaštita na radu dobiva samo Glavni administrator — ostalima ga izričito dodjeljuje u Zaposlenici → Pozicije
// (osobni i zdravstveni podaci). Provodi se samo dok nijedna pozicija nema modul, da ponovno pokretanje ne vrati modul onome kome je namjerno oduzet.
async function migrirajZastituNaRadu() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'pozicijeZaposlenika' FOR UPDATE");
    const pozicije = r.rows[0]?.value;
    if (!Array.isArray(pozicije) || pozicije.some((p) => (p.moduli || []).includes("zastita")) || !pozicije.some((p) => p.id === "poz-administrator")) { await client.query("ROLLBACK"); return; }
    const nove = pozicije.map((p) => (p.id === "poz-administrator" ? { ...p, moduli: [...(p.moduli || []), "zastita"] } : p));
    await client.query("UPDATE app_data SET value = $1, updated_at = now() WHERE key = 'pozicijeZaposlenika'", [JSON.stringify(nove)]);
    await client.query("COMMIT");
    console.log("Migracija: modul Zaštita na radu dodan poziciji Glavni administrator.");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod migracije modula Zaštita na radu:", e);
  } finally {
    client.release();
  }
}

// Jednokratna (idempotentna) migracija: modul Direktorski pregled dobivaju Direktor i Glavni administrator — ostalima ga izričito dodjeljuje admin u
// Zaposlenici → Pozicije (vrijednosti projekata i obračun). Provodi se samo dok nijedna pozicija nema modul, da ponovno pokretanje ne vrati modul
// onome kome je namjerno oduzet.
const POZICIJE_DIREKTORSKI_PREGLED = ["poz-direktor", "poz-administrator"];
async function migrirajDirektorskiPregled() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'pozicijeZaposlenika' FOR UPDATE");
    const pozicije = r.rows[0]?.value;
    if (!Array.isArray(pozicije) || pozicije.some((p) => (p.moduli || []).includes("direktor")) || !pozicije.some((p) => POZICIJE_DIREKTORSKI_PREGLED.includes(p.id))) { await client.query("ROLLBACK"); return; }
    const nove = pozicije.map((p) => (POZICIJE_DIREKTORSKI_PREGLED.includes(p.id) ? { ...p, moduli: [...(p.moduli || []), "direktor"] } : p));
    await client.query("UPDATE app_data SET value = $1, updated_at = now() WHERE key = 'pozicijeZaposlenika'", [JSON.stringify(nove)]);
    await client.query("COMMIT");
    console.log("Migracija: modul Direktorski pregled dodan pozicijama Direktor i Glavni administrator.");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod migracije modula Direktorski pregled:", e);
  } finally {
    client.release();
  }
}

// Jednokratna (idempotentna) migracija: modul Strojevi i alat dobivaju direktor, administratori, prokurist (samo pregled), voditelj projekta, tehnolozi i
// skladištar. Provodi se samo dok nijedna pozicija nema modul i dok je registar prazan (nakon uvoza se više nikad ne provodi), da ponovno pokretanje
// ne vrati modul onome kome je namjerno oduzet.
const POZICIJE_OPREMA = ["poz-direktor", "poz-administrator", "poz-prokurist", "poz-voditelj-projekta", "poz-tehnolog", "poz-tehnolog-znr", "poz-skladistar"];
async function migrirajOpremu() {
  try { if (Number((await pool.query("SELECT count(*)::int AS n FROM oprema")).rows[0]?.n) > 0) return; } catch { /* tablica još ne postoji — prvo pokretanje */ }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query("SELECT value FROM app_data WHERE key = 'pozicijeZaposlenika' FOR UPDATE");
    const pozicije = r.rows[0]?.value;
    const dobiva = (p) => POZICIJE_OPREMA.includes(p.id) || String(p.naziv || "").trim().toLowerCase() === "administrator";
    if (!Array.isArray(pozicije) || pozicije.some((p) => (p.moduli || []).includes("oprema")) || !pozicije.some(dobiva)) { await client.query("ROLLBACK"); return; }
    const nove = pozicije.map((p) => (dobiva(p) ? { ...p, moduli: [...(p.moduli || []), "oprema"] } : p));
    await client.query("UPDATE app_data SET value = $1, updated_at = now() WHERE key = 'pozicijeZaposlenika'", [JSON.stringify(nove)]);
    await client.query("COMMIT");
    console.log("Migracija: modul Strojevi i alat dodan pozicijama:", nove.filter(dobiva).map((p) => p.naziv).join(", "));
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Greška kod migracije modula Strojevi i alat:", e);
  } finally {
    client.release();
  }
}

// Praćenje kioska: ping s oznakom uređaja, popis uređaja i upozorenje kad kiosk šuti (kiosk-pracenje.js).
const kioskPracenje = require("./kiosk-pracenje").registrirajPracenjeKioska(app, { pool, autentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu });

// Potrošni materijal: kiosk (uzimanje karticom), zalihe, naručivanje i pregled potrošnje po radniku (potrosni-rute.js).
const potrosniRute = require("./potrosni-rute").registrirajPotrosneRute(app, { pool, autentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, klijentIp, neuspjeliKiosk });

// Strojevi i alat: registar, statusi, zaduženja i povijest (oprema.js).
const oprema = require("./oprema").registrirajOpremu(app, { pool, autentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, ucitajKljuc, klijentIp, neuspjeliKiosk, express, mostAutentikacija });

// Fotografije utovara: QR kod na otpremnici → mobilna stranica bez prijave → slike uz projekt i datum utovara; most ih sprema na Z: (utovar.js).
const utovarZahtjevi = brojacNeuspjelih(240, 10 * 60 * 1000); // svi zahtjevi javnih ruta po adresi (pregled, slanje slika, uklanjanje)
const utovar = require("./utovar").registrirajUtovar(app, { pool, autentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, ucitajKljuc, mostAutentikacija, klijentIp, brojac: utovarZahtjevi, tajna: JWT_SECRET });

// Fotografije montaže po oznaci pozicije (npr. 52 balkona): popis oznaka u projektu → QR naljepnice → monter slika i označi "montirano" (montaza.js).
const montazaZahtjevi = brojacNeuspjelih(240, 10 * 60 * 1000);
const montaza = require("./montaza").registrirajMontazu(app, { pool, autentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, ucitajKljuc, mostAutentikacija, klijentIp, brojac: montazaZahtjevi, tajna: JWT_SECRET });

// Most na serveru: trajni red zadataka (XRechnung), izvještaj o serveru s upozorenjima u zvoncu i automatska "Mapa projekta" (most-veza.js).
// Uz to dnevna provjera "izdano u ERP-u, a nema na Z:" (provjera-dokumenti-z.js) — upozorenje u zvonce i popis u Stanju servera.
const mostVeza = require("./most-veza").registrirajMost(app, { pool, autentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, dozvolaZaKarticu, ucitajKljuc, mostAutentikacija, pozicijeNadzor: POZICIJE_SVI_ZADACI });
// Mape projekata na Z: preko mosta: struktura mapa novih projekata, kartica Dokumenti, revizije nacrta i obavijesti za laser (dokumenti-projekta.js).
const dokumentiProjekta = require("./dokumenti-projekta").registrirajDokumente(app, { pool, autentikacija, mostAutentikacija, ucitajKljuc, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve });
// Mape ponuda na Z: preko mosta: mapa po ponudi u mapi kupca i statusa, premještanje kad se status promijeni (mape-ponuda.js).
const mapePonuda = require("./mape-ponuda").registrirajMapePonuda(app, { pool, autentikacija, mostAutentikacija, ucitajKljuc, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, dozvolaZaKarticu });

// Nesukladnosti i popravne radnje (ISO 9001): kartica Kontrola kvalitete → Nesukladnosti, PDF i slike na Z: preko mosta, podsjetnici kao zadaci (nesukladnosti.js).
const nesukladnosti = require("./nesukladnosti").registrirajNesukladnosti(app, { pool, autentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, ucitajKljuc, mostAutentikacija });

// Dokumenti (ponude, upiti, narudžbenice, otpremnice, CMR, potvrde, narudžbe za transport, Excel razduženja, kopije u mapi projekta) u zajedničke
// mape na Z: preko mosta — ime i mapu određuje poslužitelj (dokumenti-z.js); razduženje smiju slati samo direktor i glavni administrator.
const dokumentiZ = require("./dokumenti-z").registrirajDokumenteZ(app, { pool, autentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, ucitajKljuc, mostAutentikacija, pozicijeNadzor: POZICIJE_SVI_ZADACI });

// Ulazni računi iz Konplasta (most) i njihova ovjera: ovjeravatelj, raspodjela po količini na projekte / opće RN-ove / skladište, trošak projekta,
// ovjereni PDF s pečatom na Z: (ulazni-racuni.js).
const ulazniRacuni = require("./ulazni-racuni").registrirajUlazneRacune(app, { pool, autentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, izracunajDozvoljeneKljuceve, ucitajKljuc, mostAutentikacija, pozicijeNadzor: POZICIJE_SVI_ZADACI });
// Izlazni računi iz Konplasta → fakturirano i zarada po projektu (samo direktor i glavni administrator) — vidi izlazni-racuni.js.
const izlazniRacuni = require("./izlazni-racuni").registrirajIzlazneRacune(app, { pool, express, autentikacija, ucitajPozicijuZaposlenika, ucitajKljuc, mostAutentikacija, tekstPdfa: require("./kupaonice-plan").tekstPdfa, pozicijeNadzor: POZICIJE_SVI_ZADACI });
// Konplastove primke (PDF uz ulazni račun: materijal po RN-u) — za zaradu po projektu i prijedlog raspodjele pri ovjeri; vidi konplast-primke.js.
const konplastPrimke = require("./konplast-primke").registrirajKonplastPrimke(app, { pool, express, mostAutentikacija, tekstPdfa: require("./kupaonice-plan").tekstPdfa });
// KPI: ciljevi pokazatelja, sati po projektu i reklamacije (samo direktor i glavni administrator) — vidi kpi.js.
const kpi = require("./kpi").registrirajKpi(app, { pool, autentikacija, ucitajPozicijuZaposlenika, ucitajKljuc, pozicijeNadzor: POZICIJE_SVI_ZADACI });
// Bankovni izvodi (RBA camt.053, Deutsche Bank PDF) → stanje na kontu; vidi samo popis pristupa (zadano glavni administrator) — vidi izvodi.js.
const izvodi = require("./izvodi").registrirajIzvode(app, { pool, express, autentikacija, ucitajPozicijuZaposlenika, ucitajKljuc, mostAutentikacija, tekstPdfa: require("./kupaonice-plan").tekstPdfa });
// Financije → Računi naplata / Računi ulazni (specifikacija faktura, knjiga ulaznih, izvodi); vidi samo popis pristupa — vidi racuni-knjige.js.
const racuniKnjige = require("./racuni-knjige").registrirajRacuneKnjige(app, { pool, autentikacija, ucitajPozicijuZaposlenika, ucitajKljuc, mostAutentikacija, trazOtkljucanuBanku: izvodi.trazOtkljucano, smijeNovac: izvodi.smije });
const ktoStanje = require("./kto-stanje").registrirajKtoStanje(app, { pool, autentikacija, ucitajPozicijuZaposlenika, izvodi, racuniKnjige });
// Razduženje materijala (mjesečni prijedlog A/B/C za knjigovodstvo; samo direktor i glavni administrator) — vidi razduzenje.js.
const razduzenje = require("./razduzenje").registrirajRazduzenje(app, { pool, autentikacija, ucitajPozicijuZaposlenika, ucitajKljuc, pozicijeNadzor: POZICIJE_SVI_ZADACI });
// Obračun po situacijama (Aufmaß / Abrechnung) po projektu — čita tko vidi projekte, sprema tko smije mijenjati projekte; vidi obracun.js.
const obracunSituacija = require("./obracun").registrirajObracun(app, { pool, autentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, ucitajKljuc, express, mostAutentikacija });
// Financije → Fakture-IZVOZ: njemački Rechnung iz ERP-a (broj i knjiženje ostaju u Konplastu) + skenovi otpremnica + XRechnung (fakture-izvoz.js).
const faktureIzvoz = require("./fakture-izvoz").registrirajFaktureIzvoz(app, { pool, express, autentikacija, mostAutentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, ucitajKljuc });
// Plan proizvodnje kupaonica (PDF kupca → datumi isporuka) i Typenaufstellung (most ili ručno), vidi kupaonice-plan.js.
// Praćenje izrade profila kupaonica (SheetMetal Excel, nestovi, kvačice lasera, savijanje) — datoteke prima preko kupaonice-plan.js.
const pracenje = require("./pracenje").registrirajPracenje(app, { pool, autentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, dozvolaZaKarticu, ucitajKljuc });
const dijeloviKupaonica = require("./kupaonice-dijelovi").registrirajDijeloveKupaonica(app, { pool, autentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, ucitajKljuc, pravaPracenja: pracenje.prava });
const planKupaonica = require("./kupaonice-plan").registrirajPlanKupaonica(app, { pool, express, autentikacija, mostAutentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, dozvolaZaKarticu, ucitajKljuc, primiPracenje: pracenje.primiDatoteku, pravaPracenja: pracenje.prava });

// Zajednički error handler: greške iz ruta (vidi omotač async ruta gore) i neispravan JSON u tijelu zahtjeva vraćaju se kao JSON,
// a poslužitelj ostaje živ.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status || err?.statusCode);
  if (status >= 400 && status < 500) return res.status(status).json({ error: status === 413 ? "Zahtjev je prevelik." : "Neispravan zahtjev." });
  console.error("Greška u ruti:", req.method, req.path, err);
  res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
});
// Zadnja zaštita za pozadinske zadatke izvan ruta (satni poslovi): zabilježi i nastavi, ne ruši proces.
process.on("unhandledRejection", (e) => console.error("Neuhvaćeno odbijeno obećanje:", e));

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`ERP backend sluša na portu ${PORT}`);
  // Migracije pozicija diraju isti zapis (pozicijeZaposlenika), pa idu jedna za drugom, a ne istodobno (svaka sama hvata svoje greške).
  (async () => { await migrirajEvidencijaSati(); await migrirajZastituNaRadu(); await migrirajDirektorskiPregled(); await migrirajOpremu(); })();
  pripremiKorekcije();
  potrosniRute.pripremi();
  oprema.pripremi();
  kioskPracenje.pripremi();
  utovar.pripremi();
  montaza.pripremi();
  nesukladnosti.pripremi();
  pracenje.pripremi();
  dijeloviKupaonica.pripremi();
  pracenje.pokreniZvonce();
  dokumentiZ.pripremi();
  ulazniRacuni.pripremi();
  izlazniRacuni.pripremi();
  konplastPrimke.pripremi();
  razduzenje.pripremi();
  kpi.pripremi();
  izvodi.pripremi();
  racuniKnjige.pripremi();
  ktoStanje.pripremi();
  mostVeza.pripremi().then(() => { dokumentiProjekta.pripremi(); mapePonuda.pripremi(); });
  pripremiAktivnost();
  setInterval(pripremiAktivnost, 6 * 60 * 60 * 1000);
  provjeriAutoOdjavu();
  setInterval(provjeriAutoOdjavu, 15 * 60 * 1000);
  podijeliZaboravljeneProgrameRezanja();
  setInterval(podijeliZaboravljeneProgrameRezanja, 15 * 60 * 1000);
});
