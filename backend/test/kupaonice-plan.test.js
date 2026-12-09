// Test: plan proizvodnje kupaonica i Typenaufstellung (kupaonice-plan.js).
//  • čitanje plana iz teksta PDF-a (tjedni, dani, nalozi, provjera zbroja po tjednu), Typenaufstellung iz PDF-a i Excela
//  • primjena: datum isporuke po proizvodnom broju, zaključani komadi se ne diraju, rok projekta, arhivirani/nepoznati projekti, poništavanje
//  • zaštita od zastarjelih prozora (datum i rok iz plana ostaju), API: most i ručni uvoz, ista datoteka jednom, stariji plan, prava
// Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3113); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const XLSX = require("xlsx");
const K = require("../kupaonice-plan");
const PORT = Number(process.env.TEST_PORT_KUP || 3113);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });
const TOKEN = "test-most-token-0123456789abcdef";

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };

// Najmanji PDF s tekstom na zadanim mjestima (y od vrha stranice) — za čitanje preko pdf.js kao kod pravog plana.
function napraviPdf(stavke, sirina = 1191, visina = 842, velicina = 7) {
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
// Raspored kao u planu kupca: dva tjedna u traci, red s danima, nalozi u stupcu dana, zbroj ispod.
const DANI = ["pon", "uto", "sri", "cet", "pet", "sub", "ned"];
function stavkePlana({ zbroj1 = 3, zbroj2 = 2, pon1 = "07.12.2026", pon2 = "14.12.2026", dani1 = [7, 8, 9, 10, 11, 12, 13], dani2 = [14, 15, 16, 17, 18, 19, 20] } = {}) {
  const s = [{ s: "KW50", x: 138, y: 24 }, { s: "KW51", x: 424, y: 24 }, { s: pon1, x: 128, y: 39 }, { s: pon2, x: 413, y: 39 }];
  dani1.forEach((d, k) => { s.push({ s: String(d).padStart(2, "0"), x: 25 + 41 * k, y: 51 }, { s: DANI[k], x: 23 + 41 * k, y: 66 }); });
  dani2.forEach((d, k) => { s.push({ s: String(d).padStart(2, "0"), x: 311 + 41 * k, y: 51 }, { s: DANI[k], x: 308 + 41 * k, y: 66 }); });
  s.push({ s: "500-099-001", x: 11, y: 78 }, { s: "(36)", x: 17, y: 87 }, { s: "(A)", x: 35, y: 87 });
  s.push({ s: "500-099-002", x: 52, y: 78 }, { s: "(43)", x: 57, y: 87 });
  s.push({ s: "500-099-003", x: 11, y: 96 }, { s: "(12)", x: 17, y: 105 });
  s.push({ s: "500-098-001", x: 297, y: 78 }, { s: "(40)", x: 310, y: 87 });
  s.push({ s: "500-099-004", x: 338, y: 78 }, { s: "(22)", x: 350, y: 87 });
  s.push({ s: String(zbroj1), x: 146, y: 159 }, { s: String(zbroj2), x: 432, y: 159 });
  return s;
}

const isp = (id, pb, grupa, datum, dodatno = {}) => ({ id, redniBroj: 1, grupa, stavkaId: grupa === "stavkePod" ? "pod1" : "str1", komada: 1, datum, isporuceno: false, uOtpremniciId: null, proizvodniBrojId: pb, ...dodatno });
const projekti = () => [
  { id: "p1", sifra: "RN 180-900", naziv: "Kupac Test (500-99)", status: "U izradi", koristiNormativ: true, rokZavrsetka: "2026-11-30", promjeneRoka: [],
    stavkePod: [{ id: "pod1", oznaka: "A1" }], stavkeKomplet: [{ id: "str1", oznaka: "A1-GS" }],
    proizvodniBrojevi: [{ id: "pb1", broj: "001", podId: "pod1", stranicaId: "str1" }, { id: "pb2", broj: "2", podId: "pod1", stranicaId: "str1" }, { id: "pb3", broj: "003", podId: "pod1", stranicaId: "str1" }],
    isporuke: [isp("i1", "pb1", "stavkePod", ""), isp("i2", "pb1", "stavkeKomplet", ""), isp("i3", "pb2", "stavkePod", "2026-12-01", { isporuceno: true }), isp("i4", "pb2", "stavkeKomplet", "2026-12-01"), isp("i5", "pb3", "stavkePod", "2026-12-07"), isp("i6", "pb3", "stavkeKomplet", "2026-12-07")] },
  { id: "p2", sifra: "RN 180-800", naziv: "Stari kupac (500-98)", status: "Arhiviran", koristiNormativ: true, proizvodniBrojevi: [], isporuke: [] },
  { id: "p3", sifra: "RN 170-900", naziv: "Ograda (500-99)", status: "U izradi", proizvodniBrojevi: [], isporuke: [] },
];

(async () => {
  console.log("— Čitanje plana (pdf.js)");
  const plan = K.procitajPlan(await K.tekstPdfa(napraviPdf(stavkePlana())));
  provjeri("tjedni i zbroj po tjednu", JSON.stringify(plan.tjedni) === JSON.stringify([{ od: "2026-12-07", ukupnoPdf: 3, procitano: 3 }, { od: "2026-12-14", ukupnoPdf: 2, procitano: 2 }]), JSON.stringify(plan.tjedni));
  const dan = Object.fromEntries(plan.nalozi.map((n) => [n.nalog, n.datum]));
  provjeri("nalog dobiva dan svog stupca", dan["500-099-001"] === "2026-12-07" && dan["500-099-002"] === "2026-12-08" && dan["500-099-003"] === "2026-12-07" && dan["500-098-001"] === "2026-12-14" && dan["500-099-004"] === "2026-12-15", JSON.stringify(dan));
  provjeri("bez grešaka; brojevi u zagradama nisu nalozi", plan.greske.length === 0 && plan.nalozi.length === 5, JSON.stringify(plan.greske));
  const krivo = K.procitajPlan(await K.tekstPdfa(napraviPdf(stavkePlana({ zbroj1: 4 }))));
  provjeri("zbroj se ne slaže → greška", krivo.greske.some((g) => /pročitano 3 naloga, a plan navodi 4/.test(g)), JSON.stringify(krivo.greske));
  const prijelaz = K.procitajPlan(await K.tekstPdfa(napraviPdf(stavkePlana({ pon1: "28.12.2026", pon2: "04.01.2027", dani1: [28, 29, 30, 31, 1, 2, 3], dani2: [4, 5, 6, 7, 8, 9, 10] }))));
  provjeri("prijelaz mjeseca i godine", prijelaz.nalozi.find((n) => n.nalog === "500-099-002")?.datum === "2026-12-29" && prijelaz.nalozi.find((n) => n.nalog === "500-099-004")?.datum === "2027-01-05", JSON.stringify(prijelaz.nalozi));
  const nijePlan = K.procitajPlan(await K.tekstPdfa(napraviPdf([{ s: "KW47 (16.11.-20.11.2026)", x: 50, y: 50 }, { s: "500-099-001", x: 50, y: 80 }])));
  provjeri("drugi oblik (npr. kolegin A3) se ne prepoznaje kao plan", nijePlan.greske.length > 0 && nijePlan.nalozi.length === 0);
  provjeri("datum iz naziva", K.datumIzNaziva("Plan Proizvodnje - 08.12.2026.pdf") === "2026-12-08" && K.datumIzNaziva("PlanProizvodnje-31.3.2026.pdf") === "2026-03-31" && K.datumIzNaziva("plan.pdf") === "");

  console.log("— Typenaufstellung");
  const typPdf = napraviPdf([
    { s: "R.N. : 500-99", x: 52, y: 111 }, { s: "Stand : 24.07.2026", x: 52, y: 87 },
    { s: "EG", x: 175, y: 132 }, { s: "1.OG", x: 265, y: 132 },
    { s: "Typ", x: 150, y: 147 }, { s: "PB", x: 185, y: 147 }, { s: "Typ", x: 255, y: 147 }, { s: "PB", x: 290, y: 147 },
    { s: "S1", x: 120, y: 162 }, { s: "Typ A1", x: 145, y: 162 }, { s: "001", x: 184, y: 162 }, { s: "EG.A.01", x: 200, y: 162 }, { s: "Typ A1-GS", x: 240, y: 162 }, { s: "010", x: 289, y: 162 }, { s: "01.A.01", x: 305, y: 162 },
    { s: "1", x: 69, y: 174 }, { s: "S2", x: 120, y: 174 }, { s: "Typ B", x: 145, y: 176 }, { s: "002", x: 184, y: 174 },
    { s: "Typ", x: 67, y: 327 }, { s: "Gesamtmenge", x: 93, y: 327 }, { s: "Typ A1", x: 67, y: 340 }, { s: "1", x: 120, y: 340 },
  ], 595, 842);
  const tp = K.procitajTypenPdf(await K.tekstPdfa(typPdf));
  provjeri("PDF: parovi tip + broj po etaži, bez stanova i oznaka zgrade", JSON.stringify(tp.stavke.map((x) => `${x.broj}:${x.typ}:${x.etaza}`)) === JSON.stringify(["001:Typ A1:EG", "002:Typ B:EG", "010:Typ A1-GS:1.OG"]), JSON.stringify(tp.stavke));
  provjeri("PDF: kod projekta i datum (Stand)", tp.kod === "99" && tp.stand === "2026-07-24" && tp.greske.length === 0, JSON.stringify(tp));
  // gusto složena tablica: broj stana ("06") odmah desno od proizvodnog broja ne smije postati proizvodni broj
  const gusto = K.procitajTypenPdf(await K.tekstPdfa(napraviPdf([
    { s: "EG", x: 114, y: 108 }, { s: "1.OG", x: 161, y: 108 },
    { s: "Wohnungs-", x: 127, y: 114 }, { s: "Wohnungs-", x: 175, y: 114 },
    { s: "Typ", x: 102, y: 117 }, { s: "GoSoft", x: 117, y: 117 }, { s: "nummer", x: 129, y: 117 }, { s: "Typ", x: 150, y: 117 }, { s: "GoSoft", x: 165, y: 117 }, { s: "nummer", x: 177, y: 117 },
    { s: "S1", x: 81, y: 132 }, { s: "X1", x: 99, y: 132 }, { s: "1", x: 121, y: 132 }, { s: "01", x: 132, y: 132 }, { s: "X1", x: 147, y: 132 }, { s: "12", x: 168, y: 132 }, { s: "07", x: 180, y: 132 },
    { s: "S4", x: 81, y: 138 }, { s: "X2", x: 98, y: 138 }, { s: "2", x: 121, y: 138 }, { s: "02", x: 132, y: 138 }, { s: "X2", x: 146, y: 138 }, { s: "13", x: 168, y: 138 }, { s: "08", x: 180, y: 138 },
  ], 595, 842, 4.5)));
  provjeri("PDF gusto: broj stana nije proizvodni broj", JSON.stringify(gusto.stavke.map((x) => `${x.broj}:${x.typ}`)) === JSON.stringify(["1:X1", "2:X2", "12:X1", "13:X2"]) && gusto.greske.length === 0, JSON.stringify(gusto));
  const ws = XLSX.utils.aoa_to_sheet([["Fertigbäder Typenaufstellung"], ["R.N. : 500-99"], [], ["Etage →", "", "EG", "", "", "1.OG"], ["Gebäude", "Strang", "Typ", "GoSoft", "Wohnungs-nummer", "Typ", "GoSoft", "Wohnungs-nummer"], [1, "S1", "", "", "", "A1", "11", "06"], ["", "S3", "A1 GS", "1", "01", "A1 GS", "12", "07"], [], ["Typ", "Gesamtmenge"], ["A1", 1]]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Typenaufstellung");
  const excel = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  const te = K.procitajTypenExcel(excel);
  provjeri("Excel: parovi tip + broj, prazne ćelije preskočene, tablica količina nije dio", JSON.stringify(te.stavke.map((x) => `${x.broj}:${x.typ}:${x.etaza}`)) === JSON.stringify(["1:A1 GS:EG", "11:A1:1.OG", "12:A1 GS:1.OG"]) && te.kod === "99", JSON.stringify(te));
  provjeri("slika bez teksta → greška s uputom", K.procitajTypenPdf([{ stavke: [] }]).greske.length === 1);

  console.log("— Primjena na projekte");
  const vrijeme = "2026-12-09T10:00:00.000Z";
  const r = K.primijeniPlan(projekti(), plan.nalozi, { planId: "plk-1", naziv: "Plan Proizvodnje - 08.12.2026.pdf", danas: "2026-12-09", vrijeme });
  const p1 = r.projekti.find((p) => p.id === "p1");
  const d = Object.fromEntries(p1.isporuke.map((i) => [i.id, i.datum]));
  provjeri("datum poda i stranice iz plana (001 → 07.12.)", d.i1 === "2026-12-07" && d.i2 === "2026-12-07" && p1.isporuke.find((i) => i.id === "i1").planVrijeme === vrijeme, JSON.stringify(d));
  provjeri("spremni komad se ne dira, ostali dio istog broja da (broj '2' = '002')", d.i3 === "2026-12-01" && d.i4 === "2026-12-08", JSON.stringify(d));
  provjeri("isti datum → bez promjene", d.i5 === "2026-12-07" && !p1.isporuke.find((i) => i.id === "i5").planVrijeme);
  provjeri("sažetak", JSON.stringify(r.sazetak) === JSON.stringify({ nalogaUPlanu: 5, promijenjeno: 2, isto: 1, zakljucano: 0, bezBroja: 1, bezProjekta: 1, dijelova: 3 }), JSON.stringify(r.sazetak));
  provjeri("upozorenja: broj koji ne postoji, arhivirani projekt", r.upozorenja.some((u) => /500-099-004: proizvodni broj 004 ne postoji u RN 180-900/.test(u)) && r.upozorenja.some((u) => /RN 180-800 je arhiviran/.test(u)), JSON.stringify(r.upozorenja));
  provjeri("rok projekta = zadnji datum isporuke, zapis promjene roka", p1.rokZavrsetka === "2026-12-08" && p1.promjeneRoka.length === 1 && p1.promjeneRoka[0].stariRok === "2026-11-30" && p1.planRok.zapisId === p1.promjeneRoka[0].id, JSON.stringify(p1.promjeneRoka));
  provjeri("netipski projekt s istom oznakom i ostali projekti nepromijenjeni", r.projekti[2] === projekti()[2] || JSON.stringify(r.projekti[2]) === JSON.stringify(projekti()[2]));
  const sTerminima = projekti(); sTerminima[0].termini = [{ id: "t1", datum: "2027-02-01" }];
  provjeri("projekt s terminima isporuke: rok se ne mijenja", K.primijeniPlan(sTerminima, plan.nalozi, { planId: "x", naziv: "x", danas: "2026-12-09", vrijeme }).projekti[0].rokZavrsetka === "2026-11-30");

  console.log("— Zastarjeli prozor i poništavanje");
  const stari = projekti()[0];
  const z = K.zadrziPlanskeDatume(p1, { ...stari, naziv: "Novi naziv" });
  provjeri("prozor prije plana: datumi i rok iz plana ostaju, ostale izmjene prolaze", z.isporuke.find((i) => i.id === "i1").datum === "2026-12-07" && z.rokZavrsetka === "2026-12-08" && z.naziv === "Novi naziv", JSON.stringify(z.isporuke.map((i) => i.datum)));
  const svjez = { ...p1, isporuke: p1.isporuke.map((i) => (i.id === "i1" ? { ...i, datum: "2026-12-20" } : i)) };
  provjeri("ručna izmjena iz svježeg prozora vrijedi", K.zadrziPlanskeDatume(p1, svjez).isporuke.find((i) => i.id === "i1").datum === "2026-12-20");
  const rucniRok = { ...p1, rokZavrsetka: "2027-01-31", promjeneRoka: [...p1.promjeneRoka, { id: "rok-r", noviRok: "2027-01-31" }] };
  provjeri("ručna promjena roka iz svježeg prozora vrijedi", K.zadrziPlanskeDatume(p1, rucniRok).rokZavrsetka === "2027-01-31");
  const u = K.ponistiPlan(r.projekti, r, { danas: "2026-12-10", vrijeme: "2026-12-10T08:00:00.000Z", naziv: "x" });
  const pu = u.projekti.find((p) => p.id === "p1");
  provjeri("poništavanje vraća datume i rok", u.vraceno === 3 && pu.isporuke.find((i) => i.id === "i1").datum === "" && pu.isporuke.find((i) => i.id === "i4").datum === "2026-12-01" && pu.rokZavrsetka === "2026-11-30" && pu.promjeneRoka.length === 2, JSON.stringify({ u: u.vraceno, rok: pu.rokZavrsetka }));
  const promijenjenPoslije = { ...r, projekti: r.projekti.map((p) => (p.id === "p1" ? { ...p, isporuke: p.isporuke.map((i) => (i.id === "i1" ? { ...i, datum: "2026-12-24" } : i)) } : p)) };
  provjeri("poništavanje ne dira datum koji je u međuvremenu ručno promijenjen", K.ponistiPlan(promijenjenPoslije.projekti, r, { danas: "x", vrijeme: "y", naziv: "x" }).preskoceno === 1);

  // ---------------------------------------------------------------- API
  console.log("— API (most, ručni uvoz, prava)");
  const seed = {
    zaposlenici: [zap("pro", "Proizvodnja", "poz-pro"), zap("cit", "Citanje", "poz-cit"), zap("kup", "Kupci", "poz-kup")],
    pozicijeZaposlenika: [
      { id: "poz-pro", naziv: "Voditelj", moduli: ["projekti", "proizvodnja"] },
      { id: "poz-cit", naziv: "Pregled", moduli: ["proizvodnja"], karticeDozvole: { proizvodnja: { isporuke: { pristup: true, izmjene: false } } } },
      { id: "poz-kup", naziv: "Kupci", moduli: ["partneri"] },
    ],
    projekti: projekti(),
  };
  const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-kup-"));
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
    const pro = await prijava("pro", "10.9.0.1"), cit = await prijava("cit", "10.9.0.2"), kup = await prijava("kup", "10.9.0.3");
    const most = { "X-Most-Token": TOKEN };
    const pdf = napraviPdf(stavkePlana());

    provjeri("most bez tokena → 401", (await h("PUT", "/api/most/kupaonice/datoteka?vrsta=plan&naziv=a.pdf", pdf)).s === 401);
    const pr = await h("GET", "/api/most/kupaonice/projekti", undefined, most);
    provjeri("most dobiva samo aktivne tipske projekte", pr.s === 200 && JSON.stringify(pr.j.projekti.map((p) => p.sifra)) === JSON.stringify(["RN 180-900"]), JSON.stringify(pr.j));
    const p1r = await h("PUT", `/api/most/kupaonice/datoteka?vrsta=plan&naziv=${encodeURIComponent("Plan Proizvodnje - 08.12.2026.pdf")}&putanja=Z%3A%2Ftest`, pdf, most);
    provjeri("most šalje plan → primijenjen", p1r.s === 200 && p1r.j.stanje === "primijenjen" && /5 naloga: 2 s novim datumom/.test(p1r.j.poruka), JSON.stringify(p1r.j));
    const podaci = await h("GET", "/api/data/projekti", undefined, pro);
    const pp = podaci.j?.find((p) => p.id === "p1");
    provjeri("datumi upisani u bazu", pp?.isporuke.find((i) => i.id === "i1").datum === "2026-12-07" && pp.rokZavrsetka === "2026-12-08", JSON.stringify(pp?.isporuke?.map((i) => i.datum)));
    const ponovo = await h("PUT", `/api/most/kupaonice/datoteka?vrsta=plan&naziv=drugo-ime.pdf`, pdf, most);
    provjeri("ista datoteka se ne obrađuje dvaput", ponovo.j?.ponovljeno === true && ponovo.j.stanje === "primijenjen");

    const zast = await h("PUT", "/api/projekti/p1/patch", { patch: { isporuke: projekti()[0].isporuke } }, pro);
    const nakon = (await h("GET", "/api/data/projekti", undefined, pro)).j.find((p) => p.id === "p1");
    provjeri("spremanje iz zastarjelog prozora ne vraća stare datume", zast.s === 200 && nakon.isporuke.find((i) => i.id === "i1").datum === "2026-12-07", JSON.stringify(nakon.isporuke.map((i) => i.datum)));
    const ups = await h("PUT", "/api/projekti/patch", { upsert: [{ ...projekti()[0], naziv: "Kupac Test 2 (500-99)" }] }, pro);
    const nakon2 = (await h("GET", "/api/data/projekti", undefined, pro)).j.find((p) => p.id === "p1");
    provjeri("isto za spremanje cijelog projekta (datumi i rok ostaju, naziv se mijenja)", ups.s === 200 && nakon2.isporuke.find((i) => i.id === "i2").datum === "2026-12-07" && nakon2.rokZavrsetka === "2026-12-08" && nakon2.naziv === "Kupac Test 2 (500-99)");

    const stariji = await h("PUT", `/api/most/kupaonice/datoteka?vrsta=plan&naziv=${encodeURIComponent("Plan Proizvodnje - 01.12.2026.pdf")}`, napraviPdf([...stavkePlana(), { s: "x", x: 900, y: 600 }]), most);
    provjeri("stariji plan se ne primjenjuje", stariji.j?.stanje === "stariji", JSON.stringify(stariji.j));
    const losZbroj = await h("PUT", `/api/kupaonice/datoteka?vrsta=plan&naziv=${encodeURIComponent("Plan Proizvodnje - 09.12.2026.pdf")}`, napraviPdf(stavkePlana({ zbroj1: 9 })), pro);
    provjeri("plan koji ne prolazi provjeru zbroja: greška, ništa se ne mijenja", losZbroj.j?.stanje === "greska" && /plan navodi 9/.test(losZbroj.j.poruka), JSON.stringify(losZbroj.j));

    provjeri("ručni uvoz plana: samo tko uređuje isporuke kupaonica", (await h("PUT", "/api/kupaonice/datoteka?vrsta=plan&naziv=x.pdf", pdf, cit)).s === 403 && (await h("PUT", "/api/kupaonice/datoteka?vrsta=plan&naziv=x.pdf", pdf, kup)).s === 403);
    const ty = await h("PUT", `/api/kupaonice/datoteka?vrsta=typen&projektId=p1&naziv=${encodeURIComponent("Typenaufstellung Test.xlsx")}`, excel, pro);
    provjeri("Typenaufstellung (Excel) ručno → pročitano", ty.j?.stanje === "procitano" && /3 proizvodnih brojeva, 2 tipova/.test(ty.j.poruka), JSON.stringify(ty.j));
    const tyKriv = await h("PUT", `/api/kupaonice/datoteka?vrsta=typen&projektId=p1&naziv=krivi.pdf`, napraviPdf([{ s: "R.N. : 500-55", x: 50, y: 50 }, { s: "Typ", x: 100, y: 100 }, { s: "PB", x: 130, y: 100 }, { s: "Typ X", x: 95, y: 115 }, { s: "001", x: 130, y: 115 }], 595, 842), pro);
    provjeri("Typenaufstellung drugog projekta → greška", tyKriv.j?.stanje === "greska" && /500-55/.test(tyKriv.j.poruka), JSON.stringify(tyKriv.j));
    const tl = await h("GET", "/api/kupaonice/typen/p1", undefined, pro);
    provjeri("popis Typenaufstellunga projekta", tl.s === 200 && tl.j.datoteke.length === 2 && tl.j.datoteke.some((x) => x.podaci?.stavke?.length === 3));

    const pl = await h("GET", "/api/kupaonice/planovi", undefined, cit);
    const n1 = pl.j?.zadnji?.nalozi.find((n) => n.nalog === "500-099-001");
    const n3 = pl.j?.zadnji?.nalozi.find((n) => n.nalog === "500-099-003");
    provjeri("pregled planova (i za samo čitanje): povijest, zadnji plan s projektom", pl.s === 200 && pl.j.planovi.length === 3 && pl.j.mozeUredjivati === false && n1?.sifra === "RN 180-900" && n1.pbPostoji, JSON.stringify(pl.j?.planovi?.map((p) => p.stanje)));
    provjeri("tip iz Typenaufstellunga, inače iz ERP-a", n1?.typ === "A1 GS" && n1.izvorTipa === "typen" && n3?.typ === "A1-GS" && n3.izvorTipa === "erp", JSON.stringify([n1, n3]));
    provjeri("bez pristupa → 403", (await h("GET", "/api/kupaonice/planovi", undefined, kup)).s === 403);

    const primijenjen = pl.j.planovi.find((p) => p.stanje === "primijenjen");
    const a3 = await h("POST", "/api/dokumenti-z", { vrsta: "planKupaonica", dokumentId: primijenjen.id, pdf: napraviPdf([{ s: "A3", x: 50, y: 50 }]).toString("base64"), revizija: true }, pro);
    const ceka = await h("GET", "/api/most/dokumenti-z/cekaju", undefined, most);
    provjeri("A3 na Z:: naziv kao dosad, mapa termina, sljedeća revizija ako postoji", a3.s === 200 && a3.j.naziv === "Plan_Proizvodnje_08_12_2026_A3.pdf" && a3.j.nacin === "revizija" && ceka.j?.dokumenti?.some((x) => x.mapa === "planKupaonica" && x.godina === 2026), JSON.stringify([a3.j, ceka.j]));
    provjeri("A3 na Z:: samo tko mijenja projekte", (await h("POST", "/api/dokumenti-z", { vrsta: "planKupaonica", dokumentId: primijenjen.id, pdf: napraviPdf([{ s: "A3", x: 50, y: 50 }]).toString("base64") }, kup)).s === 403);
    provjeri("poništavanje: samo tko uređuje", (await h("POST", `/api/kupaonice/planovi/${primijenjen.id}/ponisti`, {}, cit)).s === 403);
    const pon = await h("POST", `/api/kupaonice/planovi/${primijenjen.id}/ponisti`, {}, pro);
    const nakon3 = (await h("GET", "/api/data/projekti", undefined, pro)).j.find((p) => p.id === "p1");
    provjeri("poništavanje vraća datume i rok", pon.j?.vraceno === 3 && nakon3.isporuke.find((i) => i.id === "i1").datum === "" && nakon3.rokZavrsetka === "2026-11-30", JSON.stringify(pon.j));
    provjeri("drugi put se ne može poništiti", (await h("POST", `/api/kupaonice/planovi/${primijenjen.id}/ponisti`, {}, pro)).s === 409);
    const opet = await h("PUT", `/api/kupaonice/datoteka?vrsta=plan&naziv=${encodeURIComponent("Plan Proizvodnje - 08.12.2026.pdf")}`, pdf, pro);
    const nakon4 = (await h("GET", "/api/data/projekti", undefined, pro)).j.find((p) => p.id === "p1");
    provjeri("poništeni plan se može ponovno učitati i primijeniti", opet.j?.stanje === "primijenjen" && !opet.j.ponovljeno && nakon4.isporuke.find((i) => i.id === "i1").datum === "2026-12-07", JSON.stringify(opet.j));
    const det = await h("GET", `/api/kupaonice/planovi/${primijenjen.id}`, undefined, pro);
    provjeri("detalj plana: promjene i zapis poništavanja", det.s === 200 && det.j.stanje === "ponisten" && det.j.rezultat.promjene.length === 3 && det.j.rezultat.ponisteno.vraceno === 3);
    provjeri("neispravna datoteka → 400", (await h("PUT", "/api/kupaonice/datoteka?vrsta=plan&naziv=x.pdf", Buffer.from("nije pdf"), pro)).s === 400);
  } finally {
    await new Promise((res) => { proc.once("exit", res); proc.kill(); });
    try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ }
  }
  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) { console.log(dnevnik.join("").slice(-3000)); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
