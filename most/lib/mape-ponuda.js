// Mape ponuda na serveru (odluke vlasnika 14.12.2026). Svaka ponuda ima svoju mapu "PON-2026-047_Naziv" (laser: "LAS-2026-041_Naziv")
// u mapi kupca, unutar statusne mape:
//   Econ_<god>_Ponude\ECON_Ponude_<god>_<HR|INO|LASER>\<mapa kupca>\<U izradi|Poslano|Prihvaćeno|Odbijeno|Nismo nudili>\PON-…_Naziv
// Kad se u ERP-u promijeni status, kupac, HR/INO ili naziv ponude, most mapu premjesti ili preimenuje. Prihvaćena ponuda dobiva
// u imenu i šifru projekta ("…_RN 170-336"). Sve revizije (_rev1, _rev2…) dijele jednu mapu, a ona prati status NAJNOVIJE verzije.
//
// Mapa se pravi samo za NOVE ponude (kojih nije bilo kad je ERP prvi put poslao popis — backend/mape-ponuda.js). Postojeća mapa čije
// ime počinje brojem ponude (ručno napravljena) se poveže i od tada se i ona premješta. PDF ponude ostaje gdje je (lib/dokumenti-z.js).
// Stare statusne mape (AKTIVNO, POSLANO, NISMO PONUDILI/NUDILI) preimenuju se u nova imena; mape upita u njima ostaju kakve jesu.
//
// Sigurnost: ništa se ne briše, ne kopira ni ne prepisuje (samo preimenovanje i nove prazne mape); dira se samo mapa ponude izravno
// u mapi kupca ili u njegovoj statusnoj mapi, prepoznata po broju ponude na početku imena; postojeće odredište → preskače se i javlja;
// dok premještanje nije uključeno u ERP-u, most samo javlja popis. Otvorena datoteka (Windows ne da premjestiti) → pokušava ponovno.
import fs from "node:fs";
import path from "node:path";
import { MAPE_DOKUMENATA, ZADANI_KORIJEN_DOKUMENATA } from "./dokumenti-z.js";

export const STATUSNE_MAPE = ["U izradi", "Poslano", "Prihvaćeno", "Odbijeno", "Nismo nudili"];
// Status ponude u ERP-u → statusna mapa. "Revizija" dobiva samo starija, zamijenjena verzija (mapa prati najnoviju).
export const MAPA_STATUSA = { "U izradi": "U izradi", Poslana: "Poslano", Revizija: "Poslano", Prihvaćena: "Prihvaćeno", Odbijena: "Odbijeno", "Nismo nudili": "Nismo nudili" };
const ALIJASI = [[/^aktivno$/i, "U izradi"], [/^u izradi$/i, "U izradi"], [/^poslano$/i, "Poslano"], [/^nismo\s+(po)?nudili$/i, "Nismo nudili"], [/^prihva[cć]eno$/i, "Prihvaćeno"], [/^odbijeno$/i, "Odbijeno"]];
const VRSTE = { HR: "ponudeHR", INO: "ponudeINO", LASER: "ponudeLaser" };
export const OSNOVNI_BROJ = /^(PON|LAS)-(\d{4})-(\d{1,5})$/i;

const nfc = (s) => String(s ?? "").normalize("NFC");
const kljuc = (p) => path.normalize(String(p)).replace(/[\\/]+$/, "").toLowerCase(); // Windows ne razlikuje velika i mala slova
const izbjegni = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const podmape = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => nfc(d.name)); } catch { return []; } };

// Statusna mapa po imenu (i stara imena): "POSLANO" → "Poslano", "NISMO PONUDILI" → "Nismo nudili"; inače null.
export const kanonskaStatusna = (ime) => { const n = nfc(ime).trim(); for (const [re, k] of ALIJASI) if (re.test(n)) return k; return null; };
// Dio imena mape iz teksta iz ERP-a: bez znakova koje Windows ne dopušta, bez točke/razmaka na kraju, najviše max znakova.
export const cistiIme = (s, max = 60) => nfc(s).replace(/[\\/:*?"<>|\u0000-\u001F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max).replace(/[. ]+$/, "").trim();
const REZERVIRANA = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
// Ručno upisana mapa kupca: samo ime (bez putanje).
export const ispravnoImeMape = (s) => { const t = nfc(s).trim(); return !!t && t.length <= 100 && !/[\\/:*?"<>|\u0000-\u001F]/.test(t) && !/^\.+$/.test(t) && !/[. ]$/.test(t) && !REZERVIRANA.test(t); };
export const imeMapePonude = (p) => {
  const opis = cistiIme(p.naziv, 60);
  const rn = p.status === "Prihvaćena" ? cistiIme(p.projektSifra, 30) : "";
  return `${String(p.broj).toUpperCase()}${opis ? `_${opis}` : ""}${rn ? `_${rn}` : ""}`;
};
export const pripadaPonudi = (ime, broj) => new RegExp(`^${izbjegni(String(broj))}(?:[_ ]|$)`, "i").test(nfc(ime).trim());

// Usporedba naziva kupca u ERP-u s imenima postojećih mapa kupaca (npr. "B&O Bau NRW GmbH" → "B&O", "Steelmont d.o.o." → "6_Steelmont").
const BEZ_ZNACENJA = new Set(["gmbh", "mbh", "gesmbh", "ges", "doo", "d", "o", "m", "b", "h", "co", "kg", "ag", "sro", "s", "r", "ltd", "inc", "&", "und", "and", "–", "—"]);
export const tokeniNaziva = (ime) => nfc(ime).toLowerCase().replace(/^\d+_/, "").replace(/[-_.,;()[\]/–—]+/g, " ").split(/\s+/).filter((t) => t && !BEZ_ZNACENJA.has(t));
const prefiks = (a, b) => a.length <= b.length && a.every((t, i) => t === b[i]);
const sadrzi = (manji, veci) => { for (let i = 0; i + manji.length <= veci.length; i++) if (manji.every((t, j) => t === veci[i + j])) return true; return false; };
// Najbolja postojeća mapa kupca: { ime } | { dvosmisleno: [imena] } | null.
export function nadjiMapuKupca(nazivKupca, imenaMapa) {
  const k = tokeniNaziva(nazivKupca);
  if (!k.length) return null;
  let najbolji = [], ocjena = 0;
  for (const ime of imenaMapa) {
    const m = tokeniNaziva(ime);
    if (!m.length) continue;
    const o = prefiks(m, k) || prefiks(k, m) ? 100 + Math.min(m.length, k.length) : sadrzi(m, k) ? 50 + m.length : 0;
    if (!o) continue;
    if (o > ocjena) { najbolji = [ime]; ocjena = o; } else if (o === ocjena) najbolji.push(ime);
  }
  if (!najbolji.length) return null;
  return najbolji.length === 1 ? { ime: najbolji[0] } : { dvosmisleno: najbolji };
}
// Ime nove mape kupca: naziv bez pravnog oblika ("Komet d.o.o." → "Komet", "Huber & Sohn GmbH & Co. KG" → "Huber & Sohn").
export const kratkoImeKupca = (naziv) => cistiIme(nfc(naziv).replace(/\s*[,(].*$/, "").replace(/\s+(GmbH|mbH|d\.\s?o\.\s?o\.?|j\.\s?d\.\s?o\.\s?o\.?|Ges\.?\s?m\.?\s?b\.?\s?H\.?|AG|KG|s\.\s?r\.\s?o\.|Ltd\.?)(\s.*)?$/i, ""), 60);

// Korijen vrste ponuda za godinu: <korijen godine>\Econ_<god>_Ponude\ECON_Ponude_<god>_<HR|INO|LASER>.
export function korijenVrste(vrsta, godina, okolina = {}) {
  const mape = { ...MAPE_DOKUMENATA, ...(okolina.postavke?.mapeDokumenata || {}) };
  const rel = mape[VRSTE[vrsta]];
  if (!rel) return null;
  const g = String(godina);
  const korijenGodine = path.normalize((okolina.korijenDokumenata || okolina.postavke?.korijenDokumenata || ZADANI_KORIJEN_DOKUMENATA).split("{godina}").join(g));
  return { korijenGodine, korijen: path.join(korijenGodine, ...rel.split("{godina}").join(g).split(/[\\/]+/).filter(Boolean)) };
}

// ponude = [{ broj (osnovni, bez _revN), vrsta: "HR"|"INO"|"LASER"|null, kupacId, kupac (naziv), mapaKupca (ručno), naziv, status,
//             projektSifra, nova }] iz ERP-a. Vraća plan: preimenovanje statusnih mapa, nove mape i premještanja ponuda, preskočeno s
// razlogom, gdje je koja mapa sada (mape) i koje se mape kupaca koriste (mapeKupaca).
export function planMapaPonuda(ponude, okolina = {}) {
  const svi = (Array.isArray(ponude) ? ponude : []).filter((p) => p && OSNOVNI_BROJ.test(String(p.broj || "")));
  const statusne = [], premjesti = [], preskoceno = [], mape = {}, mapeKupaca = [];
  const godine = [...new Set(svi.map((p) => Number(OSNOVNI_BROJ.exec(p.broj)[2])))];
  const korijeni = new Map(); // "VRSTA|god" → { korijen, korijenGodine, postoji }
  for (const g of godine) for (const v of Object.keys(VRSTE)) {
    const k = korijenVrste(v, g, okolina);
    if (k) korijeni.set(`${v}|${g}`, { ...k, vrsta: v, godina: g, postoji: fs.existsSync(k.korijen) });
  }

  // 1) Statusne mape u mapama kupaca: stara imena → nova; i popis mapa ponuda (izravno u mapi kupca ili u statusnoj mapi).
  const preimenuj = new Map(); // kljuc(stara statusna) → nova putanja
  const nadjene = new Map();   // broj (mala slova) → [{ putanja, efektivno, mapaKupca }]
  const imenaKupaca = new Map(); // korijen → [imena mapa kupaca]
  for (const k of korijeni.values()) {
    if (!k.postoji) continue;
    const kupci = podmape(k.korijen);
    imenaKupaca.set(k.korijen, kupci);
    for (const kupac of kupci) {
      const mk = path.join(k.korijen, kupac);
      const djeca = podmape(mk);
      const zauzeto = new Set(djeca.map((d) => d.toLowerCase()));
      for (const d of djeca) {
        const kan = kanonskaStatusna(d);
        if (kan && kan !== d) {
          const od = path.join(mk, d), cilj = path.join(mk, kan);
          if (d.toLowerCase() !== kan.toLowerCase() && zauzeto.has(kan.toLowerCase())) preskoceno.push({ mapa: od, razlog: `U mapi kupca već postoji "${kan}" — "${d}" se ne preimenuje (spojite ručno).` });
          else { statusne.push({ vrsta: "statusna", od, do: cilj }); preimenuj.set(kljuc(od), cilj); zauzeto.add(kan.toLowerCase()); }
        }
      }
      const dodaj = (putanja, efektivno) => {
        const m = /^((?:PON|LAS)-\d{4}-\d{1,5})(?:[_ ]|$)/i.exec(path.basename(putanja));
        if (!m) return;
        const b = m[1].toLowerCase();
        if (!nadjene.has(b)) nadjene.set(b, []);
        nadjene.get(b).push({ putanja, efektivno, mapaKupca: mk });
      };
      for (const d of djeca) {
        const pd = path.join(mk, d);
        if (kanonskaStatusna(d)) {
          const ef = preimenuj.get(kljuc(pd)) || pd;
          for (const x of podmape(pd)) dodaj(path.join(pd, x), path.join(ef, x));
        } else dodaj(pd, pd);
      }
    }
  }

  // 2) Mapa kupca po vrsti: ručno upisana u ERP-u, postojeća slična (npr. "B&O"), inače nova s kratkim imenom kupca.
  const kupacZa = new Map();
  const mapaKupca = (p, k) => {
    const id = `${p.kupacId}|${k.korijen}|${String(p.mapaKupca || "").trim()}`;
    if (kupacZa.has(id)) return kupacZa.get(id);
    let r;
    const rucno = String(p.mapaKupca || "").trim();
    if (rucno) r = ispravnoImeMape(rucno) ? { ime: cistiIme(rucno, 100), izvor: "rucno" } : { greska: `Ručno upisana mapa kupca "${rucno.slice(0, 60)}" nije ispravno ime mape (bez \\ / : * ? " < > |).` };
    else {
      const n = nadjiMapuKupca(p.kupac, imenaKupaca.get(k.korijen) || []);
      if (n?.ime) r = { ime: n.ime, izvor: "postojeca" };
      else if (n?.dvosmisleno) r = { greska: `Za kupca "${p.kupac}" odgovara više mapa (${n.dvosmisleno.join(", ")}) — upišite "Mapa ponuda" kod kupca u ERP-u.` };
      else { const ime = kratkoImeKupca(p.kupac); r = ime ? { ime, izvor: "nova" } : { greska: "Kupac nema naziv." }; }
    }
    if (r.ime) mapeKupaca.push({ kupacId: p.kupacId, vrsta: k.vrsta, mapa: r.ime, izvor: r.izvor });
    kupacZa.set(id, r);
    return r;
  };

  // 3) Gdje bi koja ponuda trebala biti.
  for (const p of svi) {
    const broj = String(p.broj).toUpperCase();
    const godina = Number(OSNOVNI_BROJ.exec(broj)[2]);
    const lista = nadjene.get(broj.toLowerCase()) || [];
    const osnova = { broj, status: p.status || "" };
    if (lista.length > 1) { preskoceno.push({ ...osnova, razlog: `Više mapa počinje brojem ${broj} (${lista.map((x) => x.putanja).join("; ")}) — ostavite jednu.` }); continue; }
    const postojeca = lista[0] || null;
    if (postojeca) mape[broj] = postojeca.putanja;
    if (!postojeca && !p.nova) continue; // starija ponuda bez mape: samo nove dobivaju mapu
    let vrsta = broj.startsWith("LAS") ? "LASER" : p.vrsta === "HR" || p.vrsta === "INO" ? p.vrsta : null;
    if (!vrsta && postojeca) vrsta = [...korijeni.values()].find((k) => k.godina === godina && kljuc(postojeca.putanja).startsWith(kljuc(k.korijen) + path.sep))?.vrsta || null;
    if (!vrsta) { preskoceno.push({ ...osnova, razlog: "Na ponudi nije odabrano HR ili INO — odaberite u ponudi." }); continue; }
    const k = korijeni.get(`${vrsta}|${godina}`);
    if (!k) continue;
    if (!fs.existsSync(k.korijenGodine)) { preskoceno.push({ ...osnova, razlog: `Mapa godine ne postoji: ${k.korijenGodine} (je li Z: spojen?)` }); continue; }
    if (!p.kupacId) { preskoceno.push({ ...osnova, razlog: "Ponuda nema kupca." }); continue; }
    const mk = mapaKupca(p, k);
    if (mk.greska) { preskoceno.push({ ...osnova, razlog: mk.greska }); continue; }
    const statusna = MAPA_STATUSA[p.status] || "U izradi";
    const cilj = path.join(k.korijen, mk.ime, statusna, imeMapePonude({ ...p, broj }));
    if (!postojeca) {
      if (fs.existsSync(cilj)) { mape[broj] = cilj; continue; }
      premjesti.push({ vrsta: "nova", ...osnova, do: cilj, kupac: mk.ime, novaMapaKupca: !fs.existsSync(path.join(k.korijen, mk.ime)) });
      continue;
    }
    if (path.normalize(postojeca.efektivno) === path.normalize(cilj)) continue;
    // Mapa je kod drugog kupca: seli se samo ako je to mapa ove ponude po imenu (npr. promijenjena "Mapa ponuda" kod kupca);
    // ručno napravljena mapa s drugim imenom (vjerojatno krivi broj u imenu) ostaje i javlja se.
    const bezRn = (ime) => nfc(ime).replace(/_RN [^_]*$/i, "").toLowerCase();
    if (kljuc(postojeca.mapaKupca) !== kljuc(path.join(k.korijen, mk.ime)) && bezRn(path.basename(postojeca.putanja)) !== bezRn(path.basename(cilj))) {
      preskoceno.push({ ...osnova, mapa: postojeca.putanja, razlog: `Mapa je u mapi kupca "${path.basename(postojeca.mapaKupca)}", a ponuda ${broj} je u ERP-u za kupca "${p.kupac}" (${cistiIme(p.naziv, 60)}) — provjerite broj u imenu mape. Most je ne premješta.` });
      continue;
    }
    if (fs.existsSync(cilj) && kljuc(cilj) !== kljuc(postojeca.efektivno)) { preskoceno.push({ ...osnova, mapa: postojeca.putanja, razlog: `Na odredištu već postoji mapa istog imena (${cilj}) — riješite ručno.` }); continue; }
    premjesti.push({ vrsta: "premjesti", ...osnova, od: postojeca.putanja, do: cilj, kupac: mk.ime });
  }
  return { statusne, premjesti, preskoceno, mape, mapeKupaca };
}

// Provedba plana: prvo statusne mape, pa nove mape i premještanja ponuda. Izvor i odredište provjeravaju se neposredno prije.
export function provediMapePonuda(stavke, { rename = fs.renameSync, mkdir = fs.mkdirSync, sada = () => new Date().toISOString() } = {}) {
  const provedeno = [], ceka = [];
  for (const s of stavke) {
    try {
      if (s.vrsta === "nova") {
        if (fs.existsSync(s.do)) throw Object.assign(new Error("Mapa istog imena već postoji."), { nasa: true });
        mkdir(s.do, { recursive: true });
      } else {
        if (!fs.existsSync(s.od)) throw Object.assign(new Error("Mapa više nije na starom mjestu (premještena ili preimenovana u međuvremenu)."), { nasa: true });
        const istaMapa = kljuc(s.od) === kljuc(s.do); // samo velika/mala slova (npr. POSLANO → Poslano)
        if (!istaMapa && fs.existsSync(s.do)) throw Object.assign(new Error("Na odredištu već postoji mapa istog imena — riješite ručno."), { nasa: true });
        const roditelj = path.dirname(s.do);
        if (!fs.existsSync(roditelj)) mkdir(roditelj, { recursive: true });
        rename(s.od, s.do);
      }
      provedeno.push({ ...s, vrijeme: sada() });
    } catch (e) {
      const kod = e?.code;
      const greska = e?.nasa ? e.message
        : ["EPERM", "EBUSY", "EACCES"].includes(kod) ? `Windows ne da premjestiti mapu (${kod}): neka datoteka u njoj je vjerojatno otvorena, ili most nema prava na mapu. Most pokušava ponovno svakih 5 minuta.`
        : `Neočekivana greška: ${e.message}`;
      ceka.push({ ...s, greska });
    }
  }
  return { provedeno, ceka };
}

const javno = (s) => ({ vrsta: s.vrsta, broj: s.broj || "", status: s.status || "", od: s.od || "", do: s.do, kupac: s.kupac || "", ...(s.novaMapaKupca ? { novaMapaKupca: true } : {}), ...(s.vrijeme ? { vrijeme: s.vrijeme } : {}), ...(s.greska ? { greska: s.greska } : {}) });

// Jedan krug (svakih 5 minuta, most.js): ERP daje ponude i je li uključeno; most napravi plan, provede ga ako je uključeno i javi stanje.
let zadnjaCekanja = "";
export async function uskladiMapePonuda(api, okolina, log) {
  const odg = await api("GET", "/api/most/ponude-za-mape");
  if (!Array.isArray(odg?.ponude)) return null;
  const ukljuceno = !!odg.ukljuceno;
  let plan = planMapaPonuda(odg.ponude, okolina);
  if (okolina.probno) {
    const n = plan.statusne.length + plan.premjesti.length;
    if (n) log(`[PROBNO] Mape ponuda: ${n} promjena bi se napravilo (ništa se ne mijenja, ERP-u se ne javlja).`);
    return { plan, provedeno: [], ceka: [] };
  }
  let provedeno = [], ceka = [];
  if (ukljuceno) {
    const r1 = provediMapePonuda(plan.statusne);
    plan = planMapaPonuda(odg.ponude, okolina); // ponovno, nakon preimenovanja statusnih mapa
    const r2 = provediMapePonuda(plan.premjesti);
    provedeno = [...r1.provedeno, ...r2.provedeno];
    ceka = [...r1.ceka, ...r2.ceka];
    for (const s of provedeno) {
      if (s.broj) plan.mape[s.broj] = s.do;
      log(s.vrsta === "statusna" ? `Mape ponuda: ${s.od} → ${path.basename(s.do)}`
        : s.vrsta === "nova" ? `Mape ponuda: nova mapa ${s.broj}: ${s.do}${s.novaMapaKupca ? " (nova mapa kupca)" : ""}`
        : `Mape ponuda: ${s.broj} (${s.status}): ${s.od} → ${s.do}`);
    }
  }
  const cekanja = ceka.map((c) => `${c.od || c.do}|${c.greska}`).join("\n");
  if (cekanja !== zadnjaCekanja) {
    for (const c of ceka) log(`Mape ponuda: nije napravljeno ${c.od || c.do}: ${c.greska}`);
    zadnjaCekanja = cekanja;
  }
  const gotovo = new Set(provedeno.map((s) => kljuc(s.od || s.do)));
  const cekaK = new Set(ceka.map((s) => kljuc(s.od || s.do)));
  const preostalo = [...(ukljuceno ? [] : plan.statusne), ...plan.premjesti].filter((s) => !gotovo.has(kljuc(s.od || s.do)) && !cekaK.has(kljuc(s.od || s.do)));
  await api("POST", "/api/most/mape-ponuda", {
    ukljuceno,
    plan: preostalo.map(javno),
    provedeno: provedeno.map(javno),
    ceka: ceka.map(javno),
    preskoceno: plan.preskoceno,
    mape: plan.mape,
    mapeKupaca: plan.mapeKupaca,
  });
  return { plan, provedeno, ceka };
}
