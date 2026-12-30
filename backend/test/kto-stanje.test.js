// Test: Kto stanje (kto-izracun.js, kto-stanje.js). Donos i stavke izvoda od 1.1.2027., rate ulaznog računa, plaće iz knjige ulaznih,
// prijedlozi ponavljajućih stavki, provjera ručne stavke plana; API: pristup (popis Banke + šifra), plan, ispravci, povijest iz Excela
// i izvoda. Pokretanje: `npm test` u mapi backend. Svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const K = require("../kto-izracun");
const R = require("../racuni-izracun");
const PORT = Number(process.env.TEST_PORT_KTO || 3157);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });

let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };
const xl = (iso) => (Date.parse(`${iso}T00:00:00Z`) / 864e5) + 25569;

const izvod = (racun, broj, datum, pocetno, stavke) => {
  const zbroj = stavke.reduce((a, s) => a + s.iznos, 0);
  return { racun, podaci: { broj, iban: racun === "rba" ? "HR0000000000000000001" : "DE00000000000000000001", datumOd: datum, datumDo: datum, pocetno, zavrsno: Math.round((pocetno + zbroj) * 100) / 100, stavke: stavke.map((s) => ({ datum, ...s })) } };
};
const izvodi = [
  izvod("rba", "250", "2026-12-28", 1000, [{ iznos: -200, partner: "DOBAVLJAC PRVI DOO", opis: "Racun 11/1/1" }]),
  izvod("rba", "251", "2026-12-30", 800, [{ iznos: 500, partner: "KUPAC JEDAN", opis: "Uplata 7/1/15" }]),
  izvod("rba", "1", "2027-01-04", 1300, [{ iznos: -100, partner: "LIMAR DOO", opis: "15/1/1" }, { iznos: 250, partner: "KUPAC JEDAN", opis: "8/1/15" }]),
  izvod("db", "1", "2026-11-10", 5000, [{ iznos: -900, partner: "Leasing GmbH", opis: "Rate" }]),
  izvod("db", "2", "2026-12-10", 4100, [{ iznos: -900, partner: "Leasing GmbH", opis: "Rate" }]),
];

console.log("— Stanje računa");
const st = K.stanjeRacuna(izvodi.filter((x) => x.racun === "rba"), "2027-01-01");
provjeri("donos 1.1.2027 = početno prvog izvoda 2027 (1300)", st.donos.iznos === 1300 && st.donos.datum === "2027-01-01", JSON.stringify(st.donos));
provjeri("stavke samo od 1.1.2027 (2), zadnji izvod 4.1.", st.stavke.length === 2 && st.zadnji.datum === "2027-01-04" && st.zadnji.zavrsno === 1450, JSON.stringify(st));
const st0 = K.stanjeRacuna(izvodi.filter((x) => x.racun === "rba").slice(0, 2), "2027-01-01");
provjeri("prije prvog izvoda 2027: donos = završno zadnjeg izvoda (1300 na 30.12.)", st0.donos.iznos === 1300 && st0.donos.datum === "2026-12-30" && st0.stavke.length === 0, JSON.stringify(st0.donos));
const dbG = K.godinaIzIzvoda(izvodi.filter((x) => x.racun === "db"), 2026);
provjeri("povijest DB 2026 iz izvoda: donos 5000, 2 stavke", dbG.donos.iznos === 5000 && dbG.stavke.length === 2, JSON.stringify(dbG));

console.log("\n— Izvod preko granice godine i izvod bez početnog stanja");
{
  const preko = [{ racun: "db", podaci: { broj: "9", datumOd: "2025-12-29", datumDo: "2026-01-02", pocetno: 1000, zavrsno: 700, stavke: [{ datum: "2025-12-30", iznos: -200 }, { datum: "2026-01-02", iznos: -100 }] } }];
  const g26 = K.godinaIzIzvoda(preko, 2026), g25 = K.godinaIzIzvoda(preko, 2025);
  provjeri("2026: donos 800 (1000 − 200 iz 2025), 1 stavka; 2025: stavka −200", g26.donos.iznos === 800 && g26.stavke.length === 1 && g25.stavke.length === 1 && g25.stavke[0].iznos === -200, JSON.stringify([g26, g25]));
  const bez = [{ racun: "db", podaci: { broj: "1", datumDo: "2026-12-20", pocetno: 3000, zavrsno: 5000, stavke: [] } }, { racun: "db", podaci: { broj: "2", datumDo: "2027-01-10", pocetno: null, zavrsno: 4900, stavke: [{ datum: "2027-01-05", iznos: -100 }] } }];
  const sb = K.stanjeRacuna(bez, "2027-01-01");
  provjeri("izvod bez početnog: donos = završno − stavke (5000), označen izračunat", sb.donos.iznos === 5000 && sb.donos.izracunato === true, JSON.stringify(sb.donos));
  const sb2 = K.stanjeRacuna([bez[1]], "2027-01-01");
  provjeri("i bez prethodnog izvoda: donos = završno − stavke (5000)", sb2.donos.iznos === 5000, JSON.stringify(sb2.donos));
}
console.log("\n— Rate leasinga s prvom ratom prije izvoda; odobrenja kupaca");
{
  const rateRed = (d) => [xl(d), "", 0, 500, "", "Leasing d.o.o.", "L-77", xl("2026-07-01"), "01-05"];
  const kn = [[], [], [], ...["2026-07-15", "2026-08-15", "2026-09-15", "2026-10-15", "2026-11-15", "2026-12-15", "2027-01-15", "2027-02-15"].map(rateRed)];
  const isplate = ["2026-08-15", "2026-09-15", "2026-10-15", "2026-11-15"].map((d) => ({ racun: "rba", datum: d, iznos: -500, partner: "LEASING DOO", opis: "L-77" }));
  const uu = R.izracunUlaznih({ racuni: R.procitajKnjiguUlaznih(kn), isplate, danas: "2027-01-05", pocetakIzvoda: "2026-08-07" });
  uu.pocetakIzvoda = "2026-08-07";
  const pl = K.planUlaznih(uu);
  provjeri("izvod plaća rate 8.–11.; otvorene 12/2026, 1/2027, 2/2027 nisu staro; srpanj = staro", pl.filter((x) => !x.staro).map((x) => x.datum).join() === "2026-12-15,2027-01-15,2027-02-15" && pl.filter((x) => x.staro).length === 1 && pl.find((x) => x.staro).iznos === -500, JSON.stringify(pl));
  const pi = K.planIzlaznih({ racuni: [{ broj: "1/1/1", godina: "2026", datum: "2026-11-01", dospijece: "2026-11-15", kupac: "K", otvoreno: -300, storno: true }, { broj: "2/1/1", godina: "2026", datum: "2026-12-01", dospijece: "2027-01-15", kupac: "K", otvoreno: 1000 }] });
  provjeri("odobrenje −300 prebija se s otvorenim računom kupca (datum 15.1.), račun +1000", pi.length === 2 && pi[0].odobrenje === true && pi[0].iznos === -300 && pi[0].datum === "2027-01-15" && pi[1].iznos === 1000, JSON.stringify(pi));
  // stara rata (15.7.) plaćena kasno 20.8. ne smije "platiti" novu ratu 15.12.
  const kn2 = [[], [], [], ...["2026-07-15", "2026-12-15"].map(rateRed)];
  const uu2 = R.izracunUlaznih({ racuni: R.procitajKnjiguUlaznih(kn2), isplate: [{ racun: "rba", datum: "2026-08-20", iznos: -500, partner: "LEASING DOO", opis: "L-77" }], danas: "2027-01-05", pocetakIzvoda: "2026-08-07" });
  uu2.pocetakIzvoda = "2026-08-07";
  const pl2 = K.planUlaznih(uu2);
  provjeri("kasno plaćena stara rata: otvorena ostaje rata 15.12., ništa staro", pl2.length === 1 && pl2[0].datum === "2026-12-15" && !pl2[0].staro, JSON.stringify(pl2));
}

console.log("\n— Ulazni računi s ratama i plaće iz knjige");
const knjiga = [
  ["Račun:", "EUR"], ["kto RbA"], ["Datum"],
  [xl("2026-10-26"), "", 0, 1000, "", "Osiguranje d.d.", "OS-1", xl("2026-10-01"), "10-03"],
  [xl("2027-01-23"), "", 0, 500, "", "Osiguranje d.d.", "OS-1", xl("2026-10-01"), "10-03"],
  [xl("2027-02-23"), "", 0, 500, "", "Osiguranje d.d.", "OS-1", xl("2026-10-01"), "10-03"],
  [xl("2027-01-10"), "", 0, 100, "", "Limar d.o.o.", "15/1/1", xl("2026-12-10"), "170-1"],
  [xl("2026-11-15"), "", 0, 8000, "", "Plaća HR -10/2026-Skupno"],
  [xl("2026-11-15"), "", 0, 3000, "", "DOPRINOSI HR -10/2026"],
  ["", "", 0, 11500, "", "UKUPNO PLAĆA 10/2026"],
  [xl("2026-12-15"), "", 0, 9000, "", "Plaća HR -11/2026-Skupno"],
  [xl("2026-12-15"), "", 0, 3000, "", "Porezi i prirezi -11/2026"],
  [xl("2027-01-15"), "", 0, 9500, "", "Plaća HR -12/2026-Skupno"],
];
const ul = R.procitajKnjiguUlaznih(knjiga);
const os1 = ul.find((r) => r.broj === "OS-1");
provjeri("račun s 3 retka = 1 račun 2000 s 3 dijela", os1.iznos === 2000 && os1.dijelovi.length === 3, JSON.stringify(os1));
const u = R.izracunUlaznih({ racuni: ul, isplate: [{ racun: "rba", datum: "2026-11-02", iznos: -1000, partner: "OSIGURANJE DD", opis: "OS-1" }], danas: "2026-12-30" });
const pu = K.planUlaznih(u);
provjeri("plaćeno 1000 pokriva prvu ratu; plan = 2 rate po 500 (23.1., 23.2.) + Limar", pu.filter((x) => x.rnBr === "OS-1").map((x) => `${x.datum}:${x.iznos}`).join() === "2027-01-23:-500,2027-02-23:-500" && pu.some((x) => x.rnBr === "15/1/1"), JSON.stringify(pu));
const place = R.procitajPlaceKnjige(knjiga);
provjeri("plaće: 10/2026 = UKUPNO 11500 (15.11.), 11/2026 = zbroj 12000, 12/2026 = 9500 (15.1.)", place.map((p) => `${p.mjesec}:${p.iznos}:${p.datum}`).join() === "2026-10:11500:2026-11-15,2026-11:12000:2026-12-15,2026-12:9500:2027-01-15", JSON.stringify(place));
const pp = K.planPlaca(place, "2026-12-30");
provjeri("u planu samo plaća nakon zadnjeg izvoda (12/2026 na 15.1.)", pp.length === 1 && pp[0].datum === "2027-01-15" && pp[0].iznos === -9500, JSON.stringify(pp));

console.log("\n— Prijedlozi");
const stavkeRba = [];
["2026-08", "2026-09", "2026-10", "2026-11"].forEach((m) => {
  stavkeRba.push({ datum: `${m}-09`, iznos: -563.06, partner: "RAIFFEISEN LEASING D.O.O.", opis: "rata" });
  stavkeRba.push({ datum: `${m}-28`, iznos: -4000, partner: "DRŽAVNI PRORAČUN REPUBLIKE HRV", opis: "1201 PDV", ref: "HR681201-123" });
  stavkeRba.push({ datum: `${m}-14`, iznos: -3000, partner: "DRŽAVNI PRORAČUN REPUBLIKE HRV", opis: "Doprinos iz plaće", ref: "HR688168-123" });
  stavkeRba.push({ datum: `${m}-15`, iznos: -9000, partner: "", opis: "Plaće", vrsta: "placa" });
  stavkeRba.push({ datum: `${m}-20`, iznos: 30000, partner: "ECON D.O.O.", opis: "prijenos", vrsta: "prijenos" });
});
const pr = K.prijedlozi({ stavkePoRacunu: { rba: stavkeRba, db: [] }, place, ulazni: u, plan: [{ izvorKljuc: "rba|pdv" }], danas: "2026-12-30" });
const pk = (k) => pr.find((x) => x.kljuc === k);
provjeri("plaće iz knjige prve: prosjek 3 mjeseca, od 1.2.2027 (12/2026 je u knjizi)", pr[0].kljuc === "rba|place-knjiga" && pr[0].iznos === 11000 && pr[0].od === "2027-02-01" && pr[0].dan === 15, JSON.stringify(pr[0]));
provjeri("PDV po pozivu na broj 1201, već u planu", pk("rba|pdv")?.iznos === 4000 && pk("rba|pdv").vecUPlanu === true && pk("rba|pdv").dan === 28, JSON.stringify(pk("rba|pdv")));
provjeri("leasing kao ponavljajući odljev na 9.", pk("rba|p|RAIFFEISEN LEASING")?.iznos === 563.06 && pk("rba|p|RAIFFEISEN LEASING").kategorija === "leasing" && pk("rba|p|RAIFFEISEN LEASING").dan === 9, JSON.stringify(pr.map((x) => x.kljuc)));
provjeri("doprinosi iz plaće i isplate plaća (RBA) nisu prijedlog; prijenos jest (priljev)", !pr.some((x) => /prora|place$/i.test(x.kljuc) && x.kljuc !== "rba|place-knjiga") && pk("rba|prijenos|+")?.smjer === "priljev", JSON.stringify(pr.map((x) => x.kljuc)));

console.log("\n— Stavka plana");
const sp = K.provjeriStavkuPlana({ racun: "rba", opis: " HBOR rata ", iznos: "1234.56", smjer: "odljev", datum: "2027-01-31", ponavljanje: "mjesecno", doDatuma: "2027-12-31", kategorija: "kredit" });
provjeri("ispravna stavka", sp.opis === "HBOR rata" && sp.iznos === 1234.56 && sp.ponavljanje === "mjesecno", JSON.stringify(sp));
let bacio = false; try { K.provjeriStavkuPlana({ racun: "rba", opis: "x", iznos: 0, datum: "2027-01-01" }); } catch { bacio = true; }
provjeri("iznos 0 → greška", bacio);
bacio = false; try { K.provjeriStavkuPlana({ racun: "xx", opis: "x", iznos: 5, datum: "2027-01-01" }); } catch { bacio = true; }
provjeri("nepoznat račun → greška", bacio);

// ---------- API ----------
const seed = {
  zaposlenici: [zap("adm", "Admin", "poz-administrator"), zap("dir", "Direktor", "poz-direktor")],
  pozicijeZaposlenika: [{ id: "poz-administrator", naziv: "Glavni administrator", moduli: ["fakturiranje"] }, { id: "poz-direktor", naziv: "Direktor", moduli: ["fakturiranje"] }],
  __bankovniIzvodi: izvodi.map((x, i) => ({ id: `iz${i}`, racun: x.racun, oznaka: `${x.racun}:${i}`, datum: x.podaci.datumDo, izvor_kljuc: "", sazetak: "", podaci: x.podaci })),
  __knjige: [{ vrsta: "ulazni", godina: 2026, redovi: knjiga }],
  __ktoPovijest: [
    { racun: "rba", godina: 2026, rb: 1, podaci: { vrsta: "donos", datum: "2026-01-01", duguje: 900, potrazuje: 0, opis: "Donos 2025" } },
    { racun: "rba", godina: 2026, rb: 2, podaci: { vrsta: "stavka", datum: "2026-12-20", duguje: 0, potrazuje: 100, opis: "Dobavljač", rnBr: "5/1/1", rn: "10-01" } },
  ],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-kto-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: "test-most-token-0123456789abcdef", SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* ostaje */ } process.exit(kod); }); p.kill(); };
const dnevnik = [];
p.stdout.on("data", (x) => dnevnik.push(String(x)));
p.stderr.on("data", (x) => dnevnik.push(String(x)));
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : JSON.stringify(tijelo) });
    let j = null; try { j = await r.json(); } catch {}
    return { s: r.status, j };
  } catch (e) { return { s: "PREKID", j: null }; }
};

(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const ADM = await prijava("adm", "198.51.100.171"), DIR = await prijava("dir", "198.51.100.172");

  console.log("\n— API: pristup");
  let r = await h("GET", "/api/kto/stanje", undefined, DIR);
  provjeri("direktor (nije na popisu Banke) → 403", r.s === 403, r.s);
  r = await h("GET", "/api/kto/stanje", undefined, ADM);
  provjeri("bez šifre Banke → 423", r.s === 423 && r.j?.zakljucano === true, r.s);
  r = await h("POST", "/api/izvodi/sifra", { nova: "Probna-sifra-9" }, ADM);
  const B = { ...ADM, "X-Banka-Token": r.j?.token || "" };

  console.log("\n— API: stanje");
  r = await h("GET", "/api/kto/stanje", undefined, B);
  const rba = r.j?.racuni?.find((x) => x.kljuc === "rba"), db = r.j?.racuni?.find((x) => x.kljuc === "db");
  provjeri("RBA: donos 1300, 2 stavke 2027; DB: donos = završno 10.12. (3200)", r.s === 200 && rba?.donos?.iznos === 1300 && rba?.stavke?.length === 2 && db?.donos?.iznos === 3200 && db?.stavke?.length === 0, JSON.stringify({ s: r.s, rba: rba?.donos, db: db?.donos, e: r.j?.error }));
  provjeri("isplata Limaru 4.1. označena brojem računa 15/1/1 i RN", rba?.stavke?.find((s) => s.iznos === -100)?.rnBr === "15/1/1" && rba?.stavke?.find((s) => s.iznos === -100)?.rn === "170-1", JSON.stringify(rba?.stavke));
  const otv = r.j?.otvoreno || [];
  provjeri("otvoreno: 3 rate osiguranja (prva neplaćena), plaća 12/2026; Limar plaćen 4.1. nije u planu", otv.filter((x) => x.rnBr === "OS-1").length === 3 && otv.some((x) => x.vrsta === "placa" && x.datum === "2027-01-15") && !otv.some((x) => x.rnBr === "15/1/1"), JSON.stringify(otv));
  provjeri("kupci dospjelo kao Kupci – potraživanja (bez izlaznih: 0)", r.j?.kupciDospjelo?.iznos === 0 && r.j?.kupciDospjelo?.kupaca === 0, JSON.stringify(r.j?.kupciDospjelo));
  // izvodi zadnjih 400 dana (kao kartica Banka) — očekivano iz istih izmišljenih izvoda, da test ne ovisi o današnjem datumu
  const od400 = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  const ocek = (rc) => izvodi.filter((x) => x.racun === rc && x.podaci.datumDo >= od400).map((x) => x.podaci.datumDo).sort();
  const bRba = r.j?.banka?.rba?.izvodi || [], bDb = r.j?.banka?.db?.izvodi || [];
  provjeri("banka: stanja izvoda po računu redom (zadnjih 400 dana), bez stavki", JSON.stringify(bRba.map((x) => x.datumDo)) === JSON.stringify(ocek("rba")) && JSON.stringify(bDb.map((x) => x.datumDo)) === JSON.stringify(ocek("db")) && (!bRba.length || bRba[bRba.length - 1].zavrsno === 1450) && bRba.every((x) => !("stavke" in x)) && "most" in (r.j?.banka?.rba || {}), JSON.stringify(r.j?.banka));
  provjeri("povijest: RBA 2026 (2 retka)", JSON.stringify(r.j?.povijest) === '[{"racun":"rba","godina":2026,"redaka":2}]', JSON.stringify(r.j?.povijest));

  console.log("\n— API: plan i ispravci");
  r = await h("PUT", "/api/kto/plan", { racun: "rba", opis: "HBOR rata", iznos: 1234.56, datum: "2027-01-31", ponavljanje: "mjesecno", doDatuma: "2027-12-31", kategorija: "kredit" }, B);
  const id = r.j?.stavka?.id;
  provjeri("nova stavka plana", r.s === 200 && /^kp-/.test(id || ""), JSON.stringify(r.j));
  r = await h("PUT", "/api/kto/plan", { id, racun: "rba", opis: "HBOR rata", iznos: 1250, datum: "2027-01-31", ponavljanje: "mjesecno", kategorija: "kredit" }, B);
  r = await h("GET", "/api/kto/stanje", undefined, B);
  provjeri("izmijenjena stavka u stanju", r.j?.plan?.length === 1 && r.j.plan[0].iznos === 1250 && r.j.plan[0].id === id, JSON.stringify(r.j?.plan));
  r = await h("PUT", "/api/kto/plan", { racun: "rba", opis: "x", iznos: -5, datum: "2027-01-31" }, B);
  provjeri("negativan iznos → 400", r.s === 400, r.s);
  r = await h("PUT", "/api/kto/plan", { racun: "rba", opis: "x", iznos: 5, datum: "2027-01-31" }, ADM);
  provjeri("izmjena bez šifre → 423", r.s === 423, r.s);
  r = await h("PUT", "/api/kto/korekcija", { kljuc: "ul|OSIGURANJE|OS-1|2026-10-01|2027-01-23", datum: "2027-02-05", status: "sporno" }, B);
  provjeri("ispravak datuma i sporno", r.s === 200 && r.j?.korekcije?.["ul|OSIGURANJE|OS-1|2026-10-01|2027-01-23"]?.status === "sporno", JSON.stringify(r.j));
  r = await h("PUT", "/api/kto/korekcija", { kljuc: "ul|OSIGURANJE|OS-1|2026-10-01|2027-01-23", datum: "", status: "" }, B);
  provjeri("prazan ispravak briše", r.s === 200 && !Object.keys(r.j?.korekcije || {}).length, JSON.stringify(r.j));
  r = await h("PUT", "/api/kto/korekcija", { kljuc: "<script>", status: "sporno" }, B);
  provjeri("neispravan ključ → 400", r.s === 400, r.s);
  r = await h("DELETE", `/api/kto/plan/${id}`, undefined, B);
  r = await h("GET", "/api/kto/stanje", undefined, B);
  provjeri("stavka obrisana", r.j?.plan?.length === 0, JSON.stringify(r.j?.plan));

  console.log("\n— API: povijest");
  r = await h("GET", "/api/kto/povijest?racun=rba&godina=2026", undefined, B);
  provjeri("RBA 2026: 2 retka iz Excela + izvodi nakon 20.12. (28.12., 30.12.)", r.s === 200 && r.j?.redovi?.length === 4 && r.j.redovi[2].izvor === "izvod" && r.j.redovi[2].datum === "2026-12-28", JSON.stringify(r.j));
  r = await h("GET", "/api/kto/povijest?racun=db&godina=2026", undefined, B);
  provjeri("DB 2026 bez Excela: donos 5000 + 2 stavke iz izvoda", r.j?.redovi?.length === 3 && r.j.redovi[0].vrsta === "donos" && r.j.redovi[0].duguje === 5000, JSON.stringify(r.j));
  r = await h("GET", "/api/kto/povijest?racun=rba&godina=2021", undefined, B);
  provjeri("2021 u kunama", r.j?.valuta === "HRK", JSON.stringify(r.j));
  r = await h("GET", "/api/kto/povijest?racun=xx&godina=2026", undefined, B);
  provjeri("neispravan račun → 400", r.s === 400, r.s);

  console.log(`\n${ok} prošlo, ${lose} palo`);
  if (lose) console.log(dnevnik.join("").slice(-3000));
  pocisti(lose ? 1 : 0);
})();
