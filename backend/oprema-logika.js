// Strojevi i alat (oprema.js): čista logika bez baze — provjera i čišćenje podataka stavke, inventarni broj, razlike za povijest.
// Isti popisi statusa i vrsta su u frontend/src/strojeviAlat.js.

const VRSTE = ["stroj", "alat"];
const STATUSI = ["ispravan", "kvar", "interni_servis", "vanjski_servis", "rashodovan"];
const NAZIV_STATUSA = { ispravan: "Ispravan", kvar: "Prijavljen kvar", interni_servis: "Interni servis", vanjski_servis: "Vanjski servis", rashodovan: "Rashodovan" };

// Polja u "podaci" (jsonb). Sve je tekst, osim datuma (YYYY-MM-DD) koji se provjeravaju; datum nabave smije biti i samo godina (stari upisi iz Excela).
const POLJA_TEKST = {
  naziv: 200, skupina: 60, sifra: 30, proizvodjac: 80, tip: 80, kapacitet: 120, tvornickiBroj: 60, godinaProizvodnje: 10,
  dobavljac: 120, dokument: 120, zaduzenId: 60, lokacija: 80, napomena: 1000, brojUvjerenja: 60, atest: 60, vrstaPregleda: 80,
};
const POLJA_DATUM = ["garancijaDo", "rokPregleda", "rashodovanDatum"];
const NAZIV_POLJA = {
  inv: "Inventarni broj", vrsta: "Vrsta", naziv: "Naziv", skupina: "Skupina", sifra: "Šifra robe", proizvodjac: "Proizvođač", tip: "Tip", kapacitet: "Kapacitet",
  tvornickiBroj: "Tvornički broj", godinaProizvodnje: "Godina proizvodnje", datumNabave: "Datum nabave", dobavljac: "Nabavljeno od", dokument: "Račun / otpremnica",
  garancijaDo: "Garancija do", napomena: "Napomena", brojUvjerenja: "Broj uvjerenja", atest: "Atest", vrstaPregleda: "Vrsta pregleda", rokPregleda: "Rok pregleda",
  rashodovanDatum: "Datum rashoda",
};

const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
const jeDatum = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// Inventarni broj: tekst (ima ih i s slovima, npr. G7, F35), najviše 20 znakova; uspoređuje se bez razlike velikih/malih slova (više razmaka = jedan).
const MAX_INV = 20;
const normInv = (v) => tekst(v, 100);
const kljucInv = (v) => normInv(v).toUpperCase().replace(/\s+/g, " ");

// Vraća { podaci } ili { greska }. Nepoznata polja se odbacuju.
function ocistiPodatke(ulaz) {
  const p = ulaz && typeof ulaz === "object" && !Array.isArray(ulaz) ? ulaz : {};
  const van = {};
  for (const [k, max] of Object.entries(POLJA_TEKST)) { const v = tekst(p[k], max); if (v) van[k] = v; }
  for (const k of POLJA_DATUM) {
    const v = tekst(p[k], 10);
    if (!v) continue;
    if (!jeDatum(v)) return { greska: `${NAZIV_POLJA[k]}: neispravan datum.` };
    van[k] = v;
  }
  const dn = tekst(p.datumNabave, 10);
  if (dn) {
    if (!/^\d{4}$/.test(dn) && !jeDatum(dn)) return { greska: "Datum nabave: upišite datum ili samo godinu." };
    van.datumNabave = dn;
  }
  if (!van.naziv) return { greska: "Upišite naziv." };
  return { podaci: van };
}

// Cijela stavka iz zahtjeva (nova ili izmijenjena): { stavka: { inv, vrsta, status, podaci } } ili { greska }.
function provjeriStavku(ulaz) {
  const b = ulaz && typeof ulaz === "object" ? ulaz : {};
  const inv = normInv(b.inv);
  if (!inv) return { greska: "Upišite inventarni broj." };
  if (inv.length > MAX_INV) return { greska: `Inventarni broj može imati najviše ${MAX_INV} znakova.` };
  if (!VRSTE.includes(b.vrsta)) return { greska: "Odaberite stroj ili alat." };
  const status = b.status == null || b.status === "" ? "ispravan" : b.status;
  if (!STATUSI.includes(status)) return { greska: "Neispravan status." };
  const r = ocistiPodatke(b.podaci);
  if (r.greska) return r;
  if (status !== "rashodovan") delete r.podaci.rashodovanDatum;
  return { stavka: { inv, vrsta: b.vrsta, status, podaci: r.podaci } };
}

// Sljedeći slobodni inventarni broj: najveći brojčani + 1 (oznake sa slovima se preskaču).
function sljedeciBroj(invovi) {
  const brojevi = (invovi || []).map((x) => normInv(x)).filter((x) => /^\d+$/.test(x)).map(Number);
  return String((brojevi.length ? Math.max(...brojevi) : 0) + 1);
}

// Događaji za povijest kad se stavka promijeni: status, zaduženje i ostale izmjene polja (staro → novo).
// imeZaposlenika(id) vraća ime ili "".
function dogadajiPromjene(staro, novo, imeZaposlenika = () => "", napomena = "") {
  const d = [];
  const sp = staro.podaci || {};
  const np = novo.podaci || {};
  if (staro.status !== novo.status) d.push({ vrsta: "status", opis: `Status: ${NAZIV_STATUSA[staro.status] || staro.status} → ${NAZIV_STATUSA[novo.status] || novo.status}${napomena ? ` — ${napomena}` : ""}`, podaci: { od: staro.status, na: novo.status, napomena } });
  const zad = (p) => [p.zaduzenId ? imeZaposlenika(p.zaduzenId) || "nepoznat radnik" : "", p.lokacija || ""].filter(Boolean).join(", ") || "nitko";
  if ((sp.zaduzenId || "") !== (np.zaduzenId || "") || (sp.lokacija || "") !== (np.lokacija || "")) {
    d.push({ vrsta: "zaduzenje", opis: `Zaduženje: ${zad(sp)} → ${zad(np)}`, podaci: { odId: sp.zaduzenId || "", naId: np.zaduzenId || "", odLokacija: sp.lokacija || "", naLokacija: np.lokacija || "" } });
  }
  const polja = [];
  if (staro.inv !== novo.inv) polja.push(["inv", staro.inv, novo.inv]);
  if (staro.vrsta !== novo.vrsta) polja.push(["vrsta", staro.vrsta, novo.vrsta]);
  const kljucevi = new Set([...Object.keys(sp), ...Object.keys(np)]);
  kljucevi.delete("zaduzenId");
  kljucevi.delete("lokacija");
  if (staro.status !== novo.status) kljucevi.delete("rashodovanDatum"); // datum rashoda ide uz promjenu statusa
  for (const k of kljucevi) if ((sp[k] || "") !== (np[k] || "")) polja.push([k, sp[k] || "", np[k] || ""]);
  if (polja.length) d.push({ vrsta: "izmjena", opis: `Izmijenjeno: ${polja.map(([k]) => NAZIV_POLJA[k] || k).join(", ")}`, podaci: { polja: polja.map(([k, od, na]) => ({ polje: k, od, na })) } });
  return d;
}

// Smije li se radnik (novo) zadužiti: postoji, nije neaktivan ni račun stanice i nije otišao prije danas (YYYY-MM-DD).
const mozeSeZaduziti = (z, danas) => !!z && z.status !== "Neaktivan" && z.status !== "Stanica" && !(z.datumOdlaska && z.datumOdlaska < danas);

// ---------------- Održavanje: zahvati na stroju / alatu (tablica oprema_servisi) ----------------
// Upisuje ih radnik održavanja na kiosku (karticom) ili skladištar / voditelj u ERP-u (i vanjski servis s troškom).
const VRSTE_SERVISA = ["popravak", "odrzavanje", "vanjski"];
const NAZIV_VRSTE_SERVISA = { popravak: "Popravak", odrzavanje: "Redovno održavanje", vanjski: "Vanjski servis" };
// Stanje nakon zahvata → novi status stavke (null = bez promjene). "treba_vanjski" (kiosk) ostavlja stavku kao prijavljen kvar — u servis je šalje skladištar.
const STATUS_NAKON = { "": null, ispravan: "ispravan", interni_servis: "interni_servis", treba_vanjski: "kvar", kvar: "kvar", vanjski_servis: "vanjski_servis" };
const NAZIV_STANJA_NAKON = { "": "Bez promjene", ispravan: "Ispravan", interni_servis: "Još u popravku", treba_vanjski: "Treba vanjski servis", kvar: "Prijavljen kvar", vanjski_servis: "Na vanjskom servisu" };
const KIOSK_STANJA = ["ispravan", "interni_servis", "treba_vanjski"];
const MAX_SATI_KIOSK = 24;
const MAX_SATI_ERP = 500;
const MAX_TROSAK = 10000000;
const satiTekst = (s) => String(Math.round(Number(s) * 100) / 100).replace(".", ",");

// Zahvat iz zahtjeva: { servis } ili { greska }. Na kiosku: samo popravak / održavanje, 0,5–24 h u koracima od pola sata, datum = danas,
// obavezan odgovor o dijelovima i stanje nakon. U ERP-u: i vanjski servis (serviser obavezan, sati smiju biti 0), datum do danas, trošak, račun.
function provjeriServis(ulaz, { kiosk = false, danas } = {}) {
  const b = ulaz && typeof ulaz === "object" && !Array.isArray(ulaz) ? ulaz : {};
  const vrsta = b.vrsta;
  if (!VRSTE_SERVISA.includes(vrsta) || (kiosk && vrsta === "vanjski")) return { greska: "Odaberite vrstu zahvata." };
  const sati = typeof b.sati === "number" ? b.sati : typeof b.sati === "string" && b.sati.trim() ? Number(b.sati.replace(",", ".")) : vrsta === "vanjski" ? 0 : NaN;
  if (!Number.isFinite(sati) || sati < 0 || sati > (kiosk ? MAX_SATI_KIOSK : MAX_SATI_ERP)) return { greska: "Neispravan broj sati." };
  if (kiosk ? sati * 2 !== Math.round(sati * 2) : sati * 4 !== Math.round(sati * 4)) return { greska: kiosk ? "Sati se upisuju u koracima od pola sata." : "Sati se upisuju na četvrt sata (npr. 1,25)." };
  if (vrsta !== "vanjski" && sati <= 0) return { greska: "Upišite utrošene sate." };
  if (kiosk && b.dijelovi !== true && b.dijelovi !== false) return { greska: "Odgovorite jesu li ugrađeni dodatni dijelovi." };
  const dijelovi = b.dijelovi === true;
  const dijeloviOpis = dijelovi ? tekst(b.dijeloviOpis, 300) : "";
  if (dijelovi && !dijeloviOpis) return { greska: "Upišite koji su dijelovi ugrađeni." };
  const stanjeNakon = b.stanjeNakon == null ? "" : String(b.stanjeNakon);
  if (!(stanjeNakon in STATUS_NAKON) || (kiosk && !KIOSK_STANJA.includes(stanjeNakon))) return { greska: "Odaberite stanje nakon zahvata." };
  const servis = { vrsta, sati, dijelovi, dijeloviOpis, opis: tekst(b.opis, 300), stanjeNakon, datum: danas, trosak: null, dobavljac: "", racun: "", zaposlenikId: "" };
  if (kiosk) return { servis };
  const datum = tekst(b.datum, 10) || danas;
  if (!jeDatum(datum)) return { greska: "Neispravan datum zahvata." };
  if (danas && datum > danas) return { greska: "Datum zahvata ne može biti u budućnosti." };
  servis.datum = datum;
  // trošak i račun samo uz vanjski servis; "1.234,50" (hrvatski zapis, sa zarezom) ili "1234.50" (bez zareza točka je decimalna)
  if (vrsta === "vanjski" && b.trosak != null && String(b.trosak).trim() !== "") {
    const s = String(b.trosak).trim().replace(/\s/g, "");
    const t = typeof b.trosak === "number" ? b.trosak : s.includes(",") ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s);
    if (!Number.isFinite(t) || t < 0 || t > MAX_TROSAK) return { greska: "Neispravan trošak." };
    servis.trosak = Math.round(t * 100) / 100;
  }
  servis.dobavljac = tekst(b.dobavljac, 120);
  servis.racun = vrsta === "vanjski" ? tekst(b.racun, 60) : "";
  servis.zaposlenikId = tekst(b.zaposlenikId, 60);
  if (vrsta === "vanjski" && !servis.dobavljac) return { greska: "Upišite tko je radio vanjski servis." };
  if (vrsta !== "vanjski" && !servis.zaposlenikId) return { greska: "Odaberite radnika koji je radio zahvat." };
  return { servis };
}

// Opis zahvata za povijest stavke, npr. "Popravak 1,5 h — Ivo Ivić (kiosk); dijelovi: četkice; opis: ne pali".
function opisServisa(s, ime, izvor) {
  const tko = s.vrsta === "vanjski" ? s.dobavljac : ime;
  const dijelovi = [
    `${NAZIV_VRSTE_SERVISA[s.vrsta] || s.vrsta}${Number(s.sati) > 0 ? ` ${satiTekst(s.sati)} h` : ""}${tko ? ` — ${tko}` : ""}${izvor === "kiosk" ? " (kiosk)" : ""}`,
    s.dijelovi ? `dijelovi: ${s.dijeloviOpis}` : "",
    s.trosak != null ? `trošak: ${Number(s.trosak).toLocaleString("hr-HR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : "",
    s.racun ? `račun: ${s.racun}` : "",
    s.opis ? `opis: ${s.opis}` : "",
    s.stanjeNakon ? `nakon: ${NAZIV_STANJA_NAKON[s.stanjeNakon] || s.stanjeNakon}` : "",
  ];
  return dijelovi.filter(Boolean).join("; ");
}

// Radnik na kiosku: kartica mora pripadati radniku koji nije neaktivan i nije otišao prije danas.
const kioskAktivan = (z, danas) => !!z && z.status !== "Neaktivan" && !(z.datumOdlaska && z.datumOdlaska < danas);

module.exports = {
  mozeSeZaduziti, MAX_INV, VRSTE, STATUSI, NAZIV_STATUSA, ocistiPodatke, provjeriStavku, sljedeciBroj, dogadajiPromjene, normInv, kljucInv,
  VRSTE_SERVISA, NAZIV_VRSTE_SERVISA, STATUS_NAKON, NAZIV_STANJA_NAKON, KIOSK_STANJA, provjeriServis, opisServisa, kioskAktivan, jeDatum,
};
