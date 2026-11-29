"use strict";

const VIS_MIN = 5; // raspon prikaza na brojčaniku
const VIS_MAX = 30;
const KORAK = 0.5;
const ODGODA_SLANJA_MS = 900; // čeka da korisnik završi s tipkanjem +/−
const OSVJEZAVANJE_MS = { oblak: 15000, lokalno: 5000, demo: 5000 }; // oblak ionako kasni do ~1 min

const NAZIV_VEZE = { oblak: "Saswell oblak", lokalno: "Kućna mreža", demo: "Probni način" };
const OBJASNJENJE = {
  rucno: "Drži željenu temperaturu dok je ne promijeniš.",
  raspored: "Prati tjedni raspored spremljen u termostatu.",
  odsutan: "Zaštita od smrzavanja: grije tek kad padne ispod 5\u00a0°C.",
  iskljuceno: "Grijanje je isključeno.",
};

const $ = (id) => document.getElementById(id);
const el = {
  prijava: $("prijava"), forma: $("prijava-forma"), pin: $("pin"), prijavaGreska: $("prijava-greska"),
  glavno: $("glavno"), veza: $("veza"), vezaTekst: $("veza-tekst"), naziv: $("naziv"), osvjezi: $("osvjezi"),
  uredjaji: $("uredjaji"), poruka: $("poruka"), kartica: $("kartica"), brojcanik: $("brojcanik"),
  staza: $("luk-staza"), vrijednost: $("luk-vrijednost"), tockaTrenutne: $("luk-trenutna"),
  oznakaZeljena: $("oznaka-zeljena"), zeljena: $("zeljena"), stanje: $("stanje"), stanjeIkona: $("stanje-ikona"),
  stanjeTekst: $("stanje-tekst"), manje: $("manje"), vise: $("vise"), trenutna: $("trenutna"),
  nacini: $("nacini"), objasnjenje: $("objasnjenje"), azurirano: $("azurirano"), detalji: $("detalji"),
  odjava: $("odjava"), obavijest: $("obavijest"), dijagnostika: $("dijagnostika"),
  dijagnostikaOkvir: $("dijagnostika-okvir"), dijagnostikaTekst: $("dijagnostika-tekst"), dijagnostikaKopiraj: $("dijagnostika-kopiraj"),
};

const st = {
  podaci: null, // odgovor /api/stanje
  odabrani: citajSpremljeno("termostat.odabrani"),
  cekaTemp: null, // temperatura koju je korisnik namjestio, a još nije poslana
  saljem: false,
  saljemNacin: false,
  zadnjeUcitavanje: 0,
  timerSlanja: null,
  greskaVeze: null,
};

function citajSpremljeno(kljuc) {
  try { return localStorage.getItem(kljuc); } catch { return null; }
}
function spremi(kljuc, vrijednost) {
  try { localStorage.setItem(kljuc, vrijednost); } catch { /* privatni način — nije bitno */ }
}

// ------------------------------------------------------------------ API

class PotrebnaPrijava extends Error {}

async function api(metoda, putanja, tijelo) {
  const opcije = { method: metoda, headers: {}, credentials: "same-origin" };
  if (metoda !== "GET") {
    opcije.headers["Content-Type"] = "application/json";
    opcije.body = JSON.stringify(tijelo || {});
  }
  let odgovor;
  try {
    odgovor = await fetch(putanja, opcije);
  } catch {
    throw new Error("Nema veze sa serverom termostata. Je li računalo sa serverom upaljeno?");
  }
  const podaci = await odgovor.json().catch(() => ({}));
  if (odgovor.status === 401 && podaci.prijava && putanja !== "/api/prijava") throw new PotrebnaPrijava();
  if (!odgovor.ok) throw new Error(podaci.greska || `Greška ${odgovor.status}`);
  return podaci;
}

async function ucitaj() {
  st.zadnjeUcitavanje = Date.now();
  try {
    const podaci = await api("GET", "/api/stanje");
    st.podaci = podaci;
    st.greskaVeze = null;
    prikaziGlavno();
  } catch (e) {
    if (e instanceof PotrebnaPrijava) return prikaziPrijavu();
    st.greskaVeze = e.message;
    prikaziGlavno();
  }
}

// ------------------------------------------------------------------ prijava

function prikaziPrijavu() {
  el.glavno.hidden = true;
  el.prijava.hidden = false;
  setTimeout(() => el.pin.focus(), 50);
}

el.forma.addEventListener("submit", async (e) => {
  e.preventDefault();
  const gumb = el.forma.querySelector("button");
  gumb.disabled = true;
  el.prijavaGreska.textContent = "";
  try {
    await api("POST", "/api/prijava", { pin: el.pin.value });
    el.pin.value = "";
    el.prijava.hidden = true;
    await ucitaj();
  } catch (err) {
    el.prijavaGreska.textContent = err.message;
    el.pin.select();
  } finally {
    gumb.disabled = false;
  }
});

el.odjava.addEventListener("click", async () => {
  await api("POST", "/api/odjava").catch(() => {});
  st.podaci = null;
  prikaziPrijavu();
});

// ------------------------------------------------------------------ prikaz

function odabraniUredjaj() {
  const popis = st.podaci?.uredjaji || [];
  return popis.find((u) => u.id === st.odabrani) || popis.find((u) => u.podrzan) || popis[0] || null;
}

function tockaNaLuku(kut, r = 120, c = 150) {
  const rad = (kut * Math.PI) / 180;
  return [c + r * Math.cos(rad), c + r * Math.sin(rad)];
}
function putanjaLuka(od, doKuta) {
  const [x1, y1] = tockaNaLuku(od);
  const [x2, y2] = tockaNaLuku(doKuta);
  const velik = doKuta - od > 180 ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A 120 120 0 ${velik} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}
const udio = (t) => Math.min(1, Math.max(0, (t - VIS_MIN) / (VIS_MAX - VIS_MIN)));
const kutZa = (t) => 135 + 270 * udio(t);
const fmt = (t) => (t == null ? "--" : Number(t).toFixed(1).replace(".", ","));

function prije(iso) {
  if (!iso) return "";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 10) return "upravo";
  if (s < 60) return `prije ${s} s`;
  if (s < 3600) return `prije ${Math.round(s / 60)} min`;
  return `prije ${Math.round(s / 3600)} h`;
}

function postaviPoruku(html) {
  el.poruka.hidden = !html;
  el.poruka.innerHTML = html || "";
}
const zastiti = (t) => String(t ?? "").replace(/[&<>"']/g, (z) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[z]);

function prikaziGlavno() {
  el.prijava.hidden = true;
  el.glavno.hidden = false;
  const p = st.podaci;
  const u = odabraniUredjaj();

  // zaglavlje i veza
  const vezaOk = p && !p.greska && !st.greskaVeze && u?.online;
  el.veza.classList.toggle("ok", Boolean(vezaOk));
  el.veza.classList.toggle("lose", Boolean(p && !vezaOk));
  el.vezaTekst.textContent = p ? NAZIV_VEZE[p.veza] || p.veza : "Spajanje…";
  el.naziv.textContent = u?.naziv || "Termostat";
  el.odjava.hidden = !p?.pinPostoji;

  // više uređaja
  const popis = p?.uredjaji || [];
  el.uredjaji.hidden = popis.length < 2;
  if (popis.length > 1) {
    el.uredjaji.replaceChildren(...popis.map((x) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = x.naziv;
      b.setAttribute("aria-pressed", String(x.id === u?.id));
      b.addEventListener("click", () => { st.odabrani = x.id; spremi("termostat.odabrani", x.id); st.cekaTemp = null; prikaziGlavno(); });
      return b;
    }));
  }

  // poruke
  if (st.greskaVeze) postaviPoruku(zastiti(st.greskaVeze));
  else if (p?.greska) postaviPoruku(`<strong>Termostat se ne javlja.</strong> ${zastiti(p.greska)}`);
  else if (p && !u) postaviPoruku("Na računu nije pronađen nijedan termostat. Pokreni <code>node dijagnostika.js</code> na računalu sa serverom.");
  else if (u && !u.podrzan) postaviPoruku(`Ovaj uređaj šalje podatke koje aplikacija još ne razumije: <code>${zastiti(u.sirovo || "(prazno)")}</code><br>Pokreni <code>node dijagnostika.js</code> i pošalji rezultat.`);
  else if (u && !u.online) postaviPoruku("Termostat trenutno nije na mreži. Provjeri prijemnik (WiFi) i baterije termostata.");
  else postaviPoruku("");

  const upravljiv = Boolean(u && u.podrzan && u.online && !st.greskaVeze);
  const nacin = u?.nacinRada;
  const ugaseno = nacin === "iskljuceno" || nacin === "odsutan";
  const zeljena = st.cekaTemp ?? u?.zeljena;
  const saljem = st.saljem || st.cekaTemp !== null;

  document.body.classList.toggle("izvan-mreze", Boolean(u && !upravljiv));
  el.kartica.classList.toggle("grije", Boolean(u?.grije && !ugaseno && st.cekaTemp === null));
  el.kartica.classList.toggle("ugaseno", Boolean(ugaseno || !upravljiv));
  el.kartica.classList.toggle("saljem", saljem);

  // brojčanik
  el.staza.setAttribute("d", putanjaLuka(135, 405));
  const kraj = kutZa(zeljena ?? VIS_MIN);
  el.vrijednost.setAttribute("d", kraj > 136 && nacin !== "iskljuceno" ? putanjaLuka(135, kraj) : "");
  if (u?.trenutna != null) {
    const [x, y] = tockaNaLuku(kutZa(u.trenutna));
    el.tockaTrenutne.setAttribute("cx", x.toFixed(2));
    el.tockaTrenutne.setAttribute("cy", y.toFixed(2));
  }
  el.tockaTrenutne.style.visibility = u?.trenutna != null ? "visible" : "hidden";

  el.oznakaZeljena.textContent = nacin === "odsutan" ? "Zaštita od smrzavanja" : nacin === "iskljuceno" ? "Isključeno" : "Željena";
  el.zeljena.textContent = nacin === "iskljuceno" ? "--" : fmt(zeljena);
  el.trenutna.textContent = fmt(u?.trenutna);

  let tekst = "—";
  if (!u) tekst = "—";
  else if (!u.online) tekst = "Nije na mreži";
  else if (saljem) tekst = "Šaljem…";
  else if (nacin === "iskljuceno") tekst = "Isključeno";
  else if (nacin === "odsutan") tekst = "Odsutan";
  else if (u.grije) tekst = "Grije";
  else if (u.podrzan) tekst = "Ne grije";
  el.stanjeTekst.textContent = tekst;
  el.stanjeIkona.toggleAttribute("hidden", tekst !== "Grije"); // SVG nema svojstvo .hidden

  const mozeTemp = upravljiv && !ugaseno && !st.saljemNacin;
  el.manje.disabled = !mozeTemp || zeljena <= (u?.min ?? VIS_MIN);
  el.vise.disabled = !mozeTemp || zeljena >= (u?.max ?? 35);

  // načini
  for (const b of el.nacini.querySelectorAll("button")) {
    b.setAttribute("aria-checked", String(b.dataset.nacin === nacin));
    b.disabled = !upravljiv || st.saljem;
  }
  el.objasnjenje.textContent = nacin ? OBJASNJENJE[nacin] : "";

  // podnožje
  const vrijeme = u?.vrijemeStatusa || p?.azurirano;
  el.azurirano.textContent = vrijeme ? `Ažurirano ${prije(vrijeme)}` : " ";
  const detalji = u ? [
    ["ID", u.id], ["Tip", u.tip ?? "—"], ["Veza", NAZIV_VEZE[p.veza] || p.veza],
    ["Granice", `${fmt(u.min)}° – ${fmt(u.max)}°`], ["Status", u.sirovo || "—"],
  ] : [];
  el.detalji.replaceChildren(...detalji.flatMap(([k, v]) => {
    const dt = document.createElement("dt"); dt.textContent = k;
    const dd = document.createElement("dd"); dd.textContent = String(v);
    return [dt, dd];
  }));
}

// ------------------------------------------------------------------ obavijesti

let timerObavijesti;
function obavijest(tekst, greska = false) {
  el.obavijest.textContent = tekst;
  el.obavijest.classList.toggle("greska-obavijest", greska);
  el.obavijest.classList.add("vidljiva");
  clearTimeout(timerObavijesti);
  timerObavijesti = setTimeout(() => el.obavijest.classList.remove("vidljiva"), greska ? 6000 : 4500);
}

function zamijeniUredjaj(novi) {
  if (!novi || !st.podaci) return;
  st.podaci.uredjaji = st.podaci.uredjaji.map((x) => (x.id === novi.id ? novi : x));
}

// ------------------------------------------------------------------ temperatura

function promijeni(smjer) {
  const u = odabraniUredjaj();
  if (!u) return;
  const osnova = st.cekaTemp ?? u.zeljena ?? 20;
  const nova = Math.min(u.max ?? 35, Math.max(u.min ?? VIS_MIN, Math.round((osnova + smjer * KORAK) * 2) / 2));
  st.cekaTemp = nova;
  prikaziGlavno();
  clearTimeout(st.timerSlanja);
  st.timerSlanja = setTimeout(posaljiTemperaturu, ODGODA_SLANJA_MS);
}

async function posaljiTemperaturu() {
  const u = odabraniUredjaj();
  const vrijednost = st.cekaTemp;
  if (!u || vrijednost === null) return;
  if (st.saljem) { st.timerSlanja = setTimeout(posaljiTemperaturu, 400); return; }
  st.saljem = true;
  prikaziGlavno();
  try {
    const r = await api("POST", `/api/uredjaji/${encodeURIComponent(u.id)}/temperatura`, { temperatura: vrijednost });
    zamijeniUredjaj(r.uredjaj);
    if (r.napomena) obavijest(r.napomena);
  } catch (e) {
    if (e instanceof PotrebnaPrijava) return prikaziPrijavu();
    obavijest(e.message, true);
  } finally {
    st.saljem = false;
    if (st.cekaTemp === vrijednost) st.cekaTemp = null; // inače je korisnik u međuvremenu opet mijenjao
    prikaziGlavno();
  }
}

el.manje.addEventListener("click", () => promijeni(-1));
el.vise.addEventListener("click", () => promijeni(1));

// ------------------------------------------------------------------ način rada

el.nacini.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-nacin]");
  const u = odabraniUredjaj();
  if (!b || !u || b.dataset.nacin === u.nacinRada || st.saljem) return;
  clearTimeout(st.timerSlanja);
  st.cekaTemp = null;
  st.saljem = true;
  st.saljemNacin = true;
  for (const x of el.nacini.querySelectorAll("button")) x.setAttribute("aria-checked", String(x === b));
  prikaziGlavno();
  try {
    const r = await api("POST", `/api/uredjaji/${encodeURIComponent(u.id)}/nacin`, { nacin: b.dataset.nacin });
    zamijeniUredjaj(r.uredjaj);
    if (r.napomena) obavijest(r.napomena);
  } catch (err) {
    if (err instanceof PotrebnaPrijava) return prikaziPrijavu();
    obavijest(err.message, true);
  } finally {
    st.saljem = false;
    st.saljemNacin = false;
    prikaziGlavno();
  }
});

// ------------------------------------------------------------------ osvježavanje

el.osvjezi.addEventListener("click", async () => {
  el.osvjezi.classList.add("vrti");
  try {
    st.podaci = { ...(await api("POST", "/api/osvjezi")), pinPostoji: st.podaci?.pinPostoji };
    st.greskaVeze = null;
    prikaziGlavno();
  } catch (e) {
    if (e instanceof PotrebnaPrijava) prikaziPrijavu();
    else obavijest(e.message, true);
  } finally {
    el.osvjezi.classList.remove("vrti");
  }
});

// ------------------------------------------------------------------ dijagnostika

el.dijagnostika.addEventListener("click", async () => {
  el.dijagnostika.disabled = true;
  el.dijagnostika.textContent = "Pitam Saswell…";
  try {
    const r = await api("GET", "/api/dijagnostika");
    el.dijagnostikaTekst.textContent = JSON.stringify(r, null, 2);
    el.dijagnostikaOkvir.hidden = false;
  } catch (e) {
    if (e instanceof PotrebnaPrijava) return prikaziPrijavu();
    obavijest(e.message, true);
  } finally {
    el.dijagnostika.disabled = false;
    el.dijagnostika.textContent = "Dijagnostika (što javlja Saswell)";
  }
});

el.dijagnostikaKopiraj.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(el.dijagnostikaTekst.textContent);
    obavijest("Kopirano.");
  } catch {
    // stariji preglednici: označi tekst pa ga korisnik kopira sam
    getSelection().selectAllChildren(el.dijagnostikaTekst);
    obavijest("Tekst je označen — kopiraj ga.");
  }
});

// ------------------------------------------------------------------ periodično osvježavanje

setInterval(() => {
  if (document.visibilityState !== "visible" || el.glavno.hidden) return;
  if (st.saljem || st.cekaTemp !== null) return;
  if (Date.now() - st.zadnjeUcitavanje < (OSVJEZAVANJE_MS[st.podaci?.veza] || 5000)) return;
  ucitaj();
}, 1000);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !st.saljem && st.cekaTemp === null) ucitaj();
});

ucitaj();
