// Mape ponuda na serveru ECON-R550 — poslužiteljska strana (most radi u most/lib/mape-ponuda.js; odluke vlasnika 14.12.2026).
//
// Svaka NOVA ponuda (i laser ponuda) dobiva mapu "PON-2026-047_Naziv" u mapi kupca i statusa (U izradi, Poslano, Prihvaćeno, Odbijeno,
// Nismo nudili) u Econ_<god>_Ponude\ECON_Ponude_<god>_<HR|INO|LASER>; kad se status promijeni, most mapu premjesti. "Nova" znači:
// ponude nije bilo na popisu zapamćenom pri prvom pokretanju (most_stanje "mapePonudaPocetak"). Postojeća mapa čije ime počinje brojem
// ponude se poveže. Revizije (_revN) dijele mapu osnovnog broja, a mapa prati status najnovije verzije.
//
// Dok premještanje nije uključeno (Direktorski pregled → Stanje servera), most samo javlja popis onoga što bi napravio. Putanje mapa
// (za poveznicu na ponudi) i stanje su u most_stanje "mapePonuda"; postavke u "mapePonudaPostavke".
const tekst = (v, max) => String(v ?? "").slice(0, max);
const iso = (v) => (v ? new Date(v).toISOString() : null);
const PUTANJA = /^(?:[A-Za-z]:[\\/]|\\\\[^\\])/;
const OSNOVNI = /^(PON|LAS)-\d{4}-\d{1,5}$/i;
const VRSTE_STAVKI = ["statusna", "nova", "premjesti"];
const CUVAJ_POVIJEST = 300;
const MAX_MAPA = 3000;

// ---------------- Čista logika (testovi: test/mape-ponuda.test.js) ----------------
const osnovniBroj = (b) => String(b || "").trim().replace(/_rev\d+$/i, "").toUpperCase();
const brojRevizije = (b) => { const m = /_rev(\d+)$/i.exec(String(b || "").trim()); return m ? Number(m[1]) : 0; };

// Ponude za most: po osnovnom broju samo najnovija verzija (najveći _revN). Laser ponude idu u LASER, ostale u HR/INO po odabiru na ponudi.
function ponudeZaMape({ ponude, ponudeLasera, kupci, projekti, pocetak }) {
  const kupacPoId = new Map((kupci || []).filter((k) => k?.id).map((k) => [k.id, k]));
  const sifraPoId = new Map((projekti || []).filter((p) => p?.id).map((p) => [p.id, String(p.sifra || "").trim()]));
  const bili = new Set((pocetak?.postojeci || []).map((b) => String(b).toUpperCase()));
  const najnovije = new Map();
  const dodaj = (lista, laser) => {
    for (const p of Array.isArray(lista) ? lista : []) {
      const broj = osnovniBroj(p?.broj);
      if (!OSNOVNI.test(broj) || broj.startsWith("LAS") !== laser) continue;
      const prije = najnovije.get(broj);
      if (!prije || brojRevizije(p.broj) >= brojRevizije(prije.p.broj)) najnovije.set(broj, { p, laser });
    }
  };
  dodaj(ponude, false);
  dodaj(ponudeLasera, true);
  return [...najnovije.entries()].map(([broj, { p, laser }]) => {
    const kupac = kupacPoId.get(p.kupacId);
    return {
      broj,
      vrsta: laser ? "LASER" : p.trziste === "HR" || p.trziste === "INO" ? p.trziste : null,
      kupacId: tekst(p.kupacId || "", 80),
      kupac: tekst(kupac?.naziv || "", 200),
      mapaKupca: tekst(String((laser ? kupac?.mapaPonudaLaser : kupac?.mapaPonuda) || "").trim(), 100),
      naziv: tekst(p.naziv || "", 200),
      status: tekst(p.status || "", 30),
      projektSifra: p.status === "Prihvaćena" ? tekst(sifraPoId.get(p.projektId) || "", 60) : "",
      nova: !bili.has(broj),
    };
  });
}
const pocetniPopis = ({ ponude, ponudeLasera }) => [...new Set([...(ponude || []), ...(ponudeLasera || [])].map((p) => osnovniBroj(p?.broj)).filter((b) => OSNOVNI.test(b)))];

// Javljanje mosta — samo dopuštena polja, duljine i broj stavki.
function ocistiJavljanje(b) {
  const stavka = (s) => (s && VRSTE_STAVKI.includes(s.vrsta) && PUTANJA.test(tekst(s.do, 400)) && (s.vrsta === "nova" || PUTANJA.test(tekst(s.od, 400)))
    ? { vrsta: s.vrsta, broj: OSNOVNI.test(String(s.broj || "")) ? String(s.broj).toUpperCase() : "", status: tekst(s.status, 30), od: s.vrsta === "nova" ? "" : tekst(s.od, 400), do: tekst(s.do, 400), kupac: tekst(s.kupac, 100), ...(s.novaMapaKupca ? { novaMapaKupca: true } : {}) }
    : null);
  const popis = (v, max, dodaj = (o) => o) => (Array.isArray(v) ? v.slice(0, max) : []).map((s) => { const o = stavka(s); return o ? dodaj(o, s) : null; }).filter(Boolean);
  const mape = {};
  for (const [k, v] of Object.entries(b?.mape && typeof b.mape === "object" ? b.mape : {}).slice(0, MAX_MAPA)) {
    if (OSNOVNI.test(k) && PUTANJA.test(tekst(v, 400))) mape[k.toUpperCase()] = tekst(v, 400);
  }
  return {
    ukljuceno: !!b?.ukljuceno,
    plan: popis(b?.plan, 500),
    provedeno: popis(b?.provedeno, 300, (o, s) => ({ ...o, vrijeme: iso(Date.parse(s.vrijeme) ? s.vrijeme : Date.now()) })),
    ceka: popis(b?.ceka, 300, (o, s) => ({ ...o, greska: tekst(s.greska, 400) })),
    preskoceno: (Array.isArray(b?.preskoceno) ? b.preskoceno.slice(0, 300) : []).map((x) => ({ broj: OSNOVNI.test(String(x?.broj || "")) ? String(x.broj).toUpperCase() : "", status: tekst(x?.status, 30), mapa: tekst(x?.mapa, 400), razlog: tekst(x?.razlog, 400) })).filter((x) => x.razlog),
    mape,
    mapeKupaca: (Array.isArray(b?.mapeKupaca) ? b.mapeKupaca.slice(0, 500) : []).map((x) => ({ kupacId: tekst(x?.kupacId, 80), vrsta: ["HR", "INO", "LASER"].includes(x?.vrsta) ? x.vrsta : "", mapa: tekst(x?.mapa, 100), izvor: ["rucno", "postojeca", "nova"].includes(x?.izvor) ? x.izvor : "" })).filter((x) => x.kupacId && x.vrsta && x.mapa),
  };
}

// ---------------- Rute ----------------
function registrirajMapePonuda(app, d) {
  const { pool, autentikacija, mostAutentikacija, ucitajKljuc, ucitajPozicijuZaposlenika, izracunajDozvoljeneKljuceve, dozvolaZaKarticu } = d;
  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) { console.error("Greška mapa ponuda:", req.method, req.path, e); res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." }); }
  };
  const ucitajStanje = async (kljuc) => (await pool.query("SELECT vrijednost FROM most_stanje WHERE kljuc = $1", [kljuc])).rows[0]?.vrijednost ?? null;
  const spremiStanje = (kljuc, vrijednost) => pool.query(
    `INSERT INTO most_stanje (kljuc, vrijednost, azurirano) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (kljuc) DO UPDATE SET vrijednost = EXCLUDED.vrijednost, azurirano = now()`, [kljuc, JSON.stringify(vrijednost)]);

  // Početni popis postojećih ponuda (samo nove dobivaju mapu): pri pokretanju ili prvom upitu mosta, samo jednom.
  let pocetakObecanje = null;
  const osigurajPocetak = () => {
    if (!pocetakObecanje) {
      pocetakObecanje = (async () => {
        const postoji = await ucitajStanje("mapePonudaPocetak");
        if (Array.isArray(postoji?.postojeci)) return postoji;
        const [ponude, ponudeLasera] = await Promise.all([ucitajKljuc("ponude"), ucitajKljuc("ponudeLasera")]);
        const pocetak = { vrijeme: new Date().toISOString(), postojeci: pocetniPopis({ ponude, ponudeLasera }) };
        await spremiStanje("mapePonudaPocetak", pocetak);
        return pocetak;
      })().catch((e) => { pocetakObecanje = null; throw e; });
    }
    return pocetakObecanje;
  };
  const pripremi = async () => { try { await osigurajPocetak(); } catch (e) { console.error("Greška kod pripreme mapa ponuda:", e); } };

  // ---- Most ----
  app.get("/api/most/ponude-za-mape", mostAutentikacija, obradi(async (req, res) => {
    const pocetak = await osigurajPocetak();
    const [ponude, ponudeLasera, kupci, projekti, postavke] = await Promise.all([ucitajKljuc("ponude"), ucitajKljuc("ponudeLasera"), ucitajKljuc("kupci"), ucitajKljuc("projekti"), ucitajStanje("mapePonudaPostavke")]);
    res.json({ ukljuceno: !!postavke?.ukljuceno, ponude: ponudeZaMape({ ponude, ponudeLasera, kupci, projekti, pocetak }) });
  }));
  app.post("/api/most/mape-ponuda", mostAutentikacija, obradi(async (req, res) => {
    const b = ocistiJavljanje(req.body || {});
    const staro = (await ucitajStanje("mapePonuda")) || {};
    const povijest = [...b.provedeno.slice().reverse(), ...(Array.isArray(staro.povijest) ? staro.povijest : [])].slice(0, CUVAJ_POVIJEST);
    await spremiStanje("mapePonuda", { vrijeme: new Date().toISOString(), ukljuceno: b.ukljuceno, plan: b.plan, ceka: b.ceka, preskoceno: b.preskoceno, povijest, mape: b.mape, mapeKupaca: b.mapeKupaca, zadnjiKrug: b.provedeno.length });
    res.json({ ok: true });
  }));

  // ---- Aplikacija: putanje mapa za poveznicu na ponudi (tko vidi ponude ili laser ponude) ----
  app.get("/api/mape-ponuda", autentikacija, obradi(async (req, res) => {
    const doz = izracunajDozvoljeneKljuceve(await ucitajPozicijuZaposlenika(req.zaposlenikId));
    if (!doz.citljivo.has("ponude") && !doz.citljivo.has("ponudeLasera")) return res.status(403).json({ error: "Vaša pozicija nema pristup ponudama." });
    const st = (await ucitajStanje("mapePonuda")) || {};
    res.json({ mape: st.mape && typeof st.mape === "object" ? st.mape : {}, mapeKupaca: Array.isArray(st.mapeKupaca) ? st.mapeKupaca : [], javljeno: st.vrijeme || null });
  }));

  // ---- Stanje servera (Direktorski pregled → Stanje servera): pregled i uključivanje ----
  const ovlast = async (req, res, izmjene) => {
    const pozicija = await ucitajPozicijuZaposlenika(req.zaposlenikId);
    const moduli = pozicija?.moduli?.length ? pozicija.moduli : ["dashboard"];
    const dz = dozvolaZaKarticu(pozicija, "direktor", "server");
    if (!moduli.includes("direktor") || !dz.pristup || (izmjene && !dz.izmjene)) { res.status(403).json({ error: "Vaša pozicija nema pristup stanju servera." }); return false; }
    return true;
  };
  app.get("/api/server/mape-ponuda", autentikacija, obradi(async (req, res) => {
    if (!(await ovlast(req, res, false))) return;
    const [st, post, pocetak] = await Promise.all([ucitajStanje("mapePonuda"), ucitajStanje("mapePonudaPostavke"), ucitajStanje("mapePonudaPocetak")]);
    const s = st || {};
    res.json({
      postavke: { ukljuceno: !!post?.ukljuceno, ukljucenoOd: post?.ukljucenoOd || null, promijenio: post?.promijenio || null },
      od: pocetak?.vrijeme || null,
      javljeno: s.vrijeme || null,
      plan: Array.isArray(s.plan) ? s.plan : [],
      ceka: Array.isArray(s.ceka) ? s.ceka : [],
      preskoceno: Array.isArray(s.preskoceno) ? s.preskoceno : [],
      povijest: Array.isArray(s.povijest) ? s.povijest.slice(0, 50) : [],
      brojProvedenih: Array.isArray(s.povijest) ? s.povijest.length : 0,
      brojMapa: s.mape && typeof s.mape === "object" ? Object.keys(s.mape).length : 0,
    });
  }));
  app.put("/api/server/mape-ponuda", autentikacija, obradi(async (req, res) => {
    if (!(await ovlast(req, res, true))) return;
    const b = req.body || {};
    if (typeof b.ukljuceno !== "boolean") return res.status(400).json({ error: "Neispravna vrijednost." });
    const prije = (await ucitajStanje("mapePonudaPostavke")) || {};
    const postavke = { ukljuceno: b.ukljuceno, ukljucenoOd: b.ukljuceno ? (prije.ukljuceno ? prije.ukljucenoOd || new Date().toISOString() : new Date().toISOString()) : prije.ukljucenoOd || null, promijenio: { id: req.zaposlenikId || null, vrijeme: new Date().toISOString() } };
    await spremiStanje("mapePonudaPostavke", postavke);
    res.json({ ok: true, postavke });
  }));

  return { pripremi };
}

module.exports = { registrirajMapePonuda, ponudeZaMape, pocetniPopis, ocistiJavljanje, osnovniBroj };
