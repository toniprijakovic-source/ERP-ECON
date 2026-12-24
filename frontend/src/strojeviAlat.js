// Strojevi i alat (kartica "Strojevi i alat"): čista logika prikaza — statusi, poredak po inventarnom broju, filtriranje, garancija, izvoz u Excel.
// Isti popis statusa je u backend/oprema-logika.js.

export const STATUSI = [
  { key: "ispravan", naziv: "Ispravan", boja: "#2f855a" },
  { key: "kvar", naziv: "Prijavljen kvar", boja: "#c05621" },
  { key: "interni_servis", naziv: "Interni servis", boja: "#2b6cb0" },
  { key: "vanjski_servis", naziv: "Vanjski servis", boja: "#6b46c1" },
  { key: "rashodovan", naziv: "Rashodovan", boja: "#718096" },
];
export const NAZIV_STATUSA = Object.fromEntries(STATUSI.map((s) => [s.key, s.naziv]));
export const BOJA_STATUSA = Object.fromEntries(STATUSI.map((s) => [s.key, s.boja]));
// Prijedlozi za polje "Mjesto" (može se upisati i drugo).
export const MJESTA = ["Hala 1", "Hala 2", "Skladište", "Kontejner montaža", "Lakirnica", "Strojna", "Gradilište", "Servis", "Ured"];

// Prirodni poredak inventarnih brojeva: 2 < 10 < 509 < B107 < F35 < G5 < G5-2 < G12.
export const usporediInv = (a, b) => String(a ?? "").localeCompare(String(b ?? ""), "hr", { numeric: true, sensitivity: "base" });

export const imeRadnika = (zaposlenici, id) => {
  if (!id) return "";
  const z = (zaposlenici || []).find((x) => x.id === id);
  return z ? `${z.ime} ${z.prezime}`.trim() : "nepoznat radnik";
};
// "Ivo Ivić · Hala 2", samo jedno od toga ili "" kad nije zaduženo.
export const opisZaduzenja = (podaci, zaposlenici) => [imeRadnika(zaposlenici, podaci?.zaduzenId), podaci?.lokacija || ""].filter(Boolean).join(" · ");

// Smije li se radnik novo zadužiti (isto pravilo kao mozeSeZaduziti u backend/oprema-logika.js): aktivan, nije račun stanice, nije otišao prije danas.
export const mozeSeZaduziti = (z, danas) => !!z && z.status !== "Neaktivan" && z.status !== "Stanica" && !(z.datumOdlaska && z.datumOdlaska < danas);

// Garancija: null kad nije upisana; inače { istekla, dana } u odnosu na danas (YYYY-MM-DD).
export function stanjeGarancije(garancijaDo, danas) {
  if (!garancijaDo) return null;
  const dana = Math.round((Date.parse(`${garancijaDo}T00:00:00Z`) - Date.parse(`${danas}T00:00:00Z`)) / 86400000);
  return { istekla: dana < 0, dana };
}

// Datum nabave može biti puni datum ili samo godina (stari upisi iz Excela).
export const prikazDatuma = (d) => (!d ? "" : /^\d{4}$/.test(d) ? d : `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}.`);

// Filtar: { trazi, skupina, status ("" = svi osim rashodovanih, "svi" = baš svi), zaduzen ("" | "nitko" | "r:<id>" | "m:<mjesto>") }.
export function filtriraj(stavke, filtar, zaposlenici) {
  const t = String(filtar?.trazi || "").trim().toLowerCase();
  const rijeci = t ? t.split(/\s+/) : [];
  return (stavke || []).filter((s) => {
    const p = s.podaci || {};
    if (filtar?.skupina && (p.skupina || "") !== filtar.skupina) return false;
    if (!filtar?.status && s.status === "rashodovan") return false;
    if (filtar?.status && filtar.status !== "svi" && s.status !== filtar.status) return false;
    if (filtar?.zaduzen === "nitko" && (p.zaduzenId || p.lokacija)) return false;
    if (filtar?.zaduzen?.startsWith("r:") && p.zaduzenId !== filtar.zaduzen.slice(2)) return false;
    if (filtar?.zaduzen?.startsWith("m:") && (p.lokacija || "") !== filtar.zaduzen.slice(2)) return false;
    if (!rijeci.length) return true;
    const tekst = [s.inv, p.naziv, p.skupina, p.sifra, p.proizvodjac, p.tip, p.tvornickiBroj, p.dobavljac, p.dokument, p.napomena, opisZaduzenja(p, zaposlenici)].join(" ").toLowerCase();
    return rijeci.every((r) => tekst.includes(r));
  }).sort((a, b) => usporediInv(a.inv, b.inv));
}

// Broj stavki po statusu (za sažetak iznad tablice).
export function poStatusu(stavke) {
  const m = Object.fromEntries(STATUSI.map((s) => [s.key, 0]));
  (stavke || []).forEach((s) => { m[s.status] = (m[s.status] || 0) + 1; });
  return m;
}

export const skupine = (stavke) => [...new Set((stavke || []).map((s) => s.podaci?.skupina).filter(Boolean))].sort((a, b) => a.localeCompare(b, "hr"));
export const mjestaIzStavki = (stavke) => [...new Set([...MJESTA, ...(stavke || []).map((s) => s.podaci?.lokacija).filter(Boolean)])].sort((a, b) => a.localeCompare(b, "hr"));

// Retci za izvoz u Excel (zaglavlje + jedan redak po stavci).
export function retciZaExcel(stavke, zaposlenici, vrsta) {
  const stroj = vrsta === "stroj";
  const zag = ["Inv. broj", "Naziv", "Skupina", "Šifra robe", "Proizvođač", "Tip", "Tvornički broj", ...(stroj ? ["Godina proizvodnje", "Kapacitet"] : []), "Datum nabave", "Nabavljeno od", "Račun / otpremnica", "Garancija do", "Zadužen radnik", "Mjesto", "Status", "Datum rashoda", ...(stroj ? ["Vrsta pregleda", "Rok pregleda", "Atest", "Broj uvjerenja"] : []), "Napomena"];
  const retci = (stavke || []).map((s) => {
    const p = s.podaci || {};
    return [s.inv, p.naziv || "", p.skupina || "", p.sifra || "", p.proizvodjac || "", p.tip || "", p.tvornickiBroj || "", ...(stroj ? [p.godinaProizvodnje || "", p.kapacitet || ""] : []), prikazDatuma(p.datumNabave), p.dobavljac || "", p.dokument || "", prikazDatuma(p.garancijaDo), p.zaduzenId ? imeRadnika(zaposlenici, p.zaduzenId) : "", p.lokacija || "", NAZIV_STATUSA[s.status] || s.status, prikazDatuma(p.rashodovanDatum), ...(stroj ? [p.vrstaPregleda || "", prikazDatuma(p.rokPregleda), p.atest || "", p.brojUvjerenja || ""] : []), p.napomena || ""];
  });
  return [zag, ...retci];
}

// ---------------- Održavanje (zahvati na strojevima i alatu; poslužitelj: backend/oprema.js, tablica oprema_servisi) ----------------
export const VRSTE_SERVISA = [
  { key: "popravak", naziv: "Popravak" },
  { key: "odrzavanje", naziv: "Redovno održavanje" },
  { key: "vanjski", naziv: "Vanjski servis" },
];
export const NAZIV_VRSTE_SERVISA = Object.fromEntries(VRSTE_SERVISA.map((v) => [v.key, v.naziv]));
// Stanje nakon zahvata (isto kao STATUS_NAKON u backend/oprema-logika.js); "treba_vanjski" dolazi s kioska i ostavlja stavku kao prijavljen kvar.
export const NAZIV_STANJA_NAKON = { "": "", ispravan: "Ispravan", interni_servis: "Još u popravku", treba_vanjski: "Treba vanjski servis", kvar: "Prijavljen kvar", vanjski_servis: "Na vanjskom servisu" };
export const STANJA_NAKON_ERP = [
  { key: "", naziv: "Bez promjene statusa" },
  { key: "ispravan", naziv: "Ispravan" },
  { key: "interni_servis", naziv: "Još u popravku (interni servis)" },
  { key: "kvar", naziv: "Prijavljen kvar" },
  { key: "vanjski_servis", naziv: "Na vanjskom servisu" },
];
export const fmtSati = (s) => (Math.round((Number(s) || 0) * 100) / 100).toLocaleString("hr-HR");
export const fmtEur = (v) => `${(Number(v) || 0).toLocaleString("hr-HR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const zaokruzi = (x) => Math.round(x * 100) / 100;

// Zbroj zahvata (stornirani se ne broje): ukupno sati i trošak, po stavci (najviše sati prvo) i po radniku (vanjski servis nema radnika).
export function zbrojServisa(servisi) {
  const aktivni = (servisi || []).filter((s) => !s.storno);
  const poStavci = new Map();
  const poRadniku = new Map();
  let sati = 0;
  let trosak = 0;
  for (const s of aktivni) {
    const h = Number(s.sati) || 0;
    const t = Number(s.trosak) || 0;
    sati += h;
    trosak += t;
    const st = poStavci.get(s.opremaId) || { opremaId: s.opremaId, inv: s.inv || "", naziv: s.naziv || "", sati: 0, trosak: 0, broj: 0 };
    st.sati += h; st.trosak += t; st.broj += 1;
    poStavci.set(s.opremaId, st);
    if (s.vrsta !== "vanjski" && (s.zaposlenikId || s.zaposlenik)) {
      const k = s.zaposlenikId || s.zaposlenik;
      const r = poRadniku.get(k) || { kljuc: k, ime: s.zaposlenik || "nepoznat radnik", sati: 0, broj: 0 };
      r.sati += h; r.broj += 1;
      poRadniku.set(k, r);
    }
  }
  const sredi = (x) => ({ ...x, sati: zaokruzi(x.sati), ...(x.trosak !== undefined ? { trosak: zaokruzi(x.trosak) } : {}) });
  return {
    broj: aktivni.length, sati: zaokruzi(sati), trosak: zaokruzi(trosak),
    poStavci: [...poStavci.values()].map(sredi).sort((a, b) => b.sati - a.sati || b.trosak - a.trosak || usporediInv(a.inv, b.inv)),
    poRadniku: [...poRadniku.values()].map(sredi).sort((a, b) => b.sati - a.sati || a.ime.localeCompare(b.ime, "hr")),
  };
}

// Filtar popisa zahvata: { trazi, vrsta ("" | popravak | odrzavanje | vanjski), opremaVrsta ("" | stroj | alat) }.
export function filtrirajServise(servisi, filtar) {
  const rijeci = String(filtar?.trazi || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (servisi || []).filter((s) => {
    if (filtar?.vrsta && s.vrsta !== filtar.vrsta) return false;
    if (filtar?.opremaVrsta && s.opremaVrsta !== filtar.opremaVrsta) return false;
    if (!rijeci.length) return true;
    const t = [s.inv, s.naziv, s.zaposlenik, s.dobavljac, s.opis, s.dijeloviOpis, s.racun].join(" ").toLowerCase();
    return rijeci.every((r) => t.includes(r));
  });
}

// Retci za izvoz zahvata u Excel.
export function retciServisaZaExcel(servisi) {
  const zag = ["Datum", "Inv. broj", "Naziv", "Stroj / alat", "Zahvat", "Radnik / serviser", "Sati", "Ugrađeni dijelovi", "Opis", "Stanje nakon", "Trošak (€)", "Račun", "Upisano", "Storno"];
  const retci = (servisi || []).map((s) => [
    prikazDatuma(s.datum), s.inv || "", s.naziv || "", s.opremaVrsta === "stroj" ? "Stroj" : s.opremaVrsta === "alat" ? "Alat" : "", NAZIV_VRSTE_SERVISA[s.vrsta] || s.vrsta,
    s.vrsta === "vanjski" ? s.dobavljac || "" : s.zaposlenik || "", Number(s.sati) || 0, s.dijelovi ? s.dijeloviOpis || "da" : "", s.opis || "", NAZIV_STANJA_NAKON[s.stanjeNakon] || "",
    s.trosak == null ? "" : Number(s.trosak), s.racun || "", s.izvor === "kiosk" ? "kiosk" : `ERP${s.korisnik ? ` (${s.korisnik})` : ""}`, s.storno ? "da" : "",
  ]);
  return [zag, ...retci];
}

// Vrste dokumenata stavke (isto kao VRSTE_PRILOGA u backend/oprema.js); dokumenti idu u mapu stavke na Z:\ECON_TRAJNO\Econ_Alat\Inventar.
export const VRSTE_DOKUMENATA = [
  { key: "garancija", naziv: "Garancija" },
  { key: "racun_nabave", naziv: "Račun nabave" },
  { key: "racun_servisa", naziv: "Račun popravka" },
  { key: "zapisnik", naziv: "Servisni zapisnik" },
  { key: "uputa", naziv: "Uputa, atest, CE" },
  { key: "ostalo", naziv: "Ostalo" },
];
export const NAJVISE_DOKUMENT = 15 * 1024 * 1024;
// Stanje dokumenta na Z: za prikaz: { tekst, boja }.
export function stanjeDokumentaZ(p, imaMapu) {
  if (p.zStatus === "spremljeno") return { tekst: "na Z:", boja: "var(--success)" };
  if (p.zStatus === "greska") return { tekst: `nije spremljeno na Z:${p.zGreska ? ` — ${p.zGreska}` : ""}`, boja: "var(--rust)" };
  return { tekst: imaMapu ? "čeka spremanje na Z:" : "čeka mapu na Z:", boja: "var(--ink-faint)" };
}
