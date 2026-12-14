// API test: izmjena izdane otpremnice dok nije fakturirana i zabrana otpreme preko naručenog (otpremnice-izmjene.js).
// PRAVI server.js s lažnim pg-om u memoriji (port 3111); svi podaci su izmišljeni.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const PORT = Number(process.env.TEST_PORT_OTPI || 3111);
const bcrypt = require("bcryptjs");
const { provjeriIzmjeneOtpremnica, otpremljenoPoStavci } = require("../otpremnice-izmjene");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const st = (id, narudzbaStavkaId, kolicina, extra = {}) => ({ id, narudzbaStavkaId, naziv: `Poz ${narudzbaStavkaId}`, jm: "kom", kolicina, ...extra });
const seed = {
  zaposlenici: [{ id: "w1", ime: "Ivo", prezime: "Otpremnik", status: "Aktivan", pozicijaId: "poz-otp", lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" }],
  pozicijeZaposlenika: [{ id: "poz-otp", naziv: "Otpremnik", moduli: ["otpremnice"] }],
  projekti: [{ id: "p2", sifra: "RN 99-02", koristiNormativ: false }],
  narudzbe: [{ id: "n1", broj: "NK-1", projektId: "p2", stavke: [{ id: "a", naziv: "Poz a", kolicina: 3 }, { id: "b", naziv: "Poz b", kolicina: 2 }, { id: "c", naziv: "Poz c", kolicina: 1 }] }],
  otpremnice: [
    { id: "o1", broj: "OTP-01-12-1/26", datum: "2026-12-01", projektId: "p2", narudzbaId: "n1", stavke: [st("x1", "a", 2)] },
    { id: "o2", broj: "OTP-02-12-1/26", datum: "2026-12-02", projektId: "p2", narudzbaId: "n1", stavke: [st("x2", "b", 2)] },          // u podlozi
    { id: "o3", broj: "OTP-03-12-1/26", datum: "2026-12-03", projektId: "p2", narudzbaId: "n1", stavke: [st("x3", "c", 3)] },          // stari višak c: 3 od 1
    { id: "o4", broj: "OTP-04-12-1/26", datum: "2026-12-04", projektId: "p2", narudzbaId: "n1", fakturiranoRucno: true, stavke: [st("x4", "a", 0.5)] },
  ],
  podlogeZaFakturu: [{ id: "pod1", broj: "PZF-1", otpremniceIds: ["o2"] }],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-otpi-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: "", SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); p.kill(); };
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : JSON.stringify(tijelo) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    return { s: r.status, j };
  } catch { return { s: "PREKID", j: null }; }
};
let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + (typeof detalj === "string" ? detalj : JSON.stringify(detalj)) : ""}`); };
const baca = (fn) => { try { fn(); return ""; } catch (e) { return e.httpStatus === 409 ? e.message : `NEOČEKIVANO: ${e.message}`; } };

(async () => {
  console.log("\n— Čista logika");
  const t = seed.otpremnice, pod = seed.podlogeZaFakturu, nar = seed.narudzbe;
  const izmjena = (o, extra = {}) => ({ ...JSON.parse(JSON.stringify(o)), ...extra });
  provjeri("zbroj po stavci narudžbe (bez kooperantskih)", otpremljenoPoStavci([...t, { id: "k", vrsta: "kooperant", stavke: [st("k1", "a", 9)] }]).get("a") === 2.5);
  provjeri("nefakturirana: povećanje do naručenog prolazi", baca(() => provjeriIzmjeneOtpremnica({ upsert: [izmjena(t[0], { stavke: [st("x1", "a", 2.5)] })], trenutno: t, podloge: pod, narudzbe: nar })) === "");
  provjeri("preko naručenog → odbijeno", /naručeno 3, na otpremnicama bi bilo 3\.5/.test(baca(() => provjeriIzmjeneOtpremnica({ upsert: [izmjena(t[0], { stavke: [st("x1", "a", 3)] })], trenutno: t, podloge: pod, narudzbe: nar }))));
  provjeri("u podlozi: promjena količine → odbijeno", /OTP-02-12-1\/26 je već fakturirana \(podloga PZF-1\)/.test(baca(() => provjeriIzmjeneOtpremnica({ upsert: [izmjena(t[1], { stavke: [st("x2", "b", 1)] })], trenutno: t, podloge: pod, narudzbe: nar }))));
  provjeri("u podlozi: samo težina → prolazi", baca(() => provjeriIzmjeneOtpremnica({ upsert: [izmjena(t[1], { stavke: [st("x2", "b", 2, { masaKg: 12 })] })], trenutno: t, podloge: pod, narudzbe: nar })) === "");
  provjeri("ručno fakturirana: izmjena stavki → odbijeno", /označeno „Već fakturirano”/.test(baca(() => provjeriIzmjeneOtpremnica({ upsert: [izmjena(t[3], { stavke: [] })], trenutno: t, podloge: pod, narudzbe: nar }))));
  provjeri("oznaka fakturiranja se smije mijenjati", baca(() => provjeriIzmjeneOtpremnica({ upsert: [izmjena(t[3], { fakturiranoRucno: false })], trenutno: t, podloge: pod, narudzbe: nar })) === "");
  provjeri("stari višak smije ostati i smanjiti se", baca(() => provjeriIzmjeneOtpremnica({ upsert: [izmjena(t[2], { napomena: "x" })], trenutno: t, podloge: pod, narudzbe: nar })) === "" && baca(() => provjeriIzmjeneOtpremnica({ upsert: [izmjena(t[2], { stavke: [st("x3", "c", 2)] })], trenutno: t, podloge: pod, narudzbe: nar })) === "");
  provjeri("stari višak ne smije rasti", /naručeno 1, na otpremnicama bi bilo 4/.test(baca(() => provjeriIzmjeneOtpremnica({ upsert: [izmjena(t[2], { stavke: [st("x3", "c", 4)] })], trenutno: t, podloge: pod, narudzbe: nar }))));
  provjeri("nova otpremnica za potpuno otpremljenu stavku → odbijeno", /Poz b .*naručeno 2, na otpremnicama bi bilo 3/.test(baca(() => provjeriIzmjeneOtpremnica({ upsert: [{ id: "nova", broj: "OTP-05-12-1/26", projektId: "p2", stavke: [st("n1", "b", 1)] }], trenutno: t, podloge: pod, narudzbe: nar }))));
  provjeri("slobodna stavka (bez narudžbe) se ne provjerava", baca(() => provjeriIzmjeneOtpremnica({ upsert: [{ id: "nova", broj: "OTP-05-12-1/26", projektId: "p2", stavke: [{ id: "s", slobodna: true, naziv: "Ostatak", jm: "kom", kolicina: 50 }] }], trenutno: t, podloge: pod, narudzbe: nar })) === "");
  provjeri("brisanje oslobađa količinu", baca(() => provjeriIzmjeneOtpremnica({ upsert: [izmjena(t[0], { stavke: [st("x1", "a", 3)] })], trenutno: t, obrisaniIds: new Set(["o4"]), podloge: pod, narudzbe: nar })) === "");

  console.log("\n— PUT /api/otpremnice/patch");
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = await h("POST", "/api/auth/login", { zaposlenikId: "w1", lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": "198.51.100.141" });
  const A = { Authorization: `Bearer ${prijava.j?.token}` };
  const r1 = await h("PUT", "/api/otpremnice/patch", { upsert: [izmjena(t[0], { mjesto: "Prelog", stavke: [st("x1", "a", 2), st("x9", "c", 0)].filter((s) => s.kolicina > 0).concat([]) })] }, A);
  provjeri("izmjena nefakturirane otpremnice → 200", r1.s === 200, r1);
  const r2 = await h("PUT", "/api/otpremnice/patch", { upsert: [izmjena(t[0], { stavke: [st("x1", "a", 3)] })] }, A);
  provjeri("preko naručenog → 409 s porukom", r2.s === 409 && /Ne može se otpremiti više od naručenog/.test(r2.j?.error || ""), r2);
  const r3 = await h("PUT", "/api/otpremnice/patch", { upsert: [izmjena(t[1], { stavke: [st("x2", "b", 1)] })] }, A);
  provjeri("fakturirana (u podlozi) → 409", r3.s === 409 && /već fakturirana/.test(r3.j?.error || ""), r3);
  const r4 = await h("PUT", "/api/otpremnice/patch", { upsert: [izmjena(t[1], { stavke: [st("x2", "b", 2, { masaKg: 7 })] })] }, A);
  provjeri("fakturirana: dopis težine → 200", r4.s === 200, r4);
  const r5 = await h("PUT", "/api/otpremnice/patch", { upsert: [{ id: "o-nova", broj: "OTP-05-12-1/26", datum: "2026-12-05", projektId: "p2", narudzbaId: "n1", stavke: [st("y1", "b", 1)] }] }, A);
  provjeri("nova otpremnica za već otpremljenu stavku → 409", r5.s === 409, r5);
  const r6 = await h("PUT", "/api/otpremnice/patch", { upsert: [{ id: "o-nova", broj: "OTP-05-12-1/26", datum: "2026-12-05", projektId: "p2", narudzbaId: "n1", stavke: [st("y1", "a", 0.5)] }] }, A);
  provjeri("nova otpremnica za ostatak → 200", r6.s === 200, r6);
  const sada = (await h("GET", "/api/data/otpremnice", undefined, A)).j;
  const lista = Array.isArray(sada) ? sada : sada?.value || [];
  provjeri("u bazi: a ukupno 3 (2 + 0.5 + 0.5), o2 s težinom", otpremljenoPoStavci(lista).get("a") === 3 && lista.find((o) => o.id === "o2")?.stavke[0].masaKg === 7, lista.map((o) => o.id));

  console.log(`\n${ok} prošlo, ${lose} palo`);
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
