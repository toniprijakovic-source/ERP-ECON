// Bankovni izvodi → stanje na kontu (od 2026-12). Vidi SAMO osoba s popisa pristupa (bankovni_izvodi_postavke, ključ "pristup");
// dok je popis prazan, samo glavni administrator (poz-administrator) — NE direktor ni prokurist (odluka vlasnika 22.12.2026.).
//  • most čita izvode (samo čita) i šalje datoteke ovamo: RBA camt.053 XML (S: econ-rba\<god>\<MM-GGGG>) i Deutsche Bank dnevne PDF
//    izvode (Z: ECON-DE_<god>\Econ-DE_<god>_Banka\DB-Kto-AUSZÜGE). Pravila čitanja žive ovdje, pa se mijenjaju bez restarta mosta.
//  • Datoteka se ne sprema; sprema se pročitani izvod (stanja + stavke). Plaće (svrha SALA; "plaća"/"Lohn"/"Gehalt" u opisu) i sve ostale
//    isplate osobama koje su zaposlenici u ERP-u (putni troškovi, topli obrok, dnevnice…) spremaju se samo kao zbroj po izvodu — bez imena,
//    računa i opisa primatelja. Skupni nalog (više primatelja) nema pojedinačnih opisa.
//  • Isti izvod u dvije datoteke (npr. "… (1).xml") je jedan zapis: jedinstvena oznaka račun:IBAN:valuta:godina:broj izvoda (provjera u bazi).
//    Izvod bez IBAN-a ili u drugoj valuti nego EUR se ne uvozi; datoteka se uvozi cijela ili nikako (prvo se provjere svi izvodi u njoj).
//  • Prazan popis pristupa: prvi glavni administrator koji otvori karticu upisuje se na popis — od tada pristup ovisi samo o popisu, ne o
//    poziciji (poziciju može promijeniti tko uređuje zaposlenike).
//  • Provjera: početno stanje + stavke = završno stanje; izvod koji se ne slaže označi se (uskladjeno: false) i vidi na kartici.
//  • Izvod drugog računa (drugi IBAN nego dosad za isti račun) se odbija, da se računi ne pomiješaju.
//  • ŠIFRA BANKE (odluka vlasnika 22.12.2026.): uz popis pristupa kartica traži posebnu šifru. Poslužitelj sprema samo bcrypt sažetak
//    (bankovni_izvodi_postavke "sifra"); točna šifra daje token za Banku koji vrijedi 5 minuta (potpisan ključem izvedenim iz JWT_SECRET,
//    pa nije zamjenjiv s tokenom prijave). Podaci izvoda i izmjena popisa pristupa traže taj token (zaglavlje X-Banka-Token).
//    5 krivih pokušaja → upis blokiran 15 minuta. Zaboravljena šifra: nova se postavlja potvrdom vlastite lozinke za ERP.
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { XMLParser } = require("fast-xml-parser");

const RACUNI = {
  rba: { naziv: "RBA", drzava: "HR", prefiksIbana: "HR", vrsta: "camt" },
  db: { naziv: "Deutsche Bank", drzava: "DE", prefiksIbana: "DE", vrsta: "pdf" },
};
const ADMIN_POZICIJA = "poz-administrator";
const ZADANO_OD = "2026-01-01";
// Inačica čitača: povećaj kad se promijene pravila čitanja — most tada ponovno šalje datoteke koje je ERP prije odbio.
const VERZIJA_CITACA = "1";
const ID_OBLIK = /^[A-Za-z0-9_-]{1,80}$/;
const DATUM = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
// Izvor = <račun>/<godina>/<put unutar mape izvoda> (kosa crta), bez "..", bez znakova koje Windows ne dopušta.
const IZVOR = /^(rba|db)\/\d{4}\/(?!.*\.\.)[^\\:*?"<>|\u0000-\u001F]{1,220}$/;
const NAZIV_DATOTEKE = /^[^\\/:*?"<>|\u0000-\u001F]{1,200}$/;
const NAJVISE_STAVKI = 2000;
const TRAJANJE_OTKLJUCANO_S = 5 * 60;
const NAJVISE_KRIVIH = 5;
const BLOKADA_MS = 15 * 60 * 1000;
const SIFRA_MIN = 6, SIFRA_MAX = 64;
const DANA_UNATRAG = 400;

const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const datum = (v) => (DATUM.test(String(v || "")) ? String(v) : "");
const imeZaposlenika = (z) => (z ? `${z.ime || ""} ${z.prezime || ""}`.trim() : "");
const ibanOcisti = (v) => String(v || "").replace(/\s+/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 34);
const sazetakJson = (o) => crypto.createHash("sha256").update(JSON.stringify(o)).digest("hex");

// Isplata plaće po tekstu opisa (granica riječi ručno — \b u JS-u ne poznaje č/ć). "plaćanje" NIJE plaća.
const PLACA_TEKST = /(^|[^a-zčćžšđäöüß])(pla[cć][ae]|lohn|gehalt|geh[aä]lter)([^a-zčćžšđäöüß]|$)/i;
const NIJE_PLACA = /porez|doprinos|joppd|lohnsteuer|sozialvers|krankenkasse|finanzamt/i;
const jePlacaTekst = (t) => PLACA_TEKST.test(String(t || "")) && !NIJE_PLACA.test(String(t || ""));
// Ime osobe za usporedbu: velika slova bez dijakritika i interpunkcije ("Ivić Ivo" = "IVO IVIC").
const normIme = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
// Skup imena zaposlenika (ime prezime i prezime ime) — isplate njima ne spremaju se pojedinačno.
const imenaZaposlenika = (zaposlenici) => {
  const out = new Set();
  (zaposlenici || []).forEach((z) => { const i = normIme(z?.ime), p = normIme(z?.prezime); if (i && p) { out.add(`${i} ${p}`); out.add(`${p} ${i}`); } });
  return out;
};

// ---------- RBA: camt.053 (ISO 20022) ----------
const XP = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: "@_", removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false, trimValues: true,
  processEntities: true, htmlEntities: false,
  isArray: (ime) => ["Stmt", "Bal", "Ntry", "NtryDtls", "TxDtls", "Ustrd", "AddtlRmtInf", "AddtlNtryInf", "Strd"].includes(ime),
});
const txt = (v) => (v == null ? "" : typeof v === "object" ? String(v["#text"] ?? "") : String(v));
const niz = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const iznosSPredznakom = (amt, ind) => { const n = Number(txt(amt)); return Number.isFinite(n) ? r2(String(ind) === "DBIT" ? -n : n) : null; };
// Prvo polje s tim imenom bilo gdje ispod objekta (camt .08 ima ime pod Pty/Nm, starije inačice izravno pod Nm).
function nadjiPrvi(o, ime, dubina = 0) {
  if (!o || typeof o !== "object" || dubina > 6) return "";
  if (o[ime] != null && typeof o[ime] !== "object") return String(o[ime]);
  if (o[ime] != null && typeof o[ime] === "object" && o[ime]["#text"] != null) return String(o[ime]["#text"]);
  for (const v of Object.values(o)) { const r = nadjiPrvi(v, ime, dubina + 1); if (r) return r; }
  return "";
}
const danIz = (o) => datum(txt(o?.Dt).slice(0, 10)) || datum(txt(o?.DtTm).slice(0, 10));

function procitajCamt(xml) {
  const s = String(xml || "");
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw greska(400, "XML izvoda ne smije imati DOCTYPE.");
  let doc;
  try { doc = XP.parse(s); } catch (e) { throw greska(400, `XML izvoda se ne može pročitati: ${e.message}`); }
  const izvodi = niz(doc?.Document?.BkToCstmrStmt?.Stmt);
  if (!izvodi.length) throw greska(400, "Datoteka nije camt.053 izvod (nema Stmt).");
  return izvodi.map(procitajStmt);
}

function procitajStmt(st) {
  const stanja = {};
  let datumStanja = "";
  niz(st?.Bal).forEach((b) => {
    const cd = txt(b?.Tp?.CdOrPrtry?.Cd);
    const iznos = iznosSPredznakom(b?.Amt, txt(b?.CdtDbtInd));
    if (iznos == null || !cd) return;
    if (!(cd in stanja)) stanja[cd] = iznos;
    if (cd === "CLBD") datumStanja = danIz(b?.Dt);
  });
  const stavke = [];
  niz(st?.Ntry).forEach((n) => {
    if (txt(n?.Sts?.Cd ?? n?.Sts) === "PDNG") return; // samo proknjižene stavke
    const iznos = iznosSPredznakom(n?.Amt, txt(n?.CdtDbtInd));
    if (iznos == null) return;
    const priljev = txt(n?.CdtDbtInd) === "CRDT";
    const txs = niz(n?.NtryDtls).flatMap((d) => niz(d?.TxDtls));
    const tx = txs[0] || {};
    const strana = tx?.RltdPties?.[priljev ? "Dbtr" : "Cdtr"];
    const racunStrane = tx?.RltdPties?.[priljev ? "DbtrAcct" : "CdtrAcct"];
    // Skupni nalog (više primatelja): samo opis cijele stavke, ne pojedinačni (u njima su imena primatelja).
    const opisi = [...(txs.length > 1 ? [] : txs.flatMap((t) => [...niz(t?.RmtInf?.Ustrd), ...niz(t?.RmtInf?.Strd).flatMap((x) => niz(x?.AddtlRmtInf)), t?.AddtlTxInf])), ...niz(n?.AddtlNtryInf)]
      .map(txt).map((x) => x.trim()).filter(Boolean);
    const ref = txs.map((t) => niz(t?.RmtInf?.Strd).map((x) => txt(x?.CdtrRefInf?.Ref)).find(Boolean)).find(Boolean) || "";
    const svrhe = txs.map((t) => txt(t?.Purp?.Cd)).filter(Boolean);
    const opis = [...new Set(opisi)].join(" | ");
    stavke.push({
      datum: danIz(n?.BookgDt), valuta: danIz(n?.ValDt), iznos, priljev,
      partner: txs.length > 1 ? `${txs.length} naloga` : nadjiPrvi(strana, "Nm"), iban: txs.length > 1 ? "" : nadjiPrvi(racunStrane?.Id, "IBAN"),
      opis, ref, svrha: svrhe[0] || "",
      placa: svrhe.includes("SALA") || (!priljev && jePlacaTekst(opis)),
    });
  });
  const datumOd = datum(txt(st?.FrToDt?.FrDtTm).slice(0, 10));
  const datumDo = datum(txt(st?.FrToDt?.ToDtTm).slice(0, 10)) || datumStanja;
  return {
    broj: txt(st?.LglSeqNb) || txt(st?.ElctrncSeqNb) || txt(st?.Id),
    iban: ibanOcisti(txt(st?.Acct?.Id?.IBAN)), valuta: txt(st?.Acct?.Ccy) || "EUR",
    datumOd: datumOd || datumDo, datumDo,
    pocetno: stanja.OPBD ?? stanja.PRCD ?? null, zavrsno: stanja.CLBD ?? null, raspolozivo: stanja.CLAV ?? null,
    stavke,
  };
}

// ---------- Deutsche Bank: dnevni izvod (PDF, "Kontoauszug") ----------
// stranice = tekstPdfa(bajtovi): [{ stavke: [{ s, x, y, w }] }] (y raste prema dolje). Stupci: Buchung (x < 110), Valuta (110–155),
// Vorgang/opis (155–385), iznos s predznakom (≥ 385). Stavka počinje retkom "dd.mm." s iznosom; sljedeći redak ima godinu i partnera,
// zatim IBAN, BIC, "Verwendungszweck/ Kundenreferenz" i tekst. Kraj stavki: "Neuer Saldo" / "Filialnummer".
const IZNOS_DE = /^([+-])\s*(\d{1,3}(?:\.\d{3})*,\d\d)$/;
const brojDe = (m) => r2((m[1] === "-" ? -1 : 1) * Number(m[2].replace(/\./g, "").replace(",", ".")));
const deDatum = (t) => { const m = String(t || "").match(/(\d\d)\.(\d\d)\.(\d{4})/); return m ? datum(`${m[3]}-${m[2]}-${m[1]}`) : ""; };

function retciStranice(p) {
  const retci = [];
  [...(p?.stavke || [])].filter((s) => s.x >= 40).sort((a, b) => a.y - b.y || a.x - b.x).forEach((s) => {
    const r = retci.find((x) => Math.abs(x.y - s.y) <= 2);
    if (r) r.t.push(s); else retci.push({ y: s.y, t: [s] });
  });
  retci.forEach((r) => r.t.sort((a, b) => a.x - b.x));
  return retci.sort((a, b) => a.y - b.y);
}
// Spajanje dijelova riječi: pdf razbija "SEPA" u "SEP"+"A" (preklapanje) — razmak samo kad je stvarni razmak veći od 1 pt.
const spoji = (t) => t.reduce((acc, s, i) => (i ? acc + (s.x - (t[i - 1].x + (t[i - 1].w || 0)) > 1 ? " " : "") + s.s : s.s), "");
const stupac = (r, od, doX) => spoji(r.t.filter((s) => s.x >= od && s.x < doX));

// Valuta u prosincu uz knjiženje u siječnju (i obrnuto) je u susjednoj godini.
const godinaValute = (god, mjKnjizenja, mjValute) => { const g = Number(god); if (mjKnjizenja === "01" && mjValute === "12") return String(g - 1); if (mjKnjizenja === "12" && mjValute === "01") return String(g + 1); return String(god); };
function procitajDbPdf(stranice) {
  const sviRetci = (stranice || []).map(retciStranice);
  const ravno = sviRetci.flat();
  const cijeli = (r) => spoji(r.t);
  const izvod = { broj: "", iban: "", valuta: "EUR", datumOd: "", datumDo: "", pocetno: null, zavrsno: null, raspolozivo: null, stavke: [] };

  const iRaspona = ravno.findIndex((r) => /Kontoauszug vom/.test(cijeli(r)));
  if (iRaspona < 0) throw greska(400, "PDF nije dnevni izvod Deutsche Bank (nema \"Kontoauszug vom\").");
  const raspon = cijeli(ravno[iRaspona]).match(/vom\s+(\d\d\.\d\d\.\d{4})\s+bis\s+(\d\d\.\d\d\.\d{4})/);
  izvod.datumOd = deDatum(raspon?.[1]); izvod.datumDo = deDatum(raspon?.[2]);
  // Zaglavlje "Auszug Seite von IBAN [Alter Saldo per …]" i redak ispod: broj izvoda, IBAN, početno stanje.
  const iZagl = ravno.findIndex((r) => /^Auszug\b/.test(stupac(r, 0, 110)) && /IBAN/.test(cijeli(r)));
  if (iZagl >= 0 && ravno[iZagl + 1]) {
    const r = ravno[iZagl + 1];
    izvod.broj = (stupac(r, 0, 110).match(/^\d{1,5}$/) || [""])[0];
    izvod.iban = ibanOcisti(stupac(r, 215, 380));
    const m = stupac(r, 470, 9999).match(IZNOS_DE);
    if (m && /Alter\s*Saldo/.test(cijeli(ravno[iZagl]))) izvod.pocetno = brojDe(m);
  }
  const iNovi = ravno.findIndex((r) => /Neuer\s*Saldo/.test(cijeli(r)));
  if (iNovi >= 0) {
    for (const r of ravno.slice(iNovi, iNovi + 3)) { const m = stupac(r, 470, 9999).match(IZNOS_DE); if (m) { izvod.zavrsno = brojDe(m); break; } }
  }

  let tekuca = null, kraj = false;
  const zavrsi = () => { if (tekuca) izvod.stavke.push(tekuca); tekuca = null; };
  for (const retci of sviRetci) {
    if (kraj) break;
    let uTablici = false;
    for (const r of retci) {
      const lijevo = stupac(r, 0, 110), sve = cijeli(r);
      if (/Neuer\s*Saldo/.test(sve) || /^Filialnumm/.test(lijevo)) { kraj = true; break; }
      if (!uTablici) { if (/^Buchung/.test(lijevo)) uTablici = true; continue; }
      const iznos = stupac(r, 385, 9999).match(IZNOS_DE);
      const dan = lijevo.match(/^(\d\d)\.(\d\d)\.?$/);
      if (dan && iznos) {
        zavrsi();
        tekuca = { dd: dan[1], mm: dan[2], valutaDdmm: (stupac(r, 110, 155).match(/^(\d\d)\.(\d\d)/) || []).slice(1), iznos: brojDe(iznos), godina: "", linije: [stupac(r, 155, 385)].filter(Boolean) };
        continue;
      }
      if (!tekuca) continue;
      if (!tekuca.godina && /^\d{4}$/.test(lijevo)) tekuca.godina = lijevo;
      const o = stupac(r, 155, 385);
      if (o) tekuca.linije.push(o);
    }
  }
  zavrsi();
  const godinaIzvoda = (izvod.datumDo || izvod.datumOd).slice(0, 4);
  izvod.stavke = izvod.stavke.map((s) => {
    const god = s.godina || godinaIzvoda;
    const [vorgang = "", ...ostalo] = s.linije;
    let partner = "", iban = "";
    const opis = [];
    let oznakaSvrhe = false;
    ostalo.forEach((l, i) => {
      if (/^IBAN\s/.test(l)) { iban = ibanOcisti(l.slice(5)); return; }
      if (/^BIC\s/.test(l)) return;
      if (/^Verwendungszweck/.test(l)) { oznakaSvrhe = true; return; }
      if (i === 0 && !oznakaSvrhe) { partner = l; return; }
      opis.push(l);
    });
    const opisTekst = [vorgang, ...opis].filter(Boolean).join(" | ");
    return {
      datum: datum(`${god}-${s.mm}-${s.dd}`), valuta: s.valutaDdmm.length ? datum(`${godinaValute(god, s.mm, s.valutaDdmm[1])}-${s.valutaDdmm[1]}-${s.valutaDdmm[0]}`) : "",
      iznos: s.iznos, priljev: s.iznos > 0, partner, iban, opis: opisTekst, ref: "", svrha: "",
      placa: s.iznos < 0 && jePlacaTekst(opis.join(" ")),
    };
  });
  return [izvod];
}

// ---------- Pročitani izvod → zapis (plaće kao zbroj, provjera stanja) ----------
// Prijenos između vlastitih računa (npr. Deutsche Bank → RBA "ECON d.o.o. … Lohn 11.2026"): nije plaća ni trošak, nego prijenos.
const VLASTITI = /^econ\s*d\.?\s*o\.?\s*o\.?(?=$|[\s,;(-])/i;
const brojIsplata = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "isplata" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "isplate" : "isplata"}`;
// imenaRadnika = Set iz imenaZaposlenika(zaposlenici): isplate (i povrati) tim osobama idu u zbroj "Ostale isplate radnicima", bez imena.
function pripremiIzvod(racun, iz, imenaRadnika = new Set()) {
  const stavke = (iz.stavke || []).slice(0, NAJVISE_STAVKI).map((s) => {
    if (VLASTITI.test(String(s.partner || "").trim())) return { ...s, placa: false, prijenos: true };
    if (!s.placa && imenaRadnika.has(normIme(s.partner))) return { ...s, radnik: true };
    return s;
  });
  const skupine = [
    { kljuc: "placa", svrha: "SALA", naslov: (n) => `Plaće (${brojIsplata(n)})`, uvjet: (s) => s.placa },
    { kljuc: "radnici", svrha: "", naslov: (n) => `Ostale isplate radnicima — putni troškovi, topli obrok, dnevnice… (${brojIsplata(n)})`, uvjet: (s) => s.radnik },
  ].map((g) => ({ ...g, clanovi: stavke.filter(g.uvjet), dodano: false }));
  const izlaz = [];
  stavke.forEach((s) => {
    const g = skupine.find((x) => x.uvjet(s));
    if (g) {
      if (g.dodano) return;
      g.dodano = true;
      izlaz.push({ datum: g.clanovi.map((p) => p.datum).filter(Boolean).sort().pop() || "", valuta: "", iznos: r2(g.clanovi.reduce((a, p) => a + p.iznos, 0)), partner: "", iban: "", opis: g.naslov(g.clanovi.length), ref: "", svrha: g.svrha, vrsta: g.kljuc, brojIsplata: g.clanovi.length });
      return;
    }
    izlaz.push({ datum: datum(s.datum), valuta: datum(s.valuta), iznos: r2(s.iznos), partner: tekst(s.partner, 140), iban: ibanOcisti(s.iban), opis: tekst(s.opis, 500), ref: tekst(s.ref, 60), svrha: tekst(s.svrha, 8), vrsta: s.prijenos ? "prijenos" : "" });
  });
  izlaz.forEach((s, i) => { s.rb = i + 1; });
  const zbroj = stavke.reduce((a, s) => a + (Number(s.iznos) || 0), 0);
  const imaStanja = iz.pocetno != null && iz.zavrsno != null;
  const razlika = imaStanja ? r2(iz.pocetno + zbroj - iz.zavrsno) : null;
  return {
    racun, broj: tekst(iz.broj, 40), iban: ibanOcisti(iz.iban), valuta: tekst(iz.valuta, 3) || "EUR",
    datumOd: datum(iz.datumOd), datumDo: datum(iz.datumDo),
    pocetno: iz.pocetno == null ? null : r2(iz.pocetno), zavrsno: iz.zavrsno == null ? null : r2(iz.zavrsno), raspolozivo: iz.raspolozivo == null ? null : r2(iz.raspolozivo),
    uskladjeno: imaStanja ? Math.abs(razlika) < 0.005 : null, razlika,
    priljevi: r2(stavke.filter((s) => s.iznos > 0).reduce((a, s) => a + s.iznos, 0)), odljevi: r2(stavke.filter((s) => s.iznos < 0).reduce((a, s) => a + s.iznos, 0)),
    stavke: izlaz,
  };
}

const SQL = {
  poOznaci: "SELECT id, sazetak FROM bankovni_izvodi WHERE oznaka = $1",
  ibanRacuna: "SELECT podaci->>'iban' AS iban FROM bankovni_izvodi WHERE racun = $1 AND podaci->>'iban' <> '' ORDER BY datum DESC LIMIT 1",
  spremi: `INSERT INTO bankovni_izvodi (id, racun, oznaka, datum, izvor_kljuc, sazetak, podaci) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (oznaka) DO UPDATE SET datum = EXCLUDED.datum, izvor_kljuc = EXCLUDED.izvor_kljuc, sazetak = EXCLUDED.sazetak, podaci = EXCLUDED.podaci, izmijenjeno = now()`,
  popis: "SELECT id, racun, oznaka, datum, podaci, izvor_kljuc, primljeno FROM bankovni_izvodi WHERE datum >= $1 ORDER BY racun, datum, oznaka LIMIT 5000",
  postavke: "SELECT kljuc, vrijednost FROM bankovni_izvodi_postavke",
  postavka: "SELECT vrijednost FROM bankovni_izvodi_postavke WHERE kljuc = $1",
  spremiPostavku: "INSERT INTO bankovni_izvodi_postavke (kljuc, vrijednost) VALUES ($1, $2) ON CONFLICT (kljuc) DO UPDATE SET vrijednost = EXCLUDED.vrijednost",
};

function registrirajIzvode(app, d) {
  const { pool, express, autentikacija, ucitajPozicijuZaposlenika, ucitajKljuc, mostAutentikacija, tekstPdfa } = d;

  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS bankovni_izvodi (
        id text PRIMARY KEY, racun text NOT NULL, oznaka text NOT NULL, datum text NOT NULL DEFAULT '', izvor_kljuc text NOT NULL DEFAULT '',
        sazetak text NOT NULL DEFAULT '', podaci jsonb NOT NULL, primljeno timestamptz NOT NULL DEFAULT now(), izmijenjeno timestamptz NOT NULL DEFAULT now())`);
      await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_bankovni_izvodi_oznaka ON bankovni_izvodi (oznaka)");
      await pool.query("CREATE INDEX IF NOT EXISTS idx_bankovni_izvodi_racun_datum ON bankovni_izvodi (racun, datum)");
      await pool.query("CREATE TABLE IF NOT EXISTS bankovni_izvodi_postavke (kljuc text PRIMARY KEY, vrijednost jsonb NOT NULL)");
      for (const t of ["bankovni_izvodi", "bankovni_izvodi_postavke"]) {
        await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
        await pool.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${t} FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${t} FROM authenticated; END IF; END $$`);
      }
    } catch (e) {
      console.error("Greška kod pripreme tablica bankovnih izvoda:", e);
    }
  };

  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message, ...(e.zakljucano ? { zakljucano: true } : {}) });
      console.error("Greška bankovnih izvoda:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };

  const citajPostavku = async (kljuc) => (await pool.query(SQL.postavka, [kljuc])).rows[0]?.vrijednost ?? null;
  const citajPristup = async () => {
    const v = await citajPostavku("pristup");
    return { ids: Array.isArray(v?.ids) ? v.ids.filter((x) => ID_OBLIK.test(String(x))) : [], tko: v?.tko || "", vrijeme: v?.vrijeme || "" };
  };
  const smije = async (zaposlenikId) => {
    const p = await citajPristup();
    if (p.ids.length) return p.ids.includes(zaposlenikId);
    return (await ucitajPozicijuZaposlenika(zaposlenikId))?.id === ADMIN_POZICIJA;
  };
  // Dok je popis prazan, pristup ovisi o poziciji — prvi glavni administrator koji otvori karticu zato se upisuje na popis.
  const zakljucajPopis = async (req) => {
    if ((await citajPristup()).ids.length) return;
    const zap = (await ucitajKljuc("zaposlenici")) || [];
    const v = { ids: [req.zaposlenikId], tko: `${imeZaposlenika(zap.find((z) => z.id === req.zaposlenikId))} (automatski, prvo otvaranje)`, vrijeme: new Date().toISOString() };
    await pool.query(SQL.spremiPostavku, ["pristup", JSON.stringify(v)]);
  };
  const trazPristup = async (req) => { if (!(await smije(req.zaposlenikId))) throw greska(403, "Bankovne izvode i stanje na kontu ne vidite."); };

  // ---------- Šifra Banke ----------
  const kljucTokena = () => {
    if (!process.env.JWT_SECRET) throw greska(503, "Poslužitelj nema tajni ključ — šifra Banke nije dostupna.");
    return crypto.createHmac("sha256", process.env.JWT_SECRET).update("econ-erp-banka-izvodi").digest();
  };
  const izdajToken = (zaposlenikId) => ({ token: jwt.sign({ z: zaposlenikId, svrha: "banka" }, kljucTokena(), { algorithm: "HS256", expiresIn: TRAJANJE_OTKLJUCANO_S }), trajanjeS: TRAJANJE_OTKLJUCANO_S });
  const trazOtkljucano = (req) => {
    const t = String(req.headers["x-banka-token"] || "");
    let p = null;
    try { p = t ? jwt.verify(t, kljucTokena(), { algorithms: ["HS256"] }) : null; } catch { p = null; }
    if (!p || p.svrha !== "banka" || p.z !== req.zaposlenikId) throw Object.assign(greska(423, "Banka je zaključana — upišite šifru."), { zakljucano: true });
  };
  const citajSifru = async () => { const v = await citajPostavku("sifra"); return v?.hash ? v : null; };
  // Krivi pokušaji po osobi (u memoriji poslužitelja).
  const krivi = new Map();
  const provjeriBlokadu = (id) => {
    const k = krivi.get(id);
    if (k?.do && k.do > Date.now()) throw greska(429, `Previše krivih pokušaja — pokušajte ponovno za ${Math.ceil((k.do - Date.now()) / 60000)} min.`);
  };
  const zabiljeziKrivo = (id) => {
    const k = krivi.get(id) || { broj: 0, do: 0 };
    k.broj = (k.do && k.do <= Date.now() ? 0 : k.broj) + 1;
    if (k.broj >= NAJVISE_KRIVIH) { k.do = Date.now() + BLOKADA_MS; k.broj = 0; }
    krivi.set(id, k);
  };
  const valjanaNova = (v) => typeof v === "string" && v.length >= SIFRA_MIN && v.length <= SIFRA_MAX;

  // ---------- Aplikacija ----------
  app.get("/api/izvodi/smijem", autentikacija, obradi(async (req, res) => {
    const ok = await smije(req.zaposlenikId);
    res.json(ok ? { smije: true, imaSifru: !!(await citajSifru()) } : { smije: false });
  }));

  // Otključavanje: { sifra } → { token, trajanjeS }.
  app.post("/api/izvodi/otkljucaj", autentikacija, obradi(async (req, res) => {
    await trazPristup(req);
    provjeriBlokadu(req.zaposlenikId);
    const sifra = await citajSifru();
    if (!sifra) throw greska(409, "Šifra Banke još nije postavljena.");
    const unos = String(req.body?.sifra ?? "");
    if (!unos || unos.length > SIFRA_MAX || !(await bcrypt.compare(unos, sifra.hash))) { zabiljeziKrivo(req.zaposlenikId); throw greska(401, "Kriva šifra."); }
    krivi.delete(req.zaposlenikId);
    res.json(izdajToken(req.zaposlenikId));
  }));

  // Postavljanje / promjena šifre: { nova, trenutna } ili { nova, lozinkaErp } (zaboravljena šifra). Prvi put dovoljna je nova.
  app.post("/api/izvodi/sifra", autentikacija, obradi(async (req, res) => {
    await trazPristup(req);
    if ((await ucitajPozicijuZaposlenika(req.zaposlenikId))?.samoPregled === true) throw greska(403, "Vaša pozicija ima samo pregled — izmjene nisu moguće.");
    provjeriBlokadu(req.zaposlenikId);
    const nova = req.body?.nova;
    if (!valjanaNova(nova)) throw greska(400, `Šifra mora imati od ${SIFRA_MIN} do ${SIFRA_MAX} znakova.`);
    const postojeca = await citajSifru();
    const zap = (await ucitajKljuc("zaposlenici")) || [];
    const ja = zap.find((x) => x.id === req.zaposlenikId);
    if (postojeca) {
      const trenutna = req.body?.trenutna, lozinkaErp = req.body?.lozinkaErp;
      let ok = false;
      if (typeof trenutna === "string" && trenutna) ok = trenutna.length <= SIFRA_MAX && (await bcrypt.compare(trenutna, postojeca.hash));
      else if (typeof lozinkaErp === "string" && lozinkaErp && ja?.lozinkaHash) ok = lozinkaErp.length <= 200 && (await bcrypt.compare(lozinkaErp, ja.lozinkaHash));
      if (!ok) { zabiljeziKrivo(req.zaposlenikId); throw greska(401, typeof trenutna === "string" && trenutna ? "Kriva trenutna šifra." : "Kriva lozinka za ERP."); }
    }
    const v = { hash: await bcrypt.hash(nova, 10), postavio: imeZaposlenika(ja), vrijeme: new Date().toISOString() };
    await pool.query(SQL.spremiPostavku, ["sifra", JSON.stringify(v)]);
    krivi.delete(req.zaposlenikId);
    res.json({ ok: true, ...izdajToken(req.zaposlenikId) });
  }));

  // Računi s izvodima zadnjih DANA_UNATRAG dana (redom po datumu) i stanjem mosta. samoStanja: bez stavki i datoteke — samo stanja izvoda
  // (Kto stanje iz toga računa ista upozorenja kao kartica Banka: star izvod, izvod se ne slaže, nedostaje izvod, most). ucitani: retci
  // { racun, podaci } koje je pozivatelj već pročitao (Kto stanje) — tada se izvodi ne čitaju ponovno, samo stanje mosta.
  const racuniIzvoda = async ({ samoStanja = false, ucitani = null } = {}) => {
    const od = new Date(Date.now() - DANA_UNATRAG * 86400000).toISOString().slice(0, 10);
    const [redovi, postavke] = await Promise.all([
      ucitani ? ucitani.filter((x) => (x.podaci?.datumDo || "") >= od) : pool.query(SQL.popis, [od]).then((r) => r.rows),
      pool.query(SQL.postavke).then((r) => r.rows),
    ]);
    const mostStanje = Object.fromEntries(postavke.filter((p) => String(p.kljuc).startsWith("most:")).map((p) => [p.kljuc.slice(5), p.vrijednost]));
    return Object.entries(RACUNI).map(([kljuc, r]) => {
      const izvodi = redovi.filter((x) => x.racun === kljuc).map((x) => (samoStanja
        ? { datumDo: x.podaci.datumDo, broj: x.podaci.broj, pocetno: x.podaci.pocetno ?? null, zavrsno: x.podaci.zavrsno ?? null, raspolozivo: x.podaci.raspolozivo ?? null, uskladjeno: x.podaci.uskladjeno, razlika: x.podaci.razlika ?? null, iban: x.podaci.iban }
        : { id: x.id, ...x.podaci, izvor: x.izvor_kljuc, primljeno: x.primljeno }));
      izvodi.sort((a, b) => (a.datumDo || "").localeCompare(b.datumDo || "") || (Number(a.broj) || 0) - (Number(b.broj) || 0));
      return { kljuc, naziv: r.naziv, drzava: r.drzava, iban: izvodi.map((i) => i.iban).filter(Boolean).pop() || "", izvodi, most: mostStanje[kljuc] || null };
    });
  };

  app.get("/api/izvodi", autentikacija, obradi(async (req, res) => {
    await trazPristup(req);
    trazOtkljucano(req);
    await zakljucajPopis(req);
    const [racuni, zaposlenici, pristup] = await Promise.all([racuniIzvoda(), ucitajKljuc("zaposlenici"), citajPristup()]);
    const zap = zaposlenici || [];
    const ime = (id) => imeZaposlenika(zap.find((z) => z.id === id)) || id;
    res.json({
      racuni,
      pristup: { zadano: !pristup.ids.length, osobe: pristup.ids.map((id) => ({ id, ime: ime(id) })), tko: pristup.tko, vrijeme: pristup.vrijeme },
      kandidati: zap.filter((z) => z.status === "Aktivan" && z.prijavaUAplikaciju).map((z) => ({ id: z.id, ime: imeZaposlenika(z) })).sort((a, b) => a.ime.localeCompare(b.ime, "hr")),
      ja: req.zaposlenikId,
    });
  }));

  // Popis osoba koje vide izvode: { ids: [...] }. Smije ga mijenjati samo tko ih i sam vidi (ne "samo pregled"); sebe ne može izbaciti.
  app.put("/api/izvodi/pristup", autentikacija, obradi(async (req, res) => {
    await trazPristup(req);
    trazOtkljucano(req);
    if ((await ucitajPozicijuZaposlenika(req.zaposlenikId))?.samoPregled === true) throw greska(403, "Vaša pozicija ima samo pregled — izmjene nisu moguće.");
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))];
    if (!ids.length || ids.length > 20 || ids.some((x) => !ID_OBLIK.test(x))) throw greska(400, "Odaberite od 1 do 20 osoba.");
    if (!ids.includes(req.zaposlenikId)) throw greska(400, "Sebe ne možete maknuti s popisa (inače više nitko ne bi mogao mijenjati pristup).");
    const zap = (await ucitajKljuc("zaposlenici")) || [];
    const nepoznati = ids.filter((id) => !zap.some((z) => z.id === id && z.status === "Aktivan" && z.prijavaUAplikaciju));
    if (nepoznati.length) throw greska(400, "Pristup se može dati samo aktivnim osobama s prijavom u aplikaciju.");
    const v = { ids, tko: imeZaposlenika(zap.find((z) => z.id === req.zaposlenikId)), vrijeme: new Date().toISOString() };
    await pool.query(SQL.spremiPostavku, ["pristup", JSON.stringify(v)]);
    res.json({ ok: true });
  }));

  // ---------- Most ----------
  app.get("/api/most/izvodi/postavke", mostAutentikacija, obradi(async (req, res) => {
    res.json({ od: datum(await citajPostavku("od")) || ZADANO_OD, racuni: Object.keys(RACUNI), verzija: VERZIJA_CITACA });
  }));

  // Stanje čitanja mape (za karticu: vidi li most mapu, koliko datoteka, zadnja datoteka) — šalje se svaki krug.
  app.post("/api/most/izvodi/stanje", mostAutentikacija, obradi(async (req, res) => {
    const b = req.body || {};
    const racun = String(b.racun || "");
    if (!RACUNI[racun]) throw greska(400, "Nepoznat račun.");
    const v = { vrijeme: new Date().toISOString(), dostupno: b.dostupno === true, mapa: tekst(b.mapa, 300), brojDatoteka: Math.max(0, Math.min(100000, Number(b.brojDatoteka) || 0)), zadnja: tekst(b.zadnja, 200), greske: Math.max(0, Math.min(100000, Number(b.greske) || 0)), poruka: tekst(b.poruka, 300) };
    await pool.query(SQL.spremiPostavku, [`most:${racun}`, JSON.stringify(v)]);
    res.json({ ok: true });
  }));

  // Datoteka izvoda: PUT /api/most/izvodi?racun=rba&kljuc=rba/2026/12-2026/<datoteka>&naziv=<datoteka> — tijelo su bajtovi datoteke.
  if (express) {
    app.put("/api/most/izvodi", mostAutentikacija, express.raw({ type: () => true, limit: 25 * 1024 * 1024 }), obradi(async (req, res) => {
      const racun = String(req.query.racun || "");
      const kljuc = String(req.query.kljuc || "");
      const naziv = String(req.query.naziv || "");
      const r = RACUNI[racun];
      if (!r) throw greska(400, "Nepoznat račun.");
      if (!IZVOR.test(kljuc) || !kljuc.startsWith(`${racun}/`)) throw greska(400, "Neispravan izvor izvoda.");
      if (!NAZIV_DATOTEKE.test(naziv)) throw greska(400, "Neispravan naziv datoteke.");
      const bajtovi = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      let procitani;
      if (r.vrsta === "camt") {
        if (!/^\s*(\uFEFF)?\s*</.test(bajtovi.subarray(0, 64).toString("utf8"))) throw greska(400, "Izvod RBA nije XML.");
        procitani = procitajCamt(bajtovi.toString("utf8"));
      } else {
        if (bajtovi.length < 5 || bajtovi.subarray(0, 5).toString("latin1") !== "%PDF-") throw greska(400, "Izvod Deutsche Bank nije PDF.");
        if (!tekstPdfa) throw greska(503, "Čitanje PDF-a nije dostupno.");
        procitani = procitajDbPdf(await tekstPdfa(bajtovi));
      }
      const poznatiIban = (await pool.query(SQL.ibanRacuna, [racun])).rows[0]?.iban || "";
      const imenaRadnika = imenaZaposlenika(await ucitajKljuc("zaposlenici"));
      // Prvo se provjere SVI izvodi iz datoteke — datoteka se uvozi cijela ili nikako.
      const izvodiDatoteke = procitani.map((iz) => pripremiIzvod(racun, iz, imenaRadnika));
      if (!izvodiDatoteke.length) throw greska(400, "Datoteka nema izvoda.");
      const ibaniDatoteke = new Set(izvodiDatoteke.map((i) => i.iban));
      for (const izvod of izvodiDatoteke) {
        if (!izvod.datumDo) throw greska(400, "Izvod nema datum.");
        if (!izvod.broj) throw greska(400, "Izvod nema broj.");
        if (izvod.zavrsno == null) throw greska(400, "Izvod nema završno stanje.");
        if (!izvod.iban) throw greska(400, "Izvod nema IBAN računa — ne uvozi se.");
        if (izvod.valuta !== "EUR") throw greska(400, `Izvod je u valuti ${izvod.valuta} — uvoze se samo izvodi u eurima.`);
        if (!izvod.iban.startsWith(r.prefiksIbana)) throw greska(400, `Izvod nije s računa ${r.naziv} (IBAN ${izvod.iban.slice(0, 2)}…).`);
        if ((poznatiIban && izvod.iban !== poznatiIban) || ibaniDatoteke.size > 1) throw greska(400, "Izvod je s drugog računa nego dosadašnji izvodi — ne uvozi se.");
      }
      const rezultat = [];
      for (const izvod of izvodiDatoteke) {
        const oznaka = `${racun}:${izvod.iban}:${izvod.valuta}:${izvod.datumDo.slice(0, 4)}:${izvod.broj}`;
        const podaci = { ...izvod, izvorNaziv: tekst(naziv, 200) };
        const sazetak = sazetakJson({ ...izvod });
        const postojeci = (await pool.query(SQL.poOznaci, [oznaka])).rows[0];
        if (postojeci?.sazetak === sazetak) { rezultat.push({ oznaka, stanje: "isti" }); continue; }
        await pool.query(SQL.spremi, [postojeci?.id || crypto.randomUUID(), racun, oznaka, izvod.datumDo, kljuc, sazetak, JSON.stringify(podaci)]);
        rezultat.push({ oznaka, stanje: postojeci ? "izmijenjen" : "novi" });
      }
      res.json({ izvodi: rezultat, stanje: rezultat.some((x) => x.stanje !== "isti") ? "promijenjen" : "isti" });
    }));
  }

  return { pripremi, trazOtkljucano, smije, racuniIzvoda };
}

module.exports = { registrirajIzvode, procitajCamt, procitajDbPdf, pripremiIzvod, jePlacaTekst, imenaZaposlenika, RACUNI };
