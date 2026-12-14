// Mape ponuda (lib/mape-ponuda.js): imena, mapa kupca, preimenovanje statusnih mapa, nove mape, premještanje po statusu, povezivanje
// postojeće mape s brojem ponude, zaštite (više mapa, bez HR/INO, otvorena datoteka) — na privremenoj mapi, bez ERP-a i bez Z:.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { planMapaPonuda, provediMapePonuda, uskladiMapePonuda, kanonskaStatusna, cistiIme, imeMapePonude, nadjiMapuKupca, kratkoImeKupca, ispravnoImeMape, pripadaPonudi, korijenVrste } from "../lib/mape-ponuda.js";

let neuspjeh = 0;
const provjeri = (uvjet, opis, detalj) => { console.log(`${uvjet ? "OK " : "NE!"} ${opis}${!uvjet && detalj !== undefined ? `  → ${JSON.stringify(detalj)}` : ""}`); if (!uvjet) neuspjeh++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "econ-mape-ponuda-"));
const okolina = { korijenDokumenata: path.join(dir, "ECON_{godina}"), postavke: {} };
const INO = path.join(dir, "ECON_2026", "Econ_2026_Ponude", "ECON_Ponude_2026_INO");
const HR = path.join(dir, "ECON_2026", "Econ_2026_Ponude", "ECON_Ponude_2026_HR");
const LAS = path.join(dir, "ECON_2026", "Econ_2026_Ponude", "ECON_Ponude_2026_LASER");
const mapa = (...d) => { const p = path.join(...d); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, "upit.pdf"), "x"); return p; };
const postoji = (p) => fs.existsSync(p);
const imena = (p) => (postoji(p) ? fs.readdirSync(p).sort() : []);

try {
  // ---------------- pomoćne ----------------
  provjeri(kanonskaStatusna("AKTIVNO") === "U izradi" && kanonskaStatusna("POSLANO") === "Poslano" && kanonskaStatusna("NISMO PONUDILI") === "Nismo nudili" && kanonskaStatusna("NISMO NUDILI") === "Nismo nudili"
    && kanonskaStatusna("Prihvaćeno") === "Prihvaćeno" && kanonskaStatusna("odbijeno") === "Odbijeno" && kanonskaStatusna("U izradi") === "U izradi" && kanonskaStatusna("Aktivno staro") === null && kanonskaStatusna("CAD") === null, "statusne mape i stara imena");
  provjeri(cistiIme('Hala: "Nova"/Stari dio*?. ') === "Hala Nova Stari dio", "ime bez zabranjenih znakova i točke na kraju", cistiIme('Hala: "Nova"/Stari dio*?. '));
  provjeri(imeMapePonude({ broj: "pon-2026-045", naziv: "Anfrage 257001-05", status: "Poslana", projektSifra: "RN 170-336" }) === "PON-2026-045_Anfrage 257001-05", "ime mape (bez projekta dok nije prihvaćena)");
  provjeri(imeMapePonude({ broj: "PON-2026-045", naziv: "Anfrage 257001-05", status: "Prihvaćena", projektSifra: "RN 170-336" }) === "PON-2026-045_Anfrage 257001-05_RN 170-336", "prihvaćena: šifra projekta u imenu");
  provjeri(imeMapePonude({ broj: "LAS-2026-041", naziv: "", status: "U izradi" }) === "LAS-2026-041", "bez naziva samo broj");
  provjeri(pripadaPonudi("PON-2026-045_Anfrage", "PON-2026-045") && pripadaPonudi("pon-2026-045 x", "PON-2026-045") && pripadaPonudi("PON-2026-045", "PON-2026-045") && !pripadaPonudi("PON-2026-0451_x", "PON-2026-045"), "mapa pripada broju ponude");
  provjeri(ispravnoImeMape("B&O") && ispravnoImeMape("6_Steelmont") && !ispravnoImeMape("a/b") && !ispravnoImeMape("..") && !ispravnoImeMape("x.") && !ispravnoImeMape("CON") && !ispravnoImeMape(""), "ručno ime mape kupca");
  const mapeINO = ["ACEEE", "B&O", "Bekherti", "Bernert", "Huber & Sohn", "IAB", "KDC", "MM Fassaden", "SB", "URBAS"];
  const mk = (n, popis = mapeINO) => nadjiMapuKupca(n, popis)?.ime || null;
  provjeri(mk("B&O Bau NRW GmbH") === "B&O" && mk("B&O Bau Werke GmbH (Werk Holzbau, Frankfurt/Oder)") === "B&O" && mk("Huber & Sohn GmbH & Co. KG") === "Huber & Sohn" && mk("IAB Industrieanlagenbau GmbH") === "IAB"
    && mk("URBAS Maschinenfabrik Ges.m.b.H") === "URBAS" && mk("MM FASSADEN GmbH") === "MM Fassaden" && mk("KDC-Technik GmbH") === "KDC" && mk("SB Stahlbau-Industriemontagen GmbH") === "SB"
    && mk("Guy Bernert – Treppenbau-Stahlbau-3D Konstruktion") === "Bernert", "mapa kupca: postojeće mape INO");
  provjeri(mk("Bekehrti GmbH") === null && mk("Komet d.o.o.") === null, "nema sličnog imena → nova mapa");
  const mapeLAS = ["1_InoxMont - VS d.o.o-Usluga rezanja cijevi", "2_Štampar_Usluga rezanja", "3_AC Group", "6_Steelmont"];
  provjeri(mk("Steelmont d.o.o.", mapeLAS) === "6_Steelmont" && mk("Inoxmont-VS d.o.o.", mapeLAS) === "1_InoxMont - VS d.o.o-Usluga rezanja cijevi" && mk("AC Group d.o.o.", mapeLAS) === "3_AC Group", "mapa kupca: numerirane mape LASER");
  provjeri(JSON.stringify(nadjiMapuKupca("AC Group d.o.o.", ["AC-Group", "AC Group"])?.dvosmisleno) === JSON.stringify(["AC-Group", "AC Group"]), "dvije jednako dobre mape → dvosmisleno");
  provjeri(kratkoImeKupca("Komet d.o.o.") === "Komet" && kratkoImeKupca("Huber & Sohn GmbH & Co. KG") === "Huber & Sohn" && kratkoImeKupca("URBAS Maschinenfabrik Ges.m.b.H") === "URBAS Maschinenfabrik" && kratkoImeKupca("B&O Bau Werke GmbH (Werk Holzbau)") === "B&O Bau Werke", "kratko ime nove mape kupca");
  provjeri(korijenVrste("INO", 2026, okolina).korijen === INO && korijenVrste("LASER", 2026, {}).korijen === path.normalize("Z:/ECON_2026/ECON_2026/Econ_2026_Ponude/ECON_Ponude_2026_LASER"), "korijen vrste ponuda (zadano Z:)");

  // ---------------- početno stanje ----------------
  const iab045 = mapa(INO, "IAB", "AKTIVNO", "PON-2026-045_Anfrage 257001-05");   // postojeća ručna mapa s brojem → poveže se
  mapa(INO, "IAB", "AKTIVNO", "Anfrage 999");                                       // mapa upita → ostaje (samo se AKTIVNO preimenuje)
  mapa(INO, "IAB", "POSLANO", "Anfrage 257005-77");
  mapa(INO, "B&O", "POSLANO", "Hessenring Rüsselsheim");
  mapa(INO, "B&O", "NISMO PONUDILI", "Offenbach");                                  // dvije stare "nismo" mape u istom kupcu:
  mapa(INO, "B&O", "NISMO NUDILI", "Isto");                                         // jedna se preimenuje, druga se javlja
  mapa(HR, "B&O Prelog", "Kranska staza");                                          // tematska mapa → ne dira se
  mapa(LAS, "6_Steelmont", "1_2026-00066");
  mapa(INO, "SB", "PON-2026-053_A");                                                // dvije mape istog broja → ne dira se
  mapa(INO, "SB", "AKTIVNO", "PON-2026-053_B");
  const kdc056 = mapa(INO, "KDC", "AKTIVNO", "PON-2026-056_Anfrage 777");            // ručna mapa s brojem ponude DRUGOG kupca → ne seli se
  const kupci = { bo: "B&O Bau NRW GmbH", iab: "IAB Industrieanlagenbau GmbH", st: "Steelmont d.o.o.", ko: "Komet d.o.o.", sb: "SB Stahlbau-Industriemontagen GmbH", hu: "Huber & Sohn GmbH & Co. KG" };
  const P = (broj, kupacId, o = {}) => ({ broj, vrsta: "INO", kupacId, kupac: kupci[kupacId], mapaKupca: "", naziv: "Ponuda", status: "U izradi", projektSifra: "", nova: true, ...o });
  let ponude = [
    P("PON-2026-045", "iab", { naziv: "Anfrage 257001-05", status: "Poslana", nova: false }),
    P("PON-2026-050", "bo", { naziv: "Balkone Köln: Haus/2" }),
    P("PON-2026-051", "bo", { vrsta: null }),
    P("PON-2026-010", "bo", { nova: false, status: "Odbijena" }),
    P("LAS-2026-041", "st", { vrsta: "LASER", naziv: "Usluga laserskog rezanja" }),
    P("PON-2026-052", "ko", { vrsta: "HR", naziv: "Ograda" }),
    P("PON-2026-053", "sb"),
    P("PON-2026-054", "hu", { mapaKupca: "Huber/Sohn" }),
    P("PON-2026-055", "hu", { mapaKupca: "Huber & Sohn", status: "Nismo nudili" }),
    P("PON-2026-056", "bo", { naziv: "Distanzstücke", status: "Poslana", nova: false }),
  ];

  // ---------------- plan (isključeno: samo popis) ----------------
  const plan = planMapaPonuda(ponude, okolina);
  const st = (od) => plan.statusne.find((s) => s.od === od);
  provjeri(st(path.join(INO, "IAB", "AKTIVNO"))?.do === path.join(INO, "IAB", "U izradi") && st(path.join(INO, "IAB", "POSLANO"))?.do === path.join(INO, "IAB", "Poslano") && st(path.join(INO, "B&O", "POSLANO"))?.do === path.join(INO, "B&O", "Poslano"), "statusne: AKTIVNO → U izradi, POSLANO → Poslano", plan.statusne);
  provjeri(st(path.join(INO, "B&O", "NISMO NUDILI"))?.do === path.join(INO, "B&O", "Nismo nudili") && !st(path.join(INO, "B&O", "NISMO PONUDILI")) && plan.preskoceno.some((x) => x.mapa === path.join(INO, "B&O", "NISMO PONUDILI") && /već postoji "Nismo nudili"/.test(x.razlog)), "dvije stare 'nismo' mape: jedna se preimenuje, druga se javlja", plan.preskoceno);
  provjeri(!plan.statusne.some((s) => s.od.includes("Kranska")) && !plan.statusne.some((s) => s.od.includes("6_Steelmont")), "tematske i numerirane mape se ne preimenuju");
  const pm = (b) => plan.premjesti.find((s) => s.broj === b);
  provjeri(pm("PON-2026-045")?.vrsta === "premjesti" && pm("PON-2026-045").od === iab045 && pm("PON-2026-045").do === path.join(INO, "IAB", "Poslano", "PON-2026-045_Anfrage 257001-05"), "postojeća mapa s brojem (starija ponuda) → Poslano", pm("PON-2026-045"));
  provjeri(pm("PON-2026-050")?.vrsta === "nova" && pm("PON-2026-050").do === path.join(INO, "B&O", "U izradi", "PON-2026-050_Balkone Köln Haus 2"), "nova ponuda → B&O\\U izradi (ime očišćeno)", pm("PON-2026-050"));
  provjeri(!pm("PON-2026-051") && plan.preskoceno.some((x) => x.broj === "PON-2026-051" && /HR ili INO/.test(x.razlog)), "nova bez HR/INO → javlja se");
  provjeri(!pm("PON-2026-010") && !plan.preskoceno.some((x) => x.broj === "PON-2026-010"), "starija ponuda bez mape → ništa (samo nove)");
  provjeri(pm("LAS-2026-041")?.do === path.join(LAS, "6_Steelmont", "U izradi", "LAS-2026-041_Usluga laserskog rezanja"), "laser → 6_Steelmont\\U izradi", pm("LAS-2026-041"));
  provjeri(pm("PON-2026-052")?.do === path.join(HR, "Komet", "U izradi", "PON-2026-052_Ograda") && pm("PON-2026-052").novaMapaKupca === true, "HR, novi kupac → nova mapa kupca Komet", pm("PON-2026-052"));
  provjeri(!pm("PON-2026-053") && plan.preskoceno.some((x) => x.broj === "PON-2026-053" && /Više mapa/.test(x.razlog)), "dvije mape istog broja → ne dira se");
  provjeri(!pm("PON-2026-054") && plan.preskoceno.some((x) => x.broj === "PON-2026-054" && /nije ispravno ime/.test(x.razlog)), "neispravna ručna mapa kupca → javlja se");
  provjeri(pm("PON-2026-055")?.do === path.join(INO, "Huber & Sohn", "Nismo nudili", "PON-2026-055_Ponuda") && pm("PON-2026-055").novaMapaKupca === true, "ručno upisana mapa kupca + Nismo nudili", pm("PON-2026-055"));
  provjeri(!pm("PON-2026-056") && plan.preskoceno.some((x) => x.broj === "PON-2026-056" && x.mapa === kdc056 && /mapi kupca "KDC".*provjerite broj/.test(x.razlog)), "ručna mapa kod drugog kupca → ne seli se, javlja se", plan.preskoceno.find((x) => x.broj === "PON-2026-056"));
  provjeri(plan.mape["PON-2026-045"] === iab045 && !plan.mape["PON-2026-050"], "mape: postojeća poznata, nova još ne");
  provjeri(plan.mapeKupaca.some((m) => m.kupacId === "bo" && m.vrsta === "INO" && m.mapa === "B&O" && m.izvor === "postojeca") && plan.mapeKupaca.some((m) => m.kupacId === "ko" && m.mapa === "Komet" && m.izvor === "nova") && plan.mapeKupaca.some((m) => m.kupacId === "hu" && m.izvor === "rucno"), "mape kupaca s izvorom", plan.mapeKupaca);

  // ---------------- uskladi preko lažnog ERP-a ----------------
  let ukljuceno = false;
  const poslano = [];
  const api = async (metoda, ruta, tijelo) => {
    if (metoda === "GET" && ruta === "/api/most/ponude-za-mape") return { ukljuceno, ponude };
    if (metoda === "POST" && ruta === "/api/most/mape-ponuda") { poslano.push(tijelo); return { ok: true }; }
    throw new Error(`neočekivano ${metoda} ${ruta}`);
  };
  const zapisi = [];
  const log = (...a) => zapisi.push(a.join(" "));
  await uskladiMapePonuda(api, { ...okolina, probno: true }, log);
  provjeri(poslano.length === 0 && postoji(path.join(INO, "IAB", "AKTIVNO")) && zapisi.some((z) => z.includes("[PROBNO]")), "probni način: ništa se ne mijenja ni ne javlja");
  await uskladiMapePonuda(api, okolina, log);
  provjeri(poslano.length === 1 && postoji(path.join(INO, "IAB", "AKTIVNO")) && !postoji(path.join(INO, "B&O", "U izradi")), "isključeno: ništa se ne mijenja");
  provjeri(poslano[0].ukljuceno === false && poslano[0].plan.some((s) => s.vrsta === "statusna") && poslano[0].plan.some((s) => s.vrsta === "nova" && s.broj === "PON-2026-050") && poslano[0].provedeno.length === 0, "isključeno: ERP dobiva popis za pregled", poslano[0].plan.length);

  ukljuceno = true;
  await uskladiMapePonuda(api, okolina, log);
  const r = poslano[1];
  provjeri(imena(path.join(INO, "IAB")).join("|") === "Poslano|U izradi" && imena(path.join(INO, "IAB", "U izradi")).join("|") === "Anfrage 999", "IAB: AKTIVNO → U izradi (upit ostao), 045 premještena", imena(path.join(INO, "IAB")));
  provjeri(imena(path.join(INO, "IAB", "Poslano")).join("|") === "Anfrage 257005-77|PON-2026-045_Anfrage 257001-05" && postoji(path.join(INO, "IAB", "Poslano", "PON-2026-045_Anfrage 257001-05", "upit.pdf")), "045 u Poslano sa sadržajem", imena(path.join(INO, "IAB", "Poslano")));
  provjeri(imena(path.join(INO, "B&O")).includes("Poslano") && !imena(path.join(INO, "B&O")).includes("POSLANO") && imena(path.join(INO, "B&O")).includes("Nismo nudili") && imena(path.join(INO, "B&O")).includes("NISMO PONUDILI"), "B&O: POSLANO → Poslano (samo slova), NISMO PONUDILI ostaje", imena(path.join(INO, "B&O")));
  provjeri(postoji(path.join(INO, "B&O", "U izradi", "PON-2026-050_Balkone Köln Haus 2")) && postoji(path.join(LAS, "6_Steelmont", "U izradi", "LAS-2026-041_Usluga laserskog rezanja")) && postoji(path.join(HR, "Komet", "U izradi", "PON-2026-052_Ograda")) && postoji(path.join(INO, "Huber & Sohn", "Nismo nudili", "PON-2026-055_Ponuda")), "nove mape napravljene");
  provjeri(r.ukljuceno && r.provedeno.length >= 9 && r.ceka.length === 0 && r.plan.length === 0, "javljeno: provedeno, ništa ne čeka", { p: r.provedeno.length, c: r.ceka, pl: r.plan });
  provjeri(r.mape["PON-2026-045"] === path.join(INO, "IAB", "Poslano", "PON-2026-045_Anfrage 257001-05") && r.mape["PON-2026-050"] === path.join(INO, "B&O", "U izradi", "PON-2026-050_Balkone Köln Haus 2"), "javljene nove putanje mapa", r.mape);
  provjeri(zapisi.some((z) => z.includes("nova mapa PON-2026-052") && z.includes("nova mapa kupca")), "zapisnik: nova mapa kupca");

  await uskladiMapePonuda(api, okolina, log);
  provjeri(poslano[2].plan.length === 0 && poslano[2].provedeno.length === 0, "drugi krug: sve je na mjestu", poslano[2].plan);

  // ---------------- promjene u ERP-u ----------------
  ponude = ponude.map((p) => (p.broj === "PON-2026-045" ? { ...p, status: "Prihvaćena", projektSifra: "RN 170-336" }
    : p.broj === "PON-2026-050" ? { ...p, status: "Poslana", naziv: "Balkone Köln" }
    : p.broj === "LAS-2026-041" ? { ...p, status: "Odbijena" } : p));
  await uskladiMapePonuda(api, okolina, log);
  provjeri(postoji(path.join(INO, "IAB", "Prihvaćeno", "PON-2026-045_Anfrage 257001-05_RN 170-336", "upit.pdf")) && !postoji(path.join(INO, "IAB", "Poslano", "PON-2026-045_Anfrage 257001-05")), "prihvaćena → Prihvaćeno s RN u imenu");
  provjeri(postoji(path.join(INO, "B&O", "Poslano", "PON-2026-050_Balkone Köln")) && !postoji(path.join(INO, "B&O", "U izradi", "PON-2026-050_Balkone Köln Haus 2")), "poslana + novi naziv → Poslano, preimenovana");
  provjeri(postoji(path.join(LAS, "6_Steelmont", "Odbijeno", "LAS-2026-041_Usluga laserskog rezanja")), "laser odbijena → Odbijeno");
  provjeri(postoji(path.join(INO, "B&O", "U izradi")) && imena(path.join(INO, "B&O", "U izradi")).length === 0, "prazna statusna mapa ostaje (ništa se ne briše)");

  // Kupac dobije ručnu mapu → ponuda se seli u nju; stara mapa kupca ostaje.
  ponude = ponude.map((p) => (p.broj === "PON-2026-052" ? { ...p, mapaKupca: "Komet Prelog" } : p));
  await uskladiMapePonuda(api, okolina, log);
  provjeri(postoji(path.join(HR, "Komet Prelog", "U izradi", "PON-2026-052_Ograda")) && postoji(path.join(HR, "Komet")), "promjena mape kupca → ponuda premještena, stara mapa kupca ostaje");
  provjeri(postoji(path.join(INO, "KDC", "U izradi", "PON-2026-056_Anfrage 777")) && !postoji(path.join(INO, "B&O", "Poslano", "PON-2026-056_Distanzstücke")), "ručna mapa drugog kupca ostala (samo AKTIVNO → U izradi)");

  // Odredište zauzeto (isto ime, druga mapa) → javlja se, ništa se ne dira.
  mapa(INO, "B&O", "Prihvaćeno", "PON-2026-050_Balkone Köln_RN 1");
  // (to je druga mapa s istim brojem → "više mapa")
  const p3 = planMapaPonuda(ponude.map((p) => (p.broj === "PON-2026-050" ? { ...p, status: "Prihvaćena", projektSifra: "RN 1" } : p)), okolina);
  provjeri(p3.preskoceno.some((x) => x.broj === "PON-2026-050" && /Više mapa/.test(x.razlog)) && !p3.premjesti.some((s) => s.broj === "PON-2026-050"), "druga mapa istog broja → ne premješta se");
  fs.rmSync(path.join(INO, "B&O", "Prihvaćeno"), { recursive: true });

  // Otvorena datoteka (EPERM) → čeka.
  const plan4 = planMapaPonuda(ponude.map((p) => (p.broj === "PON-2026-050" ? { ...p, status: "Odbijena" } : p)), okolina);
  const s4 = plan4.premjesti.filter((s) => s.broj === "PON-2026-050");
  const r4 = provediMapePonuda(s4, { rename: () => { throw Object.assign(new Error("busy"), { code: "EPERM" }); } });
  provjeri(r4.provedeno.length === 0 && r4.ceka.length === 1 && /EPERM/.test(r4.ceka[0].greska) && postoji(path.join(INO, "B&O", "Poslano", "PON-2026-050_Balkone Köln")), "otvorena datoteka → čeka, mapa netaknuta", r4.ceka);
  const r5 = provediMapePonuda([{ vrsta: "premjesti", broj: "PON-2026-099", od: path.join(INO, "nema"), do: path.join(INO, "x") }]);
  provjeri(r5.ceka.length === 1 && /više nije na starom mjestu/.test(r5.ceka[0].greska), "izvor nestao → čeka s porukom");
} catch (e) {
  console.error(e);
  neuspjeh++;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(neuspjeh ? `\n${neuspjeh} provjera NIJE prošlo.` : "\nSve provjere mapa ponuda prošle.");
process.exit(neuspjeh ? 1 : 0);
