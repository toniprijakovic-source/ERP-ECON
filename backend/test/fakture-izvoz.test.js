// Test: Financije → Fakture-IZVOZ (fakture-izvoz.js + obracun.js). Pristup po kartici, fakturiranje lista samo kroz "samo fakturiranje",
// kumulativ za XRechnung iz ERP obračuna (provjeren pravilom mosta most/lib/kumulativ.js), Rechnung (spremanje, zamjena, zadatak mosta),
// skenovi otpremnica i XRechnung zadatak. Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3131); podaci izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { pathToFileURL } = require("url");
const OB = require("../obracun");
const IZ = require("../fakture-izvoz");
const PORT = Number(process.env.TEST_PORT_IZ || 3131);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const baca = (fn) => { try { fn(); return null; } catch (e) { return e; } };

// Ugovor 10 × 1000 = 10.000, avans 30 % = 3.000 (A-Konto 9/1/3), list I fakturiran 1/1/8 (4.000), list II potvrđen (kumulativno 8.000).
const snimka = (kol, prethodno) => ({ grupe: [{ id: "g1", naziv: "Hauptauftrag", vrsta: "ugovor", zbroj: kol * 1000, linije: [{ tip: "stavka", stavkaId: "s1", prvi: true, pozicija: "1.", opis: "Balkon", jm: "Stk", cijena: 1000, kolicina: kol, posto: 100, iznos: kol * 1000 }] }], ukupno: kol * 1000, prethodno, iznos: kol * 1000 - prethodno });
const obracun = () => ({
  zaglavlje: [{ oznaka: "BV:", tekst: "Musterstraße 1" }],
  auftraggeber: "Kupac GmbH",
  grupe: [{ id: "g1", naziv: "Hauptauftrag", vrsta: "ugovor", auftragNr: "4500-1", stavke: [{ id: "s1", tip: "stavka", pozicija: "1.", opis: "Balkon", jm: "Stk", cijena: 1000, kolicina: 10 }] }],
  vorauszahlungen: [{ id: "av1", rb: 1, datum: "2026-07-10", opis: "Vorauszahlung", osnovica: 10000, postotak: 30, iznos: 3000, racunBroj: "9/1/3" }],
  listovi: [
    { id: "l1", rb: 1, datum: "2026-09-04", status: "fakturirano", potvrdio: "Hr. Muster", datumPotvrde: "2026-09-05", racunBroj: "1/1/8", racunDatum: "2026-09-10", racunIznos: 4000, snimka: snimka(4, 0), redovi: { s1: [{ kolicina: 4, posto: 100 }] } },
    { id: "l2", rb: 2, datum: "2026-12-09", status: "potvrdjeno", potvrdio: "Hr. Muster", datumPotvrde: "2026-12-11", redovi: { s1: [{ kolicina: 8, posto: 100 }] } },
  ],
});
const fakturiran = (o, broj = "2/1/8") => ({ ...o, listovi: o.listovi.map((l) => (l.id === "l2" ? { ...l, status: "fakturirano", racunBroj: broj, racunDatum: "2026-12-14", racunIznos: 4000, snimka: snimka(8, 4000) } : l)) });

(async () => {
  console.log("— Samo fakturiranje lista (obracun.js)");
  const stari = OB.ocistiObracun(obracun());
  provjeri("fakturiranje potvrđenog lista prolazi", baca(() => OB.samoFakturiranjeLista(stari, OB.ocistiObracun(fakturiran(obracun())), "l2")) === null);
  const izmijenjen = fakturiran(obracun()); izmijenjen.grupe[0].stavke[0].cijena = 2000;
  provjeri("promjena cijene uz fakturiranje → 409", baca(() => OB.samoFakturiranjeLista(stari, OB.ocistiObracun(izmijenjen), "l2"))?.httpStatus === 409);
  const nepotvrden = obracun(); nepotvrden.listovi[1].status = "nacrt";
  provjeri("nepotvrđeni list se ne fakturira → 400", baca(() => OB.samoFakturiranjeLista(OB.ocistiObracun(nepotvrden), OB.ocistiObracun(fakturiran(nepotvrden)), "l2"))?.httpStatus === 400);

  console.log("\n— Kumulativ za XRechnung iz ERP obračuna (pravilo mosta)");
  const cfg = OB.kumulativZaMost(OB.ocistiObracun(fakturiran(obracun())), "2/1/8");
  provjeri("avans + list I: kupac je platio 4.000 − 1.200 avansa = 2.800, kumulativ 4.000",
    cfg && cfg.gesamtauftrag === 10000 && cfg.vorauszahlung === 3000 && cfg.racuni.length === 2 && cfg.racuni[0].vrsta === "aconto" && cfg.racuni[0].iznos === 3000 && cfg.racuni[1].iznos === 2800 && cfg.racuni[1].kumulativ === 4000, JSON.stringify(cfg));
  const K = await import(pathToFileURL(path.join(__dirname, "..", "..", "most", "lib", "kumulativ.js")).href);
  let k = null; try { k = K.izracunaj(cfg, 4000); } catch (e) { k = { greska: e.message }; }
  provjeri("most (kumulativ.js) prihvaća ERP kumulativ: list II za platiti 2.800 (4.000 − 1.200)", k?.zaPlatiti === 2800 && !k.greska, JSON.stringify(k));
  let ks = null; try { ks = K.izracunaj(cfg, 4000, { schluss: true }); } catch (e) { ks = { greska: e.message }; }
  provjeri("Schlussrechnung: odbija sav preostali avans (3.000 − 1.200 = 1.800)", ks?.zaPlatiti === 2200 && !ks.greska, JSON.stringify(ks));
  provjeri("račun koji nije fakturirani list → null", OB.kumulativZaMost(stari, "7/1/8") === null);

  console.log("\n— Podaci Rechnunga i oznake dokumenata");
  provjeri("broj dokumenta → naziv skena", IZ.oznakaDokumenta("OTP-30-11-2/26") === "OTP-30-11-2-26" && IZ.oznakaDokumenta(" cmr-30-11-1/26 ") === "CMR-30-11-1-26");
  const pod = IZ.ocistiPodatke({ dokumenti: [{ vrsta: "OTP", broj: "OTP-30-11-2/26" }, { vrsta: "x", broj: "nije dokument" }], porez: "zlo", zlo: 1, schluss: 1 });
  provjeri("podaci: samo valjani dokumenti, poznat porez, bez nepoznatih polja", pod.dokumenti.length === 1 && pod.dokumenti[0].oznaka === "OTP-30-11-2-26" && pod.porez === "lieferung" && !("zlo" in pod) && pod.schluss === true, JSON.stringify(pod));

  const seed = {
    zaposlenici: [zap("knj", "Knjigovodstvo", "poz-knj"), zap("ogr", "Samo citanje", "poz-ogr"), zap("otp", "Otpremnice", "poz-otp")],
    pozicijeZaposlenika: [
      { id: "poz-knj", naziv: "Knjigovodstvo", moduli: ["fakturiranje"] },
      { id: "poz-ogr", naziv: "Financije pregled", moduli: ["fakturiranje"], karticeDozvole: { fakturiranje: { izvoz: { pristup: true, izmjene: false } } } },
      { id: "poz-otp", naziv: "Otprema", moduli: ["otpremnice"] },
    ],
    projekti: [{ id: "p1", sifra: "RN 170-900", naziv: "Test", status: "U izradi" }, { id: "p2", sifra: "RN 170-901", naziv: "Test 2", status: "U izradi" }],
    __obracuni: { p1: OB.ocistiObracun(obracun()) },
    __izlazniRacuni: [{ id: "ir1", izvor_kljuc: "2026/IFZ/000002", sazetak: "a", vrsta: "racun", datum: new Date().toISOString().slice(0, 10), broj: "2/1/8", kupac_oib: "", podaci: { vrsta: "racun", broj: "2/1/8", datum: new Date().toISOString().slice(0, 10), iznosi: { neto: 4000 }, napomene: ["RN 170-900"], kupac: { naziv: "Kupac GmbH" }, stavke: [{ naziv: "Balkon nach Abrechnungsblatt", kolicina: 1, jm: "Kpl", iznos: 4000 }] } }],
  };
  const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-iz-"));
  const seedPutanja = path.join(mapa, "seed.json");
  fs.writeFileSync(seedPutanja, JSON.stringify(seed));
  const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: "test-most-token-0123456789abcdef", SEED_FILE: seedPutanja }, cwd: mapa });
  const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* ostaje */ } process.exit(kod); }); p.kill(); };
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
  const hb = async (metoda, ruta, bajtovi, zaglavlja = {}) => {
    const res = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { "Content-Type": "application/octet-stream", ...zaglavlja }, body: bajtovi });
    let j = null; try { j = await res.json(); } catch {}
    return { s: res.status, j };
  };
  const bajtovi = async (ruta, zaglavlja) => { const res = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { headers: zaglavlja }); return { s: res.status, b: Buffer.from(await res.arrayBuffer()) }; };

  await new Promise((res) => setTimeout(res, 1500));
  const prijava = async (id, ip) => { const x = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${x.j?.token}` }; };
  const KNJ = await prijava("knj", "198.51.100.201"), OGR = await prijava("ogr", "198.51.100.202"), OTP = await prijava("otp", "198.51.100.203");
  const MOST = { "X-Most-Token": "test-most-token-0123456789abcdef" };
  const PDF = Buffer.from("%PDF-1.4\n% test Rechnung\n");

  console.log("\n— Pristup i pregled");
  let x = await h("GET", "/api/izvoz/pregled");
  provjeri("bez prijave → 401", x.s === 401, x.s);
  x = await h("GET", "/api/izvoz/pregled", undefined, OTP);
  provjeri("pozicija bez Financija → 403", x.s === 403, x.s);
  x = await h("GET", "/api/izvoz/pregled", undefined, KNJ);
  const ob1 = x.j?.obracuni?.find((o) => o.projektId === "p1");
  provjeri("knjigovodstvo vidi obračune i račun 2/1/8 iz Konplasta s RN-om", x.s === 200 && ob1?.verzija === 1 && x.j.konplast.some((r) => r.broj === "2/1/8" && r.rn.includes("170-900") && r.neto === 4000), JSON.stringify(x.j).slice(0, 300));
  x = await h("GET", "/api/izvoz/pregled", undefined, OGR);
  provjeri("pozicija s karticom bez izmjena čita", x.s === 200, x.s);

  console.log("\n— Rechnung iz obračunskog lista");
  const tijelo = (dodatno = {}) => ({ projektId: "p1", vrsta: "obracun", izvorId: "l2", konplast: { broj: "2/1/8", datum: "2026-12-14", iznos: 4000 }, pdf: PDF.toString("base64"), aufmass: PDF.toString("base64"), abrechnung: PDF.toString("base64"),
    podaci: { dokumenti: [{ vrsta: "CMR", broj: "CMR-30-11-1/26" }, { vrsta: "OTP", broj: "OTP-30-11-2/26" }], zahlungsziel: "2026-12-28", erstellt: "TK/08:42", schluss: false, listRb: 2 }, obracun: { podaci: fakturiran(obracun()), verzija: 1 }, ...dodatno });
  x = await h("POST", "/api/izvoz/rechnung", tijelo(), OGR);
  provjeri("bez prava izmjena → 403", x.s === 403, x.s);
  x = await h("POST", "/api/izvoz/rechnung", tijelo({ konplast: { broj: "2-1-8", datum: "2026-12-14", iznos: 4000 } }), KNJ);
  provjeri("broj računa nije u obliku Konplasta → 400", x.s === 400, x.s);
  x = await h("POST", "/api/izvoz/rechnung", tijelo({ pdf: Buffer.from("nije pdf").toString("base64") }), KNJ);
  provjeri("PDF nije PDF → 400", x.s === 400, x.s);
  x = await h("POST", "/api/izvoz/rechnung", tijelo({ obracun: { podaci: fakturiran(obracun()), verzija: 7 } }), KNJ);
  provjeri("zastarjela verzija obračuna → 409", x.s === 409, x.s);
  const sPromjenom = fakturiran(obracun()); sPromjenom.zaglavlje[0].tekst = "Druga adresa";
  x = await h("POST", "/api/izvoz/rechnung", tijelo({ obracun: { podaci: sPromjenom, verzija: 1 } }), KNJ);
  provjeri("zahtjev koji mijenja i drugo osim fakturiranja → 409", x.s === 409 && /promijenjen/.test(x.j?.error), JSON.stringify(x.j));
  x = await h("POST", "/api/izvoz/rechnung", tijelo(), KNJ);
  const izvozId = x.j?.id;
  provjeri("Rechnung spremljen, list fakturiran", x.s === 200 && !!izvozId, JSON.stringify(x.j));
  x = await h("GET", "/api/izvoz/pregled", undefined, KNJ);
  const l2 = x.j?.obracuni?.find((o) => o.projektId === "p1")?.podaci?.listovi?.find((l) => l.id === "l2");
  const zad = x.j?.zadaci?.find((z) => z.vrsta === "izvoz-rechnung");
  provjeri("pregled: list II fakturiran 2/1/8, zamrznuti Aufmaß/Abrechnung, zapis Rechnunga, zadatak mosta",
    l2?.status === "fakturirano" && l2.racunBroj === "2/1/8" && x.j.prilozi.filter((pr) => pr.listId === "l2").map((pr) => pr.vrsta).sort().join() === "abrechnung,aufmass"
    && x.j.racuni[0]?.broj === "2/1/8" && x.j.racuni[0].podaci.dokumenti.length === 2 && x.j.racuni[0].velicina === PDF.length && zad?.izvozId === izvozId, JSON.stringify({ l2, racuni: x.j?.racuni, zad }).slice(0, 400));
  x = await h("POST", "/api/izvoz/rechnung", tijelo(), KNJ);
  provjeri("isti broj bez potvrde zamjene → 409", x.s === 409, x.s);
  x = await h("POST", "/api/izvoz/rechnung", tijelo({ izvorId: "l1", konplast: { broj: "2/1/8", datum: "2026-12-14", iznos: 4000 }, zamijeni: true }), KNJ);
  provjeri("isti broj na drugom listu → 409", x.s === 409, x.s);

  console.log("\n— Most");
  x = await h("GET", "/api/most/zadaci", undefined, MOST);
  const mz = x.j?.zadaci?.find((z) => z.vrsta === "izvoz-rechnung");
  provjeri("most dobiva zadatak s Rechnungom i dokumentima za skenove", mz?.izvozId === izvozId && mz.racunBroj === "2/1/8" && mz.dokumenti.map((d) => d.oznaka).join() === "CMR-30-11-1-26,OTP-30-11-2-26" && mz.sifra === "RN 170-900", JSON.stringify(mz));
  let b = await bajtovi(`/api/most/izvoz/racun/${izvozId}/pdf`, MOST);
  provjeri("most preuzima PDF str. 1–2", b.s === 200 && b.b.equals(PDF), b.s);
  b = await bajtovi(`/api/most/izvoz/racun/${izvozId}/pdf`, {});
  provjeri("PDF bez tokena mosta → odbijen", b.s === 401 || b.s === 403, b.s);
  x = await h("GET", "/api/most/izvoz/racun?sifra=RN%20170-900&broj=2%2F1%2F8", undefined, MOST);
  provjeri("most: račun 2/1/8 je iz Fakture-IZVOZ", x.j?.nadjeno && x.j.id === izvozId && x.j.dokumenti.length === 2, JSON.stringify(x.j));
  x = await h("GET", "/api/most/izvoz/racun?sifra=RN%20170-901&broj=2%2F1%2F8", undefined, MOST);
  provjeri("most: drugi projekt → nije nađeno", x.j?.nadjeno === false, JSON.stringify(x.j));
  x = await h("GET", "/api/most/obracun/racun?sifra=RN%20170-900&broj=2%2F1%2F8", undefined, MOST);
  provjeri("most: obračun daje kumulativ iz ERP-a (avans 9/1/3 + račun 1/1/8)", x.j?.kumulativ?.racuni?.map((r) => `${r.broj}:${r.iznos}`).join() === "9/1/3:3000,1/1/8:2800" && x.j.prilozi.length === 2, JSON.stringify(x.j));
  x = await h("GET", "/api/izvoz/pregled", undefined, KNJ);
  x = await h("POST", "/api/izvoz/xrechnung", { izvozId, eAdresa: "rechnung@example.com" }, KNJ);
  provjeri("XRechnung dok most obrađuje Rechnung istog projekta → 409", x.s === 409, x.s);
  x = await h("POST", `/api/most/zadaci/${mz.id}/rezultat`, { status: "Gotovo", poruke: ["Spremljeno"], datoteke: [{ naziv: "Econ_Račun_2-1-8_170-900_2026.pdf", putanja: "Z:\\x" }], nedostaje: ["OTP-30-11-2-26"] }, MOST);
  provjeri("most javlja rezultat (spremljeno, sken nedostaje)", x.s === 200, x.s);
  x = await h("GET", "/api/izvoz/pregled", undefined, KNJ);
  const gotov = x.j?.zadaci?.find((z) => z.id === mz.id);
  provjeri("pregled: rezultat mosta s popisom nedostajućih skenova", gotov?.status === "Gotovo" && gotov.rezultat?.nedostaje?.join() === "OTP-30-11-2-26", JSON.stringify(gotov));

  console.log("\n— XRechnung iz Rechnunga");
  x = await h("POST", "/api/izvoz/xrechnung", { izvozId, eAdresa: "nije-adresa" }, KNJ);
  provjeri("neispravna e-adresa → 400", x.s === 400, x.s);
  x = await h("POST", "/api/izvoz/xrechnung", { izvozId, eAdresa: "rechnung@example.com", referenca: "4500-1" }, KNJ);
  provjeri("XRechnung zadatak za 2/1/8", x.s === 200 && !!x.j.zadatakId, JSON.stringify(x.j));
  x = await h("GET", "/api/most/zadaci", undefined, MOST);
  const xz = x.j?.zadaci?.find((z) => z.vrsta === "xrechnung");
  provjeri("most: xrechnung s brojem računa, e-adresom i vezom na Rechnung", xz?.racunBroj === "2/1/8" && xz.eAdresa === "rechnung@example.com" && xz.izvozId === izvozId && xz.schluss === false, JSON.stringify(xz));
  x = await h("GET", "/api/xrechnung/zadaci", undefined, KNJ);
  provjeri("kartica XRechnung ne prikazuje zadatke Fakture-IZVOZ", x.s === 403 || (x.j?.zadaci || []).every((z) => !z.vrsta.startsWith("izvoz-")), JSON.stringify(x.j).slice(0, 200));
  await h("POST", `/api/most/zadaci/${xz.id}/rezultat`, { status: "Valjano" }, MOST);

  console.log("\n— Ponovna izrada (zamjena)");
  x = await h("POST", "/api/izvoz/rechnung", tijelo({ zamijeni: true, obracun: undefined }), KNJ);
  provjeri("ponovna izrada za već fakturirani list istog broja → novi zapis, stari zamijenjen", x.s === 200 && x.j.id !== izvozId, JSON.stringify(x.j));
  x = await h("GET", "/api/izvoz/pregled", undefined, KNJ);
  provjeri("samo jedan Rechnung za 2/1/8", x.j?.racuni?.filter((r) => r.broj === "2/1/8").length === 1, JSON.stringify(x.j?.racuni));
  const novi = x.j.racuni[0];
  const mz2 = (await h("GET", "/api/most/zadaci", undefined, MOST)).j?.zadaci?.find((z) => z.vrsta === "izvoz-rechnung");
  if (mz2) await h("POST", `/api/most/zadaci/${mz2.id}/rezultat`, { status: "Gotovo" }, MOST);

  console.log("\n— Skenovi");
  x = await hb("PUT", "/api/izvoz/sken?projekt=p1&broj=OTP-30-11-2%2F26", PDF, KNJ);
  const skenId = x.j?.id;
  provjeri("sken otpremnice spremljen za most", x.s === 200 && x.j.oznaka === "OTP-30-11-2-26", JSON.stringify(x.j));
  x = await hb("PUT", "/api/izvoz/sken?projekt=p1&broj=RN%20170-900", PDF, KNJ);
  provjeri("broj koji nije OTP/CMR → 400", x.s === 400, x.s);
  x = await hb("PUT", "/api/izvoz/sken?projekt=p1&broj=CMR-30-11-1%2F26", Buffer.from("nije slika"), KNJ);
  provjeri("datoteka koja nije PDF/JPG/PNG → 400", x.s === 400, x.s);
  x = await hb("PUT", "/api/izvoz/sken?projekt=p1&broj=CMR-30-11-1%2F26", PDF, OGR);
  provjeri("bez prava izmjena → 403", x.s === 403, x.s);
  x = await h("GET", "/api/most/zadaci", undefined, MOST);
  const sz = x.j?.zadaci?.find((z) => z.vrsta === "izvoz-sken");
  provjeri("most dobiva zadatak spremanja skena (oznaka, nastavak)", sz?.skenId === skenId && sz.oznaka === "OTP-30-11-2-26" && sz.nastavak === "pdf", JSON.stringify(sz));
  b = await bajtovi(`/api/most/izvoz/sken/${skenId}`, MOST);
  provjeri("most preuzima sken", b.s === 200 && b.b.equals(PDF), b.s);
  await h("DELETE", `/api/most/izvoz/sken/${skenId}`, undefined, MOST);
  b = await bajtovi(`/api/most/izvoz/sken/${skenId}`, MOST);
  provjeri("nakon spremanja na Z: sken se briše iz baze", b.s === 404, b.s);
  x = await h("POST", "/api/izvoz/skenovi", { projektId: "p1" }, OGR);
  provjeri("popis skenova smije i pozicija bez izmjena (samo čitanje)", x.s === 200 && !!x.j.zadatakId, JSON.stringify(x.j));

  console.log("\n— Rechnung iz podloge (F2)");
  x = await h("POST", "/api/izvoz/rechnung", { projektId: "p2", vrsta: "podloga", izvorId: "pod-1", konplast: { broj: "5/1/8", datum: "2026-12-14", iznos: 1234.5 }, pdf: PDF.toString("base64"), podaci: { dokumenti: [{ vrsta: "OTP", broj: "OTP-01-12-1/26" }], podlogaBroj: "POD-2026-001" } }, KNJ);
  provjeri("Rechnung iz podloge spremljen (bez obračuna)", x.s === 200, JSON.stringify(x.j));
  x = await h("GET", `/api/izvoz/racun/${novi.id}/pdf`, undefined, KNJ);
  provjeri("pregled PDF-a str. 1–2 u ERP-u", x.s === 200, x.s);

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})();
