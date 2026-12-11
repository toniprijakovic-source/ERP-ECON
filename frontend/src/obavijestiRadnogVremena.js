// Obavijest o radnom vremenu (Proizvodnja → kartica "Obavijest o radnom vremenu"): voditelj proizvodnje objavi radnu subotu ili produženo
// radno vrijeme u razdoblju od–do, s popisom radnika (radiona i kooperanti) koji su obvezni doći — ili "Obavezno za sve". Iz obavijesti se
// izrađuje PDF za oglasnu ploču (pdfObavijestiRadnogVremena.js, isti izgled kao dosadašnji Word predložak).
// Zapis u ključu obavijestiRadnogVremena (sprema se samo ciljano, poslužitelj ponavlja iste provjere — backend/obavijesti-radnog-vremena.js):
// { id, vrsta: "subota" | "produzeno", datum (subota), od, do (razdoblje), radnoVrijeme, napomena, obavezniSvi, zaposlenici: [id],
//   izradioId, izradeno, izmijenioId, izmijenjeno }

export const VRSTE_OBAVIJESTI = { subota: "Radna subota", produzeno: "Produženo radno vrijeme" };

const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const dvije = (n) => String(n).padStart(2, "0");
const uIso = (d) => `${d.getFullYear()}-${dvije(d.getMonth() + 1)}-${dvije(d.getDate())}`;
const podne = (datum) => new Date(`${datum}T12:00:00`);

export const jeSubota = (datum) => DATUM.test(datum || "") && podne(datum).getDay() === 6;

// Sljedećih `broj` subota počevši od datuma (uključuje i sam datum ako je subota) — brzi izbor u obrascu.
export function sljedeceSubote(odDatuma, broj = 6) {
  if (!DATUM.test(odDatuma || "")) return [];
  const d = podne(odDatuma);
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7));
  const out = [];
  for (let i = 0; i < broj; i++) { out.push(uIso(d)); d.setDate(d.getDate() + 7); }
  return out;
}

// "2026-10-03" → "03.10.2026." (kao u Word predlošku)
export const datumObavijesti = (datum) => (DATUM.test(datum || "") ? `${datum.slice(8, 10)}.${datum.slice(5, 7)}.${datum.slice(0, 4)}.` : "");

// Redak ispod naslova: datum (ili razdoblje) podebljano, pa opis velikim slovima.
export function naslovObavijesti(o) {
  if (o?.vrsta === "produzeno") {
    const isti = o.od && o.od === o.do;
    return { datumi: isti ? datumObavijesti(o.od) : `${datumObavijesti(o.od)} – ${datumObavijesti(o.do)}`, opis: "PRODUŽENO RADNO VRIJEME" };
  }
  return { datumi: datumObavijesti(o?.datum), opis: "RADNA SUBOTA" };
}

// Prvi dan na koji se obavijest odnosi i zadnji — za redoslijed popisa i oznaku "prošla".
export const pocetakObavijesti = (o) => (o?.vrsta === "produzeno" ? o.od : o?.datum) || "";
export const krajObavijesti = (o) => (o?.vrsta === "produzeno" ? o.do : o?.datum) || "";
export const jeProsla = (o, danas) => !!krajObavijesti(o) && krajObavijesti(o) < danas;

// Najnovije (najkasniji početak) prve; iste datume redom izrade.
export const poredajObavijesti = (lista) => [...(lista || [])].sort((a, b) => pocetakObavijesti(b).localeCompare(pocetakObavijesti(a)) || String(b.izradeno || "").localeCompare(String(a.izradeno || "")));

// Ista pravila kao na poslužitelju — vraća poruku za korisnika ili "" kad je sve u redu.
export function provjeriObavijest(o) {
  if (!o || !VRSTE_OBAVIJESTI[o.vrsta]) return "Odaberite radnu subotu ili produženo radno vrijeme.";
  if (o.vrsta === "subota") {
    if (!DATUM.test(o.datum || "")) return "Odaberite subotu.";
    if (!jeSubota(o.datum)) return "Odabrani datum nije subota.";
  } else {
    if (!DATUM.test(o.od || "") || !DATUM.test(o.do || "")) return "Upišite razdoblje produženog radnog vremena (od – do).";
    if (o.do < o.od) return "Datum „do” je prije datuma „od”.";
  }
  if (!o.obavezniSvi && !(o.zaposlenici || []).length) return "Odaberite zaposlenike ili označite „Obavezno za sve”.";
  return "";
}

// Imena obveznih radnika za prikaz i PDF: "Prezime Ime", abecedno; radnici kojih više nema u popisu se preskaču.
export function imenaObveznih(o, zaposlenici) {
  const poId = new Map((zaposlenici || []).map((z) => [z.id, z]));
  return (o?.zaposlenici || [])
    .map((id) => poId.get(id))
    .filter(Boolean)
    .map((z) => `${z.prezime || ""} ${z.ime || ""}`.trim())
    .sort((a, b) => a.localeCompare(b, "hr"));
}

// Kratki opis za popis u aplikaciji: "Radna subota 03.10.2026." / "Produženo radno vrijeme 12.10.2026. – 23.10.2026."
export function kratkiOpis(o) {
  const n = naslovObavijesti(o);
  return `${VRSTE_OBAVIJESTI[o?.vrsta] || ""} ${n.datumi}`.trim();
}

// Radno vrijeme se bira iz popisa (od – do, svakih pola sata od 05:00 do 22:00), a sprema kao tekst "07:00 – 13:00" (isto polje kao prije).
export const VREMENA_RADA = Array.from({ length: (22 - 5) * 2 + 1 }, (_, i) => `${dvije(5 + Math.floor(i / 2))}:${i % 2 ? "30" : "00"}`);
// "07:00 – 13:00", "6:00-12:00", "06.00 - 12.00" → { od: "07:00", do: "13:00" }; ništa prepoznatljivo → { od: "", do: "" }
export function rastaviRadnoVrijeme(tekst) {
  const m = String(tekst || "").match(/(\d{1,2})[:.](\d{2})\s*[-–—]\s*(\d{1,2})[:.](\d{2})/);
  return m ? { od: `${dvije(+m[1])}:${m[2]}`, do: `${dvije(+m[3])}:${m[4]}` } : { od: "", do: "" };
}
export const spojiRadnoVrijeme = (od, doVremena) => (od && doVremena ? `${od} – ${doVremena}` : "");
// Poruka za nepotpun ili obrnut izbor; "" kad je u redu (oba prazna = bez radnog vremena na obavijesti).
export function provjeriRadnoVrijeme(od, doVremena) {
  if (!od && !doVremena) return "";
  if (!od || !doVremena) return "Odaberite radno vrijeme od i do (ili oboje ostavite prazno).";
  if (doVremena <= od) return "Kraj radnog vremena mora biti nakon početka.";
  return "";
}

// Naziv PDF datoteke
export function nazivPdfObavijesti(o) {
  if (o?.vrsta === "produzeno") return `Obavijest o radnom vremenu - produzeno radno vrijeme ${o.od}${o.do && o.do !== o.od ? ` do ${o.do}` : ""}.pdf`;
  return `Obavijest o radnom vremenu - radna subota ${o?.datum || ""}.pdf`;
}
