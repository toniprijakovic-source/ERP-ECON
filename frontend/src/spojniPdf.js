// Uvoz spojnih profila iz PDF nacrta (kartica Spojni u detalju projekta kupaonica).
// Radionički nacrti spojnih profila imaju uz svaki profil malu tablicu: Poz. | Konfiguracija | Material | Težina | Opis | Kom.
// (redoslijed stupaca se razlikuje; na jednoj stranici zna biti više tablica, i na različitim visinama). Čita se tekst PDF-a s
// položajima (pdf.js); tablica se prepoznaje po zaglavlju "Konfiguracija", a vrijednost ide u stupac čije je zaglavlje
// vodoravno najbliže. Nacrti bez takve tablice (npr. "Naziv … / Broj komada …" u zaglavlju lista) čitaju se zamjenskim načinom.
// Sve se prije upisa pokazuje korisniku na provjeru — "-" kao količina i težina koje nema označe se napomenom.
// Čiste funkcije (izvuciSaStranice, izvuciSpojneIzPdfa) testirane su u spojniPdf.test.js; čitanje PDF-a (citajTekstPdfa) samo u pregledniku.

const RE_KONF = /^(konfiguraci[jy]a|konfiguration)$/i;
const RE_KOM = /^(kom\.?|komada|kol\.?|količina|kolicina|anzahl|stk\.?|stück|stueck)$/i;
const RE_TEZ = /^(te[zž]ina|masa|gewicht)(\s*\(kg\))?$/i;
const TOL_RED = 5;          // ista visina zaglavlja (pt)
const TOL_VRIJEDNOST = 7;   // vrijednost u istom retku kao naziv (pt)
const DUBINA_TABLICE = 60;  // koliko ispod zaglavlja se traže retci (pt)

// Broj iz teksta nacrta: "0.11", "2,09kg", "1 234,5"; "-" ili prazno = null.
export function parsirajBroj(t) {
  const s = String(t ?? "").trim().toLowerCase().replace(/\s*kg$/, "").replace(/\s/g, "");
  if (!s || /^[-–—]+$/.test(s)) return null;
  if (!/^\d+([.,]\d+)?$/.test(s)) return null;
  return Number(s.replace(",", "."));
}

const sredina = (i) => i.x + (i.w || 0) / 2;

// stavke = [{ s: tekst, x, y, w }] (y raste prema gore, kao u PDF-u). Vraća [{ naziv, masaJed, kolicina, napomene }].
export function izvuciSaStranice(stavke) {
  const sve = (stavke || []).filter((i) => String(i.s || "").trim()).map((i) => ({ ...i, s: String(i.s).trim() }));
  const konf = sve.filter((i) => RE_KONF.test(i.s)).sort((a, b) => a.x - b.x);
  const rezultat = [];
  konf.forEach((k) => {
    // zaglavlja ove tablice: isti redak, od "Poz." lijevo od Konfiguracije do sljedeće tablice u istom retku
    const sljedeca = konf.find((o) => o !== k && Math.abs(o.y - k.y) <= TOL_RED && o.x > k.x);
    const zaglavlja = sve.filter((i) => Math.abs(i.y - k.y) <= TOL_RED && i.x >= k.x - 40 && (!sljedeca || i.x < sljedeca.x - 40));
    const kom = zaglavlja.find((i) => RE_KOM.test(i.s));
    const tez = zaglavlja.find((i) => RE_TEZ.test(i.s));
    const lijevo = Math.min(...zaglavlja.map((i) => i.x)) - 12;
    const desno = Math.max(...zaglavlja.map((i) => i.x + (i.w || 0))) + 12;
    const stupac = (i) => zaglavlja.reduce((best, z) => (Math.abs(sredina(z) - sredina(i)) < Math.abs(sredina(best) - sredina(i)) ? z : best), zaglavlja[0]);
    const podaci = sve.filter((i) => i.y < k.y - 2 && i.y >= k.y - DUBINA_TABLICE && sredina(i) >= lijevo && sredina(i) <= desno && !zaglavlja.includes(i));
    // retci: tekst u stupcu Konfiguracija, odozgo prema dolje; prestaje na razmaku većem od 30 pt
    const nazivi = podaci.filter((i) => stupac(i) === k).sort((a, b) => b.y - a.y);
    const retci = [];
    nazivi.forEach((n) => { if (!retci.length || retci[retci.length - 1].y - n.y <= 30) retci.push(n); });
    retci.forEach((n, redni) => {
      const uRetku = (z) => (z ? podaci.filter((i) => stupac(i) === z && Math.abs(i.y - n.y) <= TOL_VRIJEDNOST).sort((a, b) => Math.abs(a.y - n.y) - Math.abs(b.y - n.y))[0] : null);
      const vrijednost = (i) => (i && (parsirajBroj(i.s) != null || /^[-–—]+$/.test(i.s)) ? i : null);
      const ki = vrijednost(uRetku(kom)), ti = vrijednost(uRetku(tez));
      // drugi i daljnji redak vrijedi samo s količinom ili težinom u istom retku (inače je to npr. zaglavlje lista ispod tablice)
      if (redni > 0 && !ki && !ti) return;
      const kolicina = ki ? parsirajBroj(ki.s) : null;
      const masaJed = ti ? parsirajBroj(ti.s) : null;
      const napomene = [];
      if (!kom) napomene.push("tablica nema stupac Kom.");
      else if (kolicina == null) napomene.push(ki ? `količina "${ki.s}" — nije upisana` : "količina nije pronađena");
      if (!tez) napomene.push("tablica nema stupac Težina");
      else if (masaJed == null) napomene.push("težina nije upisana");
      rezultat.push({ naziv: n.s, masaJed, kolicina: kolicina != null && Number.isInteger(kolicina) ? kolicina : kolicina != null ? Math.round(kolicina) : null, napomene });
    });
  });
  if (rezultat.length) return rezultat;
  // Zamjenski način: zaglavlje lista s "Naziv" (vrijednost ispod) i "Broj komada" (vrijednost desno u istom retku).
  const desnoOd = (oznaka) => sve.filter((i) => Math.abs(i.y - oznaka.y) <= TOL_RED && i.x > oznaka.x + (oznaka.w || 0) - 2).sort((a, b) => a.x - b.x)[0];
  const bk = sve.find((i) => /^broj komada$/i.test(i.s));
  const nz = sve.find((i) => /^naziv$/i.test(i.s));
  const tz = sve.find((i) => RE_TEZ.test(i.s));
  const ispod = nz ? sve.filter((i) => i !== nz && i.y < nz.y && nz.y - i.y <= 25 && Math.abs(i.x - nz.x) <= 20).sort((a, b) => b.y - a.y)[0] : null;
  if (!bk && !ispod) return [];
  const kolicina = bk ? parsirajBroj(desnoOd(bk)?.s) : null;
  const masaJed = tz ? parsirajBroj(desnoOd(tz)?.s) : null;
  const napomene = ["nacrt bez tablice profila — pročitano iz zaglavlja lista, provjeri"];
  if (kolicina == null) napomene.push("količina nije pronađena");
  if (masaJed == null) napomene.push("težina nije upisana");
  return [{ naziv: ispod?.s || "", masaJed, kolicina, napomene }];
}

// stranice = [{ broj, stavke }] jednog PDF-a. Vraća retke s izvorom ("datoteka.pdf, str. 2").
export function izvuciSpojneIzPdfa(stranice, datoteka) {
  const retci = [];
  (stranice || []).forEach((st) => izvuciSaStranice(st.stavke).forEach((r) => retci.push({ ...r, izvor: `${datoteka}${(stranice || []).length > 1 ? `, str. ${st.broj}` : ""}` })));
  return retci;
}

// Prijedlog uvoza: isti naziv iz više PDF-ova označi se (prvi ostaje odabran); postojeći profil projekta istog naziva se
// ažurira (nova količina i masa ako je pročitana), ne duplira. Redak je odabran ako ima naziv i količinu > 0.
export function prijedlogUvoza(retci, postojeci = []) {
  const norm = (t) => String(t || "").toLowerCase().replace(/\s+/g, " ").trim();
  const vidjeni = new Set();
  return (retci || []).map((r, i) => {
    const kljuc = norm(r.naziv);
    const dvostruko = kljuc && vidjeni.has(kljuc);
    if (kljuc) vidjeni.add(kljuc);
    const postoji = (postojeci || []).find((p) => norm(p.naziv) === kljuc);
    const napomene = [...(r.napomene || []), ...(dvostruko ? ["isti naziv već je u popisu (drugi PDF) — provjeri"] : []), ...(postoji ? [`već postoji u projektu (${postoji.kolicina} kom) — ažurira se`] : [])];
    return { kljuc: `u${i}`, naziv: r.naziv || "", masaJed: r.masaJed ?? "", kolicina: r.kolicina ?? "", izvor: r.izvor || "", napomene, odabran: !!kljuc && Number(r.kolicina) > 0 && !dvostruko };
  });
}

// Spajanje odabranih redaka u popis spojnih profila projekta (isti naziv = ažuriranje). noviId() daje id novog retka.
export function spojiUvoz(postojeci, odabrani, noviId) {
  const norm = (t) => String(t || "").toLowerCase().replace(/\s+/g, " ").trim();
  const broj = (x) => { const n = Number(String(x ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
  const rez = [...(postojeci || [])];
  let dodano = 0, azurirano = 0;
  (odabrani || []).forEach((r) => {
    const naziv = String(r.naziv || "").trim();
    if (!naziv) return;
    const i = rez.findIndex((p) => norm(p.naziv) === norm(naziv));
    const masa = broj(r.masaJed), kol = broj(r.kolicina);
    if (i >= 0) { rez[i] = { ...rez[i], ...(masa > 0 ? { masaJed: masa } : {}), kolicina: kol }; azurirano++; }
    else { rez.push({ id: noviId(), naziv, masaJed: masa, kolicina: kol }); dodano++; }
  });
  return { spojniProfili: rez, dodano, azurirano };
}

// Čitanje teksta PDF-a u pregledniku (pdf.js se učitava tek ovdje, da ne povećava glavni paket aplikacije).
export async function citajTekstPdfa(podaci) {
  const [pdfjs, radnik] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.min.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = radnik.default;
  const zadatak = pdfjs.getDocument({ data: podaci, isEvalSupported: false });
  const stranice = [];
  try {
    const doc = await zadatak.promise;
    for (let n = 1; n <= doc.numPages; n++) {
      const stranica = await doc.getPage(n);
      const tekst = await stranica.getTextContent();
      stranice.push({ broj: n, stavke: tekst.items.filter((i) => i.str && i.str.trim()).map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width })) });
    }
  } finally { await zadatak.destroy(); }
  return stranice;
}
