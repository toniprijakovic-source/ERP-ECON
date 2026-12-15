// Test: obračun po situacijama (obracun.js). Čišćenje dokumenta (oblik, granice, isti id/redni broj), zatim API: tko čita (tko vidi projekte),
// tko sprema (tko mijenja projekte), verzija protiv zastarjelih kopija (409 + trenutno stanje), fakturirani list se ne mijenja i ne briše.
// Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3112); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const OB = require("../obracun");
const PORT = Number(process.env.TEST_PORT_OB || 3112);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const baca = (fn) => { try { fn(); return null; } catch (e) { return e; } };

const dokument = () => ({
  zaglavlje: [{ oznaka: "BV:", tekst: "Musterstraße 1" }, { oznaka: "Auftrags-Nr.:", tekst: "4500123" }],
  auftraggeber: "Kupac GmbH",
  grupe: [{ id: "g1", naziv: "Hauptauftrag", vrsta: "ugovor", popustPct: 3, stavke: [{ id: "n1", tip: "naslov", pozicija: "01.", opis: "Balkone" }, { id: "s1", tip: "stavka", pozicija: "01.01", opis: "Balkon", jm: "Stk", cijena: 1000, kolicina: 10 }] }],
  listovi: [{ id: "l1", rb: 1, datum: "2026-09-04", status: "nacrt", redovi: { s1: [{ kolicina: 5, posto: 80, dodatak: "(geliefert)" }], nepoznata: [{ kolicina: 1, posto: 100 }] } }],
});
const snimka = { grupe: [{ id: "g1", naziv: "Hauptauftrag", vrsta: "ugovor", zbroj: 4000, linije: [{ tip: "stavka", stavkaId: "s1", prvi: true, pozicija: "01.01", opis: "Balkon", jm: "Stk", cijena: 1000, kolicina: 5, posto: 80, iznos: 4000 }] }], ukupno: 4000, prethodno: 0, iznos: 4000 };

console.log("— Čišćenje dokumenta");
const c = OB.ocistiObracun({ ...dokument(), zlo: "<script>", grupe: [{ ...dokument().grupe[0], vrsta: "xyz", popustPct: 150 }] });
provjeri("nepoznata polja i redovi nepoznatih stavki odbačeni, vrsta/popust ograničeni", !("zlo" in c) && !c.listovi[0].redovi.nepoznata && c.grupe[0].vrsta === "ugovor" && c.grupe[0].popustPct === 100, JSON.stringify(c).slice(0, 300));
provjeri("broj narudžbe kupca po grupi (Auftrag-Nr.) se čuva i skraćuje na 60 znakova", OB.ocistiObracun({ ...dokument(), grupe: [{ ...dokument().grupe[0], auftragNr: " 4500-0001 " }] }).grupe[0].auftragNr === "4500-0001" && OB.ocistiObracun({ ...dokument(), grupe: [{ ...dokument().grupe[0], auftragNr: "x".repeat(80) }] }).grupe[0].auftragNr.length === 60);
provjeri("Auftrags-Nr. za most: redak zaglavlja ima prednost, prazan redak → brojevi grupa bez ponavljanja",
  OB.auftragsNrObracuna(dokument()) === "4500123"
  && OB.auftragsNrObracuna({ zaglavlje: [{ oznaka: "Auftrags-Nr.:", tekst: " " }], grupe: [{ auftragNr: "4500-1" }, { auftragNr: "4500-2" }, { auftragNr: "4500-1" }, {}] }) === "4500-1, 4500-2"
  && OB.auftragsNrObracuna({ zaglavlje: [], grupe: [] }) === "");
provjeri("Fertig % ograničen na 0–100", OB.ocistiObracun({ ...dokument(), listovi: [{ id: "l1", rb: 1, redovi: { s1: [{ kolicina: 1, posto: 180 }] } }] }).listovi[0].redovi.s1[0].posto === 100);
provjeri("isti id stavke → 400", baca(() => OB.ocistiObracun({ ...dokument(), grupe: [{ id: "g1", stavke: [{ id: "a" }, { id: "a" }] }] }))?.httpStatus === 400);
provjeri("isti redni broj lista → 400", baca(() => OB.ocistiObracun({ ...dokument(), listovi: [{ id: "a", rb: 1 }, { id: "b", rb: 1 }] }))?.httpStatus === 400);
provjeri("neispravan id → 400", baca(() => OB.ocistiObracun({ ...dokument(), grupe: [{ id: "x y;drop", stavke: [] }] }))?.httpStatus === 400);
provjeri("fakturirani list bez snimke ili broja računa → 400", baca(() => OB.ocistiObracun({ ...dokument(), listovi: [{ id: "a", rb: 1, status: "fakturirano", racunBroj: "1/1/8" }] }))?.httpStatus === 400 && baca(() => OB.ocistiObracun({ ...dokument(), listovi: [{ id: "a", rb: 1, status: "fakturirano", snimka }] }))?.httpStatus === 400);
const bezIznosa = OB.ocistiObracun({ ...dokument(), listovi: [{ id: "a", rb: 1, status: "fakturirano", racunBroj: "1/1/8", snimka }] });
provjeri("fakturirani bez iznosa računa → iznos iz snimke", bezIznosa.listovi[0].racunIznos === 4000, bezIznosa.listovi[0].racunIznos);

const seed = {
  zaposlenici: [zap("pro", "Projekti", "poz-pro"), zap("otp", "Otpremnice", "poz-otp"), zap("kup", "Kupci", "poz-kup")],
  pozicijeZaposlenika: [{ id: "poz-pro", naziv: "Voditelj projekta", moduli: ["projekti"] }, { id: "poz-otp", naziv: "Otprema", moduli: ["otpremnice"] }, { id: "poz-kup", naziv: "Kupci", moduli: ["partneri"] }],
  projekti: [{ id: "p1", sifra: "RN 170-900", naziv: "Test", status: "U izradi" }, { id: "p2", sifra: "RN 170-901", naziv: "Test 2", status: "U izradi" }],
  // Izlazni računi iz Konplasta: račun 1/1/8 i njegov storno (provjera storna odbijenog računa).
  __izlazniRacuni: [
    { id: "ir1", izvor_kljuc: "2026/IFB/000001", sazetak: "a", vrsta: "racun", datum: "2026-09-10", broj: "1/1/8", kupac_oib: "", podaci: { vrsta: "racun", broj: "1/1/8", iznosi: { neto: 3900 }, napomene: ["RN 170-900"] } },
    { id: "ir2", izvor_kljuc: "2026/IFB/000003", sazetak: "b", vrsta: "odobrenje", datum: "2026-09-21", broj: "3/1/8", kupac_oib: "", podaci: { vrsta: "odobrenje", broj: "3/1/8", iznosi: { neto: -3900 }, napomene: ["Storno računa br. 1/1/8"] } },
  ],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-ob-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: "test-most-token-0123456789abcdef", SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); p.kill(); };
const dnevnik = [];
p.stdout.on("data", (d) => dnevnik.push(String(d)));
p.stderr.on("data", (d) => dnevnik.push(String(d)));
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : JSON.stringify(tijelo) });
    let j = null; try { j = await res.json(); } catch {}
    return { s: res.status, j };
  } catch (e) { return { s: "PREKID", j: null }; }
};

(async () => {
  await new Promise((res) => setTimeout(res, 1500));
  const prijava = async (id, ip) => { const x = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${x.j?.token}` }; };
  const PRO = await prijava("pro", "198.51.100.191"), OTP = await prijava("otp", "198.51.100.192"), KUP = await prijava("kup", "198.51.100.193");

  console.log("\n— Pristup");
  let x = await h("GET", "/api/obracun/projekt/p1");
  provjeri("bez prijave → 401", x.s === 401, x.s);
  x = await h("GET", "/api/obracun/projekt/p1", undefined, KUP);
  provjeri("pozicija bez projekata → 403", x.s === 403, x.s);
  x = await h("GET", "/api/obracun/projekt/p1", undefined, OTP);
  provjeri("tko vidi projekte čita; obračun još ne postoji (verzija 0)", x.s === 200 && x.j.podaci === null && x.j.verzija === 0, JSON.stringify(x.j));
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: dokument(), verzija: 0 }, OTP);
  provjeri("tko ne smije mijenjati projekte ne sprema → 403", x.s === 403, x.s);
  x = await h("GET", "/api/obracun/projekt/nema", undefined, PRO);
  provjeri("nepostojeći projekt → 404", x.s === 404, x.s);

  console.log("\n— Spremanje i verzije");
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: dokument(), verzija: 0 }, PRO);
  provjeri("prvo spremanje → verzija 1, autor upisan, očišćeno", x.s === 200 && x.j.verzija === 1 && x.j.izmijenio === "Test Projekti" && !x.j.podaci.listovi[0].redovi.nepoznata, JSON.stringify(x.j).slice(0, 200));
  const d2 = dokument(); d2.listovi[0].redovi.s1[0].kolicina = 7;
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: d2, verzija: 1 }, PRO);
  provjeri("izmjena s točnom verzijom → verzija 2", x.s === 200 && x.j.verzija === 2 && x.j.podaci.listovi[0].redovi.s1[0].kolicina === 7, JSON.stringify(x.j).slice(0, 200));
  const zastarjelo = dokument(); zastarjelo.listovi[0].redovi.s1[0].kolicina = 99;
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: zastarjelo, verzija: 1 }, PRO);
  provjeri("zastarjela kopija (verzija 1) → 409 s trenutnim stanjem, ništa prepisano", x.s === 409 && x.j.verzija === 2 && x.j.podaci.listovi[0].redovi.s1[0].kolicina === 7 && /promijenio/.test(x.j.error), JSON.stringify(x.j).slice(0, 200));
  x = await h("PUT", "/api/obracun/projekt/p2", { podaci: dokument(), verzija: 5 }, PRO);
  provjeri("novi obračun s verzijom ≠ 0 → 409", x.s === 409 && x.j.verzija === 0, x.s);
  x = await h("GET", "/api/obracun/projekt/p1", undefined, OTP);
  provjeri("čitanje nakon spremanja", x.s === 200 && x.j.verzija === 2, JSON.stringify(x.j).slice(0, 120));

  console.log("\n— Potvrda Bauleitunga, fakturiranje (pravila kupca od 2027.)");
  const f = dokument(); f.listovi[0] = { ...f.listovi[0], status: "fakturirano", racunBroj: "1/1/8", racunIznos: 3900, snimka };
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: f, verzija: 2 }, PRO);
  provjeri("fakturirano iz nacrta → 400 (najprije Potvrđeno)", x.s === 400 && /Potvrđeno/.test(x.j.error), JSON.stringify(x.j).slice(0, 160));
  const pot = dokument(); pot.listovi[0] = { ...pot.listovi[0], status: "potvrdjeno", datumPotvrde: "2026-09-05" };
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: pot, verzija: 2 }, PRO);
  provjeri("Potvrđeno bez imena iz Bauleitunga → 400", x.s === 400 && /Bauleitung/.test(x.j.error), JSON.stringify(x.j).slice(0, 160));
  pot.listovi[0].potvrdio = "Hr. Muster (Bauleitung)";
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: pot, verzija: 2 }, PRO);
  provjeri("Potvrđeno s imenom i datumom (verzija 3)", x.s === 200 && x.j.verzija === 3 && x.j.podaci.listovi[0].potvrdio === "Hr. Muster (Bauleitung)", JSON.stringify(x.j).slice(0, 200));
  f.listovi[0] = { ...f.listovi[0], datumPotvrde: "2026-09-05", potvrdio: "Hr. Muster (Bauleitung)" };
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: f, verzija: 3 }, PRO);
  provjeri("iz Potvrđeno → fakturirano (verzija 4, iznos računa 3900)", x.s === 200 && x.j.verzija === 4 && x.j.podaci.listovi[0].racunIznos === 3900, JSON.stringify(x.j).slice(0, 200));
  const promjena = JSON.parse(JSON.stringify(f)); promjena.listovi[0].redovi.s1[0].kolicina = 50; promjena.listovi[0].snimka.ukupno = 1; promjena.listovi[0].racunIznos = 1; promjena.listovi[0].napomena = "ispravak napomene";
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: promjena, verzija: 4 }, PRO);
  const l = x.j?.podaci?.listovi?.[0];
  provjeri("dok je fakturiran: redovi, snimka i iznos ostaju spremljeni, napomena se smije mijenjati", x.s === 200 && l.redovi.s1[0].kolicina === 5 && l.snimka.ukupno === 4000 && l.racunIznos === 3900 && l.napomena === "ispravak napomene", JSON.stringify(l).slice(0, 300));
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: { ...dokument(), listovi: [] }, verzija: 5 }, PRO);
  provjeri("brisanje fakturiranog lista → 409", x.s === 409 && /obrisati/.test(x.j.error), JSON.stringify(x.j).slice(0, 160));

  console.log("\n— Prilozi lista i most (XRechnung)");
  const PDF = Buffer.from("%PDF-1.4\n% test Abrechnungsblatt\n%%EOF"), JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const hp = async (ruta, bajtovi, tko) => { const res = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream", ...tko }, body: bajtovi }); let j = null; try { j = await res.json(); } catch {} return { s: res.status, j }; };
  const bajtovi = async (ruta, tko) => { const res = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { headers: tko }); return { s: res.status, b: Buffer.from(await res.arrayBuffer()), tip: res.headers.get("content-type") }; };
  const MOST = { "X-Most-Token": "test-most-token-0123456789abcdef" };
  x = await hp("/api/obracun/projekt/p1/prilog?list=l1&vrsta=abrechnung&naziv=Abrechnungsblatt%20I.pdf", PDF, PRO);
  provjeri("Abrechnungsblatt fakturiranog lista spremljen", x.s === 200 && x.j.prilozi.length === 1 && x.j.prilozi[0].naziv === "Abrechnungsblatt I.pdf", JSON.stringify(x.j).slice(0, 200));
  x = await hp("/api/obracun/projekt/p1/prilog?list=l1&vrsta=aufmass", JPG, PRO);
  provjeri("Aufmaß mora biti PDF → 400", x.s === 400, x.s);
  x = await hp("/api/obracun/projekt/p1/prilog?list=l1&vrsta=potpisano&naziv=potvrda.jpg", JPG, PRO);
  provjeri("potpisana potvrda smije biti JPG", x.s === 200 && x.j.prilozi.some((p) => p.vrsta === "potpisano" && p.mime === "image/jpeg"), JSON.stringify(x.j).slice(0, 200));
  x = await hp("/api/obracun/projekt/p1/prilog?list=l1&vrsta=potpisano", Buffer.from("nije datoteka"), PRO);
  provjeri("nepoznata vrsta datoteke → 400", x.s === 400, x.s);
  x = await hp("/api/obracun/projekt/p1/prilog?list=l1&vrsta=potpisano", PDF, OTP);
  provjeri("tko ne mijenja projekte ne dodaje prilog → 403", x.s === 403, x.s);
  x = await h("GET", "/api/obracun/projekt/p1", undefined, OTP);
  const abr = (x.j?.prilozi || []).find((p) => p.vrsta === "abrechnung");
  provjeri("prilozi su u odgovoru obračuna", x.s === 200 && x.j.prilozi.length === 2 && abr, JSON.stringify(x.j?.prilozi));
  let b = await bajtovi(`/api/obracun/projekt/p1/prilog/${abr.id}`, OTP);
  provjeri("prilog se preuzima (isti bajtovi)", b.s === 200 && b.b.equals(PDF) && /pdf/.test(b.tip), b.s);
  x = await h("DELETE", `/api/obracun/projekt/p1/prilog/${abr.id}`, undefined, PRO);
  provjeri("Abrechnungsblatt fakturiranog lista se ne briše ručno → 409", x.s === 409, x.s);
  x = await h("GET", "/api/most/obracun/racun?sifra=RN%20170-900&broj=1%2F1%2F8");
  provjeri("most bez tokena → odbijen", x.s === 401 || x.s === 403, x.s);
  x = await h("GET", "/api/most/obracun/racun?sifra=RN%20170-900&broj=1%2F1%2F8", undefined, MOST);
  provjeri("most: račun 1/1/8 → list I, Auftrags-Nr., potvrda, prilozi (potvrda prva)", x.s === 200 && x.j.nadjeno && x.j.auftragsNr === "4500123" && x.j.list.potvrdio === "Hr. Muster (Bauleitung)" && x.j.prilozi.map((p) => p.vrsta).join() === "potpisano,abrechnung", JSON.stringify(x.j).slice(0, 300));
  b = await bajtovi(`/api/most/obracun/prilog/${x.j.prilozi[1].id}`, MOST);
  provjeri("most preuzima prilog", b.s === 200 && b.b.equals(PDF), b.s);
  x = await h("GET", "/api/most/obracun/racun?sifra=RN%20170-900&broj=9%2F9%2F9", undefined, MOST);
  provjeri("most: nepoznat račun → nije nađeno", x.s === 200 && x.j.nadjeno === false, JSON.stringify(x.j));

  console.log("\n— Račun odbijen → ispravak s novim brojem");
  const odb = JSON.parse(JSON.stringify(f)); odb.listovi[0] = { ...odb.listovi[0], status: "odbijeno", odbijeniRacuni: [{ broj: "lažni", odbijeno: "2026-09-20", razlog: "" }] };
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: odb, verzija: 5 }, PRO);
  provjeri("odbijanje bez razloga → 400", x.s === 400 && /razlog/.test(x.j.error), JSON.stringify(x.j).slice(0, 160));
  odb.listovi[0].odbijeniRacuni[0].razlog = "Pos. 01.01 Menge nicht anerkannt";
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: odb, verzija: 5 }, PRO);
  let lo = x.j?.podaci?.listovi?.[0];
  provjeri("odbijen: račun 1/1/8 ide u povijest (broj, iznos iz baze, tko), list se otključava", x.s === 200 && x.j.verzija === 6 && lo.status === "odbijeno" && !lo.racunBroj && !lo.snimka && lo.odbijeniRacuni.length === 1 && lo.odbijeniRacuni[0].broj === "1/1/8" && lo.odbijeniRacuni[0].iznos === 3900 && lo.odbijeniRacuni[0].zabiljezio === "Test Projekti", JSON.stringify(lo).slice(0, 400));
  provjeri("zamrznuti Abrechnungsblatt odbijenog računa uklonjen, potpisana potvrda ostaje", x.j.prilozi.map((p) => p.vrsta).join() === "potpisano", JSON.stringify(x.j.prilozi));
  provjeri("storno odbijenog računa je u Konplastu (zarada ga ne broji)", x.j.odbijeni?.["1/1/8"]?.uErpu === true && x.j.odbijeni["1/1/8"].storniran === true, JSON.stringify(x.j.odbijeni));
  const brisiPovijest = JSON.parse(JSON.stringify(x.j.podaci)); brisiPovijest.listovi[0] = { ...brisiPovijest.listovi[0], status: "fakturirano", racunBroj: "4/1/8", snimka, odbijeniRacuni: [] };
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: brisiPovijest, verzija: 6 }, PRO);
  provjeri("iz „Račun odbijen” ravno u fakturirano → 400 (ponovno potvrda Bauleitunga)", x.s === 400 && /Potvrđeno/.test(x.j.error), JSON.stringify(x.j).slice(0, 160));
  const ponovo = JSON.parse(JSON.stringify(brisiPovijest)); ponovo.listovi[0] = { ...ponovo.listovi[0], status: "potvrdjeno", potvrdio: "", racunBroj: "", snimka: undefined };
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: ponovo, verzija: 6 }, PRO);
  provjeri("nova potvrda traži ime iz Bauleitunga", x.s === 400 && /Bauleitung/.test(x.j.error), x.s);
  ponovo.listovi[0].potvrdio = "Hr. Muster (Bauleitung)"; ponovo.listovi[0].datumPotvrde = "2026-09-25";
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: ponovo, verzija: 6 }, PRO);
  provjeri("ponovno potvrđeno; povijest odbijenih ostaje iako je preglednik poslao praznu", x.s === 200 && x.j.verzija === 7 && x.j.podaci.listovi[0].odbijeniRacuni.length === 1, JSON.stringify(x.j?.podaci?.listovi?.[0]).slice(0, 300));
  const istiBroj = JSON.parse(JSON.stringify(x.j.podaci)); istiBroj.listovi[0] = { ...istiBroj.listovi[0], status: "fakturirano", racunBroj: "1/1/8", snimka };
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: istiBroj, verzija: 7 }, PRO);
  provjeri("ispravljeni račun s odbijenim brojem → 400", x.s === 400 && /novi broj/.test(x.j.error), JSON.stringify(x.j).slice(0, 160));
  istiBroj.listovi[0].racunBroj = "4/1/8";
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: istiBroj, verzija: 7 }, PRO);
  provjeri("ispravljeni račun 4/1/8 fakturiran, povijest 1/1/8 ostaje", x.s === 200 && x.j.verzija === 8 && x.j.podaci.listovi[0].racunBroj === "4/1/8" && x.j.podaci.listovi[0].odbijeniRacuni[0].broj === "1/1/8", JSON.stringify(x.j?.podaci?.listovi?.[0]).slice(0, 300));

  console.log("\n— Povratak i brisanje");
  const vrati = JSON.parse(JSON.stringify(x.j.podaci)); vrati.listovi[0].status = "potvrdjeno"; delete vrati.listovi[0].snimka;
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: vrati, verzija: 8 }, PRO);
  provjeri("povratak statusa pa izmjena je dopuštena (bez snimke)", x.s === 200 && x.j.podaci.listovi[0].status === "potvrdjeno" && !x.j.podaci.listovi[0].snimka, JSON.stringify(x.j).slice(0, 160));
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: { ...dokument(), listovi: [] }, verzija: 9 }, PRO);
  provjeri("list s odbijenim računom se ne briše (zapis o odbijanju) → 409", x.s === 409 && /odbijeni račun/.test(x.j.error), JSON.stringify(x.j).slice(0, 160));
  const sDrugim = JSON.parse(JSON.stringify(vrati)); sDrugim.listovi.push({ id: "l2", rb: 2, datum: "2026-10-01", status: "nacrt", redovi: {} });
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: sDrugim, verzija: 9 }, PRO);
  provjeri("novi list II (verzija 10)", x.s === 200 && x.j.verzija === 10 && x.j.podaci.listovi.length === 2, x.s);
  x = await hp("/api/obracun/projekt/p1/prilog?list=l2&vrsta=potpisano&naziv=potvrda%20II", PDF, PRO);
  provjeri("potvrda uz list II", x.s === 200 && x.j.prilozi.some((p) => p.listId === "l2"), x.s);
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: vrati, verzija: 10 }, PRO);
  provjeri("nefakturirani list II se smije obrisati; njegovi prilozi nestaju, list I i njegova potvrda ostaju", x.s === 200 && x.j.podaci.listovi.length === 1 && !x.j.prilozi.some((p) => p.listId === "l2") && x.j.prilozi.some((p) => p.listId === "l1"), JSON.stringify(x.j?.prilozi));
  x = await h("PUT", "/api/obracun/projekt/p1", { podaci: "nije objekt", verzija: 11 }, PRO);
  provjeri("neispravno tijelo → 400", x.s === 400, x.s);

  console.log("\n— Avans (A-Konto Rechnung) i most");
  const sAvansom = { ...dokument(), listovi: [], vorauszahlungen: [{ id: "av1", rb: 1, datum: "2026-12-11", opis: "Balkonanlage - Vorauszahlung", osnovica: 10000, postotak: 30, iznos: 3000, rucno: false, racunBroj: "" }] };
  x = await h("PUT", "/api/obracun/projekt/p2", { podaci: sAvansom, verzija: 0 }, PRO);
  provjeri("avans spremljen u obračunu (bez broja računa)", x.s === 200 && x.j.podaci.vorauszahlungen?.[0]?.iznos === 3000 && x.j.podaci.vorauszahlungen[0].racunBroj === "", JSON.stringify(x.j?.podaci?.vorauszahlungen));
  x = await hp("/api/obracun/projekt/p2/prilog?list=av1&vrsta=akonto&naziv=A-Konto", PDF, PRO);
  provjeri("A-Konto PDF bez broja računa iz Konplasta → 409", x.s === 409, x.s);
  sAvansom.vorauszahlungen[0].racunBroj = "9/1/3";
  x = await h("PUT", "/api/obracun/projekt/p2", { podaci: sAvansom, verzija: 1 }, PRO);
  provjeri("upisan broj avansnog računa 9/1/3", x.s === 200 && x.j.podaci.vorauszahlungen[0].racunBroj === "9/1/3", x.s);
  x = await hp("/api/obracun/projekt/p2/prilog?list=av1&vrsta=akonto&naziv=A-Konto%20Rechnung%209-1-3.pdf", PDF, PRO);
  provjeri("A-Konto PDF spremljen uz avans", x.s === 200 && x.j.prilozi.some((p) => p.vrsta === "akonto" && p.listId === "av1"), JSON.stringify(x.j));
  x = await h("GET", "/api/most/obracun/racun?sifra=RN%20170-901&broj=9%2F1%2F3", undefined, MOST);
  provjeri("most: avansni račun 9/1/3 → podaci avansa, ugovorena vrijednost (10 × 1000 − 3 %), A-Konto PDF", x.s === 200 && x.j.nadjeno && x.j.vorauszahlung?.iznos === 3000 && x.j.gesamtauftrag === 9700 && x.j.auftragsNr === "4500123" && x.j.prilozi.map((p) => p.vrsta).join() === "akonto", JSON.stringify(x.j).slice(0, 300));
  x = await h("PUT", "/api/obracun/projekt/p2", { podaci: { ...sAvansom, ugovorenaVrijednost: "12500.5" }, verzija: 2 }, PRO);
  provjeri("ručni iznos ugovora spremljen", x.s === 200 && x.j.podaci.ugovorenaVrijednost === 12500.5, JSON.stringify(x.j?.podaci?.ugovorenaVrijednost));
  x = await h("GET", "/api/most/obracun/racun?sifra=RN%20170-901&broj=9%2F1%2F3", undefined, MOST);
  provjeri("most: ugovorena vrijednost = ručni iznos ugovora", x.j?.gesamtauftrag === 12500.5, JSON.stringify(x.j?.gesamtauftrag));
  x = await h("PUT", "/api/obracun/projekt/p2", { podaci: { ...sAvansom, ugovorenaVrijednost: 12500.5, vorauszahlungen: [] }, verzija: 3 }, PRO);
  provjeri("obrisan avans → nestaje i njegov A-Konto PDF", x.s === 200 && !x.j.prilozi.some((p) => p.vrsta === "akonto"), JSON.stringify(x.j?.prilozi));

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})();
