// Tipski projekti (kupaonice po normativu): na otpremnici piše naziv stavke NARUDŽBE kupca, a u praćenju proizvodnje i dalje naziv tipa iz
// Typenaufstellunga (npr. "2B KU EG"). Odluka vlasnika 22.12.2026. (OTP-18-12-1/26, RN 180-76).
//  • Tip je povezan sa stavkom narudžbe preko izNarudzbeId (uvoz iz narudžbe). Tipovi bez veze — varijante koje narudžba ne razlikuje
//    (EG, KU…) — povezuju se sami: stavka narudžbe iste vrste (pod / stranica) čiji je tip najdulji početak naziva tipa ("2B KU EG" → "2B",
//    "2B GS EG" → "2B GS"), ali SAMO ako zbroj komada svih tipova te stavke točno odgovara naručenoj količini; inače tip ostaje sa svojim nazivom.
//  • Svaki tip i dalje ima svoj redak na otpremnici (kontrola "ne više od naručenog" radi po tipu); redak nosi naziv iz narudžbe i oznaku
//    tipa (tip), a tek ispis spaja retke iste stavke narudžbe u jedan, sa zbrojem i internim tipovima sitno ispod naziva.

const vrstaGrupe = (grupa) => (grupa === "stavkePod" ? "pod" : "stranica");

// Riječi tipa: mala slova, bez "Typ/Type/Tip", bez oznake u zagradi, crtica = razmak; vrsta (pod / stranica / komplet) odvojena s početka.
export function rijeciNaziva(t) {
  const s = String(t || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[—–_-]+/g, " ").replace(/\b(typ|type|tip)\b/g, " ").replace(/\s+/g, " ").trim();
  const m = s.match(/^(pod|komplet|stranica|stranice)\s+(.*)$/);
  const vrsta = m ? (m[1] === "pod" ? "pod" : "stranica") : "";
  return { vrsta, rijeci: (m ? m[2] : s).split(" ").filter(Boolean) };
}
const pocinjeS = (rijeci, pocetak) => pocetak.length > 0 && pocetak.length <= rijeci.length && pocetak.every((r, i) => rijeci[i] === r);

// Map "grupa|stavkaId" → stavka narudžbe (za sve tipove projekta koji imaju stavku narudžbe).
export function vezeTipovaNaNarudzbu(projekt, narudzbeProjekta = []) {
  const stavkeNarudzbe = (narudzbeProjekta || []).flatMap((n) => n.stavke || []);
  const poId = new Map(stavkeNarudzbe.filter((s) => s.id).map((s) => [s.id, s]));
  const tipovi = ["stavkePod", "stavkeKomplet"].flatMap((grupa) => (projekt?.[grupa] || []).map((t) => ({ grupa, t })));
  const veze = new Map();
  const auto = new Map(); // kljuc tipa → stavka narudžbe za varijantu (samo prijedlog, provjerava se zbroj)
  tipovi.forEach(({ grupa, t }) => {
    const kljuc = `${grupa}|${t.id}`;
    if (t.izNarudzbeId && poId.has(t.izNarudzbeId)) { veze.set(kljuc, poId.get(t.izNarudzbeId)); return; }
    const rt = rijeciNaziva(t.oznaka).rijeci;
    let najbolja = null, duljina = 0;
    stavkeNarudzbe.forEach((sn) => {
      const rn = rijeciNaziva(sn.naziv);
      if (rn.vrsta && rn.vrsta !== vrstaGrupe(grupa)) return;
      if (pocinjeS(rt, rn.rijeci) && rn.rijeci.length > duljina) { najbolja = sn; duljina = rn.rijeci.length; }
    });
    // Isti naziv kao stavka narudžbe (sve riječi jednake) = ista stavka, bez provjere zbroja; varijanta (dulji naziv) ide na provjeru zbroja.
    if (najbolja && duljina === rt.length) veze.set(kljuc, najbolja);
    else if (najbolja) auto.set(kljuc, najbolja);
  });
  // Automatska veza vrijedi samo kad zbroj komada svih tipova te stavke narudžbe točno daje naručenu količinu.
  const komadaTipa = new Map(tipovi.map(({ grupa, t }) => [`${grupa}|${t.id}`, Number(t.komada) || 0]));
  const zbroj = new Map();
  [...veze, ...auto].forEach(([kljuc, sn]) => zbroj.set(sn.id, (zbroj.get(sn.id) || 0) + (komadaTipa.get(kljuc) || 0)));
  auto.forEach((sn, kljuc) => {
    const naruceno = Number(String(sn.kolicina ?? "").replace(",", ".")) || 0;
    if (naruceno > 0 && Math.abs((zbroj.get(sn.id) || 0) - naruceno) < 1e-9) veze.set(kljuc, sn);
  });
  return veze;
}

// Naziv retka otpremnice za tip: { naziv, tip } — naziv iz narudžbe ako je tip povezan, inače "Pod — 2A" / "Stranica — 2B EG".
export function nazivTipaNaOtpremnici(veze, projekt, grupa, stavkaId) {
  const t = (projekt?.[grupa] || []).find((s) => s.id === stavkaId);
  const oznaka = String(t?.oznaka || "").trim() || "(bez oznake)";
  const sn = veze?.get(`${grupa}|${stavkaId}`);
  return { naziv: sn?.naziv || `${grupa === "stavkePod" ? "Pod" : "Stranica"} — ${oznaka}`, tip: oznaka };
}

// Interni tipovi vrijedni prikaza: ako su svi isti kao naziv iz narudžbe (iste riječi), ne ponavljaju se.
export function tipoviZaPrikaz(naziv, tipovi = []) {
  const rn = rijeciNaziva(naziv).rijeci.join(" ");
  return (tipovi || []).some((t) => rijeciNaziva(t).rijeci.join(" ") !== rn) ? tipovi : [];
}

// Redovi za ispis otpremnice: retci s oznakom tipa (tip) i istim nazivom spajaju se u jedan — zbrojena količina, tipovi ispod naziva
// (samo ako se razlikuju od naziva iz narudžbe).
// Ostali retci (obične otpremnice, slobodne stavke, stare otpremnice bez tipa) ostaju kakvi jesu. Vraća [{ ...stavka, indeksi, tipovi }].
export function redoviZaIspis(stavke = []) {
  const izlaz = [];
  const poNazivu = new Map();
  (stavke || []).forEach((s, i) => {
    if (!s?.tip) { izlaz.push({ ...s, indeksi: [i], tipovi: [] }); return; }
    const kljuc = `${s.naziv}|${s.jm || ""}`;
    const red = poNazivu.get(kljuc);
    if (red) {
      red.kolicina = Math.round(((Number(red.kolicina) || 0) + (Number(s.kolicina) || 0)) * 1000) / 1000;
      red.indeksi.push(i);
      if (!red.tipovi.includes(s.tip)) red.tipovi.push(s.tip);
      if (s.opis && !String(red.opis || "").includes(s.opis)) red.opis = [red.opis, s.opis].filter(Boolean).join("\n");
      return;
    }
    const novi = { ...s, kolicina: Number(s.kolicina) || 0, indeksi: [i], tipovi: [s.tip] };
    poNazivu.set(kljuc, novi);
    izlaz.push(novi);
  });
  izlaz.forEach((r) => { r.tipovi = tipoviZaPrikaz(r.naziv, r.tipovi); });
  return izlaz;
}

// Tekst internih tipova ispod naziva ("Tip / Typ: 2A, 2A EG").
export const tekstTipova = (tipovi) => ((tipovi || []).length ? `Tip / Typ: ${tipovi.join(", ")}` : "");
