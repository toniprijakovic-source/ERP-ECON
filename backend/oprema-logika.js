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

module.exports = { mozeSeZaduziti, MAX_INV, VRSTE, STATUSI, NAZIV_STATUSA, ocistiPodatke, provjeriStavku, sljedeciBroj, dogadajiPromjene, normInv, kljucInv };
