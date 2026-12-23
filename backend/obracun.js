// Obračun po situacijama (Aufmaß / Abrechnung) po projektu — zamjena za Excel "<RN>_Aufmaß, Abrechnungsblatt.xls" (vidi frontend/src/obracunSituacija.js).
//  • jedan dokument po projektu u tablici obracun_projekta (stvara se pri pokretanju, kao razduzenja); NIJE u app_data, pa ga zastarjeli
//    preglednik ne može prepisati cijelim popisom projekata, a spremanje projekta ne dira obračun
//  • čitanje: tko smije čitati projekte; spremanje: tko smije mijenjati projekte (isti uvjet kao detalj projekta)
//  • zaštita od zastarjelih kopija: spremanje nosi verziju koju je preglednik učitao; ako je u međuvremenu netko spremio novu → 409 + trenutno stanje
//  • fakturirani obračunski list se ne mijenja: dok ostaje "fakturirano", poslužitelj zadržava spremljene redove, snimku i iznos računa;
//    ne može se ni obrisati (najprije se vrati status)
//  • pravila njemačkih kupaca od 2027. (račun tek nakon usuglašavanja s Bauleitungom; neispravan račun se ne skraćuje nego odbija i ispravlja
//    NOVIM brojem) — provjeriPrijelaze: "Potvrđeno" traži tko je iz Bauleitunga potvrdio i kada, "Fakturirano" samo iz "Potvrđeno",
//    "Račun odbijen" samo iz "Fakturirano" (račun ide u povijest odbijenih, koja se ne briše), ispravljeni račun ne smije nositi odbijeni broj
//  • prilozi lista (tablica obracun_prilozi): potpisana potvrda Aufmaßa (PDF/JPG/PNG) i Aufmaß-/Abrechnungsblatt zamrznut pri fakturiranju;
//    most ih uz broj narudžbe kupca (Auftrags-Nr. iz zaglavlja) dodaje u XRechnung tog računa (GET /api/most/obracun/racun); uz to svaki takav
//    prilog u istoj transakciji dobiva red za Z: (dokumenti-z.js → upisiObracunZaZ) i most ga sprema u mapu projekta "Aufmaß, Abrechnungsblatt"
//  • uz odbijene račune poslužitelj javlja jesu li u Konplastu već stornirani (izlazni_racuni) — dok nisu, zarada ih broji kao prihod
//  • avansi (vorauszahlungen, A-Konto Rechnung): iznos (prijedlog % ugovora ili ručno), broj avansnog računa N/1/3 — od 16.12.2026. ga daje ERP
//    (sljedeći po redu, akonto.js), a kolegica isti broj upisuje u Konplast; njemački A-Konto PDF je prilog "akonto" (list_id = id avansa), most
//    iz podataka avansa odmah radi XRechnung (Vorauszahlungsrechnung 386, racunErp) i uspoređuje ga s Konplastom kad se tamo pojavi
const crypto = require("crypto");
const { vezaStorna } = require("./izlazni-racuni");
const AK = require("./akonto");
const { upisiObracunZaZ, ukloniObracunZaZ } = require("./dokumenti-z");
const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
const ID = /^[A-Za-z0-9_-]{1,60}$/;
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const STATUSI = ["nacrt", "poslano", "potvrdjeno", "fakturirano", "odbijeno"];
const VRSTE_PRILOGA = ["potpisano", "aufmass", "abrechnung", "akonto"];
const NAJVISE_PRILOG = 15 * 1024 * 1024;
// Vrsta datoteke po prvim bajtovima (ne vjeruje se nazivu ni zaglavlju preglednika).
const mimePriloga = (b) => (b.slice(0, 5).toString("latin1") === "%PDF-" ? "application/pdf" : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg" : b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? "image/png" : "");
const brojRacuna = (v) => String(v || "").replace(/\s+/g, "").toLowerCase();
const VRSTE_GRUPA = ["ugovor", "nachtrag"];
const MAX = { zaglavlje: 8, grupe: 40, stavke: 600, listovi: 80, redovi: 12, linije: 3000, bajtova: 1500000 };
const broj = (v, min = -1e10, max = 1e10) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : 0; };
const datum = (v) => (DATUM.test(String(v || "")) ? String(v) : "");
const id = (v) => { const s = String(v || ""); if (!ID.test(s)) throw greska(400, "Neispravan identifikator u obračunu."); return s; };

function ocistiRed(r) { return { kolicina: broj(r?.kolicina), posto: broj(r?.posto, 0, 100), dodatak: tekst(r?.dodatak, 120) }; }
// Avans (A-Konto): osnovica (ugovorena vrijednost), postotak, iznos (rucno = iznos upisan ručno, inače postotak × osnovica), broj računa iz Konplasta.
const ocistiAvanse = (niz) => (Array.isArray(niz) ? niz : []).slice(0, 20).map((v, i) => ({
  id: id(v?.id), rb: Math.floor(broj(v?.rb, 1, 99)) || i + 1, datum: datum(v?.datum), opis: tekst(v?.opis, 200), osnovica: broj(v?.osnovica, 0), postotak: broj(v?.postotak, 0, 100),
  iznos: broj(v?.iznos, 0), rucno: !!v?.rucno, zahlungsziel: datum(v?.zahlungsziel), racunBroj: tekst(v?.racunBroj, 40), napomena: tekst(v?.napomena, 600),
  vrijeme: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v?.vrijeme || "")) ? String(v.vrijeme) : "", // vrijeme izdavanja (A-Konto: "Datum und Uhrzeit")
}));
// Ugovorena vrijednost za kumulativ XRechnunga: ručno upisan iznos ugovora, inače ugovor + Nachträge po stavkama (neto nakon popusta) —
// isti izračun kao ugovorenaVrijednost u pregledniku.
const ugovorNeto = (ob) => (broj(ob?.ugovorenaVrijednost, 0) > 0 ? Math.round(broj(ob.ugovorenaVrijednost) * 100) / 100 : Math.round((ob?.grupe || []).reduce((a, g) => {
  const bruto = (g.stavke || []).filter((x) => x.tip !== "naslov").reduce((b, x) => b + Math.round(broj(x.kolicina) * broj(x.cijena) * 100) / 100, 0);
  return a + bruto - Math.round(bruto * broj(g.popustPct) / 100 * 100) / 100;
}, 0) * 100) / 100);
const ocistiOdbijene = (niz) => (Array.isArray(niz) ? niz : []).slice(0, 30)
  .map((o) => ({ broj: tekst(o?.broj, 40), datum: datum(o?.datum), iznos: broj(o?.iznos), odbijeno: datum(o?.odbijeno), razlog: tekst(o?.razlog, 600), zabiljezio: tekst(o?.zabiljezio, 120) }));
function ocistiSnimku(s) {
  if (!s || typeof s !== "object") return null;
  let linija = 0;
  const grupe = (Array.isArray(s.grupe) ? s.grupe : []).slice(0, MAX.grupe).map((g) => ({
    id: tekst(g?.id, 60), naziv: tekst(g?.naziv, 120), vrsta: VRSTE_GRUPA.includes(g?.vrsta) ? g.vrsta : "ugovor", zbroj: broj(g?.zbroj),
    ...(broj(g?.popust) > 0 ? { popustPct: broj(g?.popustPct, 0, 100), popust: broj(g?.popust), neto: broj(g?.neto) } : {}),
    linije: (Array.isArray(g?.linije) ? g.linije : []).filter(() => ++linija <= MAX.linije).map((l) => (l?.tip === "naslov"
      ? { tip: "naslov", pozicija: tekst(l.pozicija, 30), opis: tekst(l.opis, 600) }
      : { tip: "stavka", stavkaId: tekst(l?.stavkaId, 60), prvi: !!l?.prvi, pozicija: tekst(l?.pozicija, 30), opis: tekst(l?.opis, 600), dodatak: tekst(l?.dodatak, 120), jm: tekst(l?.jm, 12), cijena: broj(l?.cijena), kolicina: broj(l?.kolicina), posto: broj(l?.posto, 0, 100), iznos: broj(l?.iznos), ugovorKol: broj(l?.ugovorKol) })),
  }));
  return { grupe, ukupno: broj(s.ukupno), ...(broj(s.popust) > 0 ? { ukupnoBruto: broj(s.ukupnoBruto), popust: broj(s.popust) } : {}), prethodno: broj(s.prethodno), iznos: broj(s.iznos) };
}

// Broj narudžbe kupca za XRechnung (most): redak zaglavlja "Auftrags-Nr." / "Bestell-Nr." ako je upisan, inače brojevi upisani po
// grupama (glavni ugovor, Nachträge), bez ponavljanja, odvojeni zarezom.
function auftragsNrObracuna(ob) {
  const izZaglavlja = ((ob?.zaglavlje || []).find((z) => /auftrag|bestell/i.test(z?.oznaka || "") && String(z?.tekst || "").trim()) || {}).tekst;
  const izGrupa = [...new Set((ob?.grupe || []).map((g) => String(g?.auftragNr || "").trim()).filter(Boolean))].join(", ");
  return tekst(izZaglavlja || izGrupa, 100);
}

// Zaglavlje računa iz projekta (Osnovni podaci: Bauvorhaben, Gewerk, Kostenstelle, Gewerkenummer — od 16.12.2026.); BV i Gewerk bez upisa u
// projektu uzimaju se kao dosad iz zaglavlja obračuna. Isto koriste XRechnung (most), A-Konto i PDF-ovi obračuna u aplikaciji (obracunSituacija.js).
function podaciProjektaZaRacun(projekt, ob) {
  const izZaglavlja = (re) => tekst(((ob?.zaglavlje || []).find((z) => re.test(z?.oznaka || "") && String(z?.tekst || "").trim()) || {}).tekst, 200);
  return {
    bv: tekst(projekt?.bv, 200) || izZaglavlja(/^\s*(bv|bauvorhaben)\b/i),
    gewerk: tekst(projekt?.gewerk, 120) || izZaglavlja(/^\s*gewerk(?!e?nummer)/i),
    kostenstelle: tekst(projekt?.kostenstelle, 60),
    gewerkenummer: tekst(projekt?.gewerkenummer, 60),
  };
}

// Oblik i granice dokumenta (vrijednosti se ne izračunavaju ovdje — to radi preglednik; ovdje samo da u bazu ne uđe ništa neočekivano).
function ocistiObracun(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) throw greska(400, "Neispravan obračun.");
  const grupe = (Array.isArray(p.grupe) ? p.grupe : []);
  const listovi = (Array.isArray(p.listovi) ? p.listovi : []);
  if (grupe.length > MAX.grupe) throw greska(400, `Najviše ${MAX.grupe} grupa (ugovor i Nachträge).`);
  if (listovi.length > MAX.listovi) throw greska(400, `Najviše ${MAX.listovi} obračunskih listova.`);
  const stavkeIds = new Set();
  const out = {
    zaglavlje: (Array.isArray(p.zaglavlje) ? p.zaglavlje : []).slice(0, MAX.zaglavlje).map((z) => ({ oznaka: tekst(z?.oznaka, 40), tekst: tekst(z?.tekst, 200) })),
    auftraggeber: tekst(p.auftraggeber, 120),
    ugovorenaVrijednost: broj(p.ugovorenaVrijednost, 0), // ručni iznos ugovora (0 = po stavkama)
    napomena: tekst(p.napomena, 2000),
    grupe: grupe.map((g) => {
      const st = Array.isArray(g?.stavke) ? g.stavke : [];
      if (st.length > MAX.stavke) throw greska(400, `Najviše ${MAX.stavke} stavki u grupi.`);
      return {
        id: id(g?.id), naziv: tekst(g?.naziv, 120), vrsta: VRSTE_GRUPA.includes(g?.vrsta) ? g.vrsta : "ugovor", broj: tekst(g?.broj, 40), auftragNr: tekst(g?.auftragNr, 60), datum: datum(g?.datum), popustPct: broj(g?.popustPct, 0, 100),
        stavke: st.map((s) => {
          const sid = id(s?.id);
          if (stavkeIds.has(sid)) throw greska(400, "Dvije stavke obračuna imaju isti identifikator.");
          stavkeIds.add(sid);
          return s?.tip === "naslov"
            ? { id: sid, tip: "naslov", pozicija: tekst(s.pozicija, 30), opis: tekst(s.opis, 600), jm: "", cijena: 0, kolicina: 0 }
            : { id: sid, tip: "stavka", pozicija: tekst(s?.pozicija, 30), opis: tekst(s?.opis, 600), jm: tekst(s?.jm, 12), cijena: broj(s?.cijena), kolicina: broj(s?.kolicina) };
        }),
      };
    }),
    listovi: [],
    vorauszahlungen: ocistiAvanse(p.vorauszahlungen),
  };
  if (new Set(out.vorauszahlungen.map((v) => v.id)).size !== out.vorauszahlungen.length) throw greska(400, "Dva avansa imaju isti identifikator.");
  const rbovi = new Set();
  out.listovi = listovi.map((l) => {
    const rb = Math.floor(broj(l?.rb, 1, 999));
    if (rbovi.has(rb)) throw greska(400, "Dva obračunska lista imaju isti redni broj.");
    rbovi.add(rb);
    const redovi = {};
    Object.entries(l?.redovi && typeof l.redovi === "object" ? l.redovi : {}).forEach(([k, v]) => {
      if (!stavkeIds.has(k) || !Array.isArray(v)) return;
      redovi[k] = v.slice(0, MAX.redovi).map(ocistiRed);
    });
    const status = STATUSI.includes(l?.status) ? l.status : "nacrt";
    const o = { id: id(l?.id), rb, datum: datum(l?.datum), konacni: !!l?.konacni, status, datumPotvrde: datum(l?.datumPotvrde), potvrdio: tekst(l?.potvrdio, 120), racunBroj: tekst(l?.racunBroj, 40), racunDatum: datum(l?.racunDatum), napomena: tekst(l?.napomena, 1000), odbijeniRacuni: ocistiOdbijene(l?.odbijeniRacuni), redovi };
    if (status === "fakturirano") {
      const snimka = ocistiSnimku(l?.snimka);
      if (!snimka) throw greska(400, `Fakturirani list ${rb} nema snimku obračuna.`);
      if (!o.racunBroj) throw greska(400, `Fakturirani list ${rb} nema broj računa.`);
      o.snimka = snimka;
      o.racunIznos = l?.racunIznos !== undefined && l?.racunIznos !== "" && Number.isFinite(Number(l.racunIznos)) ? broj(l.racunIznos) : snimka.iznos;
    }
    return o;
  });
  if (Buffer.byteLength(JSON.stringify(out)) > MAX.bajtova) throw greska(413, "Obračun je prevelik.");
  return out;
}

// Fakturirani listovi iz baze ostaju kakvi jesu dok su fakturirani (redovi, snimka, iznos i broj računa); brisanje fakturiranog lista se odbija.
function zastitiFakturirane(stari, novi) {
  const stariFakt = new Map((stari?.listovi || []).filter((l) => l.status === "fakturirano").map((l) => [l.id, l]));
  const noviPoId = new Map(novi.listovi.map((l) => [l.id, l]));
  for (const [lid, s] of stariFakt) {
    const n = noviPoId.get(lid);
    if (!n) throw greska(409, `Fakturirani obračunski list ${s.rb} ne može se obrisati — najprije mu vratite status.`);
    if (n.status === "fakturirano") Object.assign(n, { rb: s.rb, redovi: s.redovi, snimka: s.snimka, racunIznos: s.racunIznos, racunBroj: s.racunBroj });
  }
  return novi;
}

// Prijelazi statusa prema stanju u bazi (preglednik ih provjerava isto, ali poslužitelj je mjerodavan). Povijest odbijenih računa piše samo
// poslužitelj: pri prijelazu Fakturirano → Račun odbijen dodaje račun iz baze (broj, datum, iznos) s razlogom iz zahtjeva; inače ostaje kakva je.
// Provjere vrijede samo za PRIJELAZE — listovi fakturirani prije ovih pravila (bez potvrde Bauleitunga) ostaju kakvi jesu.
function provjeriPrijelaze(stari, novi, ime, danas) {
  const stariPoId = new Map((stari?.listovi || []).map((l) => [l.id, l]));
  const noviIds = new Set(novi.listovi.map((l) => l.id));
  const izgubljen = (stari?.listovi || []).find((l) => !noviIds.has(l.id) && (l.odbijeniRacuni || []).length);
  if (izgubljen) throw greska(409, `List ${izgubljen.rb} ima odbijeni račun — ne briše se, da ostane zapis o odbijanju.`);
  for (const n of novi.listovi) {
    const s = stariPoId.get(n.id);
    const prije = s?.status || null;
    const povijest = ocistiOdbijene(s?.odbijeniRacuni).filter((o) => o.broj);
    if (n.status === "potvrdjeno" && !["potvrdjeno", "fakturirano"].includes(prije) && (!n.datumPotvrde || !n.potvrdio)) {
      throw greska(400, `List ${n.rb}: upišite tko je iz Bauleitunga potvrdio obračun i datum potvrde.`);
    }
    if (n.status === "fakturirano" && prije !== "fakturirano") {
      if (prije !== "potvrdjeno") throw greska(400, `List ${n.rb}: račun se izdaje tek nakon potvrde Bauleitunga — najprije spremite list kao „Potvrđeno”.`);
      if (povijest.some((o) => brojRacuna(o.broj) === brojRacuna(n.racunBroj))) throw greska(400, `List ${n.rb}: račun ${n.racunBroj} je odbijen — ispravljeni račun mora imati novi broj.`);
    }
    if (n.status === "odbijeno" && prije !== "odbijeno") {
      if (prije !== "fakturirano") throw greska(400, `List ${n.rb}: „Račun odbijen” može se označiti samo na fakturiranom listu.`);
      const zahtjev = (n.odbijeniRacuni || []).slice(-1)[0];
      if (!zahtjev?.razlog) throw greska(400, `List ${n.rb}: upišite razlog odbijanja računa (što je kupac naveo).`);
      n.odbijeniRacuni = [...povijest, { broj: s.racunBroj, datum: s.racunDatum || "", iznos: broj(s.racunIznos), odbijeno: zahtjev.odbijeno || danas, razlog: zahtjev.razlog, zabiljezio: tekst(ime, 120) }];
      n.racunBroj = "";
      n.racunDatum = "";
    } else {
      n.odbijeniRacuni = povijest;
    }
  }
  return novi;
}

const SQL = {
  jedan: "SELECT podaci, verzija, izmijenjeno, izmijenio FROM obracun_projekta WHERE projekt_id = $1",
  jedanZakljucaj: "SELECT podaci, verzija FROM obracun_projekta WHERE projekt_id = $1 FOR UPDATE",
  unos: "INSERT INTO obracun_projekta (projekt_id, podaci, verzija, izmijenjeno, izmijenio) VALUES ($1, $2, 1, now(), $3)",
  izmjena: "UPDATE obracun_projekta SET podaci = $2, verzija = verzija + 1, izmijenjeno = now(), izmijenio = $3 WHERE projekt_id = $1 AND verzija = $4",
  prilozi: "SELECT id, list_id, vrsta, naziv, mime, velicina, dodano, dodao FROM obracun_prilozi WHERE projekt_id = $1 ORDER BY dodano",
  priloziLista: "SELECT id, vrsta, naziv, mime FROM obracun_prilozi WHERE projekt_id = $1 AND list_id = $2 ORDER BY dodano",
  prilog: "SELECT id, projekt_id, list_id, vrsta, naziv, mime, sadrzaj FROM obracun_prilozi WHERE id = $1",
  obrisiVrstu: "DELETE FROM obracun_prilozi WHERE projekt_id = $1 AND list_id = $2 AND vrsta = $3",
  obrisiPrilog: "DELETE FROM obracun_prilozi WHERE id = $1 AND projekt_id = $2",
  unosPriloga: "INSERT INTO obracun_prilozi (id, projekt_id, list_id, vrsta, naziv, mime, velicina, sadrzaj, dodano, dodao) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), $9)",
  // Izlazni računi (izlazni-racuni.js) za provjeru storna odbijenih računa: odobrenja (storno, OKI) i sami odbijeni računi.
  sviObracuni: "SELECT projekt_id, podaci, verzija FROM obracun_projekta",
  stanjeKonplasta: "SELECT vrijednost FROM most_stanje WHERE kljuc = $1",
  spremiStanjeKonplasta: `INSERT INTO most_stanje (kljuc, vrijednost, azurirano) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (kljuc) DO UPDATE SET vrijednost = EXCLUDED.vrijednost, azurirano = now()`,
  zaStorno: "SELECT vrsta, podaci->>'broj' AS broj, podaci->'napomene' AS napomene, podaci->'vezaRacun' AS veza, podaci->'iznosi'->>'neto' AS neto FROM izlazni_racuni WHERE vrsta = 'odobrenje' OR podaci->>'broj' = ANY($1::text[])",
};

// Za svaki odbijeni račun: je li u ERP-u (iz Konplasta) i je li već storniran — zbroj storna/odobrenja koja se na njega pozivaju (napomena
// "Storno računa br. …" ili veza odobrenja) poništava cijeli iznos računa; djelomično = odobren samo dio.
async function stanjeOdbijenih(pool, podaci) {
  const brojevi = [...new Set((podaci?.listovi || []).flatMap((l) => (l.odbijeniRacuni || []).map((o) => o.broj)).filter(Boolean))];
  if (!brojevi.length) return {};
  let redovi = [];
  try { redovi = (await pool.query(SQL.zaStorno, [brojevi])).rows; } catch { return {}; } // bez tablice izlaznih računa — nema podatka
  const odgovara = (veza, b) => !!veza?.broj && (String(veza.broj).includes("/") ? brojRacuna(veza.broj) === brojRacuna(b) : brojRacuna(b).startsWith(`${brojRacuna(veza.broj)}/`));
  return Object.fromEntries(brojevi.map((b) => {
    const racun = redovi.find((r) => r.vrsta === "racun" && brojRacuna(r.broj) === brojRacuna(b));
    const storno = redovi.filter((r) => r.vrsta === "odobrenje" && (odgovara(r.veza, b) || odgovara(vezaStorna(r.napomene || []), b))).reduce((a, r) => a + broj(r.neto), 0);
    const storniran = !!racun && Math.abs(broj(racun.neto) + storno) < 0.05;
    return [b, { uErpu: !!racun, storniran, djelomicno: !storniran && storno < -0.004 }];
  }));
}

// ---------- Fakture-IZVOZ (fakture-izvoz.js) ----------
// Knjigovodstvo fakturira list iz Financija → Fakture-IZVOZ bez prava mijenjanja projekata, pa zahtjev smije promijeniti SAMO fakturiranje tog
// lista (status Potvrđeno → Fakturirano, broj/datum/iznos računa, snimka); sve ostalo mora biti isto kao u bazi.
const POLJA_FAKTURIRANJA = ["status", "racunBroj", "racunDatum", "racunIznos", "snimka"];
const stabilno = (v) => (Array.isArray(v) ? `[${v.map(stabilno).join(",")}]` : v && typeof v === "object"
  ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stabilno(v[k])}`).join(",")}}` : JSON.stringify(v ?? null));
function samoFakturiranjeLista(stari, novi, listId) {
  const bez = (doc) => stabilno({ ...doc, listovi: (doc?.listovi || []).map((l) => (l.id === listId ? Object.fromEntries(Object.entries(l).filter(([k]) => !POLJA_FAKTURIRANJA.includes(k))) : l)) });
  const s = (stari?.listovi || []).find((l) => l.id === listId), n = (novi?.listovi || []).find((l) => l.id === listId);
  if (!s || !n) throw greska(404, "Obračunski list nije pronađen.");
  if (bez(ocistiObracun(stari)) !== bez(novi)) throw greska(409, "Obračun je u međuvremenu promijenjen (ili zahtjev mijenja i druge podatke osim fakturiranja lista) — osvježite Fakture-IZVOZ i pokušajte ponovno.");
  if (s.status !== "potvrdjeno" || n.status !== "fakturirano") throw greska(400, `List ${s.rb}: fakturira se samo list potvrđen s Bauleitungom (status „Potvrđeno”).`);
  if (!String(n.racunBroj || "").trim()) throw greska(400, "Nedostaje broj računa iz Konplasta.");
  return n;
}

// Kumulativ za XRechnung iz ERP obračuna (umjesto kumulativ.json u mapi računa) — isti oblik i isto pravilo kao most/lib/kumulativ.js:
// avansi (A-Konto, s brojem računa) + fakturirani listovi PRIJE računa broj X; "iznos" prijašnjeg računa = ono što je kupac trebao platiti
// (iznos računa − odbitak avansa, razmjerno: avans do kumulativa S = min(V, V × S / G); Schlussrechnung odbija sav preostali avans),
// "kumulativ" = fakturirano zaključno s tim računom. Vraća null ako račun X nije fakturirani list obračuna.
function kumulativZaMost(ob, brojRac) {
  if (!ob) return null;
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const poRb = (a, b) => broj(a.rb) - broj(b.rb);
  const avansi = (ob.vorauszahlungen || []).filter((v) => String(v.racunBroj || "").trim()).sort(poRb);
  const V = r2(avansi.reduce((a, v) => a + broj(v.iznos), 0));
  let G = ugovorNeto(ob) || broj(avansi[0]?.osnovica);
  if (!(G > 0)) G = V > 0 ? V : 1;
  const listovi = (ob.listovi || []).filter((l) => l.status === "fakturirano").sort(poRb);
  const i = listovi.findIndex((l) => brojRacuna(l.racunBroj) === brojRacuna(brojRac));
  if (i === -1) return null;
  const avansDo = (S) => (V > 0 ? r2(Math.min(V, (V * S) / G)) : 0);
  const racuni = avansi.map((v, k) => ({ oznaka: `R${k + 1}`, vrsta: "aconto", broj: tekst(v.racunBroj, 40), datum: datum(v.datum), iznos: r2(v.iznos) }));
  let kum = 0;
  for (const l of listovi.slice(0, i)) {
    const iznos = r2(l.racunIznos !== undefined && l.racunIznos !== "" ? l.racunIznos : l.snimka?.iznos);
    const prije = kum;
    kum = r2(kum + iznos);
    const odbitak = l.konacni ? r2(V - avansDo(prije)) : r2(avansDo(kum) - avansDo(prije));
    racuni.push({ oznaka: `R${racuni.length + 1}`, vrsta: "racun", broj: tekst(l.racunBroj, 40), datum: datum(l.racunDatum), iznos: r2(iznos - odbitak), kumulativ: kum });
  }
  return { gesamtauftrag: r2(G), vorauszahlung: V, racuni, izvor: "ERP" };
}

function registrirajObracun(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, ucitajKljuc, express, mostAutentikacija } = d;
  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS obracun_projekta (
        projekt_id text PRIMARY KEY, podaci jsonb NOT NULL, verzija integer NOT NULL DEFAULT 1,
        izmijenjeno timestamptz NOT NULL DEFAULT now(), izmijenio text NOT NULL DEFAULT '')`);
      await pool.query(`CREATE TABLE IF NOT EXISTS obracun_prilozi (
        id text PRIMARY KEY, projekt_id text NOT NULL, list_id text NOT NULL, vrsta text NOT NULL, naziv text NOT NULL, mime text NOT NULL,
        velicina integer NOT NULL, sadrzaj bytea NOT NULL, dodano timestamptz NOT NULL DEFAULT now(), dodao text NOT NULL DEFAULT '')`);
      await pool.query("CREATE INDEX IF NOT EXISTS idx_obracun_prilozi_projekt ON obracun_prilozi (projekt_id, list_id)");
      for (const t of ["obracun_projekta", "obracun_prilozi"]) {
        await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
        await pool.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${t} FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${t} FROM authenticated; END IF; END $$`);
      }
    } catch (e) {
      console.error("Greška kod pripreme tablice obračuna:", e);
    }
  };
  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message, ...(e.dodatno || {}) });
      console.error("Greška obračuna:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  const dozvole = async (req) => izracunajDozvoljeneKljuceve(await ucitajPozicijuZaposlenika(req.zaposlenikId));
  const projekt = async (projektId) => {
    if (!ID.test(String(projektId || ""))) throw greska(400, "Neispravan projekt.");
    const p = ((await ucitajKljuc("projekti")) || []).find((x) => x.id === projektId);
    if (!p) throw greska(404, "Projekt nije pronađen.");
    return p;
  };
  const imeZaposlenika = async (zid) => { const z = ((await ucitajKljuc("zaposlenici")) || []).find((x) => x.id === zid); return z ? `${z.ime || ""} ${z.prezime || ""}`.trim() : ""; };
  const odgovor = (r) => (r ? { podaci: r.podaci, verzija: r.verzija, izmijenjeno: r.izmijenjeno, izmijenio: r.izmijenio } : { podaci: null, verzija: 0, izmijenjeno: null, izmijenio: "" });
  const prilozi = async (projektId) => (await pool.query(SQL.prilozi, [projektId])).rows.map((p) => ({ id: p.id, listId: p.list_id, vrsta: p.vrsta, naziv: p.naziv, mime: p.mime, velicina: Number(p.velicina) || 0, dodano: p.dodano, dodao: p.dodao }));
  const danasHr = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });
  // Što most javlja o Konplastu (IP) i mapi PREDUJAM (akonto.js); bez tablice / podatka → null.
  const stanjeKonplasta = async () => { try { return (await pool.query(SQL.stanjeKonplasta, ["avansiKonplast"])).rows[0]?.vrijednost || null; } catch { return null; } };
  const kupacProjekta = async (p) => (p?.kupacId ? ((await ucitajKljuc("kupci")) || []).find((k) => k.id === p.kupacId) || null : null);
  // Odgovor aplikaciji: obračun + prilozi listova + stanje storna odbijenih računa + avansi u Konplastu (usporedba s ERP-om).
  const puniOdgovor = async (projektId) => {
    const o = odgovor((await pool.query(SQL.jedan, [projektId])).rows[0]);
    let akontoKonplast = {};
    if ((o.podaci?.vorauszahlungen || []).some((v) => AK.redniBrojAkonta(v.racunBroj))) {
      const p = ((await ucitajKljuc("projekti")) || []).find((x) => x.id === projektId);
      const danas = danasHr();
      akontoKonplast = AK.usporedbeObracuna(o.podaci, await stanjeKonplasta(), { kupac: await kupacProjekta(p), sifra: p?.sifra || "", godina: Number(danas.slice(0, 4)), danas });
    }
    return { ...o, prilozi: await prilozi(projektId), odbijeni: await stanjeOdbijenih(pool, o.podaci), akontoKonplast };
  };

  // Sljedeći slobodni broj avansnog računa: GET ?godina=2026&avans=<id avansa koji se uređuje> → { prijedlog: "10/1/3", n, izvori: { erp, konplast, z }, … }.
  app.get("/api/obracun/akonto/sljedeci", autentikacija, obradi(async (req, res) => {
    if (!(await dozvole(req)).citljivo.has("projekti")) throw greska(403, "Vaša pozicija nema pristup projektima.");
    const tekuca = Number(danasHr().slice(0, 4));
    const godina = /^\d{4}$/.test(String(req.query.godina || "")) ? Number(req.query.godina) : tekuca;
    const avans = ID.test(String(req.query.avans || "")) ? String(req.query.avans) : null;
    const obracuni = (await pool.query(SQL.sviObracuni)).rows.map((x) => ({ projektId: x.projekt_id, podaci: x.podaci }));
    res.json(AK.sljedeciBrojAkonta({ obracuni, stanje: await stanjeKonplasta(), godina, bezAvansa: avans }));
  }));

  app.get("/api/obracun/projekt/:id", autentikacija, obradi(async (req, res) => {
    if (!(await dozvole(req)).citljivo.has("projekti")) throw greska(403, "Vaša pozicija nema pristup projektima.");
    await projekt(req.params.id);
    res.json(await puniOdgovor(req.params.id));
  }));

  // body: { podaci, verzija } — verzija = ona koju je preglednik učitao (0 = obračun još ne postoji).
  app.put("/api/obracun/projekt/:id", autentikacija, obradi(async (req, res) => {
    if (!(await dozvole(req)).pisivo.has("projekti")) throw greska(403, "Vaša pozicija nema ovlaštenje za mijenjanje projekata.");
    await projekt(req.params.id);
    const novi = ocistiObracun(req.body?.podaci);
    const verzija = Math.floor(broj(req.body?.verzija, 0, 1e9));
    const ime = await imeZaposlenika(req.zaposlenikId);
    // Broj avansnog računa (N/1/3) smije imati samo jedan avans u godini — ni na drugom projektu (ERP daje brojeve, akonto.js).
    if (novi.vorauszahlungen.some((v) => v.racunBroj)) {
      const [svi, projekti] = await Promise.all([pool.query(SQL.sviObracuni).then((r) => r.rows.map((x) => ({ projektId: x.projekt_id, podaci: x.podaci }))), ucitajKljuc("projekti")]);
      const stari = svi.find((x) => x.projektId === req.params.id)?.podaci?.vorauszahlungen || [];
      const dup = AK.duplikatAkonta({ projektId: req.params.id, avansi: novi.vorauszahlungen, obracuni: svi, projekti: projekti || [], stari, godina: Number(danasHr().slice(0, 4)) });
      if (dup) throw greska(400, dup); // 400, ne 409 — 409 aplikacija čita kao "netko je u međuvremenu spremio" i učitava novo stanje
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const stari = (await client.query(SQL.jedanZakljucaj, [req.params.id])).rows[0];
      const trenutna = stari ? stari.verzija : 0;
      if (trenutna !== verzija) {
        await client.query("ROLLBACK");
        const sada = (await pool.query(SQL.jedan, [req.params.id])).rows[0];
        throw Object.assign(greska(409, `Obračun je u međuvremenu promijenio ${sada?.izmijenio || "drugi korisnik"} — učitano je novo stanje, ponovite izmjenu.`), { dodatno: odgovor(sada) });
      }
      zastitiFakturirane(stari?.podaci, novi);
      provjeriPrijelaze(stari?.podaci, novi, ime, danasHr());
      if (stari) await client.query(SQL.izmjena, [req.params.id, JSON.stringify(novi), ime, verzija]);
      else await client.query(SQL.unos, [req.params.id, JSON.stringify(novi), ime]);
      // Prilozi obrisanih listova se brišu; list koji više nije fakturiran gubi zamrznuti Aufmaß/Abrechnungsblatt (potpisana potvrda ostaje).
      const ids = new Set([...novi.listovi.map((l) => l.id), ...novi.vorauszahlungen.map((v) => v.id)]);
      for (const v of stari?.podaci?.vorauszahlungen || []) if (!ids.has(v.id)) await client.query(SQL.obrisiVrstu, [req.params.id, v.id, "akonto"]);
      const noviPoId = new Map(novi.listovi.map((l) => [l.id, l]));
      for (const l of stari?.podaci?.listovi || []) {
        if (!ids.has(l.id)) {
          for (const v of VRSTE_PRILOGA) await client.query(SQL.obrisiVrstu, [req.params.id, l.id, v]);
          await bezZ(client, l.id, VRSTE_PRILOGA, true);
        } else if (l.status === "fakturirano" && noviPoId.get(l.id).status !== "fakturirano") {
          for (const v of ["aufmass", "abrechnung"]) await client.query(SQL.obrisiVrstu, [req.params.id, l.id, v]);
          await bezZ(client, l.id, ["aufmass", "abrechnung"], true);
        }
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    res.json({ ok: true, ...(await puniOdgovor(req.params.id)) });
  }));

  // ---------- Prilozi lista ----------
  // PUT ?list=<id lista>&vrsta=potpisano|aufmass|abrechnung&naziv=<naziv> — tijelo su bajtovi (PDF; potpisana potvrda smije biti i JPG/PNG).
  // Isti list i vrsta imaju jedan prilog (novi zamjenjuje stari). Aufmaß/Abrechnungsblatt se spremaju samo za fakturirani list.
  app.put("/api/obracun/projekt/:id/prilog", autentikacija, express.raw({ type: () => true, limit: NAJVISE_PRILOG }), obradi(async (req, res) => {
    if (!(await dozvole(req)).pisivo.has("projekti")) throw greska(403, "Vaša pozicija nema ovlaštenje za mijenjanje projekata.");
    await projekt(req.params.id);
    const listId = String(req.query.list || "");
    const vrsta = String(req.query.vrsta || "");
    if (!ID.test(listId)) throw greska(400, "Neispravan obračunski list.");
    if (!VRSTE_PRILOGA.includes(vrsta)) throw greska(400, "Neispravna vrsta priloga.");
    const bajtovi = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!bajtovi.length) throw greska(400, "Datoteka je prazna.");
    const mime = mimePriloga(bajtovi);
    if (!mime || (vrsta !== "potpisano" && mime !== "application/pdf")) throw greska(400, vrsta === "potpisano" ? "Potvrda mora biti PDF, JPG ili PNG." : "Prilog mora biti PDF.");
    const ob = (await pool.query(SQL.jedan, [req.params.id])).rows[0]?.podaci;
    const list = vrsta === "akonto" ? (ob?.vorauszahlungen || []).find((v) => v.id === listId) : (ob?.listovi || []).find((l) => l.id === listId);
    if (!list) throw greska(404, vrsta === "akonto" ? "Avans ne postoji — najprije ga spremite." : "Obračunski list ne postoji — najprije ga spremite.");
    if (vrsta === "akonto" && !list.racunBroj) throw greska(409, "A-Konto Rechnung se sprema tek kad avans ima broj računa (N/1/3).");
    if (["aufmass", "abrechnung"].includes(vrsta) && list.status !== "fakturirano") throw greska(409, "Aufmaß i Abrechnungsblatt spremaju se samo za fakturirani list.");
    const nastavak = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" }[mime];
    const naziv = (tekst(req.query.naziv, 160).replace(/[\\/:*?"<>|]+/g, "-") || `${vrsta}-${list.rb}`).replace(/\.(pdf|jpe?g|png)$/i, "") + `.${nastavak}`;
    const pid = crypto.randomUUID();
    const ime = await imeZaposlenika(req.zaposlenikId);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(SQL.obrisiVrstu, [req.params.id, listId, vrsta]);
      await client.query(SQL.unosPriloga, [pid, req.params.id, listId, vrsta, naziv, mime, bajtovi.length, bajtovi, ime]);
      await uZ(client, { projektId: req.params.id, listId, vrsta, naziv, bajtovi, datum: list.datum, kreirao: req.zaposlenikId || null, kreiraoIme: ime });
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    res.json({ ok: true, prilozi: await prilozi(req.params.id) });
  }));

  app.get("/api/obracun/projekt/:id/prilog/:pid", autentikacija, obradi(async (req, res) => {
    if (!(await dozvole(req)).citljivo.has("projekti")) throw greska(403, "Vaša pozicija nema pristup projektima.");
    const p = (await pool.query(SQL.prilog, [String(req.params.pid || "")])).rows[0];
    if (!p || p.projekt_id !== req.params.id) throw greska(404, "Prilog nije pronađen.");
    res.setHeader("Content-Type", p.mime);
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(p.naziv)}`);
    res.send(Buffer.from(p.sadrzaj));
  }));

  // Briše se samo potpisana potvrda (Aufmaß/Abrechnungsblatt fakturiranog lista je zapis onoga što je fakturirano).
  app.delete("/api/obracun/projekt/:id/prilog/:pid", autentikacija, obradi(async (req, res) => {
    if (!(await dozvole(req)).pisivo.has("projekti")) throw greska(403, "Vaša pozicija nema ovlaštenje za mijenjanje projekata.");
    const p = (await pool.query(SQL.prilog, [String(req.params.pid || "")])).rows[0];
    if (!p || p.projekt_id !== req.params.id) throw greska(404, "Prilog nije pronađen.");
    if (p.vrsta !== "potpisano") throw greska(409, "Aufmaß i Abrechnungsblatt fakturiranog lista ne brišu se ručno.");
    await pool.query(SQL.obrisiPrilog, [p.id, req.params.id]);
    await bezZ(pool, p.list_id, [p.vrsta]); // red koji još čeka most ne smije obrisanu datoteku ipak upisati u mapu projekta
    res.json({ ok: true, prilozi: await prilozi(req.params.id) });
  }));

  // ---------- Most: XRechnung računa iz obračuna ----------
  // Za račun broj X projekta (šifra) vraća fakturirani list s tim računom: broj narudžbe kupca (Auftrags-Nr. iz zaglavlja), potvrdu Bauleitunga
  // i popis priloga (potpisana potvrda, Aufmaß-, Abrechnungsblatt) koje most dohvaća pojedinačno i dodaje u XRechnung.
  if (mostAutentikacija) {
    app.get("/api/most/obracun/racun", mostAutentikacija, obradi(async (req, res) => {
      const sifra = tekst(req.query.sifra, 60), broj = brojRacuna(req.query.broj);
      const p = ((await ucitajKljuc("projekti")) || []).find((x) => String(x.sifra || "").trim() === sifra);
      if (!p || !broj) return res.json({ nadjeno: false });
      const red = (await pool.query(SQL.jedan, [p.id])).rows[0];
      const ob = red?.podaci;
      const auftragsNr = auftragsNrObracuna(ob);
      const gesamtauftrag = ugovorNeto(ob);
      // Avansni račun (A-Konto): broj iz Konplasta na avansu u obračunu → njemački A-Konto PDF i podaci avansa.
      // "10-1-3" i "10/1/3" su isti broj (most šalje normalizirani, korisnik može upisati bilo koji).
      const avans = (ob?.vorauszahlungen || []).find((v) => v.racunBroj && (brojRacuna(v.racunBroj) === broj || AK.normalizirajBrojAkonta(v.racunBroj) === AK.normalizirajBrojAkonta(broj)));
      if (avans) {
        const pr = (await pool.query(SQL.priloziLista, [p.id, avans.id])).rows.filter((x) => x.vrsta === "akonto").map((x) => ({ id: x.id, vrsta: x.vrsta, naziv: x.naziv, mime: x.mime }));
        // racunErp: sve što most treba za XRechnung bez Konplasta (kupac, tvrtka, IBAN, iznos, datumi); kontakt = tko je zadnji spremio obračun.
        const racunErp = AK.redniBrojAkonta(avans.racunBroj)
          ? { ...AK.racunErpAvansa({ avans, ob, projekt: p, kupac: await kupacProjekta(p), tvrtka: (await ucitajKljuc("postavkeTvrtke")) || {}, kontakt: red?.izmijenio || "" }), bv: podaciProjektaZaRacun(p, ob).bv }
          : null;
        return res.json({ nadjeno: true, auftragsNr, gesamtauftrag: gesamtauftrag || avans.osnovica || 0, list: {}, vorauszahlung: { opis: avans.opis, postotak: avans.postotak, osnovica: avans.osnovica, iznos: avans.iznos }, prilozi: pr, ...(racunErp ? { racunErp } : {}) });
      }
      const list = (ob?.listovi || []).find((l) => l.status === "fakturirano" && brojRacuna(l.racunBroj) === broj);
      if (!list) return res.json({ nadjeno: false });
      const redoslijed = { potpisano: 0, aufmass: 1, abrechnung: 2 };
      const prilozi = (await pool.query(SQL.priloziLista, [p.id, list.id])).rows.sort((a, b) => redoslijed[a.vrsta] - redoslijed[b.vrsta]).map((x) => ({ id: x.id, vrsta: x.vrsta, naziv: x.naziv, mime: x.mime }));
      // kumulativ: avansi i prijašnji računi iz ERP obračuna — most ga koristi kad uz račune nema kumulativ.json (novi projekti, Fakture-IZVOZ).
      res.json({ nadjeno: true, auftragsNr, gesamtauftrag, list: { rb: list.rb, konacni: !!list.konacni, datumPotvrde: list.datumPotvrde || "", potvrdio: list.potvrdio || "" }, prilozi, kumulativ: kumulativZaMost(ob, broj) });
    }));
    // Zaglavlje XRechnunga iz projekta (BV, Gewerk, Kostenstelle, Gewerkenummer) — za svaki račun projekta, i bez obračuna.
    app.get("/api/most/projekt-podaci", mostAutentikacija, obradi(async (req, res) => {
      const sifra = tekst(req.query.sifra, 60);
      const p = ((await ucitajKljuc("projekti")) || []).find((x) => String(x.sifra || "").trim() === sifra);
      if (!p) return res.json({ nadjeno: false });
      const ob = (await pool.query(SQL.jedan, [p.id])).rows[0]?.podaci;
      res.json({ nadjeno: true, ...podaciProjektaZaRacun(p, ob) });
    }));
    // Avansni računi u Konplastu (IP) i datoteke u mapi PREDUJAM (most/lib/avansi-konplast.js, svake 2 minute kad se nešto promijeni).
    app.post("/api/most/avansi-konplast", mostAutentikacija, obradi(async (req, res) => {
      const stanje = AK.ocistiStanjeKonplasta(req.body, new Date().toISOString(), await stanjeKonplasta());
      await pool.query(SQL.spremiStanjeKonplasta, ["avansiKonplast", JSON.stringify(stanje)]);
      res.json({ ok: true, godina: Object.keys(stanje.godine) });
    }));
    app.get("/api/most/obracun/prilog/:pid", mostAutentikacija, obradi(async (req, res) => {
      const p = (await pool.query(SQL.prilog, [String(req.params.pid || "")])).rows[0];
      if (!p) throw greska(404, "Prilog nije pronađen.");
      res.setHeader("Content-Type", p.mime);
      res.send(Buffer.from(p.sadrzaj));
    }));
  }

  pripremi();
  return { pripremi };
}

// Red za Z: (Aufmaß/Abrechnung/potpisana potvrda u mapu projekta) unutar transakcije priloga. Ide kroz SAVEPOINT: ako upis za Z: ne uspije,
// prilog i fakturiranje se svejedno spremaju (Z: se može nadoknaditi), a greška se samo zabilježi.
async function uZ(client, podaci) {
  await client.query("SAVEPOINT dokumenti_z");
  try {
    await upisiObracunZaZ(client, podaci);
    await client.query("RELEASE SAVEPOINT dokumenti_z");
  } catch (e) {
    await client.query("ROLLBACK TO SAVEPOINT dokumenti_z").catch(() => {});
    console.error("Prilog obračuna nije upisan za Z:", e.message);
  }
}

// Obrisani prilog (i prilozi obrisanog lista ili lista koji više nije fakturiran) ne ide na Z:: uklanja se red koji još čeka most.
// U transakciji (uTransakciji) ide kroz SAVEPOINT kao uZ — greška ne ruši spremanje obračuna, samo se zabilježi.
async function bezZ(db, listId, vrste, uTransakciji = false) {
  if (uTransakciji) await db.query("SAVEPOINT dokumenti_z");
  try {
    for (const v of vrste) await ukloniObracunZaZ(db, listId, v);
    if (uTransakciji) await db.query("RELEASE SAVEPOINT dokumenti_z");
  } catch (e) {
    if (uTransakciji) await db.query("ROLLBACK TO SAVEPOINT dokumenti_z").catch(() => {});
    console.error("Red za Z: obrisanog priloga obračuna nije uklonjen:", e.message);
  }
}

// Fakturiranje lista iz Fakture-IZVOZ unutar transakcije pozivatelja (client): zaključa obračun, provjeri verziju i da se mijenja samo fakturiranje
// tog lista, spremi; zamrznuti Aufmaß/Abrechnungsblatt (PDF bajtovi iz preglednika) spremaju se kao prilozi lista. Vraća fakturirani list.
async function fakturirajListIzvoz(client, { projektId, podaci, verzija, listId, ime, danas, aufmass, abrechnung, nazivi = {} }) {
  const stari = (await client.query(SQL.jedanZakljucaj, [projektId])).rows[0];
  if (!stari) throw greska(404, "Projekt nema obračun.");
  if (stari.verzija !== verzija) throw greska(409, "Obračun je u međuvremenu promijenjen — osvježite Fakture-IZVOZ i pokušajte ponovno.");
  const novi = ocistiObracun(podaci);
  const list = samoFakturiranjeLista(stari.podaci, novi, listId);
  zastitiFakturirane(stari.podaci, novi);
  provjeriPrijelaze(stari.podaci, novi, ime, danas);
  await client.query(SQL.izmjena, [projektId, JSON.stringify(novi), ime, verzija]);
  for (const [vrsta, bajtovi] of [["aufmass", aufmass], ["abrechnung", abrechnung]]) {
    if (!bajtovi?.length) continue;
    await client.query(SQL.obrisiVrstu, [projektId, listId, vrsta]);
    const naziv = tekst(nazivi[vrsta] || `${vrsta}-${list.rb}.pdf`, 200);
    await client.query(SQL.unosPriloga, [crypto.randomUUID(), projektId, listId, vrsta, naziv, "application/pdf", bajtovi.length, bajtovi, ime]);
    await uZ(client, { projektId, listId, vrsta, naziv, bajtovi, datum: list.datum, kreiraoIme: ime });
  }
  return list;
}

module.exports = { podaciProjektaZaRacun, registrirajObracun, ocistiObracun, zastitiFakturirane, provjeriPrijelaze, auftragsNrObracuna, samoFakturiranjeLista, kumulativZaMost, fakturirajListIzvoz, SQL_OBRACUNA: SQL };
