// KPI (Pregled poslovanja → KPI): ciljevi pokazatelja i podaci kojih aplikacija nema u svojim popisima. SAMO direktor i glavni administrator.
//  • GET /api/kpi → { ciljevi, sati: { projektId: { sati, naNalozima, prvi } }, nesukladnosti: [...] }; izračun radi frontend/src/kpi.js
//  • PUT /api/kpi/ciljevi → { ciljevi: { <pokazatelj>: broj } }; cilj koji nije upisan ima zadanu vrijednost iz kpi.js
// Računi i zarada dolaze iz /api/izlazni-racuni (isti krug korisnika). Sati su zbroj po projektu, nikad po osobi.
const POKAZATELJI = ["rokovi", "sati", "prekovremeni", "reklamacije", "ponude", "fakturirano", "marza", "kupaonice"];
const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Sati po projektu (svi i samo oni na radnim nalozima, za usporedbu s planom) i datum prvog upisa; raspodjela ista kao u izlazni-racuni.js → satiPoProjektima (nalog → projekt, stalni posao → upisani projekt).
function satiProjekata({ sati, nalozi }) {
  const projektNaloga = new Map((nalozi || []).map((n) => [n.id, n.projektId || ""]));
  const out = {};
  (sati || []).forEach((s) => {
    const h = Number(s.sati) || 0;
    const projektId = projektNaloga.has(s.radniNalogId) ? projektNaloga.get(s.radniNalogId) : s.projektId;
    if (!(h > 0) || !projektId) return;
    const e = out[projektId] || (out[projektId] = { sati: 0, naNalozima: 0, prvi: "" });
    e.sati += h;
    if (projektNaloga.has(s.radniNalogId)) e.naNalozima += h;
    if (s.datum && (!e.prvi || s.datum < e.prvi)) e.prvi = s.datum;
  });
  Object.values(out).forEach((e) => { e.sati = r2(e.sati); e.naNalozima = r2(e.naNalozima); });
  return out;
}

// Dopušteni ciljevi: samo poznati pokazatelji, broj od 0 do 100 milijuna. Nepoznato i prazno se odbija da se cilj ne izgubi tiho.
function ocistiCiljeve(u) {
  if (!u || typeof u !== "object" || Array.isArray(u)) throw greska(400, "Ciljevi nisu poslani.");
  const out = {};
  for (const [k, v] of Object.entries(u)) {
    if (!POKAZATELJI.includes(k)) throw greska(400, "Nepoznat pokazatelj.");
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e8) throw greska(400, "Cilj mora biti broj, nula ili veći.");
    out[k] = r2(v);
  }
  return out;
}

const SQL = {
  postavke: "SELECT vrijednost FROM kpi_postavke WHERE kljuc = 'ciljevi'",
  spremi: "INSERT INTO kpi_postavke (kljuc, vrijednost) VALUES ('ciljevi', $1) ON CONFLICT (kljuc) DO UPDATE SET vrijednost = kpi_postavke.vrijednost || EXCLUDED.vrijednost, izmijenjeno = now()",
  nesukladnosti: "SELECT godina, broj, status, podaci->>'datum' AS datum, podaci->>'izvor' AS izvor, podaci->>'projektId' AS projekt_id, left(podaci->>'opis', 300) AS opis FROM nesukladnosti WHERE podaci->>'izvor' = 'reklamacija kupca' ORDER BY godina DESC, broj DESC",
};

function registrirajKpi(app, d) {
  const { pool, autentikacija, ucitajPozicijuZaposlenika, ucitajKljuc, pozicijeNadzor = [] } = d;
  const pripremi = async () => {
    try {
      await pool.query("CREATE TABLE IF NOT EXISTS kpi_postavke (kljuc text PRIMARY KEY, vrijednost jsonb NOT NULL, izmijenjeno timestamptz NOT NULL DEFAULT now())");
      await pool.query("ALTER TABLE kpi_postavke ENABLE ROW LEVEL SECURITY");
      await pool.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON kpi_postavke FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON kpi_postavke FROM authenticated; END IF; END $$");
    } catch (e) { console.error("Greška kod pripreme tablice KPI:", e); }
  };
  const obradi = (fn) => async (req, res) => {
    try {
      const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
      if (!pozicijeNadzor.includes(pozicija?.id)) throw greska(403, "KPI vide samo direktor i glavni administrator.");
      await fn(req, res);
    } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      console.error("Greška KPI:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  const ciljevi = async () => (await pool.query(SQL.postavke)).rows[0]?.vrijednost || {};

  app.get("/api/kpi", autentikacija, obradi(async (req, res) => {
    const [c, ns, sati, nalozi] = await Promise.all([ciljevi(), pool.query(SQL.nesukladnosti), ucitajKljuc("satiPoNalogu"), ucitajKljuc("radniNalozi")]);
    res.json({
      ciljevi: c, sati: satiProjekata({ sati, nalozi }),
      nesukladnosti: ns.rows.map((x) => ({ oznaka: `${x.broj}/${String(x.godina).slice(-2)}`, status: x.status, datum: x.datum || "", izvor: x.izvor || "", projektId: x.projekt_id || "", opis: x.opis || "" })),
    });
  }));
  app.put("/api/kpi/ciljevi", autentikacija, obradi(async (req, res) => {
    await pool.query(SQL.spremi, [JSON.stringify(ocistiCiljeve(req.body?.ciljevi))]);
    res.json({ ok: true, ciljevi: await ciljevi() });
  }));
  return { pripremi };
}

module.exports = { registrirajKpi, satiProjekata, ocistiCiljeve, POKAZATELJI };
