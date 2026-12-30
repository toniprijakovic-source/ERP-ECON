// Lažni "pg" sa stanjem u memoriji — za testove, nikakva veza prema stvarnoj bazi. app_data je Map, a početni podaci dolaze iz datoteke SEED_FILE.
// Podržava samo upite koje poslužitelj koristi za ključeve app_data (SELECT, INSERT … ON CONFLICT, UPDATE); sve ostalo (DDL, druge tablice) vraća prazno.
// Zaključavanje (FOR UPDATE) ovdje ne postoji, pa testovi ne mogu dokazati istodobnost — ona se oslanja na zaključavanje retka u pravoj bazi.
const store = process.env.SEED_FILE ? JSON.parse(require("fs").readFileSync(process.env.SEED_FILE, "utf8")) : {};
const odgovor = (rows) => ({ rows, rowCount: rows.length });
// Tablica potrosni_dnevnik (potrosni-rute.js): ovdje se oponašaju samo upiti koje ta ruta šalje (unos, provjera zahtjeva, razdoblje, radnik, jedan zapis, storno).
const dnevnikPM = [];
// Tablica kiosk_signal (kiosk-pracenje.js): signal (upsert), popis ID-eva, popis za pregled, preimenovanje i brisanje.
const kioskSignali = [];
// Tablica utovar_slike (utovar.js): unos, redni broj, brojanje, popis projekta, jedna slika, brisanje, red za most i potvrde mosta.
const utovarSlike = [];
// Tablice montaza_pozicije i montaza_slike (montaza.js).
const montazaPoz = [];
const montazaSlike = [];
// Tablice most_zadaci i most_stanje (most-veza.js): red zadataka mosta i stanje servera. Početno stanje servera može doći iz
// SEED_FILE pod ključem __mostStanje ({ kljuc: { vrijednost, azurirano } }) — npr. stari kontakt mosta za provjeru upozorenja.
const mostZadaci = [];
const mostStanje = new Map(Object.entries(store.__mostStanje || {}));
delete store.__mostStanje;
const mostDogadaji = [];
// Tablice nesukladnosti (nesukladnosti.js).
const nsZapisi = [];
const nsSlike = [];
const nsPdf = new Map();
const nsPostavke = new Map();
const nsJavni = (x) => ({ ...x, podaci: klon(x.podaci) });
// Tablica dokumenti_z (dokumenti-z.js).
const dokumentiZ = [];
// Tablice ulaznih računa (ulazni-racuni.js).
const urRacuni = [];
const urTroskovi = new Map();
const urPostavke = new Map();
// Tablice izlaznih računa (izlazni-racuni.js). Početni računi mogu doći iz SEED_FILE pod ključem __izlazniRacuni (retci kao u tablici).
const irRacuni = Array.isArray(store.__izlazniRacuni) ? store.__izlazniRacuni : [];
delete store.__izlazniRacuni;
const kpPrimke = []; // konplast_primke (konplast-primke.js)
const irPostavke = new Map();
// Tablica razduzenja (razduzenje.js). Početni mjeseci mogu doći iz SEED_FILE pod ključem __razduzenja ([{ kljuc, zakljucano, podaci }]).
const razduzenja = new Map((Array.isArray(store.__razduzenja) ? store.__razduzenja : []).map((r) => [r.kljuc, { kljuc: r.kljuc, podaci: r.podaci || {}, zakljucano: !!r.zakljucano, izmijenjeno: r.izmijenjeno || new Date().toISOString(), izmijenio: "uvoz" }]));
delete store.__razduzenja;
// Tablica obracun_projekta (obracun.js). Početni obračuni mogu doći iz SEED_FILE pod ključem __obracuni ({ projektId: podaci }).
const obracuni = new Map(Object.entries(store.__obracuni || {}).map(([k, v]) => [k, { projekt_id: k, podaci: v, verzija: 1, izmijenjeno: new Date().toISOString(), izmijenio: "uvoz" }]));
delete store.__obracuni;
// Tablica obracun_prilozi (obracun.js): prilozi obračunskih listova (bajtovi u memoriji).
const obPrilozi = [];
// Tablice izvoz_racuni i izvoz_skenovi (fakture-izvoz.js): izrađeni Rechnungi (PDF u memoriji) i skenovi koji čekaju most.
const izvozRacuni = [];
const izvozSkenovi = [];
// Tablica kupaonice_datoteke (kupaonice-plan.js): planovi proizvodnje kupaonica i Typenaufstellung.
const kupDatoteke = [];
let kupBrojac = 0;
// Tablice praćenja izrade (pracenje.js): datoteke (SheetMetal / nest), postavke, kvačice nestova, zapisi savijanja.
const prDat = [];
const prPost = new Map();
const prKv = [];
const prZap = [];
let prBrojac = 0;
const prVrijeme = () => new Date(Date.now() + ++prBrojac).toISOString();
// Tablica kupaonice_dijelovi (kupaonice-dijelovi.js): gotovost dijelova kupaonica po naljepnici (pod, stranice, krov).
const kupDijelovi = [];
// Tablice bankovni_izvodi i bankovni_izvodi_postavke (izvodi.js): izvodi (jedinstvena oznaka) i postavke (pristup, stanje mosta).
const bankIzvodi = Array.isArray(store.__bankovniIzvodi) ? store.__bankovniIzvodi : []; // početni izvodi: SEED_FILE __bankovniIzvodi
delete store.__bankovniIzvodi;
const bankPostavke = new Map();
// Tablice knjige_izvori i racuni_postavke (racuni-knjige.js).
const knjige = new Map((Array.isArray(store.__knjige) ? store.__knjige : []).map((k) => [`${k.vrsta}|${k.godina}`, { datoteka: "", izmijenjeno_datoteke: "", sazetak: "", primljeno: new Date().toISOString(), ...k }])); // SEED_FILE __knjige
delete store.__knjige;
// Tablice kto_povijest, kto_plan, kto_postavke (kto-stanje.js). Povijest iz SEED_FILE __ktoPovijest ([{ racun, godina, rb, podaci }]).
const ktoPovijest = Array.isArray(store.__ktoPovijest) ? store.__ktoPovijest : [];
delete store.__ktoPovijest;
const ktoPlan = new Map();
const ktoPostavke = new Map();
const racPostavke = new Map();

// Tablice oprema i oprema_dogadaji (oprema.js): strojevi i alat. Početne stavke mogu doći iz SEED_FILE pod ključem __oprema (retci kao u tablici).
const opStavke = (Array.isArray(store.__oprema) ? store.__oprema : []).map((x) => ({ verzija: 1, izmijenjeno: new Date().toISOString(), ...x }));
delete store.__oprema;
const opDogadaji = [];
const opServisi = [];
const opPrilozi = [];
let opSat = 0;

const klon = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
async function query(sql, params = []) {
  const s = String(sql);
  if (/^\s*(BEGIN|COMMIT|ROLLBACK)/.test(s)) return odgovor([]);
  // Strojevi i alat (oprema.js).
  const opRed = (x) => ({ id: x.id, inv: x.inv, vrsta: x.vrsta, status: x.status, podaci: klon(x.podaci), verzija: x.verzija, izmijenjeno: x.izmijenjeno, mapa_z: x.mapa_z || "", mapa_greska: x.mapa_greska || "" });
  if (/FROM oprema ORDER BY inv_kljuc/.test(s)) return odgovor([...opStavke].sort((a, b) => a.inv_kljuc.localeCompare(b.inv_kljuc)).map(opRed));
  if (/FROM oprema WHERE id = \$1/.test(s)) return odgovor(opStavke.filter((x) => x.id === params[0]).map(opRed));
  if (/^\s*SELECT id FROM oprema WHERE inv_kljuc = \$1/.test(s)) return odgovor(opStavke.filter((x) => x.inv_kljuc === params[0]).map((x) => ({ id: x.id })));
  if (/^\s*SELECT inv FROM oprema\s*$/.test(s)) return odgovor(opStavke.map((x) => ({ inv: x.inv })));
  if (/^\s*SELECT inv_kljuc FROM oprema\s*$/.test(s)) return odgovor(opStavke.map((x) => ({ inv_kljuc: x.inv_kljuc })));
  if (/^\s*SELECT count\(\*\)::int AS n FROM oprema\s*$/.test(s)) return odgovor([{ n: opStavke.length }]);
  if (/SELECT to_regclass\('public\.oprema'\)/.test(s)) return odgovor([{ t: "oprema" }]);
  if (/^\s*INSERT INTO oprema \(/.test(s)) {
    const [id, inv, inv_kljuc, vrsta, status, podaci, kreirao] = params;
    if (opStavke.some((x) => x.inv_kljuc === inv_kljuc)) throw new Error("duplicate key value violates unique constraint idx_oprema_inv");
    const x = { id, inv, inv_kljuc, vrsta, status, podaci: JSON.parse(podaci), verzija: 1, kreirao, izmijenio: kreirao, izmijenjeno: new Date().toISOString() };
    opStavke.push(x);
    return odgovor([opRed(x)]);
  }
  if (/^\s*UPDATE oprema SET inv = \$2/.test(s)) {
    const x = opStavke.find((y) => y.id === params[0] && y.verzija === params[7]);
    if (!x) return odgovor([]);
    if (opStavke.some((y) => y.id !== x.id && y.inv_kljuc === params[2])) throw new Error("duplicate key value violates unique constraint idx_oprema_inv");
    Object.assign(x, { inv: params[1], inv_kljuc: params[2], vrsta: params[3], status: params[4], podaci: JSON.parse(params[5]), izmijenio: params[6], verzija: x.verzija + 1, izmijenjeno: new Date().toISOString() });
    return odgovor([opRed(x)]);
  }
  if (/^\s*INSERT INTO oprema_dogadaji/.test(s)) { opDogadaji.push({ id: params[0], oprema_id: params[1], vrsta: params[2], opis: params[3], podaci: JSON.parse(params[4]), korisnik_id: params[5], korisnik: params[6], vrijeme: new Date(Date.now() + ++opSat).toISOString() }); return odgovor([{}]); }
  if (/^\s*SELECT id, inv, vrsta, status, podaci, verzija, izmijenjeno, mapa_z, mapa_greska FROM oprema WHERE inv_kljuc = \$1/.test(s)) return odgovor(opStavke.filter((x) => x.inv_kljuc === params[0]).map(opRed));
  if (/^\s*UPDATE oprema SET status = \$2/.test(s)) { const x = opStavke.find((y) => y.id === params[0]); if (!x) return odgovor([]); Object.assign(x, { status: params[1], izmijenio: params[2], verzija: x.verzija + 1, izmijenjeno: new Date().toISOString() }); return odgovor([opRed(x)]); }
  // Dokumenti i mape strojeva (oprema.js, faza 3).
  const pRed = (x) => ({ id: x.id, oprema_id: x.oprema_id, vrsta: x.vrsta, naziv: x.naziv, mime: x.mime, velicina: x.velicina, dodano: x.dodano, dodao: x.dodao, z_status: x.z_status, z_putanja: x.z_putanja, z_greska: x.z_greska });
  if (/^\s*INSERT INTO oprema_prilozi/.test(s)) { const [id, oprema_id, vrsta, naziv, mime, velicina, sadrzaj, dodao] = params; opPrilozi.push({ id, oprema_id, vrsta, naziv, mime, velicina, sadrzaj: Buffer.from(sadrzaj), dodao, dodano: new Date(Date.now() + ++opSat).toISOString(), z_status: "ceka", z_putanja: "", z_greska: "", z_pokusaja: 0, z_pokusaj: null }); return odgovor([]); }
  if (/FROM oprema_prilozi WHERE oprema_id = \$1/.test(s)) return odgovor(opPrilozi.filter((x) => x.oprema_id === params[0]).sort((a, b) => b.dodano.localeCompare(a.dodano)).map(pRed));
  if (/^\s*SELECT id, oprema_id, vrsta, naziv, mime, sadrzaj, z_status FROM oprema_prilozi WHERE id = \$1/.test(s)) return odgovor(opPrilozi.filter((x) => x.id === params[0]).map((x) => ({ ...pRed(x), sadrzaj: x.sadrzaj })));
  if (/^\s*DELETE FROM oprema_prilozi WHERE id = \$1/.test(s)) { const i = opPrilozi.findIndex((x) => x.id === params[0]); if (i >= 0) opPrilozi.splice(i, 1); return odgovor([]); }
  if (/^\s*UPDATE oprema_prilozi SET z_status = 'ceka'/.test(s)) { const x = opPrilozi.find((y) => y.id === params[0] && y.z_status === "greska"); if (x) Object.assign(x, { z_status: "ceka", z_pokusaja: 0, z_pokusaj: null, z_greska: "" }); return odgovor([]); }
  if (/^\s*UPDATE oprema_prilozi SET z_status = 'spremljeno'/.test(s)) { const x = opPrilozi.find((y) => y.id === params[0]); if (x) Object.assign(x, { z_status: "spremljeno", z_putanja: params[1], z_greska: "" }); return odgovor([]); }
  if (/^\s*UPDATE oprema_prilozi SET z_pokusaja = z_pokusaja \+ 1/.test(s)) { const x = opPrilozi.find((y) => y.id === params[0]); if (x) { x.z_pokusaja += 1; x.z_pokusaj = new Date().toISOString(); x.z_greska = params[1]; if (x.z_pokusaja >= 12) x.z_status = "greska"; } return odgovor([]); }
  // u lažnom pg-u nema čekanja između pokušaja (pravi upit pita "starije od 30 / 10 minuta")
  if (/FROM oprema o WHERE o\.mapa_z = ''/.test(s)) return odgovor(opStavke.filter((o) => !o.mapa_z && ((o.vrsta === "stroj" && o.status !== "rashodovan") || opPrilozi.some((p) => p.oprema_id === o.id && p.z_status === "ceka"))).sort((a, b) => a.inv_kljuc.localeCompare(b.inv_kljuc)).slice(0, 50).map((o) => ({ id: o.id, inv: o.inv, vrsta: o.vrsta, naziv: o.podaci?.naziv || null })));
  if (/^\s*UPDATE oprema SET mapa_z = \$2/.test(s)) { const o = opStavke.find((y) => y.id === params[0]); if (o) Object.assign(o, { mapa_z: params[1], mapa_greska: "" }); return odgovor([]); }
  if (/^\s*UPDATE oprema SET mapa_greska = \$2/.test(s)) { const o = opStavke.find((y) => y.id === params[0] && !y.mapa_z); if (o) o.mapa_greska = params[1]; return odgovor([]); }
  if (/FROM oprema_prilozi p JOIN oprema o/.test(s)) return odgovor(opPrilozi.filter((p) => p.z_status === "ceka" && opStavke.find((o) => o.id === p.oprema_id)?.mapa_z).slice(0, 20).map((p) => ({ id: p.id, naziv: p.naziv, velicina: p.velicina, mapa_z: opStavke.find((o) => o.id === p.oprema_id).mapa_z })));
  if (/^\s*INSERT INTO oprema_servisi/.test(s)) {
    const [id, oprema_id, datum, zaposlenik_id, zaposlenik, vrsta, sati, dijelovi, dijelovi_opis, opis, stanje_nakon, izvor, zahtjev_id, trosak, dobavljac, racun, korisnik_id, korisnik] = params;
    if (zahtjev_id && opServisi.some((x) => x.zahtjev_id === zahtjev_id)) throw new Error("duplicate key value violates unique constraint idx_oprema_servisi_zahtjev");
    opServisi.push({ id, oprema_id, datum, zaposlenik_id, zaposlenik, vrsta, sati: String(sati), dijelovi, dijelovi_opis, opis, stanje_nakon, izvor, zahtjev_id, trosak: trosak == null ? null : String(trosak), dobavljac, racun, korisnik_id, korisnik, storno: false, vrijeme: new Date(Date.now() + ++opSat).toISOString() });
    return odgovor([]);
  }
  if (/FROM oprema_servisi WHERE zahtjev_id = \$1/.test(s)) return odgovor(opServisi.filter((x) => x.zahtjev_id === params[0]).map(klon));
  if (/FROM oprema_servisi WHERE id = \$1/.test(s)) return odgovor(opServisi.filter((x) => x.id === params[0]).map(klon));
  if (/^\s*UPDATE oprema_servisi SET storno = true/.test(s)) { const x = opServisi.find((y) => y.id === params[0] && !y.storno); if (x) Object.assign(x, { storno: true, storno_korisnik: params[1] }); return odgovor(x ? [{}] : []); }
  const poDatumu = (a, b) => b.datum.localeCompare(a.datum) || b.vrijeme.localeCompare(a.vrijeme);
  if (/FROM oprema_servisi s JOIN oprema o/.test(s)) return odgovor(opServisi.filter((x) => x.datum >= params[0] && x.datum <= params[1]).sort(poDatumu).map((x) => { const o = opStavke.find((y) => y.id === x.oprema_id) || {}; return { ...klon(x), inv: o.inv, oprema_vrsta: o.vrsta, naziv: o.podaci?.naziv || null }; }));
  if (/FROM oprema_servisi WHERE oprema_id = \$1/.test(s)) return odgovor(opServisi.filter((x) => x.oprema_id === params[0]).sort(poDatumu).map(klon));
  if (/FROM oprema_dogadaji WHERE oprema_id = \$1/.test(s)) return odgovor(opDogadaji.filter((x) => x.oprema_id === params[0]).sort((a, b) => b.vrijeme.localeCompare(a.vrijeme)).slice(0, 300).map(klon));
  if (/^\s*INSERT INTO most_zadaci/.test(s)) {
    const [id, vrsta, projekt_id, podaci, kreirao, kreirao_ime, samoCita] = params;
    if (!samoCita && mostZadaci.some((z) => z.projekt_id === projekt_id && !["xrechnung-popis", "izvoz-skenovi"].includes(z.vrsta) && ["Čeka", "Obrada"].includes(z.status))) return odgovor([]);
    const kreirano = new Date().toISOString();
    mostZadaci.push({ id, vrsta, projekt_id, status: "Čeka", podaci: JSON.parse(podaci), kreirao, kreirao_ime, kreirano, preuzeto: null, zavrseno: null, rezultat: null });
    return odgovor([{ kreirano }]);
  }
  if (/FROM most_zadaci WHERE vrsta NOT LIKE 'izvoz-%' ORDER BY kreirano DESC LIMIT 30/.test(s)) return odgovor([...mostZadaci].filter((z) => !z.vrsta.startsWith("izvoz-")).reverse().slice(0, 30).map((z) => klon(z)));
  if (/FROM most_zadaci\s+WHERE vrsta IN \('izvoz-rechnung'/.test(s)) return odgovor([...mostZadaci].filter((z) => ["izvoz-rechnung", "izvoz-skenovi", "izvoz-sken", "xrechnung"].includes(z.vrsta)).reverse().map((z) => klon(z)));
  if (/^\s*SELECT vrijednost FROM most_stanje WHERE kljuc = 'kontakt'/.test(s)) return odgovor(mostStanje.has("kontakt") ? [{ vrijednost: klon(mostStanje.get("kontakt").vrijednost) }] : []);
  // Fakture-IZVOZ (fakture-izvoz.js).
  if (/^\s*SELECT projekt_id, podaci, verzija FROM obracun_projekta\s*$/.test(s)) return odgovor([...obracuni.values()].map(klon));
  if (/^\s*SELECT id, projekt_id, list_id, vrsta, naziv FROM obracun_prilozi\s*$/.test(s)) return odgovor(obPrilozi.map(({ sadrzaj, ...p }) => ({ ...p })));
  if (/FROM izlazni_racuni WHERE vrsta = 'racun' AND datum >= \(now\(\) - interval '400 days'\)/.test(s)) { const od = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10); return odgovor(irRacuni.filter((x) => x.vrsta === "racun" && x.datum >= od).map((x) => ({ podaci: klon(x.podaci) }))); }
  if (/^\s*INSERT INTO izvoz_racuni/.test(s)) { if (izvozRacuni.some((x) => x.broj === params[4])) throw new Error("duplicate key value violates unique constraint idx_izvoz_racuni_broj"); izvozRacuni.push({ id: params[0], projekt_id: params[1], vrsta: params[2], izvor_id: params[3], broj: params[4], datum: params[5], iznos: params[6], podaci: JSON.parse(params[7]), pdf: Buffer.from(params[8]), kreirao: params[9], kreirano: new Date().toISOString() }); return odgovor([{}]); }
  if (/^\s*SELECT id, projekt_id, izvor_id FROM izvoz_racuni WHERE broj = \$1/.test(s)) return odgovor(izvozRacuni.filter((x) => x.broj === params[0]).map(({ id, projekt_id, izvor_id }) => ({ id, projekt_id, izvor_id })));
  if (/^\s*SELECT id, projekt_id, vrsta, podaci FROM izvoz_racuni WHERE broj = \$1/.test(s)) return odgovor(izvozRacuni.filter((x) => x.broj === params[0]).map((x) => ({ id: x.id, projekt_id: x.projekt_id, vrsta: x.vrsta, podaci: klon(x.podaci) })));
  if (/^\s*SELECT id, projekt_id, vrsta, izvor_id, broj, datum, iznos, podaci, kreirao, kreirano, octet_length\(pdf\) AS velicina FROM izvoz_racuni/.test(s)) return odgovor([...izvozRacuni].reverse().map(({ pdf, ...x }) => ({ ...klon(x), velicina: pdf.length })));
  if (/^\s*SELECT broj, pdf FROM izvoz_racuni WHERE id = \$1/.test(s)) return odgovor(izvozRacuni.filter((x) => x.id === params[0]).map((x) => ({ broj: x.broj, pdf: x.pdf })));
  if (/^\s*SELECT pdf FROM izvoz_racuni WHERE id = \$1/.test(s)) return odgovor(izvozRacuni.filter((x) => x.id === params[0]).map((x) => ({ pdf: x.pdf })));
  if (/^\s*SELECT projekt_id, broj, podaci FROM izvoz_racuni WHERE id = \$1/.test(s)) return odgovor(izvozRacuni.filter((x) => x.id === params[0]).map((x) => ({ projekt_id: x.projekt_id, broj: x.broj, podaci: klon(x.podaci) })));
  if (/^\s*DELETE FROM izvoz_racuni WHERE id = \$1/.test(s)) { const i = izvozRacuni.findIndex((x) => x.id === params[0]); if (i >= 0) izvozRacuni.splice(i, 1); return { rows: [], rowCount: i >= 0 ? 1 : 0 }; }
  if (/^\s*INSERT INTO izvoz_skenovi/.test(s)) { izvozSkenovi.push({ id: params[0], projekt_id: params[1], oznaka: params[2], mime: params[3], sadrzaj: Buffer.from(params[4]), dodao: params[5], dodano: new Date().toISOString() }); return odgovor([{}]); }
  if (/^\s*SELECT id, projekt_id, oznaka, mime, dodao, dodano FROM izvoz_skenovi/.test(s)) return odgovor(izvozSkenovi.map(({ sadrzaj, ...x }) => ({ ...x })));
  if (/^\s*SELECT mime, sadrzaj FROM izvoz_skenovi WHERE id = \$1/.test(s)) return odgovor(izvozSkenovi.filter((x) => x.id === params[0]).map((x) => ({ mime: x.mime, sadrzaj: x.sadrzaj })));
  if (/^\s*DELETE FROM izvoz_skenovi WHERE id = \$1/.test(s)) { const i = izvozSkenovi.findIndex((x) => x.id === params[0]); if (i >= 0) izvozSkenovi.splice(i, 1); return { rows: [], rowCount: i >= 0 ? 1 : 0 }; }
  if (/^\s*UPDATE most_zadaci SET status = 'Greška'[^]*status = 'Obrada' AND preuzeto/.test(s)) { const n = mostZadaci.filter((z) => z.status === "Obrada" && Date.parse(z.preuzeto) < Date.now() - 10 * 60000); n.forEach((z) => { z.status = "Greška"; z.zavrseno = new Date().toISOString(); z.rezultat = JSON.parse(params[0]); }); return odgovor(n.map(() => ({}))); }
  if (/^\s*UPDATE most_zadaci SET status = 'Greška'[^]*status = 'Čeka' AND kreirano/.test(s)) { const n = mostZadaci.filter((z) => z.status === "Čeka" && Date.parse(z.kreirano) < Date.now() - 24 * 3600000); n.forEach((z) => { z.status = "Greška"; z.zavrseno = new Date().toISOString(); z.rezultat = JSON.parse(params[0]); }); return odgovor(n.map(() => ({}))); }
  if (/^\s*UPDATE most_zadaci SET status = 'Obrada', preuzeto = now\(\) WHERE status = 'Čeka' RETURNING/.test(s)) { const n = mostZadaci.filter((z) => z.status === "Čeka"); n.forEach((z) => { z.status = "Obrada"; z.preuzeto = new Date().toISOString(); }); return odgovor(n.map((z) => ({ id: z.id, vrsta: z.vrsta, podaci: klon(z.podaci), kreirano: z.kreirano }))); }
  if (/^\s*UPDATE most_zadaci SET status = \$2, zavrseno = now\(\), rezultat = \$3::jsonb WHERE id = \$1/.test(s)) { const z = mostZadaci.find((y) => y.id === params[0]); if (z) { z.status = params[1]; z.zavrseno = new Date().toISOString(); z.rezultat = JSON.parse(params[2]); } return odgovor(z ? [{}] : []); }
  if (/^\s*UPDATE most_zadaci SET status = 'Otkazano'/.test(s)) { const z = mostZadaci.find((y) => y.id === params[0] && y.status === "Čeka"); if (z) { z.status = "Otkazano"; z.zavrseno = new Date().toISOString(); } return odgovor(z ? [{}] : []); }
  if (/^\s*SELECT status FROM most_zadaci WHERE id = \$1/.test(s)) return odgovor(mostZadaci.filter((z) => z.id === params[0]).map((z) => ({ status: z.status })));
  if (/^\s*SELECT status, count\(\*\)::int AS n FROM most_zadaci/.test(s)) { const m = {}; mostZadaci.forEach((z) => { m[z.status] = (m[z.status] || 0) + 1; }); return odgovor(Object.entries(m).map(([status, n]) => ({ status, n }))); }
  if (/^\s*INSERT INTO most_stanje/.test(s)) { mostStanje.set(params[0], { vrijednost: JSON.parse(params[1]), azurirano: new Date().toISOString() }); return odgovor([{}]); }
  if (/^\s*SELECT kljuc, vrijednost, azurirano FROM most_stanje/.test(s)) return odgovor([...mostStanje.entries()].map(([kljuc, x]) => ({ kljuc, vrijednost: klon(x.vrijednost), azurirano: x.azurirano })));
  if (/^\s*SELECT vrijednost FROM most_stanje WHERE kljuc = \$1/.test(s)) return odgovor(mostStanje.has(params[0]) ? [{ vrijednost: klon(mostStanje.get(params[0]).vrijednost) }] : []);
  // Tablica most_dogadaji (dokumenti-projekta.js): promjene u mapama projekata.
  if (/^\s*INSERT INTO most_dogadaji/.test(s)) { mostDogadaji.push({ id: params[0], projekt_id: params[1], vrsta: params[2], podaci: JSON.parse(params[3]), primatelji: JSON.parse(params[4]), vrijeme: new Date(Date.now() + mostDogadaji.length).toISOString(), potvrdio: null, potvrdeno: null, napomena: "" }); return odgovor([{}]); }
  if (/^\s*SELECT [^]*FROM most_dogadaji WHERE projekt_id = \$1/.test(s)) return odgovor(mostDogadaji.filter((x) => x.projekt_id === params[0]).sort((a, b) => b.vrijeme.localeCompare(a.vrijeme)).slice(0, 100).map(klon));
  if (/^\s*SELECT [^]*FROM most_dogadaji WHERE id = \$1/.test(s)) return odgovor(mostDogadaji.filter((x) => x.id === params[0]).map(klon));
  if (/^\s*UPDATE most_dogadaji SET potvrdio = \$2/.test(s)) { const x = mostDogadaji.find((y) => y.id === params[0] && !y.potvrdeno); if (x) { x.potvrdio = params[1]; x.potvrdeno = new Date().toISOString(); x.napomena = params[2]; } return odgovor(x ? [{}] : []); }
  if (/^\s*INSERT INTO nesukladnosti_postavke/.test(s)) { nsPostavke.set(params[0], params[1]); return odgovor([{}]); }
  if (/FROM nesukladnosti_postavke WHERE kljuc = \$1/.test(s)) return odgovor(nsPostavke.has(params[0]) ? [{ vrijednost: nsPostavke.get(params[0]) }] : []);
  if (/^\s*INSERT INTO nesukladnosti_pdf/.test(s)) { nsPdf.set(params[0], params[1]); return odgovor([{}]); }
  if (/FROM nesukladnosti_pdf WHERE ns_id = \$1/.test(s)) return odgovor(nsPdf.has(params[0]) ? [{ pdf: nsPdf.get(params[0]) }] : []);
  if (/^\s*INSERT INTO nesukladnosti_slike/.test(s)) {
    const [id, ns_id, redni, naziv, vrsta, slika, slicica, kreirao_id, zahtjev_id] = params;
    if (nsSlike.some((x) => x.ns_id === ns_id && x.redni === redni)) throw new Error("duplicate key value violates unique constraint");
    nsSlike.push({ id, ns_id, redni, naziv, vrsta, slika, slicica, kreirao_id, zahtjev_id, kreirano: new Date().toISOString(), spremljeno_z: null, z_putanja: "", z_greska: "", z_pokusaj: null });
    return odgovor([]);
  }
  if (/COALESCE\(MAX\(redni\), 0\) \+ 1 AS sljedeci FROM nesukladnosti_slike/.test(s)) return odgovor([{ sljedeci: Math.max(0, ...nsSlike.filter((x) => x.ns_id === params[0]).map((x) => x.redni)) + 1 }]);
  if (/SELECT COUNT\(\*\) AS n FROM nesukladnosti_slike/.test(s)) return odgovor([{ n: String(nsSlike.filter((x) => x.ns_id === params[0]).length) }]);
  if (/FROM nesukladnosti_slike WHERE zahtjev_id = \$1/.test(s)) return odgovor(nsSlike.filter((x) => x.zahtjev_id === params[0]).map((x) => ({ id: x.id, naziv: x.naziv })));
  if (/FROM nesukladnosti_slike WHERE ns_id = \$1 ORDER BY/.test(s)) return odgovor(nsSlike.filter((x) => x.ns_id === params[0]).sort((a, b) => a.redni - b.redni).map((x) => ({ ...x, slika: undefined, slicica: undefined, ima_slicicu: !!x.slicica })));
  if (/FROM nesukladnosti_slike WHERE id = \$1/.test(s) && /^\s*SELECT/.test(s)) return odgovor(nsSlike.filter((x) => x.id === params[0]).map((x) => ({ ...x })));
  if (/^\s*DELETE FROM nesukladnosti_slike WHERE id = \$1/.test(s)) { const i = nsSlike.findIndex((x) => x.id === params[0]); if (i >= 0) nsSlike.splice(i, 1); return odgovor(i >= 0 ? [{}] : []); }
  if (/FROM nesukladnosti_slike s JOIN nesukladnosti n/.test(s)) return odgovor(nsSlike.filter((x) => !x.spremljeno_z && !x.z_pokusaj).map((x) => ({ x, n: nsZapisi.find((z) => z.id === x.ns_id) })).filter((o) => o.n && o.n.z_ukljuceno).slice(0, 20).map(({ x, n }) => ({ id: x.id, naziv: x.naziv, vrsta: x.vrsta, godina: n.godina, z_mapa: n.z_mapa })));
  if (/^\s*UPDATE nesukladnosti_slike SET spremljeno_z = now\(\)/.test(s)) { const x = nsSlike.find((y) => y.id === params[0]); if (x) { x.spremljeno_z = new Date().toISOString(); x.z_putanja = params[1]; x.z_greska = ""; x.z_pokusaj = x.spremljeno_z; } return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE nesukladnosti_slike SET z_greska/.test(s)) { const x = nsSlike.find((y) => y.id === params[0]); if (x) { x.z_greska = params[1]; x.z_pokusaj = new Date().toISOString(); } return odgovor(x ? [x] : []); }
  if (/^\s*INSERT INTO nesukladnosti \(/.test(s)) {
    const [id, godina, broj, podaci, status, kreirao_id, z_mapa] = params;
    if (nsZapisi.some((x) => x.godina === godina && x.broj === broj)) throw new Error("duplicate key value violates unique constraint");
    const sada = new Date().toISOString();
    nsZapisi.push({ id, godina, broj, podaci: JSON.parse(podaci), status, verzija: 1, kreirano: sada, izmijenjeno: sada, kreirao_id, izmijenio_id: kreirao_id, uvoz: false, z_ukljuceno: true, z_mapa, pdf_verzija: 0, pdf_z_verzija: 0, z_putanja: "", z_greska: "", z_pokusaj: null });
    return odgovor([]);
  }
  if (/COALESCE\(MAX\(broj\), 0\) \+ 1 AS sljedeci FROM nesukladnosti/.test(s)) return odgovor([{ sljedeci: Math.max(0, ...nsZapisi.filter((x) => x.godina === params[0]).map((x) => x.broj)) + 1 }]);
  if (/SELECT DISTINCT godina FROM nesukladnosti/.test(s)) return odgovor([...new Set(nsZapisi.map((x) => x.godina))].sort((a, b) => b - a).map((godina) => ({ godina })));
  if (/FROM nesukladnosti WHERE godina = \$1 ORDER BY broj DESC/.test(s)) return odgovor(nsZapisi.filter((x) => x.godina === params[0]).sort((a, b) => b.broj - a.broj).map((x) => ({ ...nsJavni(x), slika: String(nsSlike.filter((y) => y.ns_id === x.id).length) })));
  if (/FROM nesukladnosti WHERE id = \$1/.test(s) && /^\s*SELECT/.test(s)) return odgovor(nsZapisi.filter((x) => x.id === params[0]).map(nsJavni));
  if (/FROM nesukladnosti WHERE status NOT IN/.test(s)) return odgovor(nsZapisi.filter((x) => !["Zatvorena", "Poništena"].includes(x.status)).map(nsJavni));
  if (/FROM nesukladnosti WHERE z_ukljuceno AND pdf_verzija > pdf_z_verzija/.test(s)) return odgovor(nsZapisi.filter((x) => x.z_ukljuceno && x.pdf_verzija > x.pdf_z_verzija && !x.z_pokusaj).slice(0, 10).map(nsJavni));
  if (/^\s*UPDATE nesukladnosti SET podaci = \$2/.test(s)) { const x = nsZapisi.find((y) => y.id === params[0] && y.verzija === params[4]); if (x) { x.podaci = JSON.parse(params[1]); x.status = params[2]; x.verzija += 1; x.izmijenjeno = new Date().toISOString(); x.izmijenio_id = params[3]; } return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE nesukladnosti SET pdf_verzija = pdf_verzija \+ 1/.test(s)) { const x = nsZapisi.find((y) => y.id === params[0]); if (x) { x.pdf_verzija += 1; x.z_pokusaj = null; } return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE nesukladnosti SET z_ukljuceno = true/.test(s)) { const x = nsZapisi.find((y) => y.id === params[0]); if (x) x.z_ukljuceno = true; return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE nesukladnosti SET pdf_z_verzija = GREATEST/.test(s)) { const x = nsZapisi.find((y) => y.id === params[0]); if (x) { x.pdf_z_verzija = Math.max(x.pdf_z_verzija, params[1]); x.z_putanja = params[2]; x.z_greska = ""; x.z_pokusaj = new Date().toISOString(); } return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE nesukladnosti SET z_greska/.test(s)) { const x = nsZapisi.find((y) => y.id === params[0]); if (x) { x.z_greska = params[1]; x.z_pokusaj = new Date().toISOString(); } return odgovor(x ? [x] : []); }
  if (/^\s*INSERT INTO montaza_pozicije/.test(s)) {
    const [projekt_id, mapa, oznaka, poredak] = params;
    if (montazaPoz.some((x) => x.projekt_id === projekt_id && x.mapa === mapa)) return odgovor([]);
    montazaPoz.push({ projekt_id, mapa, oznaka, poredak, kreirano: new Date().toISOString(), montirano: null });
    return odgovor([{}]);
  }
  if (/SELECT COALESCE\(MAX\(poredak\), 0\) AS m FROM montaza_pozicije/.test(s)) return odgovor([{ m: Math.max(0, ...montazaPoz.filter((x) => x.projekt_id === params[0]).map((x) => x.poredak)) }]);
  if (/FROM montaza_pozicije WHERE projekt_id = \$1 ORDER BY/.test(s)) return odgovor(montazaPoz.filter((x) => x.projekt_id === params[0]).sort((a, b) => a.poredak - b.poredak || a.oznaka.localeCompare(b.oznaka)).map((x) => ({ ...x })));
  if (/FROM montaza_pozicije WHERE projekt_id = \$1 AND mapa = \$2/.test(s) && /^\s*SELECT/.test(s)) return odgovor(montazaPoz.filter((x) => x.projekt_id === params[0] && x.mapa === params[1]).map((x) => ({ ...x })));
  if (/^\s*DELETE FROM montaza_pozicije/.test(s)) { const i = montazaPoz.findIndex((x) => x.projekt_id === params[0] && x.mapa === params[1]); if (i >= 0) montazaPoz.splice(i, 1); return odgovor(i >= 0 ? [{}] : []); }
  if (/^\s*UPDATE montaza_pozicije SET montirano = now\(\)/.test(s)) { const x = montazaPoz.find((y) => y.projekt_id === params[0] && y.mapa === params[1]); if (x) x.montirano = new Date().toISOString(); return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE montaza_pozicije SET montirano = NULL/.test(s)) { const x = montazaPoz.find((y) => y.projekt_id === params[0] && y.mapa === params[1]); if (x) x.montirano = null; return odgovor(x ? [x] : []); }
  if (/^\s*INSERT INTO montaza_slike/.test(s)) {
    const [id, projekt_id, projekt_sifra, mapa, oznaka, datum, redni, naziv, velicina, slika, slicica, zahtjev_id] = params;
    if (montazaSlike.some((x) => x.projekt_id === projekt_id && x.mapa === mapa && x.datum === datum && x.redni === redni)) throw new Error("duplicate key value violates unique constraint");
    montazaSlike.push({ id, projekt_id, projekt_sifra, mapa, oznaka, datum, redni, naziv, velicina, slika, slicica, zahtjev_id, kreirano: new Date().toISOString(), spremljeno_z: null, z_putanja: "", z_greska: "", z_pokusaj: null });
    return odgovor([]);
  }
  if (/SELECT COALESCE\(MAX\(redni\), 0\) \+ 1 AS sljedeci FROM montaza_slike/.test(s)) return odgovor([{ sljedeci: Math.max(0, ...montazaSlike.filter((x) => x.projekt_id === params[0] && x.mapa === params[1] && x.datum === params[2]).map((x) => x.redni)) + 1 }]);
  if (/SELECT COUNT\(\*\) AS n FROM montaza_slike/.test(s)) return odgovor([{ n: String(montazaSlike.filter((x) => x.projekt_id === params[0] && x.mapa === params[1]).length) }]);
  if (/FROM montaza_slike WHERE zahtjev_id = \$1/.test(s)) return odgovor(montazaSlike.filter((x) => x.zahtjev_id === params[0]).map((x) => ({ id: x.id, redni: x.redni, naziv: x.naziv })));
  if (/FROM montaza_slike WHERE id = \$1/.test(s) && /^\s*SELECT/.test(s)) return odgovor(montazaSlike.filter((x) => x.id === params[0]).map((x) => ({ ...x })));
  if (/FROM montaza_slike WHERE projekt_id = \$1 ORDER BY/.test(s)) return odgovor(montazaSlike.filter((x) => x.projekt_id === params[0]).sort((a, b) => a.mapa.localeCompare(b.mapa) || a.datum.localeCompare(b.datum) || a.redni - b.redni).map((x) => ({ ...x, slika: undefined, slicica: undefined, ima_original: !!x.slika })));
  if (/^\s*DELETE FROM montaza_slike WHERE id = \$1/.test(s)) { const i = montazaSlike.findIndex((x) => x.id === params[0]); if (i >= 0) montazaSlike.splice(i, 1); return odgovor(i >= 0 ? [{}] : []); }
  if (/FROM montaza_slike WHERE spremljeno_z IS NULL AND slika IS NOT NULL/.test(s)) return odgovor(montazaSlike.filter((x) => !x.spremljeno_z && x.slika && !x.z_pokusaj).slice(0, 20).map((x) => ({ ...x, slika: undefined, slicica: undefined })));
  if (/^\s*UPDATE montaza_slike SET spremljeno_z = now\(\)/.test(s)) { const x = montazaSlike.find((y) => y.id === params[0]); if (x) { x.spremljeno_z = new Date().toISOString(); x.z_putanja = params[1]; x.z_greska = ""; x.z_pokusaj = x.spremljeno_z; } return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE montaza_slike SET z_greska/.test(s)) { const x = montazaSlike.find((y) => y.id === params[0]); if (x) { x.z_greska = params[1]; x.z_pokusaj = new Date().toISOString(); } return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE montaza_slike SET slika = NULL/.test(s)) return odgovor([]);
  if (/^\s*INSERT INTO utovar_slike/.test(s)) {
    const [id, otpremnica_id, otpremnica_broj, projekt_id, projekt_sifra, datum, redni, naziv, velicina, slika, slicica, zahtjev_id] = params;
    if (utovarSlike.some((x) => x.otpremnica_id === otpremnica_id && x.datum === datum && x.redni === redni)) throw new Error("duplicate key value violates unique constraint");
    utovarSlike.push({ id, otpremnica_id, otpremnica_broj, projekt_id, projekt_sifra, datum, redni, naziv, velicina, slika, slicica, zahtjev_id, kreirano: new Date().toISOString(), spremljeno_z: null, z_putanja: "", z_greska: "", z_pokusaj: null });
    return odgovor([]);
  }
  if (/SELECT COALESCE\(MAX\(redni\), 0\) \+ 1 AS sljedeci FROM utovar_slike/.test(s)) return odgovor([{ sljedeci: Math.max(0, ...utovarSlike.filter((x) => x.otpremnica_id === params[0] && x.datum === params[1]).map((x) => x.redni)) + 1 }]);
  if (/SELECT COUNT\(\*\) AS n FROM utovar_slike/.test(s)) return odgovor([{ n: String(utovarSlike.filter((x) => x.otpremnica_id === params[0]).length) }]);
  if (/FROM utovar_slike WHERE zahtjev_id = \$1/.test(s)) return odgovor(utovarSlike.filter((x) => x.zahtjev_id === params[0]).map((x) => ({ id: x.id, redni: x.redni, naziv: x.naziv })));
  if (/FROM utovar_slike WHERE id = \$1/.test(s) && /^\s*SELECT/.test(s)) return odgovor(utovarSlike.filter((x) => x.id === params[0]).map((x) => ({ ...x })));
  if (/FROM utovar_slike WHERE projekt_id = \$1/.test(s)) return odgovor(utovarSlike.filter((x) => x.projekt_id === params[0]).sort((a, b) => b.datum.localeCompare(a.datum) || a.otpremnica_broj.localeCompare(b.otpremnica_broj) || a.redni - b.redni).map((x) => ({ ...x, slika: undefined, slicica: undefined, ima_original: !!x.slika })));
  if (/^\s*DELETE FROM utovar_slike WHERE id = \$1/.test(s)) { const i = utovarSlike.findIndex((x) => x.id === params[0]); if (i >= 0) utovarSlike.splice(i, 1); return odgovor(i >= 0 ? [{}] : []); }
  if (/FROM utovar_slike WHERE spremljeno_z IS NULL AND slika IS NOT NULL/.test(s)) return odgovor(utovarSlike.filter((x) => !x.spremljeno_z && x.slika && !x.z_pokusaj).slice(0, 20).map((x) => ({ ...x, slika: undefined, slicica: undefined })));
  if (/^\s*UPDATE utovar_slike SET spremljeno_z = now\(\)/.test(s)) { const x = utovarSlike.find((y) => y.id === params[0]); if (x) { x.spremljeno_z = new Date().toISOString(); x.z_putanja = params[1]; x.z_greska = ""; x.z_pokusaj = x.spremljeno_z; } return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE utovar_slike SET z_greska/.test(s)) { const x = utovarSlike.find((y) => y.id === params[0]); if (x) { x.z_greska = params[1]; x.z_pokusaj = new Date().toISOString(); } return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE utovar_slike SET slika = NULL/.test(s)) return odgovor([]);
  if (/SELECT key, value FROM app_data/.test(s)) return odgovor(Object.entries(store).map(([key, value]) => ({ key, value: klon(value) })));
  if (/^\s*SELECT id FROM kiosk_signal\s*$/.test(s)) return odgovor(kioskSignali.map((x) => ({ id: x.id })));
  if (/^\s*INSERT INTO kiosk_signal/.test(s)) {
    const [id, vrsta, uredaj] = params;
    const x = kioskSignali.find((y) => y.id === id);
    const sada = new Date().toISOString();
    if (x) { x.zadnji = sada; x.signala += 1; x.vrsta = vrsta; x.uredaj = uredaj; } else kioskSignali.push({ id, vrsta, uredaj, naziv: "", prvi: sada, zadnji: sada, signala: 1 });
    return odgovor([]);
  }
  if (/FROM kiosk_signal WHERE signala >= \$1/.test(s)) return odgovor(kioskSignali.filter((x) => x.signala >= params[0]).sort((a, b) => b.zadnji.localeCompare(a.zadnji)).map((x) => ({ ...x })));
  if (/^\s*UPDATE kiosk_signal SET naziv/.test(s)) { const x = kioskSignali.find((y) => y.id === params[0]); if (x) x.naziv = params[1]; return odgovor(x ? [x] : []); }
  if (/^\s*DELETE FROM kiosk_signal WHERE id = \$1/.test(s)) { const i = kioskSignali.findIndex((y) => y.id === params[0]); if (i >= 0) kioskSignali.splice(i, 1); return odgovor(i >= 0 ? [{}] : []); }
  if (/^\s*INSERT INTO potrosni_dnevnik/.test(s)) {
    const [id, zaposlenik_id, zaposlenik, artikl_id, artikl, jm, kolicina, vrsta, zahtjev_id, korisnik_id, korisnik, napomena] = params;
    if (zahtjev_id && dnevnikPM.some((x) => x.zahtjev_id === zahtjev_id && x.artikl_id === artikl_id)) throw new Error("duplicate key value violates unique constraint");
    dnevnikPM.push({ id, vrijeme: new Date().toISOString(), zaposlenik_id, zaposlenik, artikl_id, artikl, jm, kolicina: String(kolicina), vrsta, zahtjev_id, korisnik_id, korisnik, napomena, storno: false });
    return odgovor([]);
  }
  if (/FROM potrosni_dnevnik WHERE zahtjev_id/.test(s)) return odgovor(dnevnikPM.filter((x) => x.zahtjev_id === params[0]).slice(0, 1).map(() => ({ "?column?": 1 })));
  if (/FROM potrosni_dnevnik WHERE vrsta = 'uzimanje'/.test(s)) return odgovor(dnevnikPM.filter((x) => x.vrsta === "uzimanje" && x.vrijeme >= params[0] && x.vrijeme < params[1]).map((x) => ({ ...x })));
  if (/FROM potrosni_dnevnik WHERE zaposlenik_id/.test(s)) return odgovor(dnevnikPM.filter((x) => x.zaposlenik_id === params[0] && x.vrijeme >= params[1] && x.vrijeme < params[2]).sort((a, b) => b.vrijeme.localeCompare(a.vrijeme)).map((x) => ({ ...x })));
  if (/FROM potrosni_dnevnik WHERE id = \$1/.test(s)) return odgovor(dnevnikPM.filter((x) => x.id === params[0]).map((x) => ({ ...x })));
  if (/^\s*UPDATE potrosni_dnevnik SET storno/.test(s)) { const x = dnevnikPM.find((y) => y.id === params[0]); if (x) x.storno = true; return odgovor(x ? [x] : []); }
  // Tablica dokumenti_z (dokumenti-z.js): PDF-ovi koji čekaju most, stanje po dokumentu i potvrde mosta.
  if (/^\s*DELETE FROM dokumenti_z WHERE vrsta = \$1 AND dokument_id = \$2 AND spremljeno_z IS NULL/.test(s)) { for (let i = dokumentiZ.length - 1; i >= 0; i--) if (dokumentiZ[i].vrsta === params[0] && dokumentiZ[i].dokument_id === params[1] && !dokumentiZ[i].spremljeno_z) dokumentiZ.splice(i, 1); return odgovor([]); }
  if (/^\s*INSERT INTO dokumenti_z/.test(s)) {
    const [id, vrsta, dokument_id, broj, naziv, mapa, godina, nacin, kreirao, kreirao_ime, velicina, pdf, projekt_id = "", podaci = "{}"] = params;
    dokumentiZ.push({ id, vrsta, dokument_id, broj, naziv, mapa, godina, nacin, kreirao, kreirao_ime, velicina, pdf: pdf == null ? pdf : Buffer.from(pdf), projekt_id: projekt_id || "", podaci: JSON.parse(podaci || "{}"), kreirano: new Date(Date.now() + dokumentiZ.length).toISOString(), spremljeno_z: null, z_putanja: "", z_status: "", z_greska: "", z_pokusaj: null, pokusaja: 0 });
    return odgovor([]);
  }
  if (/SELECT DISTINCT ON \(dokument_id\)[^]*FROM dokumenti_z WHERE vrsta = \$1/.test(s)) {
    const zadnji = new Map();
    dokumentiZ.filter((x) => x.vrsta === params[0]).forEach((x) => { const p = zadnji.get(x.dokument_id); if (!p || x.kreirano > p.kreirano) zadnji.set(x.dokument_id, x); });
    return odgovor([...zadnji.values()].map((x) => ({ ...x, pdf: undefined })));
  }
  if (/FROM dokumenti_z\s+WHERE spremljeno_z IS NULL AND pdf IS NOT NULL/.test(s)) return odgovor(dokumentiZ.filter((x) => !x.spremljeno_z && x.pdf && x.pokusaja < 12 && !x.z_pokusaj).slice(0, 20).map((x) => ({ ...x, pdf: undefined })));
  if (/^\s*SELECT id, naziv, pdf FROM dokumenti_z WHERE id = \$1/.test(s)) return odgovor(dokumentiZ.filter((x) => x.id === params[0]).map((x) => ({ id: x.id, naziv: x.naziv, pdf: x.pdf })));
  if (/^\s*SELECT 1 FROM dokumenti_z WHERE vrsta = \$1 AND naziv = \$2 AND godina = \$3 AND dokument_id <> \$4 AND z_status = .spremljeno./.test(s)) return odgovor(dokumentiZ.filter((x) => x.vrsta === params[0] && x.naziv === params[1] && Number(x.godina) === Number(params[2]) && x.dokument_id !== params[3] && x.z_status === "spremljeno").slice(0, 1).map(() => ({ "?column?": 1 })));
  if (/^\s*SELECT 1 FROM dokumenti_z WHERE vrsta = \$1 AND dokument_id = \$2 AND spremljeno_z IS NOT NULL/.test(s)) return odgovor(dokumentiZ.filter((x) => x.vrsta === params[0] && x.dokument_id === params[1] && x.spremljeno_z).slice(0, 1).map(() => ({ "?column?": 1 })));
  if (/^\s*SELECT 1 FROM dokumenti_z WHERE vrsta = \$1 AND dokument_id = \$2 AND spremljeno_z IS NULL AND nacin = 'revizija'/.test(s)) return odgovor(dokumentiZ.filter((x) => x.vrsta === params[0] && x.dokument_id === params[1] && !x.spremljeno_z && x.nacin === "revizija").slice(0, 1).map(() => ({ "?column?": 1 })));
  if (/^\s*UPDATE dokumenti_z SET pokusaja = 0/.test(s)) {
    const zadnji = dokumentiZ.filter((x) => x.vrsta === params[0] && x.dokument_id === params[1]).sort((a, b) => b.kreirano.localeCompare(a.kreirano))[0];
    if (!zadnji || zadnji.spremljeno_z || !zadnji.pdf) return odgovor([]);
    Object.assign(zadnji, { pokusaja: 0, z_pokusaj: null, z_greska: "", z_status: "" });
    return odgovor([{}]);
  }
  if (/FROM dokumenti_z WHERE kreirano >= \$1 GROUP BY vrsta, dokument_id/.test(s)) {
    const g = new Map();
    dokumentiZ.filter((x) => x.kreirano >= String(params[0])).forEach((x) => {
      const k = `${x.vrsta}|${x.dokument_id}`;
      const r = g.get(k) || { vrsta: x.vrsta, dokument_id: x.dokument_id, na_z: false, u_tijeku: false, zadnje: x.kreirano, zadnje_na_z: null, zadnji_na_z: !!x.spremljeno_z };
      if (x.spremljeno_z) { r.na_z = true; if (!r.zadnje_na_z || x.kreirano > r.zadnje_na_z) r.zadnje_na_z = x.kreirano; }
      if (!x.spremljeno_z && x.pokusaja < 12) r.u_tijeku = true;
      if (x.kreirano >= r.zadnje) { r.zadnje = x.kreirano; r.zadnji_na_z = !!x.spremljeno_z; }
      g.set(k, r);
    });
    return odgovor([...g.values()]);
  }
  if (/SELECT DISTINCT ON \(vrsta, dokument_id\)[^]*FROM dokumenti_z WHERE vrsta = ANY\(\$1\)/.test(s)) {
    const zadnji = new Map();
    dokumentiZ.filter((x) => params[0].includes(x.vrsta) && x.kreirano >= String(params[1])).forEach((x) => { const k = `${x.vrsta}|${x.dokument_id}`; const p = zadnji.get(k); if (!p || x.kreirano > p.kreirano) zadnji.set(k, x); });
    return odgovor([...zadnji.values()].map((x) => ({ vrsta: x.vrsta, dokument_id: x.dokument_id, naziv: x.naziv, kreirano: x.kreirano, spremljeno_z: x.spremljeno_z, pokusaja: x.pokusaja })));
  }
  if (/^\s*UPDATE dokumenti_z SET spremljeno_z = now\(\)/.test(s)) { const x = dokumentiZ.find((y) => y.id === params[0]); if (x) Object.assign(x, { spremljeno_z: new Date().toISOString(), z_putanja: params[1], z_status: params[2], z_greska: params[3], z_pokusaj: new Date().toISOString() }); return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE dokumenti_z SET z_greska/.test(s)) { const x = dokumentiZ.find((y) => y.id === params[0]); if (x) Object.assign(x, { z_greska: params[1], z_status: "greska", z_pokusaj: new Date().toISOString(), pokusaja: x.pokusaja + 1 }); return odgovor(x ? [x] : []); }
  if (/^\s*UPDATE dokumenti_z SET pdf = NULL/.test(s)) return odgovor([]);
  // Tablice praćenja izrade (pracenje.js).
  if (/^\s*INSERT INTO pracenje_datoteke/.test(s)) {
    const [id, projekt_id, vrsta, naziv, putanja, hash, izvor, primio, stanje, poruka, podaci, debljina, rev] = params;
    prDat.push({ id, projekt_id, vrsta, naziv, putanja, hash, izvor, primio, stanje, poruka, podaci: JSON.parse(podaci), debljina: debljina == null ? null : String(debljina), rev, odlucio: "", odluceno: null, primljeno: prVrijeme() });
    return odgovor([{}]);
  }
  if (/FROM pracenje_datoteke WHERE projekt_id = \$1 AND vrsta = \$2 AND hash = \$3/.test(s)) return odgovor(prDat.filter((x) => x.projekt_id === params[0] && x.vrsta === params[1] && x.hash === params[2]).map(klon));
  if (/FROM pracenje_datoteke WHERE projekt_id = \$1 ORDER BY primljeno DESC/.test(s)) return odgovor(prDat.filter((x) => x.projekt_id === params[0]).sort((a, b) => b.primljeno.localeCompare(a.primljeno)).map(klon));
  if (/^\s*UPDATE pracenje_datoteke SET stanje = \$2/.test(s)) { const x = prDat.find((y) => y.id === params[0] && y.stanje === params[3]); if (x) Object.assign(x, { stanje: params[1], odlucio: params[2], odluceno: new Date().toISOString() }); return odgovor(x ? [{}] : []); }
  if (/FROM pracenje_datoteke WHERE vrsta = 'nest' AND stanje = 'aktivna'/.test(s)) return odgovor(prDat.filter((x) => x.vrsta === "nest" && x.stanje === "aktivna").map(klon));
  if (/^\s*INSERT INTO pracenje_postavke/.test(s)) { prPost.set(`${params[0]}\u0000${params[1]}\u0000${params[2]}`, { projekt_id: params[0], vrsta: params[1], kljuc: params[2], vrijednost: JSON.parse(params[3]), izmijenio: params[4] }); return odgovor([{}]); }
  if (/^\s*DELETE FROM pracenje_postavke/.test(s)) { const k = `${params[0]}\u0000${params[1]}\u0000${params[2]}`; const bio = prPost.delete(k); return odgovor(bio ? [{}] : []); }
  if (/FROM pracenje_postavke WHERE projekt_id = \$1/.test(s)) return odgovor([...prPost.values()].filter((x) => x.projekt_id === params[0]).map(klon));
  if (/^\s*INSERT INTO pracenje_kvacice/.test(s)) { const [id, projekt_id, debljina, nest, otisak, datum_rezanja, upisao, upisao_id, ploca] = params; if (prKv.some((x) => !x.ponisteno && x.projekt_id === projekt_id && Number(x.debljina) === Number(debljina) && x.nest === nest && x.otisak === otisak && x.ploca === (ploca ?? 1))) throw new Error("duplicate key value violates unique constraint idx_pracenje_kvacice_ploca"); prKv.push({ id, projekt_id, debljina: String(debljina), nest, otisak, ploca: ploca ?? 1, datum_rezanja, upisao, upisao_id, upisano: prVrijeme(), ponisteno: null, ponistio: "" }); return odgovor([{}]); }
  if (/FROM pracenje_kvacice WHERE projekt_id = \$1/.test(s)) return odgovor(prKv.filter((x) => x.projekt_id === params[0]).map(klon));
  if (/FROM pracenje_kvacice WHERE id = \$1/.test(s)) return odgovor(prKv.filter((x) => x.id === params[0]).map(klon));
  if (/^\s*UPDATE pracenje_kvacice SET ponisteno/.test(s)) { const x = prKv.find((y) => y.id === params[0] && !y.ponisteno); if (x) Object.assign(x, { ponisteno: new Date().toISOString(), ponistio: params[1] }); return odgovor(x ? [{}] : []); }
  if (/^\s*INSERT INTO pracenje_zapisi/.test(s)) {
    const [id, zahtjev_id, projekt_id, kljuc, komad, vrsta, kolicina, operater_id, datum_rada, upisao, izvor, tekst, verzija_id, upisao_id] = params;
    if (prZap.some((x) => x.zahtjev_id === zahtjev_id)) throw new Error("duplicate key value violates unique constraint pracenje_zapisi_zahtjev_id_key");
    prZap.push({ id, zahtjev_id, projekt_id, kljuc, komad, vrsta, kolicina, operater_id, datum_rada, upisao, izvor, tekst, verzija_id, upisao_id, upisano: prVrijeme(), ponisteno: null, ponistio: "" });
    return odgovor([{}]);
  }
  if (/FROM pracenje_zapisi WHERE zahtjev_id = \$1/.test(s)) return odgovor(prZap.filter((x) => x.zahtjev_id === params[0]).map((x) => ({ id: x.id })));
  if (/FROM pracenje_zapisi WHERE projekt_id = \$1 ORDER BY upisano DESC/.test(s)) return odgovor(prZap.filter((x) => x.projekt_id === params[0]).sort((a, b) => b.upisano.localeCompare(a.upisano)).map(klon));
  if (/FROM pracenje_zapisi WHERE datum_rada >= \$1 AND datum_rada <= \$2/.test(s)) return odgovor(prZap.filter((x) => x.datum_rada >= params[0] && x.datum_rada <= params[1]).sort((a, b) => b.upisano.localeCompare(a.upisano)).map(klon));
  if (/FROM pracenje_zapisi WHERE id = \$1/.test(s)) return odgovor(prZap.filter((x) => x.id === params[0]).map(klon));
  if (/^\s*UPDATE pracenje_zapisi SET ponisteno/.test(s)) { const x = prZap.find((y) => y.id === params[0] && !y.ponisteno); if (x) Object.assign(x, { ponisteno: new Date().toISOString(), ponistio: params[1] }); return odgovor(x ? [{}] : []); }
  // Tablica kupaonice_dijelovi (kupaonice-dijelovi.js).
  if (/^\s*INSERT INTO kupaonice_dijelovi/.test(s)) {
    const [id, zahtjev_id, projekt_id, pb_id, dio, vrsta, operater_id, upisao, upisao_id, izvor, datum, tekst] = params;
    if (kupDijelovi.some((x) => x.zahtjev_id === zahtjev_id)) throw new Error("duplicate key value violates unique constraint kupaonice_dijelovi_zahtjev_id_key");
    if (kupDijelovi.some((x) => !x.ponisteno && x.projekt_id === projekt_id && x.pb_id === pb_id && x.dio === dio && x.vrsta === vrsta)) throw new Error("duplicate key value violates unique constraint idx_kupaonice_dijelovi_aktivni");
    kupDijelovi.push({ id, zahtjev_id, projekt_id, pb_id, dio, vrsta, operater_id, upisao, upisao_id, izvor, datum, tekst, upisano: prVrijeme(), ponisteno: null, ponistio: "" });
    return odgovor([{}]);
  }
  if (/FROM kupaonice_dijelovi WHERE zahtjev_id = \$1/.test(s)) return odgovor(kupDijelovi.filter((x) => x.zahtjev_id === params[0]).map((x) => ({ id: x.id })));
  if (/FROM kupaonice_dijelovi WHERE projekt_id = ANY\(\$1\) AND ponisteno IS NULL ORDER BY upisano/.test(s)) return odgovor(kupDijelovi.filter((x) => params[0].includes(x.projekt_id) && !x.ponisteno).sort((a, b) => a.upisano.localeCompare(b.upisano)).map(klon));
  if (/FROM kupaonice_dijelovi WHERE id = \$1/.test(s)) return odgovor(kupDijelovi.filter((x) => x.id === params[0]).map(klon));
  if (/^\s*UPDATE kupaonice_dijelovi SET ponisteno/.test(s)) { const x = kupDijelovi.find((y) => y.id === params[0] && !y.ponisteno); if (x) Object.assign(x, { ponisteno: new Date().toISOString(), ponistio: params[1] }); return odgovor(x ? [{}] : []); }
  // Tablica kupaonice_datoteke (kupaonice-plan.js).
  if (/^\s*INSERT INTO kupaonice_datoteke/.test(s)) {
    const [id, vrsta, projekt_id, naziv, hash, izvor, putanja, primio, datum, stanje, poruka, podaci, rezultat] = params;
    kupDatoteke.push({ id, vrsta, projekt_id, naziv, hash, izvor, putanja, primio, datum, stanje, poruka, podaci: JSON.parse(podaci), rezultat: JSON.parse(rezultat), primljeno: new Date(Date.now() + ++kupBrojac).toISOString() });
    return odgovor([{}]);
  }
  if (/FROM kupaonice_datoteke WHERE vrsta = \$1 AND projekt_id = \$2 AND hash = \$3/.test(s)) return odgovor(kupDatoteke.filter((x) => x.vrsta === params[0] && x.projekt_id === params[1] && x.hash === params[2]).map(klon));
  const kupRedom = (a, b) => b.datum.localeCompare(a.datum) || b.primljeno.localeCompare(a.primljeno);
  if (/FROM kupaonice_datoteke WHERE vrsta = 'plan' AND stanje = 'primijenjen' ORDER BY datum DESC/.test(s)) return odgovor(kupDatoteke.filter((x) => x.vrsta === "plan" && x.stanje === "primijenjen").sort(kupRedom).slice(0, 1).map(klon));
  if (/FROM kupaonice_datoteke WHERE vrsta = 'plan' AND stanje IN \('primijenjen', 'ponisten'\)/.test(s)) return odgovor(kupDatoteke.filter((x) => x.vrsta === "plan" && ["primijenjen", "ponisten"].includes(x.stanje)).sort(kupRedom).slice(0, 1).map(klon));
  if (/FROM kupaonice_datoteke WHERE vrsta = 'plan' ORDER BY primljeno DESC/.test(s)) return odgovor(kupDatoteke.filter((x) => x.vrsta === "plan").sort((a, b) => b.primljeno.localeCompare(a.primljeno)).slice(0, 30).map(klon));
  if (/FROM kupaonice_datoteke WHERE vrsta = 'plan' AND id = \$1/.test(s)) return odgovor(kupDatoteke.filter((x) => x.vrsta === "plan" && x.id === params[0]).map(klon));
  if (/FROM kupaonice_datoteke WHERE vrsta = 'typen' AND projekt_id = \$1/.test(s)) return odgovor(kupDatoteke.filter((x) => x.vrsta === "typen" && x.projekt_id === params[0]).sort(kupRedom).slice(0, 20).map(klon));
  if (/FROM kupaonice_datoteke WHERE vrsta = 'typen' AND stanje = 'procitano'/.test(s)) return odgovor(kupDatoteke.filter((x) => x.vrsta === "typen" && x.stanje === "procitano").sort(kupRedom).map(klon));
  if (/^\s*SELECT id, naziv AS broj, datum, putanja FROM kupaonice_datoteke WHERE vrsta = 'plan' AND id = \$1/.test(s)) return odgovor(kupDatoteke.filter((x) => x.vrsta === "plan" && x.id === params[0]).map((x) => ({ id: x.id, broj: x.naziv, datum: x.datum, putanja: x.putanja })));
  if (/^\s*UPDATE kupaonice_datoteke SET naziv = \$2, putanja = \$3, primljeno = now\(\)/.test(s)) { const x = kupDatoteke.find((y) => y.id === params[0]); if (x) Object.assign(x, { naziv: params[1], putanja: params[2], primljeno: new Date(Date.now() + ++kupBrojac).toISOString(), datum: params[3], stanje: params[4], poruka: params[5], podaci: JSON.parse(params[6]), rezultat: JSON.parse(params[7]) }); return odgovor(x ? [{}] : []); }
  if (/FROM kupaonice_datoteke WHERE vrsta = 'narudzba' AND projekt_id = \$1 AND stanje <> 'preskoceno'/.test(s)) return odgovor(kupDatoteke.filter((x) => x.vrsta === "narudzba" && x.projekt_id === params[0] && x.stanje !== "preskoceno").sort((a, b) => b.primljeno.localeCompare(a.primljeno)).slice(0, 30).map(klon));
  if (/^\s*UPDATE kupaonice_datoteke SET stanje = 'ponisten'/.test(s)) { const x = kupDatoteke.find((y) => y.id === params[0] && y.stanje === "primijenjen"); if (x) Object.assign(x, { stanje: "ponisten", rezultat: JSON.parse(params[1]) }); return odgovor(x ? [{}] : []); }
  // Tablica obracun_projekta (obracun.js).
  if (/^\s*INSERT INTO obracun_projekta/.test(s)) { if (obracuni.has(params[0])) throw new Error("duplicate key value violates unique constraint obracun_projekta_pkey"); obracuni.set(params[0], { projekt_id: params[0], podaci: JSON.parse(params[1]), verzija: 1, izmijenjeno: new Date().toISOString(), izmijenio: params[2] }); return odgovor([{}]); }
  if (/^\s*UPDATE obracun_projekta SET podaci = \$2/.test(s)) { const x = obracuni.get(params[0]); if (!x || x.verzija !== params[3]) return odgovor([]); Object.assign(x, { podaci: JSON.parse(params[1]), verzija: x.verzija + 1, izmijenjeno: new Date().toISOString(), izmijenio: params[2] }); return odgovor([{}]); }
  if (/FROM obracun_projekta WHERE projekt_id = \$1/.test(s)) { const x = obracuni.get(params[0]); return odgovor(x ? [klon(x)] : []); }
  if (/^\s*DELETE FROM obracun_prilozi WHERE projekt_id = \$1 AND list_id = \$2 AND vrsta = \$3/.test(s)) { const prije = obPrilozi.length; for (let i = obPrilozi.length - 1; i >= 0; i--) { const p = obPrilozi[i]; if (p.projekt_id === params[0] && p.list_id === params[1] && p.vrsta === params[2]) obPrilozi.splice(i, 1); } return { rows: [], rowCount: prije - obPrilozi.length }; }
  if (/^\s*DELETE FROM obracun_prilozi WHERE id = \$1 AND projekt_id = \$2/.test(s)) { const i = obPrilozi.findIndex((p) => p.id === params[0] && p.projekt_id === params[1]); if (i >= 0) obPrilozi.splice(i, 1); return { rows: [], rowCount: i >= 0 ? 1 : 0 }; }
  if (/^\s*INSERT INTO obracun_prilozi/.test(s)) { obPrilozi.push({ id: params[0], projekt_id: params[1], list_id: params[2], vrsta: params[3], naziv: params[4], mime: params[5], velicina: params[6], sadrzaj: Buffer.from(params[7]), dodano: new Date().toISOString(), dodao: params[8] }); return odgovor([{}]); }
  if (/FROM obracun_prilozi WHERE id = \$1/.test(s)) return odgovor(obPrilozi.filter((p) => p.id === params[0]).map((p) => ({ ...p })));
  if (/FROM obracun_prilozi WHERE projekt_id = \$1 AND list_id = \$2/.test(s)) return odgovor(obPrilozi.filter((p) => p.projekt_id === params[0] && p.list_id === params[1]).map(({ sadrzaj, ...p }) => p));
  if (/FROM obracun_prilozi WHERE projekt_id = \$1/.test(s)) return odgovor(obPrilozi.filter((p) => p.projekt_id === params[0]).map(({ sadrzaj, ...p }) => p));
  // Tablica razduzenja (razduzenje.js).
  if (/^\s*INSERT INTO razduzenja/.test(s)) { razduzenja.set(params[0], { kljuc: params[0], podaci: JSON.parse(params[1]), zakljucano: !!params[2], izmijenjeno: new Date().toISOString(), izmijenio: params[3] }); return odgovor([{}]); }
  if (/^\s*SELECT kljuc, zakljucano FROM razduzenja WHERE kljuc = \$1/.test(s)) return odgovor(razduzenja.has(params[0]) ? [{ kljuc: params[0], zakljucano: razduzenja.get(params[0]).zakljucano }] : []);
  if (/FROM razduzenja ORDER BY kljuc/.test(s)) return odgovor([...razduzenja.values()].sort((a, b) => a.kljuc.localeCompare(b.kljuc)).map(klon));
  // Tablica konplast_primke (konplast-primke.js).
  if (/^\s*INSERT INTO konplast_primke/.test(s)) {
    const [id, izvor_kljuc, racun_kljuc, sazetak, podaci] = params;
    if (kpPrimke.some((x) => x.izvor_kljuc === izvor_kljuc)) throw new Error("duplicate key value violates unique constraint idx_konplast_primke_izvor");
    kpPrimke.push({ id, izvor_kljuc, racun_kljuc, sazetak, podaci: JSON.parse(podaci), izmijenjeno: new Date(Date.now() + kpPrimke.length).toISOString() });
    return odgovor([{}]);
  }
  if (/^\s*UPDATE konplast_primke SET sazetak = \$2/.test(s)) { const x = kpPrimke.find((y) => y.id === params[0]); if (x) Object.assign(x, { sazetak: params[1], podaci: JSON.parse(params[2]), izmijenjeno: new Date().toISOString() }); return odgovor(x ? [{}] : []); }
  if (/FROM konplast_primke WHERE izvor_kljuc = \$1/.test(s)) return odgovor(kpPrimke.filter((x) => x.izvor_kljuc === params[0]).map((x) => ({ id: x.id, sazetak: x.sazetak })));
  if (/FROM konplast_primke WHERE racun_kljuc = \$1/.test(s)) return odgovor(kpPrimke.filter((x) => x.racun_kljuc === params[0]).sort((a, b) => a.izvor_kljuc.localeCompare(b.izvor_kljuc)).map(klon));
  if (/FROM konplast_primke ORDER BY izmijenjeno/.test(s)) return odgovor([...kpPrimke].sort((a, b) => a.izmijenjeno.localeCompare(b.izmijenjeno)).map(klon));
  if (/^\s*SELECT izvor_kljuc, status FROM ulazni_racuni WHERE izvor_kljuc = ANY\(\$1\)/.test(s)) return odgovor(urRacuni.filter((x) => (params[0] || []).includes(x.izvor_kljuc)).map((x) => ({ izvor_kljuc: x.izvor_kljuc, status: x.status })));
  if (/^\s*SELECT vrijednost FROM ulazni_racuni_postavke WHERE kljuc = 'uvozOd'/.test(s)) return odgovor(urPostavke.has("uvozOd") ? [{ vrijednost: klon(urPostavke.get("uvozOd")) }] : []);
  // Tablica kpi_postavke i reklamacije kupaca za KPI (kpi.js).
  if (/^\s*INSERT INTO kpi_postavke/.test(s)) { store.__kpiCiljevi = { ...(store.__kpiCiljevi || {}), ...JSON.parse(params[0]) }; return odgovor([{}]); }
  if (/FROM kpi_postavke WHERE kljuc = 'ciljevi'/.test(s)) return odgovor(store.__kpiCiljevi ? [{ vrijednost: klon(store.__kpiCiljevi) }] : []);
  if (/podaci->>'projektId' AS projekt_id[^]*FROM nesukladnosti/.test(s)) return odgovor(nsZapisi.filter((x) => x.podaci?.izvor === "reklamacija kupca").map((x) => ({ godina: x.godina, broj: x.broj, status: x.status, datum: x.podaci.datum, izvor: x.podaci.izvor, projekt_id: x.podaci.projektId, opis: x.podaci.opis })));
  // Tablice izlazni_racuni i izlazni_racuni_postavke (izlazni-racuni.js).
  if (/^\s*INSERT INTO izlazni_racuni_postavke/.test(s)) { irPostavke.set(params[0], JSON.parse(params[1])); return odgovor([{}]); }
  if (/FROM izlazni_racuni_postavke/.test(s)) return odgovor([...irPostavke.entries()].map(([kljuc, v]) => ({ kljuc, vrijednost: klon(v) })));
  if (/^\s*INSERT INTO izlazni_racuni \(/.test(s)) {
    const [id, izvor_kljuc, sazetak, vrsta, datum, broj, kupac_oib, podaci] = params;
    if (irRacuni.some((x) => x.izvor_kljuc === izvor_kljuc)) throw new Error("duplicate key value violates unique constraint idx_izlazni_racuni_izvor");
    irRacuni.push({ id, izvor_kljuc, sazetak, vrsta, datum, broj, kupac_oib, podaci: JSON.parse(podaci), rucno: null, primljeno: new Date().toISOString() });
    return odgovor([{}]);
  }
  if (/^\s*UPDATE izlazni_racuni SET sazetak = \$2/.test(s)) { const x = irRacuni.find((y) => y.id === params[0]); if (x) Object.assign(x, { sazetak: params[1], vrsta: params[2], datum: params[3], broj: params[4], kupac_oib: params[5], podaci: JSON.parse(params[6]) }); return odgovor(x ? [{}] : []); }
  if (/^\s*UPDATE izlazni_racuni SET rucno = \$2/.test(s)) { const x = irRacuni.find((y) => y.id === params[0]); if (x) x.rucno = params[1] == null ? null : JSON.parse(params[1]); return odgovor(x ? [{}] : []); }
  // Odobrenja i odbijeni računi za provjeru storna (obracun.js → stanjeOdbijenih).
  if (/FROM izlazni_racuni WHERE vrsta = 'odobrenje' OR podaci->>'broj' = ANY/.test(s)) return odgovor(irRacuni.filter((x) => x.vrsta === "odobrenje" || (params[0] || []).includes(x.podaci?.broj)).map((x) => ({ vrsta: x.vrsta, broj: x.podaci?.broj, napomene: klon(x.podaci?.napomene || []), veza: klon(x.podaci?.vezaRacun || null), neto: String(x.podaci?.iznosi?.neto ?? "") })));
  if (/FROM izlazni_racuni WHERE izvor_kljuc = \$1/.test(s)) return odgovor(irRacuni.filter((x) => x.izvor_kljuc === params[0]).map((x) => ({ id: x.id, sazetak: x.sazetak })));
  if (/FROM izlazni_racuni WHERE vrsta = 'racun' AND datum < \$1/.test(s)) return odgovor(irRacuni.filter((x) => x.vrsta === "racun" && x.datum < params[0]).map(klon));
  if (/FROM izlazni_racuni WHERE datum >= \$1/.test(s)) return odgovor(irRacuni.filter((x) => x.datum >= params[0]).sort((a, b) => b.datum.localeCompare(a.datum) || b.broj.localeCompare(a.broj)).map(klon));
  // Tablice ulazni_racuni, ulazni_racuni_troskovi, ulazni_racuni_postavke (ulazni-racuni.js).
  if (/^\s*UPDATE ulazni_racuni SET pdf = NULL/.test(s)) return odgovor([]);
  if (/^\s*INSERT INTO ulazni_racuni_postavke/.test(s)) { urPostavke.set(params[0], JSON.parse(params[1])); return odgovor([{}]); }
  if (/FROM ulazni_racuni_postavke/.test(s)) return odgovor([...urPostavke.entries()].map(([kljuc, v]) => ({ kljuc, vrijednost: klon(v) })));
  if (/^\s*DELETE FROM ulazni_racuni_troskovi WHERE racun_id = \$1/.test(s)) { urTroskovi.delete(params[0]); return odgovor([]); }
  if (/^\s*INSERT INTO ulazni_racuni_troskovi/.test(s)) { urTroskovi.set(params[0], JSON.parse(params[1])); return odgovor([{}]); }
  if (/FROM ulazni_racuni_troskovi/.test(s)) return odgovor([...urTroskovi.entries()].map(([racun_id, podaci]) => ({ racun_id, podaci: klon(podaci) })));
  if (/^\s*INSERT INTO ulazni_racuni \(/.test(s)) {
    const [id, izvor_kljuc, sazetak, status, ovjeravatelj_id, datum, dobavljac_oib, broj, podaci] = params;
    if (urRacuni.some((x) => x.izvor_kljuc === izvor_kljuc)) throw new Error("duplicate key value violates unique constraint idx_ulazni_racuni_izvor");
    urRacuni.push({ id, izvor_kljuc, sazetak, status, ovjeravatelj_id, datum, dobavljac_oib, broj, podaci: JSON.parse(podaci), verzija: 1, primljeno: new Date(Date.now() + urRacuni.length).toISOString(), izmijenjeno: new Date().toISOString(), kontrolni_kod: "", pdf: null, ovjera_pecat: null, ovjera_raspodjela: null, ovjera_verzija: 0, z_verzija: 0, z_putanja: "", z_greska: "", z_pokusaj: null, z_pokusaja: 0 });
    return odgovor([]);
  }
  if (/^\s*UPDATE ulazni_racuni SET podaci = \$2, status = \$3/.test(s)) { const x = urRacuni.find((y) => y.id === params[0] && y.verzija === Number(params[4])); if (x) Object.assign(x, { podaci: JSON.parse(params[1]), status: params[2], ovjeravatelj_id: params[3], kontrolni_kod: params[5], verzija: x.verzija + 1, izmijenjeno: new Date().toISOString() }); return odgovor(x ? [{}] : []); }
  if (/^\s*UPDATE ulazni_racuni SET podaci = \$2, sazetak = \$3/.test(s)) { const x = urRacuni.find((y) => y.id === params[0]); if (x) Object.assign(x, { podaci: JSON.parse(params[1]), sazetak: params[2], datum: params[3], broj: params[4], dobavljac_oib: params[5], verzija: x.verzija + 1 }); return odgovor(x ? [{}] : []); }
  if (/^\s*UPDATE ulazni_racuni SET pdf = \$2/.test(s)) { const x = urRacuni.find((y) => y.id === params[0]); if (x) x.pdf = params[1]; return odgovor(x ? [{}] : []); }
  if (/^\s*UPDATE ulazni_racuni SET ovjera_pecat = \$2/.test(s)) { const x = urRacuni.find((y) => y.id === params[0] && y.status === "Ovjeren"); if (x) Object.assign(x, { ovjera_pecat: params[1], ovjera_raspodjela: params[2], ovjera_verzija: x.ovjera_verzija + 1, z_greska: "", z_pokusaj: null, z_pokusaja: 0 }); return odgovor(x ? [{}] : []); }
  if (/^\s*UPDATE ulazni_racuni SET z_verzija = GREATEST/.test(s)) { const x = urRacuni.find((y) => y.id === params[0]); if (x) Object.assign(x, { z_verzija: Math.max(x.z_verzija, params[1]), z_putanja: params[2], z_greska: "", z_pokusaj: new Date().toISOString(), z_pokusaja: 0 }); return odgovor(x ? [{}] : []); }
  if (/^\s*UPDATE ulazni_racuni SET z_greska = \$2/.test(s)) { const x = urRacuni.find((y) => y.id === params[0]); if (x) Object.assign(x, { z_greska: params[1], z_pokusaj: new Date().toISOString(), z_pokusaja: x.z_pokusaja + 1 }); return odgovor(x ? [{}] : []); }
  const urRed = (x) => ({ ...x, podaci: klon(x.podaci), pdf: undefined, ovjera_pecat: undefined, ovjera_raspodjela: undefined, ima_pdf: !!x.pdf });
  const urOtvoren = (x) => ["Čeka ovjeru", "Primjedba"].includes(x.status);
  if (/FROM ulazni_racuni WHERE izvor_kljuc = \$1/.test(s)) return odgovor(urRacuni.filter((x) => x.izvor_kljuc === params[0]).map(urRed));
  if (/FROM ulazni_racuni WHERE dobavljac_oib = \$1 AND broj = \$2/.test(s)) return odgovor(urRacuni.filter((x) => x.dobavljac_oib === params[0] && x.broj === params[1] && x.id !== params[2]).map((x) => ({ id: x.id })));
  if (/FROM ulazni_racuni WHERE datum >= \$1 OR status IN/.test(s)) return odgovor(urRacuni.filter((x) => x.datum >= params[0] || urOtvoren(x)).sort((a, b) => b.datum.localeCompare(a.datum) || b.primljeno.localeCompare(a.primljeno)).map(urRed));
  if (/FROM ulazni_racuni WHERE ovjeravatelj_id = \$1 AND status IN/.test(s)) return odgovor(urRacuni.filter((x) => x.ovjeravatelj_id === params[0] && urOtvoren(x)).map(urRed));
  if (/^\s*SELECT id, status, ovjeravatelj_id, podaci FROM ulazni_racuni/.test(s)) return odgovor(urRacuni.filter(urOtvoren).map(urRed));
  if (/FROM ulazni_racuni WHERE kontrolni_kod = \$1/.test(s)) return odgovor(urRacuni.filter((x) => x.kontrolni_kod && x.kontrolni_kod === params[0]).map(urRed));
  if (/FROM ulazni_racuni\s+WHERE status = 'Ovjeren' AND ovjera_verzija > z_verzija/.test(s)) return odgovor(urRacuni.filter((x) => x.status === "Ovjeren" && x.ovjera_verzija > x.z_verzija && x.ovjera_pecat && x.z_pokusaja < 12 && !x.z_pokusaj).slice(0, 10).map(urRed));
  if (/^\s*SELECT pdf AS datoteka FROM ulazni_racuni/.test(s)) return odgovor(urRacuni.filter((x) => x.id === params[0]).map((x) => ({ datoteka: x.pdf })));
  if (/^\s*SELECT ovjera_pecat AS datoteka FROM ulazni_racuni/.test(s)) return odgovor(urRacuni.filter((x) => x.id === params[0]).map((x) => ({ datoteka: x.ovjera_pecat })));
  if (/^\s*SELECT ovjera_raspodjela AS datoteka FROM ulazni_racuni/.test(s)) return odgovor(urRacuni.filter((x) => x.id === params[0]).map((x) => ({ datoteka: x.ovjera_raspodjela })));
  if (/^\s*SELECT pdf FROM ulazni_racuni WHERE id = \$1/.test(s)) return odgovor(urRacuni.filter((x) => x.id === params[0]).map((x) => ({ pdf: x.pdf })));
  if (/^\s*SELECT id, (?:izvor_kljuc, )?status, ovjeravatelj_id, datum[^]*FROM ulazni_racuni WHERE id = \$1/.test(s)) return odgovor(urRacuni.filter((x) => x.id === params[0]).map(urRed));
  let m = s.match(/SELECT value FROM app_data WHERE key = '([^']+)'/);
  if (m) return odgovor(store[m[1]] === undefined ? [] : [{ value: klon(store[m[1]]) }]);
  if (/SELECT value FROM app_data WHERE key = \$1/.test(s)) return odgovor(store[params[0]] === undefined ? [] : [{ value: klon(store[params[0]]) }]);
  // Kto stanje (kto-stanje.js).
  if (/FROM kto_plan ORDER BY id/.test(s)) return odgovor([...ktoPlan.values()].sort((a, b) => a.id.localeCompare(b.id)).map(klon));
  if (/SELECT count\(\*\)::int AS n FROM kto_plan/.test(s)) return odgovor([{ n: ktoPlan.size }]);
  if (/^\s*INSERT INTO kto_plan/.test(s)) { ktoPlan.set(params[0], { id: params[0], racun: params[1], podaci: JSON.parse(params[2]) }); return odgovor([{}]); }
  if (/^\s*DELETE FROM kto_plan WHERE id = \$1/.test(s)) { ktoPlan.delete(params[0]); return odgovor([]); }
  if (/INSERT INTO kto_postavke \(kljuc, vrijednost\) VALUES \('korekcije', jsonb_build_object/.test(s)) { const v = { ...(ktoPostavke.get("korekcije") || {}), [params[0]]: JSON.parse(params[1]) }; ktoPostavke.set("korekcije", v); return odgovor([{ vrijednost: klon(v) }]); }
  if (/UPDATE kto_postavke SET vrijednost = vrijednost - \$1::text WHERE kljuc = 'korekcije'/.test(s)) { if (!ktoPostavke.has("korekcije")) return odgovor([]); const v = { ...ktoPostavke.get("korekcije") }; delete v[params[0]]; ktoPostavke.set("korekcije", v); return odgovor([{ vrijednost: klon(v) }]); }
  if (/^\s*INSERT INTO kto_postavke/.test(s)) { ktoPostavke.set(params[0], JSON.parse(params[1])); return odgovor([{}]); }
  if (/FROM kto_postavke WHERE kljuc = \$1/.test(s)) return odgovor(ktoPostavke.has(params[0]) ? [{ vrijednost: klon(ktoPostavke.get(params[0])) }] : []);
  if (/FROM kto_povijest GROUP BY/.test(s)) { const g = new Map(); ktoPovijest.forEach((p) => { const k = `${p.racun}|${p.godina}`; g.set(k, { racun: p.racun, godina: p.godina, redaka: (g.get(k)?.redaka || 0) + 1 }); }); return odgovor([...g.values()]); }
  if (/FROM kto_povijest WHERE racun = \$1 AND godina = \$2/.test(s)) return odgovor(ktoPovijest.filter((p) => p.racun === params[0] && Number(p.godina) === Number(params[1])).sort((a, b) => a.rb - b.rb).map((p) => ({ podaci: klon(p.podaci) })));
  // Računi (racuni-knjige.js).
  if (/^\s*INSERT INTO knjige_izvori/.test(s)) { knjige.set(`${params[0]}|${params[1]}`, { vrsta: params[0], godina: params[1], datoteka: params[2], izmijenjeno_datoteke: params[3], sazetak: params[4], redovi: JSON.parse(params[5]), primljeno: new Date().toISOString() }); return odgovor([{}]); }
  if (/SELECT sazetak FROM knjige_izvori/.test(s)) { const k = knjige.get(`${params[0]}|${params[1]}`); return odgovor(k ? [{ sazetak: k.sazetak }] : []); }
  if (/FROM knjige_izvori WHERE vrsta = \$1 ORDER BY godina/.test(s)) return odgovor([...knjige.values()].filter((k) => k.vrsta === params[0]).sort((a, b) => b.godina - a.godina).slice(0, Number((s.match(/LIMIT (\d+)/) || [])[1]) || 1).map(klon));
  if (/^\s*INSERT INTO racuni_postavke/.test(s)) { racPostavke.set(params[0], JSON.parse(params[1])); return odgovor([{}]); }
  if (/FROM racuni_postavke WHERE kljuc = \$1/.test(s)) return odgovor(racPostavke.has(params[0]) ? [{ vrijednost: klon(racPostavke.get(params[0])) }] : []);
  if (/SELECT podaci FROM izlazni_racuni WHERE datum >= \$1/.test(s)) return odgovor(irRacuni.filter((x) => x.datum >= params[0]).map((x) => ({ podaci: klon(x.podaci) })));
  if (/SELECT racun, podaci FROM bankovni_izvodi WHERE datum >= \$1/.test(s)) return odgovor(bankIzvodi.filter((x) => x.datum >= params[0]).map((x) => ({ racun: x.racun, podaci: klon(x.podaci) })));
  // Bankovni izvodi (izvodi.js).
  if (/^\s*INSERT INTO bankovni_izvodi_postavke/.test(s)) { bankPostavke.set(params[0], JSON.parse(params[1])); return odgovor([{}]); }
  if (/FROM bankovni_izvodi_postavke WHERE kljuc = \$1/.test(s)) return odgovor(bankPostavke.has(params[0]) ? [{ vrijednost: klon(bankPostavke.get(params[0])) }] : []);
  if (/FROM bankovni_izvodi_postavke/.test(s)) return odgovor([...bankPostavke.entries()].map(([kljuc, v]) => ({ kljuc, vrijednost: klon(v) })));
  if (/^\s*INSERT INTO bankovni_izvodi \(/.test(s)) {
    const [id, racun, oznaka, datum, izvor_kljuc, sazetak, podaci] = params;
    const x = bankIzvodi.find((y) => y.oznaka === oznaka);
    if (x) Object.assign(x, { datum, izvor_kljuc, sazetak, podaci: JSON.parse(podaci) });
    else bankIzvodi.push({ id, racun, oznaka, datum, izvor_kljuc, sazetak, podaci: JSON.parse(podaci), primljeno: new Date().toISOString() });
    return odgovor([{}]);
  }
  if (/FROM bankovni_izvodi WHERE oznaka = \$1/.test(s)) return odgovor(bankIzvodi.filter((x) => x.oznaka === params[0]).map((x) => ({ id: x.id, sazetak: x.sazetak })));
  if (/FROM bankovni_izvodi WHERE racun = \$1 AND podaci->>'iban'/.test(s)) return odgovor(bankIzvodi.filter((x) => x.racun === params[0] && x.podaci?.iban).sort((a, b) => b.datum.localeCompare(a.datum)).slice(0, 1).map((x) => ({ iban: x.podaci.iban })));
  if (/FROM bankovni_izvodi WHERE datum >= \$1/.test(s)) return odgovor(bankIzvodi.filter((x) => x.datum >= params[0]).map(klon));
  m = s.match(/INSERT INTO app_data \(key, value, updated_at\) VALUES \('([^']+)', \$1/);
  if (m) { store[m[1]] = JSON.parse(params[0]); return odgovor([]); }
  if (/INSERT INTO app_data \(key, value, updated_at\) VALUES \(\$1, \$2/.test(s)) { store[params[0]] = JSON.parse(params[1]); return odgovor([]); }
  m = s.match(/UPDATE app_data SET value = \$1[^]*WHERE key = '([^']+)'/);
  if (m) { store[m[1]] = JSON.parse(params[0]); return odgovor([]); }
  return odgovor([]);
}
class Pool {
  query(sql, params) { return query(sql, params); }
  async end() {}
  async connect() { return { query, release() {} }; }
}
module.exports = { Pool };
