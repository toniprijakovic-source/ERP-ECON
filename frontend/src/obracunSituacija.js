// Obračun po situacijama (Aufmaß / Abrechnung) za projekte koji se kupcu naplaćuju po obračunskim listovima (njemački kupci i sl.).
// Zamjenjuje Excel "<RN>_Aufmaß, Abrechnungsblatt.xls" u mapi projekta: ugovor (pozicije s jediničnim cijenama), Nachträge i obračunski
// listovi I, II, III … s KUMULATIVNIM količinama i % gotovosti. Iznos računa = ukupno ovog lista − ukupno prethodnog ("Bis jetzt fakturiert").
// Čiste funkcije (testiraju se bez preglednika); podaci se spremaju na poslužitelju (backend/obracun.js), PDF radi pdfObracuna.js.
//
// Oblik dokumenta:
//   { zaglavlje: [{ oznaka: "BV:", tekst }], auftraggeber, napomena,
//     grupe: [{ id, naziv, vrsta: "ugovor" | "nachtrag", broj, datum, popustPct, stavke: [{ id, tip: "stavka" | "naslov", pozicija, opis, jm, cijena, kolicina }] }],
//     listovi: [{ id, rb, datum, konacni, status, datumPotvrde, potvrdio, racunBroj, racunDatum, racunIznos, napomena, odbijeniRacuni, redovi: { [stavkaId]: [{ kolicina, posto, dodatak }] }, snimka }] }
// "kolicina" na stavci grupe = ugovorena količina; na redu lista = obračunata (kumulativno do tog lista). posto = Fertig % (0–100).
// Fakturirani list nosi "snimku" (izračunate linije i zbrojeve u trenutku fakturiranja) — kasnija promjena cijene u ugovoru ga ne mijenja —
// i stvarni iznos računa (racunIznos); "Bis jetzt fakturiert" sljedećeg lista računa se iz stvarno fakturiranog, ne iz izračuna.
//
// Pravila njemačkih kupaca od 2027. (račun tek nakon usuglašavanja s Bauleitungom; neispravan račun kupac ne skraćuje nego ga vraća, a ispravak
// ide pod NOVIM brojem): "Potvrđeno" traži tko je iz Bauleitunga potvrdio i kada, "Fakturirano" se može samo iz "Potvrđeno", a "Račun odbijen"
// samo s fakturiranog lista — račun ide u povijest odbijenih (odbijeniRacuni: [{ broj, datum, iznos, odbijeno, razlog, zabiljezio }]), list se
// otključava za ispravak i ponovno ide na potvrdu. Odbijeni račun više ne ulazi u "Bis jetzt fakturiert". Poslužitelj (backend/obracun.js) provjerava isto.

// Zaokruživanje na cent kao u Excelu (pola od nule): 1,005 → 1,01; -1,005 → -1,01 (izbjegava grešku binarnog zapisa 1,005 × 100 = 100,4999…).
export const r2 = (n) => { const x = Number(n) || 0; const a = Math.abs(x); if (a >= 1e15) return x; if (a < 1e-6) return 0; return Math.sign(x) * Number(`${Math.round(Number(`${a}e2`))}e-2`); };
const broj = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const noviId = (prefiks = "ob") => `${prefiks}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export const STATUSI_LISTA = [
  { key: "nacrt", naziv: "Nacrt", boja: "var(--ink-soft)" },
  { key: "poslano", naziv: "Poslano kupcu", boja: "var(--steel)" },
  { key: "potvrdjeno", naziv: "Potvrđeno", boja: "var(--green)" },
  { key: "fakturirano", naziv: "Fakturirano", boja: "var(--ink)" },
  { key: "odbijeno", naziv: "Račun odbijen – ispravak", boja: "var(--rust)" },
];
const brojRacunaKljuc = (v) => String(v || "").replace(/\s+/g, "").toLowerCase();

// Statusi u koje list smije prijeći (za izbornik): { key, naziv, moze, razlog }.
export function dostupniStatusi(list) {
  const trenutni = list?.status || "nacrt";
  return STATUSI_LISTA.map((s) => {
    let razlog = "";
    if (s.key === "fakturirano" && !["potvrdjeno", "fakturirano"].includes(trenutni)) razlog = "najprije potvrda Bauleitunga (Potvrđeno)";
    if (s.key === "odbijeno" && !["fakturirano", "odbijeno"].includes(trenutni)) razlog = "samo za fakturirani list";
    return { key: s.key, naziv: s.naziv, moze: !razlog, razlog };
  });
}
export const nazivStatusa = (k) => STATUSI_LISTA.find((s) => s.key === k)?.naziv || "Nacrt";

export function rimski(n) {
  let x = Math.floor(broj(n));
  if (x <= 0) return "";
  const t = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, s] of t) while (x >= v) { out += s; x -= v; }
  return out;
}

// Novi, prazan obračun za projekt: zaglavlje kao u dosadašnjim Excelima (BV, broj narudžbe kupca, vrsta radova) i glavni ugovor bez stavki.
export function prazanObracun({ projekt, kupac } = {}) {
  return {
    zaglavlje: [
      { oznaka: "BV:", tekst: String(projekt?.naziv || "") },
      { oznaka: "Auftrags-Nr.:", tekst: "" },
      { oznaka: "Gewerk:", tekst: "" },
    ],
    auftraggeber: String(kupac?.naziv || ""),
    napomena: "",
    grupe: [{ id: noviId("gr"), naziv: "Hauptauftrag", vrsta: "ugovor", broj: "", datum: "", popustPct: 0, stavke: [] }],
    listovi: [],
  };
}

export const sveStavke = (obracun) => (obracun?.grupe || []).flatMap((g) => (g.stavke || []).filter((s) => s.tip !== "naslov").map((s) => ({ ...s, grupaId: g.id })));

// Ugovoreno po grupi: bruto = Σ zaokruženo(količina × cijena), popust = bruto × popust %, neto = bruto − popust.
export function ugovorObracuna(obracun) {
  const grupe = (obracun?.grupe || []).map((g) => {
    const bruto = r2((g.stavke || []).filter((s) => s.tip !== "naslov").reduce((a, s) => a + r2(broj(s.kolicina) * broj(s.cijena)), 0));
    const popust = r2(bruto * broj(g.popustPct) / 100);
    return { id: g.id, naziv: g.naziv, vrsta: g.vrsta, broj: g.broj, datum: g.datum, popustPct: broj(g.popustPct), bruto, popust, neto: r2(bruto - popust) };
  });
  const z = (k) => r2(grupe.reduce((a, g) => a + g[k], 0));
  return { grupe, bruto: z("bruto"), popust: z("popust"), neto: z("neto") };
}

// Ugovorena vrijednost za naručeno, prijedlog avansa i odbitak avansa: ručno upisan iznos ugovora (obracun.ugovorenaVrijednost, kad se ugovor
// ne poklapa sa zbrojem ugovorenih količina × cijena), inače ugovor + Nachträge po stavkama (neto nakon popusta).
export const rucnaVrijednostUgovora = (obracun) => (broj(obracun?.ugovorenaVrijednost) > 0 ? r2(obracun.ugovorenaVrijednost) : 0);
export const ugovorenaVrijednost = (obracun) => rucnaVrijednostUgovora(obracun) || ugovorObracuna(obracun).neto;

const poRb = (listovi) => [...(listovi || [])].sort((a, b) => broj(a.rb) - broj(b.rb));
export const sortiraniListovi = (obracun) => poRb(obracun?.listovi);
export const prethodniList = (obracun, list) => poRb(obracun?.listovi).filter((l) => broj(l.rb) < broj(list?.rb)).slice(-1)[0] || null;

// Izračun jednog lista: po grupi linije (svaki red stavke = jedna linija: količina × E.P. × Fertig %), zbroj grupe, ukupno (kumulativno),
// prethodno (ukupno prethodnog lista) i iznos ovog računa. Stavka bez redova daje jednu nultu liniju (kao u Excelu — vidi se cijeli ugovor).
// Iznos linije se ne zaokružuje (kao u obračunskom listu); zaokružuju se zbrojevi, a iznos računa je razlika zaokruženih zbrojeva.
// Popust grupe (Nachlass, g.popustPct — isti kao u ugovoru) oduzima se od zbroja grupe: grupa { zbroj (stavke), popustPct, popust, neto };
// ukupno = Σ neto (kumulativno nakon popusta), ukupnoBruto = Σ zbroj. Ugovor i avans su već nakon popusta, pa su usporedivi s listom.
export function izracunLista(obracun, list) {
  if (list?.snimka && list.status === "fakturirano") return list.snimka;
  const redovi = list?.redovi || {};
  const grupe = (obracun?.grupe || []).map((g) => {
    const linije = [];
    (g.stavke || []).forEach((s) => {
      if (s.tip === "naslov") { linije.push({ tip: "naslov", pozicija: s.pozicija || "", opis: s.opis || "" }); return; }
      const r = Array.isArray(redovi[s.id]) && redovi[s.id].length ? redovi[s.id] : [{ kolicina: 0, posto: 0, dodatak: "" }];
      r.forEach((red, i) => {
        const kolicina = broj(red.kolicina), posto = broj(red.posto), cijena = broj(s.cijena);
        linije.push({ tip: "stavka", stavkaId: s.id, prvi: i === 0, pozicija: s.pozicija || "", opis: s.opis || "", dodatak: red.dodatak || "", jm: s.jm || "", cijena, kolicina, posto, iznos: kolicina * cijena * posto / 100, ugovorKol: broj(s.kolicina) });
      });
    });
    const zbroj = r2(linije.reduce((a, l) => a + (l.iznos || 0), 0));
    const popustPct = broj(g.popustPct);
    const popust = popustPct > 0 ? r2(zbroj * popustPct / 100) : 0;
    return { id: g.id, naziv: g.naziv || "", vrsta: g.vrsta, linije, zbroj, popustPct, popust, neto: r2(zbroj - popust) };
  });
  const ukupno = r2(grupe.reduce((a, g) => a + g.neto, 0));
  const ukupnoBruto = r2(grupe.reduce((a, g) => a + g.zbroj, 0));
  const prev = prethodniList(obracun, list);
  const prethodno = prev ? kumulativnoFakturirano(obracun, prev) : 0;
  return { grupe, ukupno, ukupnoBruto, popust: r2(ukupnoBruto - ukupno), prethodno, iznos: r2(ukupno - prethodno) };
}
// Tekst popusta grupe za ispis: "abzgl. 1,00 % Nachlass".
export const tekstPopustaGrupe = (g) => `abzgl. ${Number(g?.popustPct || 0).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} % Nachlass`;

// "Bis jetzt fakturiert" nakon lista: kod fakturiranog lista = njegovo "prethodno" + STVARNI iznos računa (racunIznos, upisan pri fakturiranju;
// može se razlikovati od izračuna, npr. ispravljeni račun), inače ukupno lista (pretpostavka da će se fakturirati kako je izračunato).
export function kumulativnoFakturirano(obracun, list) {
  const iz = izracunLista(obracun, list);
  if (list?.status !== "fakturirano") return iz.ukupno;
  const racun = Number(list.racunIznos);
  return r2(iz.prethodno + (list.racunIznos !== undefined && list.racunIznos !== "" && Number.isFinite(racun) ? racun : iz.iznos));
}

// Snimka za fakturirani list (sve što PDF i zbrojevi trebaju, bez veze na trenutne cijene ugovora).
export const snimkaLista = (obracun, list) => JSON.parse(JSON.stringify(izracunLista(obracun, { ...list, snimka: null, status: "nacrt" })));

// Obračunata količina stavke na listu: Σ količina × % (npr. 8 kom × 80 % + 42 kom × 95 %) — za usporedbu s ugovorom gleda se samo količina.
export const kolicinaNaListu = (list, stavkaId) => r2((list?.redovi?.[stavkaId] || []).reduce((a, r) => a + broj(r.kolicina), 0));

// Narudžbe kupca (Auftrag-Nr.) na koje se odnose stavke lista: grupe (glavni ugovor, Nachträge) koje na listu imaju obračunatu količinu
// (ako nijedna nema, sve grupe). Broj je auftragNr grupe; glavnom ugovoru bez broja vrijedi redak zaglavlja "Auftrags-Nr.".
// Isti broj u više grupa navodi se jednom. Vraća [{ broj, nazivi: [naziv grupe, …] }].
export const jeRedakAuftraga = (z) => /auftrag|bestell/i.test(String(z?.oznaka || ""));
// Zaglavlje dokumenata iz projekta (Osnovni podaci: Bauvorhaben, Gewerk, Kostenstelle, Gewerkenummer; od 16.12.2026.): upisano u projektu ima
// prednost pred zaglavljem obračuna, bez upisa ostaje kao dosad. KST (Kostenstelle-Gewerkenummer) ide ispod BV kad obračun nema redak Auftrags-Nr.
export function zaglavljeSProjektom(zaglavlje, projekt) {
  const t = (v) => String(v ?? "").trim();
  const z = (zaglavlje || []).map((r) => ({ ...r }));
  const jeBv = (r) => /^\s*(bv|bauvorhaben)\b/i.test(r.oznaka || "");
  const bv = t(projekt?.bv), gewerk = t(projekt?.gewerk);
  if (bv) { const i = z.findIndex(jeBv); if (i >= 0) z[i].tekst = bv; else z.unshift({ oznaka: "BV:", tekst: bv }); }
  if (gewerk) { const i = z.findIndex((r) => /^\s*gewerk(?!e?nummer)/i.test(r.oznaka || "")); if (i >= 0) z[i].tekst = gewerk; else z.push({ oznaka: "Gewerk:", tekst: gewerk }); }
  const kst = [t(projekt?.kostenstelle), t(projekt?.gewerkenummer)].filter(Boolean).join("-");
  if (kst && !z.some((r) => (jeRedakAuftraga(r) || /^\s*kst\b/i.test(r.oznaka || "")) && t(r.tekst))) z.splice(z.findIndex(jeBv) + 1, 0, { oznaka: "KST:", tekst: kst });
  return z;
}
export function nalogaNaListu(obracun, list) {
  const iz = izracunLista(obracun, list);
  const aktivne = new Set(iz.grupe.filter((g) => g.linije.some((l) => l.tip === "stavka" && broj(l.kolicina))).map((g) => g.id));
  const izZaglavlja = String(((obracun?.zaglavlje || []).find((z) => jeRedakAuftraga(z) && String(z?.tekst || "").trim()) || {}).tekst || "").trim();
  const rezultat = [];
  (obracun?.grupe || []).filter((g) => !aktivne.size || aktivne.has(g.id)).forEach((g) => {
    const b = String(g.auftragNr || "").trim() || (g.vrsta === "ugovor" ? izZaglavlja : "");
    if (!b) return;
    const postoji = rezultat.find((x) => x.broj === b);
    if (postoji) postoji.nazivi.push(g.naziv || ""); else rezultat.push({ broj: b, nazivi: [g.naziv || ""] });
  });
  return rezultat;
}
// Tekst za zaglavlje lista: jedan nalog = samo broj; više naloga = "4500-1 (Hauptauftrag); 4500-2 (Nachtrag 01)".
export const tekstNaloga = (nalozi) => (nalozi.length === 1 ? nalozi[0].broj : nalozi.map((n) => `${n.broj}${n.nazivi.filter(Boolean).length ? ` (${n.nazivi.filter(Boolean).join(", ")})` : ""}`).join("; "));

// Novi list kopira redove zadnjeg lista (kumulativno: sljedeći obračun kreće od dosadašnjeg stanja), redni broj +1, status nacrt.
export function noviList(obracun, datum) {
  const listovi = poRb(obracun?.listovi);
  const zadnji = listovi.slice(-1)[0];
  const redovi = zadnji ? JSON.parse(JSON.stringify(zadnji.redovi || {})) : {};
  return { id: noviId("ls"), rb: (zadnji ? broj(zadnji.rb) : 0) + 1, datum: datum || "", konacni: false, status: "nacrt", datumPotvrde: "", racunBroj: "", racunDatum: "", napomena: "", redovi };
}

// Prijelaz statusa lista. Fakturirano zamrzava snimku; povratak s fakturiranog briše snimku. Vraća novi list ili { greska }.
// dodatno: potvrdio, datumPotvrde (Potvrđeno); racunBroj, racunDatum, racunIznos (Fakturirano); odbijeno, razlog, zabiljezio (Račun odbijen).
export function promijeniStatus(obracun, list, status, dodatno = {}) {
  if (!STATUSI_LISTA.some((s) => s.key === status)) return { greska: "Nepoznat status." };
  const prije = list?.status || "nacrt";
  const { odbijeno, razlog, zabiljezio, ...ostalo } = dodatno;
  const novi = { ...list, ...ostalo, status };
  const povijest = Array.isArray(list?.odbijeniRacuni) ? list.odbijeniRacuni : [];
  if (status === "potvrdjeno" && !["potvrdjeno", "fakturirano"].includes(prije) && (!String(novi.potvrdio || "").trim() || !novi.datumPotvrde)) {
    return { greska: "Upišite tko je iz Bauleitunga potvrdio obračun i datum potvrde." };
  }
  if (status === "odbijeno") {
    if (prije === "odbijeno") return { list: novi };
    if (prije !== "fakturirano") return { greska: "„Račun odbijen” može se označiti samo na fakturiranom listu." };
    if (!String(razlog || "").trim()) return { greska: "Upišite razlog odbijanja računa (što je kupac naveo)." };
  }
  if (status === "fakturirano") {
    if (prije !== "fakturirano" && prije !== "potvrdjeno") return { greska: "Račun se izdaje tek nakon potvrde Bauleitunga — najprije spremite list kao „Potvrđeno”." };
    if (!String(novi.racunBroj || "").trim()) return { greska: "Upišite broj računa." };
    if (povijest.some((o) => brojRacunaKljuc(o.broj) === brojRacunaKljuc(novi.racunBroj))) return { greska: `Račun ${novi.racunBroj} je odbijen — ispravljeni račun mora imati novi broj.` };
    const prev = prethodniList(obracun, list);
    if (prev && prev.status !== "fakturirano") return { greska: `Najprije označite fakturiranim list ${rimski(prev.rb)}.` };
    novi.snimka = snimkaLista(obracun, list);
    const upisano = dodatno.racunIznos;
    novi.racunIznos = upisano === undefined || upisano === "" || !Number.isFinite(Number(upisano)) ? novi.snimka.iznos : r2(upisano);
  } else {
    const kasniji = poRb(obracun?.listovi).filter((l) => broj(l.rb) > broj(list.rb) && l.status === "fakturirano");
    if (list.status === "fakturirano" && kasniji.length) return { greska: `List ${rimski(kasniji[0].rb)} je već fakturiran — vratite najprije njega.` };
    if (status === "odbijeno") {
      novi.odbijeniRacuni = [...povijest, { broj: list.racunBroj, datum: list.racunDatum || "", iznos: broj(list.racunIznos), odbijeno: odbijeno || "", razlog: String(razlog).trim(), zabiljezio: zabiljezio || "" }];
      novi.racunBroj = "";
      novi.racunDatum = "";
    }
    delete novi.snimka;
    delete novi.racunIznos;
  }
  return { list: novi };
}

// Pregled obračuna: naručeno (ugovor + Nachträge, nakon popusta), obračunato i fakturirano kumulativno, upozorenja.
export function sazetakObracuna(obracun) {
  const ugovor = ugovorObracuna(obracun);
  const listovi = poRb(obracun?.listovi);
  const zadnji = listovi.slice(-1)[0] || null;
  const zadnjiFakt = listovi.filter((l) => l.status === "fakturirano").slice(-1)[0] || null;
  const obracunato = zadnji ? izracunLista(obracun, zadnji).ukupno : 0;
  const fakturirano = zadnjiFakt ? kumulativnoFakturirano(obracun, zadnjiFakt) : 0;
  const upozorenja = [];
  listovi.filter((l) => l.status === "odbijeno").forEach((l) => {
    const o = (l.odbijeniRacuni || []).slice(-1)[0];
    upozorenja.push({ vrsta: "odbijeno", listId: l.id, tekst: `List ${rimski(l.rb)}: račun ${o?.broj || ""} je odbijen${o?.razlog ? ` („${o.razlog}”)` : ""} — ispravite obračun, potvrdite ga s Bauleitungom i izdajte novi račun s novim brojem.` });
  });
  if (zadnji) {
    (obracun.grupe || []).filter((g) => g.vrsta === "nachtrag").forEach((g) => {
      const stavke = (g.stavke || []).filter((s) => s.tip !== "naslov");
      if (stavke.length && stavke.every((s) => kolicinaNaListu(zadnji, s.id) === 0)) upozorenja.push({ vrsta: "nachtrag", tekst: `${g.naziv || "Nachtrag"}${g.broj ? ` (${g.broj})` : ""} je naručen, a još nije obračunat ni na jednom listu.` });
    });
    sveStavke(obracun).forEach((s) => {
      const k = kolicinaNaListu(zadnji, s.id);
      if (broj(s.kolicina) > 0 && k > broj(s.kolicina) + 1e-9) upozorenja.push({ vrsta: "vise", tekst: `${s.pozicija ? `${s.pozicija} ` : ""}${String(s.opis || "").slice(0, 60)}: obračunato ${fmtBroj(k)} ${s.jm || ""}, ugovoreno ${fmtBroj(s.kolicina)} ${s.jm || ""}.` });
    });
  }
  const rucno = rucnaVrijednostUgovora(obracun);
  return { ugovor, naruceno: rucno || ugovor.neto, narucenoRucno: !!rucno, narucenoPoStavkama: ugovor.neto, narucenoBruto: ugovor.bruto, obracunato, fakturirano, zadnji, zadnjiFakt, brojListova: listovi.length, upozorenja };
}

const fmtBroj = (n) => (Math.round(broj(n) * 1000) / 1000).toLocaleString("hr-HR");

// Broj iz teksta: "1.234,56" / "1234,56" / "1234.56" / "14 475,12 €".
export function citajBroj(t) {
  let s = String(t ?? "").replace(/[€\s ]/g, "").replace(/[^0-9,.-]/g, "");
  if (!s) return 0;
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (s.includes(",")) s = s.replace(",", ".");
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

// Stavke zalijepljene iz Excela (redovi odvojeni novim retkom, stupci tabulatorom): Pozicija | Opis | JM | Količina | Jed. cijena.
// Red bez količine i cijene postaje naslov (npr. "01.04. Treppenhäuser"). Prazni redovi i zaglavlje ("Pos", "Opis") se preskaču.
export function stavkeIzExcela(tekst) {
  const out = [];
  String(tekst || "").split(/\r?\n/).forEach((linija) => {
    if (!linija.trim()) return;
    const c = linija.split("\t").map((x) => x.trim());
    const [pozicija = "", opis = "", jm = "", kol = "", cij = ""] = c;
    if (/^(pos|pozicija)\b/i.test(pozicija) && /opis|beschreibung|leistung/i.test(opis)) return;
    if (!opis && !pozicija) return;
    const kolicina = citajBroj(kol), cijena = citajBroj(cij);
    if (!kol && !cij) out.push({ id: noviId("st"), tip: "naslov", pozicija, opis, jm: "", cijena: 0, kolicina: 0 });
    else out.push({ id: noviId("st"), tip: "stavka", pozicija, opis, jm, cijena, kolicina });
  });
  return out;
}

// Osnovna provjera prije spremanja (poslužitelj ponavlja i oblik i granice).
export function greskeObracuna(obracun) {
  const g = [];
  const ids = new Set();
  (obracun?.grupe || []).forEach((gr) => (gr.stavke || []).forEach((s) => { if (ids.has(s.id)) g.push("Dvije stavke imaju isti id."); ids.add(s.id); }));
  const rb = (obracun?.listovi || []).map((l) => broj(l.rb));
  if (new Set(rb).size !== rb.length) g.push("Dva obračunska lista imaju isti redni broj.");
  (obracun?.listovi || []).forEach((l) => Object.values(l.redovi || {}).flat().forEach((r) => { if (broj(r.posto) < 0 || broj(r.posto) > 100) g.push(`List ${rimski(l.rb)}: Fertig % mora biti između 0 i 100.`); }));
  return [...new Set(g)];
}

// Naziv lista za ekran i PDF: "Abrechnung III" / "Schlussrechnung (Abrechnung VI)".
export const nazivLista = (list) => (list?.konacni ? `Schlussrechnung (${rimski(list.rb)})` : `${rimski(list?.rb)}`);

// ---------- Avans (A-Konto Rechnung) i razmjerni odbitak ----------
// Avans (obracun.vorauszahlungen): postotak ugovorene vrijednosti (prijedlog) ili ručno upisan iznos; račun izdaje kolegica u Konplastu (avansni
// račun, broj npr. 9/1/3), a ERP iz toga radi njemački A-Konto Rechnung (pdfAkonto.js) i XRechnung (most). Odbija se razmjerno napretku — isto
// pravilo kao Zahlungsspezifikacija u mostu (most/lib/kumulativ.js): avans do kumulativa S = min(V, V × S / G), odbitak računa = razlika prema
// prethodnom kumulativu. V = zbroj izdanih avansa (s brojem računa), G = ugovorena vrijednost (naručeno neto; bez ugovora → osnovica avansa).
export const ZADANI_POSTOTAK_AVANSA = 30;
export const iznosAvansa = (osnovica, postotak) => r2(broj(osnovica) * broj(postotak) / 100);
export function noviAvans(obracun, datum, opis = "") {
  const postojeci = obracun?.vorauszahlungen || [];
  const osnovica = ugovorenaVrijednost(obracun);
  return { id: noviId("av"), rb: postojeci.reduce((m, v) => Math.max(m, broj(v.rb)), 0) + 1, datum: datum || "", opis, osnovica, postotak: ZADANI_POSTOTAK_AVANSA, iznos: iznosAvansa(osnovica, ZADANI_POSTOTAK_AVANSA), rucno: false, zahlungsziel: "", racunBroj: "", napomena: "" };
}
// Postotak koji odgovara ručno upisanom iznosu (za prikaz "Menge" na A-Konto računu).
export const postotakAvansa = (v) => (broj(v?.osnovica) > 0 ? Math.round(broj(v.iznos) / broj(v.osnovica) * 10000) / 100 : 0);
export const izdaniAvansi = (obracun) => (obracun?.vorauszahlungen || []).filter((v) => String(v.racunBroj || "").trim());
export const zbrojAvansa = (obracun) => r2(izdaniAvansi(obracun).reduce((a, v) => a + broj(v.iznos), 0));
// Avansi izdani prije ovoga (za "Bis jetzt fakturiert" na sljedećem A-Konto računu).
export const prijasnjiAvansi = (obracun, avans) => r2((obracun?.vorauszahlungen || []).filter((v) => v.id !== avans?.id && broj(v.rb) < broj(avans?.rb) && String(v.racunBroj || "").trim()).reduce((a, v) => a + broj(v.iznos), 0));

// Odbitak avansa na obračunskom listu: { kumulativ, odbitak, iznos (ovaj račun), zaPlatiti, odbijenoUkupno } ili null kad avansa nema.
export function odbitakAvansa(obracun, list) {
  const V = zbrojAvansa(obracun);
  if (!(V > 0)) return null;
  const G = ugovorenaVrijednost(obracun) || broj(izdaniAvansi(obracun)[0]?.osnovica);
  if (!(G > 0)) return null;
  const avansDo = (S) => r2(Math.min(V, (V * S) / G));
  const prev = prethodniList(obracun, list);
  const prethodniKum = prev ? kumulativnoFakturirano(obracun, prev) : 0;
  const kumulativ = kumulativnoFakturirano(obracun, list);
  const iznos = r2(kumulativ - prethodniKum);
  // Schlussrechnung (konačni list) odbija sav preostali avans — isto kao most (kumulativ.js, schluss).
  const odbijenoUkupno = list?.konacni ? V : avansDo(kumulativ);
  const odbitak = r2(odbijenoUkupno - avansDo(prethodniKum));
  return { kumulativ, iznos, odbitak, zaPlatiti: r2(iznos - odbitak), odbijenoUkupno, avans: V };
}

// ---------- Zahlungsspezifikation (Fakture-IZVOZ, str. 2 Rechnunga) ----------
// Isti izgled i brojevi kao dosadašnji Word (npr. Rechnung 138/1/8): A = priznata izvedba (kumulativ − odbijeni avans + avans), B = plaćeno
// (A-Konto računi + za platiti po prijašnjim računima), Rest zu Zahlen = A − B = za platiti po ovom računu. Pravilo odbitka je isto kao u mostu
// (backend/obracun.js → kumulativZaMost), pa se PDF i XRechnung slažu. iznosRacuna = iznos računa iz Konplasta (inače iznos lista).
// Vraća null kad nema ni avansa ni prijašnjih računa (tada Rechnung nema drugu stranicu).
export function zahlungsspezifikacija(obracun, list, iznosRacuna) {
  const avansi = [...izdaniAvansi(obracun)].sort((a, b) => broj(a.rb) - broj(b.rb));
  const V = zbrojAvansa(obracun);
  let G = ugovorenaVrijednost(obracun) || broj(avansi[0]?.osnovica);
  if (!(G > 0)) G = V > 0 ? V : 1;
  const avansDo = (S) => (V > 0 ? r2(Math.min(V, (V * S) / G)) : 0);
  const prijasnji = poRb(obracun?.listovi).filter((l) => l.status === "fakturirano" && broj(l.rb) < broj(list?.rb));
  if (!(V > 0) && !prijasnji.length) return null;
  const racuni = [];
  let kum = 0;
  prijasnji.forEach((l) => {
    const iznos = r2(l.racunIznos !== undefined && l.racunIznos !== "" ? l.racunIznos : izracunLista(obracun, l).iznos);
    const prije = kum;
    kum = r2(kum + iznos);
    const odbitak = l.konacni ? r2(V - avansDo(prije)) : r2(avansDo(kum) - avansDo(prije));
    racuni.push({ broj: l.racunBroj || "", datum: l.racunDatum || "", iznos: r2(iznos - odbitak) });
  });
  const iznos = r2(iznosRacuna !== undefined && iznosRacuna !== null && iznosRacuna !== "" ? iznosRacuna : izracunLista(obracun, list).iznos);
  const kumulativ = r2(kum + iznos);
  const odbijenoUkupno = list?.konacni ? V : avansDo(kumulativ);
  const odbitak = r2(odbijenoUkupno - avansDo(kum));
  const aconto = avansi.map((v) => ({ broj: v.racunBroj, datum: v.datum || "", iznos: r2(v.iznos) }));
  const A = r2(kumulativ - odbijenoUkupno + V);
  const B = r2(aconto.reduce((a, x) => a + x.iznos, 0) + racuni.reduce((a, x) => a + x.iznos, 0));
  return {
    ugovor: r2(G), avans: V, postotak: V > 0 ? Math.round((V / G) * 10000) / 100 : 0, kumulativ, odbijenoUkupno, neto: r2(kumulativ - odbijenoUkupno),
    A, aconto: aconto.map((x, i) => ({ ...x, oznaka: `R${i + 1}` })), racuni: racuni.map((x, i) => ({ ...x, oznaka: `R${aconto.length + i + 1}` })), B,
    rest: r2(A - B), iznos, odbitak, zaPlatiti: r2(iznos - odbitak), prethodniKum: kum,
  };
}
