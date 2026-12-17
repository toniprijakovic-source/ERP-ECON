// Kontakt osobe kupaca i dobavljača. Novi zapis: partner.kontakti = [{ id, ime, uloga, telefon, email }] i partner.web.
// Stari zapis (uvoz iz Excela, ručni unos) ima sve osobe u jednom tekstu kontaktOsoba, npr.
//   "Ana Anić (Nabava): +385 91 000 0000, ana@primjer.hr; Ivo Ivić: +385 98 000 000; Web: www.primjer.hr"
// Takav tekst se ovdje razdvaja na osobe (bez upisa u bazu) — tek kad netko spremi partnera, sprema se razdvojeni oblik.
// Pri spremanju kontaktOsoba i dalje dobiva cijeli tekst u istom obliku (pretraga, stariji prozori aplikacije), a kontaktiIzvor pamti
// taj tekst: ako ga stariji prozor promijeni (upiše novu osobu u stari obrazac), vrijedi promijenjeni tekst, a ne kontakti[].

const JE_TELEFON = /^[+(\d][\d\s/().-]{4,}$/;
const JE_WEB = /^(https?:\/\/|www\.)\S+$/i;
const OZNAKA_DETALJA = /^(tel|telefon|tel\.|mob|mob\.|mobitel|handy|fax|e-?mail|mail)$/i;
const jeDetalj = (x) => x.includes("@") || JE_TELEFON.test(x);

// "Ime Prezime (uloga)" ili "Ime Prezime, titula" → { ime, uloga }
const imeIUloga = (t) => {
  const s = String(t || "").trim();
  const zagrade = s.match(/^(.*?)\s*\((.+)\)\s*$/);
  if (zagrade) return { ime: zagrade[1].trim(), uloga: zagrade[2].trim() };
  const zarez = s.indexOf(",");
  if (zarez > 0) return { ime: s.slice(0, zarez).trim(), uloga: s.slice(zarez + 1).trim() };
  return { ime: s, uloga: "" };
};

// "+385 91 000 0000, ana@primjer.hr, dežurni" → { telefon, email, ostalo[] }
const detalji = (dijelovi) => {
  const tel = [], mail = [], ostalo = [];
  dijelovi.map((x) => x.trim()).filter(Boolean).forEach((x) => {
    if (x.includes("@")) mail.push(x);
    else if (JE_TELEFON.test(x)) tel.push(x);
    else ostalo.push(x);
  });
  return { telefon: tel.join(" / "), email: mail.join(", "), ostalo };
};
const spoji = (a, b, sep) => [a, b].filter(Boolean).join(sep);

export function parsirajKontakte(tekst) {
  const kontakti = [];
  let web = "";
  String(tekst || "").split(";").map((x) => x.trim()).filter(Boolean).forEach((dio) => {
    const w = dio.match(/^web\s*:\s*(.+)$/i);
    if (w) { web = web || w[1].trim(); return; }
    if (JE_WEB.test(dio)) { web = web || dio; return; }
    const dvotocka = dio.match(/^([^:]+?):\s*(.*)$/);
    if (dvotocka && OZNAKA_DETALJA.test(dvotocka[1].trim())) {
      // "Tel: 091…" / "E-mail: …" — podatak prethodne osobe (ili osoba bez imena)
      const d = detalji(dvotocka[2].split(","));
      const zadnja = kontakti[kontakti.length - 1];
      if (zadnja) { zadnja.telefon = spoji(zadnja.telefon, d.telefon, " / "); zadnja.email = spoji(zadnja.email, d.email, ", "); }
      else kontakti.push({ ime: "", uloga: d.ostalo.join(" · "), telefon: d.telefon, email: d.email });
      return;
    }
    if (dvotocka) {
      const { ime, uloga } = imeIUloga(dvotocka[1]);
      const d = detalji(dvotocka[2].split(","));
      kontakti.push({ ime, uloga: [uloga, ...d.ostalo].filter(Boolean).join(" · "), telefon: d.telefon, email: d.email });
      return;
    }
    // bez dvotočke: "Ime Prezime", "Ime (uloga)", "Ime, e-mail", "Ime, titula, telefon", "e-mail"
    const zagrade = dio.match(/^(.*?)\s*\(([^)]+)\)\s*(.*)$/);
    const glava = zagrade ? `${zagrade[1]}${zagrade[3] ? `, ${zagrade[3].replace(/^,\s*/, "")}` : ""}` : dio;
    const tokeni = glava.split(",").map((x) => x.trim()).filter(Boolean);
    const ime = tokeni.length && !jeDetalj(tokeni[0]) ? tokeni.shift() : "";
    const d = detalji(tokeni);
    kontakti.push({ ime, uloga: [zagrade ? zagrade[2].trim() : "", ...d.ostalo].filter(Boolean).join(" · "), telefon: d.telefon, email: d.email });
  });
  return { kontakti, web };
}

// Obrnuto od parsirajKontakte: osobe u jedan tekst (isti oblik kao uvoz iz Excela).
const bezZnakova = (t) => String(t || "").replace(/[;:]/g, ",").trim();
export function kontaktiUTekst(kontakti, web = "") {
  const dijelovi = (kontakti || []).map((k) => {
    const glava = `${bezZnakova(k.ime)}${k.uloga ? ` (${bezZnakova(k.uloga).replace(/[()]/g, "")})` : ""}`.trim();
    const rep = [bezZnakova(k.telefon), bezZnakova(k.email)].filter(Boolean).join(", ");
    return glava && rep ? `${glava}: ${rep}` : glava || rep;
  }).filter(Boolean);
  if (String(web || "").trim()) dijelovi.push(`Web: ${String(web).replace(/;/g, ",").trim()}`); // dvotočka u https:// ostaje
  return dijelovi.join("; ");
}

const ocisti = (k) => ({ ime: String(k?.ime || "").trim(), uloga: String(k?.uloga || "").trim(), telefon: String(k?.telefon || "").trim(), email: String(k?.email || "").trim() });
const prazan = (k) => !k.ime && !k.uloga && !k.telefon && !k.email;
// Spremljene osobe vrijede dok tekst kontaktOsoba nije mijenjan izvan novog obrasca (stariji prozor aplikacije).
const vrijediPopis = (p) => Array.isArray(p.kontakti) && (p.kontaktiIzvor === undefined || String(p.kontaktiIzvor) === String(p.kontaktOsoba || ""));

// Osobe partnera: spremljene (kontakti) ili razdvojene iz teksta. id je stabilan i za tekst (partnerId-k1…).
export function kontaktiPartnera(p) {
  if (!p) return [];
  if (vrijediPopis(p)) return p.kontakti.map((k, i) => ({ id: k.id || `${p.id || "p"}-k${i + 1}`, ...ocisti(k) })).filter((k) => !prazan(k));
  return parsirajKontakte(p.kontaktOsoba).kontakti.map((k, i) => ({ id: `${p.id || "p"}-k${i + 1}`, ...k }));
}
export const webPartnera = (p) => (!p ? "" : vrijediPopis(p) ? String(p.web || "").trim() : String(p.web || "").trim() || parsirajKontakte(p.kontaktOsoba).web);
export const imaStareKontakte = (p) => !!p && !vrijediPopis(p) && !!String(p.kontaktOsoba || "").trim();
export const glavniKontakt = (p) => kontaktiPartnera(p).find((k) => k.ime) || null;
export const prezimeOsobe = (ime) => String(ime || "").trim().split(/\s+/).pop() || "";

// Za spremanje partnera: očišćene osobe (prazni redovi ispadaju), kontaktOsoba = cijeli tekst (pretraga, stariji prozori), kontaktiIzvor = isti tekst.
export function kontaktiZaSpremanje(kontakti, web = "") {
  const k = (kontakti || []).map((x) => ({ id: x.id, ...ocisti(x) })).filter((x) => !prazan(x));
  const tekst = kontaktiUTekst(k, web);
  return { kontakti: k, web: String(web || "").trim(), kontaktOsoba: tekst, kontaktiIzvor: tekst };
}
