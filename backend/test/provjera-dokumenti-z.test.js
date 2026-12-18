// Dnevna provjera "izdano u ERP-u, a nema na Z:" (provjera-dokumenti-z.js) i zadatak u zvoncu (stanje-servera.js), bez baze.
// Pokretanje: `node test/provjera-dokumenti-z.test.js` (ulazi i u `npm test`). Izmišljeni podaci.
const assert = require("assert");
const P = require("../provjera-dokumenti-z");
const S = require("../stanje-servera");

// id kao uid() u aplikaciji: "<prefiks>-<Date.now() u bazi 36>-<slučajno>"
const id = (p, iso) => `${p}-${Date.parse(iso).toString(36)}-ab12`;

// ---------- vrijeme iz id-a ----------
assert.strictEqual(P.danHr(P.vrijemeIzId(id("otp", "2026-12-07T13:32:44Z"))), "2026-12-07");
assert.strictEqual(P.vrijemeIzId("otp-1"), null);
assert.strictEqual(P.vrijemeIzId("nesto"), null);
// 23:30 UTC 4.12. je već 5.12. po Zagrebu
assert.strictEqual(P.danHr(P.vrijemeIzId(id("otp", "2026-12-04T23:30:00Z"))), "2026-12-05");

// ---------- što je izdano ----------
const podaci = {
  otpremnice: [
    { id: id("otp", "2026-12-05T09:00:00Z"), broj: "OTP-05-12-1/26" },
    { id: id("otp", "2026-11-30T09:00:00Z"), broj: "OTP-30-11-1/26" },        // prije početka
    { id: id("otp", "2026-12-20T09:00:00Z"), broj: "OTP-20-12-1/26" },        // danas (doDana) — još se ne gleda
    { id: "rucni-zapis", datum: "2026-12-06", broj: "OTP-06-12-1/26" },       // id bez vremena → datum
  ],
  narudzbenice: [
    { id: id("nar", "2026-12-08T09:00:00Z"), broj: "NAR-2026-901", status: "Nacrt" },
    { id: id("nar", "2026-12-08T10:00:00Z"), broj: "NAR-2026-902", status: "Poslano" },
  ],
  ponude: [
    { id: "pon-a", broj: "PON-2026-901", status: "U izradi", datum: "2026-12-03" },
    { id: "pon-b", broj: "PON-2026-902", status: "Prihvaćena", datum: "2026-12-03" },
    { id: "pon-c", broj: "PON-2026-903", status: "Poslana", datum: "2026-12-10", datumPoslano: "2026-11-28" },
  ],
  upitiNabave: [
    { id: id("upit", "2026-12-09T09:00:00Z"), broj: "26-901", status: "Priprema", poslano: [] },
    { id: id("upit", "2026-12-09T10:00:00Z"), broj: "26-902", status: "Zatvoreno", poslano: [] },
  ],
  upitiTransporta: [{ id: id("tu", "2026-12-09T09:00:00Z"), broj: "TU-2026-901", narudzbaId: "tn-x" }, { id: id("tu", "2026-12-09T10:00:00Z"), broj: "TU-2026-902" }],
  narudzbeTransporta: [
    { id: id("tn", "2026-12-10T09:00:00Z"), broj: "TN-2026-901", status: "Poslano" },   // prije uvođenja spremanja TN na Z:
    { id: id("tn", "2026-12-19T09:00:00Z"), broj: "TN-2026-902", status: "Poslano" },
  ],
  narudzbe: [{ id: "nk-1", broj: "KUPAC-1", potvrda: { broj: "026-91-AB", datum: "2026-12-19" } }, { id: "nk-2", broj: "KUPAC-2" }],
};
const razduzenja = [
  { kljuc: "2026-12", zakljucano: true, izmijenjeno: "2026-12-19T08:00:00Z" },
  { kljuc: "2027-01", zakljucano: false, izmijenjeno: "2026-12-19T09:00:00Z" },
  { kljuc: "pocetno", zakljucano: false, izmijenjeno: "2026-12-01T09:00:00Z" },
];
const izdani = P.izdaniDokumenti(podaci, razduzenja, "2026-12-20");
const brojevi = izdani.map((d) => d.broj).sort();
assert.deepStrictEqual(brojevi, ["026-91-AB", "2026-12", "26-902", "NAR-2026-902", "OTP-05-12-1/26", "OTP-06-12-1/26", "PON-2026-902", "TN-2026-902", "TU-2026-901"].sort(), JSON.stringify(brojevi));
const ab = izdani.find((d) => d.vrsta === "potvrda");
assert.strictEqual(ab.id, "nk-1", "potvrda: dokumentId je id narudžbe");
assert.strictEqual(ab.kljuc, "narudzbe");
assert.strictEqual(izdani.find((d) => d.vrsta === "razduzenje").kljuc, "razduzenja");

// ---------- što nedostaje na Z: ----------
const SADA = Date.parse("2026-12-20T07:00:00Z");
const otp1 = podaci.otpremnice[0].id;
const redovi = [
  { vrsta: "otpremnica", dokument_id: otp1, na_z: true, u_tijeku: false, zadnje: "2026-12-05T09:01:00Z" },                     // spremljeno
  { vrsta: "narudzbenica", dokument_id: podaci.narudzbenice[1].id, na_z: false, u_tijeku: true, zadnje: "2026-12-20T01:00:00Z" }, // čeka most (6 h)
  { vrsta: "upit", dokument_id: podaci.upitiNabave[1].id, na_z: false, u_tijeku: true, zadnje: "2026-12-18T01:00:00Z" },        // čeka više od 24 h
  { vrsta: "ponuda", dokument_id: "pon-b", na_z: false, u_tijeku: false, zadnje: "2026-12-04T01:00:00Z" },                       // most odustao
];
const nd = P.nedostajuNaZ(izdani, redovi, SADA);
assert.ok(!nd.some((d) => d.id === otp1), "spremljeno na Z: nije na popisu");
assert.ok(!nd.some((d) => d.vrsta === "narudzbenica"), "mlađi od 24 h koji čeka most nije na popisu");
assert.strictEqual(nd.find((d) => d.vrsta === "upit").stanje, "greska", "čeka dulje od 24 h → greška");
assert.strictEqual(nd.find((d) => d.vrsta === "ponuda").stanje, "greska");
assert.strictEqual(nd.find((d) => d.broj === "OTP-06-12-1/26").stanje, "nema");
assert.strictEqual(nd.find((d) => d.broj === "OTP-06-12-1/26").opis, "Otpremnica");
assert.deepStrictEqual(nd.map((d) => d.datum), [...nd.map((d) => d.datum)].sort(), "poredano po datumu");

// ---------- razduženje: na Z: mora biti Excel poslan nakon zadnjeg zaključavanja ----------
const raz = izdani.find((d) => d.vrsta === "razduzenje");
assert.strictEqual(raz.izmijenjeno, "2026-12-19T08:00:00.000Z");
const ndRaz = (r) => P.nedostajuNaZ([raz], r ? [{ vrsta: "razduzenje", dokument_id: "2026-12", ...r }] : [], SADA);
assert.strictEqual(ndRaz({ na_z: true, u_tijeku: false, zadnje: "2026-12-19T08:00:05Z", zadnje_na_z: "2026-12-19T08:00:05Z" }).length, 0, "Excel nakon zaključavanja na Z: → riješeno");
const stari = ndRaz({ na_z: true, u_tijeku: false, zadnje: "2026-12-10T08:00:00Z", zadnje_na_z: "2026-12-10T08:00:00Z" });
assert.strictEqual(stari.length, 1, "na Z: je samo Excel od prije ponovnog zaključavanja → nedostaje");
assert.strictEqual(stari[0].stanje, "nema", "izmjena nije ni poslana");
assert.strictEqual(ndRaz({ na_z: true, u_tijeku: false, zadnje: "2026-12-19T08:00:05Z", zadnje_na_z: "2026-12-10T08:00:00Z" })[0].stanje, "greska", "revizija poslana, most je nije spremio");

// ---------- dokumenti u mapi projekta: most je odustao ----------
const RED = (x) => ({ vrsta: "obracunProjekt", dokument_id: "lst1_potpisano", naziv: "Potvrda.pdf", kreirano: "2026-12-19T06:00:00Z", spremljeno_z: null, pokusaja: 0, ...x });
const od = P.odustaliUProjektu([
  RED({ pokusaja: 12 }),                                                                  // odustao
  RED({ dokument_id: "lst2_aufmass", kreirano: "2026-12-20T05:00:00Z", pokusaja: 3 }),    // još pokušava (2 h)
  RED({ dokument_id: "lst3_aufmass", spremljeno_z: "2026-12-19T06:10:00Z" }),              // spremljen
  RED({ vrsta: "ponudaProjekt", dokument_id: "pon-x", naziv: "PON-2026-901.pdf", kreirano: "2026-12-18T06:00:00Z", pokusaja: 0 }), // most ga nije preuzeo > 24 h
  RED({ vrsta: "otpremnica", dokument_id: "o1", pokusaja: 12 }),                            // nije mapa projekta
], SADA);
assert.deepStrictEqual(od.map((d) => d.id).sort(), ["lst1_potpisano", "pon-x"]);
assert.ok(od.every((d) => d.ponovi && d.stanje === "greska"));
assert.strictEqual(od.find((d) => d.id === "pon-x").kljuc, "ponude");
assert.strictEqual(od.find((d) => d.id === "lst1_potpisano").kljuc, "projekti");
assert.strictEqual(od.find((d) => d.id === "lst1_potpisano").broj, "Potvrda.pdf");
// mapa projekta: na Z: je tek kad je ZADNJI zapis spremljen (stariji spremljeni prilog ne vrijedi za zamjenski)
assert.strictEqual(P.jeNaZ({ vrsta: "obracunProjekt", id: "x" }, { na_z: true, zadnji_na_z: false }), false);
assert.strictEqual(P.jeNaZ({ vrsta: "obracunProjekt", id: "x" }, { na_z: true, zadnji_na_z: true }), true);
assert.strictEqual(P.jeNaZ({ vrsta: "otpremnica", id: "x" }, { na_z: true, zadnji_na_z: false }), true);

// ---------- tekst zadatka ----------
const lazni = (n) => Array.from({ length: n }, (_, i) => ({ vrsta: "otpremnica", id: `o${i}`, broj: `OTP-${i}` }));
assert.match(P.tekstUpozorenja(lazni(1)), /^Na Z: nedostaje 1 dokument izdan u ERP-u: OTP-0\. /);
assert.match(P.tekstUpozorenja(lazni(3)), /nedostaju 3 dokumenta izdana u ERP-u: OTP-0, OTP-1, OTP-2\./);
assert.match(P.tekstUpozorenja(lazni(12)), /nedostaje 12 dokumenata izdanih .* i još 4\. .*Spremi sve na Z:/);
assert.match(P.tekstUpozorenja(lazni(22)), /nedostaju 22 dokumenta izdana/);
assert.deepStrictEqual(P.upozorenjeDokumentiZ(null), []);
assert.deepStrictEqual(P.upozorenjeDokumentiZ({ nedostaju: [] }), []);
const uz = P.upozorenjeDokumentiZ({ nedostaju: lazni(2) });
assert.strictEqual(uz.length, 1);
assert.strictEqual(uz[0].kljuc, "dokumentiZ");
assert.ok(uz[0].azurirajNaziv);
assert.ok(S.VRSTE_UPOZORENJA.includes("dokumentiZ"));

// ---------- raspored: puni popis nakon 07:00, svaki sat samo uklanjanje riješenih ----------
(async () => {
  const baza = { redovi: [], razduzenja: [], uProjektu: [] };
  const pool = { query: async (sql) => ({ rows: /GROUP BY/.test(sql) ? baza.redovi : /FROM razduzenja/.test(sql) ? baza.razduzenja : /DISTINCT ON/.test(sql) ? baza.uProjektu : [] }) };
  const ucitajKljuc = async (k) => podaci[k] || [];
  const t = (iso) => Date.parse(iso);
  // 06:30 po Zagrebu (05:30 UTC): još nema popisa
  let o = await P.osvjeziProvjeru({ pool, ucitajKljuc, prethodno: null, sada: t("2026-12-20T05:30:00Z") });
  assert.strictEqual(o.promijenjeno, false);
  assert.strictEqual(o.vrijednost, null);
  // 07:05: puni popis do jučer (dokumenti od danas se ne gledaju) + Aufmaß koji most nije spremio u mapu projekta
  baza.uProjektu = [RED({ pokusaja: 12 })];
  o = await P.osvjeziProvjeru({ pool, ucitajKljuc, prethodno: null, sada: t("2026-12-20T06:05:00Z") });
  assert.ok(o.vrijednost.nedostaju.some((d) => d.id === "lst1_potpisano" && d.ponovi), "dokument u mapi projekta na popisu");
  baza.uProjektu = [];
  assert.strictEqual(o.promijenjeno, true);
  assert.strictEqual(o.vrijednost.datum, "2026-12-20");
  const prvi = o.vrijednost;
  assert.ok(prvi.nedostaju.some((d) => d.broj === "OTP-05-12-1/26") && !prvi.nedostaju.some((d) => d.broj === "OTP-20-12-1/26"), JSON.stringify(prvi.nedostaju.map((d) => d.broj)));
  // 07:30: ništa (uklanjanje svaki sat)
  o = await P.osvjeziProvjeru({ pool, ucitajKljuc, prethodno: prvi, sada: t("2026-12-20T06:30:00Z") });
  assert.strictEqual(o.promijenjeno, false);
  // 08:10: otpremnica je u međuvremenu spremljena → uklonjena; novi dokument od danas se ne dodaje
  baza.redovi = [{ vrsta: "otpremnica", dokument_id: otp1, na_z: true, u_tijeku: false, zadnje: "2026-12-20T06:40:00Z" }];
  podaci.otpremnice.push({ id: id("otp", "2026-12-20T07:00:00Z"), broj: "OTP-20-12-2/26" });
  o = await P.osvjeziProvjeru({ pool, ucitajKljuc, prethodno: prvi, sada: t("2026-12-20T07:10:00Z") });
  assert.strictEqual(o.promijenjeno, true);
  assert.strictEqual(o.vrijednost.nedostaju.length, prvi.nedostaju.length - 1);
  assert.ok(!o.vrijednost.nedostaju.some((d) => d.id === otp1) && !o.vrijednost.nedostaju.some((d) => d.broj === "OTP-20-12-2/26"));
  assert.strictEqual(o.vrijednost.datum, "2026-12-20");
  assert.ok(o.vrijednost.nedostaju.some((d) => d.id === "lst1_potpisano"), "Aufmaß čije ponavljanje nije stiglo ostaje");
  // 09:15: "Spremi sve na Z:" je poslao narudžbenicu i ponovio Aufmaß — čekaju most: OSTAJU na popisu (most možda neće uspjeti)
  const nar2 = podaci.narudzbenice[1].id;
  baza.redovi.push({ vrsta: "narudzbenica", dokument_id: nar2, na_z: false, u_tijeku: true, zadnje: "2026-12-20T08:00:00Z", zadnji_na_z: false });
  baza.redovi.push({ vrsta: "obracunProjekt", dokument_id: "lst1_potpisano", na_z: true, u_tijeku: true, zadnje: "2026-12-20T08:00:00Z", zadnji_na_z: false });
  const prije915 = o.vrijednost;
  o = await P.osvjeziProvjeru({ pool, ucitajKljuc, prethodno: prije915, sada: t("2026-12-20T08:15:00Z") });
  assert.ok(o.vrijednost.nedostaju.some((d) => d.id === nar2) && o.vrijednost.nedostaju.some((d) => d.id === "lst1_potpisano"), "poslan, a čeka most → i dalje na popisu");
  assert.strictEqual(P.upozorenjeDokumentiZ(o.vrijednost).length, 1, "zadatak u zvoncu ostaje");
  // 10:20: most je spremio oba → uklonjeni
  baza.redovi = baza.redovi.map((r) => (r.dokument_id === nar2 || r.dokument_id === "lst1_potpisano" ? { ...r, na_z: true, u_tijeku: false, zadnji_na_z: true } : r));
  o = await P.osvjeziProvjeru({ pool, ucitajKljuc, prethodno: o.vrijednost, sada: t("2026-12-20T09:20:00Z") });
  assert.ok(!o.vrijednost.nedostaju.some((d) => d.id === nar2) && !o.vrijednost.nedostaju.some((d) => d.id === "lst1_potpisano"), "spremljeni → uklonjeni");
  // obrisan dokument (više nije izdan) → uklonjen
  const obrisana = podaci.otpremnice.splice(3, 1)[0];
  o = await P.osvjeziProvjeru({ pool, ucitajKljuc, prethodno: o.vrijednost, sada: t("2026-12-20T10:25:00Z") });
  assert.ok(!o.vrijednost.nedostaju.some((d) => d.id === obrisana.id), "obrisana otpremnica nije više na popisu");
  podaci.otpremnice.splice(3, 0, obrisana);
  // sutra nakon 07:00: novi puni popis (uključuje i jučerašnju otpremnicu)
  o = await P.osvjeziProvjeru({ pool, ucitajKljuc, prethodno: o.vrijednost, sada: t("2026-12-21T06:01:00Z") });
  assert.strictEqual(o.vrijednost.datum, "2026-12-21");
  assert.ok(o.vrijednost.nedostaju.some((d) => d.broj === "OTP-20-12-2/26"));
  // prikaz: spremljeni popis bez onih koji su sad na Z:, ostali sa stanjem
  baza.redovi.push({ vrsta: "potvrda", dokument_id: "nk-1", na_z: false, u_tijeku: true, zadnje: "2026-12-21T06:30:00Z" });
  const prikaz = await P.trenutniPopis(pool, o.vrijednost);
  assert.strictEqual(prikaz.find((d) => d.id === "nk-1").stanje, "ceka");
  assert.ok(!prikaz.some((d) => d.id === otp1));

  // ---------- zadatak u zvoncu: tekst se osvježava, zatvara se kad popis nestane ----------
  const T0 = "2026-12-20T06:05:00.000Z";
  let u = S.uskladiZadatke([], P.upozorenjeDokumentiZ({ nedostaju: lazni(3) }), "a1", T0);
  assert.ok(u.promijenjeno && u.zadaci.length === 1);
  const zadatak = u.zadaci[0];
  assert.strictEqual(zadatak.serverUpozorenje, "dokumentiZ");
  assert.match(zadatak.naziv, /^Server: Na Z: nedostaju 3 dokumenta/);
  u = S.uskladiZadatke(u.zadaci, P.upozorenjeDokumentiZ({ nedostaju: lazni(3) }), "a1", T0);
  assert.strictEqual(u.promijenjeno, false, "isti popis → bez promjene");
  u = S.uskladiZadatke(u.zadaci, P.upozorenjeDokumentiZ({ nedostaju: lazni(2) }), "a1", T0);
  assert.ok(u.promijenjeno && u.zadaci.length === 1 && u.zadaci[0].id === zadatak.id && /nedostaju 2 dokumenta/.test(u.zadaci[0].naziv), "manje dokumenata → isti zadatak, novi tekst");
  u = S.uskladiZadatke(u.zadaci, [], "a1", T0);
  assert.ok(u.zadaci[0].izvrseno && u.zadaci[0].izvrsioId === "sustav", "popis prazan → zadatak zatvoren");
  // ostala upozorenja ne mijenjaju tekst otvorenog zadatka
  u = S.uskladiZadatke([], [{ kljuc: "kopija", tekst: "A" }], "a1", T0);
  u = S.uskladiZadatke(u.zadaci, [{ kljuc: "kopija", tekst: "B" }], "a1", T0);
  assert.strictEqual(u.promijenjeno, false);

  console.log("provjera-dokumenti-z: svi testovi prolaze");
})().catch((e) => { console.error(e); process.exit(1); });
