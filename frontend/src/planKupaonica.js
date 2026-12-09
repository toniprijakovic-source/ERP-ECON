// Plan proizvodnje kupaonica (kupčev tjedni PDF, čita ga poslužitelj — backend/kupaonice-plan.js) u pregledu po tjednima i A3 ispisu, te
// prijedlog proizvodnih brojeva iz Typenaufstellunga (tip + broj) za detalj projekta. Testirano u planKupaonica.test.js.

// Kod kupčevog projekta iz naziva ili mape: "Kupac_Projekt (500-80)" → "80" (kao na poslužitelju).
export const kodProjekta = (p) => { const m = `${p?.naziv || ""} ${p?.mapa || ""}`.match(/\(\s*500\s*-\s*0*(\d{1,3})\s*\)/); return m ? String(Number(m[1])) : ""; };
const brojKljuc = (b) => { const s = String(b ?? "").trim(); return /^\d{1,4}$/.test(s) ? String(Number(s)) : ""; };

const DANI = ["ned", "pon", "uto", "sri", "čet", "pet", "sub"];
const utc = (iso) => { const [g, m, d] = String(iso).split("-").map(Number); return new Date(Date.UTC(g, m - 1, d)); };
const isoIz = (d) => d.toISOString().slice(0, 10);
export const danKratko = (iso) => { const d = utc(iso); return `${DANI[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.`; };
export function isoTjedan(iso) {
  const d = utc(iso);
  const dan = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dan);
  const pocetak = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - pocetak) / 86400000 + 1) / 7);
}
const ddmm = (iso) => { const d = utc(iso); return `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.`; };

// Boje po projektu (svijetle, tekst ostaje crn) — redom kojim se kodovi pojavljuju u planu.
export const BOJE_PROJEKATA = ["#c9f1f4", "#fff3a3", "#d9cdf5", "#ffd7b5", "#f9d0e4", "#c9d8fc", "#d6efc9", "#f2d6d0"];
export function legendaPlana(nalozi) {
  const out = [];
  (nalozi || []).forEach((n) => {
    const kod = String(Number(n.kod));
    if (out.some((x) => x.kod === kod)) return;
    out.push({ kod, oznaka: `${n.prefiks || "500"}-${String(n.kod).padStart(3, "0")}`, sifra: n.sifra || "", boja: BOJE_PROJEKATA[out.length % BOJE_PROJEKATA.length] });
  });
  return out.sort((a, b) => (a.sifra || "~").localeCompare(b.sifra || "~", "hr", { numeric: true }) || Number(a.kod) - Number(b.kod));
}

// Tjedni za prikaz: ponedjeljak–petak (subota/nedjelja samo ako u njima ima naloga), nalozi po danu redom kao u planu kupca.
export function tjedniPlana(nalozi, tjedni) {
  const ponedjeljci = new Set((tjedni || []).map((t) => t.od));
  (nalozi || []).forEach((n) => { const d = utc(n.datum); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); ponedjeljci.add(isoIz(d)); });
  return [...ponedjeljci].sort().map((od) => {
    const dani = Array.from({ length: 7 }, (_, k) => { const d = utc(od); d.setUTCDate(d.getUTCDate() + k); const datum = isoIz(d); return { datum, naziv: danKratko(datum), nalozi: (nalozi || []).filter((n) => n.datum === datum) }; });
    const vidljivi = dani.filter((d, k) => k < 5 || d.nalozi.length > 0);
    const zadnji = vidljivi[vidljivi.length - 1].datum;
    return { od, kw: isoTjedan(od), naslov: `KW${String(isoTjedan(od)).padStart(2, "0")} (${ddmm(od)}–${ddmm(zadnji)}${zadnji.slice(0, 4)})`, dani: vidljivi, ukupno: dani.reduce((a, d) => a + d.nalozi.length, 0), ukupnoPdf: (tjedni || []).find((t) => t.od === od)?.ukupnoPdf ?? null };
  });
}

// ---------------------------------------------------------------- Typenaufstellung → proizvodni brojevi
// "Typ 2B KU", "Pod Typ C2 v03 (500-68)", "Stranica Typ C2-KU (500-68)" → "2b ku", "c2 v03", "c2-ku"
const normTip = (s) => String(s || "").toLowerCase().replace(/\(\s*500\s*-\s*\d+\s*\)/g, " ").replace(/^\s*(pod|stranic[ae]|str\.?)?\s*typ\.?\s+/, "").replace(/\s+/g, " ").trim();
// Stavka normativa za tip: točna oznaka (bez "Typ "), inače oznaka čiji su svi dijelovi u tipu ili obratno (dijelovi = riječi odvojene
// razmakom ili crticom), s najviše zajedničkih dijelova — npr. tip "B3-MF-AT GS" → pod "B3-GS" (ne "B3"). Takav prijedlog je za provjeru.
const dijelovi = (s) => normTip(s).split(/[\s\-_/]+/).filter(Boolean);
function stavkaZaTip(stavke, typ) {
  const t = normTip(typ);
  if (!t) return { id: "", izvor: "" };
  const tocne = (stavke || []).filter((s) => normTip(s.oznaka) === t);
  if (tocne.length === 1) return { id: tocne[0].id, izvor: "oznaka" };
  const dt = dijelovi(typ);
  const ocjene = (stavke || []).map((s) => {
    const ds = dijelovi(s.oznaka);
    if (!ds.length) return null;
    const zajednicki = ds.filter((x) => dt.includes(x)).length;
    return zajednicki === ds.length || zajednicki === dt.length ? { s, zajednicki } : null;
  }).filter(Boolean).sort((a, b) => b.zajednicki - a.zajednicki);
  if (ocjene.length && (ocjene.length === 1 || ocjene[0].zajednicki > ocjene[1].zajednicki)) return { id: ocjene[0].s.id, izvor: "slicno" };
  return { id: "", izvor: "" };
}

// projekt (s normativom i proizvodnim brojevima), stavke = [{ broj, typ, etaza, stan }] iz Typenaufstellunga, planNalozi = zadnji plan kupca.
// Vraća { tipovi: [{ typ, komada, podId, stranicaId, izvor }], redovi: [{ broj, typ, etaza, stan, pb, postoji, razlika, datum }], visak: [pb] }.
// Tip → pod i stranica (svaki zasebno): oznaka normativa jednaka tipu (izvor "oznaka"), inače kako su upisani postojeći brojevi istog tipa
// u ERP-u ("erp"), inače slična oznaka ("slicno", za provjeru). Postojeći broj s drugim podom/stranicom od prijedloga = razlika (samo prikaz).
const RED_IZVORA = ["", "slicno", "erp", "oznaka"];
export function prijedlogIzTypena(projekt, stavke, planNalozi = []) {
  const pbs = projekt?.proizvodniBrojevi || [];
  const pbPoBroju = new Map(pbs.filter((b) => brojKljuc(b.broj)).map((b) => [brojKljuc(b.broj), b]));
  const kod = kodProjekta(projekt);
  const datumPoBroju = new Map((planNalozi || []).filter((n) => kod && String(Number(n.kod)) === kod).map((n) => [brojKljuc(n.broj), n.datum]));
  const naucen = new Map();
  (stavke || []).forEach((s) => {
    const pb = pbPoBroju.get(brojKljuc(s.broj));
    if (!pb || !pb.podId || !pb.stranicaId) return;
    const m = naucen.get(s.typ) || new Map();
    const k = `${pb.podId}|${pb.stranicaId}`;
    m.set(k, (m.get(k) || 0) + 1);
    naucen.set(s.typ, m);
  });
  const tipovi = [...new Set((stavke || []).map((s) => s.typ))].map((typ) => {
    const komada = stavke.filter((s) => s.typ === typ).length;
    const m = naucen.get(typ);
    const [lPod = "", lStr = ""] = m ? [...m.entries()].sort((a, b) => b[1] - a[1])[0][0].split("|") : [];
    const izbor = (po, naucenId) => (po.izvor === "oznaka" ? po : naucenId ? { id: naucenId, izvor: "erp" } : po);
    const pod = izbor(stavkaZaTip(projekt?.stavkePod, typ), lPod);
    const str = izbor(stavkaZaTip(projekt?.stavkeKomplet, typ), lStr);
    const izvor = RED_IZVORA[Math.min(RED_IZVORA.indexOf(pod.izvor), RED_IZVORA.indexOf(str.izvor))];
    return { typ, komada, podId: pod.id, stranicaId: str.id, izvor, izvorPod: pod.izvor, izvorStranice: str.izvor };
  });
  const redovi = (stavke || []).map((s) => {
    const pb = pbPoBroju.get(brojKljuc(s.broj)) || null;
    const t = tipovi.find((x) => x.typ === s.typ);
    return { ...s, pb, postoji: !!pb, razlika: !!(pb && t.podId && t.stranicaId && (pb.podId !== t.podId || pb.stranicaId !== t.stranicaId)), datum: datumPoBroju.get(brojKljuc(s.broj)) || "" };
  });
  const uTypenu = new Set((stavke || []).map((s) => brojKljuc(s.broj)));
  return { tipovi, redovi, visak: pbs.filter((b) => !uTypenu.has(brojKljuc(b.broj))) };
}

// Broj novog proizvodnog broja u stilu projekta: bez vodećih nula ako ih postojeći brojevi nemaju (npr. "13"), inače tri znamenke ("013").
export function brojNovogPB(broj, postojeci) {
  const n = String(Number(broj));
  const brojevi = (postojeci || []).map((b) => String(b ?? "").trim()).filter((b) => /^\d+$/.test(b));
  return brojevi.length && brojevi.every((b) => b === String(Number(b))) ? n : n.padStart(3, "0");
}

// Novi proizvodni brojevi za dodavanje (pbDodaj u App.jsx): samo brojevi koji ne postoje i čiji tip ima pod i stranicu.
export function noviIzPrijedloga(prijedlog, odabirTipova, postojeciBrojevi) {
  const poTipu = new Map((prijedlog?.tipovi || []).map((t) => [t.typ, { ...t, ...(odabirTipova?.[t.typ] || {}) }]));
  return (prijedlog?.redovi || []).filter((r) => !r.postoji).map((r) => ({ r, t: poTipu.get(r.typ) })).filter(({ t }) => t?.podId && t?.stranicaId)
    .map(({ r, t }) => ({ broj: brojNovogPB(r.broj, postojeciBrojevi), podId: t.podId, stranicaId: t.stranicaId, datum: r.datum || "" }));
}
