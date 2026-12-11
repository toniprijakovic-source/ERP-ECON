// Obavijest o radnom vremenu (Proizvodnja → kartica "Obavijest o radnom vremenu", App.jsx + frontend/src/obavijestiRadnogVremena.js): radna subota ili
// produženo radno vrijeme u razdoblju od–do, s popisom obveznih radnika ili "obavezno za sve". Ključ app_data "obavijestiRadnogVremena" sprema se SAMO
// ciljano (PUT /api/obavijestiRadnogVremena/patch, patchPoIdHandler u server.js); ovdje su provjere svakog poslanog zapisa — iste kao u pregledniku —
// i polja koja postavlja poslužitelj (tko je i kad izradio / zadnji izmijenio). Pogrešan zapis odbija cijeli zahtjev (400) s porukom za korisnika.
const KLJUC = "obavijestiRadnogVremena";
const DATUM = /^\d{4}-\d{2}-\d{2}$/;
const NAJVISE_PO_ZAHTJEVU = 20;
const NAJVISE_RADNIKA = 300;

const greska = (poruka) => Object.assign(new Error(poruka), { httpStatus: 400 });
const tekst = (v, n) => String(v ?? "").trim().slice(0, n);
const jeDatum = (d) => typeof d === "string" && DATUM.test(d) && !Number.isNaN(new Date(`${d}T12:00:00Z`).getTime());
const jeSubota = (d) => jeDatum(d) && new Date(`${d}T12:00:00Z`).getUTCDay() === 6;

// u = poslani zapis, postojeci = isti zapis u bazi (ili undefined), zaposlenikId = tko sprema, sada = ISO vrijeme
function ocistiObavijest(u, postojeci, zaposlenikId, sada) {
  if (!u || typeof u !== "object" || typeof u.id !== "string" || !u.id || u.id.length > 80) throw greska("Neispravan zapis obavijesti.");
  const vrsta = u.vrsta === "subota" || u.vrsta === "produzeno" ? u.vrsta : null;
  if (!vrsta) throw greska("Odaberite radnu subotu ili produženo radno vrijeme.");
  let datum = "", od = "", doDatuma = "";
  if (vrsta === "subota") {
    if (!jeDatum(u.datum)) throw greska("Odaberite subotu.");
    if (!jeSubota(u.datum)) throw greska("Odabrani datum nije subota.");
    datum = u.datum;
  } else {
    if (!jeDatum(u.od) || !jeDatum(u.do)) throw greska("Upišite razdoblje produženog radnog vremena (od – do).");
    if (u.do < u.od) throw greska("Datum „do” je prije datuma „od”.");
    od = u.od; doDatuma = u.do;
  }
  const obavezniSvi = u.obavezniSvi === true;
  const zaposlenici = obavezniSvi ? [] : [...new Set((Array.isArray(u.zaposlenici) ? u.zaposlenici : []).filter((z) => typeof z === "string" && z && z.length <= 80))].slice(0, NAJVISE_RADNIKA);
  if (!obavezniSvi && !zaposlenici.length) throw greska("Odaberite zaposlenike ili označite „Obavezno za sve”.");
  return {
    id: u.id, vrsta, datum, od, do: doDatuma,
    radnoVrijeme: tekst(u.radnoVrijeme, 80), napomena: tekst(u.napomena, 600), obavezniSvi, zaposlenici,
    izradioId: postojeci ? postojeci.izradioId || null : zaposlenikId || null,
    izradeno: postojeci ? postojeci.izradeno || sada : sada,
    ...(postojeci ? { izmijenioId: zaposlenikId || null, izmijenjeno: sada } : {}),
  };
}

// prilagodiUpsert za patchPoIdHandler: (poslano, trenutno) → očišćeni zapisi
const prilagodiObavijesti = (zaposlenikId) => (poslano, trenutno) => {
  if (poslano.length > NAJVISE_PO_ZAHTJEVU) throw greska("Previše obavijesti u jednom spremanju.");
  const sada = new Date().toISOString();
  const poId = new Map((Array.isArray(trenutno) ? trenutno : []).map((o) => [o?.id, o]));
  return poslano.map((u) => ocistiObavijest(u, poId.get(u?.id), zaposlenikId, sada));
};

module.exports = { KLJUC, ocistiObavijest, prilagodiObavijesti };
