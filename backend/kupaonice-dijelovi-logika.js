// Gotovost dijelova kupaonica (bez baze, za testove): proizvodni broj (PB) = pod + komplet stranica (MK-1 … MK-n) + krov.
// Svaki dio ima svoju naljepnicu s QR-om; skeniranje upisuje događaj u tablicu kupaonice_dijelovi (kupaonice-dijelovi.js).
// Iz događaja poslužitelj postavlja "spremno za otpremu" (isporuceno) na retku isporuke PB-a:
//   pod      → spreman kad je skeniran POD;
//   komplet  → spreman kad su skenirane SVE stranice (MK-1 … MK-n, n = brojStranica tipa kompleta, zadano 4); krov NIJE uvjet
//              (krov se isporučuje kasnije, skupno, bez otpremnice — samo evidencija "krov isporučen").
// Ručna kvačica i dalje postoji; svaka promjena kvačice dobiva pečat (spremnoVrijeme, spremnoTko, spremnoIzvor) koji štiti od starih prozora.

const MAX_STRANICA = 9;
const DIJELOVI = ["pod", ...Array.from({ length: MAX_STRANICA }, (_, i) => `s${i + 1}`), "krov"];
const VRSTE = ["gotovo", "isporuceno"]; // isporuceno samo za krov
const GRUPA_POD = "stavkePod";
const GRUPA_KOMPLET = "stavkeKomplet";

const jeDio = (d) => DIJELOVI.includes(d);
// Na koji redak isporuke PB-a utječe dio: pod → pod, stranice → komplet; krov ne utječe ni na što.
const grupaDijela = (d) => (d === "pod" ? GRUPA_POD : /^s\d$/.test(d || "") ? GRUPA_KOMPLET : "");
const brojStranica = (stavka) => { const n = Number(stavka?.brojStranica); return Number.isInteger(n) && n >= 1 && n <= MAX_STRANICA ? n : 4; };
const kompletPB = (projekt, pb) => (projekt?.stavkeKomplet || []).find((s) => s.id === pb?.stranicaId) || null;

// Dijelovi koji postoje za PB: pod (ako PB ima pod), stranice s1…sn i krov (ako PB ima komplet).
function dijeloviPB(projekt, pb) {
  const out = [];
  if (pb?.podId) out.push("pod");
  if (pb?.stranicaId) { const n = brojStranica(kompletPB(projekt, pb)); for (let i = 1; i <= n; i++) out.push(`s${i}`); out.push("krov"); }
  return out;
}

// Provjera jednog zahtjeva za upis; vraća poruku greške ili "".
function provjeriZapis(projekt, z) {
  if (!projekt) return "Projekt nije pronađen.";
  if (!projekt.koristiNormativ) return "Projekt nije tipski projekt kupaonica.";
  const pb = (projekt.proizvodniBrojevi || []).find((x) => x.id === z.pbId);
  if (!pb) return "Proizvodni broj nije pronađen (možda je obrisan) — ispišite novu naljepnicu.";
  if (!VRSTE.includes(z.vrsta)) return "Nepoznata vrsta zapisa.";
  if (z.vrsta === "isporuceno" && z.dio !== "krov") return "Isporuka se zasebno bilježi samo za krov.";
  if (!dijeloviPB(projekt, pb).includes(z.dio)) return z.dio && z.dio.startsWith("s") ? `Tip kompleta ima ${brojStranica(kompletPB(projekt, pb))} stranica — ova naljepnica ne odgovara.` : "Taj dio ne postoji za ovaj proizvodni broj.";
  return "";
}

// Postavi isporuceno na retke isporuke PB-ova prema aktivnim događajima. Mijenja samo retke koji nisu na otpremnici ni zatvoreni;
// skida kvačicu samo ako ju je postavilo skeniranje (spremnoIzvor "sken") — ručno označeno ostaje. Ručno SKINUTA kvačica (npr. oštećena
// stranica) ne vraća se sama: tek novi sken te grupe, upisan nakon ručne promjene.
// aktivni = događaji (neponišteni) tog projekta: [{ pbId, dio, vrsta, operaterIme, upisao, upisaoId, upisano }]
// ciljevi = [{ pbId, grupa }] (grupa stavkePod/stavkeKomplet) ili samo pbId (obje grupe)
function primijeniGotovost(projekt, aktivni, ciljevi, { vrijeme, tko = "", tkoId = "" } = {}) {
  const cilj = new Set((ciljevi || []).flatMap((c) => (typeof c === "string" ? [`${c}|${GRUPA_POD}`, `${c}|${GRUPA_KOMPLET}`] : [`${c.pbId}|${c.grupa}`])));
  const gotovo = new Map(); // `${pbId}|${dio}` → događaj
  for (const d of aktivni || []) if (d.vrsta === "gotovo") gotovo.set(`${d.pbId}|${d.dio}`, d);
  const promjene = [];
  const isporuke = (projekt.isporuke || []).map((i) => {
    if (!i || !cilj.has(`${i.proizvodniBrojId}|${i.grupa}`)) return i;
    if (i.uOtpremniciId || i.zatvorenoBezOtpremnice) return i;
    const pb = (projekt.proizvodniBrojevi || []).find((x) => x.id === i.proizvodniBrojId);
    if (!pb) return i;
    let zeli, zadnji = null;
    if (i.grupa === GRUPA_POD) { zadnji = gotovo.get(`${pb.id}|pod`) || null; zeli = !!zadnji; }
    else {
      const n = brojStranica(kompletPB(projekt, pb));
      const ds = Array.from({ length: n }, (_, k) => gotovo.get(`${pb.id}|s${k + 1}`));
      zeli = ds.every(Boolean);
      zadnji = zeli ? ds.reduce((a, b) => (String(b.upisano || "") > String(a.upisano || "") ? b : a)) : null;
    }
    const rucnoSkinuto = i.spremnoIzvor === "rucno" && !i.isporuceno && i.spremnoVrijeme && (!zadnji || String(zadnji.upisano || "") <= String(i.spremnoVrijeme));
    if (zeli && !i.isporuceno && !rucnoSkinuto) {
      promjene.push({ isporukaId: i.id, pbId: pb.id, grupa: i.grupa, isporuceno: true });
      return { ...i, isporuceno: true, spremnoVrijeme: vrijeme, spremnoTko: zadnji?.operaterIme || zadnji?.upisao || tko, spremnoTkoId: zadnji?.upisaoId || tkoId, spremnoIzvor: "sken" };
    }
    if (!zeli && i.isporuceno && i.spremnoIzvor === "sken") {
      promjene.push({ isporukaId: i.id, pbId: pb.id, grupa: i.grupa, isporuceno: false });
      return { ...i, isporuceno: false, spremnoVrijeme: vrijeme, spremnoTko: tko, spremnoTkoId: tkoId, spremnoIzvor: "sken" };
    }
    return i;
  });
  return { projekt: promjene.length ? { ...projekt, isporuke } : projekt, promjene };
}

// Zaštita od zastarjelih prozora (poziva server.js pri spremanju projekta, uz zadrziPlanskeDatume).
// Redak čiji je pečat u bazi noviji od pečata koji šalje prozor zadržava isporuceno i pečat iz baze (prozor nije vidio tu promjenu).
// Inače, ako se isporuceno stvarno promijenilo, poslužitelj stavlja novi pečat (vrijeme, tko, "rucno").
// Iznimka: ista osoba unutar 2 min mijenja kvačicu koju je sama ručno postavila (brzi klik pa ispravak, prije nego odgovor stigne u preglednik).
const BRZI_ISPRAVAK_MS = 2 * 60000;
function zadrziSpremno(stari, novi, { vrijeme, tko = "", tkoId = "" } = {}) {
  if (!novi || typeof novi !== "object" || !Array.isArray(novi.isporuke)) return novi;
  const poId = new Map(((stari && Array.isArray(stari.isporuke)) ? stari.isporuke : []).filter((i) => i?.id).map((i) => [i.id, i]));
  let promjena = false;
  const isporuke = novi.isporuke.map((i) => {
    if (!i || typeof i !== "object") return i;
    const s = poId.get(i.id);
    const brziIspravak = s && s.spremnoIzvor === "rucno" && tkoId && s.spremnoTkoId === tkoId && Date.parse(vrijeme) - Date.parse(s.spremnoVrijeme) < BRZI_ISPRAVAK_MS;
    if (s && s.spremnoVrijeme && !brziIspravak && String(i.spremnoVrijeme || "") < String(s.spremnoVrijeme)) {
      if (!!i.isporuceno === !!s.isporuceno && i.spremnoVrijeme === s.spremnoVrijeme && i.spremnoTko === s.spremnoTko && i.spremnoIzvor === s.spremnoIzvor) return i;
      promjena = true;
      return { ...i, isporuceno: !!s.isporuceno, spremnoVrijeme: s.spremnoVrijeme, spremnoTko: s.spremnoTko || "", spremnoTkoId: s.spremnoTkoId || "", spremnoIzvor: s.spremnoIzvor || "" };
    }
    if (s ? !!i.isporuceno !== !!s.isporuceno : !!i.isporuceno) {
      promjena = true;
      return { ...i, spremnoVrijeme: vrijeme, spremnoTko: tko, spremnoTkoId: tkoId, spremnoIzvor: "rucno" };
    }
    return i;
  });
  return promjena ? { ...novi, isporuke } : novi;
}

module.exports = { DIJELOVI, VRSTE, MAX_STRANICA, GRUPA_POD, GRUPA_KOMPLET, grupaDijela, jeDio, brojStranica, dijeloviPB, provjeriZapis, primijeniGotovost, zadrziSpremno };
