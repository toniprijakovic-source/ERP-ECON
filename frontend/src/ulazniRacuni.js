// Ulazni računi i ovjera — čista logika za aplikaciju (vidi backend/ulazni-racuni.js, gdje se ista pravila provjeravaju pri ovjeri).
// raspodjela = [{ rb, veza: null | { tip: "nar", narudzbenicaId, idx, pokriva } | { tip: "transport", transportId, pokriva },
//                 dijelovi: [{ odrediste: "projekt" | "opci" | "skladiste", projektId, opciId, kolicina }] }]
const EPS = 0.0005;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;

export const STATUSI_RACUNA = ["Čeka ovjeru", "Primjedba", "Ovjeren", "Odbačen"];

// Odredište kao jedna vrijednost za padajući izbornik: "p:<projektId>" | "o:<opciId>" | "s" | "".
export const kodOdredista = (d) => (d?.odrediste === "projekt" ? `p:${d.projektId || ""}` : d?.odrediste === "opci" ? `o:${d.opciId || ""}` : d?.odrediste === "skladiste" ? "s" : "");
export const odredisteIzKoda = (k) => (String(k).startsWith("p:") ? { odrediste: "projekt", projektId: String(k).slice(2), opciId: "" }
  : String(k).startsWith("o:") ? { odrediste: "opci", projektId: "", opciId: String(k).slice(2) }
    : k === "s" ? { odrediste: "skladiste", projektId: "", opciId: "" } : { odrediste: "", projektId: "", opciId: "" });

// Isti izračun kao na poslužitelju: iznos dijela = iznos stavke × udio količine; popust na razini računa razmjerno (zbroj = neto računa).
export function izracunajDijelove(racun, raspodjela) {
  const stavke = racun?.stavke || [];
  const zbrojStavki = stavke.reduce((a, s) => a + (Number(s.iznos) || 0), 0);
  const neto = Number(racun?.iznosi?.neto);
  const faktor = Math.abs(zbrojStavki) > EPS && Number.isFinite(neto) && Math.abs(neto) > EPS && Math.abs(neto - zbrojStavki) >= 0.005 && Math.abs(neto / zbrojStavki - 1) < 0.5 ? neto / zbrojStavki : 1;
  const out = [];
  for (const x of raspodjela || []) {
    const s = stavke.find((y) => y.rb === x.rb);
    if (!s) continue;
    const kol = Number(s.kolicina) || 0;
    (x.dijelovi || []).forEach((d, i) => {
      const udio = Math.abs(kol) < EPS ? (i === 0 ? 1 : 0) : (Number(d.kolicina) || 0) / kol;
      out.push({ rb: s.rb, i, odrediste: d.odrediste, projektId: d.projektId || "", opciId: d.opciId || "", kolicina: d.kolicina, jm: s.jm, naziv: s.naziv, veza: x.veza || null, sirovo: (Number(s.iznos) || 0) * udio * faktor });
    });
  }
  out.forEach((d) => { d.iznos = r2(d.sirovo); });
  const cilj = faktor !== 1 ? r2(neto) : r2(out.reduce((a, d) => a + d.sirovo, 0));
  const razlika = r2(cilj - out.reduce((a, d) => a + d.iznos, 0));
  if (out.length && Math.abs(razlika) > 0 && Math.abs(razlika) < 0.05 * out.length) {
    const najveci = out.reduce((m, d) => (Math.abs(d.sirovo) > Math.abs(m.sirovo) ? d : m), out[0]);
    najveci.iznos = r2(najveci.iznos + razlika);
  }
  out.forEach((d) => { delete d.sirovo; });
  return { dijelovi: out, faktor };
}

// Koliko je od stavke još neraspoređeno (u jedinici s računa).
export function preostaloStavke(stavka, x) {
  const kol = Number(stavka?.kolicina) || 0;
  if (Math.abs(kol) < EPS) return (x?.dijelovi || []).length ? 0 : 1;
  return r4(kol - (x?.dijelovi || []).reduce((a, d) => a + (Number(d.kolicina) || 0), 0));
}

// Greške prije ovjere (iste kao na poslužitelju, bez provjere postojanja narudžbenica).
export function greskeRaspodjele(racun, raspodjela, { projekti = [], opciRn = [] } = {}) {
  const g = [];
  for (const s of racun?.stavke || []) {
    const x = (raspodjela || []).find((y) => y.rb === s.rb);
    const oznaka = `Stavka ${s.rb}`;
    if (!x || !(x.dijelovi || []).length) { g.push(`${oznaka} nije raspoređena.`); continue; }
    x.dijelovi.forEach((d) => {
      if (!d.odrediste) g.push(`${oznaka}: odaberite kamo ide.`);
      else if (d.odrediste === "projekt" && !projekti.some((p) => p.id === d.projektId)) g.push(`${oznaka}: odaberite projekt.`);
      else if (d.odrediste === "opci" && !opciRn.some((o) => o.id === d.opciId)) g.push(`${oznaka}: odaberite opći RN.`);
    });
    const kol = Number(s.kolicina) || 0;
    if (Math.abs(kol) < EPS) { if (x.dijelovi.length !== 1) g.push(`${oznaka}: stavka bez količine ide cijela na jedno mjesto.`); }
    else if (Math.abs(preostaloStavke(s, x)) > Math.max(0.001, Math.abs(kol) * 1e-6)) g.push(`${oznaka}: raspoređeno ${r4(kol - preostaloStavke(s, x))} od ${r4(kol)}${s.jm ? ` ${s.jm}` : ""}.`);
  }
  return g;
}

// Cijeli račun (sve stavke, cijela količina) na jedno odredište; veze s narudžbenicom ostaju.
export const raspodjelaCijeloNa = (racun, odrediste, postojeca = []) => (racun?.stavke || []).map((s) => ({
  rb: s.rb, veza: (postojeca || []).find((x) => x.rb === s.rb)?.veza || null,
  dijelovi: [{ ...odrediste, kolicina: s.kolicina }],
}));

// ---------- Prijedlog veze stavki računa sa stavkama narudžbenice ----------
// Dimenzije i oznake iz naziva ("CIJEV 60X60X3 S235" ↔ "Kvadratna cijev 60×60×3"): podudaranje dimenzija vrijedi najviše, zatim riječi.
const normaliziraj = (t) => String(t || "").toUpperCase().replace(/[×*]/g, "X").replace(/(\d),(\d)/g, "$1.$2").replace(/\s*X\s*/g, "X");
const dimenzije = (t) => [...normaliziraj(t).matchAll(/\d+(?:\.\d+)?(?:X\d+(?:\.\d+)?)+/g)].map((m) => m[0]);
const rijeci = (t) => normaliziraj(t).split(/[^A-ZČĆŽŠĐ0-9.]+/).filter((w) => w.length >= 3 && !/^\d+(\.\d+)?$/.test(w));
export function slicnostNaziva(a, b) {
  const da = dimenzije(a), db = dimenzije(b);
  const zajDim = da.filter((x) => db.includes(x)).length;
  const ra = new Set(rijeci(a)), rb = rijeci(b);
  const zajRijeci = rb.filter((w) => ra.has(w)).length;
  if (da.length && db.length && !zajDim) return 0; // različite dimenzije = različit materijal
  return zajDim * 3 + zajRijeci;
}

// stavkeNarudzbenica = [{ narudzbenicaId, broj, idx, naziv, projektId, zaSkladiste }]; transporti = [{ id, broj, projektId }].
// Vraća prijedlog raspodjele: stavka → najsličnija stavka narudžbenice (svaka najviše jednom) i njezin projekt (ili skladište);
// račun prijevoznika s jednom narudžbom za transport → ta narudžba i njezin projekt. Postojeći dijelovi se ne diraju.
export function predloziRaspodjelu(racun, { stavkeNarudzbenica = [], transporti = [], postojeca = [] } = {}) {
  const iskoristeno = new Set();
  return (racun?.stavke || []).map((s) => {
    const stara = (postojeca || []).find((x) => x.rb === s.rb);
    if (stara && (stara.dijelovi || []).length) return stara;
    let najbolja = null, rezultat = 0;
    stavkeNarudzbenica.forEach((n) => {
      const k = `${n.narudzbenicaId}:${n.idx}`;
      if (iskoristeno.has(k)) return;
      const sl = slicnostNaziva(s.naziv, n.naziv);
      if (sl > rezultat) { rezultat = sl; najbolja = n; }
    });
    if (!najbolja && stavkeNarudzbenica.length === 1 && (racun.stavke || []).length === 1) najbolja = stavkeNarudzbenica[0];
    if (najbolja) {
      iskoristeno.add(`${najbolja.narudzbenicaId}:${najbolja.idx}`);
      const odr = najbolja.projektId ? { odrediste: "projekt", projektId: najbolja.projektId, opciId: "" } : najbolja.zaSkladiste ? { odrediste: "skladiste", projektId: "", opciId: "" } : null;
      return { rb: s.rb, veza: { tip: "nar", narudzbenicaId: najbolja.narudzbenicaId, idx: najbolja.idx, pokriva: 100 }, dijelovi: odr ? [{ ...odr, kolicina: s.kolicina }] : [] };
    }
    if (transporti.length === 1) {
      const t = transporti[0];
      return { rb: s.rb, veza: { tip: "transport", transportId: t.id, pokriva: 100 }, dijelovi: t.projektId ? [{ odrediste: "projekt", projektId: t.projektId, opciId: "", kolicina: s.kolicina }] : [] };
    }
    return stara || { rb: s.rb, veza: null, dijelovi: [] };
  });
}

// Zbroj po odredištu (ono što se knjiži po RN-u): [{ kod, odrediste, projektId, opciId, iznos }], redom po iznosu.
export function zbrojPoOdredistu(dijelovi) {
  const m = new Map();
  (dijelovi || []).forEach((d) => {
    const k = kodOdredista(d);
    const x = m.get(k) || { kod: k, odrediste: d.odrediste, projektId: d.projektId, opciId: d.opciId, iznos: 0 };
    x.iznos = r2(x.iznos + d.iznos);
    m.set(k, x);
  });
  return [...m.values()].sort((a, b) => Math.abs(b.iznos) - Math.abs(a.iznos));
}

// ---------- Trošak projekta iz ovjerenih računa ----------
// troskoviRacuna = /api/data: [{ racunId, broj, datum, dobavljacId, dobavljac, rb, naziv, projektId, kolicina, jm, iznos, veza }].
// Kad je stavka računa vezana uz stavku narudžbenice ili narudžbu za transport, projekt već ima procjenu (izdatnica / ručna stavka / transport),
// pa se dodaje samo RAZLIKA: iznos s računa − procjena × pokriva %. procjena(veza, projektId) daje procjenu te veze za taj projekt (ili 0).
export function troskoviRacunaProjekta(troskoviRacuna, projektId, procjena = () => 0) {
  const grupe = new Map();
  (troskoviRacuna || []).filter((t) => t.projektId === projektId).forEach((t) => {
    const k = `${t.racunId}:${t.rb}`;
    const g = grupe.get(k) || { ...t, iznos: 0 };
    g.iznos += Number(t.iznos) || 0;
    grupe.set(k, g);
  });
  return [...grupe.values()].map((g) => {
    const pr = g.veza ? (Number(procjena(g.veza, projektId)) || 0) * ((g.veza.pokriva ?? 100) / 100) : 0;
    const iznos = r2(g.iznos - pr);
    return {
      id: `ur-${g.racunId}-${g.rb}`, datum: g.datum, dobavljacId: g.dobavljacId || null, iznos, izRacuna: true, racunId: g.racunId,
      opis: g.veza ? `Račun ${g.broj} (${g.dobavljac}) — ${g.naziv}: razlika prema procjeni (${r2(g.iznos)} − ${r2(pr)})` : `Račun ${g.broj} (${g.dobavljac}) — ${g.naziv}`,
    };
  }).filter((x) => Math.abs(x.iznos) >= 0.005);
}

// ---------- Opći RN-ovi iz "Popis RN-a.xls" (list 1, odjeljak "Grupa 1") ----------
// redovi = XLSX.utils.sheet_to_json(list, { header: 1 }). Šifra u stupcu A (npr. 06-01-02, 001-05, 02-), naziv u B. Redak "NN-" s nazivom je
// naslov skupine (i sam je opći RN). Ista šifra s različitim nazivom (npr. 01-08 dvaput) ostaje kao dva zapisa s različitim id-om.
const sazetakTeksta = (t) => { let h = 5381; for (const c of String(t)) h = ((h * 33) ^ c.codePointAt(0)) >>> 0; return h.toString(36).slice(0, 5); };
export function opciRnIzExcela(redovi) {
  const out = [];
  let unutra = false, grupa = "";
  for (const r of redovi || []) {
    const a = String(r?.[0] ?? "").trim(), b = String(r?.[1] ?? "").replace(/\s+/g, " ").trim();
    if (/^grupa\s*1/i.test(a)) { unutra = true; continue; }
    if (/^grupa\s*\d/i.test(a)) { if (unutra) break; continue; }
    if (!unutra || !/^\d{1,3}(-\d{0,3}){0,3}$/.test(a)) continue;
    if (/-$/.test(a)) grupa = b ? `${a} ${b}` : "";
    if (!b) continue;
    const sifra = a.replace(/-$/, "");
    out.push({ id: `opc-${sifra.replace(/[^0-9-]/g, "")}-${sazetakTeksta(b)}`, sifra, naziv: b.slice(0, 160), grupa: grupa.slice(0, 120) });
  }
  const vidjeni = new Set();
  return out.filter((o) => !vidjeni.has(o.id) && vidjeni.add(o.id));
}
