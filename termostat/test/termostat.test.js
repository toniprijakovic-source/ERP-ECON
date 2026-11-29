// Testovi bez pravog termostata: lažni Saswell oblak (HTTP) i lažni termostat (TCP 2000) na localhostu.
// Pokretanje: npm test  (ili node test/termostat.test.js)

import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { procitajStatus, formatTemperature, napraviUredjaj, naredbaProvedena } from "../lib/status.js";
import { SaswellOblak, UpravljacOblak, GreskaOblaka, potpisi, md5 } from "../lib/oblak.js";
import { UpravljacLokalno, procitajRedak } from "../lib/lokalno.js";
import { UpravljacDemo } from "../lib/demo.js";
import { postaviNacin, postaviTemperaturu, nacinUredjaja } from "../lib/naredbe.js";
import { napraviObradu, napraviServer } from "../lib/server.js";
import { EMAIL, LOZINKA, lazniOblak, lazniTermostat, slusaj } from "./lazni.js";

const mapa = path.dirname(fileURLToPath(import.meta.url));
let neuspjeh = 0;
const provjeri = (uvjet, opis) => {
  console.log(`${uvjet ? "OK " : "NE!"} ${opis}`);
  if (!uvjet) neuspjeh++;
};
const spavaj = (ms) => new Promise((r) => setTimeout(r, ms));
async function baca(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  }
}

// ======================================================================= status

{
  const s = procitajStatus("1,21.5,21.5,0,0,0,0,0,0,05,35");
  provjeri(s && s.ukljucen === true && s.trenutna === 21.5 && s.zeljena === 21.5 && s.odsutan === false && s.nacin === 0, "lokalni status se čita");
  provjeri(s.min === 5 && s.max === 35, "granice iz statusa (05, 35)");
  const c = procitajStatus("1764000000000,1,22.4,23.5,0,1,1,0,0,1,05,35", { oblak: true });
  provjeri(c && c.trenutna === 22.4 && c.zeljena === 23.5 && c.odsutan === true && c.program === true && c.nacin === 1, "status iz oblaka (s vremenom ispred) se čita");
  provjeri(c.vrijeme === new Date(1764000000000).toISOString(), "vrijeme statusa iz oblaka");
  provjeri(procitajStatus("1,1,21.5,21.5,0,0,0,0,0,0,05,35", { oblak: true }).trenutna === 21.5, "oblak bez pravog vremena (device/status)");
  provjeri(procitajStatus("abc") === null && procitajStatus("") === null && procitajStatus(undefined) === null, "nepoznat status → null");
  provjeri(formatTemperature(21.5) === "21.5" && formatTemperature(5) === "05.0" && formatTemperature(21.3) === "21.5" && formatTemperature(40) === "35.0" && formatTemperature(2) === "05.0", "format temperature (0,5, granice, 05.0)");
  const u = napraviUredjaj({ id: "X", online: true, status: s });
  provjeri(u.podrzan && !u.grije, "trenutna = željena → ne grije");
  provjeri(napraviUredjaj({ id: "X", online: true, status: procitajStatus("1,20.0,22.0,0,0,0,0,0,0") }).grije, "trenutna < željena → grije");
  provjeri(!napraviUredjaj({ id: "X", online: true, status: procitajStatus("1,20.0,05.0,0,1,0,0,0,0") }).grije, "odsutan → ne grije");
  provjeri(!napraviUredjaj({ id: "Y", online: true }).podrzan, "uređaj bez statusa nije podržan");
  provjeri(naredbaProvedena(u, "02", "21.5") && !naredbaProvedena(u, "02", "22.0") && naredbaProvedena(u, "03", "0"), "provjera je li naredba provedena");
  provjeri(nacinUredjaja(napraviUredjaj({ id: "X", status: procitajStatus("0,20,20,0,0,0,0,0,0") })) === "iskljuceno", "način: isključeno");
  provjeri(nacinUredjaja(napraviUredjaj({ id: "X", status: procitajStatus("1,20,05.0,0,1,0,0,0,0") })) === "odsutan", "način: odsutan");
  provjeri(nacinUredjaja(napraviUredjaj({ id: "X", status: procitajStatus("1,20,16,0,0,1,0,0,1") })) === "raspored", "način: raspored");
  provjeri(nacinUredjaja(u) === "rucno", "način: ručno");
  const r = procitajRedak("/1038ACCF23000A01/S00/1/1,21.5,22.0,0,0,0,0,0,0,05,35");
  provjeri(r && r.id === "1038ACCF23000A01" && r.kod === "S00" && r.podaci.startsWith("1,21.5"), "lokalni redak se čita");
}

// ======================================================================= potpis

{
  // Neovisno izračunato (Python hashlib) za iste parametre.
  const p = { account: "a@b.c", password: "0cc175b9c0f1b6a831c399e269772661", app_key: "100027", company_id: "1038", imei: "357014732382494", timestamp: "2026-11-29 10:00:00" };
  provjeri(potpisi(p) === "8DCE746B8FCFC832BEFEDAC537A25E55", "potpis zahtjeva odgovara referentnom");
}

// ======================================================================= oblak

const oblakLazni = lazniOblak();
const portOblaka = await slusaj(oblakLazni.server);
const adresa = `http://127.0.0.1:${portOblaka}`;
const ID = "1038ACCF230EB5AC";

{
  const greska = await baca(() => new SaswellOblak({ email: EMAIL, lozinka: "kriva", adresa }).prijava());
  provjeri(greska instanceof GreskaOblaka && greska.prijava && greska.kod === "20007" && /lozinka/i.test(greska.message), "kriva lozinka → jasna poruka");
  const nema = await baca(() => new SaswellOblak({ email: "nema@primjer.hr", lozinka: "x", adresa }).prijava());
  provjeri(nema?.kod === "20014", "nepostojeći korisnik → kod 20014");
  provjeri((await baca(() => new SaswellOblak({ email: "", lozinka: "", adresa }))) instanceof GreskaOblaka, "bez e-maila i lozinke → greška");

  const oblak = new SaswellOblak({ email: EMAIL, lozinka: LOZINKA, adresa, odgodaPonavljanjaMs: 10 });
  const popis = await oblak.popisUredjaja();
  provjeri(popis.length === 2, "popis: termostat i prijemnik");
  const t = popis.find((u) => u.id === ID);
  provjeri(t && t.podrzan && t.trenutna === 22.4 && t.zeljena === 23.5 && t.online && t.tip === 9 && t.naziv === "Thermostat-0EB5AC", "termostat iz oblaka ima temperature i naziv");
  provjeri(popis.find((u) => u.tvrtka === "1015")?.podrzan === false, "prijemnik bez statusa je na popisu, ali nije upravljiv");
  const login = oblakLazni.zahtjevi.filter((z) => z.putanja === "/v2.0/user/login" && z.p.account === EMAIL).at(-1);
  provjeri(login.metoda === "POST" && login.p.password === md5(LOZINKA) && !("token" in login.p), "prijava šalje MD5 lozinke, bez tokena");

  // istek tokena → ponovna prijava i ponavljanje zahtjeva
  oblakLazni.tokeni.clear();
  oblakLazni.sljedeciToken = "tok-2";
  const prije = oblakLazni.zahtjevi.length;
  const opet = await oblak.popisUredjaja();
  const novi = oblakLazni.zahtjevi.slice(prije).map((z) => z.putanja);
  provjeri(opet.length === 2 && novi.join(",") === "/v2.0/device/list,/v2.0/user/login,/v2.0/device/list", "istekli token → nova prijava i ponovljen zahtjev");

  // upravljač: naredba + čekanje da oblak pokaže promjenu
  const up = new UpravljacOblak(oblak, { intervalMs: 60000, odgodaNakonNaredbeMs: 20 });
  await up.pokreni();
  provjeri(up.popis().length === 2 && up.greska === null && up.azurirano, "upravljač oblaka učita uređaje");
  let r = await postaviTemperaturu(up, ID, 21);
  const kontrola = oblakLazni.zahtjevi.filter((z) => z.putanja === "/v2.0/sensor/control").at(-1);
  provjeri(kontrola.p.sensor_id === "02" && kontrola.p.control_data === '{"value": "21.0"}' && kontrola.p.sensor_type === "1" && kontrola.p.device_id === ID, "naredba temperature ima ispravne parametre");
  provjeri(r.uredjaj.zeljena === 21, "nova željena temperatura je vidljiva");

  // isključivanje kad termostat prešuti S01 → odsutan + napomena
  r = await postaviNacin(up, ID, "iskljuceno");
  provjeri(r.uredjaj.odsutan === true && /ne može ugasiti/.test(r.napomena || ""), "isključeno na termostatu bez gašenja → odsutan s napomenom");
  r = await postaviNacin(up, ID, "raspored");
  provjeri(r.uredjaj.odsutan === false && r.uredjaj.nacin === 1 && nacinUredjaja(r.uredjaj) === "raspored", "raspored: odsutnost prekinuta, način 1");
  r = await postaviNacin(up, ID, "rucno");
  provjeri(r.uredjaj.nacin === 0, "ručno: način 0");
  provjeri((await baca(() => postaviNacin(up, "1015000000000001", "rucno")))?.status === 409, "prijemnikom se ne upravlja (409)");
  provjeri((await baca(() => postaviNacin(up, ID, "turbo")))?.status === 400, "nepoznat način → 400");
  await up.zaustavi();
}

// ======================================================================= lokalno

{
  const t = lazniTermostat();
  const port = await slusaj(t.server);
  const up = new UpravljacLokalno({ ip: "127.0.0.1", port, naredbaMs: 300, pingMs: 100, tisinaMs: 600, ponovnoSpajanje: [50] });
  const promjene = [];
  up.on("promjena", () => promjene.push(up.status?.zeljena));
  await up.pokreni();
  await spavaj(50);
  const [u] = up.popis();
  provjeri(up.spojen && u && u.id === "1038ACCF23000A01" && u.tip === 9 && u.trenutna === 21.5 && u.zeljena === 22, "lokalno: pozdrav i status nakon spajanja");

  let r = await postaviTemperaturu(up, u.id, 23.5);
  provjeri(r.uredjaj.zeljena === 23.5 && t.primljeno.includes("/1038ACCF23000A01/S02/1/23.5"), "lokalno: postavljanje temperature");

  const prije = t.primljeno.length;
  r = await postaviNacin(up, u.id, "iskljuceno");
  const poslano = t.primljeno.slice(prije);
  provjeri(poslano[0] === "/1038ACCF23000A01/S01/1/0" && poslano.includes("/1038ACCF23000A01/S00/1/-1") && poslano.includes("/1038ACCF23000A01/S03/1/1"), "lokalno: prešućeno gašenje → zahtjev za status → odsutan");
  provjeri(r.uredjaj.odsutan === true && r.napomena, "lokalno: isključeno postaje odsutan s napomenom");

  t.s.trenutna = 19.0;
  t.gurni();
  await spavaj(50);
  provjeri(up.popis()[0].trenutna === 19, "lokalno: status koji termostat sam pošalje se prihvati");

  await spavaj(250);
  provjeri(t.primljeno.some((x) => x.endsWith("/SPOLL/1/1")), "lokalno: provjera veze (SPOLL) se šalje");

  t.prekini();
  await spavaj(30);
  provjeri(!up.spojen && up.popis()[0].online === false, "lokalno: prekid veze se primijeti");
  await spavaj(300);
  provjeri(up.spojen && up.popis()[0].online === true, "lokalno: ponovno spajanje nakon prekida");
  const nepostojeci = await baca(() => up.naredba("DRUGI000000000000", "02", "21.0"));
  provjeri(nepostojeci instanceof Error, "lokalno: naredba za drugi uređaj se odbije");

  await up.zaustavi();
  await new Promise((r2) => t.server.close(r2));

  const nedostupan = new UpravljacLokalno({ ip: "127.0.0.1", port, spajanjeMs: 300, ponovnoSpajanje: [60000] });
  await nedostupan.pokreni();
  provjeri(!nedostupan.spojen && /Ne mogu se spojiti|ne javlja|zatvorio/.test(nedostupan.greska || ""), "lokalno: nedostupan termostat → jasna greška, bez pada");
  await nedostupan.zaustavi();
}

// ======================================================================= server (API + prijava)

{
  const up = new UpravljacDemo({ korakMs: 60000 });
  await up.pokreni();
  const server = napraviServer({ upravljac: up, pin: "4321", tajna: "x".repeat(64), nazivi: { [up.id]: "Boravak" }, javnaMapa: path.join(mapa, "..", "public"), kasnjenjePogreskeMs: 1 });
  const port = await slusaj(server);
  const baza = `http://127.0.0.1:${port}`;
  const zovi = async (metoda, put, tijelo, kolacic) => {
    const r = await fetch(baza + put, {
      method: metoda,
      headers: { ...(tijelo !== undefined ? { "Content-Type": "application/json" } : {}), ...(kolacic ? { Cookie: kolacic } : {}) },
      body: tijelo !== undefined ? JSON.stringify(tijelo) : undefined,
    });
    return { status: r.status, json: await r.json().catch(() => null), kolacic: r.headers.get("set-cookie"), r };
  };

  const pocetna = await fetch(baza + "/");
  provjeri(pocetna.status === 200 && (await pocetna.text()).includes("<title>Termostat</title>"), "server: početna stranica");
  provjeri(pocetna.headers.get("content-security-policy")?.includes("default-src 'self'"), "server: zaštitna zaglavlja (CSP)");
  provjeri((await fetch(baza + "/../server.js")).status === 404 && (await fetch(baza + "/%2e%2e/postavke.json")).status === 404, "server: datoteke izvan public/ nisu dostupne");

  provjeri((await zovi("GET", "/api/stanje")).status === 401, "server: bez prijave → 401");
  provjeri((await zovi("POST", "/api/prijava", { pin: "0000" })).status === 401, "server: pogrešan PIN → 401");
  const prijava = await zovi("POST", "/api/prijava", { pin: "4321" });
  const kolacic = prijava.kolacic?.split(";")[0];
  provjeri(prijava.status === 200 && /HttpOnly/.test(prijava.kolacic) && /SameSite=Strict/.test(prijava.kolacic), "server: ispravan PIN → kolačić (HttpOnly, SameSite)");

  const stanje = await zovi("GET", "/api/stanje", undefined, kolacic);
  const d = stanje.json?.uredjaji?.[0];
  provjeri(stanje.status === 200 && stanje.json.veza === "demo" && d?.naziv === "Boravak" && d?.nacinRada === "rucno", "server: stanje s nazivom iz postavki i načinom rada");

  const temp = await zovi("POST", `/api/uredjaji/${up.id}/temperatura`, { temperatura: 20.3 }, kolacic);
  provjeri(temp.status === 200 && temp.json.uredjaj.zeljena === 20.5, "server: temperatura (zaokruženo na 0,5)");
  const ods = await zovi("POST", `/api/uredjaji/${up.id}/nacin`, { nacin: "odsutan" }, kolacic);
  provjeri(ods.status === 200 && ods.json.uredjaj.nacinRada === "odsutan" && ods.json.uredjaj.zeljena === 5, "server: način odsutan");
  const isk = await zovi("POST", `/api/uredjaji/${up.id}/nacin`, { nacin: "iskljuceno" }, kolacic);
  provjeri(isk.json?.uredjaj?.nacinRada === "iskljuceno" && !isk.json.napomena, "server: isključivanje (demo podržava gašenje)");
  const tempUgaseno = await zovi("POST", `/api/uredjaji/${up.id}/temperatura`, { temperatura: 22 }, kolacic);
  provjeri(tempUgaseno.status === 409, "server: temperatura dok je isključen → 409");
  const ukl = await zovi("POST", `/api/uredjaji/${up.id}/nacin`, { nacin: "rucno" }, kolacic);
  provjeri(ukl.json?.uredjaj?.nacinRada === "rucno" && ukl.json.uredjaj.zeljena === 20.5, "server: ručno vraća prijašnju temperaturu");

  const bezJsona = await fetch(`${baza}/api/uredjaji/${up.id}/nacin`, { method: "POST", headers: { Cookie: kolacic, "Content-Type": "text/plain" }, body: '{"nacin":"odsutan"}' });
  provjeri(bezJsona.status === 415, "server: POST bez JSON-a se odbije (zaštita od tuđih obrazaca)");
  provjeri((await zovi("POST", "/api/uredjaji/NEPOSTOJI/nacin", { nacin: "rucno" }, kolacic)).status === 404, "server: nepoznat uređaj → 404");
  provjeri((await zovi("GET", "/api/stanje", undefined, "termostat=9999999999.krivo")).status === 401, "server: krivotvoreni kolačić → 401");

  for (let i = 0; i < 5; i++) await zovi("POST", "/api/prijava", { pin: "1111" });
  provjeri((await zovi("POST", "/api/prijava", { pin: "4321" })).status === 429, "server: nakon 5 pogrešnih PIN-ova privremena blokada");

  await up.zaustavi();
  server.close();
}

// ======================================================================= Vercel (bez računala)

{
  // ucitajPostavke: s e-mailom je zadana veza oblak
  const { ucitajPostavke, tajnaBezDiska } = await import("../lib/postavke.js");
  const pv = ucitajPostavke("/nema-te-mape", { SASWELL_EMAIL: "a@b.c", SASWELL_LOZINKA: "x", TERMOSTAT_PIN: "12345678" });
  provjeri(pv.veza === "oblak" && ucitajPostavke("/nema-te-mape", {}).veza === "demo", "postavke: s e-mailom zadano oblak, bez njega demo");
  provjeri(tajnaBezDiska(pv).length === 64 && tajnaBezDiska(pv) !== tajnaBezDiska({ ...pv, pin: "87654321" }), "tajna bez diska ovisi o PIN-u");

  // prekratak PIN na internetu → API odbija raditi
  const kratki = napraviObradu({ upravljac: new UpravljacDemo(), pin: "1234", tajna: "t".repeat(64), minDuljinaPina: 8 });
  const sk = http.createServer(kratki);
  const pk = await slusaj(sk);
  const rk = await fetch(`http://127.0.0.1:${pk}/api/stanje`);
  provjeri(rk.status === 500 && /barem 8 znakova/.test((await rk.json()).greska), "na internetu se kratki PIN odbije");
  sk.close();

  // Funkcija api/index.js iza lažnog "Vercela": tijelo već pročitano u req.body, /api/* preusmjeren na /api/index?__put=
  Object.assign(process.env, { SASWELL_EMAIL: EMAIL, SASWELL_LOZINKA: LOZINKA, SASWELL_ADRESA: adresa, TERMOSTAT_PIN: "tajni-pin-9" });
  delete process.env.TERMOSTAT_VEZA;
  const { default: funkcija } = await import("../api/index.js");
  const vercel = http.createServer(async (req, res) => {
    let tekst = "";
    for await (const d of req) tekst += d;
    if ((req.headers["content-type"] || "").includes("application/json")) req.body = tekst ? JSON.parse(tekst) : {};
    const u = new URL(req.url, "http://x");
    req.url = `/api/index?__put=${encodeURIComponent(u.pathname.replace(/^\/api\//, "")).replace(/%2F/g, "/")}`;
    req.headers["x-forwarded-proto"] = "https";
    req.headers["x-real-ip"] = "203.0.113.7";
    return funkcija(req, res);
  });
  const pvz = await slusaj(vercel);
  const v = (metoda, put, tijelo, kolacic) =>
    fetch(`http://127.0.0.1:${pvz}${put}`, {
      method: metoda,
      headers: { ...(tijelo ? { "Content-Type": "application/json" } : {}), ...(kolacic ? { Cookie: kolacic } : {}) },
      body: tijelo ? JSON.stringify(tijelo) : undefined,
    });

  provjeri((await v("GET", "/api/stanje")).status === 401, "Vercel: bez prijave → 401");
  const pr = await v("POST", "/api/prijava", { pin: "tajni-pin-9" });
  const kol = pr.headers.get("set-cookie") || "";
  provjeri(pr.status === 200 && /; Secure/.test(kol), "Vercel: prijava, kolačić samo preko HTTPS-a (Secure)");
  const k = kol.split(";")[0];
  const sv = await v("GET", "/api/stanje", null, k);
  const svj = await sv.json();
  const tv = svj.uredjaji?.find((x) => x.id === ID);
  provjeri(sv.status === 200 && svj.veza === "oblak" && tv?.podrzan, "Vercel: hladni start sam pita oblak i vrati termostat");
  const nv = await v("POST", `/api/uredjaji/${ID}/temperatura`, { temperatura: 22.5 }, k);
  const nvj = await nv.json();
  provjeri(nv.status === 200 && nvj.uredjaj?.zeljena === 22.5, "Vercel: postavljanje temperature (tijelo iz req.body)");
  const dv = await v("GET", "/api/dijagnostika", null, k);
  const dtekst = await dv.text();
  provjeri(dv.status === 200 && dtekst.includes("Thermostat-0EB5AC") && dtekst.includes("k***@primjer.hr"), "Vercel: dijagnostika vraća sirovi popis uređaja");
  provjeri(!dtekst.includes("tok-") && !dtekst.includes(EMAIL) && !dtekst.includes(LOZINKA), "Vercel: dijagnostika bez tokena, e-maila i lozinke");
  vercel.close();
}

oblakLazni.server.close();
console.log(neuspjeh ? `\n${neuspjeh} provjera NIJE prošlo.` : "\nSve provjere su prošle.");
process.exit(neuspjeh ? 1 : 0);
