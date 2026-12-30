// Računi naplata (izlazni) i Računi ulazni — čisti izračun (bez baze), testira se u test/racuni-izracun.test.js.
//  • NAPLATA: izlazni računi iz ERP-a (Konplast) + "Fakture_Specifikacija_<god>" (knjigovodstvo naplate, Z:, most šalje retke lista godine) + uplate s
//    bankovnih izvoda (RBA, Deutsche Bank). Specifikacija daje plaćeno i prije XML izvoda (7.8.2026.), avanse (/1/9 = zatvaranje avansa,
//    red ispod računa), kompenzacije i storna; izvodi daju stvarne uplate. Plaćeno = veće od (specifikacija) i (izvod + avans). Razlike
//    između izvoda i specifikacije se prikazuju (uplata nije upisana / upisano plaćeno bez uplate na izvodu).
//  • ULAZNI: "Econ_Racuni_<god>" (knjigovodstvo ulaznih, Z:) — redak osnovice i redak "pdv" istog računa zbrajaju se; stupac Datum = dospijeće; "Plaćeno" =
//    datum ili tekst (KOM…) + isplate s izvoda (broj računa u opisu, ili isti iznos istom dobavljaču).
//  • Iznosi s PDV-om (kao u specifikaciji i knjizi). Brojevi računa ponavljaju se svake godine: ključ = broj + godina.

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
// Excel datum (serijski broj) ili ISO tekst → "GGGG-MM-DD"; inače "".
function datumIz(v) {
  if (typeof v === "number" && v > 30000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
  const s = String(v ?? "").trim();
  if (ISO.test(s.slice(0, 10))) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
}
// Datum bilo gdje u tekstu ("KOM 15.10.2026", "plaćeno 3.11.2026.") → "GGGG-MM-DD" ili "".
const datumUTekstu = (t) => { const m = String(t || "").match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : ""; };
const jeKompenzacija = (t) => /\bkom\b|kompenz/i.test(String(t || ""));
const broj = (v) => (typeof v === "number" ? v : Number(String(v ?? "").replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."))) || 0;
const danaIzmedju = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const norm = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const VRSTE_TVRTKE = new Set(["DOO", "D", "O", "GMBH", "CO", "KG", "AG", "DD", "J", "SE", "UND", "BAU", "THE"]);
const rijeciImena = (t) => norm(t).split(" ").filter((w) => w.length > 1 && !VRSTE_TVRTKE.has(w));
const sliciIme = (a, b) => { const x = rijeciImena(a), y = new Set(rijeciImena(b)); return x.length > 0 && x.filter((w) => y.has(w)).length >= Math.min(2, x.length); };

// Broj izlaznog računa "N/P/U" (poslovni prostor / uređaj) → "N/P/U" bez vodećih nula; "DOC/86 1 8" i "86 1 8" se prepoznaju u tekstu uplate.
const BROJ_IZLAZNOG = /(?<!\d)(\d{1,5})\s*[/ -]\s*(0?\d)\s*[/ -]\s*(\d{1,2})(?!\d)/g;
const kljucBroja = (a, b, c) => `${Number(a)}/${Number(b)}/${Number(c)}`;
function brojeviIzTeksta(t) {
  const out = [];
  for (const m of String(t || "").matchAll(BROJ_IZLAZNOG)) { const k = kljucBroja(m[1], m[2], m[3]); if (!out.includes(k)) out.push(k); }
  return out;
}
const skontoIzTeksta = (t) => { const m = String(t || "").match(/\b(?:SK|Skonto)\s*:?\s*(?:EUR\s*)?(\d[\d.]*,\d{2}|\d+(?:\.\d{2})?)/i); return m ? broj(m[1]) : 0; };

// ---------- Specifikacija faktura (izlazni) ----------
// redovi = retci lista godine (stupci: 0 Investitor, 1 Projekt, 2 RN, 3 broj, 4 datum, 5 dospijeće, 6 iznos avans, 7 iznos situacija,
// 9 plaćeno avans, 10 plaćeno situacija, 11 datum plaćanja ili tekst, 12 napomena). Vraća { racuni, stanjeTablice }.
function procitajSpecifikaciju(redovi = [], godina) {
  // Plaćanja računa su u retku računa I u retcima ispod njega bez broja (djelomične uplate s datumom, Skonto, "1% Nachlass", "0,35% Bauwesen",
  // "Umlagen"…). Redak zbroja grupe: bez broja, iznos u stupcu 6/7 i stanje (broj) u stupcu 12. "SVEUKUPNO:" = ukupno otvoreno (kontrola).
  const racuni = [];
  let kupac = "", trziste = "HR", zadnji = null, sveukupno = null;
  const dodajPlacanje = (r, z) => {
    const iznos = r2(broj(z[9]) + broj(z[10]));
    if (!iznos) return;
    // Stupac 11: datum (Excel) ili tekst ("Avans", "KOM 15.10.2026", "15.10.2026 KOM 2026/7"). Kompenzacija: "KOM" u stupcu 11 ili
    // "kompenzacija" u napomeni — ne "kom" u napomeni (npr. "12 kom stupova").
    const tekst = typeof z[11] === "number" ? "" : String(z[11] ?? "").trim();
    const datum = datumIz(z[11]) || datumUTekstu(tekst);
    const napomena = String(z[12] ?? "").trim();
    const kompenzacija = jeKompenzacija(tekst) || /kompenz/i.test(napomena);
    r.placanja.push({ datum, iznos, tekst, napomena, kompenzacija });
    r.placeno = r2(r.placeno + iznos);
    if (kompenzacija) r.kompenzacija = true;
  };
  // Odbitak avansa = negativan redak (serija 9 u HR; u INO /1/3, /1/9 ili ista serija kao račun). Pripada računu ISTOG DATUMA odmah iznad
  // ili odmah ispod sebe (u tablici je oboje): ispod računa istog datuma → odmah; inače čeka idući račun (istog datuma → njemu; drugog
  // datuma → računu iznad, ako ga ima, inače ipak idućem). Plaćanje na samom retku odbitka u iznosu odbitka, bez datuma ili s datumom
  // odbitka/računa, je iskorišteni avans (nije novac); s kasnijim datumom ili drugog iznosa je prava uplata računa.
  let odbici = []; // na čekanju: { kljuc, godinaDok, iznos (>0), datum, red, dalje: [retci plaćanja ispod], rezerva (račun iznad), prethodni }
  const primijeniOdbitak = (r, o) => {
    r.avans = r2(r.avans + o.iznos);
    r.avansDokumenti.push(o.kljuc);
    r.dokumentiOdbitka.push(`${o.kljuc}|${o.godinaDok || r.godina}`);
    const prije = r.placeno, brojPlacanja = r.placanja.length;
    dodajPlacanje(r, o.red);
    const p = r.placanja.length > brojPlacanja ? r.placanja.at(-1) : null;
    if (p && Math.abs(p.iznos - o.iznos) < 1 && (!p.datum || p.datum === o.datum || p.datum === r.datum)) { r.placeno = prije; r.placanja.pop(); }
    o.dalje.forEach((z) => dodajPlacanje(r, z));
  };
  const zatvoriOdbitke = () => {
    odbici.forEach((o) => {
      if (o.rezerva) primijeniOdbitak(o.rezerva, o);
      else if (o.prethodni) o.dalje.forEach((z) => dodajPlacanje(o.prethodni, z)); // ispod avansnog računa: samo bilješka
    });
    odbici = [];
  };
  const istiDatum = (a, b) => !a || !b || a === b;
  (redovi || []).forEach((z, i) => {
    if (!Array.isArray(z)) return;
    const c0 = String(z[0] ?? "").trim();
    if (/^sveukupno/i.test(c0)) { zatvoriOdbitke(); if (typeof z[12] === "number") sveukupno = r2(z[12]); zadnji = null; return; }
    const m = String(z[3] ?? "").match(/(\d{1,5})\s*\/\s*(0?\d)\s*\/\s*(\d{1,2})/);
    // Naslovi dijelova (redak bez broja računa): "HR -tržište" … "suma: DOMAĆI", pa "IZVOZ" (ili "INO -tržište") … "suma: INO:".
    if (!m && (/tr[žz]i[šs]te/i.test(c0) || /^(izvoz|ino)\s*:?\s*$/i.test(c0) || /^ino\s*-?\s*tr/i.test(c0) || /^suma\s*:/i.test(c0))) {
      zatvoriOdbitke();
      if (!/^suma/i.test(c0)) trziste = /^izvoz|\bINO\b/i.test(c0) ? "INO" : "HR";
      zadnji = null; kupac = ""; return;
    }
    if (i < 4 && !m) return;
    if (c0 && !/^investitor$/i.test(c0)) kupac = c0;
    if (!m) {
      // redak zbroja grupe → kraj računa iznad; inače nastavak plaćanja računa iznad (ne "kamate po zadužnicama")
      if (typeof z[12] === "number" && (typeof z[6] === "number" || typeof z[7] === "number")) { zatvoriOdbitke(); zadnji = null; return; }
      if (/kamat/i.test(String(z[12] ?? ""))) return;
      if (odbici.length) odbici.at(-1).dalje.push(z);
      else if (zadnji) dodajPlacanje(zadnji, z);
      return;
    }
    const kljuc = kljucBroja(m[1], m[2], m[3]);
    const iznos = r2(broj(z[6]) + broj(z[7]));
    const napomena = String(z[12] ?? "").trim();
    const datumRetka = datumIz(z[4]);
    if (iznos < 0 && !/storno/i.test(napomena)) {
      const uz = zadnji && !zadnji.jeAvans && zadnji.iznos > 0 ? zadnji : null;
      const o = { kljuc, godinaDok: datumRetka.slice(0, 4), iznos: -iznos, datum: datumRetka, red: z, dalje: [], rezerva: uz, prethodni: zadnji };
      if (uz && !odbici.length && istiDatum(datumRetka, uz.datum)) primijeniOdbitak(uz, o);
      else odbici.push(o);
      return;
    }
    const r = {
      broj: kljuc, godina: (datumRetka || `${godina}`).slice(0, 4), kupac, projekt: String(z[1] ?? "").trim(), rn: String(z[2] ?? "").trim(),
      datum: datumRetka, dospijece: datumIz(z[5]), iznos, jeAvans: m[3] === "3" || (broj(z[6]) !== 0 && !broj(z[7])), placeno: 0, placanja: [], napomena,
      kompenzacija: false, storno: /storno/i.test(napomena) || iznos < 0, trziste, avans: 0, avansDokumenti: [], dokumentiOdbitka: [], redak: i + 1,
    };
    dodajPlacanje(r, z);
    if (odbici.length) {
      if (iznos > 0 && !r.jeAvans) {
        // odbici iznad ovog računa: istog datuma → ovom računu; drugog datuma → računu iznad (ako ga ima), inače ipak ovom
        odbici.forEach((o) => { if (istiDatum(o.datum, r.datum) || !o.rezerva) primijeniOdbitak(r, o); else primijeniOdbitak(o.rezerva, o); });
        odbici = [];
      } else zatvoriOdbitke();
    }
    racuni.push(r);
    zadnji = r;
  });
  zatvoriOdbitke();
  racuni.forEach((r) => {
    if (r.avans > 0) {
      const avansna = r.placanja.filter((p) => /avans/i.test(`${p.tekst} ${p.napomena}`));
      if (avansna.length) { r.placanja = r.placanja.filter((p) => !avansna.includes(p)); r.placeno = r2(r.placanja.reduce((a, p) => a + p.iznos, 0)); }
    }
    const sDatumom = r.placanja.filter((p) => p.datum).map((p) => p.datum).sort();
    r.datumPlacanja = sDatumom.pop() || "";
    r.tekstPlacanja = r.placanja.map((p) => p.tekst).filter(Boolean).join(", ");
  });
  return { racuni, stanjeTablice: sveukupno };
}

// ---------- Naplata ----------
// izlazni = [{ broj, datum, dospijece, kupac: { naziv, oib }, iznosi: { ukupno }, vrsta }] (izlazni_racuni.podaci); spec = procitajSpecifikaciju(...);
// uplate = [{ racun: "rba"|"db", datum, iznos (>0), partner, opis, ref, vrsta }] (priljevi s izvoda); danas = "GGGG-MM-DD".
// Računi vlastitoj podružnici (Econ d.o.o. — DE) su interni: prikazuju se, ali ne ulaze u dug kupaca.
const VLASTITA_TVRTKA = /^econ\s*d\.?\s*o\.?\s*o\.?(?=$|[\s,;(-])/i;
function izracunNaplate({ izlazni = [], spec = { racuni: [] }, uplate = [], danas, pocetakIzvoda = "" }) {
  const racuni = new Map();
  const kljucR = (br, god) => `${br}|${god}`;
  // Odobrenja i storna iz Konplasta ulaze kao negativni dokumenti (umanjuju dug kupca) — osim onih koje specifikacija već vodi kao
  // negativan redak ispod računa (odbitak), da se ne odbiju dvaput.
  const odbiciUSpecifikaciji = new Set((spec.racuni || []).flatMap((s) => s.dokumentiOdbitka || (s.avansDokumenti || []).map((b) => `${b}|${s.godina}`)));
  (izlazni || []).forEach((x) => {
    const b = brojeviIzTeksta(x.broj)[0] || String(x.broj || "");
    if (r2(x.iznosi?.ukupno) < 0 && odbiciUSpecifikaciji.has(`${b}|${String(x.datum || "").slice(0, 4)}`)) return;
    const god = String(x.datum || "").slice(0, 4);
    const iznos = r2(x.iznosi?.ukupno);
    racuni.set(kljucR(b, god), {
      broj: b, godina: god, datum: x.datum || "", dospijece: x.dospijece || x.datum || "", kupac: x.kupac?.naziv || "", oib: x.kupac?.oib || "",
      iznos, uErpu: true, uSpecifikaciji: false, avans: 0, kompenzacija: false, storno: x?.vrsta === "odobrenje" || iznos < 0,
      trziste: /^\d{11}$/.test(String(x.kupac?.oib || "")) ? "HR" : "INO", uplate: [], placanja: [], napomena: "", tekstPlacanja: "", rn: "",
    });
  });
  // Ime kupca: pravni naziv iz ERP-a; računi samo iz specifikacije (npr. preneseni iz prošle godine) dobiju ERP naziv istog kupca preko
  // računa koji su u oba izvora — da isti kupac ne bude u dva retka (preplata se inače ne bi prebila s dugom).
  const specUErp = new Map();
  (spec.racuni || []).forEach((s) => {
    const k = kljucR(s.broj, s.godina);
    const r = racuni.get(k) || { broj: s.broj, godina: s.godina, datum: s.datum, dospijece: s.dospijece || s.datum, kupac: s.kupac, oib: "", iznos: s.iznos, uErpu: false, uplate: [], trziste: s.trziste };
    if (r.uErpu && r.kupac && s.kupac && !specUErp.has(s.kupac)) specUErp.set(s.kupac, r.kupac);
    Object.assign(r, {
      uSpecifikaciji: true, avans: s.avans, kompenzacija: s.kompenzacija, storno: !!(r.storno || s.storno), napomena: s.napomena, rn: s.rn,
      tekstPlacanja: s.tekstPlacanja, jeAvans: s.jeAvans, trziste: s.trziste || r.trziste, placanja: s.placanja || [],
      kupac: r.kupac || s.kupac, dospijece: r.dospijece || s.dospijece || s.datum,
    });
    if (!r.uErpu) r.iznos = s.iznos;
    racuni.set(k, r);
  });
  racuni.forEach((r) => { if (!r.uErpu && specUErp.has(r.kupac)) r.kupac = specUErp.get(r.kupac); });
  // Plaćanja iz specifikacije: "bankovna" (s datumom od početka izvoda, ne kompenzacija) se uspoređuju s izvodom; ostala (prije izvoda,
  // bez datuma — Skonto, Nachlass…, kompenzacije) su uvijek plaćeno.
  const jeBankovno = (p) => !!(p.datum && pocetakIzvoda && p.datum >= pocetakIzvoda && !p.kompenzacija);
  racuni.forEach((r) => {
    r.specBanka = r2((r.placanja || []).filter(jeBankovno).reduce((a, p) => a + p.iznos, 0));
    r.specOstalo = r2((r.placanja || []).filter((p) => !jeBankovno(p)).reduce((a, p) => a + p.iznos, 0));
  });
  const izIzvodaR = (r) => r2(r.uplate.reduce((a, x) => a + x.iznos + (x.skonto || 0), 0));
  // Novac na računu: plaćanja izvan izvoda (prije izvoda, Skonto, kompenzacije) + veće od (bankovna plaćanja upisana u specifikaciju, uplate s
  // izvoda) — ista uplata je često u oba izvora. Zbroj se ograničava na iznos računa: uplata s istim brojem može pripadati drugom računu
  // (drugoj godini). Nikad manje od onoga što piše u specifikaciji ili što je stiglo s izvoda (preplate ostaju vidljive).
  const novacR = (r) => { const iz = izIzvodaR(r), spec = r2(r.specOstalo + r.specBanka); return r2(Math.max(spec, iz, Math.min(r.specOstalo + Math.max(r.specBanka, iz), r.iznos - (r.avans || 0)))); };
  // Ostatak za spajanje uplata s izvoda: bez bankovnih plaćanja iz specifikacije (to su upravo te uplate s izvoda).
  const ostatakR = (r) => r2(r.iznos - (r.avans || 0) - r.specOstalo - izIzvodaR(r));
  // Uplate s izvoda → računi (broj u opisu; isti broj u više godina: račun koji je još otvoren, s ostatkom najbližim uplati, pa najnoviji).
  const poBroju = new Map();
  racuni.forEach((r) => { if (r.iznos > 0) (poBroju.get(r.broj) || poBroju.set(r.broj, []).get(r.broj)).push(r); });
  const nespojene = [];
  (uplate || []).forEach((u) => {
    if (!(u.iznos > 0) || u.vrsta === "prijenos") return;
    const tekst = `${u.opis || ""} ${u.ref || ""}`;
    const nadjeni = [];
    const brojevi = brojeviIzTeksta(tekst), jedanBroj = brojevi.length === 1, skontoUplate = skontoIzTeksta(tekst);
    brojevi.forEach((b) => {
      // Redoslijed: račun na kojem je u specifikaciji upisano baš to plaćanje (isti iznos, datum ±5 dana); kupac sličan uplatitelju;
      // još otvoren; ostatak najbliži uplati; najnoviji.
      const slican = (r) => (u.partner && sliciIme(r.kupac, u.partner) ? 1 : 0);
      const upisano = (r) => ((r.placanja || []).some((p) => p.datum && Math.abs(p.iznos - u.iznos) < 1 && Math.abs(danaIzmedju(p.datum, u.datum)) <= 5) ? 1 : 0);
      // Uplata s JEDNIM brojem računa veća od samog računa nije za taj račun (skupna ili za isti broj druge godine) — takav račun nije kandidat;
      // ako nijedan ne ostane, uplata ostaje među uplatama bez računa. S više brojeva u opisu dijeli se po računima.
      const kand = (poBroju.get(b) || []).filter((r) => (!r.datum || r.datum <= u.datum) && (!jedanBroj || u.iznos <= r.iznos + skontoUplate + 1))
        .sort((a, c) => upisano(c) - upisano(a) || slican(c) - slican(a) || (ostatakR(c) > 0.99) - (ostatakR(a) > 0.99) || Math.abs(ostatakR(a) - u.iznos) - Math.abs(ostatakR(c) - u.iznos) || (c.datum || "").localeCompare(a.datum || ""));
      const k0 = kand[0];
      if (k0 && !nadjeni.includes(k0)) nadjeni.push(k0);
    });
    if (!nadjeni.length) { nespojene.push(u); return; }
    // Svaki račun prima najviše svoj ostatak (najprije novac, pa Skonto iz teksta do ostatka — ako je Skonto već upisan u specifikaciji,
    // ostatak ga već uključuje); višak novca (skupna ili dvostruka uplata) ostaje među uplatama bez računa.
    let novac = r2(u.iznos), skontoOstalo = skontoIzTeksta(tekst);
    nadjeni.forEach((r) => {
      const ost = Math.max(0, ostatakR(r));
      const dio = r2(Math.min(novac, ost));
      const sk = r2(Math.max(0, Math.min(skontoOstalo, ost - dio)));
      if (dio < 0.005 && sk < 0.005) return;
      novac = r2(novac - dio); skontoOstalo = r2(skontoOstalo - sk);
      r.uplate.push({ datum: u.datum, iznos: dio, skonto: sk, racun: u.racun });
    });
    const ostatak = novac;
    if (ostatak > 1) nespojene.push({ ...u, iznos: ostatak, opis: `[ostatak uplate ${u.iznos.toFixed(2)} € nakon računa ${nadjeni.map((r) => r.broj).join(", ")}] ${u.opis || ""}` });
  });
  const lista = [...racuni.values()].map((r) => {
    const izIzvoda = izIzvodaR(r);
    const placeno = r2((r.avans || 0) + novacR(r));
    const otvoreno = r2(r.iznos - placeno);
    const dospjelo = otvoreno > 0.99 && r.dospijece && r.dospijece < danas;
    const razlike = [];
    if (r.uErpu && !r.uSpecifikaciji) razlike.push("Račun nije upisan u specifikaciju.");
    if (r.uSpecifikaciji && izIzvoda - r.specBanka > 1) razlike.push(`Uplata s izvoda (${izIzvoda.toFixed(2)} €) nije upisana u specifikaciju (upisano od ${pocetakIzvoda || "početka izvoda"}: ${r.specBanka.toFixed(2)} €).`);
    if (r.uSpecifikaciji && r.specBanka - izIzvoda > 1) razlike.push(`U specifikaciji plaćeno ${r.specBanka.toFixed(2)} € (od ${pocetakIzvoda}), a s izvoda spojeno ${izIzvoda.toFixed(2)} €.`);
    const datumi = [...(r.placanja || []).map((p) => p.datum), ...r.uplate.map((u) => u.datum)].filter(Boolean).sort();
    return {
      broj: r.broj, godina: r.godina, datum: r.datum, dospijece: r.dospijece, kupac: r.kupac, oib: r.oib, trziste: r.trziste, rn: r.rn || "",
      iznos: r2(r.iznos), placeno, otvoreno, izIzvoda, specPlaceno: r2(r.specBanka + r.specOstalo), avans: r2(r.avans || 0), kompenzacija: !!r.kompenzacija,
      storno: !!r.storno, jeAvans: !!r.jeAvans, uErpu: !!r.uErpu, uSpecifikaciji: !!r.uSpecifikaciji, napomena: r.napomena || "", tekstPlacanja: r.tekstPlacanja || "",
      datumPlacanja: datumi.pop() || "", uplate: r.uplate, placanja: r.placanja || [], interni: VLASTITA_TVRTKA.test(String(r.kupac || "").trim()),
      danaKasni: dospjelo ? danaIzmedju(r.dospijece, danas) : 0, dospjelo: !!dospjelo, razlike,
      specBanka: r.specBanka,
    };
  }).sort((a, b) => (a.kupac || "").localeCompare(b.kupac || "", "hr") || (a.datum || "").localeCompare(b.datum || ""));
  const kupci = new Map();
  lista.forEach((r) => {
    const k = kupci.get(r.kupac) || { kupac: r.kupac, racuna: 0, otvorenih: 0, otvoreno: 0, preplaceno: 0, odobrenja: 0, dospjelo: 0, najduljeKasni: 0, razlika: 0, interni: r.interni };
    k.racuna++;
    if (r.otvoreno > 0.99) { k.otvorenih++; k.otvoreno = r2(k.otvoreno + r.otvoreno); }
    if (r.otvoreno < -0.99) { if (r.storno) k.odobrenja = r2(k.odobrenja + r.otvoreno); else k.preplaceno = r2(k.preplaceno + r.otvoreno); }
    if (r.dospjelo) { k.dospjelo = r2(k.dospjelo + r.otvoreno); k.najduljeKasni = Math.max(k.najduljeKasni, r.danaKasni); }
    k.razlika += r.razlike.length;
    kupci.set(r.kupac, k);
  });
  // Neto po kupcu: preplate i odobrenja (negativno otvoreno) prebijaju se s dugom, kao u specifikaciji ("SVEUKUPNO" je neto);
  // dospjelo neto = dospjelo umanjeno za preplate i odobrenja (zatvaraju najstarije), najviše koliko kupac neto duguje.
  const listaKupaca = [...kupci.values()].map((k) => { const neto = r2(k.otvoreno + k.preplaceno + k.odobrenja); return { ...k, neto, dospjeloNeto: r2(Math.max(0, Math.min(k.dospjelo + k.preplaceno + k.odobrenja, neto))) }; })
    .sort((a, b) => b.dospjeloNeto - a.dospjeloNeto || b.neto - a.neto);
  // Naplata domaćih računa po mjesecu (Porezna). Za razdoblje izvoda: uplate s izvoda; ako je u specifikaciji upisano više nego što je s izvoda
  // spojeno (npr. druga rata bez broja u opisu), plaćanja iz specifikacije umjesto izvoda. Prije izvoda i kompenzacije: iz specifikacije.
  const porezna = {};
  const dodaj = (x) => { const m = String(x.datum || "").slice(0, 7); if (m) (porezna[m] || (porezna[m] = [])).push(x); };
  lista.filter((r) => r.trziste === "HR" && r.iznos > 0 && !r.interni).forEach((r) => {
    const osnova = { broj: r.broj, datumRacuna: r.datum, kupac: r.kupac, oib: r.oib };
    r.uplate.forEach((u) => dodaj({ ...osnova, datum: u.datum, iznos: r2(u.iznos + (u.skonto || 0)), nacin: "izvod" }));
    // bankovno plaćanje iz specifikacije ulazi samo ako na izvodu nije spojena uplata istog iznosa (±5 dana)
    const naIzvodu = (p) => r.uplate.some((u) => Math.abs(u.iznos + (u.skonto || 0) - p.iznos) < 1 && Math.abs(danaIzmedju(p.datum, u.datum)) <= 5);
    (r.placanja || []).filter((p) => p.datum && (!jeBankovno(p) || !naIzvodu(p)))
      .forEach((p) => dodaj({ ...osnova, datum: p.datum, iznos: p.iznos, nacin: p.kompenzacija ? "kompenzacija" : "specifikacija" }));
  });
  Object.values(porezna).forEach((l) => l.sort((a, b) => a.datum.localeCompare(b.datum) || a.broj.localeCompare(b.broj)));
  const zbroj = (f) => r2(lista.reduce((a, r) => a + f(r), 0));
  return {
    racuni: lista,
    kupci: listaKupaca,
    nespojeneUplate: nespojene.map((u) => ({ datum: u.datum, iznos: u.iznos, partner: u.partner || "", opis: `${u.opis || ""} ${u.ref || ""}`.trim(), racun: u.racun })),
    porezna,
    ukupno: {
      otvoreno: zbroj((r) => (!r.interni && r.otvoreno > 0.99 ? r.otvoreno : 0)), dospjelo: zbroj((r) => (!r.interni && r.dospjelo ? r.otvoreno : 0)),
      preplaceno: r2(listaKupaca.filter((k) => !k.interni).reduce((a, k) => a + k.preplaceno, 0)), odobrenja: r2(listaKupaca.filter((k) => !k.interni).reduce((a, k) => a + k.odobrenja, 0)),
      interno: zbroj((r) => (r.interni && r.otvoreno > 0.99 ? r.otvoreno : 0)),
      neto: r2(listaKupaca.filter((k) => !k.interni).reduce((a, k) => a + k.neto, 0)), dospjeloNeto: r2(listaKupaca.filter((k) => !k.interni).reduce((a, k) => a + k.dospjeloNeto, 0)),
      racuna: lista.length, razlika: lista.reduce((a, r) => a + r.razlike.length, 0),
    },
    kontrola: { stanjeSpecifikacije: spec.stanjeTablice ?? null },
  };
}

// ---------- Ulazni računi (knjiga) ----------
// redovi = retci prvog lista (0 Datum = dospijeće, 1 "pdv", 2 Duguje, 3 Potražuje, 5 Opis = dobavljač, 6 Rn.-br., 7 Rn.-Datum, 8 RN, 9 Plaćeno, 10 napomena).
function procitajKnjiguUlaznih(redovi = []) {
  const poKljucu = new Map();
  (redovi || []).forEach((z, i) => {
    if (!Array.isArray(z) || i < 3) return;
    const dobavljac = String(z[5] ?? "").trim(), br = String(z[6] ?? "").trim();
    const iznos = broj(z[3]) - broj(z[2]);
    if (!dobavljac || !br || !iznos) return;
    const k0 = `${norm(dobavljac)}|${br.replace(/\s/g, "").toUpperCase()}`;
    // brojevi kreću ispočetka svake godine: isti broj s datumom računa udaljenim više od 60 dana je drugi račun
    const dr = datumIz(z[7]), post = poKljucu.get(k0);
    const k = post && post.datumRacuna && dr && Math.abs(danaIzmedju(post.datumRacuna, dr)) > 60 ? `${k0}|${dr.slice(0, 4)}` : k0;
    const r = poKljucu.get(k) || { dobavljac, broj: br, datumRacuna: datumIz(z[7]), dospijece: datumIz(z[0]), rn: String(z[8] ?? "").trim(), iznos: 0, placenoKnjiga: "", napomena: "", redak: i + 1, dijelovi: [] };
    r.iznos = r2(r.iznos + iznos);
    // Dijelovi po datumu retka (rate osiguranja, leasinga… su retci istog računa s različitim datumima) — za plan plaćanja (Kto stanje).
    const dd = datumIz(z[0]), dio = r.dijelovi.find((x) => x.dospijece === dd);
    if (dio) dio.iznos = r2(dio.iznos + iznos); else r.dijelovi.push({ dospijece: dd, iznos: r2(iznos) });
    const pl = z[9];
    if (pl !== "" && pl != null && !r.placenoKnjiga) r.placenoKnjiga = datumIz(pl) || String(pl).trim();
    if (!r.napomena && String(z[10] ?? "").trim()) r.napomena = String(z[10]).trim();
    if (!r.dospijece) r.dospijece = datumIz(z[0]);
    poKljucu.set(k, r);
  });
  return [...poKljucu.values()];
}

// isplate = [{ racun, datum, iznos (<0), partner, opis, ref, vrsta }] s izvoda.
function izracunUlaznih({ racuni = [], isplate = [], danas, pocetakIzvoda = "" }) {
  const lista = racuni.map((r) => ({ ...r, isplate: [] }));
  // Broj računa traži se kao CIJELA oznaka u tekstu (granice su znakovi koji nisu slovo ni brojka): "2612" ne pogađa poziv na broj
  // "HR00 20261210". Tekst i broj se svode na velika slova s crticom umjesto bilo kojeg razdjelnika ("11/1/1" = "11-1-1").
  const oznaka = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^0-9A-Z]+/g, "-").replace(/^-|-$/g, "");
  const nespojene = [];
  (isplate || []).forEach((p) => {
    if (!(p.iznos < 0) || p.vrsta === "placa" || p.vrsta === "radnici" || p.vrsta === "prijenos") return;
    const iznos = r2(-p.iznos);
    const tekst = `-${oznaka(`${p.opis || ""} ${p.ref || ""}`)}-`;
    // 1) broj računa (najmanje 3 znaka) kao cijela oznaka u opisu/pozivu na broj; kad ih je više, prednost dobavljaču sličnog imena;
    //    kratki čisto brojčani broj (do 5 znamenki) prihvaća se samo uz dobavljača sličnog imena
    let kand = lista.filter((r) => {
      const b = oznaka(r.broj);
      if (b.length < 3 || !tekst.includes(`-${b}-`) || (r.datumRacuna && r.datumRacuna > p.datum)) return false;
      return !(/^[\d-]{1,7}$/.test(b) && !sliciIme(r.dobavljac, p.partner)); // kratki brojčani (i "7/1/1") samo uz sličnog dobavljača
    });
    const slicni = kand.filter((r) => sliciIme(r.dobavljac, p.partner));
    if (slicni.length) kand = slicni;
    if (kand.length) {
      let ostatak = iznos;
      kand.forEach((r) => {
        const dio = r2(Math.min(ostatak, Math.max(0, r.iznos - r.isplate.reduce((a, x) => a + x.iznos, 0))));
        ostatak = r2(ostatak - dio);
        if (dio > 0.004) r.isplate.push({ datum: p.datum, iznos: dio, nacin: "broj" });
      });
      if (ostatak > 1) nespojene.push({ datum: p.datum, iznos: ostatak, partner: p.partner || "", opis: `[ostatak isplate ${iznos.toFixed(2)} € nakon računa ${kand.map((r) => r.broj).join(", ")}] ${p.opis || ""} ${p.ref || ""}`.trim(), racun: p.racun });
      return;
    }
    // 2) isti iznos, dobavljač sličnog imena, račun još neplaćen (najstariji prvi)
    const isti = lista.filter((r) => Math.abs(r.iznos - iznos) < 0.01 && !r.isplate.length && !r.placenoKnjiga && sliciIme(r.dobavljac, p.partner) && (!r.datumRacuna || r.datumRacuna <= p.datum))
      .sort((a, b) => (a.dospijece || "").localeCompare(b.dospijece || ""));
    if (isti[0]) { isti[0].isplate.push({ datum: p.datum, iznos, nacin: "iznos" }); return; }
    nespojene.push({ datum: p.datum, iznos, partner: p.partner || "", opis: `${p.opis || ""} ${p.ref || ""}`.trim(), racun: p.racun });
  });
  const out = lista.map((r) => {
    const izIzvoda = r2(r.isplate.reduce((a, x) => a + x.iznos, 0));
    const placenoKnjigom = !!r.placenoKnjiga;
    const placeno = placenoKnjigom ? r.iznos : Math.min(r.iznos, izIzvoda);
    const otvoreno = r2(r.iznos - placeno);
    const dospjelo = otvoreno > 0.99 && r.dospijece && r.dospijece < danas;
    const razlike = [];
    if (!placenoKnjigom && izIzvoda >= r.iznos - 0.99 && r.iznos > 0) razlike.push("Isplata na izvodu, a u knjizi nije upisano plaćeno.");
    return {
      dobavljac: r.dobavljac, broj: r.broj, datumRacuna: r.datumRacuna, dospijece: r.dospijece, rn: r.rn, iznos: r.iznos, placeno: r2(placeno), otvoreno,
      placenoKnjiga: r.placenoKnjiga, izIzvoda, isplate: r.isplate, napomena: r.napomena, dospjelo: !!dospjelo, danaKasni: dospjelo ? danaIzmedju(r.dospijece, danas) : 0, razlike,
      prijeIzvoda: !!(pocetakIzvoda && r.dospijece && r.dospijece < pocetakIzvoda), dijelovi: r.dijelovi || [],
    };
  }).sort((a, b) => (a.dobavljac || "").localeCompare(b.dobavljac || "", "hr") || (a.dospijece || "").localeCompare(b.dospijece || ""));
  const dob = new Map();
  out.forEach((r) => {
    const k = dob.get(r.dobavljac) || { dobavljac: r.dobavljac, racuna: 0, otvorenih: 0, otvoreno: 0, dospjelo: 0, najduljeKasni: 0 };
    k.racuna++;
    if (r.otvoreno > 0.99) { k.otvorenih++; k.otvoreno = r2(k.otvoreno + r.otvoreno); }
    if (r.dospjelo) { k.dospjelo = r2(k.dospjelo + r.otvoreno); k.najduljeKasni = Math.max(k.najduljeKasni, r.danaKasni); }
    dob.set(r.dobavljac, k);
  });
  // Dospijeća po tjednima (sljedećih 8 tjedana) — za plan plaćanja.
  const tjedni = [];
  for (let t = 0; t < 8; t++) {
    const od = new Date(Date.parse(`${danas}T00:00:00Z`) + t * 7 * 864e5).toISOString().slice(0, 10);
    const doD = new Date(Date.parse(`${danas}T00:00:00Z`) + (t * 7 + 6) * 864e5).toISOString().slice(0, 10);
    tjedni.push({ od, do: doD, iznos: r2(out.filter((r) => r.otvoreno > 0.99 && r.dospijece >= od && r.dospijece <= doD).reduce((a, r) => a + r.otvoreno, 0)) });
  }
  const zbroj = (f) => r2(out.reduce((a, r) => a + f(r), 0));
  return {
    racuni: out,
    dobavljaci: [...dob.values()].sort((a, b) => b.dospjelo - a.dospjelo || b.otvoreno - a.otvoreno),
    nespojeneIsplate: nespojene,
    tjedni,
    ukupno: { otvoreno: zbroj((r) => (r.otvoreno > 0.99 ? r.otvoreno : 0)), dospjelo: zbroj((r) => (r.dospjelo ? r.otvoreno : 0)), racuna: out.length, prijeDospijeca: zbroj((r) => (r.otvoreno > 0.99 && !r.dospjelo ? r.otvoreno : 0)) },
  };
}

// Plaće u knjizi ulaznih: retci BEZ broja računa ("Plaća HR -11/2026-Skupno", "Porezi i prirezi -11/2026", "DOPRINOSI HR -11/2026",
// "UKUPNO PLAĆA 11/2026" — zbroj, bez datuma). Po mjesecu obračuna: iznos = redak UKUPNO ako postoji, inače zbroj dijelova; datum = najčešći
// datum dijelova (dan isplate). Za plan novca (Kto stanje); izracunUlaznih ih ne vidi (nemaju broj).
const PLACA_KNJIGA = /^(pla[cć]a|porezi i prirezi|doprinos|ukupno pla[cć]a)/i;
function procitajPlaceKnjige(redovi = []) {
  const mj = new Map();
  (redovi || []).forEach((z, i) => {
    if (!Array.isArray(z) || i < 3) return;
    const opis = String(z[5] ?? "").trim();
    if (!PLACA_KNJIGA.test(opis) || String(z[6] ?? "").trim()) return;
    const iznos = r2(broj(z[3]) - broj(z[2]));
    const m = opis.match(/(\d{1,2})\s*\/\s*(\d{4})/);
    if (!iznos || !m) return;
    const k = `${m[2]}-${m[1].padStart(2, "0")}`;
    const o = mj.get(k) || { mjesec: k, ukupno: null, dijelovi: 0, datumi: {} };
    if (/^ukupno/i.test(opis)) o.ukupno = r2((o.ukupno || 0) + iznos);
    else { o.dijelovi = r2(o.dijelovi + iznos); const d = datumIz(z[0]); if (d) o.datumi[d] = (o.datumi[d] || 0) + 1; }
    mj.set(k, o);
  });
  return [...mj.values()].map((o) => ({
    mjesec: o.mjesec, iznos: o.ukupno ?? o.dijelovi,
    datum: Object.entries(o.datumi).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || "",
  })).filter((o) => o.iznos > 0).sort((a, b) => a.mjesec.localeCompare(b.mjesec));
}

module.exports = { datumIz, brojeviIzTeksta, procitajSpecifikaciju, izracunNaplate, procitajKnjiguUlaznih, izracunUlaznih, procitajPlaceKnjige };
