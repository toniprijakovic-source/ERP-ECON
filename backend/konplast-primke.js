// Konplastove PRIMKE (PDF) → materijal po projektu u zaradi, i prijedlog raspodjele pri ovjeri ulaznog računa. Uz to čitanje Konplastove
// "Obavijesti o knjiženju" (OKI, odobrenje kupcu) — vidi izlazni-racuni.js.
//
//  • Kolegica u Konplastu uz ulazni račun prilaže primku ("PRIMKA 510.pdf" u mapi računa, Kipos_dokumenti\1\<god>\Dokumenti_UFA\UFA|UFF\<n>).
//    Primka nosi "Projekat/Mj.troš.: 170-286 RN 170-286_…" — knjigovodstveni RN na koji ide materijal — te šifru, naziv, količinu, jedinicu,
//    nabavnu cijenu i iznos svake stavke. Jedan PDF može imati više primki (svaka stranica svoja, svaka sa svojim RN-om).
//  • Most (samo čita Konplast) šalje PDF ovamo (PUT /api/most/konplast/primka); ovdje se pročita tekst s položajima (pdf.js, isti čitač kao plan
//    kupaonica) i spremi po datoteci u konplast_primke (bez samog PDF-a — original je u Konplastu).
//  • PRAVILO "jedan račun = jedan izvor troška" (odluka korisnika 10.12.2026.): primka je trošak projekta samo za račun koji NIJE ovjeren u ERP-u
//    i koji je prije početka ovjere u ERP-u (granica = "Preuzimanje od" iz postavki ovjere). Ovjereni račun ide kroz raspodjelu u ERP-u.
//    Izračun je u aplikaciji (zarada, izlazniRacuni.js); ovdje se daju primke, stanje njihovih računa u ERP-u i granica.
const crypto = require("crypto");

const greska = (status, poruka) => Object.assign(new Error(poruka), { httpStatus: status });
const tekst = (v, max) => String(v ?? "").replace(/[\u0000-\u001F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
const RACUN_KLJUC = /^\d{4}\/(UFA|UFF)\/[0-9]{1,12}$/;
const NAZIV_DATOTEKE = /^[^\\/:*?"<>|\u0000-\u001F]{1,160}$/;
const KOD_RN = /^\d{1,3}-\d{1,3}(?:-\d{1,3})?$/;
const MAX_DATOTEKA = 20 * 1024 * 1024;

// "3.904" → 3904, "1,020" → 1.02, "-2.500,00" → -2500; nije broj → NaN
const brojHr = (s) => {
  const t = String(s ?? "").trim();
  if (!/^-?\d{1,3}(\.\d{3})*(,\d+)?$|^-?\d+(,\d+)?$/.test(t)) return NaN;
  return Number(t.replace(/\./g, "").replace(",", "."));
};
const isoIzHr = (s) => { const m = /(\d{2})\.(\d{2})\.(\d{4})/.exec(String(s || "")); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; };

// Stavke teksta jedne stranice (tekstPdfa: { s, x, y, w }) → retci (y unutar 2,5 pt), svaki redak po x.
function retci(stavke) {
  const out = [];
  [...(stavke || [])].sort((a, b) => a.y - b.y || a.x - b.x).forEach((it) => {
    const r = out.find((x) => Math.abs(x.y - it.y) <= 2.5);
    if (r) r.st.push(it); else out.push({ y: it.y, st: [it] });
  });
  out.forEach((r) => r.st.sort((a, b) => a.x - b.x));
  return out.sort((a, b) => a.y - b.y);
}

// ---------- PRIMKA ----------
// Zaglavlje: "PRIMKA" + "2026/166", "Datum: 24.04.2026", "P.partner: 969 DOBAVLJAČ…", "Datum dokum.: 10.04.2026", "Skladište robe: 03 …",
// "Org. dokument: 9123302064", "Projekat/Mj.troš.: 180-68 RN 180-68_…". Stavke ispod retka "rbr Šifra i naziv Količina Jmj Nab. Cijena Rabat izn.
// Nab. Iznos tb" do "EUR" + zbroj. Stupci se određuju po položaju naslova (količina desno poravnata lijevo od "Jmj").
function procitajStranicuPrimke(stranica) {
  const rr = retci(stranica.stavke);
  const tr = (r) => r.st.map((i) => i.s).join(" ");
  let broj = "";
  for (let i = 0; i < rr.length && !broj; i++) {
    const t = tr(rr[i]).trim();
    const m = /PRIMKA\s+(\d{4}\/\d+)/.exec(t);
    if (m) broj = m[1];
    else if (/^PRIMKA$/.test(t) && rr[i + 1]) broj = (/^(\d{4}\/\d+)$/.exec(tr(rr[i + 1]).trim()) || [])[1] || "";
  }
  if (!broj) return null;
  // Vrijednost iza oznake u istom retku (oznaka može biti zalijepljena uz vrijednost u istoj stavci teksta). Oznake se prepoznaju i kad
  // slovo s kvačicom nije pročitano (".").
  const iza = (oznaka) => {
    for (const r of rr) {
      const i = r.st.findIndex((x) => oznaka.test(x.s));
      if (i >= 0) return [r.st[i].s.replace(oznaka, "").trim(), ...r.st.slice(i + 1).map((x) => x.s)].filter(Boolean);
    }
    return [];
  };
  const partner = iza(/^P\.partner:/);
  const projekt = iza(/^Projekat\/Mj\.tro.\.:/);
  const rnKod = KOD_RN.test(projekt[0] || "") ? projekt[0] : "";
  const zaglavlje = {
    broj,
    datum: isoIzHr(iza(/^Datum:/)[0]),
    datumDokumenta: isoIzHr(iza(/^Datum dokum\.:/)[0]),
    partner: { sifra: /^\d+$/.test(partner[0] || "") ? partner[0] : "", naziv: tekst((/^\d+$/.test(partner[0] || "") ? partner.slice(1) : partner).join(" "), 160) },
    skladiste: tekst(iza(/^Skladi.te robe:/).join(" "), 80),
    orgDokument: tekst(iza(/^Org\. dokument:/).join(" "), 60),
    rn: rnKod,
    rnOpis: tekst((rnKod ? projekt.slice(1) : projekt).join(" "), 160),
  };
  // Stupci iz naslova stavki.
  const hi = rr.findIndex((r) => r.st.some((x) => /^Koli.ina/.test(x.s)) && r.st.some((x) => /^Jmj/.test(x.s)));
  const stavke = [];
  let zbroj = null;
  if (hi >= 0) {
    const h = rr[hi].st;
    const xOf = (re, zadano) => h.find((x) => re.test(x.s))?.x ?? zadano;
    const xSif = xOf(/^.ifra/, 50), xKol = xOf(/^Koli.ina/, 293), xJmj = xOf(/^Jmj/, 331), xCij = xOf(/^Nab\.\s*Cijena/, 346), xRab = xOf(/^Rabat/, 402), xIzn = xOf(/^Nab\.\s*Iznos/, 448), xTb = xOf(/^tb$/, 503);
    for (let i = hi + 1; i < rr.length; i++) {
      const st = rr[i].st;
      const t = tr(rr[i]);
      if (/^Napomena:/.test(t) || /Izradio:/.test(t)) break;
      if (st.length === 1 && st[0].s === "EUR") {
        // zbroj je u sljedećem retku (ili u istom), desno — prvi broj u stupcu iznosa
        const sljedeci = rr[i + 1]?.st || [];
        const z = sljedeci.find((x) => x.x > xRab && Number.isFinite(brojHr(x.s)));
        if (z) zbroj = brojHr(z.s);
        break;
      }
      // Stavka = količina (desno poravnata, lijevo od stupca Jmj) + iznos u stupcu "Nab. Iznos". Jedinica može nedostajati ("562" bez "kg")
      // ili imati znamenku ("m2").
      const jeBroj = (x) => Number.isFinite(brojHr(x.s));
      const iznos = [...st].reverse().find((x) => x.x >= xIzn - 40 && x.x < xTb - 2 && jeBroj(x));
      const kol = [...st].reverse().find((x) => x.x > xKol - 60 && x.x < xJmj - 1 && jeBroj(x));
      if (!iznos || !kol) {
        // nastavak naziva prethodne stavke (dugi naziv u dva retka)
        const n = st.filter((x) => x.x < xKol - 40).map((x) => x.s).join(" ").trim();
        if (n && stavke.length && !st.some((x) => jeBroj(x) && x.x > xKol - 60)) stavke[stavke.length - 1].naziv = tekst(`${stavke[stavke.length - 1].naziv} ${n}`, 200);
        continue;
      }
      const jm = st.find((x) => Math.abs(x.x - xJmj) <= 14 && /^[A-Za-zčćšžđČĆŠŽĐ][A-Za-zčćšžđČĆŠŽĐ0-9³².]{0,7}$/.test(x.s));
      const cij = st.find((x) => x.x > Math.max(kol.x, jm?.x ?? 0) && x.x < xRab - 2 && jeBroj(x));
      const rabat = st.find((x) => x !== cij && x !== iznos && x.x >= xRab - 2 && x.x < iznos.x && jeBroj(x));
      const lijevo = st.filter((x) => x.x >= xSif - 8 && x.x < kol.x && x !== kol).map((x) => x.s).join(" ").trim();
      const m = /^(\S*\d\S*)\s+(.+)$/.exec(lijevo);
      stavke.push({
        sifra: m ? tekst(m[1], 30) : "", naziv: tekst(m ? m[2] : lijevo, 200), kolicina: r4(brojHr(kol.s)), jm: tekst(jm?.s || "", 8),
        cijena: cij ? r4(brojHr(cij.s)) : 0, rabat: rabat ? r2(brojHr(rabat.s)) : 0, iznos: iznos ? r2(brojHr(iznos.s)) : 0,
      });
    }
  }
  const zbrojStavki = r2(stavke.reduce((a, s) => a + s.iznos, 0));
  return { ...zaglavlje, stavke, iznos: zbroj != null ? r2(zbroj) : zbrojStavki, zbrojStavki };
}

// Sve primke iz PDF-a (stranice iz tekstPdfa). Primka preko više stranica (isti broj) spaja se u jednu.
function procitajPrimke(stranice) {
  const out = [];
  (stranice || []).forEach((s) => {
    const p = procitajStranicuPrimke(s);
    if (!p) return;
    const zadnja = out[out.length - 1];
    if (zadnja && zadnja.broj === p.broj) {
      zadnja.stavke.push(...p.stavke);
      zadnja.zbrojStavki = r2(zadnja.zbrojStavki + p.zbrojStavki);
      zadnja.iznos = p.iznos && p.iznos !== p.zbrojStavki ? p.iznos : zadnja.zbrojStavki;
      ["rn", "rnOpis", "datum", "datumDokumenta", "orgDokument"].forEach((k) => { if (!zadnja[k] && p[k]) zadnja[k] = p[k]; });
    } else out.push(p);
  });
  return out.map((p) => ({ ...p, stavke: p.stavke.slice(0, 200), uskladeno: Math.abs(p.iznos - p.zbrojStavki) <= 0.05 }));
}

// ---------- OKI: Obavijest o knjiženju (odobrenje / terećenje kupca) ----------
// "OBAVIJEST O KNJIŽENJU br.: 4/1/6", "U VAŠU KORIST ( IFB 26-179/1/15 )" ili "( )", "Ovime Vas odobravamo po računu br.179/1/15 …",
// "Vrijednost : -1.490,00 EUR", "P D V 25% : -372,50 EUR", "U K U P N O : -1.862,50 EUR", "MJESTO I DATUM: Prelog 05.11.2026".
// Predznak je kao u dokumentu: minus = odobrenje (umanjuje prihod), plus = storno odobrenja / terećenje.
function procitajOki(stranice) {
  const t = (stranice || []).map((s) => retci(s.stavke).map((r) => r.st.map((x) => x.s).join(" ")).join(" ")).join(" ").replace(/\s+/g, " ");
  const broj = (/OBAVIJEST O KNJI.ENJU\s*br\.?:?\s*(\d+\/\d+\/\d+)/i.exec(t) || [])[1] || "";
  if (!broj) throw greska(400, "Nije prepoznata obavijest o knjiženju (nema broja).");
  const iznos = (re) => { const m = re.exec(t); return m ? brojHr(m[1]) : NaN; };
  const neto = iznos(/Vrijednost\s*:\s*(-?[\d.]+,\d{2})\s*EUR/i);
  if (!Number.isFinite(neto)) throw greska(400, "Nije pročitana vrijednost obavijesti o knjiženju.");
  const pdv = iznos(/P\s*D\s*V\s*\d+\s*%\s*:\s*(-?[\d.]+,\d{2})/i);
  const ukupno = iznos(/U\s*K\s*U\s*P\s*N\s*O\s*:\s*(-?[\d.]+,\d{2})/i);
  // Veza na račun: "( IFB 26-179/1/15 )", "( IFZ 26-96/1/8 )", "( IFB 60 )" ili u opisu "po računu br.226/1/15".
  let veza = null;
  const mz = /\(\s*(IFB|IFZ)\s+(?:\d{2}-)?(\d+(?:\/\d+\/\d+)?)\s*\)/.exec(t);
  if (mz) veza = { vrsta: mz[1], broj: mz[2] };
  const mo = /po\s+ra.unu\s+br\.?\s*(\d+\/\d+\/\d+)/i.exec(t);
  if (mo && (!veza || !veza.broj.includes("/"))) veza = { vrsta: veza?.vrsta || "", broj: mo[1] };
  const datum = isoIzHr((/MJESTO I DATUM:\s*\S+\s+(\d{2}\.\d{2}\.\d{4})/.exec(t) || [])[1]) || isoIzHr((/Datum:\s*(\d{2}\.\d{2}\.\d{4})/.exec(t) || [])[1]);
  const oibi = [...t.matchAll(/OIB:\s*(\d{11})/g)].map((m) => m[1]);
  const opis = tekst((/Veza povratnica:\s*(.*?)\s*Vrijednost\s*:/.exec(t) || [])[1], 300).replace(/^0\s+/, "");
  return {
    vrsta: "odobrenje", dokument: "OKI", broj, datum, valuta: "EUR",
    kupac: { oib: oibi.length > 1 ? oibi[oibi.length - 1] : "", naziv: "" },
    iznosi: { neto: r2(neto), pdv: Number.isFinite(pdv) ? r2(pdv) : 0, ukupno: Number.isFinite(ukupno) ? r2(ukupno) : r2(neto) },
    napomene: [opis ? `Obavijest o knjiženju ${broj}: ${opis}` : `Obavijest o knjiženju ${broj}`],
    vezaRacun: veza, stavke: [],
  };
}

const SQL = {
  poIzvoru: "SELECT id, sazetak FROM konplast_primke WHERE izvor_kljuc = $1",
  unos: "INSERT INTO konplast_primke (id, izvor_kljuc, racun_kljuc, sazetak, podaci) VALUES ($1,$2,$3,$4,$5)",
  izmjena: "UPDATE konplast_primke SET sazetak = $2, podaci = $3, izmijenjeno = now() WHERE id = $1",
  sve: "SELECT izvor_kljuc, racun_kljuc, podaci, izmijenjeno FROM konplast_primke ORDER BY izmijenjeno",
  zaRacun: "SELECT izvor_kljuc, podaci FROM konplast_primke WHERE racun_kljuc = $1 ORDER BY izvor_kljuc",
  statusRacuna: "SELECT izvor_kljuc, status FROM ulazni_racuni WHERE izvor_kljuc = ANY($1)",
  granica: "SELECT vrijednost FROM ulazni_racuni_postavke WHERE kljuc = 'uvozOd'",
};

// Primke iz više datoteka: ista primka (broj) može biti priložena uz više računa ili ponovno ispisana — ostaje zadnja izmijenjena.
function jedinstvenePrimke(redovi) {
  const m = new Map();
  (redovi || []).forEach((r) => (r.podaci?.primke || []).forEach((p) => m.set(p.broj, { ...p, racunKljuc: r.racun_kljuc, datoteka: r.podaci?.datoteka || "" })));
  return [...m.values()];
}

// Za zaradu (samo direktor i glavni administrator, poziva izlazni-racuni.js): primke sažeto + je li njihov račun ovjeren u ERP-u + granica.
async function primkeZaZaradu(pool) {
  let redovi;
  try { redovi = (await pool.query(SQL.sve)).rows; } catch { return { primke: [], granica: "" }; }
  const primke = jedinstvenePrimke(redovi);
  const kljucevi = [...new Set(primke.map((p) => p.racunKljuc))];
  let statusi = new Map(), granica = "";
  try { statusi = new Map((await pool.query(SQL.statusRacuna, [kljucevi])).rows.map((r) => [r.izvor_kljuc, r.status])); } catch { /* ovjera još nije pripremljena */ }
  try { const g = (await pool.query(SQL.granica)).rows[0]?.vrijednost; granica = /^\d{4}-\d{2}-\d{2}$/.test(String(g || "")) ? String(g) : ""; } catch { /* nema postavki */ }
  return {
    granica,
    primke: primke.map((p) => ({
      broj: p.broj, datum: p.datum, datumDokumenta: p.datumDokumenta, partner: p.partner?.naziv || "", orgDokument: p.orgDokument, rn: p.rn,
      rnOpis: p.rnOpis, iznos: p.iznos, brojStavki: (p.stavke || []).length, racunKljuc: p.racunKljuc, statusRacuna: statusi.get(p.racunKljuc) || "",
    })),
  };
}

// Za ovjeru jednog računa: primke iz iste Konplast mape (racun_kljuc = izvor_kljuc ulaznog računa), sa stavkama.
async function primkeZaRacun(pool, racunKljuc) {
  if (!RACUN_KLJUC.test(String(racunKljuc || ""))) return [];
  try { return jedinstvenePrimke((await pool.query(SQL.zaRacun, [racunKljuc])).rows).map(({ racunKljuc: _, datoteka: __, ...p }) => p); } catch { return []; }
}

function registrirajKonplastPrimke(app, d) {
  const { pool, express, mostAutentikacija, tekstPdfa } = d;

  const pripremi = async () => {
    try {
      await pool.query(`CREATE TABLE IF NOT EXISTS konplast_primke (
        id text PRIMARY KEY, izvor_kljuc text NOT NULL, racun_kljuc text NOT NULL, sazetak text NOT NULL DEFAULT '', podaci jsonb NOT NULL,
        primljeno timestamptz NOT NULL DEFAULT now(), izmijenjeno timestamptz NOT NULL DEFAULT now())`);
      await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_konplast_primke_izvor ON konplast_primke (izvor_kljuc)");
      await pool.query("CREATE INDEX IF NOT EXISTS idx_konplast_primke_racun ON konplast_primke (racun_kljuc)");
      await pool.query("ALTER TABLE konplast_primke ENABLE ROW LEVEL SECURITY");
      await pool.query("DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON konplast_primke FROM anon; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON konplast_primke FROM authenticated; END IF; END $$");
    } catch (e) {
      console.error("Greška kod pripreme tablice primki:", e);
    }
  };

  const obradi = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.message });
      console.error("Greška primki:", e);
      res.status(500).json({ error: "Greška na poslužitelju — pokušaj ponovno." });
    }
  };
  const sirovo = express.raw({ type: () => true, limit: MAX_DATOTEKA });

  // Most: PUT /api/most/konplast/primka?racun=2026/UFA/001492&naziv=PRIMKA 510.pdf — tijelo je PDF.
  app.put("/api/most/konplast/primka", mostAutentikacija, sirovo, obradi(async (req, res) => {
    const racunKljuc = String(req.query.racun || "");
    const naziv = String(req.query.naziv || "");
    if (!RACUN_KLJUC.test(racunKljuc)) throw greska(400, "Neispravna mapa računa.");
    if (!NAZIV_DATOTEKE.test(naziv) || !/\.pdf$/i.test(naziv)) throw greska(400, "Neispravan naziv primke.");
    const bajtovi = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (bajtovi.length < 5 || bajtovi.subarray(0, 5).toString("latin1") !== "%PDF-") throw greska(400, "Primka nije PDF.");
    const sazetak = crypto.createHash("sha256").update(bajtovi).digest("hex");
    const izvorKljuc = `${racunKljuc}/${naziv}`;
    const postojeci = (await pool.query(SQL.poIzvoru, [izvorKljuc])).rows[0];
    if (postojeci?.sazetak === sazetak) return res.json({ id: postojeci.id, stanje: "isti" });
    const primke = procitajPrimke(await tekstPdfa(bajtovi));
    if (!primke.length) throw greska(400, "U PDF-u nije prepoznata nijedna primka.");
    const podaci = { datoteka: naziv, primke };
    if (postojeci) {
      await pool.query(SQL.izmjena, [postojeci.id, sazetak, JSON.stringify(podaci)]);
      return res.json({ id: postojeci.id, stanje: "izmijenjen", primki: primke.length });
    }
    const id = crypto.randomUUID();
    await pool.query(SQL.unos, [id, izvorKljuc, racunKljuc, sazetak, JSON.stringify(podaci)]);
    res.json({ id, stanje: "novi", primki: primke.length });
  }));

  return { pripremi };
}

module.exports = { registrirajKonplastPrimke, procitajPrimke, procitajOki, primkeZaZaradu, primkeZaRacun, jedinstvenePrimke, brojHr };
