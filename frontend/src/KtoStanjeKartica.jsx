// Financije → "Kto stanje" (od 2027-01; backend/kto-stanje.js, izračun ktoStanje.js). Tablica kao Excel knjigovodstva "ECON_Kto stanje":
// stvarni promet računa s izvoda i saldo po danu, plava traka stanja "danas", ispod plan novca (otvoreni računi, plaće, ručne stavke,
// projekcija prihoda iz planiranih isporuka). RBA i Deutsche Bank odvojeno; prijašnje godine iz Excela (uvoz) ili izvoda.
// Vidi samo popis pristupa kartice Banka, uz šifru Banke (omotač RacuniSaSifromBanke u App.jsx).
import React, { useEffect, useMemo, useState } from "react";
import { KTO_POCETAK, projekcijaPrihoda, izracunKto, stanjeBanke, ZADANO_UKLJUCI, redoviZaExcel, dodajMjesece, NAZIV_PONAVLJANJA, NAZIV_KATEGORIJE } from "./ktoStanje.js";
import { napraviXlsx } from "./xlsxStil.js";

const novac = (n, valuta = "EUR") => new Intl.NumberFormat("hr-HR", { style: "currency", currency: valuta, maximumFractionDigits: 2 }).format(Number(n) || 0);
const novac0 = (n) => new Intl.NumberFormat("hr-HR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const broj = (n) => (n ? new Intl.NumberFormat("hr-HR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n) : "");
const dat = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("hr-HR") : "");
const MJESECI = ["siječanj", "veljača", "ožujak", "travanj", "svibanj", "lipanj", "srpanj", "kolovoz", "rujan", "listopad", "studeni", "prosinac"];
const nazivMjeseca = (m) => `${MJESECI[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}.`;
const th = { fontSize: 11, color: "var(--ink-faint)", textAlign: "left", padding: "4px 6px", fontWeight: 600, whiteSpace: "nowrap", position: "sticky", top: 0, background: "var(--paper, #fff)", zIndex: 1 };
const thD = { ...th, textAlign: "right" };
const td = { padding: "3px 6px", borderTop: "1px solid var(--line)", verticalAlign: "top", fontSize: 12 };
const tdD = { ...td, textAlign: "right", whiteSpace: "nowrap", fontFamily: "var(--f-mono, monospace)" };
const ROZA = "#c03fb3", CRVENA = "#d32f2f", ZELENA = "#1e8a4c", PLAVA = "#00B0F0", SVIJETLOPLAVA = "#BDD7EE";
const NAZIV_IZVORA = { termin: "termin isporuke", kupaonice: "plan kupaonica", rok: "rok projekta", otpremnica: "isporučeno, nefakturirano" };

function Kartica({ naslov, vrijednost, pod, boja }) {
  return (
    <div className="card" style={{ padding: "10px 14px" }}>
      <div style={{ fontSize: 12, color: "var(--ink-soft)" }}>{naslov}</div>
      <div className="f-mono" style={{ fontSize: 19, fontWeight: 700, color: boja || "var(--ink)" }}>{vrijednost}</div>
      {pod && <div style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>{pod}</div>}
    </div>
  );
}

function Prozor({ naslov, onClose, children, podnozje, sirina = 560 }) {
  return (
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-panel" style={{ maxWidth: sirina }}>
        <div className="modal-header"><h3>{naslov}</h3><button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Zatvori">✕</button></div>
        <div className="modal-body">{children}</div>
        {podnozje && <div className="modal-footer">{podnozje}</div>}
      </div>
    </div>
  );
}
// Stanje računa na vrhu (kao kartica Banka): klik odabire račun; upozorenja izvoda i mosta te razlika prema zadnjem izvodu.
const dana = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "dan" : "dana"}`;
function BankaVrh({ sazetak, racun, onOdaberi }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 10, marginBottom: 12 }}>
      {sazetak.racuni.map((r) => {
        const upozorenja = [...r.upozorenja, ...(Math.abs(r.razlika) > 0.01 ? [`Stanje ovdje nije jednako završnom stanju zadnjeg izvoda (${novac(r.zadnji?.zavrsno)}), razlika ${novac(r.razlika)} — provjerite izvode na kartici Banka – izvodi.`] : [])];
        return (
          <button type="button" key={r.kljuc} className="card" onClick={() => onOdaberi(r.kljuc)} aria-pressed={r.kljuc === racun}
            style={{ padding: "10px 14px", textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit", width: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-start", outline: r.kljuc === racun ? "2px solid var(--accent, #e0a800)" : "none" }}>
            <div style={{ fontSize: 12, color: "var(--ink-soft)", fontWeight: 600 }}>{r.naziv} — na računu</div>
            <div className="f-mono" style={{ fontSize: 19, fontWeight: 700, color: r.stanje < 0 ? CRVENA : "var(--ink)" }}>{novac(r.stanje)}</div>
            <div style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>
              {r.zadnji ? `zadnji izvod ${dat(r.zadnji.datum)}${r.zadnji.broj ? ` (br. ${r.zadnji.broj})` : ""}${r.danaOdZadnjeg > 0 ? `, prije ${dana(r.danaOdZadnjeg)}` : ""}` : "nema izvoda"}
              {r.donosIzracunat ? " · donos izračunat (izvod bez početnog stanja)" : ""}
            </div>
            {upozorenja.map((u) => <div key={u} style={{ marginTop: 5, fontSize: 11.5, color: CRVENA }}>⚠ {u}</div>)}
          </button>
        );
      })}
      {sazetak.racuni.length > 1 && <Kartica naslov="Ukupno na računima" vrijednost={novac(sazetak.ukupno)} pod={sazetak.racuni.map((r) => r.naziv).join(" + ")} />}
    </div>
  );
}

const Polje = ({ label, children }) => <label style={{ display: "block", marginBottom: 10 }}><span className="label" style={{ display: "block", fontSize: 12, marginBottom: 3 }}>{label}</span>{children}</label>;

// Boja retka plana (kao Excel: ružičasto = očekivani priljev po računu, crno = odljev, crveno = sporno; zeleno = projekcija iz isporuka).
const bojaRetka = (r) => (r.sporno ? CRVENA : r.vrsta === "projekcija" ? ZELENA : r.iznos > 0 ? ROZA : "var(--ink)");

function FormaPlana({ pocetna, onSpremi, onClose, onObrisi }) {
  const [f, setF] = useState(() => ({ racun: "rba", opis: "", iznos: "", smjer: "odljev", datum: "", ponavljanje: "jednom", doDatuma: "", kategorija: "ostalo", rn: "", napomena: "", ...pocetna }));
  const [radi, setRadi] = useState(false);
  const p = (k) => (e) => setF({ ...f, [k]: e.target.value });
  // "9.688,64" i "9688,64" (hrvatski zapis) ili "9688.64"
  // "1.234" (točka tisućica, bez decimala) = 1234; "9688.64" = decimalna točka
  const iznosBroj = (v) => { let t = String(v ?? "").trim().replace(/\s/g, ""); if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); return Number(t) || 0; };
  const spremi = async () => { setRadi(true); try { await onSpremi({ ...f, iznos: iznosBroj(f.iznos) }); } finally { setRadi(false); } };
  return (
    <Prozor naslov={f.id ? "Planirana stavka" : "Nova planirana stavka"} onClose={onClose} podnozje={<>
      {f.id && onObrisi && <button className="btn btn-ghost" style={{ color: CRVENA, marginRight: "auto" }} onClick={() => onObrisi(f.id)}>Obriši</button>}
      <button className="btn btn-ghost" onClick={onClose}>Odustani</button>
      <button className="btn btn-primary" disabled={radi} onClick={spremi}>Spremi</button>
    </>}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 12px" }}>
        <Polje label="Račun"><select className="select" value={f.racun} onChange={p("racun")}><option value="rba">RBA</option><option value="db">Deutsche Bank</option></select></Polje>
        <Polje label="Smjer"><select className="select" value={f.smjer} onChange={p("smjer")}><option value="odljev">Odljev (plaćanje)</option><option value="priljev">Priljev (uplata)</option></select></Polje>
      </div>
      <Polje label="Opis"><input className="input" value={f.opis} onChange={p("opis")} placeholder="npr. HBOR rata, PDV, Leasing…" /></Polje>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 12px" }}>
        <Polje label="Iznos (€)"><input className="input f-mono" value={f.iznos} onChange={p("iznos")} inputMode="decimal" /></Polje>
        <Polje label="Kategorija"><select className="select" value={f.kategorija} onChange={p("kategorija")}>{Object.entries(NAZIV_KATEGORIJE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Polje>
        <Polje label="Datum (prvi)"><input className="input" type="date" value={f.datum} onChange={p("datum")} /></Polje>
        <Polje label="Ponavljanje"><select className="select" value={f.ponavljanje} onChange={p("ponavljanje")}>{Object.entries(NAZIV_PONAVLJANJA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Polje>
        {f.ponavljanje !== "jednom" && <Polje label="Do datuma (prazno = bez kraja)"><input className="input" type="date" value={f.doDatuma || ""} onChange={p("doDatuma")} /></Polje>}
        <Polje label="RN / šifra troška"><input className="input" value={f.rn} onChange={p("rn")} /></Polje>
      </div>
      <Polje label="Napomena"><input className="input" value={f.napomena} onChange={p("napomena")} /></Polje>
      {f.kategorija === "placa" && <p style={{ fontSize: 11.5, color: "var(--ink-faint)", margin: 0 }}>Plaće: u mjesecu u kojem su plaće već upisane u knjigu ulaznih (ili postoji jednokratna stavka plaće) ponavljanje se preskače, da se ne broje dvaput.</p>}
    </Prozor>
  );
}

function FormaIspravka({ red, korekcija, onSpremi, onClose }) {
  const [datum, setDatum] = useState(korekcija?.datum || "");
  const [status, setStatus] = useState(korekcija?.status || "");
  const [napomena, setNapomena] = useState(korekcija?.napomena || "");
  return (
    <Prozor naslov="Ispravak stavke plana" onClose={onClose} sirina={480} podnozje={<>
      {korekcija && <button className="btn btn-ghost" style={{ marginRight: "auto" }} onClick={() => onSpremi({ kljuc: red.kljuc, datum: "", status: "", napomena: "" })}>Vrati izvorno</button>}
      <button className="btn btn-ghost" onClick={onClose}>Odustani</button>
      <button className="btn btn-primary" onClick={() => onSpremi({ kljuc: red.kljuc, datum, status, napomena })}>Spremi</button>
    </>}>
      <div style={{ fontSize: 12.5, marginBottom: 10 }}><strong>{red.opis}</strong>{red.rnBr ? ` — ${red.rnBr}` : ""}<br />{novac(red.iznos)} · izvorni datum {dat(red.izvorniDatum) || "—"}</div>
      <Polje label="Očekivani datum plaćanja (prazno = izvorni)"><input className="input" type="date" value={datum} onChange={(e) => setDatum(e.target.value)} /></Polje>
      <Polje label="Stanje stavke">
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Normalno — ulazi u stanje</option>
          <option value="sporno">Sporno — vidi se crveno, ne ulazi u stanje</option>
          <option value="iskljuceno">Isključeno — ne prikazuje se (npr. već plaćeno)</option>
        </select>
      </Polje>
      <Polje label="Napomena"><input className="input" value={napomena} onChange={(e) => setNapomena(e.target.value)} /></Polje>
    </Prozor>
  );
}

// Povijest jedne godine (Excel ili izvodi): redovi s datumom, saldo nakon svakog dana.
function sloziPovijest(redovi) {
  const out = [];
  let saldo = 0;
  (redovi || []).forEach((r, i) => {
    saldo = Math.round((saldo + (Number(r.duguje) || 0) - (Number(r.potrazuje) || 0)) * 100) / 100;
    out.push({ tip: r.vrsta === "donos" ? "donos" : "stavka", ...r, iznos: (Number(r.duguje) || 0) - (Number(r.potrazuje) || 0) });
    const sljedeci = redovi[i + 1];
    if (r.vrsta !== "donos" && (!sljedeci || sljedeci.datum !== r.datum)) out.push({ tip: "saldo", datum: r.datum, saldo });
  });
  return { redovi: out, stanje: saldo };
}

export function KtoStanjeTab({ api, db, showToast, mozeMijenjati, preuzmiDatoteku }) {
  const [podaci, setPodaci] = useState(null);
  const [greska, setGreska] = useState("");
  const [racun, setRacun] = useState("rba");
  const [godina, setGodina] = useState("tekuce");
  const [povijest, setPovijest] = useState(null);
  const [mjeseci, setMjeseci] = useState(12);
  const [ukljuci, setUkljuci] = useState(ZADANO_UKLJUCI);
  const [ponovo, setPonovo] = useState(0); // ponovno učitavanje povijesti nakon greške
  const [sviStvarni, setSviStvarni] = useState(false);
  const [forma, setForma] = useState(null);
  const [ispravak, setIspravak] = useState(null);
  const [prikaz, setPrikaz] = useState({ prijedlozi: false, plan: false, projekti: false, iskljucene: false });

  const ucitaj = async () => {
    setGreska("");
    try { setPodaci(await api("GET", "/api/kto/stanje")); } catch (e) { setGreska(e.message); }
  };
  useEffect(() => { ucitaj(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (godina === "tekuce") { setPovijest(null); return; }
    let ziv = true;
    setPovijest("ucitava");
    api("GET", `/api/kto/povijest?racun=${racun}&godina=${godina}`).then((r) => { if (ziv) setPovijest(r); }).catch((e) => { if (ziv) setPovijest({ greska: e.message }); });
    return () => { ziv = false; };
  }, [racun, godina, ponovo]); // eslint-disable-line react-hooks/exhaustive-deps

  const danas = podaci?.danas || "";
  const doDatuma = danas ? dodajMjesece(danas, mjeseci) : "";
  const projekcija = useMemo(() => (danas ? projekcijaPrihoda({
    projekti: db?.projekti || [], narudzbe: db?.narudzbe || [], otpremnice: db?.otpremnice || [], kupci: db?.kupci || [], podloge: db?.podlogeZaFakturu || [], danas,
  }) : { redovi: [], bezDatuma: [], projekti: [] }), [db?.projekti, db?.narudzbe, db?.otpremnice, db?.kupci, db?.podlogeZaFakturu, danas]);

  const racunStanje = podaci?.racuni?.find((r) => r.kljuc === racun) || null;
  const izracun = useMemo(() => izracunKto({ podaci, racun, projekcija, ukljuci, danas, doDatuma }), [podaci, racun, ukljuci, doDatuma, danas, projekcija]);
  const banka = useMemo(() => stanjeBanke({ podaci, danas }), [podaci, danas]);

  const spremiPlan = async (st) => {
    try { await api("PUT", "/api/kto/plan", st); showToast("Stavka plana spremljena."); setForma(null); ucitaj(); } catch (e) { showToast(e.message); }
  };
  const obrisiPlan = async (id) => {
    if (!window.confirm("Obrisati planiranu stavku (sva ponavljanja)?")) return;
    try { await api("DELETE", `/api/kto/plan/${id}`); showToast("Stavka obrisana."); setForma(null); ucitaj(); } catch (e) { showToast(e.message); }
  };
  const spremiIspravak = async (k) => {
    try { const r = await api("PUT", "/api/kto/korekcija", k); setPodaci((p) => ({ ...p, korekcije: r.korekcije })); setIspravak(null); showToast("Ispravak spremljen."); } catch (e) { showToast(e.message); }
  };

  const naziv = racun === "rba" ? "RBA" : "Deutsche Bank";
  const izvoz = () => {
    try {
      let x;
      if (godina !== "tekuce" && povijest?.redovi) {
        const pv = sloziPovijest(povijest.redovi);
        x = redoviZaExcel({ naziv, iban: racunStanje?.iban, stvarno: pv.redovi, plan: [], godina });
      } else {
        x = redoviZaExcel({
          naziv, iban: racunStanje?.iban, godina: KTO_POCETAK.slice(0, 4),
          stvarno: [...izracun.stvarno.redovi, { tip: "saldo", saldo: izracun.stvarno.stanje, plava: true }], plan: izracun.plan.redovi,
          bezDatuma: racun === "rba" && ukljuci.projekcija ? projekcija.bezDatuma.filter((r) => ukljuci.interni || !r.interni) : [],
        });
      }
      const bajti = napraviXlsx({ list: `Kto ${naziv}`.slice(0, 31), ...x });
      preuzmiDatoteku(new Blob([bajti], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `Kto stanje ${naziv} ${godina === "tekuce" ? danas : godina}.xlsx`);
    } catch (e) { showToast(`Izvoz nije uspio: ${e.message}`); }
  };

  if (greska) return <div className="card" style={{ padding: 14, color: CRVENA }}>{greska} <button className="btn btn-sm btn-ghost" onClick={ucitaj}>Pokušaj ponovno</button></div>;
  if (!podaci || !izracun) return <div style={{ padding: 20, color: "var(--ink-faint)" }}>Učitavanje…</div>;

  const godineRacuna = [...new Set([...(podaci.povijest || []).filter((p) => p.racun === racun).map((p) => p.godina), ...((podaci.godineIzvoda || {})[racun] || [])])].sort((a, b) => b - a);
  const zadnji = racunStanje?.zadnji;
  const { plan } = izracun;
  const stvarniRedovi = izracun.stvarno.redovi;
  const granica = dodajMjesece(danas, -1);
  const prikazStvarnih = sviStvarni ? stvarniRedovi : stvarniRedovi.filter((r, i) => i === 0 || !r.datum || r.datum >= granica);
  const skriveno = stvarniRedovi.length - prikazStvarnih.length;
  const prijedlozi = (podaci.prijedlozi || []).filter((p) => p.racun === racun);
  const planRacuna = (podaci.plan || []).filter((p) => p.racun === racun).sort((a, b) => a.datum.localeCompare(b.datum));
  const valuta = povijest?.valuta || "EUR";
  const projProjekti = projekcija.projekti.filter((p) => ukljuci.interni || !p.interni), projBezDatuma = projekcija.bezDatuma.filter((p) => ukljuci.interni || !p.interni);
  const odobrenja = (podaci.otvoreno || []).filter((x) => x.racun === racun && x.odobrenje && (ukljuci.interni || !x.interni)).reduce((a, x) => ({ n: a.n + 1, iznos: a.iznos + x.iznos }), { n: 0, iznos: 0 });

  const redTablice = (r, kljuc) => {
    if (r.tip === "saldo") return <tr key={kljuc} style={{ background: r.plava ? PLAVA : "rgba(128,128,128,0.08)", color: r.plava ? "#111" : "inherit" }}><td style={td} colSpan={4} /><td style={{ ...tdD, fontWeight: 700, textAlign: "left", color: r.saldo < 0 ? CRVENA : "inherit" }}>{novac(r.saldo, valuta)}</td><td style={td} colSpan={5} /></tr>;
    if (r.tip === "donos") return <tr key={kljuc} style={{ background: SVIJETLOPLAVA, color: "#111" }}><td style={td}>{dat(r.datum)}</td><td style={td} /><td style={tdD}>{broj(Math.max(0, r.iznos))}</td><td style={tdD}>{broj(Math.max(0, -r.iznos))}</td><td style={td}>{r.opis}</td><td style={td} colSpan={5} /></tr>;
    const planski = r.tip === "plan";
    const boja = planski ? bojaRetka(r) : "inherit";
    const st = { color: boja, fontStyle: r.vrsta === "projekcija" ? "italic" : "normal" };
    const opisVrste = planski ? (r.vrsta === "projekcija" ? `projekcija: ${NAZIV_IZVORA[r.izvor] || r.izvor}${r.datumIsporuke ? ` ${r.kasni ? "kasni od " : ""}${dat(r.datumIsporuke)}` : ""}${r.pdv ? ", s PDV-om" : ""}` : r.vrsta === "placa" ? "plaće (knjiga)" : r.vrsta === "plan" ? `plan · ${NAZIV_PONAVLJANJA[r.ponavljanje] || ""}` : r.rata ? "rata" : "") : (r.svrha && r.svrha !== r.opis ? r.svrha : "");
    return (
      <tr key={kljuc}>
        <td style={{ ...td, ...st, whiteSpace: "nowrap" }}>{dat(planski ? r.efektivno : r.datum)}{planski && r.dospjelo && <div style={{ fontSize: 10.5, color: CRVENA }}>dospjelo {dat(r.izvorniDatum)}</div>}{planski && r.ispravljeno && <div style={{ fontSize: 10.5, color: "var(--ink-faint)" }}>ispravljeno</div>}</td>
        <td style={{ ...td, ...st }}>{planski ? "" : r.izvod}</td>
        <td style={{ ...tdD, ...st }}>{broj(r.iznos > 0 ? r.iznos : 0)}</td>
        <td style={{ ...tdD, ...st }}>{broj(r.iznos < 0 ? -r.iznos : 0)}</td>
        <td style={{ ...td, ...st, maxWidth: 320 }}>{r.opis}{opisVrste && <div style={{ fontSize: 10.5, color: "var(--ink-faint)", fontStyle: "normal" }}>{opisVrste}</div>}</td>
        <td style={{ ...td, ...st }}>{r.rnBr}</td>
        <td style={{ ...td, ...st, whiteSpace: "nowrap" }}>{dat(r.rnDatum)}</td>
        <td style={{ ...td, ...st }}>{r.rn}</td>
        <td style={{ ...td, ...st, maxWidth: 220, fontSize: 11 }}>{[r.sporno ? "SPORNO" : "", r.korekcija?.napomena || r.napomena || ""].filter(Boolean).join(" · ")}</td>
        <td style={{ ...td, whiteSpace: "nowrap" }}>
          {planski && mozeMijenjati && <button className="btn btn-sm btn-ghost" title="Očekivani datum, sporno, isključi" onClick={() => setIspravak(r)}>✎</button>}
          {planski && mozeMijenjati && r.vrsta === "plan" && <button className="btn btn-sm btn-ghost" title="Uredi planiranu stavku" onClick={() => setForma(podaci.plan.find((x) => x.id === r.planId))}>⚙</button>}
        </td>
      </tr>
    );
  };

  return (
    <div>
      {banka && <BankaVrh sazetak={banka} racun={racun} onOdaberi={(k) => { setRacun(k); setGodina("tekuce"); }} />}
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
        {[["rba", "RBA"], ["db", "Deutsche Bank"]].map(([k, n]) => <button key={k} className={`btn btn-sm ${racun === k ? "btn-primary" : "btn-ghost"}`} onClick={() => { setRacun(k); setGodina("tekuce"); }}>{n}</button>)}
        <select className="select" style={{ width: "auto" }} value={godina} onChange={(e) => setGodina(e.target.value === "tekuce" ? "tekuce" : Number(e.target.value))}>
          <option value="tekuce">Od {dat(KTO_POCETAK)} + plan</option>
          {godineRacuna.map((g) => <option key={g} value={g}>{g}. (povijest)</option>)}
        </select>
        {godina === "tekuce" && <>
          <select className="select" style={{ width: "auto" }} value={mjeseci} onChange={(e) => setMjeseci(Number(e.target.value))}>{[3, 6, 12, 18, 24].map((m) => <option key={m} value={m}>plan {m} mj.</option>)}</select>
          <label style={{ fontSize: 12.5 }}><input type="checkbox" checked={ukljuci.plan} onChange={(e) => setUkljuci({ ...ukljuci, plan: e.target.checked })} /> Planirane stavke</label>
          {racun === "rba" && <label style={{ fontSize: 12.5, color: ZELENA }}><input type="checkbox" checked={ukljuci.projekcija} onChange={(e) => setUkljuci({ ...ukljuci, projekcija: e.target.checked })} /> Projekcija prihoda iz isporuka</label>}
          {racun === "rba" && <label style={{ fontSize: 12.5 }} title="Računi podružnici Econ DE (plaćaju se prijenosom s Deutsche Bank)"><input type="checkbox" checked={ukljuci.interni} onChange={(e) => setUkljuci({ ...ukljuci, interni: e.target.checked })} /> Interni računi (Econ DE)</label>}
          {racun === "rba" && odobrenja.n > 0 && <label style={{ fontSize: 12.5 }} title="Odobrenja i preplate kupaca s Računa naplata umanjuju očekivane uplate (kao neto stanje kupca)"><input type="checkbox" checked={ukljuci.odobrenja} onChange={(e) => setUkljuci({ ...ukljuci, odobrenja: e.target.checked })} /> Odobrenja i preplate ({odobrenja.n}, {novac0(odobrenja.iznos)})</label>}
        </>}
        <div style={{ flex: 1 }} />
        <button className="btn btn-sm btn-ghost" onClick={izvoz} disabled={godina !== "tekuce" && !povijest?.redovi}>Izvoz u Excel</button>
        <button className="btn btn-sm btn-ghost" onClick={ucitaj}>Osvježi</button>
      </div>

      {godina !== "tekuce" ? (
        povijest?.greska ? <div className="card" style={{ padding: 14, color: CRVENA }}>{povijest.greska} <button className="btn btn-sm btn-ghost" onClick={() => setPonovo((x) => x + 1)}>Pokušaj ponovno</button></div>
        : povijest === "ucitava" || !povijest?.redovi ? <div style={{ padding: 20, color: "var(--ink-faint)" }}>Učitavanje…</div> : (() => {
          const pv = sloziPovijest(povijest.redovi);
          return (
            <div className="card" style={{ padding: 0, overflow: "auto", maxHeight: "70vh" }}>
              <div style={{ padding: "8px 10px", fontSize: 12.5, color: "var(--ink-soft)" }}>
                {naziv} {godina}. — {povijest.redovi.length} redaka{povijest.redovi.some((r) => r.izvor === "excel") ? " iz Excela knjigovodstva" : ""}{povijest.redovi.some((r) => r.izvor === "izvod") ? (povijest.redovi.some((r) => r.izvor === "excel") ? " + stavke izvoda nakon zadnjeg datuma u Excelu" : " iz bankovnih izvoda") : ""}. Stanje na kraju: <strong>{novac(pv.stanje, valuta)}</strong>{valuta === "HRK" ? " (kune)" : ""}
              </div>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th style={th}>Datum</th><th style={th}>Izvod</th><th style={thD}>Duguje</th><th style={thD}>Potražuje</th><th style={th}>Opis</th><th style={th}>Rn.-br.</th><th style={th}>Rn.-Datum</th><th style={th}>RN</th><th style={th}>Napomena</th><th style={th} /></tr></thead>
                <tbody>{pv.redovi.map((r, i) => redTablice(r, i))}</tbody>
              </table>
            </div>
          );
        })()
      ) : (<>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 10, marginBottom: 12 }}>
          <Kartica naslov={`Stanje ${dat(doDatuma)} (plan)`} vrijednost={novac0(plan.kraj)} boja={plan.kraj < 0 ? CRVENA : undefined} pod={`za ${mjeseci} mj.${racun === "rba" && ukljuci.projekcija ? ", s projekcijom" : ""}`} />
          <Kartica naslov="Najniže stanje u planu" vrijednost={novac0(plan.najnize.saldo)} boja={plan.najnize.saldo < 0 ? CRVENA : undefined} pod={dat(plan.najnize.datum)} />
          <Kartica naslov="Dospjelo, neplaćeno (s PDV-om)" vrijednost={novac0(plan.dospjelo.priljevi + plan.dospjelo.odljevi)} pod={`kupci ${novac0(plan.dospjelo.priljevi)} · dobavljači ${novac0(plan.dospjelo.odljevi)} — u stanju danas`} />
        </div>
        {racun === "rba" && podaci.izvori && <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginBottom: 8 }}>
          Specifikacija faktura: {podaci.izvori.specifikacija?.primljeno ? new Date(podaci.izvori.specifikacija.primljeno).toLocaleString("hr-HR") : "—"} · knjiga ulaznih: {podaci.izvori.knjiga?.primljeno ? new Date(podaci.izvori.knjiga.primljeno).toLocaleString("hr-HR") : "—"}
          {plan.staro.n > 0 && <> · <label style={{ cursor: "pointer" }}><input type="checkbox" checked={ukljuci.staro} onChange={(e) => setUkljuci({ ...ukljuci, staro: e.target.checked })} /> {plan.staro.n} ulaznih dospjelih prije više od 60 dana ili prije prvog izvoda ({novac0(plan.staro.iznos)}) — plaćanje se na izvodu ne vidi, a u knjizi nije upisano; vjerojatno plaćeno (uključi u stanje)</label></>}
          {plan.iskljuceno > 0 && <> · <button className="btn btn-sm btn-ghost" style={{ padding: "0 4px", fontSize: 11.5 }} onClick={() => setPrikaz({ ...prikaz, iskljucene: !prikaz.iskljucene })}>{plan.iskljuceno} isključeno</button></>}
        </div>}
        {prikaz.iskljucene && izracun.iskljucene.length > 0 && (
          <div className="card" style={{ padding: 10, marginBottom: 10, fontSize: 12 }}>
            <strong>Isključene stavke</strong>
            {izracun.iskljucene.map((s) => <div key={s.kljuc} style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4 }}><span style={{ flex: 1 }}>{dat(s.datum)} · {s.opis} {s.rnBr} · {novac(s.iznos)}</span>{mozeMijenjati && <button className="btn btn-sm btn-ghost" onClick={() => spremiIspravak({ kljuc: s.kljuc, datum: "", status: "", napomena: "" })}>Vrati</button>}</div>)}
          </div>
        )}

        <div className="card" style={{ padding: 0, overflow: "auto", maxHeight: "68vh" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={th}>Datum</th><th style={th}>Izvod</th><th style={thD}>Duguje</th><th style={thD}>Potražuje</th><th style={th}>Opis</th><th style={th}>Rn.-br.</th><th style={th}>Rn.-Datum</th><th style={th}>RN</th><th style={th}>Napomena</th><th style={th} /></tr></thead>
            <tbody>
              {skriveno > 0 && <tr><td style={td} colSpan={10}><button className="btn btn-sm btn-ghost" onClick={() => setSviStvarni(true)}>Prikaži cijeli promet od {dat(KTO_POCETAK)} ({skriveno} redaka skriveno)</button></td></tr>}
              {sviStvarni && <tr><td style={td} colSpan={10}><button className="btn btn-sm btn-ghost" onClick={() => setSviStvarni(false)}>Samo zadnjih mjesec dana</button></td></tr>}
              {prikazStvarnih.map((r, i) => redTablice(r, `s${i}`))}
              <tr style={{ background: PLAVA, color: "#111" }}><td style={{ ...td, fontWeight: 700 }} colSpan={4}>Stanje na dan {dat(zadnji?.datum || danas)}</td><td style={{ ...tdD, fontWeight: 700, textAlign: "left" }}>{novac(izracun.stvarno.stanje)}</td><td style={{ ...td, fontSize: 11 }} colSpan={5}>ispod: plan do {dat(doDatuma)}</td></tr>
              {plan.redovi.map((r, i) => redTablice(r, `p${i}`))}
              {!plan.redovi.length && <tr><td style={{ ...td, color: "var(--ink-faint)" }} colSpan={10}>Nema planiranih stavki u razdoblju.</td></tr>}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 11.5, color: "var(--ink-faint)", margin: "6px 2px 14px" }}>
          Iznosi su stvarni novac (s PDV-om; projekcija prihoda za strane kupce bez PDV-a). Boje kao u Excelu: <span style={{ color: ROZA }}>ružičasto</span> = očekivana uplata po izdanom računu, crno = plaćanje, <span style={{ color: CRVENA }}>crveno</span> = sporno (ne ulazi u stanje), <span style={{ color: ZELENA, fontStyle: "italic" }}>zeleno</span> = projekcija prihoda iz planiranih isporuka. Dospjelo, a neplaćeno ulazi u stanje danas. ✎ = očekivani datum / sporno / isključi.
        </div>

        <div className="card" style={{ padding: 12, marginBottom: 12 }}>
          <strong style={{ fontSize: 13 }}>Po mjesecima</strong>
          <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 6 }}>
            <thead><tr><th style={th}>Mjesec</th><th style={thD}>Priljevi</th><th style={thD}>od toga projekcija</th><th style={thD}>Odljevi</th><th style={thD}>Stanje kraj mjeseca</th><th style={thD}>Najniže</th></tr></thead>
            <tbody>{plan.mjeseci.map((m) => (
              <tr key={m.mjesec}><td style={td}>{nazivMjeseca(m.mjesec)}</td><td style={tdD}>{novac0(m.priljevi)}</td><td style={{ ...tdD, color: ZELENA }}>{m.projekcija ? novac0(m.projekcija) : ""}</td><td style={tdD}>{novac0(m.odljevi)}</td><td style={{ ...tdD, fontWeight: 700, color: m.kraj < 0 ? CRVENA : "inherit" }}>{novac0(m.kraj)}</td><td style={{ ...tdD, color: m.najnize < 0 ? CRVENA : "inherit" }}>{novac0(m.najnize)}</td></tr>
            ))}</tbody>
          </table>
        </div>

        <div className="card" style={{ padding: 12, marginBottom: 12 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <strong style={{ fontSize: 13, flex: 1 }}>Planirane stavke — {naziv} ({planRacuna.length})</strong>
            <button className="btn btn-sm btn-ghost" onClick={() => setPrikaz({ ...prikaz, plan: !prikaz.plan })}>{prikaz.plan ? "Sakrij" : "Prikaži"}</button>
            {mozeMijenjati && <button className="btn btn-sm btn-primary" onClick={() => setForma({ racun, datum: danas })}>+ Nova stavka</button>}
          </div>
          {prikaz.plan && <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 6 }}>
            <thead><tr><th style={th}>Opis</th><th style={th}>Kategorija</th><th style={thD}>Iznos</th><th style={th}>Od</th><th style={th}>Ponavljanje</th><th style={th}>Do</th><th style={th}>Izvor</th><th style={th} /></tr></thead>
            <tbody>{planRacuna.map((p) => (
              <tr key={p.id}><td style={td}>{p.opis}{p.napomena && <div style={{ fontSize: 10.5, color: "var(--ink-faint)" }}>{p.napomena}</div>}</td><td style={td}>{NAZIV_KATEGORIJE[p.kategorija] || p.kategorija}</td><td style={{ ...tdD, color: p.smjer === "priljev" ? ROZA : "inherit" }}>{p.smjer === "priljev" ? "+" : "−"}{novac(p.iznos)}</td><td style={td}>{dat(p.datum)}</td><td style={td}>{NAZIV_PONAVLJANJA[p.ponavljanje] || ""}</td><td style={td}>{dat(p.doDatuma)}</td><td style={{ ...td, fontSize: 11 }}>{p.izvor === "excel" ? "Excel" : p.izvor === "prijedlog" ? "prijedlog" : "ručno"}</td><td style={td}>{mozeMijenjati && <button className="btn btn-sm btn-ghost" onClick={() => setForma(p)}>Uredi</button>}</td></tr>
            ))}</tbody>
          </table>}
        </div>

        <div className="card" style={{ padding: 12, marginBottom: 12 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <strong style={{ fontSize: 13, flex: 1 }}>Prijedlozi ponavljajućih stavki iz izvoda ({prijedlozi.filter((x) => !x.vecUPlanu).length})</strong>
            <button className="btn btn-sm btn-ghost" onClick={() => setPrikaz({ ...prikaz, prijedlozi: !prikaz.prijedlozi })}>{prikaz.prijedlozi ? "Sakrij" : "Prikaži"}</button>
          </div>
          {prikaz.prijedlozi && <>
            <p style={{ fontSize: 11.5, color: "var(--ink-faint)", margin: "4px 0 6px" }}>Plaćanja koja se ponavljaju barem 3 od zadnja 4 mjeseca (PDV i porez na dobit: 2), prosjek po mjesecu. Davanja iz plaće su u plaćama iz knjige ulaznih. "Dodaj" otvara stavku koju prije spremanja možete promijeniti.</p>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={th}>Opis</th><th style={th}>Kategorija</th><th style={thD}>Mjesečno</th><th style={th}>Dan</th><th style={th}>Od</th><th style={th}>Napomena</th><th style={th} /></tr></thead>
              <tbody>{prijedlozi.map((x) => (
                <tr key={x.kljuc} style={{ opacity: x.vecUPlanu ? 0.5 : 1 }}><td style={td}>{x.opis}</td><td style={td}>{NAZIV_KATEGORIJE[x.kategorija] || x.kategorija}</td><td style={{ ...tdD, color: x.smjer === "priljev" ? ROZA : "inherit" }}>{x.smjer === "priljev" ? "+" : "−"}{novac(x.iznos)}</td><td style={td}>{x.dan}.</td><td style={td}>{dat(x.od)}</td><td style={{ ...td, fontSize: 11, maxWidth: 360 }}>{x.napomena}</td>
                  <td style={td}>{x.vecUPlanu ? <span style={{ fontSize: 11 }}>u planu</span> : mozeMijenjati && <button className="btn btn-sm btn-ghost" onClick={() => setForma({ racun: x.racun, opis: x.opis, iznos: x.iznos, smjer: x.smjer, datum: `${x.od.slice(0, 8)}${String(x.dan).padStart(2, "0")}`, ponavljanje: "mjesecno", kategorija: x.kategorija === "ostalo" ? "dobavljac" : x.kategorija, izvorKljuc: x.kljuc, izvor: "prijedlog" })}>Dodaj</button>}</td></tr>
              ))}{!prijedlozi.length && <tr><td style={{ ...td, color: "var(--ink-faint)" }} colSpan={7}>Nema prijedloga.</td></tr>}</tbody>
            </table>
          </>}
        </div>

        {racun === "rba" && <div className="card" style={{ padding: 12, marginBottom: 12 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <strong style={{ fontSize: 13, flex: 1, color: ZELENA }}>Projekcija prihoda po projektima ({novac0(projProjekti.reduce((a, p) => a + p.iznos, 0))}{projBezDatuma.length ? ` + bez datuma ${novac0(projBezDatuma.reduce((a, p) => a + p.iznos, 0))}` : ""})</strong>
            <button className="btn btn-sm btn-ghost" onClick={() => setPrikaz({ ...prikaz, projekti: !prikaz.projekti })}>{prikaz.projekti ? "Sakrij" : "Prikaži"}</button>
          </div>
          {prikaz.projekti && <>
            <p style={{ fontSize: 11.5, color: "var(--ink-faint)", margin: "4px 0 6px" }}>Neisporučeno iz narudžbi kupca × cijena (umanjeno za popust i preostali avans, + PDV za domaće kupce), datum plaćanja = isporuka + rok plaćanja kupca (zadano 30 dana). Datum isporuke: termini isporuke projekta → plan kupaonica → rok projekta. Za točniji plan upišite termine isporuke u projektu.</p>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={th}>Projekt</th><th style={th}>Kupac</th><th style={thD}>Iznos</th><th style={th}>Datum isporuke iz</th><th style={th}>Rok projekta</th></tr></thead>
              <tbody>{projProjekti.map((p) => (
                <tr key={p.id}><td style={td}>{p.sifra} {p.naziv}</td><td style={td}>{p.kupac}</td><td style={{ ...tdD, color: ZELENA }}>{novac0(p.iznos)}</td>
                  <td style={{ ...td, color: p.poRoku ? "#b7791f" : "inherit" }}>{[p.termina ? `${p.termina} termina` : "", p.kupaonice ? "plan kupaonica" : "", p.poRoku ? "rok projekta — upišite termine isporuke" : ""].filter(Boolean).join(" · ")}</td><td style={td}>{dat(p.rok) || <span style={{ color: CRVENA }}>nema roka</span>}</td></tr>
              ))}</tbody>
            </table>
            {projBezDatuma.length > 0 && <div style={{ fontSize: 12, marginTop: 8 }}><strong>Bez datuma (nije u stanju):</strong> {projBezDatuma.map((b) => `${b.rn} ${novac0(b.iznos)}`).join(" · ")}</div>}
          </>}
        </div>}
      </>)}

      {forma && <FormaPlana pocetna={forma} onClose={() => setForma(null)} onSpremi={spremiPlan} onObrisi={obrisiPlan} />}
      {ispravak && <FormaIspravka red={ispravak} korekcija={podaci.korekcije?.[ispravak.kljuc]} onClose={() => setIspravak(null)} onSpremi={spremiIspravak} />}
    </div>
  );
}
