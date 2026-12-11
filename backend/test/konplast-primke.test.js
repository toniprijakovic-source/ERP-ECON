// Test: Konplastove primke (PDF) i obavijesti o knjiženju (OKI) — konplast-primke.js, izlazni-racuni.js (OKI, dopuniOdobrenja), ulazni-racuni.js
// (primke uz račun na ovjeri), razduzenje.js (odobrenje umanjuje fakturirano RN-a).
//  • čitanje primke iz teksta PDF-a s položajima (pdf.js): zaglavlje, RN, stavke (i bez jedinice, "m2"), više primki u jednom PDF-u, primka preko
//    dvije stranice; OKI: broj, vrijednost s predznakom, veza na račun
//  • API: most šalje primku i OKI, ista datoteka jednom, neispravni podaci; zarada dobiva primke sa stanjem računa u ovjeri i granicom;
//    odobrenje dobiva RN s računa na koji se poziva; ovjeravatelj dobiva primke iz iste mape računa
// Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3114); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const K = require("../kupaonice-plan");
const P = require("../konplast-primke");
const { dopuniOdobrenja } = require("../izlazni-racuni");
const PORT = Number(process.env.TEST_PORT_PRIMKE || 3114);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });
const TOKEN = "test-most-token-0123456789abcdef";

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };

// PDF s više stranica; tekst na zadanim mjestima (y od vrha stranice), Helvetica, samo ASCII (slova s kvačicom čitač prepoznaje i kao ".").
function napraviPdf(stranice, sirina = 595, visina = 842, velicina = 7) {
  const esc = (t) => String(t).replace(/[\\()]/g, (c) => `\\${c}`);
  const n = stranice.length;
  const obj = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${stranice.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${n} >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  stranice.forEach((st, i) => {
    const sadrzaj = st.map((x) => `BT /F1 ${velicina} Tf ${x.x} ${visina - x.y} Td (${esc(x.s)}) Tj ET`).join("\n");
    obj.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${sirina} ${visina}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    obj.push(`<< /Length ${Buffer.byteLength(sadrzaj, "latin1")} >>\nstream\n${sadrzaj}\nendstream`);
  });
  let pdf = "%PDF-1.4\n";
  const pomaci = [];
  obj.forEach((o, i) => { pomaci.push(Buffer.byteLength(pdf, "latin1")); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n${pomaci.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${obj.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
// Stranica primke s rasporedom kao u Konplastu. stavke: [naziv sa šifrom, količina, jm ("" = bez), cijena, iznos]
function stranicaPrimke({ broj, rn = "170-900", rnOpis = "RN 170-900_Kupac_Ograda", datumDok = "10.04.2026", stavke, zbroj, strana = 1 }) {
  const s = [
    { s: "ECON d.o.o.", x: 27, y: 30 }, { s: "Strana:", x: 500, y: 30 }, { s: String(strana), x: 531, y: 30 },
    { s: "Datum:", x: 500, y: 40 }, { s: "24.04.2026", x: 531, y: 40 },
    { s: "PRIMKA", x: 254, y: 73 }, { s: broj, x: 258, y: 88 },
    { s: "P.partner:", x: 26, y: 107 }, { s: "969", x: 85, y: 107 }, { s: "IZMISLJENI CELIK d.o.o.", x: 111, y: 107 },
    { s: "Datum dokum.:", x: 27, y: 137 }, { s: datumDok, x: 103, y: 137 },
    { s: "Skladiste robe:", x: 27, y: 147 }, { s: "03", x: 103, y: 147 }, { s: "SKLADISTE REPROMATERIJALA", x: 136, y: 147 },
    { s: "Org. dokument:", x: 27, y: 167 }, { s: "9123302064", x: 103, y: 167 },
    { s: "Projekat/Mj.tros.:", x: 27, y: 177 }, ...(rn ? [{ s: rn, x: 103, y: 177 }, { s: rnOpis, x: 153, y: 177 }] : []),
    { s: "rbr", x: 25, y: 192 }, { s: "Sifra", x: 50, y: 192 }, { s: "i", x: 88, y: 192 }, { s: "naziv", x: 118, y: 192 }, { s: "Kolicina", x: 293, y: 192 },
    { s: "Jmj", x: 331, y: 192 }, { s: "Nab. Cijena", x: 346, y: 192 }, { s: "Rabat izn.", x: 402, y: 192 }, { s: "Nab. Iznos", x: 448, y: 192 }, { s: "tb", x: 503, y: 192 },
  ];
  let y = 204;
  stavke.forEach(([naziv, kol, jm, cij, iznos], i) => {
    s.push({ s: String(i + 1), x: 32, y }, { s: ".", x: 37, y }, { s: naziv, x: 44, y }, { s: kol, x: 305, y }, ...(jm ? [{ s: jm, x: 333, y }] : []), { s: cij, x: 380, y }, { s: iznos, x: 463, y }, { s: "25", x: 508, y });
    y += 11;
  });
  if (zbroj) s.push({ s: "EUR", x: 560, y: y + 3 }, { s: zbroj, x: 456, y: y + 6 });
  s.push({ s: "Napomena:", x: 22, y: y + 20 }, { s: "Izradio: Test", x: 33, y: 778 });
  return s;
}
const stranicaOki = ({ broj = "4/1/6", veza = "( IFB 26-179/1/15 )", opis = "Ovime Vas odobravamo po racunu br.179/1/15 od 23.09.2026.", vrijednost = "-1.490,00", datum = "05.11.2026" } = {}) => [
  { s: "ECON d.o.o. Hrupine 10 OIB: 11111111119", x: 30, y: 30 }, { s: "IZMISLJENI KUPAC d.o.o.", x: 300, y: 60 }, { s: "OIB: 22222222228", x: 300, y: 90 },
  { s: `OBAVIJEST O KNJIZENJU br.: ${broj} R-1`, x: 30, y: 150 },
  { s: `Na Vasem racunu kod nas izvrsili smo slijedece knjizenje U VASU KORIST ${veza}`, x: 30, y: 170 },
  { s: "Orginal racun: Veza racun: Veza povratnica:", x: 30, y: 190 }, { s: opis, x: 30, y: 205 },
  { s: `Vrijednost : ${vrijednost} EUR`, x: 30, y: 230 }, { s: `U K U P N O : ${vrijednost} EUR`, x: 30, y: 250 },
  { s: `MJESTO I DATUM: Prelog ${datum}`, x: 30, y: 400 },
];

(async () => {
  console.log("— Čitanje primke (pdf.js)");
  const jedna = P.procitajPrimke(await K.tekstPdfa(napraviPdf([stranicaPrimke({ broj: "2026/166", stavke: [["M23363 Lim pocincani 1,00x1250x2500", "2.338", "kg", "1,020", "2.384,76"], ["A13367 Staklo VSG", "128,31", "m2", "68,000", "8.725,08"], ["M11941 Lim DX51D 1,25x1250x2500", "562", "", "0,940", "528,28"]], zbroj: "11.638,12" })])));
  const p0 = jedna[0];
  provjeri("zaglavlje: broj, datumi, partner, RN, org. dokument", jedna.length === 1 && p0.broj === "2026/166" && p0.datum === "2026-04-24" && p0.datumDokumenta === "2026-04-10" && p0.partner.sifra === "969" && p0.partner.naziv === "IZMISLJENI CELIK d.o.o." && p0.rn === "170-900" && p0.rnOpis === "RN 170-900_Kupac_Ograda" && p0.orgDokument === "9123302064", JSON.stringify({ ...p0, stavke: undefined }));
  provjeri("stavke: šifra, naziv, količina s tisućicama, kg", JSON.stringify(p0.stavke[0]) === JSON.stringify({ sifra: "M23363", naziv: "Lim pocincani 1,00x1250x2500", kolicina: 2338, jm: "kg", cijena: 1.02, rabat: 0, iznos: 2384.76 }), JSON.stringify(p0.stavke[0]));
  provjeri("jedinica sa znamenkom (m2) i stavka bez jedinice", p0.stavke[1].jm === "m2" && p0.stavke[1].kolicina === 128.31 && p0.stavke[2].jm === "" && p0.stavke[2].kolicina === 562 && p0.stavke[2].iznos === 528.28, JSON.stringify(p0.stavke.slice(1)));
  provjeri("zbroj iz PDF-a = zbroj stavki → usklađeno", p0.iznos === 11638.12 && p0.uskladeno === true, `${p0.iznos} / ${p0.zbrojStavki}`);
  const dvije = P.procitajPrimke(await K.tekstPdfa(napraviPdf([
    stranicaPrimke({ broj: "2026/176", rn: "170-286", stavke: [["M13347 Cijev 101,6x6,3", "91,5", "kg", "1,600", "146,40"]], zbroj: "146,40" }),
    stranicaPrimke({ broj: "2026/177", rn: "180-68", rnOpis: "RN 180-68_Kupac (500-69)", stavke: [["M13225 Poc lim 1.50x1250x2500", "100", "kg", "1,000", "100,00"]], zbroj: "100,00", strana: 2 }),
  ])));
  provjeri("dvije primke u jednom PDF-u, svaka sa svojim RN-om", dvije.length === 2 && dvije[0].rn === "170-286" && dvije[1].rn === "180-68" && dvije[1].iznos === 100, JSON.stringify(dvije.map((p) => [p.broj, p.rn, p.iznos])));
  const preko = P.procitajPrimke(await K.tekstPdfa(napraviPdf([
    stranicaPrimke({ broj: "2026/200", stavke: [["M1 Prvi", "10", "kg", "1,000", "10,00"]] }),
    stranicaPrimke({ broj: "2026/200", stavke: [["M2 Drugi", "5", "kg", "2,000", "10,00"]], zbroj: "20,00", strana: 2 }),
  ])));
  provjeri("primka preko dvije stranice → jedna s obje stavke", preko.length === 1 && preko[0].stavke.length === 2 && preko[0].iznos === 20 && preko[0].uskladeno, JSON.stringify(preko));
  const bezRn = P.procitajPrimke(await K.tekstPdfa(napraviPdf([stranicaPrimke({ broj: "2026/9", rn: "", stavke: [["M1 X", "1", "kom", "5,000", "5,00"]], zbroj: "5,00" })])));
  provjeri("primka bez RN-a (skladište) → rn prazan", bezRn[0].rn === "" && bezRn[0].iznos === 5);
  provjeri("PDF bez primke → prazno", P.procitajPrimke(await K.tekstPdfa(napraviPdf([[{ s: "Neki drugi dokument", x: 30, y: 30 }]]))).length === 0);
  provjeri("broj u hrvatskom obliku", P.brojHr("1.234,56") === 1234.56 && P.brojHr("-2.500,00") === -2500 && P.brojHr("562") === 562 && Number.isNaN(P.brojHr("12a")));

  console.log("— Obavijest o knjiženju (OKI)");
  const oki = P.procitajOki(await K.tekstPdfa(napraviPdf([stranicaOki()])));
  provjeri("broj, datum, vrijednost s minusom, veza na račun, kupac (OIB druge strane)", oki.broj === "4/1/6" && oki.datum === "2026-11-05" && oki.iznosi.neto === -1490 && oki.vrsta === "odobrenje" && JSON.stringify(oki.vezaRacun) === JSON.stringify({ vrsta: "IFB", broj: "179/1/15" }) && oki.kupac.oib === "22222222228", JSON.stringify(oki));
  const storno = P.procitajOki(await K.tekstPdfa(napraviPdf([stranicaOki({ broj: "5/1/6", vrijednost: "1.490,00", opis: "storno obavijesti o knjizenju br. 4/1/6" })])));
  provjeri("storno odobrenja ostaje s plusom", storno.iznosi.neto === 1490);
  const kratka = P.procitajOki(await K.tekstPdfa(napraviPdf([stranicaOki({ broj: "1/1/6", veza: "( IFB 60 )", opis: "bez opisa" })])));
  provjeri("kratka veza \"IFB 60\"", JSON.stringify(kratka.vezaRacun) === JSON.stringify({ vrsta: "IFB", broj: "60" }));
  const izOpisa = P.procitajOki(await K.tekstPdfa(napraviPdf([stranicaOki({ broj: "7/1/6", veza: "( )", opis: "Zbog obveza prema Ugovoru, ovime Vas odobravamo po racunu br.226/1/15 za iznos:" })])));
  provjeri("veza iz opisa (\"po računu br.226/1/15\")", JSON.stringify(izOpisa.vezaRacun) === JSON.stringify({ vrsta: "", broj: "226/1/15" }));
  const bezVeze = P.procitajOki(await K.tekstPdfa(napraviPdf([stranicaOki({ broj: "2/1/6", veza: "( )", opis: "E-mail kupca" })])));
  provjeri("bez veze → vezaRacun null", bezVeze.vezaRacun === null);
  let baceno = false;
  try { P.procitajOki(await K.tekstPdfa(napraviPdf([[{ s: "Nije obavijest", x: 30, y: 30 }]]))); } catch { baceno = true; }
  provjeri("drugi dokument → greška", baceno);

  console.log("— dopuniOdobrenja");
  const red = (id, kljuc, podaci) => ({ id, podaci: { izvor: { kljuc }, ...podaci } });
  const dop = dopuniOdobrenja([
    red("r60", "2026/IFB/000060", { broj: "60/1/15", napomene: ["RN 170-901"], kupac: { naziv: "Kupac A" } }),
    red("r179", "2026/IFB/000179", { broj: "179/1/15", napomene: ["Projekt: RN 170-902"], kupac: { naziv: "Kupac B" } }),
    red("z96", "2026/IFZ/000096", { broj: "96/1/8", napomene: ["RN 170-903"], kupac: { naziv: "Kupac C" } }),
    red("o1", "2026/OKI/000001", { broj: "1/1/6", vezaRacun: { vrsta: "IFB", broj: "60" }, napomene: ["OKI 1"], kupac: { naziv: "" } }),
    red("o4", "2026/OKI/000004", { broj: "4/1/6", vezaRacun: { vrsta: "IFB", broj: "179/1/15" }, napomene: ["OKI 4"], kupac: { naziv: "" } }),
    red("o3", "2026/OKI/000003", { broj: "3/1/6", vezaRacun: { vrsta: "IFZ", broj: "96/1/8" }, napomene: ["OKI 3"], kupac: { naziv: "" } }),
    red("o2", "2026/OKI/000002", { broj: "2/1/6", vezaRacun: null, napomene: ["OKI 2"], kupac: { naziv: "" } }),
  ]);
  const d = Object.fromEntries(dop.map((x) => [x.id, x.podaci]));
  provjeri("odobrenje dobiva RN i kupca s računa (pun i kratak broj, IFZ)", /po računu 60\/1\/15 — RN 170-901/.test(d.o1.napomene.join("|")) && d.o4.napomene.some((n) => /RN 170-902/.test(n)) && d.o3.napomene.some((n) => /RN 170-903/.test(n)) && d.o4.kupac.naziv === "Kupac B" && d.o4.vezaRacunId === "r179", JSON.stringify([d.o1, d.o4, d.o3]));
  provjeri("odobrenje bez veze i računi ostaju isti", d.o2.napomene.length === 1 && d.r60.napomene.length === 1);
  // Storno računa (IFB s minusom, veza samo u napomeni) preuzima RN izvornog računa — inače bi izvorni račun projektu i dalje davao prihod.
  const { vezaStorna } = require("../izlazni-racuni");
  provjeri("veza storna iz napomene", JSON.stringify(vezaStorna(["Storno računa br. 38/1/15"])) === JSON.stringify({ vrsta: "", broj: "38/1/15" }) && JSON.stringify(vezaStorna("storno racuna broj: 7/1/8")) === JSON.stringify({ vrsta: "", broj: "7/1/8" }) && vezaStorna(["RN 170-900"]) === null);
  const st = Object.fromEntries(dopuniOdobrenja([
    red("r38", "2026/IFB/000038", { vrsta: "racun", broj: "38/1/15", napomene: ["RN 180-966"], kupac: { naziv: "Kupac D" } }),
    red("r40", "2026/IFB/000040", { vrsta: "odobrenje", broj: "40/1/15", napomene: ["Storno računa br. 38/1/15"], kupac: { naziv: "Kupac D" } }),
    red("r41", "2026/IFB/000041", { vrsta: "racun", broj: "41/1/15", napomene: ["Storno računa br. 38/1/15 — ponovljeni tekst, ali ovo je račun"], kupac: { naziv: "Kupac D" } }),
  ]).map((x) => [x.id, x.podaci]));
  provjeri("storno dobiva RN izvornog računa; običan račun s istom riječi se ne dira", /po računu 38\/1\/15 — RN 180-966/.test(st.r40.napomene.join("|")) && st.r41.napomene.length === 1 && st.r38.napomene.length === 1, JSON.stringify(st));

  // ---------------------------------------------------------------- API
  console.log("— API (most, zarada, ovjera, razduženje)");
  const seed = {
    zaposlenici: [zap("adm", "Admin", "poz-administrator"), zap("nab", "Nabava", "poz-nab")],
    pozicijeZaposlenika: [{ id: "poz-administrator", naziv: "Glavni administrator", moduli: ["dashboard"] }, { id: "poz-nab", naziv: "Nabava", moduli: ["nabava"] }],
    projekti: [{ id: "p1", sifra: "RN 170-900", naziv: "Ograda", status: "U izradi" }, { id: "p2", sifra: "RN 180-68", naziv: "Kupaonice", status: "U izradi" }],
  };
  const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-primke-"));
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
    const adm = await prijava("adm", "10.9.1.1"), nab = await prijava("nab", "10.9.1.2");
    const most = { "X-Most-Token": TOKEN };
    const pdfDvije = napraviPdf([
      stranicaPrimke({ broj: "2026/176", rn: "170-900", stavke: [["M13347 Cijev 101,6x6,3", "91,5", "kg", "1,600", "146,40"]], zbroj: "146,40" }),
      stranicaPrimke({ broj: "2026/177", rn: "180-68", stavke: [["M13225 Poc lim", "100", "kg", "1,000", "100,00"]], zbroj: "100,00", strana: 2 }),
    ]);
    const ruta = (racun, naziv) => `/api/most/konplast/primka?racun=${encodeURIComponent(racun)}&naziv=${encodeURIComponent(naziv)}`;
    provjeri("most bez tokena → 401", (await h("PUT", ruta("2026/UFA/001500", "PRIMKA 176 - 177.pdf"), pdfDvije)).s === 401);
    provjeri("neispravna mapa → 400", (await h("PUT", ruta("../x", "PRIMKA 1.pdf"), pdfDvije, most)).s === 400);
    provjeri("nije PDF → 400", (await h("PUT", ruta("2026/UFA/001500", "PRIMKA 1.pdf"), Buffer.from("nije pdf"), most)).s === 400);
    let r = await h("PUT", ruta("2026/UFA/001500", "PRIMKA 176 - 177.pdf"), pdfDvije, most);
    provjeri("most šalje primku → nova, 2 primke", r.s === 200 && r.j.stanje === "novi" && r.j.primki === 2, JSON.stringify(r.j));
    r = await h("PUT", ruta("2026/UFA/001500", "PRIMKA 176 - 177.pdf"), pdfDvije, most);
    provjeri("ista datoteka → isti", r.j?.stanje === "isti");
    r = await h("PUT", ruta("2026/UFF/000010", "PRIMKA 300.pdf"), napraviPdf([stranicaPrimke({ broj: "2026/300", rn: "170-900", datumDok: "05.12.2026", stavke: [["M9 Lim", "10", "kg", "1,000", "10,00"]], zbroj: "10,00" })]), most);
    provjeri("primka iz UFF mape", r.j?.stanje === "novi", JSON.stringify(r.j));

    // ulazni račun iz iste mape (ovjera) — primke se vide uz račun
    await h("PUT", "/api/ulazni-racuni/postavke", { uvozOd: "2026-12-02" }, adm);
    const sazetak = (x) => crypto.createHash("sha256").update(x).digest("hex");
    r = await h("POST", "/api/most/ulazni-racuni", { izvorKljuc: "2026/UFA/001500", sazetak: sazetak("u1"), racun: { broj: "R-1/1/1", datum: "2026-11-28", dobavljac: { oib: "12345678903", naziv: "Izmišljeni čelik d.o.o." }, iznosi: { neto: 246.4, pdv: 61.6, ukupno: 308 }, stavke: [{ naziv: "Cijev", kolicina: 91.5, jm: "kg", cijena: 1.6, iznos: 146.4 }, { naziv: "Lim", kolicina: 100, jm: "kg", cijena: 1, iznos: 100 }] } }, most);
    provjeri("ulazni račun zaprimljen", r.s === 200, JSON.stringify(r.j));
    const popis = await h("GET", "/api/ulazni-racuni", undefined, adm);
    const ur = (popis.j?.racuni || [])[0];
    const det = await h("GET", `/api/ulazni-racuni/${ur?.id}`, undefined, adm);
    provjeri("ovjera: primke iz iste Konplast mape uz račun (RN + stavke)", det.s === 200 && (det.j.kontekst.primke || []).length === 2 && det.j.kontekst.primke[0].rn === "170-900" && det.j.kontekst.primke[1].stavke[0].kolicina === 100, JSON.stringify(det.j?.kontekst?.primke));

    // zarada: primke + stanje računa + granica
    const z = await h("GET", "/api/izlazni-racuni", undefined, adm);
    const pr = z.j?.primke || [];
    provjeri("zarada dobiva 3 primke, granicu i stanje računa u ovjeri", z.s === 200 && pr.length === 3 && z.j.granicaPrimki === "2026-12-02" && pr.find((x) => x.broj === "2026/176")?.statusRacuna === "Čeka ovjeru" && pr.find((x) => x.broj === "2026/300")?.statusRacuna === "", JSON.stringify(pr));
    provjeri("zarada samo za nadzor", (await h("GET", "/api/izlazni-racuni", undefined, nab)).s === 403);

    // OKI: izlazni račun + odobrenje koje se na njega poziva
    r = await h("POST", "/api/most/izlazni-racuni", { izvorKljuc: "2026/IFB/000179", sazetak: sazetak("i179"), racun: { broj: "179/1/15", datum: "2026-09-23", kupac: { oib: "22222222228", naziv: "Izmišljeni kupac" }, iznosi: { neto: 10000, pdv: 0, ukupno: 10000 }, napomene: ["Projekt: RN 170-900"] } }, most);
    provjeri("izlazni račun zaprimljen", r.s === 200, JSON.stringify(r.j));
    const okiRuta = (kljuc, naziv) => `/api/most/izlazni-racuni/oki?kljuc=${encodeURIComponent(kljuc)}&naziv=${encodeURIComponent(naziv)}`;
    provjeri("OKI: neispravan ključ → 400", (await h("PUT", okiRuta("2026/IFB/000004", ".a.pdf"), napraviPdf([stranicaOki()]), most)).s === 400);
    r = await h("PUT", okiRuta("2026/OKI/000004", ".261106_112529.pdf"), napraviPdf([stranicaOki()]), most);
    provjeri("OKI zaprimljen", r.s === 200 && r.j.stanje === "novi", JSON.stringify(r.j));
    r = await h("PUT", okiRuta("2026/OKI/000004", ".261106_112530.pdf"), napraviPdf([stranicaOki({ opis: "Ovime Vas odobravamo po racunu br.179/1/15 — ispravljeno" })]), most);
    provjeri("novi ispis istog OKI → izmijenjen (ne dvaput)", r.j?.stanje === "izmijenjen", JSON.stringify(r.j));
    const z2 = await h("GET", "/api/izlazni-racuni", undefined, adm);
    const o = (z2.j?.racuni || []).find((x) => x.izvor === "2026/OKI/000004");
    provjeri("odobrenje u zaradi: minus, RN i kupac s računa", o && o.vrsta === "odobrenje" && o.dokument === "OKI" && o.iznosi.neto === -1490 && JSON.stringify(o.rnovi) === JSON.stringify(["170-900"]) && o.kupac.naziv === "Izmišljeni kupac" && (z2.j.racuni || []).filter((x) => x.izvor === "2026/OKI/000004").length === 1, JSON.stringify(o));
    const raz = await h("GET", "/api/razduzenje", undefined, adm);
    const f900 = raz.j?.fakturirano?.["170-900"] || [];
    provjeri("razduženje: odobrenje umanjuje fakturirano RN-a", f900.length === 2 && f900.reduce((a, x) => a + x.neto, 0) === 8510, JSON.stringify(raz.j?.fakturirano));
  } finally {
    await new Promise((res) => { proc.once("exit", res); proc.kill(); });
    try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ }
  }
  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) { console.log(dnevnik.join("").slice(-3000)); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
