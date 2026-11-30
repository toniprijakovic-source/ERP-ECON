// API test: narudžbe kupaca i podloge za fakturu spremaju se ciljano (PUT /api/narudzbe/patch, /api/podlogeZaFakturu/patch).
// Preglednik otvoren odavno više ne briše tuđe narudžbe/podloge; zauzet broj podloge dobiva sljedeći slobodan; nova podloga ne smije
// obuhvatiti stavku otpremnice koja je već u drugoj podlozi (dvostruko fakturiranje); cijeli popis iz stare verzije aplikacije ne briše
// zapise koje nije vidio. Pokretanje: `npm test` u mapi backend. PRAVI server.js s lažnim pg-om (port 3105); izmišljeni podaci.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const PORT = Number(process.env.TEST_PORT_NARPOD || 3105);
const bcrypt = require("bcryptjs");
const hash = bcrypt.hashSync("Test-lozinka-1!", 4);
const zap = (id, prezime, pozicijaId) => ({ id, ime: "Test", prezime, status: "Aktivan", pozicijaId, lozinkaHash: hash, prijavaUAplikaciju: true, datumZaposlenja: "2020-03-15" });
const seed = {
  zaposlenici: [zap("w1", "Projekti", "poz-pro"), zap("w2", "Financije", "poz-fin"), zap("w3", "Skladiste", "poz-skl")],
  pozicijeZaposlenika: [
    { id: "poz-pro", naziv: "Projekti", moduli: ["projekti"] },
    { id: "poz-fin", naziv: "Financije", moduli: ["fakturiranje"] },
    { id: "poz-skl", naziv: "Skladište", moduli: ["skladiste"] },
  ],
  narudzbe: [{ id: "n1", projektId: "p1", broj: "4500001", stavke: [] }],
  otpremnice: [
    { id: "o1", broj: "OTP-01-11-1/26", projektId: "p1", stavke: [{ naziv: "A" }, { naziv: "B" }, { naziv: "C" }] },
    { id: "o2", broj: "OTP-02-11-1/26", projektId: "p1", stavke: [{ naziv: "D" }] },
  ],
  // pd1 obuhvaća samo stavku 0 otpremnice o1 (djelomično)
  podlogeZaFakturu: [{ id: "pd1", broj: "PDR-170-1/1", projektId: "p1", otpremniceIds: ["o1"], stavkeOtpremnica: { o1: [0] } }],
};
const mapa = fs.mkdtempSync(path.join(os.tmpdir(), "erp-test-narpod-"));
const seedPutanja = path.join(mapa, "seed.json");
fs.writeFileSync(seedPutanja, JSON.stringify(seed));
const p = spawn(process.execPath, ["--require", path.join(__dirname, "lazni-pg-preload.js"), path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(PORT), JWT_SECRET: "test-tajna-samo-za-lokalni-test-0123456789", DATABASE_URL: "fake://lokalno", MOST_TOKEN: "", SEED_FILE: seedPutanja }, cwd: mapa });
const pocisti = (kod) => { p.once("exit", () => { try { fs.rmSync(mapa, { recursive: true, force: true }); } catch { /* privremena mapa ostaje */ } process.exit(kod); }); p.kill(); };
const dnevnik = [];
p.stdout.on("data", (d) => dnevnik.push(String(d)));
p.stderr.on("data", (d) => dnevnik.push(String(d)));
const h = async (metoda, ruta, tijelo, zaglavlja = {}) => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${ruta}`, { method: metoda, headers: { ...(tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...zaglavlja }, body: tijelo === undefined ? undefined : JSON.stringify(tijelo) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    return { s: r.status, j };
  } catch (e) { return { s: "PREKID", j: null }; }
};
let ok = 0, lose = 0;
const provjeri = (naziv, uvjet, detalj) => { (uvjet ? ok++ : lose++); console.log(`${uvjet ? "  ✔" : "  ✘"} ${naziv}${detalj !== undefined && !uvjet ? "  → " + detalj : ""}`); };

(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const prijava = async (id, ip) => { const r = await h("POST", "/api/auth/login", { zaposlenikId: id, lozinka: "Test-lozinka-1!" }, { "CF-Connecting-IP": ip }); return { Authorization: `Bearer ${r.j?.token}` }; };
  const PRO = await prijava("w1", "198.51.100.121"), FIN = await prijava("w2", "198.51.100.122"), SKL = await prijava("w3", "198.51.100.123");
  const popis = async (kljuc, tko = FIN) => (await h("GET", `/api/data/${kljuc}`, undefined, tko)).j || [];

  console.log("\n— Narudžbe kupaca");
  // dva prozora: oba su učitala samo n1; prvi dodaje n2, drugi (zastarjeli) dodaje n3 → obje ostaju
  let r = await h("PUT", "/api/narudzbe/patch", { upsert: [{ id: "n2", projektId: "p1", broj: "4500002", stavke: [] }], remove: [] }, PRO);
  provjeri("nova narudžba se sprema", r.s === 200 && r.j?.narudzbe?.length === 2, `HTTP ${r.s} ${r.j?.error || ""}`);
  r = await h("PUT", "/api/narudzbe/patch", { upsert: [{ id: "n3", projektId: "p1", broj: "4500003", stavke: [] }], remove: [] }, PRO);
  provjeri("zastarjeli prozor ne briše tuđu narudžbu", (await popis("narudzbe", PRO)).map((n) => n.id).join(",") === "n1,n2,n3", (await popis("narudzbe", PRO)).map((n) => n.id).join(","));
  r = await h("PUT", "/api/narudzbe/patch", { upsert: [{ id: "n3", projektId: "p1", broj: "4500003", stavke: [], potvrda: { broj: "AB-1" } }], remove: ["n2"] }, PRO);
  const nar = await popis("narudzbe", PRO);
  provjeri("izmjena po id-u + izričito brisanje", nar.map((n) => n.id).join(",") === "n1,n3" && nar[1].potvrda?.broj === "AB-1", JSON.stringify(nar));
  r = await h("PUT", "/api/narudzbe/patch", { upsert: [{ id: "n4", broj: "x" }], remove: [] }, SKL);
  provjeri("pozicija bez prava pisanja narudžbi → 403", r.s === 403, `HTTP ${r.s}`);
  // stara verzija aplikacije šalje cijeli popis (bez n3) → n3 ostaje, n1 se mijenja
  r = await h("PUT", "/api/data/narudzbe", [{ id: "n1", projektId: "p1", broj: "4500001-izmj", stavke: [] }], PRO);
  const nakonStare = await popis("narudzbe", PRO);
  provjeri("cijeli popis iz stare verzije ne briše neviđene narudžbe", r.s === 200 && nakonStare.some((n) => n.id === "n3") && nakonStare.find((n) => n.id === "n1")?.broj === "4500001-izmj", JSON.stringify(nakonStare.map((n) => [n.id, n.broj])));

  console.log("\n— Podloge za fakturu");
  r = await h("PUT", "/api/podlogeZaFakturu/patch", { upsert: [{ id: "pd2", broj: "PDR-170-1/2", projektId: "p1", otpremniceIds: ["o1"], stavkeOtpremnica: { o1: [1, 2] } }], remove: [] }, FIN);
  provjeri("podloga za preostale stavke iste otpremnice se sprema", r.s === 200 && (await popis("podlogeZaFakturu")).length === 2, `HTTP ${r.s} ${r.j?.error || ""}`);
  r = await h("PUT", "/api/podlogeZaFakturu/patch", { upsert: [{ id: "pd3", broj: "PDR-170-1/2", projektId: "p1", otpremniceIds: ["o1"], stavkeOtpremnica: { o1: [2] } }], remove: [] }, FIN);
  provjeri("stavka već u drugoj podlozi → 409 s brojem otpremnice i podloge", r.s === 409 && /OTP-01-11-1\/26/.test(r.j?.error || "") && /PDR-170-1\/2/.test(r.j?.error || ""), `HTTP ${r.s} ${r.j?.error || ""}`);
  r = await h("PUT", "/api/podlogeZaFakturu/patch", { upsert: [{ id: "pd3", broj: "PDR-170-1/2", projektId: "p1", otpremniceIds: ["o1", "o2"] }], remove: [] }, FIN);
  provjeri("cijela otpremnica koja je djelomično u podlozi → 409", r.s === 409, `HTTP ${r.s}`);
  provjeri("odbijena podloga nije zapisana", (await popis("podlogeZaFakturu")).length === 2);
  // zastarjeli prozor: broj PDR-170-1/2 je zauzet → sljedeći slobodan
  r = await h("PUT", "/api/podlogeZaFakturu/patch", { upsert: [{ id: "pd3", broj: "PDR-170-1/2", projektId: "p1", otpremniceIds: ["o2"] }], remove: [] }, FIN);
  provjeri("zauzet broj podloge → sljedeći slobodan", r.s === 200 && r.j?.promijenjeniBrojevi?.[0]?.novo === "PDR-170-1/3", JSON.stringify(r.j?.promijenjeniBrojevi || r.j));
  r = await h("PUT", "/api/podlogeZaFakturu/patch", { upsert: [{ id: "pd4", broj: "PDR-170-1/4", projektId: "p1", otpremniceIds: ["o2"] }, { id: "pd5", broj: "PDR-170-1/5", projektId: "p1", otpremniceIds: ["o2"] }], remove: ["pd3"] }, FIN);
  provjeri("dvije nove podloge za istu otpremnicu u istom zahtjevu → 409", r.s === 409, `HTTP ${r.s}`);
  r = await h("PUT", "/api/podlogeZaFakturu/patch", { upsert: [{ id: "pd4", broj: "PDR-170-1/4", projektId: "p1", otpremniceIds: ["o2"] }], remove: ["pd3"] }, FIN);
  const pod = await popis("podlogeZaFakturu");
  provjeri("brisanje podloge oslobađa otpremnicu za novu podlogu", r.s === 200 && pod.map((x) => x.id).join(",") === "pd1,pd2,pd4", `HTTP ${r.s} ${r.j?.error || ""} ${pod.map((x) => x.id).join(",")}`);
  r = await h("PUT", "/api/podlogeZaFakturu/patch", { upsert: [{ id: "pd9", broj: "PDR-170-1/9", otpremniceIds: [] }], remove: [] }, PRO);
  provjeri("pozicija bez kartice Podloge → 403", r.s === 403, `HTTP ${r.s}`);
  r = await h("PUT", "/api/data/podlogeZaFakturu", [pod[0]], FIN);
  provjeri("cijeli popis iz stare verzije ne briše neviđene podloge", r.s === 200 && (await popis("podlogeZaFakturu")).length === 3, `HTTP ${r.s}`);

  console.log(`\nRezultat: ${ok} prošlo, ${lose} palo.`);
  if (lose) console.log("\nZapisnik poslužitelja:\n" + dnevnik.join("").slice(-1500));
  pocisti(lose ? 1 : 0);
})().catch((e) => { console.error(e); pocisti(1); });
