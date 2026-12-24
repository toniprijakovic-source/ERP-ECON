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
