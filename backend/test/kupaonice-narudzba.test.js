// Test: narudžba kupca iz PDF-a (kupaonice-narudzba.js + kupaonice-plan.js, vrsta "narudzba").
//  • čitanje PDF-a narudžbenice (broj, datumi, stavke, provjere iznosa i zbroja), masa = cijena ÷ €/kg normativa
//  • zaštite: postojeći broj, krivi kod projekta, kupac nije B&O Prelog, nepoznata stavka, normativ bez €/kg
//  • API: most upisuje narudžbu, ista datoteka jednom, greška se ponovno obrađuje, preglednik ne može slati narudžbu, popis za most
// Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3114); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const N = require("../kupaonice-narudzba");
const { tekstPdfa } = require("../kupaonice-plan");
const PORT = Number(process.env.TEST_PORT_NAR || 3114);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });
const TOKEN = "test-most-token-0123456789abcdef";

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };

// Najmanji PDF s tekstom na zadanim mjestima (y od vrha), A4 — raspored kao kod Gosoft narudžbenice.
function napraviPdf(stavke, sirina = 595, visina = 842, velicina = 7) {
  const esc = (t) => String(t).replace(/[\\()]/g, (c) => `\\${c}`);
  const sadrzaj = stavke.map((i) => `BT /F1 ${velicina} Tf ${i.x} ${visina - i.y} Td (${esc(i.s)}) Tj ET`).join("\n");
  const obj = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${sirina} ${visina}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(sadrzaj, "latin1")} >>\nstream\n${sadrzaj}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const pomaci = [];
  obj.forEach((o, i) => { pomaci.push(Buffer.byteLength(pdf, "latin1")); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n${pomaci.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${obj.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
const fmt = (x) => x.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// stavke: [[sifra, naziv, kol, cijena]]
function stavkeNarudzbe({ broj = "1052609999", kod = "500-99", stavke, ukupno, firma = "boprelog.hr", preskociRb = 0, dodatno = [] } = {}) {
  const st = stavke || [["3101099001", `Pod Typ A1 (${kod})`, 4, 701.4], ["3101099002", `Pod Typ A1-GS (${kod})`, 2, 704.09], ["3102099001", `Stranica Typ A1 (${kod})`, 4, 898.46]];
  const s = [
    { s: "Dana za plac.: 60", x: 315, y: 227 }, { s: "Rok placanja: 1.3.2027.", x: 315, y: 240 }, { s: "Datum isporuke: 31.12.2026.", x: 315, y: 253 },
    { s: "Transport: Kamion", x: 43, y: 277 }, { s: "Narudzba za 4", x: 315, y: 277 }, { s: "Prelog, 9.12.2026.", x: 315, y: 306 },
    { s: `Narudzbenica br. ${broj}`, x: 43, y: 321 },
    { s: "Artikl", x: 32, y: 367 }, { s: "Naziv artikla", x: 83, y: 367 }, { s: "JM", x: 267, y: 367 },
  ];
  let y = 384, zbroj = 0;
  st.forEach(([sifra, naziv, kol, cij], i) => {
    const izn = Math.round(kol * cij * 100) / 100;
    zbroj += izn;
    s.push({ s: `${i + 1 + (i >= 1 ? preskociRb : 0)}.`, x: 23, y }, { s: sifra, x: 32, y }, { s: naziv, x: 83, y }, { s: String(kol), x: 275, y }, { s: fmt(cij), x: 308, y }, { s: fmt(cij), x: 414, y }, { s: "25,0%", x: 469, y }, { s: fmt(izn), x: 521, y });
    s.push({ s: "Mjesto", x: 83, y: y + 10 }, { s: "KOM", x: 262, y: y + 14 }, { s: fmt(izn), x: 301, y: y + 14 });
    y += 53;
  });
  s.push({ s: "Ukupno: EUR:", x: 416, y: y + 10 }, { s: fmt(ukupno ?? Math.round(zbroj * 100) / 100), x: 510, y: y + 10 });
  s.push({ s: `www.${firma}`, x: 32, y: y + 60 });
  dodatno.forEach((tekst, i) => s.push({ s: tekst, x: 83, y: y + 25 + i * 10 }));
  return s;
}

const normativi = () => ({ naziv: "Zadani", grupe: [{ kljuc: "pod", cijenaKg: 3.37 }, { kljuc: "komplet", cijenaKg: 4.57 }], poProjektima: { p2: { naziv: "Stari", grupe: [{ kljuc: "pod", cijenaKg: 3.15 }, { kljuc: "komplet", cijenaKg: 4.21 }] }, p4: { grupe: [{ kljuc: "pod", cijenaKg: 3.37 }, { kljuc: "komplet", cijenaKg: 0 }] } } });
const projekti = () => [
  { id: "p1", sifra: "RN 180-900", naziv: "B&O_Test (500-99)", status: "U izradi", koristiNormativ: true, kupacId: "k-bo" },
  { id: "p2", sifra: "RN 180-901", naziv: "B&O_Stari (500-98)", status: "U izradi", koristiNormativ: true, kupacId: "k-bo" },
  { id: "p3", sifra: "RN 180-902", naziv: "Drugi kupac (500-97)", status: "U izradi", koristiNormativ: true, kupacId: "k-dr" },
  { id: "p4", sifra: "RN 180-903", naziv: "B&O_Bez cijene (500-96)", status: "U izradi", koristiNormativ: true, kupacId: "k-bo" },
];
const kupci = () => [{ id: "k-bo", naziv: "B&O Prelog d.o.o." }, { id: "k-dr", naziv: "Drugi kupac d.o.o." }];
let brojac = 0;
const uid = (p) => `${p}-t${++brojac}`;

(async () => {
  console.log("— Čitanje PDF-a narudžbenice");
  const r = N.procitajNarudzbuBO(await tekstPdfa(napraviPdf(stavkeNarudzbe())));
  provjeri("prepoznata narudžbenica B&O, broj i datumi", r.jeNarudzba && r.broj === "1052609999" && r.datum === "2026-12-09" && r.datumIsporuke === "2026-12-31" && r.rokPlacanja === "2027-03-01" && r.danaPlacanja === 60, JSON.stringify({ ...r, stavke: undefined }));
  provjeri("opis kupca iz desnog stupca", r.opis === "Narudzba za 4", r.opis);
  provjeri("3 stavke: šifra, naziv, količina, neto cijena", r.stavke.length === 3 && r.stavke[0].sifra === "3101099001" && r.stavke[0].naziv === "Pod Typ A1 (500-99)" && r.stavke[0].kolicina === 4 && r.stavke[0].cijena === 701.4 && r.stavke[2].cijena === 898.46, JSON.stringify(r.stavke));
  provjeri("ukupno pročitano, nema grešaka", r.ukupno === 7807.62 && !r.greske.length, JSON.stringify({ uk: r.ukupno, g: r.greske }));
  const losZbroj = N.procitajNarudzbuBO(await tekstPdfa(napraviPdf(stavkeNarudzbe({ ukupno: 9999.99 }))));
  provjeri("zbroj ≠ Ukupno → greška", losZbroj.greske.some((g) => /Zbroj stavki/.test(g)), JSON.stringify(losZbroj.greske));
  const preskocen = N.procitajNarudzbuBO(await tekstPdfa(napraviPdf(stavkeNarudzbe({ preskociRb: 1 }))));
  provjeri("preskočen redni broj (zbroj se slaže) → samo upozorenje", !preskocen.greske.length && preskocen.upozorenja.some((u) => /rednog broja 2\./.test(u)), JSON.stringify(preskocen));
  const tudji = N.procitajNarudzbuBO(await tekstPdfa(napraviPdf(stavkeNarudzbe({ firma: "nekidrugi.hr" }))));
  provjeri("narudžbenica drugog kupca → nije narudžba (preskače se)", !tudji.jeNarudzba);
  provjeri("PDF bez narudžbenice → nije narudžba", !N.procitajNarudzbuBO(await tekstPdfa(napraviPdf([{ s: "Typenaufstellung", x: 50, y: 50 }]))).jeNarudzba);
  provjeri("pomoćne funkcije: broj, datum, grupa stavke", N.broj("2.805,60") === 2805.6 && N.broj("4") === 4 && Number.isNaN(N.broj("25,0%")) && N.datumHr("14.01.2027") === "2027-01-14" && N.grupaStavke("Stranice Typ WC1") === "komplet" && N.grupaStavke("Str Typ C2") === "komplet" && N.grupaStavke("Pod Typ B1") === "pod" && N.grupaStavke("Spojni profili - dodatno (500-72)") === "spojni" && N.grupaStavke("Transport") === "");

  console.log("— Izrada narudžbe (masa iz cijene)");
  const osnova = { procitano: r, kupac: kupci()[0], normativi: normativi(), narudzbe: [], nazivDatoteke: "NA1-1052609999.pdf", vrijeme: "2026-12-15T10:00:00.000Z", uid };
  const iz = N.izradiNarudzbu({ ...osnova, projekt: projekti()[0], kodProjekta: "99" });
  const st = iz.narudzba?.stavke || [];
  provjeri("upisana: 3 stavke, ručna cijena iz PDF-a", iz.stanje === "upisana" && st.length === 3 && st.every((s) => s.nacinCijene === "rucno" && s.bezMase === false && s.jm === "Stk") && st[0].cijena === 701.4, JSON.stringify(iz));
  provjeri("masa poda = 701,40 ÷ 3,37 = 208,13; stranice = 898,46 ÷ 4,57 = 196,60", st[0].masaJed === 208.13 && st[1].masaJed === 208.93 && st[2].masaJed === 196.6, JSON.stringify(st.map((s) => s.masaJed)));
  provjeri("zaglavlje: broj, datum, kupac, projekt, napomena s isporukom i rokom", iz.narudzba.broj === "1052609999" && iz.narudzba.datum === "2026-12-09" && iz.narudzba.kupacId === "k-bo" && iz.narudzba.projektId === "p1" && /Datum isporuke 31\.12\.2026\./.test(iz.narudzba.napomena) && /Rok plaćanja 01\.03\.2027\. \(60 dana\)/.test(iz.narudzba.napomena) && iz.narudzba.izPdfa.datoteka === "NA1-1052609999.pdf", JSON.stringify(iz.narudzba));
  const vlastiti = N.izradiNarudzbu({ ...osnova, procitano: N.procitajNarudzbuBO(await tekstPdfa(napraviPdf(stavkeNarudzbe({ kod: "500-98" })))), projekt: projekti()[1], kodProjekta: "98" });
  provjeri("vlastiti normativ projekta ima prednost (3,15 €/kg)", vlastiti.stanje === "upisana" && vlastiti.narudzba.stavke[0].masaJed === 222.67, JSON.stringify(vlastiti.narudzba?.stavke?.map((s) => s.masaJed)));
  provjeri("isti broj (samo znamenke, \"NA1 …\") već postoji → ništa", N.izradiNarudzbu({ ...osnova, narudzbe: [{ id: "n1", projektId: "p1", broj: "NA1 1052609999" }], projekt: projekti()[0], kodProjekta: "99" }).stanje === "postoji");
  const krivKod = N.izradiNarudzbu({ ...osnova, projekt: projekti()[1], kodProjekta: "98" });
  provjeri("stavke za drugi kod projekta → greška", krivKod.stanje === "greska" && /500-99/.test(krivKod.poruka), krivKod.poruka);
  provjeri("kupac nije B&O Prelog → greška", N.izradiNarudzbu({ ...osnova, kupac: kupci()[1], projekt: projekti()[2], kodProjekta: "" }).stanje === "greska");
  const nepoznata = N.procitajNarudzbuBO(await tekstPdfa(napraviPdf(stavkeNarudzbe({ stavke: [["3101099001", "Pod Typ A1 (500-99)", 1, 100], ["3109099001", "Transport (500-99)", 1, 50]] }))));
  provjeri("stavka koja nije pod ni stranica → greška", N.izradiNarudzbu({ ...osnova, procitano: nepoznata, projekt: projekti()[0], kodProjekta: "99" }).stanje === "greska");
  const bezCijene = N.izradiNarudzbu({ ...osnova, procitano: N.procitajNarudzbuBO(await tekstPdfa(napraviPdf(stavkeNarudzbe({ kod: "500-96" })))), projekt: projekti()[3], kodProjekta: "96" });
  provjeri("normativ bez €/kg za stranice → greška", bezCijene.stanje === "greska" && /stranice/.test(bezCijene.poruka), bezCijene.poruka);
  provjeri("greška čitanja → ne upisuje se", N.izradiNarudzbu({ ...osnova, procitano: losZbroj, projekt: projekti()[0], kodProjekta: "99" }).stanje === "greska");

  console.log("— Narudžba viška spojnih profila (paušal 1 kom)");
  const spojniPdf = (opt) => tekstPdfa(napraviPdf(stavkeNarudzbe({ broj: "1052600401", stavke: [["3102099006", "Spojni profili - dodatno (500-99)", 1, 832.89]], ...opt })));
  const rs = N.procitajNarudzbuBO(await spojniPdf({ dodatno: ["182,25 kg"] }));
  provjeri("masa iz PDF-a (\"182,25 kg\") pročitana", rs.masaKg === 182.25 && !rs.greske.length, JSON.stringify(rs));
  provjeri("obična narudžbenica nema mase", r.masaKg === null, r.masaKg);
  const vs = N.izradiNarudzbu({ ...osnova, procitano: rs, projekt: projekti()[0], kodProjekta: "99" });
  const sv = vs.narudzba?.stavke?.[0] || {};
  provjeri("upisana kao narudžba viška: spojniVisak, 1 kom, cijena iz PDF-a, masa 182,25", vs.stanje === "upisana" && vs.narudzba.spojniVisak === true && vs.narudzba.stavke.length === 1 && sv.jm === "kom" && sv.kolicina === 1 && sv.cijena === 832.89 && sv.masaJed === 182.25 && sv.nacinCijene === "rucno" && /Višak spojnih profila/.test(vs.narudzba.napomena) && /Rok plaćanja/.test(vs.narudzba.napomena) && vs.narudzba.izPdfa.masaKg === 182.25, JSON.stringify(vs));
  const bezKg = N.izradiNarudzbu({ ...osnova, procitano: N.procitajNarudzbuBO(await spojniPdf({})), projekt: projekti()[0], kodProjekta: "99" });
  provjeri("bez mase u PDF-u → cijena ÷ €/kg stranica (832,89 ÷ 4,57 = 182,25) + upozorenje", bezKg.stanje === "upisana" && bezKg.narudzba.stavke[0].masaJed === 182.25 && bezKg.upozorenja.some((u) => /izračunata/.test(u)), JSON.stringify(bezKg));
  const bezKgBezCijene = N.izradiNarudzbu({ ...osnova, procitano: N.procitajNarudzbuBO(await tekstPdfa(napraviPdf(stavkeNarudzbe({ stavke: [["3102096006", "Spojni profili - dodatno (500-96)", 1, 832.89]] })))), projekt: projekti()[3], kodProjekta: "96" });
  provjeri("bez mase u PDF-u i bez €/kg stranica → greška", bezKgBezCijene.stanje === "greska" && /masa viška/.test(bezKgBezCijene.poruka), bezKgBezCijene.poruka);
  const mjesovita = N.izradiNarudzbu({ ...osnova, procitano: N.procitajNarudzbuBO(await tekstPdfa(napraviPdf(stavkeNarudzbe({ stavke: [["3101099001", "Pod Typ A1 (500-99)", 1, 100], ["3102099006", "Spojni profili - dodatno (500-99)", 1, 50]] })))), projekt: projekti()[0], kodProjekta: "99" });
  provjeri("spojni + pod u istoj narudžbi → greška", mjesovita.stanje === "greska" && /istoj narudžbi/.test(mjesovita.poruka), mjesovita.poruka);
  const dvije = N.izradiNarudzbu({ ...osnova, procitano: N.procitajNarudzbuBO(await tekstPdfa(napraviPdf(stavkeNarudzbe({ stavke: [["3102099006", "Spojni profili - dodatno (500-99)", 1, 50], ["3102099007", "Spojni profili - dodatno 2 (500-99)", 1, 60]], dodatno: ["10 kg"] })))), projekt: projekti()[0], kodProjekta: "99" });
  provjeri("dvije stavke spojnih → greška (očekuje se jedna)", dvije.stanje === "greska" && /očekuje se jedna/.test(dvije.poruka), dvije.poruka);
  provjeri("narudžba viška s istim brojem već postoji → ništa", N.izradiNarudzbu({ ...osnova, procitano: rs, narudzbe: [{ id: "nv", projektId: "p1", broj: "1052600401", spojniVisak: true }], projekt: projekti()[0], kodProjekta: "99" }).stanje === "postoji");
  const masaIz = async (tekst) => N.procitajNarudzbuBO(await spojniPdf({ dodatno: tekst })).masaKg;
  provjeri("masa: \"1.182,25 kg\" i \"1234,56 kg\" cijele; \"182.25 kg\", \"0,9 kg/m\", \"30x30x2 kg\" se ne čitaju", (await masaIz(["1.182,25 kg"])) === 1182.25 && (await masaIz(["1234,56 kg"])) === 1234.56 && (await masaIz(["182.25 kg"])) === null && (await masaIz(["Profil 0,9 kg/m"])) === null && (await masaIz(["Cijev 30x30x2 kg"])) === null && (await masaIz(["Profil 0,9 kg/m", "182,25 kg"])) === 182.25);
  const daleko = N.izradiNarudzbu({ ...osnova, procitano: N.procitajNarudzbuBO(await spojniPdf({ dodatno: ["25 kg"] })), projekt: projekti()[0], kodProjekta: "99" });
  provjeri("masa iz PDF-a daleko od cijene ÷ €/kg → upisuje se uz upozorenje", daleko.stanje === "upisana" && daleko.narudzba.stavke[0].masaJed === 25 && daleko.upozorenja.some((u) => /razlikuje/.test(u)), JSON.stringify(daleko.upozorenja));
  const rucnaBezBroja = N.izradiNarudzbu({ ...osnova, procitano: rs, narudzbe: [{ id: "nv", projektId: "p1", broj: "", spojniVisak: true }], projekt: projekti()[0], kodProjekta: "99" });
  provjeri("ručna narudžba viška bez broja u projektu → ne upisuje drugu (greška s uputom)", rucnaBezBroja.stanje === "greska" && /bez broja/.test(rucnaBezBroja.poruka), rucnaBezBroja.poruka);
  provjeri("narudžba viška s drugim brojem (dopuna) → upisuje se", N.izradiNarudzbu({ ...osnova, procitano: rs, narudzbe: [{ id: "nv", projektId: "p1", broj: "1052600111", spojniVisak: true }], projekt: projekti()[0], kodProjekta: "99" }).stanje === "upisana");
  const dvaKom = N.izradiNarudzbu({ ...osnova, procitano: N.procitajNarudzbuBO(await spojniPdf({ stavke: [["3102099006", "Spojni profili - dodatno (500-99)", 2, 416.45]], dodatno: ["182,25 kg"] })), projekt: projekti()[0], kodProjekta: "99" });
  provjeri("količina ≠ 1 → upisuje se uz upozorenje", dvaKom.stanje === "upisana" && dvaKom.upozorenja.some((u) => /očekuje se 1 kom/.test(u)) && dvaKom.narudzba.stavke[0].masaJed === 91.13, JSON.stringify(dvaKom));
  const tudjiSpojni = N.izradiNarudzbu({ ...osnova, procitano: rs, projekt: projekti()[1], kodProjekta: "98" });
  provjeri("spojni za drugi kod projekta → greška", tudjiSpojni.stanje === "greska" && /500-99/.test(tudjiSpojni.poruka), tudjiSpojni.poruka);

  // ---------------------------------------------------------------- API
  console.log("— API (most)");
  const seed = {
    zaposlenici: [zap("pro", "Proizvodnja", "poz-pro"), zap("kup", "Kupci", "poz-kup")],
    pozicijeZaposlenika: [{ id: "poz-pro", naziv: "Voditelj", moduli: ["projekti", "proizvodnja"] }, { id: "poz-kup", naziv: "Kupci", moduli: ["partneri"] }],
    projekti: projekti(), kupci: kupci(), normativi: normativi(), narudzbe: [{ id: "nar-staro", projektId: "p2", broj: "1052600001", stavke: [] }],
  };
  const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-nar-"));
  const seedPutanja = path.join(mapa, "seed.json");
  fs.writeFileSync(seedPutanja, JSON.stringify(seed));
  const proc = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: TOKEN, SEED_FILE: seedPutanja }, cwd: mapa });
  const dnevnik = [];
  proc.stdout.on("data", (x) => dnevnik.push(String(x)));
  proc.stderr.on("data", (x) => dnevnik.push(String(x)));
  const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
    try {
      const bin = Buffer.isBuffer(tijelo);
      const res = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": bin ? "application/octet-stream" : "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : bin ? tijelo : JSON.stringify(tijelo) });
      let j = null; try { j = await res.json(); } catch {}
      return { s: res.status, j };
    } catch (e) { return { s: "PREKID", j: null }; }
  };
  try {
    await new Promise((res) => setTimeout(res, 1500));
    const prijava = async (id, ip) => { const x = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${x.j?.token}` }; };
    const pro = await prijava("pro", "10.9.1.1"), kup = await prijava("kup", "10.9.1.2");
    const most = { "X-Most-Token": TOKEN };
    const ruta = (projektId, naziv) => `/api/most/kupaonice/datoteka?vrsta=narudzba&projektId=${projektId}&naziv=${encodeURIComponent(naziv)}&putanja=${encodeURIComponent("Z:/test/01 Narudzba/" + naziv)}&izmijenjena=2026-12-15T08:00:00.000Z`;
    const pdf = napraviPdf(stavkeNarudzbe());

    const pp = await h("GET", "/api/most/kupaonice/projekti", undefined, most);
    const oznaka = Object.fromEntries((pp.j?.projekti || []).map((p) => [p.id, p.narudzbaIzPdfa]));
    provjeri("popis za most: narudžba iz PDF-a samo za B&O Prelog", oznaka.p1 === true && oznaka.p3 === false, JSON.stringify(oznaka));
    provjeri("most bez tokena → 401", (await h("PUT", ruta("p1", "NA1.pdf"), pdf)).s === 401);
    const prvi = await h("PUT", ruta("p1", "NA1-1052609999.pdf"), pdf, most);
    provjeri("most: narudžba upisana", prvi.s === 200 && prvi.j?.stanje === "upisana" && /3 stavki, 10 kom/.test(prvi.j?.poruka), JSON.stringify(prvi));
    const nar = await h("GET", "/api/data/narudzbe", undefined, pro);
    const upisana = (nar.j || []).find((n) => n.broj === "1052609999");
    provjeri("narudžba je u ERP-u (uz postojeću), masa iz cijene", (nar.j || []).length === 2 && upisana?.projektId === "p1" && upisana.stavke[0].masaJed === 208.13 && upisana.id === prvi.j.narudzbaId, JSON.stringify(nar.j));
    const ponovo = await h("PUT", ruta("p1", "NA1-1052609999.pdf"), pdf, most);
    provjeri("ista datoteka ponovno → ništa novo", ponovo.j?.ponovljeno === true && ponovo.j?.stanje === "upisana");
    const kopija = await h("PUT", ruta("p1", "NA1-1052609999(2).pdf"), napraviPdf([...stavkeNarudzbe(), { s: "kopija", x: 500, y: 800 }]), most);
    provjeri("druga datoteka s istim brojem → postoji, ništa nije dodano", kopija.j?.stanje === "postoji" && ((await h("GET", "/api/data/narudzbe", undefined, pro)).j || []).length === 2, JSON.stringify(kopija.j));
    const pdfBez = napraviPdf(stavkeNarudzbe({ kod: "500-96", broj: "1052608888" }));
    const g1 = await h("PUT", ruta("p4", "NA1-1052608888.pdf"), pdfBez, most);
    const g2 = await h("PUT", ruta("p4", "NA1-1052608888.pdf"), pdfBez, most);
    provjeri("greška (normativ bez €/kg) se ponovno obrađuje, isti zapis", g1.j?.stanje === "greska" && g2.j?.stanje === "greska" && !g2.j?.ponovljeno && g1.j?.id === g2.j?.id, JSON.stringify([g1.j, g2.j]));
    const tudja = await h("PUT", ruta("p1", "ponuda.pdf"), napraviPdf(stavkeNarudzbe({ firma: "nekidrugi.hr", broj: "1052607777" })), most);
    provjeri("PDF koji nije narudžbenica B&O → preskočeno", tudja.j?.stanje === "preskoceno", JSON.stringify(tudja.j));
    const popis = await h("GET", "/api/kupaonice/narudzbe-pdf/p1", undefined, pro);
    provjeri("popis u projektu: upisana i postoji, bez preskočenih", popis.s === 200 && popis.j.datoteke.length === 2 && popis.j.datoteke.every((d) => d.stanje !== "preskoceno"), JSON.stringify(popis.j));
    provjeri("popis bez pristupa projektima → 403", (await h("GET", "/api/kupaonice/narudzbe-pdf/p1", undefined, kup)).s === 403);
    provjeri("preglednik ne može slati narudžbu (samo most) → 400", (await h("PUT", "/api/kupaonice/datoteka?vrsta=narudzba&projektId=p1&naziv=x.pdf", pdf, pro)).s === 400);
    provjeri("most bez projekta → 400", (await h("PUT", "/api/most/kupaonice/datoteka?vrsta=narudzba&naziv=x.pdf", pdf, most)).s === 400);
  } finally {
    await new Promise((res) => { proc.once("exit", res); proc.kill(); });
    try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ }
  }
  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) { console.log(dnevnik.join("").slice(-3000)); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
