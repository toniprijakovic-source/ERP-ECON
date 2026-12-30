// Financije → Kto stanje (od 2027-01): slaganje tablice kao Excel knjigovodstva "ECON_Kto stanje" — stvarni promet računa (izvodi) sa
// saldom po danu, stanje "danas" i ispod njega plan novca: otvoreni računi (poslužitelj, backend/kto-izracun.js), ručne stavke plana s
// ponavljanjem, projekcija prihoda iz planiranih isporuka. Čiste funkcije — testovi u ktoStanje.test.js.
//  • Ispravci (kto_postavke "korekcije", ključ stavke): datum = očekivani datum plaćanja; "sporno" = vidi se crveno, ne ulazi u stanje;
//    "iskljuceno" = ne prikazuje se.
//  • Dospjelo, a neplaćeno ulazi u stanje "danas" (Excel ih je ostavljao na starom datumu); vidi se s izvornim datumom.
//  • Projekcija prihoda: neisporučena količina × cijena × (1 − Nachlass) po terminu isporuke projekta → plan isporuka kupaonica → rok
//    projekta (bez datuma: popis ispod tablice, ne ulazi u stanje); − avans razmjerno kao u podlogama; + PDV 25 % za domaće kupce;
//    datum plaćanja = isporuka + rok plaćanja kupca (zadano 30 dana). Isporučeno u zadnjih 60 dana, a nefakturirano: danas + rok plaćanja.
import { imaTermine, sortiraniTermini } from "./terminiIsporuke.js";
import { faktorNachlassa } from "./nachlassNarudzbe.js";
import { stanjeAvansaProjekta } from "./avansi.js";
import { fakturiraSeOtpremnica, fakturiranjeOtpremnice, nadjiStavkuNarudzbe } from "./podlogeZaFakturu.js";
import { jeStranaDrzava } from "./statistikaIsporuka.js";
import { sazetakRacuna, danaIzmedju } from "./bankovniIzvodi.js";

export const KTO_POCETAK = "2027-01-01";
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ms = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
export const dodajDane = (iso, n) => new Date(ms(iso) + n * 864e5).toISOString().slice(0, 10);
const zadnjiDanMjeseca = (g, m) => new Date(Date.UTC(g, m, 0)).getUTCDate(); // m 1–12
// Datum + n mjeseci, isti dan (kraj mjeseca kad dana nema: 31.1. + 1 = 28.2.)
export const dodajMjesece = (iso, n) => {
  const g0 = +iso.slice(0, 4), m0 = +iso.slice(5, 7) - 1 + n, d = +iso.slice(8, 10);
  const g = g0 + Math.floor(m0 / 12), m = ((m0 % 12) + 12) % 12 + 1;
  return `${g}-${String(m).padStart(2, "0")}-${String(Math.min(d, zadnjiDanMjeseca(g, m))).padStart(2, "0")}`;
};
const KORAK = { jednom: 0, mjesecno: 1, tromjesecno: 3, polugodisnje: 6, godisnje: 12 };
export const NAZIV_PONAVLJANJA = { jednom: "Jednom", mjesecno: "Mjesečno", tromjesecno: "Tromjesečno", polugodisnje: "Polugodišnje", godisnje: "Godišnje" };
export const NAZIV_KATEGORIJE = { placa: "Plaće", porez: "Porezi (PDV, dobit)", kredit: "Kredit", leasing: "Leasing", osiguranje: "Osiguranje", prijenos: "Prijenos među računima", dobavljac: "Dobavljač", kupac: "Kupac", ostalo: "Ostalo" };

// Ručne stavke plana → pojave u razdoblju (nakon, doDatuma]. Plaće (kategorija "placa"): mjesec za koji su plaće već u knjizi ulaznih
// (mjeseciPlacaKnjige — mjeseci DATUMA isplate) se preskače, a ponavljanje se preskače i u mjesecu jednokratne stavke plaće.
export function razvijPlan(plan, { racun, nakon, doDatuma, mjeseciPlacaKnjige = new Set() }) {
  const stavke = (plan || []).filter((p) => p.racun === racun);
  const jednokratnePlace = new Set(stavke.filter((p) => p.kategorija === "placa" && (p.ponavljanje || "jednom") === "jednom").map((p) => String(p.datum).slice(0, 7)));
  const out = [];
  stavke.forEach((p) => {
    const korak = KORAK[p.ponavljanje] || 0;
    const kraj = p.doDatuma && p.doDatuma < doDatuma ? p.doDatuma : doDatuma;
    for (let k = 0; k < 600; k++) {
      const datum = korak ? dodajMjesece(p.datum, k * korak) : p.datum;
      if (datum > kraj) break;
      if (!nakon || datum > nakon) {
        const mj = datum.slice(0, 7);
        const preskoci = p.kategorija === "placa" && (mjeseciPlacaKnjige.has(mj) || (korak && jednokratnePlace.has(mj)));
        if (!preskoci) {
          out.push({
            kljuc: `pl|${p.id}|${datum}`, vrsta: "plan", racun, datum, iznos: p.smjer === "priljev" ? r2(p.iznos) : -r2(p.iznos), opis: p.opis, rn: p.rn || "",
            rnBr: "", rnDatum: "", napomena: p.napomena || "", kategorija: p.kategorija, planId: p.id, ponavljanje: p.ponavljanje || "jednom",
          });
        }
      }
      if (!korak) break;
    }
  });
  return out;
}

// Domaći kupac (PDV 25 %): kao u ostatku aplikacije prazna država = Hrvatska, osim kad porezni broj nosi stranu oznaku (DE…).
const domaciKupac = (k) => {
  if (jeStranaDrzava(k?.drzava)) return false;
  const pb = String(k?.oib || "").toUpperCase().replace(/[\s.\-/]/g, "");
  return !(!String(k?.drzava || "").trim() && /^[A-Z]{2}/.test(pb) && !pb.startsWith("HR"));
};
const VLASTITA_TVRTKA = /^econ\s*d\.?\s*o\.?\s*o\.?(?=$|[\s,;(-])/i; // podružnica — "interni" kao na Računima naplata
const ZAVRSENI = ["Završen", "Arhiviran", "Otkazan", "Ponuda"];
const rokPlacanja = (kupac, zadano) => (kupac?.zahlungszielDana !== "" && kupac?.zahlungszielDana != null && Number(kupac.zahlungszielDana) >= 0 ? Number(kupac.zahlungszielDana) : zadano);
const vezeOtpremnice = (o) => (Array.isArray(o?.narudzbaIds) && o.narudzbaIds.length ? o.narudzbaIds : o?.narudzbaId ? [o.narudzbaId] : []);
// Stavke narudžbi projekta za vezu sa stavkom otpremnice: najprije narudžbe na koje otpremnica glasi (isti naziv u dvije narudžbe).
const stavkeZaOtpremnicu = (o, nar) => { const v = vezeOtpremnice(o); return [...nar.filter((n) => v.includes(n.id)), ...nar.filter((n) => !v.includes(n.id))].flatMap((n) => n.stavke || []); };

// Isporučeno po stavci narudžbe projekta — veza stavke otpremnice i narudžbe kao u podlogama za fakturu (nadjiStavkuNarudzbe:
// narudzbaStavkaId, isporuke kupaonica, naziv), da isporučene kupaonice ne uđu u projekciju dvaput.
function isporucenoProjekta(p, narudzbe, otpremnice) {
  const nar = narudzbe.filter((n) => n.projektId === p.id);
  const m = new Map();
  otpremnice.filter((o) => o.projektId === p.id && o.vrsta !== "kooperant").forEach((o) => {
    const sve = stavkeZaOtpremnicu(o, nar);
    (o.stavke || []).forEach((st) => {
      const k = Number(st.kolicina) || 0;
      if (k <= 0) return;
      const n = nadjiStavkuNarudzbe(st, sve, p);
      if (n) m.set(n.id, (m.get(n.id) || 0) + k);
    });
  });
  return m;
}

// Projekcija prihoda iz narudžbi i planiranih isporuka (RBA). Vraća { redovi, bezDatuma, projekti } — projekti: pregled po projektu
// (bez termina isporuke = datum iz roka projekta; za upis termina). Avans (podloga avansa) se odbija RAZMJERNO kao u podlogama
// (avansi.js: stopa po narudžbi × bruto stavke), najviše do preostalog avansa; ostatak avansa na zadnjoj isporuci. Avans iz obračuna
// (A-Konto, Aufmaß) ovdje se ne vidi.
export function projekcijaPrihoda({ projekti = [], narudzbe = [], otpremnice = [], kupci = [], podloge = [], danas, zadaniRokPlacanja = 30 }) {
  const kupacPo = new Map(kupci.map((k) => [k.id, k]));
  const projektPo = new Map(projekti.map((p) => [p.id, p]));
  const redovi = [], bezDatuma = [], pregled = [];
  const avansi = new Map(); // projektId → { preostalo, stope }
  const avansProjekta = (pid) => { if (!avansi.has(pid)) { const a = stanjeAvansaProjekta(podloge, pid); avansi.set(pid, { preostalo: a.preostalo, stope: a.stope }); } return avansi.get(pid); };
  // neto stavke umanjen za razmjerni avans: bruto × stopa (narudžba + "sve narudžbe projekta")
  const netoNakonAvansa = (pid, narudzbaId, bruto, faktor) => {
    const a = avansProjekta(pid);
    const odbitak = Math.min(a.preostalo, bruto * ((a.stope[narudzbaId] || 0) + (a.stope[""] || 0)));
    a.preostalo -= odbitak;
    return bruto * faktor - odbitak;
  };
  // 1) Isporučeno (zadnjih 60 dana), a još nije u podlozi za fakturu
  const od60 = dodajDane(danas, -60);
  otpremnice.filter((o) => fakturiraSeOtpremnica(o) && o.datum >= od60 && o.datum <= danas).forEach((o) => {
    const f = fakturiranjeOtpremnice(o, podloge);
    if (f.gotovo || !f.otvorene.length) return;
    const p = projektPo.get(o.projektId);
    const nar = narudzbe.filter((n) => n.projektId === o.projektId);
    const sve = stavkeZaOtpremnicu(o, nar);
    const uNarudzbi = new Map(nar.flatMap((n) => (n.stavke || []).map((s) => [s.id, n])));
    let iznos = 0;
    f.otvorene.forEach((i) => {
      const st = o.stavke[i];
      const x = st && nadjiStavkuNarudzbe(st, sve, p);
      const n = x && uNarudzbi.get(x.id);
      if (n) iznos += netoNakonAvansa(o.projektId, n.id, (Number(st.kolicina) || 0) * (Number(x.cijena) || 0), faktorNachlassa(n));
    });
    if (iznos < 0.5) return;
    const kupac = kupacPo.get(o.kupacId) || kupacPo.get(p?.kupacId) || null;
    redovi.push({
      kljuc: `pr|otp|${o.id}`, vrsta: "projekcija", racun: "rba", iznos: r2(iznos * (domaciKupac(kupac) ? 1.25 : 1)), opis: `${kupac?.naziv || "Kupac?"} — otpremnica ${o.broj || ""} (nefakturirano)`,
      rn: p?.sifra || "", rnBr: "", rnDatum: "", napomena: "", izvor: "otpremnica", datumIsporuke: o.datum, projektId: o.projektId, kasni: false, pdv: domaciKupac(kupac),
      interni: VLASTITA_TVRTKA.test(String(kupac?.naziv || "").trim()), datum: dodajDane(danas, rokPlacanja(kupac, zadaniRokPlacanja)),
    });
  });
  // 2) Neisporučeno po projektu: termini isporuke → plan kupaonica → rok projekta
  projekti.filter((p) => !ZAVRSENI.includes(p.status) && narudzbe.some((n) => n.projektId === p.id)).forEach((p) => {
    const nar = narudzbe.filter((n) => n.projektId === p.id);
    const kupac = kupacPo.get(p.kupacId) || kupacPo.get(nar[0]?.kupacId) || null;
    const zz = rokPlacanja(kupac, zadaniRokPlacanja);
    const pdv = domaciKupac(kupac) ? 1.25 : 1;
    const interni = VLASTITA_TVRTKA.test(String(kupac?.naziv || "").trim());
    const info = new Map();
    nar.forEach((n) => (n.stavke || []).forEach((s) => info.set(s.id, { cijena: Number(s.cijena) || 0, f: faktorNachlassa(n), narudzbaId: n.id })));
    const isp = isporucenoProjekta(p, narudzbe, otpremnice);
    const preostalo = new Map();
    nar.forEach((n) => (n.stavke || []).forEach((s) => { const o = (Number(s.kolicina) || 0) - Math.min(Number(s.kolicina) || 0, isp.get(s.id) || 0); if (o > 1e-9) preostalo.set(s.id, o); }));
    const stP = new Map([...(p.stavkePod || []), ...(p.stavkeKomplet || [])].map((s) => [s.id, s]));
    const isporuke = Array.isArray(p.isporuke) ? p.isporuke : [];
    // kupaonice zatvorene bez otpremnice (otpremljeno izvan ERP-a, otkazano) ne ulaze u projekciju — prije termina i roka
    isporuke.filter((i) => i.zatvorenoBezOtpremnice && !i.uOtpremniciId).forEach((i) => {
      const nid = stP.get(i.stavkaId)?.izNarudzbeId;
      if (nid && preostalo.has(nid)) preostalo.set(nid, Math.max(0, preostalo.get(nid) - (Number(i.komada) || 1)));
    });
    const dijelovi = []; // { izvor, datum, stavkaId, q }
    const dodaj = (izvor, datum, stavkaId, kol) => {
      const pr = preostalo.get(stavkaId) || 0;
      const q = Math.min(kol, pr);
      if (!info.has(stavkaId) || q <= 1e-9) return;
      preostalo.set(stavkaId, pr - q);
      dijelovi.push({ izvor, datum: datum || "", stavkaId, q });
    };
    if (imaTermine(p)) {
      // isporučeno (ista veza kao gore) pokriva termine kronološki, najraniji prvi
      const slobodno = new Map(isp);
      sortiraniTermini(p.termini).forEach((t) => (t.stavke || []).forEach((x) => {
        const plan = Number(x.komada) || 0;
        if (plan <= 0) return;
        const s = slobodno.get(x.narudzbaStavkaId) || 0, pokriveno = Math.min(plan, s);
        slobodno.set(x.narudzbaStavkaId, s - pokriveno);
        dodaj("termin", t.datum || "", x.narudzbaStavkaId, plan - pokriveno);
      }));
    }
    isporuke.filter((i) => !i.uOtpremniciId && !i.zatvorenoDatum && !i.zatvorenoBezOtpremnice).forEach((i) => {
      const nid = stP.get(i.stavkaId)?.izNarudzbeId;
      if (nid) dodaj("kupaonice", i.datum || "", nid, Number(i.komada) || 1); // i isporučeno bez otpremnice: otpremnica slijedi
    });
    preostalo.forEach((q, id) => { if (q > 1e-9) dijelovi.push({ izvor: "rok", datum: p.rokZavrsetka || "", stavkaId: id, q }); });
    // avans razmjerno, redom po datumu; ostatak avansa umanjuje zadnju isporuku
    dijelovi.sort((a, b) => (a.datum || "9999").localeCompare(b.datum || "9999"));
    const poDatumu = new Map();
    dijelovi.forEach((d) => {
      const inf = info.get(d.stavkaId);
      const k = `${d.izvor}|${d.datum}`;
      poDatumu.set(k, (poDatumu.get(k) || 0) + netoNakonAvansa(p.id, inf.narudzbaId, d.q * inf.cijena, inf.f));
    });
    const stavke = [...poDatumu.entries()].map(([k, iznos]) => { const [izvor, datum] = k.split("|"); return { izvor, datum, iznos }; });
    const a = avansProjekta(p.id);
    for (let i = stavke.length - 1; i >= 0 && a.preostalo > 0.5; i--) { const od = Math.min(a.preostalo, stavke[i].iznos); stavke[i].iznos -= od; a.preostalo -= od; }
    const opis = `${kupac?.naziv || "Kupac?"} — ${p.sifra || ""} ${p.naziv || ""}`.trim();
    let ukupno = 0;
    // isporuke kojima je datum prošao (kasne) spajaju se u jedan redak po izvoru — očekuju se danas
    const kasne = new Map();
    stavke.filter((s) => s.iznos > 0.5).forEach((s) => {
      const iznos = r2(s.iznos * pdv);
      ukupno += iznos;
      const kasni = !!(s.datum && s.datum < danas);
      const red = { kljuc: `pr|${p.id}|${s.izvor}|${kasni ? "kasni" : s.datum}`, vrsta: "projekcija", racun: "rba", iznos, opis, rn: p.sifra || "", rnBr: "", rnDatum: "", napomena: "", izvor: s.izvor, datumIsporuke: s.datum, projektId: p.id, kasni, pdv: pdv > 1, interni };
      if (!s.datum) { bezDatuma.push({ ...red, datum: "" }); return; }
      if (kasni) {
        const k = kasne.get(red.kljuc);
        if (k) { k.iznos = r2(k.iznos + iznos); if (s.datum < k.datumIsporuke) k.datumIsporuke = s.datum; return; }
        const novi = { ...red, datum: dodajDane(danas, zz) };
        kasne.set(red.kljuc, novi);
        redovi.push(novi);
        return;
      }
      redovi.push({ ...red, datum: dodajDane(s.datum, zz) });
    });
    if (ukupno > 0) pregled.push({ id: p.id, sifra: p.sifra || "", naziv: p.naziv || "", kupac: kupac?.naziv || "", termina: (p.termini || []).length, kupaonice: isporuke.length > 0, rok: p.rokZavrsetka || "", iznos: r2(ukupno), poRoku: stavke.some((s) => s.izvor === "rok" && s.iznos > 0.5), interni });
  });
  return { redovi, bezDatuma, projekti: pregled.sort((a, b) => b.iznos - a.iznos) };
}

// Stvarni promet: donos + stavke izvoda, saldo nakon svakog dana.
export function stvarniPromet(racunStanje) {
  const redovi = [];
  let saldo = r2(racunStanje?.donos?.iznos);
  redovi.push({ tip: "donos", datum: racunStanje?.donos?.datum || "", iznos: saldo, opis: `Donos (stanje izvoda${racunStanje?.donos?.izvod ? ` br. ${racunStanje.donos.izvod}` : ""})` });
  const st = racunStanje?.stavke || [];
  st.forEach((s, i) => {
    saldo = r2(saldo + s.iznos);
    redovi.push({ tip: "stavka", ...s, opis: s.partner || s.opis, svrha: s.opis });
    if (i === st.length - 1 || st[i + 1].datum !== s.datum) redovi.push({ tip: "saldo", datum: s.datum, saldo });
  });
  return { redovi, stanje: saldo };
}

// Plan novca od stanja "danas". stavke = otvoreno (poslužitelj) + razvijeni plan + projekcija, svi za jedan račun.
// staro: ulazni račun s dospijećem prije prvog izvoda RBA (poslužitelj) ili dospio prije više od staroDana — plaćanje se na izvodu nije
// prepoznalo, a u knjizi nije upisano, pa je vjerojatno plaćeno; ne ulazi u stanje dok se ne uključi (ili dobije ispravak datuma).
export function slozenPlan({ stavke, korekcije = {}, stanje, danas, doDatuma, ukljuciStaro = false, staroDana = 60 }) {
  const granicaStaro = dodajDane(danas, -staroDana);
  let iskljuceno = 0;
  const staro = { n: 0, iznos: 0 };
  const redovi = [];
  (stavke || []).forEach((s) => {
    const k = korekcije[s.kljuc] || null;
    if (k?.status === "iskljuceno") { iskljuceno++; return; }
    const jeStaro = !k?.datum && (s.staro || (s.vrsta === "ulazni" && s.datum && s.datum < granicaStaro));
    if (jeStaro && !ukljuciStaro) { staro.n++; staro.iznos = r2(staro.iznos + s.iznos); return; }
    const datum = k?.datum || s.datum || danas;
    const dospjelo = datum < danas;
    const efektivno = dospjelo ? danas : datum;
    if (efektivno > doDatuma) return;
    redovi.push({ ...s, izvorniDatum: s.datum, datum, efektivno, dospjelo, sporno: k?.status === "sporno", ispravljeno: !!k?.datum, korekcija: k });
  });
  const red = { izlazni: 0, ulazni: 1, placa: 2, plan: 3, projekcija: 4 };
  redovi.sort((a, b) => a.efektivno.localeCompare(b.efektivno) || (a.dospjelo === b.dospjelo ? 0 : a.dospjelo ? -1 : 1) || (red[a.vrsta] ?? 9) - (red[b.vrsta] ?? 9) || (b.iznos - a.iznos));
  let saldo = r2(stanje);
  const s0 = saldo;
  let najnize = { saldo, datum: danas };
  const mjeseci = new Map();
  const out = [];
  const dosp = { priljevi: 0, odljevi: 0 };
  redovi.forEach((r, i) => {
    if (!r.sporno) saldo = r2(saldo + r.iznos);
    if (r.dospjelo && !r.sporno) { if (r.iznos > 0) dosp.priljevi = r2(dosp.priljevi + r.iznos); else dosp.odljevi = r2(dosp.odljevi + r.iznos); }
    out.push({ tip: "plan", ...r });
    const mj = r.efektivno.slice(0, 7);
    const m = mjeseci.get(mj) || { mjesec: mj, priljevi: 0, odljevi: 0, projekcija: 0, kraj: 0, najnize: Infinity };
    if (!r.sporno) { if (r.iznos > 0) m.priljevi = r2(m.priljevi + r.iznos); else m.odljevi = r2(m.odljevi + r.iznos); if (r.vrsta === "projekcija") m.projekcija = r2(m.projekcija + r.iznos); }
    m.kraj = saldo; m.najnize = Math.min(m.najnize, saldo);
    mjeseci.set(mj, m);
    if (i === redovi.length - 1 || redovi[i + 1].efektivno !== r.efektivno) {
      out.push({ tip: "saldo", datum: r.efektivno, saldo });
      if (saldo < najnize.saldo) najnize = { saldo, datum: r.efektivno };
    }
  });
  return { redovi: out, pocetno: s0, kraj: saldo, najnize, dospjelo: dosp, iskljuceno, staro, mjeseci: [...mjeseci.values()].map((m) => ({ ...m, najnize: m.najnize === Infinity ? m.kraj : m.najnize })) };
}

// Zadana uključenja kartice Kto stanje (i pločica Novca na kartici Start).
export const ZADANO_UKLJUCI = { plan: true, projekcija: true, interni: false, staro: false, odobrenja: true };

// Cijeli izračun jednog računa za Kto stanje: stvarni promet + plan do doDatuma. podaci = odgovor /api/kto/stanje;
// projekcija = projekcijaPrihoda(...) (samo RBA). Vraća { stvarno, plan, iskljucene } ili null.
export function izracunKto({ podaci, racun, projekcija, ukljuci = ZADANO_UKLJUCI, danas, doDatuma }) {
  const racunStanje = podaci?.racuni?.find((r) => r.kljuc === racun);
  if (!podaci || !racunStanje) return null;
  const stvarno = stvarniPromet(racunStanje);
  const nakon = racunStanje.zadnji?.datum || "";
  const otvoreno = (podaci.otvoreno || []).filter((s) => s.racun === racun && (ukljuci.interni || !s.interni) && (ukljuci.odobrenja || !s.odobrenje));
  // plaće iz knjige ulaznih isplaćuju se s RBA — samo tamo zamjenjuju planiranu plaću istog mjeseca
  const mjeseciPlacaKnjige = new Set();
  if (racun === "rba") {
    (podaci.otvoreno || []).filter((s) => s.vrsta === "placa" && s.racun === "rba").forEach((s) => mjeseciPlacaKnjige.add(s.datum.slice(0, 7)));
    (podaci.place || []).forEach((p) => { if (p.datum) mjeseciPlacaKnjige.add(p.datum.slice(0, 7)); });
  }
  const plan = ukljuci.plan ? razvijPlan(podaci.plan, { racun, nakon, doDatuma, mjeseciPlacaKnjige }) : [];
  const proj = ukljuci.projekcija && racun === "rba" ? (projekcija?.redovi || []).filter((r) => ukljuci.interni || !r.interni) : [];
  const sveStavke = [...otvoreno, ...plan, ...proj];
  const p = slozenPlan({ stavke: sveStavke, korekcije: podaci.korekcije || {}, stanje: stvarno.stanje, danas, doDatuma, ukljuciStaro: ukljuci.staro });
  const iskljucene = sveStavke.filter((s) => podaci.korekcije?.[s.kljuc]?.status === "iskljuceno");
  return { stvarno, plan: p, iskljucene };
}

// Vrh Kto stanja: po računu stanje (stvarni promet s izvoda), zadnji izvod, upozorenja kao na kartici Banka (podaci.banka: stanja izvoda
// i most) i razlika prema završnom stanju zadnjeg izvoda (≠ 0 kad izvod nedostaje ili se ne slaže). sada: za testove.
export function stanjeBanke({ podaci, danas, sada }) {
  if (!podaci) return null;
  const racuni = (podaci.racuni || []).map((r) => {
    const b = podaci.banka?.[r.kljuc];
    // zadnji izvod je izvan prozora kartice Banka (400 dana): sažetak iz njega, da kartica ne kaže "nema izvoda" uz datum zadnjeg izvoda
    const zadnjiKaoIzvod = r.zadnji ? [{ datumDo: r.zadnji.datum, broj: r.zadnji.broj, zavrsno: r.zadnji.zavrsno, uskladjeno: r.zadnji.uskladjeno }] : [];
    const s = b ? sazetakRacuna({ izvodi: b.izvodi?.length ? b.izvodi : zadnjiKaoIzvod, most: b.most || null }, danas, sada) : null;
    const stanje = stvarniPromet(r).stanje;
    const izvod = r.zadnji?.zavrsno;
    // stariji odgovor poslužitelja (bez "banka"): barem upozorenje da se zadnji izvod ne slaže
    const upozorenja = s ? s.upozorenja : r.zadnji?.uskladjeno === false ? ["Zadnji izvod se ne slaže (početno + stavke ≠ završno)."] : [];
    return {
      kljuc: r.kljuc, naziv: r.naziv, stanje, zadnji: r.zadnji || null, danaOdZadnjeg: s ? s.danaOdZadnjeg : r.zadnji ? danaIzmedju(r.zadnji.datum, danas) : null, upozorenja,
      razlika: izvod == null ? 0 : r2(stanje - izvod), donosIzracunat: !!r.donos?.izracunato,
    };
  });
  return { racuni, ukupno: r2(racuni.reduce((a, r) => a + r.stanje, 0)) };
}

// Sažetak Novca za karticu Start: po računu stanje (zadnji izvod) i najniže stanje u idućih "dana" dana; kupci i dobavljači iz
// otvorenih računa (s PDV-om, kao Kto stanje: bez internih, starih i isključenih; sporno se ne broji).
export function sazetakNovca({ podaci, projekcija, danas, dana = 90 }) {
  if (!podaci) return null;
  const doDatuma = dodajDane(danas, dana);
  const racuni = (podaci.racuni || []).map((r) => {
    const iz = izracunKto({ podaci, racun: r.kljuc, projekcija, danas, doDatuma });
    return { kljuc: r.kljuc, naziv: r.naziv, stanje: iz?.stvarno.stanje ?? 0, datumIzvoda: r.zadnji?.datum || "", najnize: iz?.plan.najnize || { saldo: 0, datum: danas }, uskladjeno: r.zadnji?.uskladjeno !== false };
  });
  const k = podaci.korekcije || {};
  const vrijedi = (s) => !s.interni && !s.staro && k[s.kljuc]?.status !== "iskljuceno" && k[s.kljuc]?.status !== "sporno";
  const datumOf = (s) => k[s.kljuc]?.datum || s.datum || "";
  const kupci = (podaci.otvoreno || []).filter((s) => s.vrsta === "izlazni" && s.iznos > 0 && vrijedi(s) && datumOf(s) < danas);
  const granicaStaro = dodajDane(danas, -60);
  const dob = (podaci.otvoreno || []).filter((s) => s.vrsta === "ulazni" && vrijedi(s) && !(!k[s.kljuc]?.datum && s.datum && s.datum < granicaStaro));
  const tjedan = dodajDane(danas, 7);
  const zbroj = (l) => r2(l.reduce((a, s) => a + Math.abs(s.iznos), 0));
  return {
    racuni, ukupno: r2(racuni.reduce((a, r) => a + r.stanje, 0)),
    // isto kao kartica Kupci – potraživanja (poslužitelj, neto po kupcu); bez toga (stariji odgovor) iz otvorenih računa
    kupciDospjelo: podaci.kupciDospjelo ? r2(podaci.kupciDospjelo.iznos) : zbroj(kupci), kupacaDospjelo: podaci.kupciDospjelo ? podaci.kupciDospjelo.kupaca : new Set(kupci.map((s) => s.opis)).size,
    dobavljaciDospjelo: zbroj(dob.filter((s) => datumOf(s) < danas)), dobavljaciTjedan: zbroj(dob.filter((s) => datumOf(s) >= danas && datumOf(s) < tjedan)),
  };
}

// ---------- Izvoz u Excel (isti stupci i boje kao "ECON_Kto stanje") ----------
const ROZA = "F797E9", CRVENA = "FF0000", ZELENA = "00A050", SVIJETLOPLAVA = "BDD7EE", PLAVA = "00B0F0";
export function redoviZaExcel({ naziv, iban, stvarno, plan, bezDatuma = [], godina }) {
  const c = (v, t, s) => (v === undefined || v === null || v === "" ? (s ? { v: "", t: "s", s } : null) : { v, t, s });
  const R = [];
  R.push([c("Račun:", "s", { bold: true }), c(naziv, "s", { bold: true }), null, null, null, c(iban || "", "s")]);
  R.push([]);
  R.push([c(`Kto ${naziv}`, "s"), c("ECON", "s"), null, null, null, c(godina ? `Godina ${godina}` : "", "s")]);
  R.push([]);
  R.push(["Datum", "Izvod br.", "Duguje (€)", "Potražuje (€)", "Kto", "Opis", "Rn.-br.:", "Rn.-Datum", "RN", "Kto", "Napomena"].map((h) => c(h, "s", { bold: true, rub: true })));
  const novac = (v, s = {}) => c(v ? r2(v) : 0, "n", { format: "novac", ...s });
  const datum = (v, s = {}) => (v ? c(v, "d", { format: "datum", ...s }) : null);
  (stvarno || []).forEach((r) => {
    if (r.tip === "donos") R.push([datum(r.datum, { ispuna: SVIJETLOPLAVA }), null, novac(Math.max(0, r.iznos), { ispuna: SVIJETLOPLAVA }), novac(Math.max(0, -r.iznos), { ispuna: SVIJETLOPLAVA }), null, c(r.opis, "s")]);
    else if (r.tip === "saldo") R.push([null, null, null, null, null, novac(r.saldo, { bold: true, ...(r.plava ? { ispuna: PLAVA } : {}) })]);
    else R.push([datum(r.datum), c(r.izvod, "s"), novac(r.duguje ?? Math.max(0, r.iznos)), novac(r.potrazuje ?? Math.max(0, -r.iznos)), null, c(r.opis, "s"), c(r.rnBr, "s"), datum(r.rnDatum), c(r.rn, "s"), null, c(r.napomena || r.svrha || "", "s")]);
  });
  (plan || []).forEach((r) => {
    if (r.tip === "saldo") { R.push([null, null, null, null, null, novac(r.saldo, { bold: true })]); return; }
    const boja = r.sporno ? CRVENA : r.vrsta === "projekcija" ? ZELENA : r.iznos > 0 ? ROZA : undefined;
    const s = { boja, italic: r.vrsta === "projekcija" };
    const nap = [r.dospjelo ? `dospjelo ${r.izvorniDatum}` : "", r.vrsta === "projekcija" ? `projekcija (${r.izvor}${r.datumIsporuke ? `, isporuka ${r.datumIsporuke}` : ""})` : "", r.sporno ? "sporno" : "", r.korekcija?.napomena || r.napomena || ""].filter(Boolean).join("; ");
    R.push([datum(r.efektivno, s), c(r.vrsta === "plan" ? "plan" : "", "s", s), novac(Math.max(0, r.iznos), s), novac(Math.max(0, -r.iznos), s), null, c(r.opis, "s", s), c(r.rnBr, "s", s), datum(r.rnDatum, s), c(r.rn, "s", s), null, c(nap, "s", s)]);
  });
  if (bezDatuma.length) {
    R.push([]);
    R.push([null, null, null, null, null, c("Projekcija bez datuma (nije u stanju)", "s", { bold: true })]);
    bezDatuma.forEach((r) => R.push([null, null, novac(r.iznos, { boja: ZELENA, italic: true }), null, null, c(r.opis, "s", { boja: ZELENA, italic: true }), null, null, c(r.rn, "s")]));
  }
  return { redovi: R, stupci: [11, 9, 13, 13, 6, 34, 18, 11, 10, 6, 34], zamrzni: 5 };
}
