// Plan proizvodnje kupaonica (kupac šalje tjedni PDF "Plan Proizvodnje - dd.mm.gggg.pdf") i Typenaufstellung (tip uz svaki proizvodni broj).
//
//  • PLAN: most s poslužitelja šalje svaki novi plan iz mape "RN 180 - termini isporuke" (ili ga netko učita ručno). Ovdje se pročita tekst PDF-a
//    s položajima (pdf.js): tjedni (datum ponedjeljka), dani u tjednu, broj naloga "500-080-301" u stupcu dana i zbroj naloga ispod svakog tjedna.
//    PROVJERA: broj pročitanih naloga po tjednu mora biti jednak zbroju iz PDF-a — inače se plan NE primjenjuje (greška se vidi u ERP-u).
//    Primjena (odmah, odluka korisnika 9.12.2026.): nalog 500-080-301 → aktivni tipski projekt s "(500-80)" u nazivu ili mapi → proizvodni broj 301
//    → datum isporuke poda i stranice tog broja = dan iz plana. Komadi koji su spremni za otpremu, na otpremnici ili zatvoreni se ne diraju.
//    Rok projekta = zadnji datum isporuke (ako projekt nema termine isporuke), uz zapis u promjenama roka. Svaka promjena se pamti (staro → novo),
//    pa se plan može poništiti. Stariji plan od zadnjeg primijenjenog se ne primjenjuje.
//  • TYPENAUFSTELLUNG (Excel ili PDF s tekstom): parovi tip + proizvodni broj (GoSoft / PB) po etažama. Samo se pročita i spremi; proizvodne
//    brojeve iz nje dodaje korisnik u detalju projekta (preglednik predlaže pod i stranicu za svaki tip).
//  • NARUDŽBA (PDF B&O Prelog iz podmape "…Narudžb…" projekta): vidi kupaonice-narudzba.js — ERP sam upisuje narudžbu kupca.
//  • Zaštita od zastarjelih prozora: retci isporuke koje je promijenio plan nose planVrijeme; spremanje iz prozora učitanog prije plana ne vraća
//    stari datum (zadrziPlanskeDatume, poziva se iz ruta za spremanje projekta). Isto za rok projekta (planRok).
const crypto = require("crypto");
const XLSX = require("xlsx");
const { procitajNarudzbuBO, izradiNarudzbu } = require("./kupaonice-narudzba");

const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u001F]/g, " ").trim().slice(0, max);
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_DATOTEKA = 20 * 1024 * 1024;
const MAX_STRANICA = 30;
const uid = (p) => `${p}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
const iso = (d) => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------- čitanje PDF-a
let pdfjsObecanje = null;
async function tekstPdfa(bajtovi) {
  let pdfjs;
  try { pdfjs = await (pdfjsObecanje ||= import("pdfjs-dist/legacy/build/pdf.mjs")); } catch (e) {
    pdfjsObecanje = null;
    throw greska(500, `Čitanje PDF-a nije dostupno na poslužitelju (${process.version}): ${e.message}`);
  }
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(bajtovi), verbosity: 0, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, stopAtErrors: false }).promise;
  } catch (e) { throw greska(400, `PDF se ne može otvoriti: ${e.message}`); }
  try {
    const stranice = [];
    for (let p = 1; p <= Math.min(doc.numPages, MAX_STRANICA); p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      stranice.push({ sirina: vp.width, visina: vp.height, stavke: tc.items.filter((i) => String(i.str || "").trim()).map((i) => ({ s: String(i.str).trim(), x: i.transform[4], y: vp.height - i.transform[5], w: i.width || 0 })) });
    }
    return stranice;
  } finally { await doc.destroy().catch(() => {}); }
}
const jePdf = (b) => Buffer.isBuffer(b) && b.length > 8 && b.subarray(0, 5).toString("latin1") === "%PDF-";
const jeExcel = (b) => Buffer.isBuffer(b) && b.length > 8 && (b.subarray(0, 2).toString("latin1") === "PK" || b.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])));
const sredina = (i) => i.x + (i.w || 0) / 2;

// Grupiranje po visini (y raste prema dolje): stavke čija se visina razlikuje najviše tol pt idu u isti redak.
function retci(stavke, tol) {
  const out = [];
  [...stavke].sort((a, b) => a.y - b.y).forEach((s) => {
    const r = out.find((x) => Math.abs(x.y - s.y) <= tol);
    if (r) r.stavke.push(s); else out.push({ y: s.y, stavke: [s] });
  });
  return out;
}

// ---------------------------------------------------------------- plan proizvodnje (PDF kupca)
const RE_PON = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const RE_NALOG = /^(\d{3})-(\d{3})-(\d{3})$/;
const RE_DAN = /^\d{1,2}$/;
const RE_ZBROJ = /^\d{1,3}$/;

// stranice = [{ stavke: [{ s, x, y, w }] }] (y raste prema dolje). Vraća { tjedni: [{ od, ukupnoPdf, procitano }], nalozi: [{ nalog, kod, broj, datum }], greske, upozorenja }.
function procitajPlan(stranice) {
  const tjedni = [], nalozi = [], greske = [], upozorenja = [];
  (stranice || []).forEach((str, si) => {
    const sve = str.stavke || [];
    const ponedjeljci = sve.filter((i) => RE_PON.test(i.s));
    const trake = retci(ponedjeljci, 4).sort((a, b) => a.y - b.y);
    trake.forEach((traka, ti) => {
      const sljedeca = trake[ti + 1]?.y ?? Infinity;
      const zaglavlja = traka.stavke.sort((a, b) => a.x - b.x);
      // redak s brojevima dana: najbliži ispod datuma ponedjeljka s barem 5 brojeva
      const ispod = retci(sve.filter((i) => RE_DAN.test(i.s) && i.y > traka.y && i.y < traka.y + 30), 3).filter((r) => r.stavke.length >= 5).sort((a, b) => a.y - b.y)[0];
      if (!ispod) { greske.push(`Stranica ${si + 1}: ispod tjedana ${zaglavlja.map((z) => z.s).join(", ")} nema reda s danima.`); return; }
      const tjedniTrake = zaglavlja.map((z) => {
        const [, dd, mm, gg] = z.s.match(RE_PON);
        const pon = new Date(Date.UTC(+gg, +mm - 1, +dd));
        return { z, od: iso(pon), pon, procitano: 0, ukupnoPdf: null };
      });
      const najblizi = (x, popis, f) => popis.reduce((a, b) => (Math.abs(f(b) - x) < Math.abs(f(a) - x) ? b : a));
      const stupci = [];
      ispod.stavke.forEach((d) => {
        const tj = najblizi(sredina(d), tjedniTrake, (t) => sredina(t.z));
        for (let k = 0; k < 7; k++) {
          const dan = new Date(tj.pon.getTime() + k * 86400000);
          if (dan.getUTCDate() === Number(d.s)) { stupci.push({ x: sredina(d), datum: iso(dan), tj }); return; }
        }
      });
      if (stupci.length < 5) { greske.push(`Stranica ${si + 1}: dani ispod tjedna ${zaglavlja[0].s} nisu prepoznati.`); return; }
      const sirinaStupca = stupci.length > 1 ? Math.min(...stupci.slice(1).map((s, i) => Math.abs(s.x - stupci[i].x)).filter((d) => d > 5)) : 40;
      const uTraci = sve.filter((i) => i.y > ispod.y && i.y < sljedeca);
      const naloziTrake = uTraci.filter((i) => RE_NALOG.test(i.s));
      naloziTrake.forEach((n) => {
        const st = najblizi(sredina(n), stupci, (s) => s.x);
        if (Math.abs(st.x - sredina(n)) > sirinaStupca * 0.75) { greske.push(`Nalog ${n.s}: ne može se odrediti dan (stranica ${si + 1}).`); return; }
        const [, a, kod, broj] = n.s.match(RE_NALOG);
        st.tj.procitano++;
        nalozi.push({ nalog: n.s, prefiks: a, kod, broj, datum: st.datum });
      });
      // zbroj naloga ispod tjedna: samo broj, ispod svih naloga trake (brojevi u zagradama i "(A)" ne odgovaraju uzorku)
      const najnizi = naloziTrake.length ? Math.max(...naloziTrake.map((n) => n.y)) : ispod.y + 10;
      uTraci.filter((i) => RE_ZBROJ.test(i.s) && i.y > najnizi + 2).forEach((z) => {
        const tj = najblizi(sredina(z), tjedniTrake, (t) => sredina(t.z));
        if (tj.ukupnoPdf === null) tj.ukupnoPdf = Number(z.s);
      });
      tjedniTrake.forEach((t) => {
        tjedni.push({ od: t.od, ukupnoPdf: t.ukupnoPdf, procitano: t.procitano });
        if (t.ukupnoPdf === null) greske.push(`Tjedan od ${t.od}: nije pronađen zbroj naloga.`);
        else if (t.ukupnoPdf !== t.procitano) greske.push(`Tjedan od ${t.od}: pročitano ${t.procitano} naloga, a plan navodi ${t.ukupnoPdf}.`);
      });
    });
  });
  if (!tjedni.length) greske.push("Datoteka nije prepoznata kao plan proizvodnje (nema tjedana s datumima ponedjeljka). Ako je plan slika, ne može se pročitati.");
  const vidjeni = new Map();
  const jedinstveni = [];
  nalozi.forEach((n) => {
    const prije = vidjeni.get(n.nalog);
    if (prije) { if (prije.datum !== n.datum) upozorenja.push(`Nalog ${n.nalog} je u planu dvaput (${prije.datum} i ${n.datum}) — uzet je prvi datum.`); return; }
    vidjeni.set(n.nalog, n);
    jedinstveni.push(n);
  });
  return { tjedni, nalozi: jedinstveni, greske, upozorenja };
}

// Datum plana iz naziva datoteke ("Plan Proizvodnje - 08.12.2026.pdf", "PlanProizvodnje-13.04.2026.pdf", "Plan_Proizvodnje_11_11_2026").
function datumIzNaziva(naziv) {
  const m = String(naziv || "").match(/(\d{1,2})[._-](\d{1,2})[._-](\d{4})/);
  if (!m) return "";
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  return d.getUTCDate() === +m[1] && d.getUTCMonth() === +m[2] - 1 ? iso(d) : "";
}

// ---------------------------------------------------------------- Typenaufstellung
const RE_TYP_ZAGLAVLJE = /^typ$/i;
const RE_BROJ_ZAGLAVLJE = /^(pb|gosoft|go\s?soft|gs-?nr\.?|nr\.?)$/i;
const RE_BROJ = /^\d{1,4}$/;
const RE_ETAZA = /^(UG|KG|EG|DG|\d{1,2}\.\s?OG)$/i;
const RE_STAN = /^(Whg\b.*|[A-Z0-9]{1,3}\.[A-Z0-9]{1,3}\.\d{1,3}|\d+\.\d+\.\d+)$/i;
const RE_KOD = /R\.?\s*N\.?\s*:?\s*500\s*-\s*0*(\d{1,3})/i;
const RE_STAND = /Stand\s*:?\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/i;
const normBroj = (b) => { const s = String(b ?? "").trim(); return /^\d{1,4}$/.test(s) ? String(Number(s)) : ""; };
const tipCist = (t) => tekst(t, 60).replace(/\s+/g, " ");

function zavrsiTypen(stavke, kod, stand, greske) {
  const upozorenja = [];
  const poBroju = new Map();
  const out = [];
  stavke.forEach((s) => {
    const k = normBroj(s.broj);
    if (!k || !s.typ) return;
    const prije = poBroju.get(k);
    if (prije) { if (prije.typ !== s.typ) upozorenja.push(`Broj ${s.broj} se pojavljuje dvaput (${prije.typ} i ${s.typ}) — uzet je prvi.`); return; }
    poBroju.set(k, s);
    out.push({ broj: String(s.broj).trim(), typ: s.typ, etaza: s.etaza || "", stan: s.stan || "" });
  });
  out.sort((a, b) => Number(a.broj) - Number(b.broj));
  if (upozorenja.length > 2) greske.push(`${upozorenja.length} brojeva se ponavlja s različitim tipom — tablica nije pouzdano pročitana (učitajte Excel).`);
  if (!out.length) greske.push("Nisu pronađeni tipovi s proizvodnim brojevima (stupci Typ + GoSoft/PB). Ako je tablica slika, ne može se pročitati — učitajte Excel ili PDF s tekstom.");
  return { stavke: out, kod: kod || "", stand: stand || "", greske, upozorenja };
}

function procitajTypenPdf(stranice) {
  const stavke = [];
  let kod = "", stand = "";
  (stranice || []).forEach((str) => {
    const sve = str.stavke || [];
    const cijeli = sve.map((i) => i.s).join(" ");
    kod ||= cijeli.match(RE_KOD)?.[1] || "";
    const ms = cijeli.match(RE_STAND);
    if (ms && !stand) { const d = new Date(Date.UTC(+ms[3], +ms[2] - 1, +ms[1])); if (d.getUTCDate() === +ms[1]) stand = iso(d); }
    // zaglavlja stupaca: "Typ" i desno od njega "PB"/"GoSoft" u istom retku
    const tipovi = sve.filter((i) => RE_TYP_ZAGLAVLJE.test(i.s));
    const parovi = [];
    tipovi.forEach((t) => {
      const nr = sve.filter((i) => RE_BROJ_ZAGLAVLJE.test(i.s) && Math.abs(i.y - t.y) <= 4 && i.x > t.x && i.x - t.x < 90).sort((a, b) => a.x - b.x)[0];
      if (nr) parovi.push({ t, nr, y: t.y });
    });
    if (!parovi.length) return;
    const zagY = Math.min(...parovi.map((p) => p.y));
    const stupci = parovi.filter((p) => Math.abs(p.y - zagY) <= 6).sort((a, b) => a.nr.x - b.nr.x);
    const etaze = sve.filter((i) => RE_ETAZA.test(i.s) && i.y < zagY && i.y > zagY - 45);
    stupci.forEach((c, ci) => {
      c.lijevo = ci === 0 ? -Infinity : sredina(stupci[ci - 1].nr) + 8;
      c.etaza = etaze.length ? etaze.reduce((a, b) => (Math.abs(sredina(b) - sredina(c.t)) < Math.abs(sredina(a) - sredina(c.t)) ? b : a)).s : "";
    });
    // kraj tablice: sljedeće zaglavlje "Typ" ispod (tablica količina) ili "Gesamtmenge"
    const kraj = Math.min(...sve.filter((i) => (/^gesamtmenge/i.test(i.s) || RE_TYP_ZAGLAVLJE.test(i.s)) && i.y > zagY + 12).map((i) => i.y), Infinity);
    const podaci = sve.filter((i) => i.y > zagY + 8 && i.y < kraj - 2);
    const sirina = stupci.length > 1 ? Math.min(...stupci.slice(1).map((c, i) => sredina(c.nr) - sredina(stupci[i].nr))) : 60;
    // sva zaglavlja stupaca (Typ, PB/GoSoft, Wohnungs-nummer …): broj pripada stupcu čije je zaglavlje najbliže — tako broj stana uz
    // proizvodni broj (gusto složene tablice) ne postaje proizvodni broj
    const zaglavlja = sve.filter((i) => Math.abs(i.y - zagY) <= 8 && !RE_BROJ.test(i.s));
    podaci.filter((i) => RE_BROJ.test(i.s)).forEach((n) => {
      const najblize = zaglavlja.reduce((a, b) => (Math.abs(sredina(b) - sredina(n)) < Math.abs(sredina(a) - sredina(n)) ? b : a));
      if (!RE_BROJ_ZAGLAVLJE.test(najblize.s)) return;
      const c = stupci.reduce((a, b) => (Math.abs(sredina(b.nr) - sredina(n)) < Math.abs(sredina(a.nr) - sredina(n)) ? b : a));
      if (Math.abs(sredina(c.nr) - sredina(n)) > Math.min(18, sirina / 2)) return;
      const kandidati = podaci.filter((i) => i !== n && Math.abs(i.y - n.y) <= 5 && i.x < n.x - 1 && i.x > c.lijevo && !RE_BROJ.test(i.s) && !RE_STAN.test(i.s) && !/^S\d+$/i.test(i.s) && !RE_ETAZA.test(i.s));
      const t = kandidati.sort((a, b) => b.x - a.x)[0];
      if (!t) return;
      stavke.push({ broj: n.s, typ: tipCist(t.s), etaza: c.etaza });
    });
  });
  return zavrsiTypen(stavke, kod, stand, []);
}

function procitajTypenExcel(bajtovi) {
  let wb;
  try { wb = XLSX.read(bajtovi, { type: "buffer" }); } catch (e) { return zavrsiTypen([], "", "", [`Excel se ne može otvoriti: ${e.message}`]); }
  const stavke = [];
  let kod = "", stand = "";
  wb.SheetNames.slice(0, 10).forEach((ime) => {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[ime], { header: 1, defval: "", raw: false }).slice(0, 400);
    const sviTekst = rows.map((r) => r.join(" ")).join(" ");
    kod ||= sviTekst.match(RE_KOD)?.[1] || "";
    const ms = sviTekst.match(RE_STAND);
    if (ms && !stand) { const d = new Date(Date.UTC(+ms[3], +ms[2] - 1, +ms[1])); if (d.getUTCDate() === +ms[1]) stand = iso(d); }
    const zr = rows.findIndex((r) => r.some((c, ci) => RE_TYP_ZAGLAVLJE.test(String(c).trim()) && RE_BROJ_ZAGLAVLJE.test(String(r[ci + 1] ?? "").trim())));
    if (zr < 0) return;
    const stupci = [];
    rows[zr].forEach((c, ci) => { if (RE_TYP_ZAGLAVLJE.test(String(c).trim()) && RE_BROJ_ZAGLAVLJE.test(String(rows[zr][ci + 1] ?? "").trim())) stupci.push(ci); });
    // etaža: redak iznad zaglavlja s oznakama EG / 1.OG … (u stupcu tipa ili lijevo od njega unutar skupine)
    const redEtaza = [zr - 1, zr - 2, zr - 3].map((i) => rows[i] || []).find((r) => r.some((c) => RE_ETAZA.test(String(c).trim()))) || [];
    for (let r = zr + 1; r < rows.length; r++) {
      const red = rows[r];
      const prvi = String(red[0] ?? "").trim();
      if (/^typ$/i.test(prvi) || /gesamtmenge/i.test(red.join(" "))) break;
      stupci.forEach((ci) => {
        const typ = String(red[ci] ?? "").trim();
        const broj = String(red[ci + 1] ?? "").trim();
        if (!typ || !RE_BROJ.test(broj)) return;
        let etaza = "";
        for (let k = ci; k >= Math.max(0, ci - 2) && !etaza; k--) if (RE_ETAZA.test(String(redEtaza[k] ?? "").trim())) etaza = String(redEtaza[k]).trim();
        stavke.push({ broj, typ: tipCist(typ), etaza, stan: tekst(red[ci + 2], 30) });
      });
    }
  });
  return zavrsiTypen(stavke, kod, stand, []);
}

// ---------------------------------------------------------------- primjena plana na projekte
// Kod kupčevog projekta iz naziva ili mape: "Kupac_Projekt (500-80)" → "80". Uspoređuje se kao broj ("080" = "80").
const kodProjekta = (p) => { const m = `${p?.naziv || ""} ${p?.mapa || ""}`.match(/\(\s*500\s*-\s*0*(\d{1,3})\s*\)/); return m ? String(Number(m[1])) : ""; };
const zakljucana = (i) => !!(i.uOtpremniciId || i.isporuceno || i.zatvorenoBezOtpremnice);

function projektiPoKodu(projekti) {
  const m = new Map();
  (projekti || []).forEach((p) => {
    if (!p?.koristiNormativ) return;
    const k = kodProjekta(p);
    if (!k) return;
    if (!m.has(k)) m.set(k, { aktivni: [], arhivirani: [] });
    m.get(k)[p.status === "Arhiviran" ? "arhivirani" : "aktivni"].push(p);
  });
  return m;
}

// Vraća { projekti (novi niz; nepromijenjeni objekti ostaju isti), promjene, rokovi, upozorenja, sazetak }.
function primijeniPlan(projekti, nalozi, { planId, naziv, danas, vrijeme }) {
  const poKodu = projektiPoKodu(projekti);
  const izmijenjeni = new Map();
  const dohvati = (p) => { if (!izmijenjeni.has(p.id)) izmijenjeni.set(p.id, { ...p, isporuke: (p.isporuke || []).map((i) => ({ ...i })) }); return izmijenjeni.get(p.id); };
  const promjene = [], upozorenja = [], rokovi = [];
  const s = { nalogaUPlanu: nalozi.length, promijenjeno: 0, isto: 0, zakljucano: 0, bezBroja: 0, bezProjekta: 0, dijelova: 0 };
  const uPlanu = new Set();
  const bezProjekta = new Map();
  nalozi.forEach((n) => {
    const k = String(Number(n.kod));
    const grupa = poKodu.get(k);
    if (!grupa || grupa.aktivni.length !== 1) {
      s.bezProjekta++;
      const razlog = !grupa ? "nema tipskog projekta s oznakom" : grupa.aktivni.length > 1 ? `više aktivnih projekata (${grupa.aktivni.map((p) => p.sifra).join(", ")}) s oznakom` : `projekt ${grupa.arhivirani.map((p) => p.sifra).join(", ")} je arhiviran — oznaka`;
      bezProjekta.set(k, (bezProjekta.get(k) || { razlog, n: 0 }));
      bezProjekta.get(k).n++;
      return;
    }
    const p0 = grupa.aktivni[0];
    uPlanu.add(p0.id);
    const pb = (p0.proizvodniBrojevi || []).find((b) => normBroj(b.broj) && normBroj(b.broj) === String(Number(n.broj)));
    if (!pb) { s.bezBroja++; upozorenja.push(`${n.nalog}: proizvodni broj ${n.broj} ne postoji u ${p0.sifra}.`); return; }
    const p = dohvati(p0);
    const retciPB = p.isporuke.filter((i) => i.proizvodniBrojId === pb.id);
    if (!retciPB.length) { s.bezBroja++; upozorenja.push(`${n.nalog}: proizvodni broj ${pb.broj} u ${p.sifra} nema pod ni stranicu.`); return; }
    let promijenjen = false, zakljucan = false;
    retciPB.forEach((i) => {
      if (zakljucana(i)) { if ((i.datum || "") !== n.datum) zakljucan = true; return; }
      if ((i.datum || "") === n.datum) return;
      promjene.push({ projektId: p.id, sifra: p.sifra, nalog: n.nalog, pb: pb.broj, isporukaId: i.id, grupa: i.grupa, stariDatum: i.datum || "", noviDatum: n.datum });
      i.datum = n.datum;
      i.planVrijeme = vrijeme;
      i.planId = planId;
      s.dijelova++;
      promijenjen = true;
    });
    if (promijenjen) s.promijenjeno++; else if (zakljucan) s.zakljucano++; else s.isto++;
  });
  bezProjekta.forEach((v, k) => upozorenja.unshift(`${v.n} naloga 500-${k.padStart(3, "0")}: ${v.razlog} (500-${k}).`));
  // rok projekta = zadnji datum isporuke (samo projekti iz plana i bez termina isporuke)
  uPlanu.forEach((pid) => {
    const p0 = izmijenjeni.get(pid) || (projekti || []).find((x) => x.id === pid);
    if (Array.isArray(p0.termini) && p0.termini.length) return;
    const zadnji = (p0.isporuke || []).map((i) => i.datum || "").filter(Boolean).sort().pop();
    if (!zadnji || zadnji === p0.rokZavrsetka) return;
    const p = dohvati(p0);
    const zapis = { id: uid("rok"), datum: danas, stariRok: p.rokZavrsetka || "", noviRok: zadnji, razlog: "Plan proizvodnje kupca", napomena: tekst(naziv, 120), izmijenioId: "" };
    rokovi.push({ projektId: p.id, sifra: p.sifra, stari: p.rokZavrsetka || "", novi: zadnji, zapisId: zapis.id });
    p.rokZavrsetka = zadnji;
    p.promjeneRoka = [...(Array.isArray(p.promjeneRoka) ? p.promjeneRoka : []), zapis];
    p.planRok = { zapisId: zapis.id, vrijeme };
  });
  const novi = (projekti || []).map((p) => izmijenjeni.get(p.id) || p);
  return { projekti: novi, promjene, rokovi, upozorenja, sazetak: s, izmijenjeno: promjene.length > 0 || rokovi.length > 0 };
}

// Poništavanje plana: vraća stari datum samo gdje je i dalje datum iz tog plana i komad nije zaključan; rok samo ako je i dalje onaj iz plana.
function ponistiPlan(projekti, rezultat, { danas, vrijeme, naziv }) {
  const izmijenjeni = new Map();
  const dohvati = (p) => { if (!izmijenjeni.has(p.id)) izmijenjeni.set(p.id, { ...p, isporuke: (p.isporuke || []).map((i) => ({ ...i })) }); return izmijenjeni.get(p.id); };
  let vraceno = 0, preskoceno = 0, rokova = 0;
  (rezultat?.promjene || []).forEach((c) => {
    const p0 = (projekti || []).find((x) => x.id === c.projektId);
    const i0 = p0?.isporuke?.find((i) => i.id === c.isporukaId);
    if (!i0 || zakljucana(i0) || (i0.datum || "") !== c.noviDatum) { preskoceno++; return; }
    const i = dohvati(p0).isporuke.find((x) => x.id === c.isporukaId);
    i.datum = c.stariDatum;
    i.planVrijeme = vrijeme;
    i.planId = "";
    vraceno++;
  });
  (rezultat?.rokovi || []).forEach((r) => {
    const p0 = izmijenjeni.get(r.projektId) || (projekti || []).find((x) => x.id === r.projektId);
    if (!p0 || p0.rokZavrsetka !== r.novi) return;
    const p = dohvati(p0);
    const zapis = { id: uid("rok"), datum: danas, stariRok: r.novi, noviRok: r.stari, razlog: "Poništen plan proizvodnje kupca", napomena: tekst(naziv, 120), izmijenioId: "" };
    p.rokZavrsetka = r.stari;
    p.promjeneRoka = [...(Array.isArray(p.promjeneRoka) ? p.promjeneRoka : []), zapis];
    p.planRok = { zapisId: zapis.id, vrijeme };
    rokova++;
  });
  return { projekti: (projekti || []).map((p) => izmijenjeni.get(p.id) || p), vraceno, preskoceno, rokova };
}

// Zaštita od zastarjelih prozora (poziva server.js pri spremanju projekta). stari = projekt u bazi, novi = projekt koji će se spremiti.
// Redak isporuke koji je plan promijenio (planVrijeme) zadržava datum iz baze ako ga šalje prozor koji taj plan nije vidio (starije planVrijeme).
// Rok koji je postavio plan (planRok) zadržava se ako spremanje ne zna za zapis plana u promjenama roka.
function zadrziPlanskeDatume(stari, novi) {
  if (!stari || !novi || typeof novi !== "object") return novi;
  let out = novi;
  if (Array.isArray(novi.isporuke) && Array.isArray(stari.isporuke)) {
    const poId = new Map(stari.isporuke.filter((i) => i?.planVrijeme).map((i) => [i.id, i]));
    if (poId.size) {
      let promjena = false;
      const isporuke = novi.isporuke.map((i) => {
        const s = i && poId.get(i.id);
        if (!s || String(i.planVrijeme || "") >= String(s.planVrijeme)) return i;
        promjena = true;
        return { ...i, datum: s.datum, planVrijeme: s.planVrijeme, planId: s.planId || "" };
      });
      if (promjena) out = { ...out, isporuke };
    }
  }
  const pr = stari.planRok;
  if (pr?.zapisId && !(Array.isArray(out.promjeneRoka) && out.promjeneRoka.some((z) => z?.id === pr.zapisId))) {
    out = { ...out, rokZavrsetka: stari.rokZavrsetka, promjeneRoka: stari.promjeneRoka, planRok: pr };
  }
  return out;
}

// Tip za nalog: iz najnovije pročitane Typenaufstellung projekta, inače oznaka stranice (kompleta) proizvodnog broja u ERP-u.
function obogatiNaloge(nalozi, projekti, typenPoProjektu) {
  const poKodu = projektiPoKodu(projekti);
  return (nalozi || []).map((n) => {
    const g = poKodu.get(String(Number(n.kod)));
    const p = g ? (g.aktivni.length === 1 ? g.aktivni[0] : g.aktivni.length === 0 && g.arhivirani.length === 1 ? g.arhivirani[0] : null) : null;
    const k = String(Number(n.broj));
    let typ = "", izvorTipa = "";
    const t = p ? (typenPoProjektu.get(p.id) || []).find((x) => normBroj(x.broj) === k) : null;
    if (t) { typ = t.typ; izvorTipa = "typen"; }
    const pb = p ? (p.proizvodniBrojevi || []).find((b) => normBroj(b.broj) === k) : null;
    if (!typ && pb) { const st = (p.stavkeKomplet || []).find((x) => x.id === pb.stranicaId); typ = String(st?.oznaka || "").trim(); izvorTipa = typ ? "erp" : ""; }
    return { ...n, projektId: p?.id || "", sifra: p?.sifra || "", typ, izvorTipa, pbPostoji: !!pb };
  });
}

// ---------------------------------------------------------------- poslužitelj
const SQL = {
  postoji: "SELECT id, stanje, poruka FROM kupaonice_datoteke WHERE vrsta = $1 AND projekt_id = $2 AND hash = $3",
  zadnjiPlan: "SELECT datum FROM kupaonice_datoteke WHERE vrsta = 'plan' AND stanje = 'primijenjen' ORDER BY datum DESC, primljeno DESC LIMIT 1",
  unos: "INSERT INTO kupaonice_datoteke (id, vrsta, projekt_id, naziv, hash, izvor, putanja, primio, datum, stanje, poruka, podaci, rezultat) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)",
  planovi: "SELECT id, naziv, izvor, putanja, primljeno, primio, datum, stanje, poruka, rezultat FROM kupaonice_datoteke WHERE vrsta = 'plan' ORDER BY primljeno DESC LIMIT 30",
  zadnjiPlanPodaci: "SELECT id, naziv, datum, podaci FROM kupaonice_datoteke WHERE vrsta = 'plan' AND stanje IN ('primijenjen', 'ponisten') ORDER BY datum DESC, primljeno DESC LIMIT 1",
  jedanPlan: "SELECT id, naziv, izvor, putanja, primljeno, primio, datum, stanje, poruka, podaci, rezultat FROM kupaonice_datoteke WHERE vrsta = 'plan' AND id = $1",
  typenProjekta: "SELECT id, naziv, izvor, putanja, primljeno, primio, datum, stanje, poruka, podaci FROM kupaonice_datoteke WHERE vrsta = 'typen' AND projekt_id = $1 ORDER BY datum DESC, primljeno DESC LIMIT 20",
  typenSvi: "SELECT projekt_id, podaci FROM kupaonice_datoteke WHERE vrsta = 'typen' AND stanje = 'procitano' ORDER BY datum DESC, primljeno DESC",
  ponisti: "UPDATE kupaonice_datoteke SET stanje = 'ponisten', rezultat = $2 WHERE id = $1 AND stanje = 'primijenjen'",
  ponovo: "UPDATE kupaonice_datoteke SET naziv = $2, putanja = $3, primljeno = now(), datum = $4, stanje = $5, poruka = $6, podaci = $7, rezultat = $8 WHERE id = $1",
  narudzbeProjekta: "SELECT id, naziv, izvor, putanja, primljeno, primio, datum, stanje, poruka, rezultat FROM kupaonice_datoteke WHERE vrsta = 'narudzba' AND projekt_id = $1 AND stanje <> 'preskoceno' ORDER BY primljeno DESC LIMIT 30",
};

function registrirajPlanKupaonica(app, d) {
  const { pool, express, autentikacija, mostAutentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, dozvolaZaKarticu, ucitajKljuc, primiPracenje, pravaPracenja } = d;
  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS kupaonice_datoteke (
        id text PRIMARY KEY, vrsta text NOT NULL, projekt_id text NOT NULL DEFAULT '', naziv text NOT NULL, hash text NOT NULL,
        izvor text NOT NULL, putanja text NOT NULL DEFAULT '', primljeno timestamptz NOT NULL DEFAULT now(), primio text NOT NULL DEFAULT '',
        datum text NOT NULL DEFAULT '', stanje text NOT NULL, poruka text NOT NULL DEFAULT '', podaci jsonb, rezultat jsonb)`);
      await pool.query("CREATE INDEX IF NOT EXISTS idx_kupaonice_datoteke_vrsta ON kupaonice_datoteke (vrsta, projekt_id, hash)");
      await pool.query("ALTER TABLE kupaonice_datoteke ENABLE ROW LEVEL SECURITY");
      await pool.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON kupaonice_datoteke FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON kupaonice_datoteke FROM authenticated; END IF; END $$");
    } catch (e) { console.error("Greška kod pripreme tablice plana kupaonica:", e); }
  };
  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      console.error("Greška plana kupaonica:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  // Tko smije: plan učitava/poništava tko uređuje Proizvodnja → Isporuke kupaonica; Typenaufstellung učitava tko mijenja projekte; čita tko vidi projekte.
  const prava = async (req) => {
    const poz = await ucitajPozicijuZaposlenika(req.zaposlenikId);
    const { citljivo, pisivo } = izracunajDozvoljeneKljuceve(poz);
    const k = dozvolaZaKarticu(poz, "proizvodnja", "isporuke");
    const proizvodnja = (poz?.moduli || []).includes("proizvodnja") && k.pristup;
    return { citaPlan: citljivo.has("projekti") || proizvodnja, uredjujePlan: proizvodnja && k.izmjene && pisivo.has("projekti"), citaProjekte: citljivo.has("projekti"), mijenjaProjekte: pisivo.has("projekti") };
  };
  const imeZaposlenika = async (zid) => { const z = ((await ucitajKljuc("zaposlenici")) || []).find((x) => x.id === zid); return z ? `${z.ime || ""} ${z.prezime || ""}`.trim() : ""; };

  // Obrada jedne datoteke (most ili ručno). Ista datoteka (sažetak sadržaja) se ne obrađuje dvaput.
  async function obradiDatoteku({ vrsta, naziv, projektId, putanja, izmijenjena, bajtovi, izvor, primio }) {
    // SheetMetal_Kolicine.xlsx i nestovi lasera idu u praćenje izrade (pracenje.js) — ista ruta mosta, vlastite tablice
    if ((vrsta === "sheetmetal" || vrsta === "nest") && primiPracenje) return primiPracenje({ vrsta, naziv, projektId, putanja, bajtovi, izvor, primio });
    if (!["plan", "typen", "narudzba"].includes(vrsta)) throw greska(400, "Nepoznata vrsta datoteke.");
    if (!Buffer.isBuffer(bajtovi) || !bajtovi.length) throw greska(400, "Datoteka je prazna.");
    naziv = tekst(naziv, 200) || "(bez naziva)";
    projektId = vrsta === "plan" ? "" : String(projektId || "");
    if (vrsta !== "plan" && !ID.test(projektId)) throw greska(400, vrsta === "typen" ? "Nedostaje projekt za Typenaufstellung." : "Nedostaje projekt za narudžbu.");
    const hash = crypto.createHash("sha256").update(bajtovi).digest("hex");
    // poništen plan može se ponovno učitati (ručno) — tada se primjenjuje kao novi
    const bio = (await pool.query(SQL.postoji, [vrsta, projektId, hash])).rows.find((r) => r.stanje !== "ponisten");
    // narudžba s greškom (npr. normativ bez €/kg) obrađuje se ponovno kad je most opet pošalje — isti zapis se ažurira
    if (bio && !(vrsta === "narudzba" && bio.stanje === "greska")) return { id: bio.id, stanje: bio.stanje, poruka: bio.poruka, ponovljeno: true };
    if (vrsta === "narudzba") return obradiNarudzbu({ naziv, projektId, putanja, izmijenjena, bajtovi, izvor, primio, hash, bio });
    const id = uid(vrsta === "plan" ? "plk" : "typ");
    const datumDatoteke = /^\d{4}-\d{2}-\d{2}/.test(String(izmijenjena || "")) ? String(izmijenjena).slice(0, 10) : "";
    const spremi = (c, stanje, poruka, datum, podaci, rezultat) => c.query(SQL.unos, [id, vrsta, projektId, naziv, hash, izvor, tekst(putanja, 400), primio, datum, stanje, tekst(poruka, 2000), JSON.stringify(podaci ?? null), JSON.stringify(rezultat ?? null)]);

    if (vrsta === "typen") {
      const projekt = ((await ucitajKljuc("projekti")) || []).find((p) => p.id === projektId);
      if (!projekt) throw greska(404, "Projekt nije pronađen.");
      let r;
      if (jeExcel(bajtovi)) r = procitajTypenExcel(bajtovi);
      else if (jePdf(bajtovi)) r = procitajTypenPdf(await tekstPdfa(bajtovi));
      else throw greska(400, "Typenaufstellung mora biti Excel ili PDF.");
      const kodP = kodProjekta(projekt);
      if (r.kod && kodP && String(Number(r.kod)) !== kodP) r.greske.push(`Typenaufstellung je za 500-${r.kod}, a projekt ${projekt.sifra} je 500-${kodP}.`);
      const stanje = r.greske.length ? "greska" : "procitano";
      const poruka = r.greske.length ? r.greske.join(" ") : `Pročitano ${r.stavke.length} proizvodnih brojeva, ${new Set(r.stavke.map((x) => x.typ)).size} tipova.${r.upozorenja.length ? ` ${r.upozorenja.join(" ")}` : ""}`;
      await spremi(pool, stanje, poruka, r.stand || datumDatoteke || iso(new Date()), { stavke: r.stavke, kod: r.kod, stand: r.stand, upozorenja: r.upozorenja }, null);
      return { id, stanje, poruka };
    }

    if (!jePdf(bajtovi)) throw greska(400, "Plan proizvodnje mora biti PDF.");
    const plan = procitajPlan(await tekstPdfa(bajtovi));
    const datum = datumIzNaziva(naziv) || datumDatoteke || plan.tjedni[0]?.od || iso(new Date());
    const podaci = { tjedni: plan.tjedni, nalozi: plan.nalozi, upozorenja: plan.upozorenja };
    if (plan.greske.length) {
      const poruka = `Plan nije primijenjen — provjera nije prošla: ${plan.greske.slice(0, 8).join(" ")}`;
      await spremi(pool, "greska", poruka, datum, podaci, null);
      return { id, stanje: "greska", poruka };
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query("SELECT value FROM app_data WHERE key = 'projekti' FOR UPDATE");
      const zadnji = (await client.query(SQL.zadnjiPlan)).rows[0];
      if (zadnji && String(zadnji.datum) > datum) {
        const poruka = `Plan od ${datum} je stariji od zadnjeg primijenjenog (${zadnji.datum}) — datumi se ne mijenjaju.`;
        await spremi(client, "stariji", poruka, datum, podaci, null);
        await client.query("COMMIT");
        return { id, stanje: "stariji", poruka };
      }
      const vrijeme = new Date().toISOString();
      const rez = primijeniPlan(r.rows[0]?.value || [], plan.nalozi, { planId: id, naziv, danas: iso(new Date()), vrijeme });
      if (rez.izmijenjeno) {
        await client.query(`INSERT INTO app_data (key, value, updated_at) VALUES ('projekti', $1, now())
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(rez.projekti)]);
      }
      const s = rez.sazetak;
      const poruka = `${s.nalogaUPlanu} naloga: ${s.promijenjeno} s novim datumom, ${s.isto} bez promjene${s.zakljucano ? `, ${s.zakljucano} već spremno/otpremljeno` : ""}${s.bezBroja ? `, ${s.bezBroja} bez proizvodnog broja u ERP-u` : ""}${s.bezProjekta ? `, ${s.bezProjekta} bez projekta` : ""}${rez.rokovi.length ? `; rok pomaknut na ${rez.rokovi.length} projekt${rez.rokovi.length === 1 ? "u" : "a"}` : ""}.`;
      await spremi(client, "primijenjen", poruka, datum, podaci, { promjene: rez.promjene, rokovi: rez.rokovi, upozorenja: [...plan.upozorenja, ...rez.upozorenja], sazetak: s, vrijeme });
      await client.query("COMMIT");
      return { id, stanje: "primijenjen", poruka, sazetak: s };
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally { client.release(); }
  }

  // Narudžba kupca iz PDF-a (kupaonice-narudzba.js). Upis u app_data "narudzbe" u transakciji (zaključan ključ), uz provjeru broja.
  async function obradiNarudzbu({ naziv, projektId, putanja, izmijenjena, bajtovi, izvor, primio, hash, bio }) {
    const id = bio?.id || uid("nrp");
    const datumDatoteke = /^\d{4}-\d{2}-\d{2}/.test(String(izmijenjena || "")) ? String(izmijenjena).slice(0, 10) : iso(new Date());
    const spremi = (c, stanje, poruka, datum, podaci, rezultat) => (bio
      ? c.query(SQL.ponovo, [id, naziv, tekst(putanja, 400), datum, stanje, tekst(poruka, 2000), JSON.stringify(podaci ?? null), JSON.stringify(rezultat ?? null)])
      : c.query(SQL.unos, [id, "narudzba", projektId, naziv, hash, izvor, tekst(putanja, 400), primio, datum, stanje, tekst(poruka, 2000), JSON.stringify(podaci ?? null), JSON.stringify(rezultat ?? null)]));
    if (!jePdf(bajtovi)) {
      await spremi(pool, "preskoceno", "Nije PDF — preskočeno.", datumDatoteke, null, null);
      return { id, stanje: "preskoceno", poruka: "Nije PDF — preskočeno." };
    }
    const procitano = procitajNarudzbuBO(await tekstPdfa(bajtovi));
    const podaci = { broj: procitano.broj, datum: procitano.datum, datumIsporuke: procitano.datumIsporuke, rokPlacanja: procitano.rokPlacanja, ukupno: procitano.ukupno, stavki: procitano.stavke.length, greske: procitano.greske, upozorenja: procitano.upozorenja };
    if (!procitano.jeNarudzba) {
      const poruka = "Nije narudžbenica B&O Prelog — preskočeno.";
      await spremi(pool, "preskoceno", poruka, datumDatoteke, null, null);
      return { id, stanje: "preskoceno", poruka };
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const rn = await client.query("SELECT value FROM app_data WHERE key = 'narudzbe' FOR UPDATE");
      const narudzbe = rn.rows[0]?.value || [];
      const vrijednost = async (k) => (await client.query("SELECT value FROM app_data WHERE key = $1", [k])).rows[0]?.value;
      const projekti = await vrijednost("projekti"), kupci = await vrijednost("kupci"), normativi = await vrijednost("normativi");
      const projekt = (projekti || []).find((p) => p.id === projektId);
      const kupac = (kupci || []).find((k) => k.id === projekt?.kupacId);
      const vrijeme = new Date().toISOString();
      const rez = izradiNarudzbu({ procitano, projekt, kupac, normativi, narudzbe, kodProjekta: kodProjekta(projekt), nazivDatoteke: naziv, vrijeme, uid });
      const datum = procitano.datum || datumDatoteke;
      const poruka = rez.upozorenja.length ? `${rez.poruka} ${rez.upozorenja.join(" ")}` : rez.poruka;
      if (rez.stanje === "upisana") {
        await client.query(`INSERT INTO app_data (key, value, updated_at) VALUES ('narudzbe', $1, now())
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify([...narudzbe, rez.narudzba])]);
      }
      await spremi(client, rez.stanje, poruka, datum, podaci, rez.narudzba ? { narudzbaId: rez.narudzba.id, broj: rez.narudzba.broj, vrijeme } : null);
      await client.query("COMMIT");
      return { id, stanje: rez.stanje, poruka, narudzbaId: rez.narudzba?.id };
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally { client.release(); }
  }

  const ucitajTypenSve = async () => {
    const m = new Map();
    (await pool.query(SQL.typenSvi)).rows.forEach((r) => { if (!m.has(r.projekt_id)) m.set(r.projekt_id, r.podaci?.stavke || []); });
    return m;
  };
  const sirovo = express.raw({ type: () => true, limit: MAX_DATOTEKA });
  const izUpita = (q) => ({ vrsta: String(q.vrsta || ""), naziv: String(q.naziv || ""), projektId: String(q.projektId || ""), putanja: String(q.putanja || ""), izmijenjena: String(q.izmijenjena || "") });

  // ---------------- Most (X-Most-Token)
  app.get("/api/most/kupaonice/projekti", mostAutentikacija, obradi(async (req, res) => {
    const kupci = (await ucitajKljuc("kupci")) || [];
    const boPrelog = new Set(kupci.filter((k) => /b\s*&\s*o\s+prelog/i.test(String(k.naziv || ""))).map((k) => k.id));
    // narudzbaIzPdfa: most traži PDF narudžbe u podmapi "…Narudžb…" samo za projekte kupca B&O Prelog (odluka 15.12.2026.)
    const projekti = ((await ucitajKljuc("projekti")) || []).filter((p) => p.koristiNormativ && p.status !== "Arhiviran").map((p) => ({ id: p.id, sifra: p.sifra, naziv: p.naziv, mapa: p.mapa || "", narudzbaIzPdfa: boPrelog.has(p.kupacId) }));
    res.json({ projekti });
  }));
  app.put("/api/most/kupaonice/datoteka", mostAutentikacija, sirovo, obradi(async (req, res) => {
    res.json(await obradiDatoteku({ ...izUpita(req.query), bajtovi: req.body, izvor: "most", primio: "Most (server)" }));
  }));

  // ---------------- Preglednik
  app.put("/api/kupaonice/datoteka", autentikacija, sirovo, obradi(async (req, res) => {
    const pr = await prava(req);
    const q = izUpita(req.query);
    if (q.vrsta === "narudzba") throw greska(400, "Narudžbu iz PDF-a učitava most iz mape projekta.");
    if ((q.vrsta === "sheetmetal" || q.vrsta === "nest") && !(pravaPracenja && (await pravaPracenja(req)).uredjuje)) throw greska(403, "Popis profila i nestove učitava tko mijenja projekte.");
    if (q.vrsta === "plan" ? !pr.uredjujePlan : !pr.mijenjaProjekte) throw greska(403, q.vrsta === "plan" ? "Plan učitava tko uređuje Isporuke kupaonica." : "Vaša pozicija nema ovlaštenje za mijenjanje projekata.");
    res.json(await obradiDatoteku({ ...q, putanja: "", bajtovi: req.body, izvor: "rucno", primio: await imeZaposlenika(req.zaposlenikId) }));
  }));
  app.get("/api/kupaonice/planovi", autentikacija, obradi(async (req, res) => {
    const pr = await prava(req);
    if (!pr.citaPlan) throw greska(403, "Vaša pozicija nema pristup planu kupaonica.");
    const planovi = (await pool.query(SQL.planovi)).rows.map((r) => ({ ...r, rezultat: r.rezultat ? { sazetak: r.rezultat.sazetak, brojPromjena: (r.rezultat.promjene || []).length, rokovi: r.rezultat.rokovi || [], upozorenja: (r.rezultat.upozorenja || []).slice(0, 50) } : null }));
    const z = (await pool.query(SQL.zadnjiPlanPodaci)).rows[0];
    const zadnji = z ? { id: z.id, naziv: z.naziv, datum: z.datum, tjedni: z.podaci?.tjedni || [], nalozi: obogatiNaloge(z.podaci?.nalozi, (await ucitajKljuc("projekti")) || [], await ucitajTypenSve()) } : null;
    res.json({ planovi, zadnji, mozeUredjivati: pr.uredjujePlan });
  }));
  app.get("/api/kupaonice/planovi/:id", autentikacija, obradi(async (req, res) => {
    if (!(await prava(req)).citaPlan) throw greska(403, "Vaša pozicija nema pristup planu kupaonica.");
    const r = (await pool.query(SQL.jedanPlan, [String(req.params.id)])).rows[0];
    if (!r) throw greska(404, "Plan nije pronađen.");
    res.json({ ...r, podaci: r.podaci ? { ...r.podaci, nalozi: obogatiNaloge(r.podaci.nalozi, (await ucitajKljuc("projekti")) || [], await ucitajTypenSve()) } : null });
  }));
  app.post("/api/kupaonice/planovi/:id/ponisti", autentikacija, obradi(async (req, res) => {
    if (!(await prava(req)).uredjujePlan) throw greska(403, "Plan poništava tko uređuje Isporuke kupaonica.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const r = await client.query("SELECT value FROM app_data WHERE key = 'projekti' FOR UPDATE");
      const plan = (await client.query(SQL.jedanPlan, [String(req.params.id)])).rows[0];
      if (!plan) throw greska(404, "Plan nije pronađen.");
      if (plan.stanje !== "primijenjen") throw greska(409, "Poništiti se može samo primijenjen plan.");
      const rez = ponistiPlan(r.rows[0]?.value || [], plan.rezultat, { danas: iso(new Date()), vrijeme: new Date().toISOString(), naziv: plan.naziv });
      if (rez.vraceno || rez.rokova) {
        await client.query(`INSERT INTO app_data (key, value, updated_at) VALUES ('projekti', $1, now())
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(rez.projekti)]);
      }
      const ime = await imeZaposlenika(req.zaposlenikId);
      await client.query(SQL.ponisti, [plan.id, JSON.stringify({ ...plan.rezultat, ponisteno: { vrijeme: new Date().toISOString(), tko: ime, vraceno: rez.vraceno, preskoceno: rez.preskoceno, rokova: rez.rokova } })]);
      await client.query("COMMIT");
      res.json({ ok: true, vraceno: rez.vraceno, preskoceno: rez.preskoceno, rokova: rez.rokova });
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally { client.release(); }
  }));
  app.get("/api/kupaonice/narudzbe-pdf/:projektId", autentikacija, obradi(async (req, res) => {
    if (!(await prava(req)).citaProjekte) throw greska(403, "Vaša pozicija nema pristup projektima.");
    res.json({ datoteke: (await pool.query(SQL.narudzbeProjekta, [String(req.params.projektId)])).rows });
  }));
  app.get("/api/kupaonice/typen/:projektId", autentikacija, obradi(async (req, res) => {
    if (!(await prava(req)).citaProjekte) throw greska(403, "Vaša pozicija nema pristup projektima.");
    res.json({ datoteke: (await pool.query(SQL.typenProjekta, [String(req.params.projektId)])).rows });
  }));

  pripremi();
  return { pripremi, obradiDatoteku };
}

module.exports = { registrirajPlanKupaonica, procitajPlan, procitajTypenPdf, procitajTypenExcel, primijeniPlan, ponistiPlan, zadrziPlanskeDatume, obogatiNaloge, datumIzNaziva, kodProjekta, tekstPdfa };
