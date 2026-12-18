// Ulazni računi i njihova ovjera (od 2026-12). Zamjenjuje ispis računa i nošenje papira na ovjeru:
//  • most čita račune iz Konplastove mape Kipos_dokumenti\1\<god>\Dokumenti_UFA\UFA\<redni broj>\ (UBL XML s ugrađenim PDF-om) — SAMO čita,
//    u Konplast se nikad ne piše — i šalje ih ovamo (POST /api/most/ulazni-racuni + PDF zasebno)
//  • ERP odredi tko ovjerava: pravilo za dobavljača → osoba koja je izradila narudžbenicu (broj NAR na računu ili otvorena narudžbenica tog
//    dobavljača) → osoba koja je izradila narudžbu za transport (prijevoznik) → zadani ovjeravatelj. Ovjeravatelj dobiva zadatak (zvonce).
//  • ovjeravatelj u aplikaciji poveže stavke s narudžbenicom i raspodijeli ih PO KOLIČINI na projekte (radne naloge), opće RN-ove (režije,
//    održavanje… iz "Popis RN-a.xls") ili skladište, pa ovjeri. Ovjereni dijelovi na projektima su stvarni trošak projekta (tablica
//    ulazni_racuni_troskovi → /api/data troskoviRacuna): kad je stavka vezana uz narudžbenicu ili narudžbu za transport, aplikacija od iznosa
//    s računa oduzima procjenu koju projekt već ima (izdatnica / ručna stavka / transport), pa se trošak ne broji dvaput.
//  • nakon ovjere aplikacija izradi pečat (tko, kada, kontrolni broj) i stranicu raspodjele; most ih spoji s originalom i spremi u
//    Econ_<god>_Fakture\Ovjereni računi\<god>-<mm>\ — kolegica koja knjiži ima "ovjereni papir", a u kartici Nabava → Ulazni računi vidi
//    status i raspodjelu po RN-u te označi "Proknjiženo".
// Zapisi su u SQL tablici (ne u app_data): PDF-ovi su veliki, a više ljudi istodobno mijenja različite račune.
const crypto = require("crypto");
const { primkeZaRacun } = require("./konplast-primke");

const STATUSI = ["Čeka ovjeru", "Primjedba", "Ovjeren", "Odbačen"];
const OTVORENI = ["Čeka ovjeru", "Primjedba"];
const ODREDISTA = ["projekt", "opci", "skladiste"];
const MAX_PDF = 12 * 1024 * 1024; // original iz Konplasta (XML do ~8 MB → PDF do ~6 MB)
const MAX_PDF_OVJERE = 3 * 1024 * 1024; // pečat i stranica raspodjele (izrađuje aplikacija)
const ZADRZI_PDF_DANA = 60; // nakon ovjere/odbacivanja PDF-ovi se brišu iz baze (original je u Konplastu, ovjereni na Z:)
const MAX_POKUSAJA_Z = 12;
const ID_OBLIK = /^[A-Za-z0-9_-]{1,80}$/;
const DATUM = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const IZVOR_KLJUC = /^\d{4}\/(UFA|UFF)\/[A-Za-z0-9_-]{1,40}$/;
const SAZETAK = /^[a-f0-9]{64}$/;
const EPS = 0.0005;

const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
const datum = (v) => (DATUM.test(String(v || "")) ? String(v) : "");
const broj = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
const oibIz = (v) => { const d = String(v || "").replace(/\D/g, ""); return d.length >= 11 ? d.slice(-11) : ""; };
const zagrebDatum = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });
const dana = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;
const granice = (v, min, max, zadano) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : zadano; };
const imeZaposlenika = (z) => (z ? `${z.ime || ""} ${z.prezime || ""}`.trim() : "");
// Ovjeritelj je osoba koja se može prijaviti — račun stanice (status "Stanica", zaslon uz stroj) to nije.
const smijeUAplikaciju = (z) => !!z && z.status !== "Neaktivan" && z.status !== "Stanica" && !(z.datumOdlaska && z.datumOdlaska < zagrebDatum()) && z.prijavaUAplikaciju !== false;
const fmtIznos = (n) => (Number(n) || 0).toLocaleString("hr-HR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------- Podaci računa iz mosta → dopušteni oblik ----------
function ocistiRacun(u) {
  const stavke = (Array.isArray(u?.stavke) ? u.stavke : []).slice(0, 500).map((s, i) => ({
    rb: i + 1, naziv: tekst(s?.naziv, 300), opis: tekst(s?.opis, 300), sifra: tekst(s?.sifra, 60),
    kolicina: r4(s?.kolicina), jm: tekst(s?.jm, 12), cijena: r4(s?.cijena), iznos: r2(s?.iznos), pdv: r2(s?.pdv),
  }));
  const iznosi = { neto: r2(u?.iznosi?.neto), pdv: r2(u?.iznosi?.pdv), ukupno: r2(u?.iznosi?.ukupno), zaPlatiti: r2(u?.iznosi?.zaPlatiti), popust: r2(u?.iznosi?.popust) };
  // Račun bez stavki (rijetko): jedna stavka s ukupnim iznosom, da se ipak može raspodijeliti.
  if (!stavke.length) stavke.push({ rb: 1, naziv: "Ukupno računa (račun nema stavki)", opis: "", sifra: "", kolicina: 1, jm: "", cijena: iznosi.neto, iznos: iznosi.neto, pdv: 0 });
  return {
    vrsta: u?.vrsta === "odobrenje" ? "odobrenje" : "racun",
    broj: tekst(u?.broj, 80), datum: datum(u?.datum), dospijece: datum(u?.dospijece), isporuka: datum(u?.isporuka), valuta: tekst(u?.valuta, 3) || "EUR",
    dobavljac: { oib: oibIz(u?.dobavljac?.oib), naziv: tekst(u?.dobavljac?.naziv, 200), adresa: tekst(u?.dobavljac?.adresa, 200) },
    iznosi, narudzbaRef: tekst(u?.narudzbaRef, 200), napomena: tekst(u?.napomena, 2000), stavke,
    primke: (Array.isArray(u?.primke) ? u.primke : []).slice(0, 20).map((p) => tekst(p, 30)).filter(Boolean),
  };
}

// ---------- Tko ovjerava ----------
// Vraća { id, razlog, narudzbenicaIds, transportIds }. narudzbenice/transporti = app_data; pravilo = pravila[oib] (ovjeravateljId, odrediste).
function odrediOvjeravatelja({ racun, dobavljacId = "", pravilo = null, narudzbenice = [], transporti = [], zaposlenici = [], zadaniId = "" }) {
  const aktivan = (id) => !!id && smijeUAplikaciju(zaposlenici.find((z) => z.id === id));
  const tekstRacuna = [racun.narudzbaRef, racun.napomena, ...(racun.stavke || []).map((s) => `${s.naziv} ${s.opis}`)].join(" ");
  const brojevi = [...tekstRacuna.matchAll(/NAR[-\s]?(\d{4})[-\s/]?(\d{1,4})(?!\d)/gi)].map((m) => `NAR-${m[1]}-${m[2].padStart(3, "0")}`);
  let kandidati = (narudzbenice || []).filter((n) => brojevi.includes(n.broj));
  let razlogNar = kandidati.length ? "broj narudžbenice na računu" : "";
  if (!kandidati.length && dobavljacId) {
    kandidati = (narudzbenice || []).filter((n) => n.dobavljacId === dobavljacId && ["Poslano", "Djelomično primljeno", "Primljeno"].includes(n.status)
      && (!racun.datum || !n.datum || (dana(n.datum, racun.datum) >= -3 && dana(n.datum, racun.datum) <= 120)))
      .sort((a, b) => String(b.datum || "").localeCompare(String(a.datum || "")));
    razlogNar = kandidati.length ? "narudžbenica istog dobavljača" : "";
  }
  const trans = dobavljacId ? (transporti || []).filter((t) => t.prijevoznikId === dobavljacId
    && (!racun.datum || !(t.utovarDatum || t.datum) || (dana(t.utovarDatum || t.datum, racun.datum) >= -3 && dana(t.utovarDatum || t.datum, racun.datum) <= 90)))
    .sort((a, b) => String(b.utovarDatum || b.datum || "").localeCompare(String(a.utovarDatum || a.datum || ""))) : [];
  const out = { id: "", razlog: "ovjeravatelj nije određen", narudzbenicaIds: kandidati.slice(0, 5).map((n) => n.id), transportIds: trans.slice(0, 5).map((t) => t.id) };
  if (aktivan(pravilo?.ovjeravateljId)) return { ...out, id: pravilo.ovjeravateljId, razlog: "pravilo za dobavljača" };
  const izNar = kandidati.find((n) => aktivan(n.izradioId));
  if (izNar) return { ...out, id: izNar.izradioId, razlog: `${razlogNar} (${kandidati.slice(0, 3).map((n) => n.broj).join(", ")})` };
  const izTrans = trans.find((t) => aktivan(t.izradioId));
  if (izTrans) return { ...out, id: izTrans.izradioId, razlog: `narudžba za transport ${izTrans.broj || ""}`.trim() };
  if (aktivan(zadaniId)) return { ...out, id: zadaniId, razlog: "zadani ovjeravatelj" };
  return out;
}

// ---------- Raspodjela ----------
// raspodjela = [{ rb, veza: null | { tip: "nar", narudzbenicaId, idx, pokriva } | { tip: "transport", transportId, pokriva },
//                 dijelovi: [{ odrediste: "projekt" | "opci" | "skladiste", projektId, opciId, kolicina }] }]
// Dijelovi se dijele PO KOLIČINI stavke (jedinica s računa); pokriva = koliki dio (%) stavke narudžbenice / transporta ovaj račun pokriva.
function ocistiRaspodjelu(ulaz, racun) {
  const poRb = new Map((Array.isArray(ulaz) ? ulaz : []).map((x) => [Number(x?.rb), x]));
  return (racun.stavke || []).map((s) => {
    const x = poRb.get(s.rb) || {};
    const v = x.veza || null;
    const veza = v?.tip === "nar" && ID_OBLIK.test(String(v.narudzbenicaId || "")) && Number.isInteger(Number(v.idx)) && Number(v.idx) >= 0 && Number(v.idx) < 500
      ? { tip: "nar", narudzbenicaId: String(v.narudzbenicaId), idx: Number(v.idx), pokriva: granice(v.pokriva, 0, 100, 100) }
      : v?.tip === "transport" && ID_OBLIK.test(String(v.transportId || ""))
        ? { tip: "transport", transportId: String(v.transportId), pokriva: granice(v.pokriva, 0, 100, 100) }
        : null;
    const dijelovi = (Array.isArray(x.dijelovi) ? x.dijelovi : []).slice(0, 30).map((d) => {
      const odrediste = ODREDISTA.includes(d?.odrediste) ? d.odrediste : "";
      return {
        odrediste,
        projektId: odrediste === "projekt" && ID_OBLIK.test(String(d.projektId || "")) ? String(d.projektId) : "",
        opciId: odrediste === "opci" && ID_OBLIK.test(String(d.opciId || "")) ? String(d.opciId) : "",
        kolicina: r4(d?.kolicina),
      };
    });
    return { rb: s.rb, veza, dijelovi };
  });
}

// Iznos svakog dijela (neto, bez PDV-a): iznos stavke × udio količine; razlika zbroja stavki i neto iznosa računa (popust ili trošak na razini
// računa) raspoređuje se razmjerno, pa je zbroj dijelova uvijek točno neto iznos računa. Stavka s količinom 0 ide cijela u svoj (jedini) dio.
function izracunajDijelove(racun, raspodjela) {
  const stavke = racun.stavke || [];
  const zbrojStavki = stavke.reduce((a, s) => a + (Number(s.iznos) || 0), 0);
  const neto = Number(racun.iznosi?.neto);
  const faktor = Math.abs(zbrojStavki) > EPS && Number.isFinite(neto) && Math.abs(neto) > EPS && Math.abs(neto - zbrojStavki) >= 0.005 && Math.abs(neto / zbrojStavki - 1) < 0.5 ? neto / zbrojStavki : 1;
  const out = [];
  for (const x of raspodjela || []) {
    const s = stavke.find((y) => y.rb === x.rb);
    if (!s) continue;
    const kol = Number(s.kolicina) || 0;
    x.dijelovi.forEach((d, i) => {
      const udio = Math.abs(kol) < EPS ? (i === 0 ? 1 : 0) : (Number(d.kolicina) || 0) / kol;
      out.push({ rb: s.rb, i, odrediste: d.odrediste, projektId: d.projektId, opciId: d.opciId, kolicina: d.kolicina, jm: s.jm, naziv: s.naziv, veza: x.veza, iznosSirovo: (Number(s.iznos) || 0) * udio * faktor });
    });
  }
  out.forEach((d) => { d.iznos = r2(d.iznosSirovo); });
  const cilj = faktor !== 1 ? r2(neto) : r2(out.reduce((a, d) => a + d.iznosSirovo, 0));
  const razlika = r2(cilj - out.reduce((a, d) => a + d.iznos, 0));
  if (out.length && Math.abs(razlika) > 0 && Math.abs(razlika) < 0.05 * out.length) {
    const najveci = out.reduce((m, d) => (Math.abs(d.iznosSirovo) > Math.abs(m.iznosSirovo) ? d : m), out[0]);
    najveci.iznos = r2(najveci.iznos + razlika);
  }
  out.forEach((d) => { delete d.iznosSirovo; });
  return { dijelovi: out, faktor };
}

// Greške koje sprečavaju ovjeru (prazan niz = može se ovjeriti).
function greskeRaspodjele(racun, raspodjela, { projekti = [], opciRn = [], narudzbenice = [], transporti = [] } = {}) {
  const g = [];
  for (const s of racun.stavke || []) {
    const x = (raspodjela || []).find((y) => y.rb === s.rb);
    const oznaka = `Stavka ${s.rb}${s.naziv ? ` (${s.naziv.slice(0, 40)})` : ""}`;
    if (!x || !x.dijelovi.length) { g.push(`${oznaka} nije raspoređena.`); continue; }
    x.dijelovi.forEach((d) => {
      if (!d.odrediste) g.push(`${oznaka}: odaberite kamo ide (projekt, opći RN ili skladište).`);
      else if (d.odrediste === "projekt" && !projekti.some((p) => p.id === d.projektId)) g.push(`${oznaka}: odaberite projekt.`);
      else if (d.odrediste === "opci" && !opciRn.some((o) => o.id === d.opciId)) g.push(`${oznaka}: odaberite opći RN.`);
    });
    const kol = Number(s.kolicina) || 0;
    if (Math.abs(kol) < EPS) {
      if (x.dijelovi.length !== 1) g.push(`${oznaka}: stavka bez količine ide cijela na jedno mjesto.`);
    } else {
      const zbroj = x.dijelovi.reduce((a, d) => a + (Number(d.kolicina) || 0), 0);
      if (Math.abs(zbroj - kol) > Math.max(0.001, Math.abs(kol) * 1e-6)) g.push(`${oznaka}: raspoređeno ${r4(zbroj)}, a na računu je ${r4(kol)}${s.jm ? ` ${s.jm}` : ""}.`);
    }
    if (x.veza?.tip === "nar") {
      const n = narudzbenice.find((y) => y.id === x.veza.narudzbenicaId);
      if (!n || !(n.stavke || [])[x.veza.idx]) g.push(`${oznaka}: povezana stavka narudžbenice više ne postoji — povežite ponovno.`);
    }
    if (x.veza?.tip === "transport" && !transporti.some((t) => t.id === x.veza.transportId)) g.push(`${oznaka}: povezana narudžba za transport više ne postoji.`);
  }
  return g;
}

// Raspodjela iz pravila dobavljača (sve stavke cijele na jedno odredište), ako odredište još postoji.
function raspodjelaIzPravila(racun, pravilo, { projekti = [], opciRn = [] } = {}) {
  const o = pravilo?.odrediste;
  if (!o || !ODREDISTA.includes(o.odrediste)) return [];
  if (o.odrediste === "projekt" && !projekti.some((p) => p.id === o.projektId)) return [];
  if (o.odrediste === "opci" && !opciRn.some((x) => x.id === o.opciId)) return [];
  return (racun.stavke || []).map((s) => ({ rb: s.rb, veza: null, dijelovi: [{ odrediste: o.odrediste, projektId: o.projektId || "", opciId: o.opciId || "", kolicina: s.kolicina }] }));
}

// Trošak projekata iz ovjerenog računa (zapis u ulazni_racuni_troskovi): samo dijelovi na projektima.
function troskoviRacuna(id, podaci) {
  const { dijelovi } = izracunajDijelove(podaci, podaci.raspodjela || []);
  return {
    racunId: id, broj: podaci.broj, datum: podaci.datum, dobavljacId: podaci.dobavljac?.id || "", dobavljac: podaci.dobavljac?.naziv || "",
    dijelovi: dijelovi.filter((d) => d.odrediste === "projekt").map((d) => ({ rb: d.rb, naziv: d.naziv, projektId: d.projektId, kolicina: d.kolicina, jm: d.jm, iznos: d.iznos, veza: d.veza || null })),
  };
}

// Kontrolni broj na pečatu (provjera u ERP-u): 8 znakova bez zabune (bez 0/O, 1/I).
const ABECEDA = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const noviKontrolniBroj = () => { const b = crypto.randomBytes(8); let s = ""; for (let i = 0; i < 8; i++) s += ABECEDA[b[i] % 32]; return `${s.slice(0, 4)}-${s.slice(4)}`; };

// Naziv ovjerenog PDF-a na Z:: 2026-11-28_DOBAVLJAČ_BROJ.pdf (znakovi koje Windows ne dopušta se uklanjaju).
const zaNaziv = (s, max) => String(s || "").replace(/[\\/:*?"<>|\u0000-\u001F]+/g, "-").replace(/\s+/g, " ").replace(/\.{2,}/g, ".").trim().slice(0, max).replace(/[. -]+$/, "");
const nazivOvjerenog = (p) => `${p.datum || "bez-datuma"}_${zaNaziv(p.dobavljac?.naziv, 40) || "dobavljač"}_${zaNaziv(p.broj, 40) || "bez-broja"}.pdf`;

// ---------- Podsjetnici (zadaci iz sustava, zvonce) ----------
function zeljeniZadaci(zapisi, knjigovodstvoId) {
  const out = [];
  for (const z of zapisi) {
    const p = z.podaci || {};
    const opis = `${p.vrsta === "odobrenje" ? "odobrenje" : "račun"} ${p.dobavljac?.naziv || ""} br. ${p.broj || "—"} (${fmtIznos(p.iznosi?.neto)} € bez PDV-a)`;
    if (z.status === "Čeka ovjeru" && z.ovjeravatelj_id) out.push({ kljuc: `ur:${z.id}:ovjera:${z.ovjeravatelj_id}`, racunId: z.id, dodijeljenoId: z.ovjeravatelj_id, naziv: `Ovjeri ulazni ${opis}` });
    if (z.status === "Primjedba" && knjigovodstvoId) out.push({ kljuc: `ur:${z.id}:primjedba:${p.primjedba?.vrijeme || ""}`, racunId: z.id, dodijeljenoId: knjigovodstvoId, naziv: `Primjedba na ulazni ${opis}: ${p.primjedba?.tekst || ""}`.slice(0, 400) });
  }
  return out;
}
// Dodaje zadatke koji fale, zatvara one koji više ne trebaju; zatvoreni zadaci računa stariji od 14 dana se brišu (ima ih stotinjak mjesečno).
function uskladiZadatke(zadaci, zeljeni, sada, noviId) {
  const postojeci = Array.isArray(zadaci) ? zadaci : [];
  const zeljeniK = new Set(zeljeni.map((z) => z.kljuc));
  const granica = new Date(Date.parse(sada) - 14 * 864e5).toISOString().slice(0, 10);
  let promjena = false;
  const ostaju = [];
  for (const z of postojeci) {
    if (!z.ulazniRacunKljuc) { ostaju.push(z); continue; }
    if (z.izvrseno && String(z.datumIzvrsenja || "").slice(0, 10) < granica) { promjena = true; continue; }
    if (!z.izvrseno && !zeljeniK.has(z.ulazniRacunKljuc)) { promjena = true; ostaju.push({ ...z, izvrseno: true, izvrsioId: "sustav", datumIzvrsenja: sada.slice(0, 10), dodjelaVidjena: true }); continue; }
    ostaju.push(z);
  }
  const novi = zeljeni.filter((z) => !postojeci.some((x) => x.ulazniRacunKljuc === z.kljuc)).map((z) => ({
    id: noviId(), naziv: z.naziv, dodijeljenoId: z.dodijeljenoId, planiraniDatum: null, izvrseno: false, izvrsioId: null, datumIzvrsenja: null,
    kreiraoId: "sustav", zadaoId: "sustav", zadanoDatum: sada, dodjelaVidjena: false, ulazniRacunKljuc: z.kljuc, ulazniRacunId: z.racunId,
  }));
  return { zadaci: [...ostaju, ...novi], promjena: promjena || novi.length > 0 };
}

// ---------- Postavke ----------
// zadaniOvjeravateljId, knjigovodstvoId (prima primjedbe), uvozOd (most preuzima račune koji su se u Konplastu pojavili od tog dana),
// opciRn [{ id, sifra, naziv, grupa }], pravila { <oib>: { naziv, ovjeravateljId, odrediste: { odrediste, projektId, opciId } } }
function ocistiOpciRn(popis) {
  const vidjeni = new Set();
  return (Array.isArray(popis) ? popis : []).slice(0, 1000).map((o) => ({
    id: ID_OBLIK.test(String(o?.id || "")) ? String(o.id) : `opc-${crypto.randomUUID().slice(0, 12)}`,
    sifra: tekst(o?.sifra, 30), naziv: tekst(o?.naziv, 160), grupa: tekst(o?.grupa, 120), skriven: !!o?.skriven,
  })).filter((o) => o.sifra && !vidjeni.has(o.id) && vidjeni.add(o.id));
}
function ocistiPravila(pravila) {
  const out = {};
  Object.entries(pravila && typeof pravila === "object" ? pravila : {}).slice(0, 2000).forEach(([k, v]) => {
    const oib = oibIz(k);
    if (!oib || !v || typeof v !== "object") return;
    const o = v.odrediste;
    out[oib] = {
      naziv: tekst(v.naziv, 200),
      ovjeravateljId: ID_OBLIK.test(String(v.ovjeravateljId || "")) ? String(v.ovjeravateljId) : "",
      odrediste: o && ODREDISTA.includes(o.odrediste) ? { odrediste: o.odrediste, projektId: o.odrediste === "projekt" && ID_OBLIK.test(String(o.projektId || "")) ? String(o.projektId) : "", opciId: o.odrediste === "opci" && ID_OBLIK.test(String(o.opciId || "")) ? String(o.opciId) : "" } : null,
    };
    if (!out[oib].ovjeravateljId && !out[oib].odrediste) delete out[oib];
  });
  return out;
}

const SQL = {
  poIzvoru: "SELECT id, status, sazetak, verzija, podaci, (pdf IS NOT NULL) AS ima_pdf FROM ulazni_racuni WHERE izvor_kljuc = $1",
  duplikat: "SELECT id FROM ulazni_racuni WHERE dobavljac_oib = $1 AND broj = $2 AND id <> $3",
  unos: "INSERT INTO ulazni_racuni (id, izvor_kljuc, sazetak, status, ovjeravatelj_id, datum, dobavljac_oib, broj, podaci) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
  izmjena: "UPDATE ulazni_racuni SET podaci = $2, status = $3, ovjeravatelj_id = $4, kontrolni_kod = $6, verzija = verzija + 1, izmijenjeno = now() WHERE id = $1 AND verzija = $5",
  izmjenaIzvora: "UPDATE ulazni_racuni SET podaci = $2, sazetak = $3, datum = $4, broj = $5, dobavljac_oib = $6, verzija = verzija + 1, izmijenjeno = now() WHERE id = $1",
  spremiPdf: "UPDATE ulazni_racuni SET pdf = $2, pdf_velicina = $3 WHERE id = $1",
  popis: `SELECT id, status, ovjeravatelj_id, datum, verzija, primljeno, podaci, ovjera_verzija, z_verzija, z_putanja, z_greska, z_pokusaja, (pdf IS NOT NULL) AS ima_pdf
          FROM ulazni_racuni WHERE datum >= $1 OR status IN ('Čeka ovjeru', 'Primjedba') ORDER BY datum DESC, primljeno DESC LIMIT 2000`,
  mojiPopis: `SELECT id, status, ovjeravatelj_id, datum, verzija, primljeno, podaci, ovjera_verzija, z_verzija, z_putanja, z_greska, z_pokusaja, (pdf IS NOT NULL) AS ima_pdf
              FROM ulazni_racuni WHERE ovjeravatelj_id = $1 AND status IN ('Čeka ovjeru', 'Primjedba') ORDER BY datum DESC, primljeno DESC LIMIT 500`,
  jedan: "SELECT id, izvor_kljuc, status, ovjeravatelj_id, datum, verzija, primljeno, podaci, ovjera_verzija, z_verzija, z_putanja, z_greska, z_pokusaja, (pdf IS NOT NULL) AS ima_pdf FROM ulazni_racuni WHERE id = $1",
  citajPdf: "SELECT pdf FROM ulazni_racuni WHERE id = $1",
  ovjeraPdf: "UPDATE ulazni_racuni SET ovjera_pecat = $2, ovjera_raspodjela = $3, ovjera_verzija = ovjera_verzija + 1, z_greska = '', z_pokusaj = NULL, z_pokusaja = 0 WHERE id = $1 AND status = 'Ovjeren'",
  zaPodsjetnike: "SELECT id, status, ovjeravatelj_id, podaci FROM ulazni_racuni WHERE status IN ('Čeka ovjeru', 'Primjedba')",
  troskoviObrisi: "DELETE FROM ulazni_racuni_troskovi WHERE racun_id = $1",
  troskoviUnos: "INSERT INTO ulazni_racuni_troskovi (racun_id, podaci) VALUES ($1, $2)",
  troskovi: "SELECT racun_id, podaci FROM ulazni_racuni_troskovi",
  postavke: "SELECT kljuc, vrijednost FROM ulazni_racuni_postavke",
  postavkaSpremi: "INSERT INTO ulazni_racuni_postavke (kljuc, vrijednost) VALUES ($1, $2) ON CONFLICT (kljuc) DO UPDATE SET vrijednost = EXCLUDED.vrijednost",
  provjera: "SELECT id, status, podaci FROM ulazni_racuni WHERE kontrolni_kod = $1",
  mostZaZ: `SELECT id, datum, podaci, ovjera_verzija, z_verzija FROM ulazni_racuni
            WHERE status = 'Ovjeren' AND ovjera_verzija > z_verzija AND ovjera_pecat IS NOT NULL AND z_pokusaja < ${MAX_POKUSAJA_Z}
              AND (z_pokusaj IS NULL OR z_pokusaj < now() - interval '10 minutes') ORDER BY izmijenjeno LIMIT 10`,
  mostOriginal: "SELECT pdf AS datoteka FROM ulazni_racuni WHERE id = $1",
  mostPecat: "SELECT ovjera_pecat AS datoteka FROM ulazni_racuni WHERE id = $1",
  mostRaspodjela: "SELECT ovjera_raspodjela AS datoteka FROM ulazni_racuni WHERE id = $1",
  mostZGotovo: "UPDATE ulazni_racuni SET z_verzija = GREATEST(z_verzija, $2), z_putanja = $3, z_greska = '', z_pokusaj = now(), z_pokusaja = 0 WHERE id = $1",
  mostZGreska: "UPDATE ulazni_racuni SET z_greska = $2, z_pokusaj = now(), z_pokusaja = z_pokusaja + 1 WHERE id = $1",
  ocisti: `UPDATE ulazni_racuni SET pdf = NULL, ovjera_pecat = NULL, ovjera_raspodjela = NULL
           WHERE status IN ('Ovjeren', 'Odbačen') AND pdf IS NOT NULL AND izmijenjeno < now() - interval '${ZADRZI_PDF_DANA} days' AND z_verzija >= ovjera_verzija`,
};

const jePdf = (b) => Buffer.isBuffer(b) && b.length > 8 && b.subarray(0, 5).toString("latin1") === "%PDF-";
const dekodirajPdf = (v, max) => {
  if (typeof v !== "string" || v.length < 12 || v.length > Math.ceil(max * 1.4) + 8 || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) return null;
  const b = Buffer.from(v, "base64");
  return b.length <= max && jePdf(b) ? b : null;
};

function registrirajUlazneRacune(app, d) {
  const express = require("express");
  const { pool, autentikacija, ucitajPozicijuZaposlenika, dozvolaZaKarticu, izracunajDozvoljeneKljuceve, ucitajKljuc, mostAutentikacija, pozicijeNadzor = [] } = d;
  // Trošak projekata iz računa vide oni koji vide narudžbenice (iste cijene; kartice projekata, nabave, nedovršene proizvodnje…).
  const smijeTroskove = (pozicija) => izracunajDozvoljeneKljuceve(pozicija).citljivo.has("narudzbenice");

  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS ulazni_racuni (
        id text PRIMARY KEY, izvor_kljuc text NOT NULL, sazetak text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'Čeka ovjeru',
        ovjeravatelj_id text, datum text NOT NULL DEFAULT '', dobavljac_oib text NOT NULL DEFAULT '', broj text NOT NULL DEFAULT '', podaci jsonb NOT NULL,
        verzija integer NOT NULL DEFAULT 1, primljeno timestamptz NOT NULL DEFAULT now(), izmijenjeno timestamptz NOT NULL DEFAULT now(),
        kontrolni_kod text NOT NULL DEFAULT '', pdf bytea, pdf_velicina integer NOT NULL DEFAULT 0,
        ovjera_pecat bytea, ovjera_raspodjela bytea, ovjera_verzija integer NOT NULL DEFAULT 0, z_verzija integer NOT NULL DEFAULT 0,
        z_putanja text NOT NULL DEFAULT '', z_greska text NOT NULL DEFAULT '', z_pokusaj timestamptz, z_pokusaja integer NOT NULL DEFAULT 0)`);
      await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_ulazni_racuni_izvor ON ulazni_racuni (izvor_kljuc)");
      await pool.query("CREATE INDEX IF NOT EXISTS idx_ulazni_racuni_datum ON ulazni_racuni (datum)");
      await pool.query("CREATE INDEX IF NOT EXISTS idx_ulazni_racuni_otvoreni ON ulazni_racuni (status) WHERE status IN ('Čeka ovjeru', 'Primjedba')");
      await pool.query("CREATE INDEX IF NOT EXISTS idx_ulazni_racuni_dobavljac ON ulazni_racuni (dobavljac_oib, broj)");
      await pool.query("CREATE INDEX IF NOT EXISTS idx_ulazni_racuni_kod ON ulazni_racuni (kontrolni_kod) WHERE kontrolni_kod <> ''");
      await pool.query("CREATE TABLE IF NOT EXISTS ulazni_racuni_troskovi (racun_id text PRIMARY KEY, podaci jsonb NOT NULL)");
      await pool.query("CREATE TABLE IF NOT EXISTS ulazni_racuni_postavke (kljuc text PRIMARY KEY, vrijednost jsonb NOT NULL)");
      for (const t of ["ulazni_racuni", "ulazni_racuni_troskovi", "ulazni_racuni_postavke"]) {
        await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
        await pool.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON ${t} FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON ${t} FROM authenticated; END IF; END $$`);
      }
      const krug = () => { podsjetnici(); pool.query(SQL.ocisti).catch(() => {}); };
      setTimeout(krug, 25_000).unref();
      setInterval(krug, 60 * 60 * 1000).unref();
    } catch (e) {
      console.error("Greška kod pripreme tablica ulaznih računa:", e);
    }
  };

  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      console.error("Greška ulaznih računa:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };

  const citajPostavke = async () => {
    const r = await pool.query(SQL.postavke);
    const m = Object.fromEntries(r.rows.map((x) => [x.kljuc, x.vrijednost]));
    return {
      zadaniOvjeravateljId: typeof m.zadaniOvjeravateljId === "string" ? m.zadaniOvjeravateljId : "",
      knjigovodstvoId: typeof m.knjigovodstvoId === "string" ? m.knjigovodstvoId : "",
      uvozOd: datum(m.uvozOd),
      opciRn: Array.isArray(m.opciRn) ? m.opciRn : [],
      pravila: m.pravila && typeof m.pravila === "object" ? m.pravila : {},
    };
  };

  // Ovlasti: kartica Nabava → Ulazni računi (pristup = popis svih računa i PDF-ova, izmjene = dodjela ovjeravatelja, odbacivanje, Proknjiženo,
  // postavke). Direktor i glavni administrator (nadzor) smiju sve, uključujući ovjeru bilo kojeg računa. Ovjeravatelj vidi i ovjerava račune
  // koji su njemu dodijeljeni i bez te kartice (zadatak u zvoncu otvara račun).
  const ovlasti = async (req) => {
    const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
    const moduli = pozicija?.moduli?.length ? pozicija.moduli : ["dashboard"];
    const dz = dozvolaZaKarticu(pozicija, "nabava", "ulazniracuni");
    const kartica = moduli.includes("nabava") && dz.pristup;
    const nadzor = pozicijeNadzor.includes(pozicija?.id);
    return { citanje: kartica || nadzor, izmjene: (kartica && dz.izmjene) || nadzor, nadzor };
  };
  const zaposlenici = async () => (await ucitajKljuc("zaposlenici")) || [];
  const mojeIme = async (id) => imeZaposlenika((await zaposlenici()).find((z) => z.id === id));
  const ucitaj = async (id) => {
    if (!ID_OBLIK.test(String(id))) throw greska(400, "Neispravan račun.");
    const r = (await pool.query(SQL.jedan, [id])).rows[0];
    if (!r) throw greska(404, "Račun nije pronađen.");
    return r;
  };
  const smijeVidjeti = (o, red, ja) => o.citanje || red.ovjeravatelj_id === ja || red.podaci?.ovjera?.id === ja;
  const javni = (r) => ({
    id: r.id, status: r.status, ovjeravateljId: r.ovjeravatelj_id || "", verzija: Number(r.verzija), primljeno: r.primljeno, imaPdf: !!r.ima_pdf, ...r.podaci,
    z: { verzija: Number(r.ovjera_verzija) || 0, naZ: Number(r.z_verzija) || 0, putanja: r.z_putanja || "", greska: r.z_greska || "", odustao: Number(r.z_pokusaja) >= MAX_POKUSAJA_Z },
  });
  // Red popisa bez stavki i povijesti (popis zna imati stotine računa).
  const red = (r) => {
    const { stavke, povijest, raspodjela, ...ostalo } = javni(r);
    const odredista = [];
    (raspodjela || []).forEach((x) => x.dijelovi.forEach((dd) => {
      const k = dd.odrediste === "projekt" ? `p:${dd.projektId}` : dd.odrediste === "opci" ? `o:${dd.opciId}` : "s";
      if (dd.odrediste && !odredista.includes(k)) odredista.push(k);
    }));
    return { ...ostalo, brojStavki: (stavke || []).length, odredista };
  };
  const zapisiPovijest = (p, ja, ime, radnja, tekstPovijesti = "") => ({ ...p, povijest: [...(p.povijest || []), { vrijeme: new Date().toISOString(), id: ja || "", ime: ime || "", radnja, tekst: tekst(tekstPovijesti, 500) }].slice(-100) });

  const podsjetnici = async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const zapisi = (await client.query(SQL.zaPodsjetnike)).rows;
      const knjigovodstvoId = (await citajPostavke()).knjigovodstvoId;
      const zadaci = (await client.query("SELECT value FROM app_data WHERE key = $1 FOR UPDATE", ["slobodniZadaci"])).rows[0]?.value;
      if (!Array.isArray(zadaci)) { await client.query("ROLLBACK"); return; }
      const r = uskladiZadatke(zadaci, zeljeniZadaci(zapisi, knjigovodstvoId), new Date().toISOString(), () => `sz-ur-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`);
      if (r.promjena) await client.query("UPDATE app_data SET value = $1, updated_at = now() WHERE key = 'slobodniZadaci'", [JSON.stringify(r.zadaci)]);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("Podsjetnici ulaznih računa:", e.message);
    } finally { client.release(); }
  };

  const spremiTroskove = async (id, status, podaci) => {
    await pool.query(SQL.troskoviObrisi, [id]);
    if (status !== "Ovjeren") return;
    const t = troskoviRacuna(id, podaci);
    if (t.dijelovi.length) await pool.query(SQL.troskoviUnos, [id, JSON.stringify(t)]);
  };
  const sviTroskovi = async () => (await pool.query(SQL.troskovi)).rows.flatMap((r) => {
    const t = r.podaci || {};
    return (t.dijelovi || []).map((dd) => ({ racunId: t.racunId || r.racun_id, broj: t.broj, datum: t.datum, dobavljacId: t.dobavljacId, dobavljac: t.dobavljac, ...dd }));
  });

  // ---------------- Aplikacija ----------------
  app.get("/api/ulazni-racuni", autentikacija, obradi(async (req, res) => {
    const o = await ovlasti(req);
    const od = datum(req.query.od) || new Date(Date.now() - 100 * 864e5).toISOString().slice(0, 10);
    const r = o.citanje ? await pool.query(SQL.popis, [od]) : await pool.query(SQL.mojiPopis, [req.zaposlenikId]);
    const postavke = await citajPostavke();
    res.json({ racuni: r.rows.map(red), od: o.citanje ? od : null, ovlasti: { citanje: o.citanje, izmjene: o.izmjene, nadzor: o.nadzor }, postavke: o.citanje ? postavke : { opciRn: postavke.opciRn } });
  }));

  // Trošak projekata iz ovjerenih računa (isto što /api/data daje kao troskoviRacuna) — za osvježavanje nakon ovjere.
  app.get("/api/ulazni-racuni/troskovi", autentikacija, obradi(async (req, res) => {
    if (!smijeTroskove(await ucitajPozicijuZaposlenika(req.zaposlenikId))) throw greska(403, "Vaša pozicija nema pristup troškovima.");
    res.json({ troskoviRacuna: await sviTroskovi() });
  }));

  app.get("/api/ulazni-racuni/postavke", autentikacija, obradi(async (req, res) => {
    const o = await ovlasti(req);
    if (!o.citanje) throw greska(403, "Vaša pozicija nema pristup ulaznim računima.");
    res.json(await citajPostavke());
  }));
  app.put("/api/ulazni-racuni/postavke", autentikacija, obradi(async (req, res) => {
    const o = await ovlasti(req);
    if (!o.izmjene) throw greska(403, "Postavke ovjere mijenja osoba s izmjenama kartice Ulazni računi.");
    const b = req.body || {};
    const zap = await zaposlenici();
    const osoba = (v) => (v === "" || v == null ? "" : ID_OBLIK.test(String(v)) && zap.some((z) => z.id === v) ? String(v) : null);
    const promjene = [];
    if ("zadaniOvjeravateljId" in b) { const v = osoba(b.zadaniOvjeravateljId); if (v === null) throw greska(400, "Nepoznat zadani ovjeravatelj."); promjene.push(["zadaniOvjeravateljId", v]); }
    if ("knjigovodstvoId" in b) { const v = osoba(b.knjigovodstvoId); if (v === null) throw greska(400, "Nepoznata osoba za primjedbe."); promjene.push(["knjigovodstvoId", v]); }
    if ("uvozOd" in b) { const v = b.uvozOd ? datum(b.uvozOd) : ""; if (b.uvozOd && !v) throw greska(400, "Neispravan datum početka preuzimanja."); promjene.push(["uvozOd", v]); }
    if ("opciRn" in b) promjene.push(["opciRn", ocistiOpciRn(b.opciRn)]);
    if ("pravila" in b) promjene.push(["pravila", ocistiPravila(b.pravila)]);
    for (const [k, v] of promjene) await pool.query(SQL.postavkaSpremi, [k, JSON.stringify(v)]);
    await podsjetnici();
    res.json(await citajPostavke());
  }));

  // Provjera kontrolnog broja s pečata ovjerenog računa.
  app.get("/api/ulazni-racuni/provjera/:kod", autentikacija, obradi(async (req, res) => {
    const kod = String(req.params.kod || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
    if (kod.length !== 8) throw greska(400, "Kontrolni broj ima 8 znakova (npr. 7KQ4-2M9X).");
    const r = (await pool.query(SQL.provjera, [`${kod.slice(0, 4)}-${kod.slice(4)}`])).rows[0];
    if (!r) return res.json({ pronaden: false });
    const p = r.podaci || {};
    res.json({ pronaden: true, status: r.status, broj: p.broj, datum: p.datum, dobavljac: p.dobavljac?.naziv || "", neto: p.iznosi?.neto, ovjerio: p.ovjera?.ime || "", vrijeme: p.ovjera?.vrijeme || "" });
  }));

  app.get("/api/ulazni-racuni/:id", autentikacija, obradi(async (req, res) => {
    const o = await ovlasti(req);
    const r = await ucitaj(req.params.id);
    if (!smijeVidjeti(o, r, req.zaposlenikId)) throw greska(403, "Ovaj račun nije dodijeljen vama na ovjeru.");
    const [projekti, narudzbenice, transporti, zap, postavke, primke] = await Promise.all([ucitajKljuc("projekti"), ucitajKljuc("narudzbenice"), ucitajKljuc("narudzbeTransporta"), zaposlenici(), citajPostavke(), primkeZaRacun(pool, r.izvor_kljuc)]);
    const p = r.podaci || {};
    const dobId = p.dobavljac?.id || "";
    // Kontekst za ovjeravatelja koji nema module Projekti/Nabava: projekti za izbor, narudžbenice i transporti istog dobavljača, osobe za prosljeđivanje.
    const otvoreniProjekti = (projekti || []).filter((x) => !["Arhiviran"].includes(x.status) || (p.raspodjela || []).some((y) => y.dijelovi.some((dd) => dd.projektId === x.id)))
      .map((x) => ({ id: x.id, sifra: x.sifra || "", naziv: x.naziv || "", status: x.status || "" }));
    const narDob = (narudzbenice || []).filter((n) => (dobId && n.dobavljacId === dobId) || (p.narudzbenicaIds || []).includes(n.id) || (p.raspodjela || []).some((y) => y.veza?.narudzbenicaId === n.id));
    const trDob = (transporti || []).filter((t) => (dobId && t.prijevoznikId === dobId) || (p.transportIds || []).includes(t.id) || (p.raspodjela || []).some((y) => y.veza?.transportId === t.id))
      .map((t) => ({ id: t.id, broj: t.broj, datum: t.datum, utovarDatum: t.utovarDatum, projektId: t.projektId, cijena: t.cijena, izradioId: t.izradioId, prijevoznikId: t.prijevoznikId }));
    const ja = req.zaposlenikId;
    const jeOvjeravatelj = r.ovjeravatelj_id === ja;
    res.json({
      racun: javni(r),
      ovlasti: {
        uredjivanje: OTVORENI.includes(r.status) && (jeOvjeravatelj || o.izmjene),
        ovjera: OTVORENI.includes(r.status) && (jeOvjeravatelj || o.nadzor),
        knjizenje: r.status === "Ovjeren" && o.izmjene,
        ponistiOvjeru: r.status === "Ovjeren" && (o.nadzor || (p.ovjera?.id === ja && !p.proknjizeno)),
        upravljanje: o.izmjene, nadzor: o.nadzor,
      },
      kontekst: {
        projekti: otvoreniProjekti, narudzbenice: narDob, transporti: trDob, opciRn: postavke.opciRn,
        osobe: zap.filter(smijeUAplikaciju).map((z) => ({ id: z.id, ime: imeZaposlenika(z) })).sort((a, b) => a.ime.localeCompare(b.ime, "hr")),
        pravilo: p.dobavljac?.oib ? postavke.pravila[p.dobavljac.oib] || null : null,
        // Konplastove primke iz iste mape računa (RN iz knjigovodstva + stavke) — prijedlog raspodjele i provjera (konplast-primke.js).
        primke,
      },
    });
  }));

  app.get("/api/ulazni-racuni/:id/pdf", autentikacija, obradi(async (req, res) => {
    const o = await ovlasti(req);
    const r = await ucitaj(req.params.id);
    if (!smijeVidjeti(o, r, req.zaposlenikId)) throw greska(403, "Ovaj račun nije dodijeljen vama na ovjeru.");
    const pdf = (await pool.query(SQL.citajPdf, [r.id])).rows[0]?.pdf;
    if (!pdf) throw greska(404, "PDF računa više nije u ERP-u (original je u Konplastu, ovjereni na Z:).");
    res.set({ "Content-Type": "application/pdf", "Content-Disposition": "inline", "Cache-Control": "private, no-store" });
    res.send(pdf);
  }));

  // Radnje nad računom. Tijelo: { verzija, akcija, raspodjela, narudzbenicaIds, ovjeravateljId, tekst, zapamti: { ovjeravatelj, odrediste } }
  app.put("/api/ulazni-racuni/:id", autentikacija, obradi(async (req, res) => {
    const o = await ovlasti(req);
    const r = await ucitaj(req.params.id);
    const b = req.body || {};
    const ja = req.zaposlenikId;
    if (Number(b.verzija) !== Number(r.verzija)) throw greska(409, "Račun je u međuvremenu promijenio netko drugi — zatvorite ga i otvorite ponovno.");
    const jeOvjeravatelj = r.ovjeravatelj_id === ja;
    const zap = await zaposlenici();
    const ime = imeZaposlenika(zap.find((z) => z.id === ja));
    let p = { ...(r.podaci || {}) };
    let status = r.status;
    let ovjeravatelj = r.ovjeravatelj_id || "";
    let kod = p.ovjera?.kod || "";
    const traziStatus = (dopusteni, opis) => { if (!dopusteni.includes(status)) throw greska(409, `${opis} nije moguće kad je račun u statusu "${status}".`); };
    const traziOvlast = (uvjet, poruka) => { if (!uvjet) throw greska(403, poruka); };
    const osoba = (id) => { const z = zap.find((x) => x.id === id); if (!ID_OBLIK.test(String(id || "")) || !smijeUAplikaciju(z)) throw greska(400, "Odaberite osobu koja se može prijaviti u aplikaciju."); return z; };
    const uzmiRaspodjelu = () => {
      if (b.raspodjela !== undefined) p.raspodjela = ocistiRaspodjelu(b.raspodjela, p);
      if (Array.isArray(b.narudzbenicaIds)) p.narudzbenicaIds = b.narudzbenicaIds.filter((x) => ID_OBLIK.test(String(x))).slice(0, 10).map(String);
    };
    let pravilaZaSpremiti = null;

    switch (b.akcija) {
      case "spremi":
        traziStatus(OTVORENI, "Spremanje raspodjele");
        traziOvlast(jeOvjeravatelj || o.izmjene, "Raspodjelu mijenja ovjeravatelj računa ili osoba s izmjenama kartice Ulazni računi.");
        uzmiRaspodjelu();
        break;
      case "ovjeri": {
        traziStatus(OTVORENI, "Ovjera");
        traziOvlast(jeOvjeravatelj || o.nadzor, "Račun ovjerava osoba kojoj je dodijeljen (ili direktor / glavni administrator).");
        uzmiRaspodjelu();
        const [projekti, narudzbenice, transporti, postavke] = await Promise.all([ucitajKljuc("projekti"), ucitajKljuc("narudzbenice"), ucitajKljuc("narudzbeTransporta"), citajPostavke()]);
        const g = greskeRaspodjele(p, p.raspodjela || [], { projekti: projekti || [], opciRn: postavke.opciRn, narudzbenice: narudzbenice || [], transporti: transporti || [] });
        if (g.length) throw greska(400, `Račun se ne može ovjeriti: ${g.slice(0, 4).join(" ")}${g.length > 4 ? ` (+${g.length - 4})` : ""}`);
        kod = noviKontrolniBroj();
        p.ovjera = { id: ja, ime, vrijeme: new Date().toISOString(), kod };
        p.primjedba = null;
        status = "Ovjeren";
        p = zapisiPovijest(p, ja, ime, "Ovjeren", tekst(b.tekst, 500));
        // "Zapamti za ovog dobavljača": tko ovjerava sljedeće račune i/ili gdje ih unaprijed rasporediti (samo kad cijeli račun ide na jedno mjesto).
        const oib = p.dobavljac?.oib;
        if (oib && (b.zapamti?.ovjeravatelj || b.zapamti?.odrediste)) {
          const pravila = { ...postavke.pravila };
          const staro = pravila[oib] || {};
          const sviDijelovi = (p.raspodjela || []).flatMap((x) => x.dijelovi);
          const jedno = sviDijelovi.length && sviDijelovi.every((dd) => dd.odrediste === sviDijelovi[0].odrediste && dd.projektId === sviDijelovi[0].projektId && dd.opciId === sviDijelovi[0].opciId);
          pravila[oib] = {
            naziv: p.dobavljac?.naziv || staro.naziv || "",
            ovjeravateljId: b.zapamti?.ovjeravatelj ? ja : staro.ovjeravateljId || "",
            odrediste: b.zapamti?.odrediste && jedno ? { odrediste: sviDijelovi[0].odrediste, projektId: sviDijelovi[0].projektId, opciId: sviDijelovi[0].opciId } : staro.odrediste || null,
          };
          pravilaZaSpremiti = ocistiPravila(pravila);
        }
        break;
      }
      case "primjedba":
        traziStatus(["Čeka ovjeru"], "Primjedba");
        traziOvlast(jeOvjeravatelj || o.nadzor, "Primjedbu na račun daje osoba kojoj je dodijeljen na ovjeru.");
        if (!tekst(b.tekst, 1000)) throw greska(400, "Upišite što nije u redu s računom.");
        uzmiRaspodjelu();
        p.primjedba = { tekst: tekst(b.tekst, 1000), id: ja, ime, vrijeme: new Date().toISOString() };
        status = "Primjedba";
        p = zapisiPovijest(p, ja, ime, "Primjedba", b.tekst);
        break;
      case "proslijedi": {
        traziStatus(OTVORENI, "Prosljeđivanje");
        traziOvlast(jeOvjeravatelj || o.izmjene, "Račun prosljeđuje njegov ovjeravatelj ili osoba s izmjenama kartice Ulazni računi.");
        const z = osoba(b.ovjeravateljId);
        uzmiRaspodjelu();
        ovjeravatelj = z.id;
        if (status === "Primjedba" && o.izmjene) { status = "Čeka ovjeru"; p.primjedba = null; }
        p = zapisiPovijest(p, ja, ime, `Proslijeđen: ${imeZaposlenika(z)}`, b.tekst);
        break;
      }
      case "vrati": {
        traziStatus(["Primjedba", "Odbačen"], "Vraćanje na ovjeru");
        traziOvlast(o.izmjene, "Račun na ovjeru vraća osoba s izmjenama kartice Ulazni računi.");
        if (b.ovjeravateljId) ovjeravatelj = osoba(b.ovjeravateljId).id;
        status = "Čeka ovjeru";
        p.primjedba = null;
        p = zapisiPovijest(p, ja, ime, "Vraćen na ovjeru", b.tekst);
        break;
      }
      case "odbaci":
        traziStatus(OTVORENI, "Odbacivanje");
        traziOvlast(o.izmjene, "Račun odbacuje osoba s izmjenama kartice Ulazni računi (npr. duplikat ili račun koji ne treba ovjeru).");
        if (!tekst(b.tekst, 500)) throw greska(400, "Upišite zašto se račun odbacuje.");
        status = "Odbačen";
        p = zapisiPovijest(p, ja, ime, "Odbačen", b.tekst);
        break;
      case "ponistiOvjeru":
        traziStatus(["Ovjeren"], "Poništavanje ovjere");
        traziOvlast(o.nadzor || (p.ovjera?.id === ja && !p.proknjizeno), p.proknjizeno ? "Račun je već proknjižen — ovjeru poništava direktor ili glavni administrator." : "Ovjeru poništava osoba koja je ovjerila (ili direktor / glavni administrator).");
        if (!tekst(b.tekst, 500)) throw greska(400, "Upišite zašto se ovjera poništava.");
        ovjeravatelj = p.ovjera?.id || ovjeravatelj;
        p = zapisiPovijest(p, ja, ime, "Ovjera poništena", b.tekst);
        p.ponistenaOvjera = p.ovjera;
        p.ovjera = null;
        p.proknjizeno = null;
        kod = "";
        status = "Čeka ovjeru";
        break;
      case "proknjizi":
        traziStatus(["Ovjeren"], "Knjiženje");
        traziOvlast(o.izmjene, "Proknjiženo označava osoba s izmjenama kartice Ulazni računi.");
        p.proknjizeno = { id: ja, ime, vrijeme: new Date().toISOString() };
        p = zapisiPovijest(p, ja, ime, "Proknjiženo");
        break;
      case "odknjizi":
        traziStatus(["Ovjeren"], "Poništavanje knjiženja");
        traziOvlast(o.izmjene, "Proknjiženo poništava osoba s izmjenama kartice Ulazni računi.");
        p.proknjizeno = null;
        p = zapisiPovijest(p, ja, ime, "Poništeno Proknjiženo");
        break;
      default:
        throw greska(400, "Nepoznata radnja.");
    }
    const u = await pool.query(SQL.izmjena, [r.id, JSON.stringify(p), status, ovjeravatelj || null, r.verzija, kod]);
    if (!u.rowCount) throw greska(409, "Račun je u međuvremenu promijenio netko drugi — zatvorite ga i otvorite ponovno.");
    if (pravilaZaSpremiti) await pool.query(SQL.postavkaSpremi, ["pravila", JSON.stringify(pravilaZaSpremiti)]);
    if (["ovjeri", "ponistiOvjeru"].includes(b.akcija)) await spremiTroskove(r.id, status, p);
    await podsjetnici();
    res.json({ racun: javni(await ucitaj(r.id)) });
  }));

  // Pečat i stranica raspodjele (PDF iz aplikacije, odmah nakon ovjere ili ponovno iz popisa): { pecat, raspodjela } base64.
  app.put("/api/ulazni-racuni/:id/ovjera-pdf", autentikacija, obradi(async (req, res) => {
    const o = await ovlasti(req);
    const r = await ucitaj(req.params.id);
    if (r.status !== "Ovjeren") throw greska(409, "PDF ovjere izrađuje se samo za ovjereni račun.");
    if (!(o.izmjene || r.podaci?.ovjera?.id === req.zaposlenikId)) throw greska(403, "PDF ovjere šalje osoba koja je ovjerila račun ili osoba s izmjenama kartice Ulazni računi.");
    const pecat = dekodirajPdf(req.body?.pecat, MAX_PDF_OVJERE);
    const raspodjela = dekodirajPdf(req.body?.raspodjela, MAX_PDF_OVJERE);
    if (!pecat || !raspodjela) throw greska(400, "PDF ovjere nije ispravan.");
    const u = await pool.query(SQL.ovjeraPdf, [r.id, pecat, raspodjela]);
    if (!u.rowCount) throw greska(409, "Račun više nije ovjeren.");
    res.json({ ok: true });
  }));

  // ---------------- Most (X-Most-Token) ----------------
  app.get("/api/most/ulazni-racuni/postavke", mostAutentikacija, obradi(async (req, res) => {
    const p = await citajPostavke();
    res.json({ od: p.uvozOd || null });
  }));

  // Račun iz Konplasta: { izvorKljuc: "2026/UFA/001491", sazetak (sha256 XML-a), racun: { … } }. Isti sažetak = ništa novo.
  app.post("/api/most/ulazni-racuni", mostAutentikacija, obradi(async (req, res) => {
    const b = req.body || {};
    const izvorKljuc = String(b.izvorKljuc || "");
    if (!IZVOR_KLJUC.test(izvorKljuc)) throw greska(400, "Neispravan izvor računa.");
    const sazetak = SAZETAK.test(String(b.sazetak || "")) ? String(b.sazetak) : "";
    if (!sazetak) throw greska(400, "Nedostaje sažetak XML-a.");
    const racun = ocistiRacun(b.racun);
    const postojeci = (await pool.query(SQL.poIzvoru, [izvorKljuc])).rows[0];
    if (postojeci) {
      if (postojeci.sazetak === sazetak) return res.json({ id: postojeci.id, stanje: "isti", trebaPdf: !postojeci.ima_pdf });
      let p = { ...(postojeci.podaci || {}) };
      const imaRaspodjelu = (p.raspodjela || []).some((x) => x.dijelovi?.length);
      if (OTVORENI.includes(postojeci.status) && !imaRaspodjelu) {
        p = zapisiPovijest({ ...p, ...racun, dobavljac: { ...racun.dobavljac, id: p.dobavljac?.id || "" } }, "", "Konplast", "XML u Konplastu je izmijenjen — preuzeti novi podaci");
        await pool.query(SQL.izmjenaIzvora, [postojeci.id, JSON.stringify(p), sazetak, racun.datum, racun.broj, racun.dobavljac.oib]);
        return res.json({ id: postojeci.id, stanje: "izmijenjen", trebaPdf: true });
      }
      // Već raspoređen ili ovjeren: podaci ostaju kakvi su ovjereni, samo se zabilježi upozorenje.
      p = zapisiPovijest({ ...p, izmijenjenUKonplastu: new Date().toISOString() }, "", "Konplast", "XML u Konplastu je izmijenjen nakon raspodjele/ovjere — provjerite račun u Konplastu");
      await pool.query(SQL.izmjenaIzvora, [postojeci.id, JSON.stringify(p), sazetak, p.datum || "", p.broj || "", p.dobavljac?.oib || ""]);
      return res.json({ id: postojeci.id, stanje: "izmijenjen-nakon-ovjere", trebaPdf: false });
    }
    const [narudzbenice, transporti, dobavljaci, zap, projekti, postavke] = await Promise.all([
      ucitajKljuc("narudzbenice"), ucitajKljuc("narudzbeTransporta"), ucitajKljuc("dobavljaci"), zaposlenici(), ucitajKljuc("projekti"), citajPostavke(),
    ]);
    const dob = racun.dobavljac.oib ? (dobavljaci || []).find((x) => oibIz(x.oib) === racun.dobavljac.oib) : null;
    const pravilo = racun.dobavljac.oib ? postavke.pravila[racun.dobavljac.oib] || null : null;
    const ovj = odrediOvjeravatelja({ racun, dobavljacId: dob?.id || "", pravilo, narudzbenice: narudzbenice || [], transporti: transporti || [], zaposlenici: zap, zadaniId: postavke.zadaniOvjeravateljId });
    const id = crypto.randomUUID();
    let p = {
      ...racun, dobavljac: { ...racun.dobavljac, id: dob?.id || "" }, izvor: { kljuc: izvorKljuc, xml: tekst(b.xmlNaziv, 120), pdf: tekst(b.pdfNaziv, 120) },
      narudzbenicaIds: ovj.narudzbenicaIds, transportIds: ovj.transportIds, razlogOvjeravatelja: ovj.razlog,
      raspodjela: raspodjelaIzPravila(racun, pravilo, { projekti: projekti || [], opciRn: postavke.opciRn }),
      povijest: [], ovjera: null, primjedba: null, proknjizeno: null,
    };
    const dup = racun.dobavljac.oib && racun.broj ? (await pool.query(SQL.duplikat, [racun.dobavljac.oib, racun.broj, id])).rows[0] : null;
    if (dup) p.moguciDuplikat = dup.id;
    p = zapisiPovijest(p, "", "Konplast", "Preuzet iz Konplasta", `${izvorKljuc}; ovjeravatelj: ${ovj.id ? imeZaposlenika(zap.find((z) => z.id === ovj.id)) : "nije određen"} (${ovj.razlog})`);
    await pool.query(SQL.unos, [id, izvorKljuc, sazetak, "Čeka ovjeru", ovj.id || null, racun.datum, racun.dobavljac.oib, racun.broj, JSON.stringify(p)]);
    await podsjetnici();
    res.json({ id, stanje: "novi", trebaPdf: true });
  }));

  app.put("/api/most/ulazni-racuni/:id/pdf", mostAutentikacija, express.raw({ type: "application/pdf", limit: MAX_PDF }), obradi(async (req, res) => {
    if (!ID_OBLIK.test(req.params.id)) throw greska(400, "Neispravan račun.");
    if (!jePdf(req.body)) throw greska(400, "Sadržaj nije PDF.");
    const u = await pool.query(SQL.spremiPdf, [req.params.id, req.body, req.body.length]);
    if (!u.rowCount) throw greska(404, "Račun nije pronađen.");
    res.json({ ok: true });
  }));

  app.get("/api/most/ulazni-racuni/za-z", mostAutentikacija, obradi(async (req, res) => {
    const r = await pool.query(SQL.mostZaZ);
    res.json({
      racuni: r.rows.map((x) => {
        const p = x.podaci || {};
        const dat = datum(p.datum) || zagrebDatum();
        return { id: x.id, verzija: Number(x.ovjera_verzija), naziv: nazivOvjerenog({ ...p, datum: dat }), godina: Number(dat.slice(0, 4)), mjesec: dat.slice(5, 7), nacin: Number(x.z_verzija) > 0 || Number(x.ovjera_verzija) > 1 ? "revizija" : "novi" };
      }),
    });
  }));
  app.get("/api/most/ulazni-racuni/:id/datoteka/:vrsta", mostAutentikacija, obradi(async (req, res) => {
    if (!ID_OBLIK.test(req.params.id)) throw greska(400, "Neispravan račun.");
    const sql = { original: SQL.mostOriginal, pecat: SQL.mostPecat, raspodjela: SQL.mostRaspodjela }[req.params.vrsta];
    if (!sql) throw greska(400, "Nepoznata datoteka.");
    const dat = (await pool.query(sql, [req.params.id])).rows[0]?.datoteka;
    if (!dat) throw greska(404, "Datoteka nije pronađena.");
    res.set({ "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff" });
    res.send(dat);
  }));
  app.post("/api/most/ulazni-racuni/:id/z-rezultat", mostAutentikacija, obradi(async (req, res) => {
    if (!ID_OBLIK.test(req.params.id)) throw greska(400, "Neispravan račun.");
    const b = req.body || {};
    const u = b.status === "spremljeno" || b.status === "postoji"
      ? await pool.query(SQL.mostZGotovo, [req.params.id, Math.max(0, Math.floor(Number(b.verzija) || 0)), tekst(b.putanja, 500)])
      : await pool.query(SQL.mostZGreska, [req.params.id, tekst(b.poruka, 300) || "Nepoznata greška."]);
    if (!u.rowCount) throw greska(404, "Račun nije pronađen.");
    res.json({ ok: true });
  }));

  return { pripremi, smijeTroskove, troskoviZaPodatke: () => sviTroskovi().catch(() => []) };
}

module.exports = {
  registrirajUlazneRacune, ocistiRacun, odrediOvjeravatelja, ocistiRaspodjelu, izracunajDijelove, greskeRaspodjele, raspodjelaIzPravila,
  troskoviRacuna, zeljeniZadaci, uskladiZadatke, ocistiOpciRn, ocistiPravila, nazivOvjerenog, STATUSI,
};
