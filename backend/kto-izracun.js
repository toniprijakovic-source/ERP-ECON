// Kto stanje (Financije, od 2027-01) — čisti izračun bez baze, testovi u test/kto-stanje.test.js.
//  • Stvarni promet po računu (RBA, Deutsche Bank) = stavke bankovnih izvoda od početka (KTO_POCETAK); donos = stanje izvoda na taj dan.
//  • Plan (ispod stanja "danas"): otvoreni izlazni računi (naplata) i ulazni računi (knjiga ulaznih; rate = retci istog računa s
//    različitim datumom) po dospijeću, plaće iz knjige ulaznih (mjesec obračuna) i prijedlozi ponavljajućih troškova iz izvoda.
//  • Ručno planirane stavke, ispravci datuma i projekcija prihoda iz isporuka slažu se u pregledniku (frontend ktoStanje.js).
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const norm = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const VRSTE_TVRTKE = new Set(["DOO", "D", "O", "GMBH", "CO", "KG", "AG", "DD", "J", "SE", "UND", "BAU", "THE", "ZA"]);
const rijeci = (t) => norm(t).split(" ").filter((w) => w.length > 1 && !VRSTE_TVRTKE.has(w));
const slicno = (a, b) => { const x = rijeci(a), y = new Set(rijeci(b)); return x.length > 0 && x.filter((w) => y.has(w)).length >= Math.min(2, x.length); };
const dodajDane = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const prviSljedecegMjeseca = (iso) => { const [g, m] = iso.split("-").map(Number); return m === 12 ? `${g + 1}-01-01` : `${g}-${String(m + 1).padStart(2, "0")}-01`; };

const KTO_POCETAK = "2027-01-01";

const poRedu = (a, b) => (a.podaci?.datumDo || "").localeCompare(b.podaci?.datumDo || "") || (Number(a.podaci?.broj) || 0) - (Number(b.podaci?.broj) || 0);
const stavkaIzvoda = (s, iz) => ({
  datum: s.datum || iz.datumDo || "", iznos: r2(s.iznos), partner: s.partner || "", opis: s.opis || "", svrha: s.svrha || "", ref: s.ref || "",
  vrsta: s.vrsta || "", izvod: String(iz.broj ?? ""),
});

// Početno stanje izvoda: zapisano; inače završno prethodnog izvoda; inače završno − stavke izvoda (izvodi.js traži samo završno).
function pocetnoIzvoda(p, prethodni) {
  if (p.pocetno != null && Number.isFinite(Number(p.pocetno))) return { iznos: Number(p.pocetno), izracunato: false };
  // završno − stavke istog izvoda slaže se s bankom i kad prethodni izvod još nije uvezen
  if (p.zavrsno != null && Number.isFinite(Number(p.zavrsno))) return { iznos: r2(Number(p.zavrsno) - (p.stavke || []).reduce((a, x) => a + (Number(x.iznos) || 0), 0)), izracunato: true };
  return { iznos: Number(prethodni?.zavrsno) || 0, izracunato: true };
}
// Donos na dan "od" iz izvoda koji su sortirani: prvi izvod koji završava na/poslije "od" — njegovo početno + njegove stavke prije "od".
function donosNaDan(lista, od) {
  const i = lista.findIndex((x) => (x.podaci.datumDo || "") >= od);
  if (i < 0) return null;
  const prvi = lista[i].podaci;
  const p0 = pocetnoIzvoda(prvi, lista[i - 1]?.podaci);
  const prije = (prvi.stavke || []).map((s) => stavkaIzvoda(s, prvi)).filter((s) => s.datum < od).reduce((a, s) => a + s.iznos, 0);
  return { datum: od, iznos: r2(p0.iznos + prije), izvod: String(prvi.broj ?? ""), izracunato: p0.izracunato };
}

// izvodi = [{ racun, podaci }] jednog računa. Vraća donos na dan "od", stavke od "od" i zadnji izvod.
function stanjeRacuna(izvodi, od = KTO_POCETAK) {
  const lista = [...(izvodi || [])].filter((x) => x?.podaci).sort(poRedu);
  const zadnji = lista[lista.length - 1]?.podaci || null;
  const poslije = lista.filter((x) => (x.podaci.datumDo || "") >= od);
  const stavke = poslije.flatMap((x) => (x.podaci.stavke || []).map((s) => stavkaIzvoda(s, x.podaci)));
  let donos;
  // početno stanje prvog izvoda od "od" + stavke istog izvoda s datumom prije "od" (izvod preko granice)
  if (poslije.length) donos = donosNaDan(lista, od);
  else if (zadnji) donos = { datum: zadnji.datumDo || "", iznos: r2(zadnji.zavrsno), izvod: String(zadnji.broj ?? "") };
  else donos = { datum: od, iznos: 0, izvod: "" };
  const stvarne = stavke.filter((s) => s.datum >= od).sort((a, b) => a.datum.localeCompare(b.datum));
  return {
    donos, stavke: stvarne,
    zadnji: zadnji ? { datum: zadnji.datumDo || "", zavrsno: r2(zadnji.zavrsno), broj: String(zadnji.broj ?? ""), uskladjeno: zadnji.uskladjeno !== false } : null,
    iban: lista.map((x) => x.podaci.iban).filter(Boolean).pop() || "",
  };
}

// Stavke izvoda jedne godine (povijest računa bez Excel-a, npr. Deutsche Bank): izvodi koji zahvaćaju godinu (i izvod preko 1.1.),
// donos = stanje na 1.1. kao u stanjeRacuna.
function godinaIzIzvoda(izvodi, godina) {
  const od = `${godina}-01-01`, kraj = `${godina}-12-31`;
  const sve = [...(izvodi || [])].filter((x) => x?.podaci).sort(poRedu);
  const lista = sve.filter((x) => (x.podaci.datumOd || x.podaci.datumDo || "") <= kraj && (x.podaci.datumDo || "") >= od);
  if (!lista.length) return null;
  const stavke = lista.flatMap((x) => (x.podaci.stavke || []).map((s) => stavkaIzvoda(s, x.podaci))).filter((s) => s.datum >= od && s.datum <= kraj);
  return { donos: donosNaDan(sve, od), stavke: stavke.sort((a, b) => a.datum.localeCompare(b.datum)) };
}

// Uz stavke izvoda upiše broj računa, datum računa i RN kad ih je izračun naplate / ulaznih spojio s tom uplatom ili isplatom.
function oznaciRacune(stavke, racun, naplata, ulazni) {
  const mapa = new Map();
  const dodaj = (k, x) => (mapa.get(k) || mapa.set(k, []).get(k)).push(x);
  (naplata?.racuni || []).forEach((r) => (r.uplate || []).forEach((u) => dodaj(`${u.racun}|${u.datum}|+`, { iznos: r2(u.iznos), broj: r.broj, datum: r.datum, rn: r.rn || "" })));
  (ulazni?.racuni || []).forEach((r) => (r.isplate || []).forEach((p) => dodaj(`rba|${p.datum}|-`, { iznos: r2(p.iznos), broj: r.broj, datum: r.datumRacuna, rn: r.rn || "" })));
  return (stavke || []).map((s) => {
    const kand = (mapa.get(`${racun}|${s.datum}|${s.iznos > 0 ? "+" : "-"}`) || []).filter((x) => !x.iskoristen);
    const iznos = Math.abs(s.iznos);
    let odabrani = kand.filter((x) => Math.abs(x.iznos - iznos) < 0.01).slice(0, 1);
    if (!odabrani.length && kand.length > 1 && Math.abs(kand.reduce((a, x) => a + x.iznos, 0) - iznos) < 1) odabrani = kand;
    if (!odabrani.length) return s;
    odabrani.forEach((x) => { x.iskoristen = true; });
    return { ...s, rnBr: odabrani.map((x) => x.broj).join(", "), rnDatum: odabrani[0].datum || "", rn: [...new Set(odabrani.map((x) => x.rn).filter(Boolean))].join(", ") };
  });
}

// Otvoreni izlazni računi → očekivani priljevi (RBA) po dospijeću. Odobrenja i preplate kupaca (negativno otvoreno) umanjuju priljeve
// kao u neto stanju kupca na Računima naplata — prebijaju se s najstarijim otvorenim računom istog kupca (na njegov datum dospijeća;
// bez otvorenog računa: datum odobrenja). Označeni "odobrenje", u pregledniku se mogu isključiti.
function planIzlaznih(naplata) {
  const prviOtvoreni = new Map();
  (naplata?.racuni || []).filter((r) => r.otvoreno > 0.99).forEach((r) => {
    const d = r.dospijece || r.datum || "";
    if (d && (!prviOtvoreni.has(r.kupac) || d < prviOtvoreni.get(r.kupac))) prviOtvoreni.set(r.kupac, d);
  });
  return (naplata?.racuni || []).filter((r) => Math.abs(r.otvoreno) > 0.99).map((r) => ({
    kljuc: `iz|${r.broj}|${r.godina}`, vrsta: "izlazni", racun: "rba", datum: r.otvoreno > 0 ? r.dospijece || r.datum || "" : prviOtvoreni.get(r.kupac) || r.datum || r.dospijece || "", iznos: r2(r.otvoreno),
    opis: r.kupac || "", rnBr: r.broj, rnDatum: r.datum || "", rn: r.rn || "", interni: !!r.interni, trziste: r.trziste || "",
    napomena: r.otvoreno < 0 ? `${r.storno ? "odobrenje" : "preplata"}${r.napomena ? ` · ${r.napomena}` : ""}` : r.napomena || "", odobrenje: r.otvoreno < 0,
  }));
}

// Otvoreni ulazni računi → odljevi (RBA). Račun s ratama (retci s različitim datumom) daje redak po rati; plaćeno se pripisuje
// najstarijim ratama. Račun s negativnim dijelom (odobrenje u istom broju) ostaje jedan redak.
// Rate s dospijećem prije prvog izvoda RBA smatraju se podmirenima izvan izvoda: isplate s izvoda pokrivaju najprije kasnije rate;
// neplaćeni ostatak starih rata je jedan redak "staro".
function planUlaznih(ulazni) {
  const out = [];
  const pocetak = ulazni?.pocetakIzvoda || "";
  (ulazni?.racuni || []).filter((r) => r.otvoreno > 0.99).forEach((r) => {
    // staro = dospijeće prije prvog XML izvoda RBA: plaćanje se ne vidi na izvodu, pa je vjerojatno plaćeno, a u knjizi nije upisano
    const osnova = { vrsta: "ulazni", racun: "rba", opis: r.dobavljac || "", rnBr: r.broj, rnDatum: r.datumRacuna || "", rn: r.rn || "", napomena: r.napomena || "", staro: !!r.prijeIzvoda };
    const kljuc0 = `ul|${norm(r.dobavljac)}|${r.broj}|${r.datumRacuna || ""}`;
    const dijelovi = (r.dijelovi || []).filter((d) => d.iznos);
    if (dijelovi.length < 2 || dijelovi.some((d) => d.iznos < 0)) { out.push({ ...osnova, kljuc: kljuc0, datum: r.dospijece || r.datumRacuna || "", iznos: -r2(r.otvoreno) }); return; }
    // isplate s izvoda (po datumu) → rata s istim dospijećem (±5 dana), inače najstarija dospjela do dana isplate, inače najstarija;
    // rate prije prvog izvoda koje nijedna isplata ne pokrije smatraju se podmirenima izvan izvoda ("staro")
    const jeStara = (d) => !!(pocetak && d.dospijece && d.dospijece < pocetak);
    const rate = [...dijelovi].sort((a, b) => (a.dospijece || "").localeCompare(b.dospijece || "")).map((d) => ({ ...d, ost: d.iznos }));
    const dana = (a, b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 864e5;
    let ostatakIsplata = r2(r.iznos - r.otvoreno);
    [...(r.isplate || [])].sort((a, b) => (a.datum || "").localeCompare(b.datum || "")).forEach((p) => {
      let x = Math.min(r2(p.iznos), ostatakIsplata);
      ostatakIsplata = r2(ostatakIsplata - x);
      const red = [...rate.filter((d) => d.ost > 0.005 && d.dospijece && p.datum && dana(d.dospijece, p.datum) <= 5 && d.ost <= x + 1),
        ...rate.filter((d) => d.ost > 0.005 && (!d.dospijece || d.dospijece <= p.datum)), ...rate.filter((d) => d.ost > 0.005)];
      for (const d of red) { if (x <= 0.005) break; const t = Math.min(x, d.ost); d.ost = r2(d.ost - t); x = r2(x - t); }
    });
    let ostatakStarih = 0;
    rate.forEach((d) => {
      if (d.ost <= 0.99) return;
      if (jeStara(d)) { ostatakStarih = r2(ostatakStarih + d.ost); return; }
      out.push({ ...osnova, staro: false, kljuc: `${kljuc0}|${d.dospijece || ""}`, datum: d.dospijece || r.dospijece || "", iznos: -r2(d.ost), rata: true });
    });
    if (ostatakStarih > 0.99) out.push({ ...osnova, staro: true, kljuc: `${kljuc0}|staro`, datum: r.dospijece || r.datumRacuna || "", iznos: -ostatakStarih, rata: true });
  });
  return out;
}

// Plaće iz knjige ulaznih (mjesec obračuna) s datumom nakon zadnjeg izvoda RBA → odljev.
function planPlaca(place, nakon) {
  return (place || []).filter((p) => p.datum && (!nakon || p.datum > nakon)).map((p) => ({
    kljuc: `placa|${p.mjesec}`, vrsta: "placa", racun: "rba", datum: p.datum, iznos: -r2(p.iznos),
    opis: `Plaće ${p.mjesec.slice(5)}/${p.mjesec.slice(0, 4)} (knjiga ulaznih)`, rnBr: "", rnDatum: "", rn: "", napomena: "",
  }));
}

// ---------- Prijedlozi ponavljajućih stavki iz izvoda ----------
const PRORACUN = /prora[cč]un|porez|hzzo|zdravstven|dopr|mirov|kovanica|finanzamt/i;
const placaRef = (s) => /HR68\s*8\d{3}|HR68\s*18\d{2}|HR68\s*19\d{2}|HR68\s*5118|doprinos|porez na dohodak/i.test(`${s.ref} ${s.opis}`);
function grupaStavke(s, racun) {
  const tekst = `${s.ref || ""} ${s.opis || ""}`;
  if (s.vrsta === "prijenos") return { kljuc: `${racun}|prijenos|${s.iznos > 0 ? "+" : "-"}`, opis: s.iznos > 0 ? "Prijenos s drugog računa Econa" : "Prijenos na drugi račun Econa", kategorija: "prijenos", min: 3 };
  if (s.iznos > 0) return null; // priljevi kupaca: računi i projekcija prihoda
  if (s.vrsta === "placa" || s.vrsta === "radnici") return racun === "rba" ? null : { kljuc: `${racun}|place`, opis: "Plaće i isplate radnicima", kategorija: "placa", min: 3 };
  if (/HR68\s*1201|\bpdv\b/i.test(tekst) && /prora/i.test(s.partner)) return { kljuc: `${racun}|pdv`, opis: "PDV", kategorija: "porez", min: 2 };
  if (/HR68\s*1651|HR68\s*1406|porez na dobit/i.test(tekst)) return { kljuc: `${racun}|porez-dobit`, opis: "Predujam poreza na dobit", kategorija: "porez", min: 2 };
  if (racun === "rba" && (PRORACUN.test(s.partner) || placaRef(s))) return null; // davanja iz plaće — u plaćama iz knjige
  const r = rijeci(s.partner).slice(0, 3).join(" ");
  if (!r) return null;
  return { kljuc: `${racun}|p|${r}`, opis: s.partner, kategorija: /leasing/i.test(s.partner) ? "leasing" : /hbor|kredit|banka|bank/i.test(s.partner) ? "kredit" : /osigur|versicher/i.test(s.partner) ? "osiguranje" : "ostalo", min: 3, partner: s.partner };
}

// stavkePoRacunu = { rba: [stavke izvoda], db: [...] }; place = plaće iz knjige; ulazni = izračun ulaznih; plan = ručne stavke (podaci).
function prijedlozi({ stavkePoRacunu = {}, place = [], ulazni = null, plan = [], danas }) {
  const mj0 = danas.slice(0, 7);
  const [g, m] = mj0.split("-").map(Number);
  const mjeseci = [1, 2, 3, 4].map((k) => { const d = new Date(Date.UTC(g, m - 1 - k, 1)); return d.toISOString().slice(0, 7); });
  const uPlanu = new Set((plan || []).map((p) => p.izvorKljuc).filter(Boolean));
  // ručna stavka istog partnera (npr. HBOR rate uvezene iz Excela) = već u planu
  const uPlanuPoImenu = (partner, racun) => !!partner && (plan || []).some((p) => p.racun === racun && slicno(partner, p.opis));
  const out = [];
  Object.entries(stavkePoRacunu).forEach(([racun, stavke]) => {
    const grupe = new Map();
    (stavke || []).filter((s) => mjeseci.includes(String(s.datum).slice(0, 7))).forEach((s) => {
      const gr = grupaStavke(s, racun);
      if (!gr) return;
      const o = grupe.get(gr.kljuc) || { ...gr, racun, poMjesecu: {}, dani: [] };
      const mj = s.datum.slice(0, 7);
      o.poMjesecu[mj] = r2((o.poMjesecu[mj] || 0) + s.iznos);
      o.dani.push(Number(s.datum.slice(8, 10)));
      grupe.set(gr.kljuc, o);
    });
    grupe.forEach((o) => {
      const prisutni = Object.keys(o.poMjesecu);
      if (prisutni.length < o.min) return;
      const prosjek = r2(Object.values(o.poMjesecu).reduce((a, x) => a + x, 0) / prisutni.length);
      if (Math.abs(prosjek) < 50) return;
      const dani = [...o.dani].sort((a, b) => a - b);
      const dan = Math.min(28, dani[Math.floor(dani.length / 2)] || 15);
      let od = prviSljedecegMjeseca(danas);
      let napomena = `Prosjek ${prisutni.length} od zadnja 4 mjeseca (izvodi).`;
      if (o.partner && ulazni) {
        const otvoreni = (ulazni.racuni || []).filter((r) => slicno(r.dobavljac, o.partner));
        if (otvoreni.length) {
          const zadnjeDosp = otvoreni.filter((r) => r.otvoreno > 0.99).map((r) => r.dospijece).filter(Boolean).sort().pop();
          if (zadnjeDosp && zadnjeDosp >= od) od = prviSljedecegMjeseca(zadnjeDosp);
          napomena += " Dobavljač je u knjizi ulaznih — ponavljanje počinje nakon zadnjeg otvorenog računa.";
        }
      }
      out.push({ kljuc: o.kljuc, racun, opis: o.opis, kategorija: o.kategorija, iznos: Math.abs(prosjek), smjer: prosjek > 0 ? "priljev" : "odljev", dan, od, mjeseci: prisutni.sort(), napomena, vecUPlanu: uPlanu.has(o.kljuc) || uPlanuPoImenu(o.partner, racun) });
    });
  });
  // Plaće (RBA): prosjek zadnja 3 mjeseca obračuna iz knjige ulaznih (plaća + porezi + doprinosi)
  const zadnje = [...(place || [])].sort((a, b) => a.mjesec.localeCompare(b.mjesec)).slice(-3);
  if (zadnje.length) {
    const dani = zadnje.map((p) => Number(String(p.datum).slice(8, 10))).filter(Boolean).sort((a, b) => a - b);
    const posljednji = zadnje[zadnje.length - 1];
    // prvi mjesec isplate bez obračuna u knjizi: mjesec obračuna + 2 (obračun 11/2026 → isplata 12/2026 → sljedeća 1/2027)
    const [pg, pm] = posljednji.mjesec.split("-").map(Number);
    const od = new Date(Date.UTC(pg, pm + 1, 1)).toISOString().slice(0, 10);
    out.unshift({
      kljuc: "rba|place-knjiga", racun: "rba", opis: "Plaće (plaća, porezi i doprinosi)", kategorija: "placa", iznos: r2(zadnje.reduce((a, p) => a + p.iznos, 0) / zadnje.length),
      smjer: "odljev", dan: Math.min(28, dani[Math.floor(dani.length / 2)] || 15), od: od > danas ? od : prviSljedecegMjeseca(danas), mjeseci: zadnje.map((p) => p.mjesec),
      napomena: `Prosjek obračuna ${zadnje.map((p) => `${p.mjesec.slice(5)}/${p.mjesec.slice(0, 4)}`).join(", ")} iz knjige ulaznih. Mjesec za koji je obračun upisan u knjigu ne računa se dvaput.`,
      vecUPlanu: uPlanu.has("rba|place-knjiga"),
    });
  }
  return out.sort((a, b) => (a.kategorija === "placa" ? -1 : 0) - (b.kategorija === "placa" ? -1 : 0) || b.iznos - a.iznos);
}

// ---------- Ručne stavke plana: provjera ----------
const PONAVLJANJE = { jednom: 0, mjesecno: 1, tromjesecno: 3, polugodisnje: 6, godisnje: 12 };
const KATEGORIJE = ["placa", "porez", "kredit", "leasing", "osiguranje", "prijenos", "dobavljac", "kupac", "ostalo"];
const ISO = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u001F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
function provjeriStavkuPlana(b) {
  const g = (p) => { throw Object.assign(new Error(p), { httpStatus: 400 }); };
  const racun = String(b?.racun || "");
  if (!["rba", "db"].includes(racun)) g("Nepoznat račun.");
  const opis = tekst(b?.opis, 200);
  if (!opis) g("Upišite opis.");
  const iznos = r2(b?.iznos);
  if (!(iznos > 0) || iznos > 1e8) g("Iznos mora biti veći od 0.");
  const smjer = b?.smjer === "priljev" ? "priljev" : "odljev";
  const datum = String(b?.datum || "");
  if (!ISO.test(datum)) g("Neispravan datum.");
  const ponavljanje = Object.hasOwn(PONAVLJANJE, b?.ponavljanje) ? b.ponavljanje : "jednom";
  const doDatuma = ponavljanje === "jednom" ? "" : String(b?.doDatuma || "");
  if (doDatuma && (!ISO.test(doDatuma) || doDatuma < datum)) g("Datum završetka mora biti nakon prvog datuma.");
  const kategorija = KATEGORIJE.includes(b?.kategorija) ? b.kategorija : "ostalo";
  return {
    racun, opis, iznos, smjer, datum, ponavljanje, doDatuma, kategorija, rn: tekst(b?.rn, 40), napomena: tekst(b?.napomena, 300),
    izvorKljuc: tekst(b?.izvorKljuc, 120), izvor: ["rucno", "excel", "prijedlog"].includes(b?.izvor) ? b.izvor : "rucno",
  };
}

module.exports = {
  KTO_POCETAK, PONAVLJANJE, KATEGORIJE, stanjeRacuna, godinaIzIzvoda, oznaciRacune, planIzlaznih, planUlaznih, planPlaca, prijedlozi, provjeriStavkuPlana, dodajDane,
};
