// Dokumenti iz ERP-a u zajedničke mape na Z: (od 2026-12). ERP je na internetu i ne vidi Z:, pa aplikacija u trenutku kad dokument
// postane službeno izdan (ponuda "Poslana", upit poslan, narudžbenica "Poslano", otpremnica izdana, CMR "Izdan", potvrda narudžbe spremljena,
// narudžba za transport "Poslano", mjesec razduženja zaključan) izradi PDF (razduženje: Excel) i pošalje ga ovamo; poslužitelj ga čuva u
// tablici dokumenti_z dok ga most (most/lib/dokumenti-z.js) ne preuzme i ne upiše na Z:.
//
// IME I MAPU ODREĐUJE POSLUŽITELJ iz zapisa u bazi (ne aplikacija), po pravilima koja se na Z: već ručno koriste:
//   ponuda HR / INO     Econ_<god>_Ponude\ECON_Ponude_<god>_HR|INO\PON-2026-040.pdf   (revizija: PON-2026-032_rev1.pdf — broj iz ERP-a)
//   ponuda za laser     Econ_<god>_Ponude\ECON_Ponude_<god>_LASER\LAS-2026-042.pdf
//   upit materijala     Econ_<god>_Upiti\Upit 26-132.pdf
//   upit za transport   Econ_<god>_Upiti\Upiti za transport\UPIT ZA TRANSPORT TU-2026-027.pdf   (isto ime kao dosadašnji ručni ispis)
//   narudžbenica        Econ_<god>_Nabava\Narudžba NAR-2026-076.pdf
//   narudžba za transp. Econ_<god>_Nabava\Narudzba za transport\NARUDŽBA ZA TRANSPORT TN-2026-029.pdf
//   potvrda narudžbe    Econ_<god>_Potvrda narudžbe\Auftragsbestätigung_ 026-20-AB.pdf   (razmak iza _ je namjeran — kao dosadašnji ispis)
//   otpremnica          Econ_<god>_Podloge\Otpremnice\<god>\OTP-30-11-2_26.pdf   (od 2027.: Econ_<god>_Otpremnice i CMR\Otpremnice\)
//   CMR                 Econ_<god>_Podloge\CMR-ispunjeno\261130_CMR_RN_170-298.pdf   (više projekata: RN_170-317+RN_170-314; od 2027.: Econ_<god>_Otpremnice i CMR\CMR\)
//   A-Konto Rechnung    Econ_<god>_Fakture\ECON_Fakture-RzP_<god>\PREDUJAM\Econ_10-1-3_170-330_2026_RzP.pdf   (kao dosadašnji Word; izmjena: _rev1)
//   razduženje (.xlsx)  Econ_<god>_Knjigovodstvo\RAZDUŽENJA MATERIJALA\11_studeni 2026..xlsx   (godina = godina mjeseca; ponovno zaključan: _rev1)
//   kopija ponude       <mapa projekta>\01 Narudžba (ili postojeća Narudžba / Bestellung / Auftrag)\PON-2026-047.pdf
//   Aufmaß/Abrechnung   <mapa projekta>\Aufmaß, Abrechnungsblatt\<naziv priloga>   (isto ime, drugi sadržaj: _rev1) — red upisuje SAM POSLUŽITELJ pri spremanju priloga
//                       obračuna (obracun.js → upisiObracunZaZ); aplikacija ga ne šalje
// Most dobiva samo oznaku mape (npr. "ponudeINO"), godinu i naziv datoteke (za mape u projektu još šifru i upisanu "Mapu projekta" — most
// provjerava da je unutar korijena projekata) — stvarne putanje zna samo most, pa ERP ne može narediti pisanje bilo gdje drugdje.
// Postojeća datoteka se nikad ne prepisuje: automatsko spremanje je preskače ("postoji"), a ručno "Spremi izmjenu na Z:" (narudžbenica,
// otpremnica, CMR, potvrda, narudžba za transport) sprema sljedeću slobodnu reviziju _rev1, _rev2… Ponude imaju vlastite revizije u ERP-u
// (broj s _revN), pa za njih ručno spremanje samo ponovi pokušaj. Ako je isti naziv na Z: već spremio DRUGI (npr. obrisani) dokument,
// i automatsko spremanje ide kao revizija — inače bi na Z: ostao PDF obrisanog dokumenta.
const crypto = require("crypto");
const { smijeRazduzenje } = require("./razduzenje");

const MAX_PDF = 3_500_000; // bajtova nakon dekodiranja (zahtjev je JSON do 5 MB)
const ZADRZI_PDF_DANA = 14; // datoteka se iz baze briše toliko dana nakon što ju most spremi (datoteka je na Z:)
const MAX_POKUSAJA = 12; // most pokušava svakih 10 minuta; nakon toliko neuspjeha čeka se novi pokušaj iz aplikacije
const ID_OBLIK = /^[A-Za-z0-9_-]{1,80}$/;
const MJESEC = /^(\d{4})-(0[1-9]|1[0-2])$/;
// Imena mjeseci kao u frontend/src/razduzenje.js (MJESECI, malim slovima) — ime Excela razduženja mora biti isto kao "Preuzmi Excel".
const MJESECI_RAZDUZENJA = ["siječanj", "veljača", "ožujak", "travanj", "svibanj", "lipanj", "srpanj", "kolovoz", "rujan", "listopad", "studeni", "prosinac"];

// vrsta dokumenta → ključ u bazi (ovlast za pisanje tog ključa = smije slati dokument na Z:)
//   nadzor: ovlast nije ključ nego pozicija direktora / glavnog administratora (kao razduženje materijala)
//   posluzitelj: red upisuje poslužitelj sam (aplikacija ga ne smije slati), aplikacija samo čita stanje
//   projekt: dokument ide u mapu projekta (zapis mora imati projektId)
//   nastavak: vrsta datoteke (zadano pdf)
const VRSTE = {
  ponuda: { kljuc: "ponude", opis: "Ponuda" },
  ponudaLaser: { kljuc: "ponudeLasera", opis: "Ponuda za laser" },
  upit: { kljuc: "upitiNabave", opis: "Upit materijala" },
  upitTransport: { kljuc: "upitiTransporta", opis: "Upit za transport" },
  narudzbenica: { kljuc: "narudzbenice", opis: "Narudžbenica" },
  narudzbaTransport: { kljuc: "narudzbeTransporta", opis: "Narudžba za transport" },
  // Potvrda narudžbe (AB): zapis je narudžba kupca (dokumentId = id narudžbe), broj i podaci su u narudzba.potvrda.
  potvrda: { kljuc: "narudzbe", opis: "Potvrda narudžbe", potvrda: true },
  otpremnica: { kljuc: "otpremnice", opis: "Otpremnica" },
  cmr: { kljuc: "cmr", opis: "CMR" },
  // A3 "Plan proizvodnje – po datumima isporuke" (kupaonice-plan.js): zapis je plan u tablici kupaonice_datoteke, ne u app_data.
  planKupaonica: { kljuc: "projekti", opis: "Plan kupaonica", tablica: true },
  // A-Konto Rechnung (avansni račun N/1/3, akonto.js): zapis je avans u obračunu projekta (tablica obracun_projekta), dokumentId = id avansa.
  akonto: { kljuc: "projekti", opis: "A-Konto Rechnung", obracun: true },
  // Kopija ponude u mapi projekta (kad ponuda dobije projekt ili je prihvaćena s projektom): dokumentId = id ponude.
  ponudaProjekt: { kljuc: "ponude", opis: "Ponuda (kopija u mapi projekta)", projekt: true },
  ponudaLaserProjekt: { kljuc: "ponudeLasera", opis: "Ponuda za laser (kopija u mapi projekta)", projekt: true },
  // Aufmaßblatt, Abrechnungsblatt i potpisana potvrda lista obračuna: dokumentId = "<id lista>_<aufmass|abrechnung|potpisano>".
  obracunProjekt: { kljuc: "projekti", opis: "Aufmaß / Abrechnung", posluzitelj: true },
  // Excel razduženja materijala zaključanog mjeseca: dokumentId = mjesec "2026-11".
  razduzenje: { opis: "Razduženje materijala", nadzor: true, nastavak: "xlsx" },
};
// Oznake mapa (most ih prevodi u putanje) — za prikaz u aplikaciji.
const OPIS_MAPE = {
  ponudeHR: "Ponude HR", ponudeINO: "Ponude INO", ponudeLaser: "Ponude LASER", upiti: "Upiti", upitiTransport: "Upiti\\Upiti za transport", nabava: "Nabava",
  narudzbeTransporta: "Nabava\\Narudzba za transport", potvrde: "Potvrda narudžbe",
  otpremnice: "Otpremnice i CMR\\Otpremnice (do 2026. Podloge)", cmr: "Otpremnice i CMR\\CMR (do 2026. Podloge)", planKupaonica: "Projekti\\RN 180 - termini isporuke",
  predujam: "Fakture\\ECON_Fakture-RzP\\PREDUJAM", razduzenja: "Knjigovodstvo\\RAZDUŽENJA MATERIJALA",
  projektNarudzba: "Mapa projekta\\Narudžba", projektObracun: "Mapa projekta\\Aufmaß, Abrechnungsblatt",
};
// Vrste koje nemaju vlastite revizije u ERP-u — za njih ručno spremanje izmjene dobiva sljedeći slobodni _revN na Z:.
const S_REVIZIJOM_NA_Z = new Set(["narudzbenica", "otpremnica", "cmr", "planKupaonica", "akonto", "potvrda", "narudzbaTransport", "razduzenje"]);
// Prilozi obračunskog lista koji idu u mapu projekta (obracun.js → upisiObracunZaZ).
const PRILOZI_OBRACUNA_NA_Z = ["aufmass", "abrechnung", "potpisano"];

const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u001F]/g, "").trim().slice(0, max);
const vrstaPo = (v) => (typeof v === "string" && Object.prototype.hasOwnProperty.call(VRSTE, v) ? VRSTE[v] : null);
// Potpis sadržaja po nastavku (ne vjeruje se nazivu ni pregledniku).
const POTPIS = {
  pdf: (b) => b.length > 8 && b.subarray(0, 5).toString("latin1") === "%PDF-",
  xlsx: (b) => b.length > 22 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04,
  jpg: (b) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  png: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
};
const CONTENT_TYPE = { pdf: "application/pdf", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", jpg: "image/jpeg", png: "image/png" };
const nastavakImena = (naziv) => { const m = String(naziv || "").toLowerCase().match(/\.(pdf|xlsx|jpg|png)$/); return m ? m[1] : "pdf"; };
const jePdf = (b) => Buffer.isBuffer(b) && POTPIS.pdf(b);
// base64 iz aplikacije → bajtovi, samo ako sadržaj odgovara vrsti (pdf / xlsx) i nije prevelik.
const dekodiraj = (v, nastavak = "pdf") => {
  if (typeof v !== "string" || v.length < 12) return null;
  if (v.length > Math.ceil(MAX_PDF * 1.4) + 8) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(v)) return null;
  const b = Buffer.from(v, "base64");
  return b.length <= MAX_PDF && (POTPIS[nastavak] || POTPIS.pdf)(b) ? b : null;
};
const dekodirajPdf = (v) => dekodiraj(v, "pdf");

// Šifra projekta u nazivu CMR-a: "RN 170-298" → "RN_170-298" (samo slova, brojke, - i _).
const sifraZaNaziv = (s) => String(s || "").trim().replace(/\s+/g, "_").replace(/[^A-Za-z0-9_.-]/g, "");
// Ime Excela razduženja kao "Preuzmi Excel" u aplikaciji: "2026-11" → "11_studeni 2026..xlsx".
const nazivRazduzenja = (m) => `${m.slice(5, 7)}_${MJESECI_RAZDUZENJA[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}..xlsx`;
// Naziv priloga obračuna za Z: (već očišćen u obracun.js, ovdje još jednom: bez znakova koje Windows ne dopušta, bez točke na početku).
const nazivPrilogaZaZ = (naziv, nastavak) => {
  const osnova = String(naziv || "").normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001F]+/g, "-").replace(/\.(pdf|jpe?g|png)$/i, "").replace(/^[.\s]+/, "").trim().slice(0, 130);
  return `${osnova || "prilog"}.${nastavak}`;
};

// Ime datoteke, oznaka mape i godina za zapis iz baze. Baca grešku 400 s porukom za korisnika kad pravilo ne može vrijediti.
// Vraća { naziv, mapa, godina } (+ projektId za mape u projektu).
function odrediDokument(vrsta, zapis, { projekti = [] } = {}) {
  const broj = String(zapis?.broj || "").trim();
  const nijeBroj = () => greska(400, `${vrstaPo(vrsta)?.opis || "Dokument"} nema ispravan broj (${broj || "prazno"}) — dokument se ne može spremiti na Z:.`);
  const projektPonude = () => {
    const p = zapis?.projektId ? projekti.find((x) => x.id === zapis.projektId) : null;
    if (!p) throw greska(400, `Ponuda ${broj} nije vezana uz projekt — kopija ne može ići u mapu projekta.`);
    return p.id;
  };
  let m;
  switch (vrsta) {
    case "ponuda": {
      if (!(m = broj.match(/^PON-(\d{4})-\d{1,4}(?:_rev\d{1,2})?$/))) throw nijeBroj();
      if (zapis.trziste !== "HR" && zapis.trziste !== "INO") throw greska(400, `Na ponudi ${broj} nije odabrano HR ili INO — odaberite u ponudi, pa ponovno spremite na Z:.`);
      return { naziv: `${broj}.pdf`, mapa: zapis.trziste === "INO" ? "ponudeINO" : "ponudeHR", godina: Number(m[1]) };
    }
    case "ponudaLaser":
      if (!(m = broj.match(/^LAS-(\d{4})-\d{1,4}(?:_rev\d{1,2})?$/))) throw nijeBroj();
      return { naziv: `${broj}.pdf`, mapa: "ponudeLaser", godina: Number(m[1]) };
    case "ponudaProjekt":
      if (!(m = broj.match(/^PON-(\d{4})-\d{1,4}(?:_rev\d{1,2})?$/))) throw nijeBroj();
      return { naziv: `${broj}.pdf`, mapa: "projektNarudzba", godina: Number(m[1]), projektId: projektPonude() };
    case "ponudaLaserProjekt":
      if (!(m = broj.match(/^LAS-(\d{4})-\d{1,4}(?:_rev\d{1,2})?$/))) throw nijeBroj();
      return { naziv: `${broj}.pdf`, mapa: "projektNarudzba", godina: Number(m[1]), projektId: projektPonude() };
    case "upit":
      if (!(m = broj.match(/^(\d{2})-\d{1,4}$/))) throw nijeBroj();
      return { naziv: `Upit ${broj}.pdf`, mapa: "upiti", godina: 2000 + Number(m[1]) };
    case "upitTransport":
      if (!(m = broj.match(/^TU-(\d{4})-\d{1,4}$/))) throw nijeBroj();
      return { naziv: `UPIT ZA TRANSPORT ${broj}.pdf`, mapa: "upitiTransport", godina: Number(m[1]) };
    case "narudzbenica":
      if (!(m = broj.match(/^NAR-(\d{4})-\d{1,4}$/))) throw nijeBroj();
      return { naziv: `Narudžba ${broj}.pdf`, mapa: "nabava", godina: Number(m[1]) };
    case "narudzbaTransport":
      if (!(m = broj.match(/^TN-(\d{4})-\d{1,4}$/))) throw nijeBroj();
      return { naziv: `NARUDŽBA ZA TRANSPORT ${broj}.pdf`, mapa: "narudzbeTransporta", godina: Number(m[1]) };
    case "potvrda":
      // 026-20-AB: godina mape = 2000 + dvije znamenke iz broja
      if (!(m = broj.match(/^0(\d{2})-\d{1,3}-AB$/))) throw nijeBroj();
      return { naziv: `Auftragsbestätigung_ ${broj}.pdf`, mapa: "potvrde", godina: 2000 + Number(m[1]) };
    case "otpremnica":
      if (!(m = broj.match(/^OTP-\d{2}-\d{2}-\d{1,3}\/(\d{2})$/))) throw nijeBroj();
      return { naziv: `${broj.replace("/", "_")}.pdf`, mapa: "otpremnice", godina: 2000 + Number(m[1]) };
    case "cmr": {
      const datum = String(zapis?.datum || "");
      if (!(m = datum.match(/^(\d{4})-(\d{2})-(\d{2})$/))) throw greska(400, `CMR ${broj || ""} nema ispravan datum — PDF se ne može spremiti na Z:.`);
      const ids = Array.isArray(zapis.projektIds) && zapis.projektIds.length ? zapis.projektIds : zapis.projektId ? [zapis.projektId] : [];
      const sifre = [...new Set(ids.map((id) => sifraZaNaziv(projekti.find((p) => p.id === id)?.sifra)).filter(Boolean))];
      const oznaka = sifre.length ? sifre.join("+") : sifraZaNaziv(broj.replace(/\//g, "-"));
      if (!oznaka) throw nijeBroj();
      return { naziv: `${m[1].slice(2)}${m[2]}${m[3]}_CMR_${oznaka}.pdf`.slice(0, 150), mapa: "cmr", godina: Number(m[1]) };
    }
    case "planKupaonica": {
      // naziv kao dosadašnji ručni A3 (Plan_Proizvodnje_08_12_2026_A3.pdf); godina = godina mape u kojoj je plan pronađen, inače godina plana
      if (!(m = String(zapis?.datum || "").match(/^(\d{4})-(\d{2})-(\d{2})$/))) throw greska(400, "Plan nema ispravan datum — PDF se ne može spremiti na Z:.");
      const g = String(zapis?.putanja || "").match(/ECON_(\d{4})/i);
      return { naziv: `Plan_Proizvodnje_${m[3]}_${m[2]}_${m[1]}_A3.pdf`, mapa: "planKupaonica", godina: Number(g ? g[1] : m[1]) };
    }
    case "akonto": {
      // "10/1/3" → Econ_10-1-3_170-330_2026_RzP.pdf (šifra projekta bez "RN "), godina = godina datuma izdavanja avansa.
      if (!(m = broj.replace(/\s*[-/]\s*/g, "/").match(/^(\d{1,6})\/1\/3$/))) throw greska(400, `A-Konto Rechnung nema ispravan broj avansnog računa (${broj || "prazno"}, treba N/1/3) — PDF se ne može spremiti na Z:.`);
      const d = String(zapis?.datum || "").match(/^(\d{4})-\d{2}-\d{2}$/);
      if (!d) throw greska(400, `A-Konto Rechnung ${broj} nema datum izdavanja — PDF se ne može spremiti na Z:.`);
      const rn = String(zapis?.sifra || "").trim().replace(/^RN\s*/i, "").replace(/[^0-9A-Za-z-]/g, "");
      if (!rn) throw greska(400, `A-Konto Rechnung ${broj}: projekt nema šifru — PDF se ne može spremiti na Z:.`);
      return { naziv: `Econ_${m[1]}-1-3_${rn}_${d[1]}_RzP.pdf`, mapa: "predujam", godina: Number(d[1]) };
    }
    case "razduzenje":
      if (!(m = broj.match(MJESEC))) throw greska(400, `Neispravan mjesec razduženja (${broj || "prazno"}).`);
      return { naziv: nazivRazduzenja(broj), mapa: "razduzenja", godina: Number(m[1]) };
    case "obracunProjekt": {
      // zapis = { naziv (naziv priloga), nastavak, datum (datum lista), projektId }; godina = godina lista (za mapu projekta nije bitna)
      const d = String(zapis?.datum || "").match(/^(\d{4})-\d{2}-\d{2}$/);
      if (!zapis?.projektId) throw greska(400, "Prilog obračuna nema projekt.");
      return { naziv: nazivPrilogaZaZ(zapis.naziv, zapis.nastavak || "pdf"), mapa: "projektObracun", godina: d ? Number(d[1]) : new Date().getFullYear(), projektId: zapis.projektId };
    }
    default:
      throw greska(400, "Nepoznata vrsta dokumenta.");
  }
}

const SQL = {
  ukloniCekajuce: "DELETE FROM dokumenti_z WHERE vrsta = $1 AND dokument_id = $2 AND spremljeno_z IS NULL",
  planKupaonica: "SELECT id, naziv AS broj, datum, putanja FROM kupaonice_datoteke WHERE vrsta = 'plan' AND id = $1",
  obracuni: "SELECT projekt_id, podaci, verzija FROM obracun_projekta",
  razduzenjeMjesec: "SELECT kljuc, zakljucano FROM razduzenja WHERE kljuc = $1",
  unos: `INSERT INTO dokumenti_z (id, vrsta, dokument_id, broj, naziv, mapa, godina, nacin, kreirao, kreirao_ime, velicina, pdf, projekt_id, podaci)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)`,
  // F6: isti naziv na Z: već je spremio drugi dokument (npr. obrisan pa ponovno izdan s istim brojem) → nova datoteka ide kao _revN.
  tudiNaziv: "SELECT 1 FROM dokumenti_z WHERE vrsta = $1 AND naziv = $2 AND godina = $3 AND dokument_id <> $4 AND z_status = 'spremljeno' LIMIT 1",
  // Dokument je već jednom bio na Z: (spremljen ili ručno postojao) — razduženje ponovno zaključanog mjeseca ide kao revizija.
  vecNaZ: "SELECT 1 FROM dokumenti_z WHERE vrsta = $1 AND dokument_id = $2 AND spremljeno_z IS NOT NULL LIMIT 1",
  // Ručna revizija istog dokumenta još čeka most (npr. Z: nije spojen) — novi PDF je zamjenjuje, pa i on mora ići kao revizija.
  cekaRevizija: "SELECT 1 FROM dokumenti_z WHERE vrsta = $1 AND dokument_id = $2 AND spremljeno_z IS NULL AND nacin = 'revizija' LIMIT 1",
  stanje: `SELECT DISTINCT ON (dokument_id) dokument_id, id, naziv, mapa, kreirano, kreirao_ime, spremljeno_z, z_putanja, z_greska, z_status, pokusaja
           FROM dokumenti_z WHERE vrsta = $1 AND kreirano > now() - interval '400 days' ORDER BY dokument_id, kreirano DESC`,
  // Ponovni pokušaj zadnjeg nespremljenog reda (most je odustao): brojač pokušaja ispočetka.
  ponovi: `UPDATE dokumenti_z SET pokusaja = 0, z_pokusaj = NULL, z_greska = '', z_status = '' WHERE id = (
             SELECT id FROM dokumenti_z WHERE vrsta = $1 AND dokument_id = $2 ORDER BY kreirano DESC LIMIT 1) AND spremljeno_z IS NULL AND pdf IS NOT NULL`,
  mostCekaju: `SELECT id, vrsta, naziv, mapa, godina, nacin, velicina, projekt_id FROM dokumenti_z
               WHERE spremljeno_z IS NULL AND pdf IS NOT NULL AND pokusaja < ${MAX_POKUSAJA} AND (z_pokusaj IS NULL OR z_pokusaj < now() - interval '10 minutes')
               ORDER BY kreirano LIMIT 20`,
  jedan: "SELECT id, naziv, pdf FROM dokumenti_z WHERE id = $1",
  mostSpremljeno: "UPDATE dokumenti_z SET spremljeno_z = now(), z_putanja = $2, z_status = $3, z_greska = $4, z_pokusaj = now() WHERE id = $1",
  mostGreska: "UPDATE dokumenti_z SET z_greska = $2, z_status = 'greska', z_pokusaj = now(), pokusaja = pokusaja + 1 WHERE id = $1",
  ocisti: `UPDATE dokumenti_z SET pdf = NULL WHERE pdf IS NOT NULL AND spremljeno_z IS NOT NULL AND spremljeno_z < now() - interval '${ZADRZI_PDF_DANA} days'`,
};

// Red za Z: za prilog obračunskog lista (Aufmaßblatt, Abrechnungsblatt, potpisana potvrda) — zove ga obracun.js unutar svoje transakcije
// (client), odmah iza upisa priloga. Uvijek način "revizija": svi prilozi projekta idu u istu mapu pod imenom koje je korisnik dao datoteci
// (npr. "Scan_Bauleitung.pdf" ili "IMG_0001.jpg" s mobitela za više listova), pa datoteka istog imena a drugog sadržaja dobiva _rev1, _rev2…
// (isti sadržaj = postoji); slobodno ime se sprema bez dodatka, a postojeća datoteka se ni tada ne prepisuje. Vraća { id, naziv } ili null.
async function upisiObracunZaZ(client, { projektId, listId, vrsta, naziv, bajtovi, datum, kreirao = null, kreiraoIme = "" }) {
  if (!PRILOZI_OBRACUNA_NA_Z.includes(vrsta) || !Buffer.isBuffer(bajtovi) || !bajtovi.length) return null;
  const nastavak = ["pdf", "jpg", "png"].find((n) => POTPIS[n](bajtovi));
  if (!nastavak || (vrsta !== "potpisano" && nastavak !== "pdf")) return null;
  const dokumentId = `${listId}_${vrsta}`;
  if (!ID_OBLIK.test(dokumentId)) return null;
  const d = odrediDokument("obracunProjekt", { naziv, nastavak, datum, projektId });
  await client.query(SQL.ukloniCekajuce, ["obracunProjekt", dokumentId]);
  const nacin = "revizija";
  const id = crypto.randomUUID();
  await client.query(SQL.unos, [id, "obracunProjekt", dokumentId, "", d.naziv, d.mapa, d.godina, nacin, kreirao, tekst(kreiraoIme, 120), bajtovi.length, bajtovi, d.projektId, JSON.stringify({ listId, vrsta })]);
  return { id, naziv: d.naziv };
}

// Obrisani prilog obračuna (ili prilog obrisanog / vraćenog lista) više ne ide na Z:: uklanja se njegov red koji još čeka most.
// Datoteka koja je već na Z: ostaje (postojeće se na Z: nikad ne briše).
async function ukloniObracunZaZ(db, listId, vrsta) {
  if (!PRILOZI_OBRACUNA_NA_Z.includes(vrsta)) return;
  await db.query(SQL.ukloniCekajuce, ["obracunProjekt", `${listId}_${vrsta}`]);
}

function registrirajDokumenteZ(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, ucitajKljuc, mostAutentikacija, pozicijeNadzor = [] } = d;

  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS dokumenti_z (
        id text PRIMARY KEY, vrsta text NOT NULL, dokument_id text NOT NULL, broj text NOT NULL DEFAULT '', naziv text NOT NULL, mapa text NOT NULL,
        godina integer NOT NULL, nacin text NOT NULL DEFAULT 'novi', kreirano timestamptz NOT NULL DEFAULT now(), kreirao text, kreirao_ime text NOT NULL DEFAULT '',
        velicina integer NOT NULL DEFAULT 0, pdf bytea,
        spremljeno_z timestamptz, z_putanja text NOT NULL DEFAULT '', z_status text NOT NULL DEFAULT '', z_greska text NOT NULL DEFAULT '',
        z_pokusaj timestamptz, pokusaja integer NOT NULL DEFAULT 0)`);
      // Mape u projektu (kopija ponude, Aufmaß/Abrechnung): projekt čiju šifru i "Mapu projekta" most dobiva u trenutku preuzimanja.
      await pool.query("ALTER TABLE dokumenti_z ADD COLUMN IF NOT EXISTS projekt_id text NOT NULL DEFAULT ''");
      await pool.query("ALTER TABLE dokumenti_z ADD COLUMN IF NOT EXISTS podaci jsonb NOT NULL DEFAULT '{}'");
      await pool.query("CREATE INDEX IF NOT EXISTS idx_dokumenti_z_dokument ON dokumenti_z (vrsta, dokument_id, kreirano DESC)");
      await pool.query("CREATE INDEX IF NOT EXISTS idx_dokumenti_z_cekaju ON dokumenti_z (kreirano) WHERE spremljeno_z IS NULL");
      await pool.query("ALTER TABLE dokumenti_z ENABLE ROW LEVEL SECURITY");
      await pool.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON dokumenti_z FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON dokumenti_z FROM authenticated; END IF; END $$");
      const ocisti = () => pool.query(SQL.ocisti).catch(() => {});
      await ocisti();
      setInterval(ocisti, 6 * 60 * 60 * 1000).unref();
    } catch (e) {
      console.error("Greška kod pripreme tablice dokumenata za Z:", e);
    }
  };

  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      console.error("Greška dokumenata za Z:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  const dozvole = async (req) => izracunajDozvoljeneKljuceve(await ucitajPozicijuZaposlenika(req.zaposlenikId));
  const jeNadzor = async (req) => pozicijeNadzor.includes((await ucitajPozicijuZaposlenika(req.zaposlenikId))?.id);
  // Smije li korisnik slati (pisanje = true) ili gledati stanje dokumenata te vrste.
  const smije = async (req, v, pisanje) => {
    // Razduženje: direktor / administrator / prokurist ili pozicija s uključenom karticom (backend/razduzenje.js)
    if (v === VRSTE.razduzenje) return smijeRazduzenje(await ucitajPozicijuZaposlenika(req.zaposlenikId), pozicijeNadzor, { izmjena: !!pisanje });
    if (v.nadzor) return jeNadzor(req);
    const dz = await dozvole(req);
    return (pisanje ? dz.pisivo : dz.citljivo).has(v.kljuc);
  };
  // Avans (A-Konto) po id-u u obračunima projekata → { broj, datum, sifra } za naziv datoteke.
  const avansIzObracuna = async (avansId, projekti) => {
    for (const r of (await pool.query(SQL.obracuni)).rows) {
      const a = (r.podaci?.vorauszahlungen || []).find((x) => x?.id === avansId);
      if (a) return { id: a.id, broj: a.racunBroj || "", datum: a.datum || "", sifra: ((projekti || []).find((p) => p.id === r.projekt_id) || {}).sifra || "" };
    }
    return null;
  };
  // Mjesec razduženja: mora postojati i biti zaključan (Excel na Z: je ono što je zaključano).
  const mjesecRazduzenja = async (mjesec) => {
    if (!MJESEC.test(mjesec)) throw greska(400, "Neispravan mjesec razduženja.");
    const red = (await pool.query(SQL.razduzenjeMjesec, [mjesec])).rows[0];
    if (!red) throw greska(404, "Mjesec razduženja nije pronađen u bazi.");
    if (!red.zakljucano) throw greska(409, "Mjesec razduženja nije zaključan — Excel ide na Z: tek nakon zaključavanja.");
    return { id: mjesec, broj: mjesec };
  };
  const javniRed = (r) => ({
    id: r.id, naziv: r.naziv, mapa: OPIS_MAPE[r.mapa] || r.mapa, kreirano: r.kreirano, kreiraoIme: r.kreirao_ime || "",
    status: r.spremljeno_z ? (r.z_status || "spremljeno") : r.z_greska ? "greska" : "ceka", putanja: r.z_putanja || "", greska: r.z_greska || "",
    odustao: !r.spremljeno_z && Number(r.pokusaja) >= MAX_POKUSAJA,
  });

  // ---------------- Aplikacija ----------------
  // Prima dokument: { vrsta, dokumentId, pdf (base64; za razduženje base64 .xlsx — smije i pod imenom "datoteka"),
  // revizija (true = ručno spremanje izmjene / ponovno zaključan mjesec) }.
  app.post("/api/dokumenti-z", autentikacija, obradi(async (req, res) => {
    const b = req.body || {};
    const v = vrstaPo(b.vrsta);
    if (!v) throw greska(400, "Nepoznata vrsta dokumenta.");
    if (v.posluzitelj) throw greska(400, `${v.opis}: na Z: ga sprema poslužitelj sam (pri spremanju priloga) — ne šalje se iz aplikacije.`);
    if (!ID_OBLIK.test(String(b.dokumentId || ""))) throw greska(400, "Neispravan dokument.");
    if (!(await smije(req, v, true))) throw greska(403, v.nadzor ? `${v.opis} na Z: spremaju samo direktor i glavni administrator.` : `Vaša pozicija nema ovlaštenje za ${v.opis.toLowerCase()}.`);
    const nastavak = v.nastavak || "pdf";
    const sadrzaj = dekodiraj(b.datoteka ?? b.pdf, nastavak);
    if (!sadrzaj) throw greska(400, nastavak === "xlsx" ? "Excel datoteka nije ispravna ili je prevelika (najviše 3,5 MB)." : "PDF nije ispravan ili je prevelik (najviše 3,5 MB).");
    const trebaProjekte = b.vrsta === "cmr" || v.obracun || v.projekt;
    const izApp = !v.tablica && !v.obracun && !v.nadzor;
    const [zapisi, projekti, zaposlenici] = await Promise.all([izApp ? ucitajKljuc(v.kljuc) : null, trebaProjekte ? ucitajKljuc("projekti") : null, ucitajKljuc("zaposlenici")]);
    let zapis;
    if (v.tablica) zapis = (await pool.query(SQL.planKupaonica, [b.dokumentId])).rows[0];
    else if (v.obracun) zapis = await avansIzObracuna(b.dokumentId, projekti);
    else if (v.nadzor) zapis = await mjesecRazduzenja(b.dokumentId);
    else {
      const z = (Array.isArray(zapisi) ? zapisi : []).find((x) => x?.id === b.dokumentId);
      if (v.potvrda) {
        if (z && !String(z.potvrda?.broj || "").trim()) throw greska(404, "Narudžba nema spremljenu potvrdu (AB) — spremite potvrdu pa pokušajte ponovno.");
        zapis = z ? { ...z.potvrda, id: z.id } : null;
      } else zapis = z;
    }
    if (!zapis) throw greska(404, `${v.opis} nije pronađen(a) u bazi — spremite dokument pa pokušajte ponovno.`);
    const { naziv, mapa, godina, projektId = "" } = odrediDokument(b.vrsta, zapis, { projekti: projekti || [] });
    let nacin = b.revizija === true && S_REVIZIJOM_NA_Z.has(b.vrsta) ? "revizija" : "novi";
    // Automatsko spremanje ("novi") ipak ide kao revizija kad: isti naziv na Z: već je spremio drugi dokument (F6); ručna revizija istog
    // dokumenta još čeka most (novi PDF je zamjenjuje — inače bi izmjena završila kao "postoji"); razduženje mjeseca koji je već bio na Z:
    // (ponovno zaključan, bez obzira na to kakvo je stanje zadnjeg zapisa).
    const ima = async (sql, p) => (await pool.query(sql, p)).rowCount > 0;
    if (nacin === "novi" && S_REVIZIJOM_NA_Z.has(b.vrsta) && (
      (await ima(SQL.tudiNaziv, [b.vrsta, naziv, godina, b.dokumentId]))
      || (await ima(SQL.cekaRevizija, [b.vrsta, b.dokumentId]))
      || (b.vrsta === "razduzenje" && (await ima(SQL.vecNaZ, [b.vrsta, b.dokumentId])))
    )) nacin = "revizija";
    const ja = (zaposlenici || []).find((z) => z.id === req.zaposlenikId);
    const id = crypto.randomUUID();
    // Novi dokument istog zapisa zamjenjuje onaj koji još čeka most (npr. dvaput promijenjen status u minuti).
    await pool.query(SQL.ukloniCekajuce, [b.vrsta, b.dokumentId]);
    await pool.query(SQL.unos, [id, b.vrsta, b.dokumentId, tekst(zapis.broj, 60), naziv, mapa, godina, nacin, req.zaposlenikId || null, ja ? `${ja.ime} ${ja.prezime}` : "", sadrzaj.length, sadrzaj, projektId, "{}"]);
    res.json({ ok: true, id, naziv, mapa: OPIS_MAPE[mapa], nacin });
  }));

  // Zadnje stanje spremanja za svaki dokument jedne vrste: { stanje: { <dokumentId>: { status, naziv, putanja, greska, … } } }.
  app.get("/api/dokumenti-z/stanje", autentikacija, obradi(async (req, res) => {
    const v = vrstaPo(req.query.vrsta);
    if (!v) throw greska(400, "Nepoznata vrsta dokumenta.");
    if (!(await smije(req, v, false))) throw greska(403, `Vaša pozicija nema pristup za ${v.opis.toLowerCase()}.`);
    const r = await pool.query(SQL.stanje, [req.query.vrsta]);
    res.json({ stanje: Object.fromEntries(r.rows.map((x) => [x.dokument_id, javniRed(x)])) });
  }));

  // Ponovni pokušaj kad je most odustao (npr. mapa projekta još nije postojala): { vrsta, dokumentId } — isti spremljeni dokument, bez nove
  // izrade (služi i za Aufmaß/Abrechnung koje aplikacija ne šalje).
  app.post("/api/dokumenti-z/ponovi", autentikacija, obradi(async (req, res) => {
    const b = req.body || {};
    const v = vrstaPo(b.vrsta);
    if (!v) throw greska(400, "Nepoznata vrsta dokumenta.");
    if (!ID_OBLIK.test(String(b.dokumentId || ""))) throw greska(400, "Neispravan dokument.");
    if (!(await smije(req, v, true))) throw greska(403, `Vaša pozicija nema ovlaštenje za ${v.opis.toLowerCase()}.`);
    const r = await pool.query(SQL.ponovi, [b.vrsta, b.dokumentId]);
    if (!r.rowCount) throw greska(404, "Nema dokumenta koji čeka spremanje na Z: (već je spremljen ili ga treba ponovno poslati iz aplikacije).");
    res.json({ ok: true });
  }));

  // ---------------- Most (X-Most-Token) ----------------
  // Za mape u projektu most dobiva šifru i upisanu "Mapu projekta" kakve su U TRENUTKU preuzimanja (mapa upisana nakon izrade dokumenta vrijedi).
  app.get("/api/most/dokumenti-z/cekaju", mostAutentikacija, obradi(async (req, res) => {
    const r = await pool.query(SQL.mostCekaju);
    const projekti = r.rows.some((x) => x.projekt_id) ? (await ucitajKljuc("projekti")) || [] : [];
    res.json({ dokumenti: r.rows.map((x) => {
      const d = { id: x.id, vrsta: x.vrsta, naziv: x.naziv, mapa: x.mapa, godina: Number(x.godina), nacin: x.nacin === "revizija" ? "revizija" : "novi", velicina: Number(x.velicina) || 0 };
      if (!x.projekt_id) return d;
      const p = projekti.find((y) => y.id === x.projekt_id) || {};
      return { ...d, projektId: x.projekt_id, sifra: tekst(p.sifra, 60), mapaProjekta: tekst(p.mapa, 400) };
    }) });
  }));
  app.get("/api/most/dokumenti-z/:id", mostAutentikacija, obradi(async (req, res) => {
    if (!ID_OBLIK.test(req.params.id)) throw greska(400, "Neispravan dokument.");
    const red = (await pool.query(SQL.jedan, [req.params.id])).rows[0];
    if (!red || !red.pdf) throw greska(404, "Dokument nije pronađen.");
    res.set({ "Content-Type": CONTENT_TYPE[nastavakImena(red.naziv)], "X-Content-Type-Options": "nosniff" });
    res.send(red.pdf);
  }));
  // Rezultat mosta: spremljeno (nova datoteka), postoji (datoteka istog imena već je bila na Z: — nije prepisana) ili greska.
  app.post("/api/most/dokumenti-z/:id/rezultat", mostAutentikacija, obradi(async (req, res) => {
    if (!ID_OBLIK.test(req.params.id)) throw greska(400, "Neispravan dokument.");
    const b = req.body || {};
    const r = b.status === "spremljeno" || b.status === "postoji"
      ? await pool.query(SQL.mostSpremljeno, [req.params.id, tekst(b.putanja, 500), b.status, tekst(b.poruka, 300)])
      : await pool.query(SQL.mostGreska, [req.params.id, tekst(b.poruka, 300) || "Nepoznata greška."]);
    if (!r.rowCount) throw greska(404, "Dokument nije pronađen.");
    res.json({ ok: true });
  }));

  return { pripremi };
}

module.exports = {
  registrirajDokumenteZ, odrediDokument, dekodirajPdf, dekodiraj, jePdf, upisiObracunZaZ, ukloniObracunZaZ, nazivRazduzenja,
  VRSTE, OPIS_MAPE, S_REVIZIJOM_NA_Z, MAX_PDF, MAX_POKUSAJA, PRILOZI_OBRACUNA_NA_Z,
};
