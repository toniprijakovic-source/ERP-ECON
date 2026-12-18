// Dnevna provjera "izdano u ERP-u, a nema na Z:" (od 2026-12). Dokumenti se na Z: spremaju iz aplikacije (dokumenti-z.js), pa dokument koji je
// izdan nekim putem bez slanja (skripta, zatvoren upit, ispis iz preglednika…) ostane samo u ERP-u. Ovdje se jednom dnevno (prvi prolaz nakon
// 07:00 po Zagrebu) usporedi što je izdano do jučer s tablicom dokumenti_z; popis se sprema u most_stanje (ključ provjeraZ, preživi objavu),
// svaki sat se iz njega samo uklanjaju riješeni dokumenti (stigli na Z: ili više nisu izdani — poslan koji još čeka most ostaje).
// Uz izdane dokumente na popis idu i dokumenti u mapi projekta (kopija ponude, Aufmaß/Abrechnung) koje most nije uspio spremiti — oni nastaju
// uz drugi dokument, pa se gledaju po samom zapisu za Z: i ponovno šalju istim spremljenim bajtovima (POST /api/dokumenti-z/ponovi). Dok popis nije prazan, u zvoncu primatelja upozorenja servera stoji zadatak
// (most-veza.js) s uputom na Direktorski pregled → Stanje servera → Dokumenti bez Z: → Spremi sve na Z: (PDF izrađuje preglednik).
// Čista logika (izdaniDokumenti, nedostajuNaZ, tekstUpozorenja) je odvojena od baze, da se može isprobati testom.

const OD = "2026-12-01";                 // prvi dan spremanja na Z: iz ERP-a — stariji dokumenti se ne gledaju
// Vrste uvedene kasnije: gleda se tek od dana uvođenja (dotad su se spremale ručno).
const OD_PO_VRSTI = { potvrda: "2026-12-18", narudzbaTransport: "2026-12-18", razduzenje: "2026-12-18" };
const SAT_PROVJERE = 7;                  // puni popis: prvi prolaz nakon ovog sata (Zagreb)
const OCISTI_SVAKIH_MIN = 60;            // uklanjanje riješenih
const U_TIJEKU_H = 24;                   // dokument koji još čeka most (nije odustao) ne prijavljuje se dok je mlađi od ovoga
const NAJVISE = 200;
const MAX_POKUSAJA = 12;                 // isto kao dokumenti-z.js
const IZDANE_PONUDE = ["Poslana", "Revizija", "Prihvaćena", "Odbijena"];
const POSLANI_UPITI = ["Poslan", "Zaprimanje ponuda", "Zatvoreno"];
const MJESEC = /^\d{4}-(0[1-9]|1[0-2])$/;
// Dokumenti u mapi projekta (dokumenti-z.js, projekt / posluzitelj): vrsta → ključ čija ovlast za pisanje smije ponoviti slanje.
const U_PROJEKTU = { ponudaProjekt: "ponude", ponudaLaserProjekt: "ponudeLasera", obracunProjekt: "projekti" };
const ms = (v) => (v == null || v === "" ? NaN : new Date(v).getTime());
const kljucDok = (d) => `${d.vrsta}|${d.id}`;

const danHr = (t) => new Date(t).toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });
const satHr = (t) => Number(new Date(t).toLocaleString("en-GB", { timeZone: "Europe/Zagreb", hour: "2-digit", hourCycle: "h23" }));
const samoDatum = (v) => { const d = String(v || "").slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : ""; };
// Vrijeme nastanka iz id-a aplikacije (uid: "otp-<Date.now() u bazi 36>-<slučajno>"), inače null.
function vrijemeIzId(id) {
  const m = String(id || "").match(/^[A-Za-z]+-([0-9a-z]{7,9})-/);
  if (!m) return null;
  const t = parseInt(m[1], 36);
  return t > Date.UTC(2020, 0, 1) && t < Date.UTC(2100, 0, 1) ? t : null;
}
const danNastanka = (z) => { const t = vrijemeIzId(z?.id); return t ? danHr(t) : samoDatum(z?.datum); };
const niz = (v) => (Array.isArray(v) ? v : []);

// Ključ u bazi → vrsta dokumenta za Z:, kada je dokument "izdan", dan izdavanja i broj za prikaz.
const IZVORI = [
  { kljuc: "otpremnice", vrsta: "otpremnica", izdan: () => true, dan: danNastanka },
  { kljuc: "cmr", vrsta: "cmr", izdan: () => true, dan: danNastanka },
  { kljuc: "narudzbenice", vrsta: "narudzbenica", izdan: (z) => !!z.status && z.status !== "Nacrt", dan: danNastanka },
  { kljuc: "ponude", vrsta: "ponuda", izdan: (z) => IZDANE_PONUDE.includes(z.status), dan: (z) => samoDatum(z.datumPoslano) || samoDatum(z.datum) },
  { kljuc: "ponudeLasera", vrsta: "ponudaLaser", izdan: (z) => IZDANE_PONUDE.includes(z.status), dan: (z) => samoDatum(z.datumPoslano) || samoDatum(z.datum) },
  { kljuc: "upitiNabave", vrsta: "upit", izdan: (z) => niz(z.poslano).length > 0 || POSLANI_UPITI.includes(z.status), dan: danNastanka },
  { kljuc: "upitiTransporta", vrsta: "upitTransport", izdan: (z) => niz(z.poslano).length > 0 || !!z.narudzbaId, dan: danNastanka },
  { kljuc: "narudzbeTransporta", vrsta: "narudzbaTransport", izdan: (z) => !!z.status && z.status !== "Nacrt", dan: danNastanka },
  { kljuc: "narudzbe", vrsta: "potvrda", izdan: (z) => !!String(z.potvrda?.broj || "").trim(), dan: (z) => samoDatum(z.potvrda?.datum), broj: (z) => z.potvrda?.broj },
];
const KLJUCEVI = IZVORI.map((i) => i.kljuc);
const OPIS = {
  otpremnica: "Otpremnica", cmr: "CMR", narudzbenica: "Narudžbenica", ponuda: "Ponuda", ponudaLaser: "Ponuda za laser", upit: "Upit materijala", upitTransport: "Upit za transport",
  narudzbaTransport: "Narudžba za transport", potvrda: "Potvrda narudžbe", razduzenje: "Razduženje materijala",
  ponudaProjekt: "Ponuda u mapi projekta", ponudaLaserProjekt: "Ponuda za laser u mapi projekta", obracunProjekt: "Aufmaß / Abrechnung u mapi projekta",
};

// podaci = { <ključ>: [zapisi] }, razduzenja = retci tablice razduzenja, doDana = "YYYY-MM-DD" (isključivo) → izdani dokumenti
// [{ vrsta, kljuc, id, broj, datum }] nastali od OD (po vrsti) do doDana.
function izdaniDokumenti(podaci, razduzenja, doDana) {
  const out = [];
  for (const i of IZVORI) {
    const od = OD_PO_VRSTI[i.vrsta] || OD;
    for (const z of niz(podaci?.[i.kljuc])) {
      if (!z || typeof z.id !== "string" || !i.izdan(z)) continue;
      const dan = i.dan(z);
      if (!dan || dan < od || dan >= doDana) continue;
      out.push({ vrsta: i.vrsta, kljuc: i.kljuc, id: z.id, broj: String((i.broj ? i.broj(z) : z.broj) || "").trim(), datum: dan });
    }
  }
  for (const r of niz(razduzenja)) {
    if (!r?.zakljucano || !MJESEC.test(String(r.kljuc || ""))) continue;
    const dan = r.izmijenjeno ? danHr(r.izmijenjeno) : "";
    if (!dan || dan < (OD_PO_VRSTI.razduzenje || OD) || dan >= doDana) continue;
    // izmijenjeno = zadnje zaključavanje: na Z: mora biti Excel poslan NAKON njega (ponovno zaključan mjesec → nova verzija)
    out.push({ vrsta: "razduzenje", kljuc: "razduzenja", id: r.kljuc, broj: r.kljuc, datum: dan, izmijenjeno: new Date(r.izmijenjeno).toISOString() });
  }
  return out;
}

// Je li dokument s popisa (d) na Z: prema retku r iz SQL.naZ ({ na_z, zadnje_na_z, zadnji_na_z, … }):
//   mapa projekta — ZADNJI zapis je spremljen (zamjenski prilog ili ponovljena kopija mora stići, ne samo neka ranija);
//   razduženje — spremljen je zapis nastao nakon zadnjeg zaključavanja (d.izmijenjeno), inače je na Z: Excel prije ispravka;
//   ostalo — spremljen je bilo koji zapis (kasnije izmjene su ručne revizije; ERP ne zna je li se dokument promijenio).
function jeNaZ(d, r) {
  if (!r) return false;
  if (U_PROJEKTU[d.vrsta]) return !!r.zadnji_na_z;
  if (d.izmijenjeno) return !!r.zadnje_na_z && ms(r.zadnje_na_z) >= ms(d.izmijenjeno);
  return !!r.na_z;
}
// Ima li dokument ikakav zapis za Z: (razduženje: nastao nakon zadnjeg zaključavanja) — razlikuje "nema" (nije poslan) od "greska".
const imaZapis = (d, r) => !!r && (!d.izmijenjeno || ms(r.zadnje) >= ms(d.izmijenjeno));
const poredaj = (popis) => popis
  .sort((a, b) => a.datum.localeCompare(b.datum) || a.vrsta.localeCompare(b.vrsta) || a.broj.localeCompare(b.broj))
  .slice(0, NAJVISE);

// redovi = [{ vrsta, dokument_id, na_z, u_tijeku, zadnje, zadnje_na_z, zadnji_na_z }] iz dokumenti_z (grupirano) → izdani koji nisu na Z:,
// s razlogom: "nema" (nikad poslan), "greska" (most je odustao ili greška traje dulje od U_TIJEKU_H); mlađi koji još čekaju most se ne prijavljuju.
function nedostajuNaZ(izdani, redovi, sada = Date.now()) {
  const t = typeof sada === "number" ? sada : sada.getTime();
  const poKljucu = new Map(niz(redovi).map((r) => [`${r.vrsta}|${r.dokument_id}`, r]));
  return poredaj(izdani
    .map((d) => {
      const r = poKljucu.get(kljucDok(d));
      if (jeNaZ(d, r)) return null;
      const zapis = imaZapis(d, r);
      if (zapis && r.u_tijeku && t - ms(r.zadnje) < U_TIJEKU_H * 3600000) return null;
      return { ...d, opis: OPIS[d.vrsta] || d.vrsta, stanje: zapis ? "greska" : "nema" };
    })
    .filter(Boolean));
}

// Dokumenti u mapi projekta koje most nije spremio: redovi = zadnji zapis po dokumentu ({ vrsta, dokument_id, naziv, kreirano, spremljeno_z,
// pokusaja }) → nije spremljen, a most je odustao (MAX_POKUSAJA) ili čeka dulje od U_TIJEKU_H (npr. dvije mape iste šifre, mapa izvan
// korijena, stari most koji oznaku ne poznaje). ponovi = šalje se isti spremljeni dokument (aplikacija ga ne izrađuje).
function odustaliUProjektu(redovi, sada = Date.now()) {
  const t = typeof sada === "number" ? sada : sada.getTime();
  return niz(redovi)
    .filter((r) => r && U_PROJEKTU[r.vrsta] && !r.spremljeno_z && (Number(r.pokusaja) >= MAX_POKUSAJA || t - ms(r.kreirano) >= U_TIJEKU_H * 3600000))
    .map((r) => ({ vrsta: r.vrsta, kljuc: U_PROJEKTU[r.vrsta], id: String(r.dokument_id), broj: String(r.naziv || ""), datum: danHr(r.kreirano), opis: OPIS[r.vrsta], stanje: "greska", ponovi: true }));
}

// Tekst zadatka u zvoncu (stanje-servera.js dodaje "Server: ").
function tekstUpozorenja(nedostaju) {
  const n = nedostaju.length;
  const zadnja = n % 10, zadnje2 = n % 100;
  const fraza = zadnja === 1 && zadnje2 !== 11 ? `nedostaje ${n} dokument izdan` : zadnja >= 2 && zadnja <= 4 && (zadnje2 < 12 || zadnje2 > 14) ? `nedostaju ${n} dokumenta izdana` : `nedostaje ${n} dokumenata izdanih`;
  const brojevi = nedostaju.slice(0, 8).map((d) => d.broj || d.id).join(", ") + (n > 8 ? ` i još ${n - 8}` : "");
  return `Na Z: ${fraza} u ERP-u: ${brojevi}. Spremi ih: Direktorski pregled → Stanje servera → Dokumenti bez Z: → Spremi sve na Z:.`;
}

const SQL = {
  naZ: `SELECT vrsta, dokument_id, bool_or(spremljeno_z IS NOT NULL) AS na_z, bool_or(spremljeno_z IS NULL AND pokusaja < ${MAX_POKUSAJA}) AS u_tijeku,
               max(kreirano) AS zadnje, max(kreirano) FILTER (WHERE spremljeno_z IS NOT NULL) AS zadnje_na_z,
               (array_agg(spremljeno_z IS NOT NULL ORDER BY kreirano DESC))[1] AS zadnji_na_z
        FROM dokumenti_z WHERE kreirano >= $1 GROUP BY vrsta, dokument_id`,
  // zadnji zapis svakog dokumenta u mapi projekta
  uProjektu: `SELECT DISTINCT ON (vrsta, dokument_id) vrsta, dokument_id, naziv, kreirano, spremljeno_z, pokusaja
              FROM dokumenti_z WHERE vrsta = ANY($1) AND kreirano >= $2 ORDER BY vrsta, dokument_id, kreirano DESC`,
  razduzenja: "SELECT kljuc, zakljucano, izmijenjeno FROM razduzenja ORDER BY kljuc",
};

// Stanje dokumenata na Z: (grupirano po dokumentu) od OD.
const redoviNaZ = async (pool) => (await pool.query(SQL.naZ, [`${OD}T00:00:00Z`])).rows;

const redoviUProjektu = async (pool) => (await pool.query(SQL.uProjektu, [Object.keys(U_PROJEKTU), `${OD}T00:00:00Z`])).rows;
const ucitajIzdane = async ({ pool, ucitajKljuc }) => ({
  podaci: Object.fromEntries(await Promise.all(KLJUCEVI.map(async (k) => [k, (await ucitajKljuc(k)) || []]))),
  razduzenja: await pool.query(SQL.razduzenja).then((r) => r.rows).catch(() => []),
});

// Izračun iz baze: izdani do doDana koji nisu na Z: + dokumenti u mapi projekta koje most nije spremio.
async function izracunajNedostaju({ pool, ucitajKljuc, doDana, sada = Date.now() }) {
  const { podaci, razduzenja } = await ucitajIzdane({ pool, ucitajKljuc });
  const izdani = nedostajuNaZ(izdaniDokumenti(podaci, razduzenja, doDana), await redoviNaZ(pool), sada);
  return poredaj([...izdani, ...odustaliUProjektu(await redoviUProjektu(pool), sada)]);
}

// Jedan prolaz (zove ga most-veza.js svakih 5 minuta): prethodno = spremljena vrijednost provjeraZ ili null.
// Vraća { vrijednost, promijenjeno } — vrijednost = { vrijeme, datum, ocisceno, nedostaju }.
async function osvjeziProvjeru({ pool, ucitajKljuc, prethodno, sada = Date.now() }) {
  const danas = danHr(sada);
  const iso = new Date(sada).toISOString();
  if (satHr(sada) >= SAT_PROVJERE && prethodno?.datum !== danas) {
    const nedostaju = await izracunajNedostaju({ pool, ucitajKljuc, doDana: danas, sada });
    return { vrijednost: { vrijeme: iso, datum: danas, ocisceno: iso, nedostaju }, promijenjeno: true };
  }
  if (!prethodno || !Array.isArray(prethodno.nedostaju) || !prethodno.nedostaju.length) return { vrijednost: prethodno || null, promijenjeno: false };
  if (sada - (Date.parse(prethodno.ocisceno || prethodno.vrijeme) || 0) < OCISTI_SVAKIH_MIN * 60000) return { vrijednost: prethodno, promijenjeno: false };
  // Samo uklanjanje riješenih: s popisa ide ono što je stiglo na Z: ili više nije izdano (npr. obrisano). Poslan dokument koji još čeka most
  // OSTAJE (i zadatak u zvoncu) — ako most ne uspije, ne smije nestati s popisa do sutrašnje provjere.
  const { podaci, razduzenja } = await ucitajIzdane({ pool, ucitajKljuc });
  const jos = new Set(izdaniDokumenti(podaci, razduzenja, "9999-12-31").map(kljucDok));
  const poKljucu = new Map((await redoviNaZ(pool)).map((r) => [`${r.vrsta}|${r.dokument_id}`, r]));
  const nedostaju = prethodno.nedostaju.filter((d) => (U_PROJEKTU[d.vrsta] || jos.has(kljucDok(d))) && !jeNaZ(d, poKljucu.get(kljucDok(d))));
  return { vrijednost: { ...prethodno, ocisceno: iso, nedostaju }, promijenjeno: true };
}

// Upozorenje za zvonce iz spremljenog popisa — mora se dodati u SVAKOM prolazu (uskladiZadatke zatvara zadatak čijeg upozorenja nema).
function upozorenjeDokumentiZ(vrijednost) {
  const n = niz(vrijednost?.nedostaju);
  return n.length ? [{ kljuc: "dokumentiZ", tekst: tekstUpozorenja(n), azurirajNaziv: true }] : [];
}

// Za prikaz u aplikaciji: spremljeni popis bez dokumenata koji su u međuvremenu stigli na Z:; uz svaki stanje ("nema", "ceka", "greska").
async function trenutniPopis(pool, vrijednost) {
  const popis = niz(vrijednost?.nedostaju);
  if (!popis.length) return [];
  const poKljucu = new Map((await redoviNaZ(pool)).map((r) => [`${r.vrsta}|${r.dokument_id}`, r]));
  return popis
    .map((d) => { const r = poKljucu.get(kljucDok(d)); return jeNaZ(d, r) ? null : { ...d, stanje: imaZapis(d, r) ? (r.u_tijeku ? "ceka" : "greska") : "nema" }; })
    .filter(Boolean);
}

module.exports = { izdaniDokumenti, nedostajuNaZ, odustaliUProjektu, jeNaZ, U_PROJEKTU, tekstUpozorenja, osvjeziProvjeru, upozorenjeDokumentiZ, trenutniPopis, izracunajNedostaju, vrijemeIzId, danHr, satHr, OD, OD_PO_VRSTI, SAT_PROVJERE, U_TIJEKU_H, IZVORI, SQL_PROVJERE: SQL };
