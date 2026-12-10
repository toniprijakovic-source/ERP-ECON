// Konplastove PRIMKE (backend/konplast-primke.js) u aplikaciji — čiste funkcije, bez Reacta (testovi: konplastPrimke.test.js).
//
// PRAVILO "jedan račun = jedan izvor troška" (odluka korisnika 10.12.2026.):
//  • primka ulazi u materijal projekta (po RN-u s primke) samo ako njezin račun NIJE ovjeren u ERP-u i ako je račun prije početka ovjere u ERP-u
//    (granica = "Preuzimanje od" u postavkama ovjere). Ovjereni račun ide kroz raspodjelu u ERP-u (vanjski troškovi), a od granice materijal
//    projekta čine ERP izdatnice (procjena) i ovjereni računi.
//  • ERP izdatnice PRIJE granice ne broje se za projekt koji ima primke — isti je materijal (kupljen na RN, pa izdan u ERP-u). Projekt bez primki
//    zadržava izdatnice (materijal sa skladišta). Zato se za takav projekt kod ovjerenog računa ne oduzima procjena izdatnice prije granice.
//  • pri ovjeri primka iz iste Konplast mape predlaže raspodjelu stavki računa (RN s primke) i upozori kad se raspodjela razlikuje.
import { kodRn, projektiPoKodu } from "./izlazniRacuni.js";
import { slicnostNaziva } from "./ulazniRacuni.js";

const BEZ_GRANICE = "9999-12-31";
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const datumPrimke = (p) => p.datumDokumenta || p.datum || "";

// Ulazi li primka u materijal projekta: { ulazi, razlog }
export function ulaziPrimka(primka, granica) {
  if (primka.statusRacuna === "Ovjeren") return { ulazi: false, razlog: "račun je ovjeren u ERP-u (trošak iz raspodjele)" };
  if (datumPrimke(primka) >= (granica || BEZ_GRANICE)) return { ulazi: false, razlog: "račun je nakon početka ovjere u ERP-u" };
  return { ulazi: true, razlog: "" };
}

// izdatnice = [{ projektId, datum, iznos, izvor, narudzbenicaId }] (iznos već izračunat). Vraća { poProjektu: Map(projektId → { primke, popisPrimki,
// izdatnice, izdatniceZanemarene, ukupno, koristiPrimke }), bezProjekta: { broj, iznos } (RN nije u ERP-u), granica }.
export function materijalZaZaradu({ projekti = [], primke = [], granica = "", izdatnice = [] } = {}) {
  const poKodu = projektiPoKodu(projekti);
  const G = granica || BEZ_GRANICE;
  const poProjektu = new Map();
  const red = (id) => poProjektu.get(id) || poProjektu.set(id, { primke: 0, popisPrimki: [], izdatnice: 0, izdatniceZanemarene: 0, ukupno: 0, koristiPrimke: false }).get(id);
  const bezProjekta = { broj: 0, iznos: 0 };
  (primke || []).forEach((p) => {
    const projekt = p.rn ? poKodu.get(kodRn(p.rn)) : null;
    const { ulazi, razlog } = ulaziPrimka(p, granica);
    if (!projekt) { if (ulazi && p.rn) { bezProjekta.broj++; bezProjekta.iznos += Number(p.iznos) || 0; } return; }
    const e = red(projekt.id);
    e.popisPrimki.push({ ...p, ulazi, razlog });
    if (ulazi) { e.primke += Number(p.iznos) || 0; e.koristiPrimke = true; }
  });
  (izdatnice || []).forEach((i) => {
    if (!i.projektId) return;
    const e = red(i.projektId);
    if ((i.datum || "") < G && e.koristiPrimke) e.izdatniceZanemarene += Number(i.iznos) || 0;
    else e.izdatnice += Number(i.iznos) || 0;
  });
  poProjektu.forEach((e) => {
    e.primke = r2(e.primke); e.izdatnice = r2(e.izdatnice); e.izdatniceZanemarene = r2(e.izdatniceZanemarene);
    e.ukupno = r2(e.primke + e.izdatnice);
    e.popisPrimki.sort((a, b) => String(datumPrimke(b)).localeCompare(String(datumPrimke(a))));
  });
  bezProjekta.iznos = r2(bezProjekta.iznos);
  return { poProjektu, bezProjekta, granica: granica || "" };
}

// Procjena koju ovjereni račun oduzima (stavka vezana uz narudžbenicu): za projekt koji koristi primke, a namjenski materijal s te
// narudžbenice izdan je prije granice, procjena je 0 — ta izdatnica se ne broji (materijal je u primci), pa račun ide cijeli.
export function procjenaZaZaradu(procjena, { materijal, izdatnice = [], granica = "" }) {
  const G = granica || BEZ_GRANICE;
  return (veza, projektId) => {
    const osnovna = procjena(veza, projektId);
    if (veza?.tip !== "nar" || !materijal.poProjektu.get(projektId)?.koristiPrimke) return osnovna;
    const izd = (izdatnice || []).filter((i) => i.izvor === "zaprimanje" && i.narudzbenicaId === veza.narudzbenicaId && i.projektId === projektId);
    return izd.length && izd.every((i) => (i.datum || "") < G) ? 0 : osnovna;
  };
}

// ---------- Ovjera: prijedlog raspodjele iz primke ----------
// primke = kontekst.primke ulaznog računa ([{ broj, rn, stavke: [{ naziv, kolicina, jm, iznos }] }]); projekti = [{ id, sifra }].
export function primkeSProjektom(primke, projekti) {
  const poKodu = projektiPoKodu(projekti);
  return (primke || []).map((p) => ({ ...p, projekt: p.rn ? poKodu.get(kodRn(p.rn)) || null : null }));
}

// Stavke bez dijelova dobivaju projekt s primke. SVE primke na istom projektu → sve stavke na njega; inače (više projekata, ili neka primka
// na RN koji nije među projektima za raspodjelu, npr. arhiviran) → svaka stavka računa na projekt stavke primke s istom količinom ili
// iznosom (svaka stavka primke najviše jednom), uz sličnost naziva kao prednost; stavka koja odgovara primci bez projekta ostaje prazna.
export function predloziIzPrimki(racun, primke, projekti, postojeca = []) {
  const sve = primkeSProjektom(primke, projekti).filter((p) => p.rn);
  const projektiPrimki = [...new Set(sve.filter((p) => p.projekt).map((p) => p.projekt.id))];
  const jedanZaSve = projektiPrimki.length === 1 && sve.every((p) => p.projekt);
  const stavkePrimki = sve.flatMap((p) => (p.stavke || []).map((s) => ({ ...s, projektId: p.projekt?.id || "" })));
  const iskoristeno = new Set();
  let predlozeno = 0;
  const raspodjela = (racun?.stavke || []).map((s) => {
    const stara = (postojeca || []).find((x) => x.rb === s.rb) || { rb: s.rb, veza: null, dijelovi: [] };
    if ((stara.dijelovi || []).length || !projektiPrimki.length) return stara;
    let projektId = jedanZaSve ? projektiPrimki[0] : "";
    if (!projektId) {
      let najbolja = -1, rezultat = 0;
      stavkePrimki.forEach((x, i) => {
        if (iskoristeno.has(i)) return;
        const kol = Math.abs((Number(x.kolicina) || 0) - (Number(s.kolicina) || 0)) <= Math.max(0.01, Math.abs(Number(s.kolicina) || 0) * 0.005);
        const izn = Math.abs((Number(x.iznos) || 0) - (Number(s.iznos) || 0)) <= Math.max(1, Math.abs(Number(s.iznos) || 0) * 0.01);
        if (!kol && !izn) return;
        const bod = (kol ? 3 : 0) + (izn ? 2 : 0) + Math.min(3, slicnostNaziva(s.naziv, x.naziv)) / 3;
        if (bod > rezultat) { rezultat = bod; najbolja = i; }
      });
      if (najbolja >= 0) { iskoristeno.add(najbolja); projektId = stavkePrimki[najbolja].projektId; }
    }
    if (!projektId) return stara;
    predlozeno++;
    return { ...stara, dijelovi: [{ odrediste: "projekt", projektId, opciId: "", kolicina: s.kolicina }] };
  });
  return { raspodjela, predlozeno };
}

// Upozorenja kad raspodjela ide na projekte kojih nema na primkama (knjigovodstvo je primku proknjižilo na drugi RN).
export function razlikeOdPrimki(raspodjela, primke, projekti) {
  const sp = primkeSProjektom(primke, projekti);
  const rnPrimki = new Set(sp.map((p) => kodRn(p.rn)).filter(Boolean));
  if (!rnPrimki.size) return [];
  const sifra = new Map((projekti || []).map((p) => [p.id, p.sifra]));
  const drugi = [...new Set((raspodjela || []).flatMap((x) => x.dijelovi || []).filter((d) => d.odrediste === "projekt" && d.projektId).map((d) => d.projektId))]
    .filter((id) => !rnPrimki.has(kodRn(sifra.get(id))));
  const poruke = drugi.map((id) => `Raspodjela ide na ${sifra.get(id) || "projekt"}, a Konplast primka je na RN ${[...rnPrimki].join(", ")} — provjerite s knjigovodstvom.`);
  const dijelovi = (raspodjela || []).flatMap((x) => x.dijelovi || []);
  const uErpu = sp.some((p) => p.projekt);
  if (uErpu && dijelovi.length && !dijelovi.some((d) => d.odrediste === "projekt")) poruke.push(`Raspodjela ne ide ni na jedan projekt, a Konplast primka je na RN ${[...rnPrimki].join(", ")} — provjerite s knjigovodstvom.`);
  return poruke;
}
