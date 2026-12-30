// Financije → "Računi naplata" i "Računi ulazni" (backend/racuni-knjige.js, izračun backend/racuni-izracun.js).
// Vidi samo popis pristupa (zadano glavni administrator). Podaci: izlazni računi (Konplast), specifikacija faktura (knjigovodstvo naplate), knjiga ulaznih
// računa (knjigovodstvo ulaznih) i bankovni izvodi — sve stiže samo (most), ovdje se ništa ne upisuje osim popisa pristupa.
import React, { useEffect, useMemo, useState } from "react";

const eur = (n) => new Intl.NumberFormat("hr-HR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(Number(n) || 0);
const eur0 = (n) => new Intl.NumberFormat("hr-HR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const dat = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("hr-HR") : "—");
const datVr = (d) => (d ? new Date(d).toLocaleString("hr-HR") : "—");
const th = { fontSize: 11, color: "var(--ink-faint)", textAlign: "left", padding: "4px 6px", fontWeight: 600, whiteSpace: "nowrap" };
const thD = { ...th, textAlign: "right" };
const td = { padding: "6px", borderTop: "1px solid var(--line)", verticalAlign: "top", fontSize: 12.5 };
const tdD = { ...td, textAlign: "right", whiteSpace: "nowrap", fontFamily: "var(--f-mono, monospace)" };
const kasniBoja = (d) => (d > 60 ? "var(--rust)" : d > 30 ? "#b7791f" : "var(--ink-soft)");
const MJESECI = ["siječanj", "veljača", "ožujak", "travanj", "svibanj", "lipanj", "srpanj", "kolovoz", "rujan", "listopad", "studeni", "prosinac"];
const nazivMjeseca = (m) => `${MJESECI[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}.`;

function Kartica({ naslov, vrijednost, pod, boja }) {
  return (
    <div className="card" style={{ padding: "10px 14px" }}>
      <div style={{ fontSize: 12, color: "var(--ink-soft)" }}>{naslov}</div>
      <div className="f-mono" style={{ fontSize: 20, fontWeight: 700, color: boja || "var(--ink)" }}>{vrijednost}</div>
      {pod && <div style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>{pod}</div>}
    </div>
  );
}

function Pristup({ pristup, api, showToast, onSpremljeno, mozeMijenjati }) {
  const [odabrani, setOdabrani] = useState(null);
  if (!pristup) return null;
  const spremi = async () => {
    try { await api("PUT", "/api/racuni/pristup", { ids: [...odabrani] }); showToast("Pristup spremljen."); setOdabrani(null); onSpremljeno(); } catch (e) { showToast(e.message); }
  };
  return (
    <div className="card" style={{ padding: 12, marginTop: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center", fontSize: 12.5 }}>
        <span><strong>Kartice Kupci – potraživanja i Dobavljači – obveze vide: </strong>{pristup.osobe.map((o) => o.ime).join(", ") || "glavni administrator"}</span>
        {mozeMijenjati && !odabrani && <button className="btn btn-sm btn-ghost" onClick={() => { const m = new Set(pristup.kandidati.map((k) => k.id)); setOdabrani(new Set([pristup.ja, ...pristup.osobe.map((o) => o.id)].filter((id) => m.has(id) || id === pristup.ja))); }}>Uredi pristup</button>}
      </div>
      {odabrani && (
        <div style={{ marginTop: 8 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 4, maxHeight: 240, overflowY: "auto" }}>
            {pristup.kandidati.map((k) => (
              <label key={k.id} style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12.5 }}>
                <input type="checkbox" checked={odabrani.has(k.id)} disabled={k.id === pristup.ja} onChange={(e) => { const n = new Set(odabrani); if (e.target.checked) n.add(k.id); else n.delete(k.id); setOdabrani(n); }} />{k.ime}
              </label>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button className="btn btn-sm btn-primary" onClick={spremi}>Spremi pristup</button><button className="btn btn-sm btn-ghost" onClick={() => setOdabrani(null)}>Odustani</button></div>
        </div>
      )}
    </div>
  );
}

// ---------------- Računi naplata ----------------
export function NaplataRacunaTab({ api, showToast, mozeMijenjati, preuzmiDatoteku }) {
  const [p, setP] = useState(null);
  const [greska, setGreska] = useState("");
  const [trazi, setTrazi] = useState("");
  const [samoDospjelo, setSamoDospjelo] = useState(false);
  const [otvoren, setOtvoren] = useState(null);
  const [mjesec, setMjesec] = useState("");
  const [svePuno, setSvePuno] = useState({});
  const ucitaj = async () => { try { setP(await api("GET", "/api/racuni/naplata")); setGreska(""); } catch (e) { setGreska(e.message); } };
  useEffect(() => { ucitaj(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const mjeseci = useMemo(() => Object.keys(p?.porezna || {}).sort().reverse(), [p]);
  useEffect(() => {
    if (!mjeseci.length || mjesec) return;
    const prosli = new Date(); prosli.setDate(1); prosli.setMonth(prosli.getMonth() - 1);
    const k = `${prosli.getFullYear()}-${String(prosli.getMonth() + 1).padStart(2, "0")}`;
    setMjesec(mjeseci.includes(k) ? k : mjeseci[0]);
  }, [mjeseci]); // eslint-disable-line react-hooks/exhaustive-deps
  if (greska && !p) return <p style={{ color: "var(--rust)" }}>{greska}</p>;
  if (!p) return <div style={{ padding: 20, color: "var(--ink-faint)" }}>Učitavanje…</div>;
  const zastarjelo = greska ? <div style={{ padding: "6px 10px", marginBottom: 8, background: "var(--rust-soft, #fbe9e4)", color: "var(--rust)", fontSize: 12.5, borderRadius: 6 }}>Osvježavanje nije uspjelo ({greska}) — prikazani su ranije učitani podaci.</div> : null;
  const q = trazi.trim().toLowerCase();
  const racuniKupca = (k) => p.racuni.filter((r) => r.kupac === k && (Math.abs(r.otvoreno) > 0.99 || r.razlike.length));
  const kupci = p.kupci.filter((k) => (k.otvorenih || k.razlika || Math.abs(k.preplaceno) > 0.99 || Math.abs(k.odobrenja || 0) > 0.99) && (!samoDospjelo || k.dospjeloNeto > 0.99) && (!q || k.kupac.toLowerCase().includes(q) || p.racuni.some((r) => r.kupac === k.kupac && r.broj.includes(q))));
  const zaProvjeru = p.racuni.filter((r) => r.razlike.length || (r.otvoreno < -0.99 && !r.storno));
  const porezna = (p.porezna?.[mjesec] || []);
  const izveziPoreznu = async () => {
    try {
      const XLSX = await import("xlsx");
      const kaoDatum = (iso) => (iso ? new Date(`${iso}T12:00:00`) : "");
      const redovi = [["Broj računa", "Datum računa", "Kupac", "OIB", "Datum naplate", "Iznos (€)", "Način"], ...porezna.map((x) => [x.broj, kaoDatum(x.datumRacuna), x.kupac, x.oib, kaoDatum(x.datum), x.iznos, x.nacin])];
      const wb = XLSX.utils.book_new(); const ws = XLSX.utils.aoa_to_sheet(redovi, { cellDates: true, dateNF: "dd.mm.yyyy" }); ws["!cols"] = [{ wch: 12 }, { wch: 12 }, { wch: 36 }, { wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 14 }];
      XLSX.utils.book_append_sheet(wb, ws, mjesec);
      preuzmiDatoteku(new Blob([XLSX.write(wb, { type: "array", bookType: "xlsx" })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `Naplata eRacuna ${mjesec}.xlsx`);
    } catch (e) { console.error(e); showToast("Greška pri izradi Excela."); }
  };
  const k = p.kontrola || {};
  const pokaziSve = (kljuc) => setSvePuno({ ...svePuno, [kljuc]: true });
  const ograniceno = (lista, kljuc, n) => (svePuno[kljuc] ? lista : lista.slice(0, n));
  return (
    <div>
      <p style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 0 }}>
        Izlazni računi (Konplast) + specifikacija faktura {p.specifikacija ? <>(<span className="f-mono">{p.specifikacija.datoteka}</span>, izmijenjena {datVr(p.specifikacija.izmijenjenoDatoteke)})</> : <strong style={{ color: "var(--rust)" }}>— most je još nije poslao</strong>} + uplate s izvoda (RBA od {dat(p.pocetakIzvoda)}).
        <button className="btn btn-sm btn-ghost" style={{ marginLeft: 8 }} onClick={ucitaj}>Osvježi</button>
      </p>
      {zastarjelo}
      {!p.specifikacija && <div style={{ padding: "8px 10px", marginBottom: 10, border: "1px solid var(--rust)", color: "var(--rust)", fontSize: 12.5, borderRadius: 6 }}><strong>Specifikacija faktura još nije stigla.</strong> Brojke ispod računaju se samo iz računa u ERP-u i izvoda (od {dat(p.pocetakIzvoda)}) — računi plaćeni prije toga izgledaju otvoreni. Ne oslanjajte se na njih dok most ne pošalje specifikaciju.</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, marginBottom: 10 }}>
        <Kartica naslov="Kupci duguju (s PDV-om, umanjeno za preplate)" vrijednost={eur0(p.ukupno.neto)} pod={`otvoreno ${eur0(p.ukupno.otvoreno)} − preplate ${eur0(-p.ukupno.preplaceno)}${Math.abs(p.ukupno.odobrenja || 0) > 0.99 ? ` − odobrenja ${eur0(-p.ukupno.odobrenja)}` : ""}`} />
        <Kartica naslov="Dospjelo, nije plaćeno (s PDV-om)" vrijednost={eur0(p.ukupno.dospjeloNeto)} boja="var(--rust)" pod="preplate prebijene po kupcu" />
        <Kartica naslov="Za provjeru" vrijednost={zaProvjeru.length} pod="razlike izvod ↔ specifikacija" />
        <Kartica naslov="Uplate bez računa" vrijednost={p.nespojeneUplate.length} pod="ERP ih nije spojio" />
      </div>
      {k.stanjeSpecifikacije != null && (
        <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 10 }}>
          Kontrola: specifikacija sama računa „SVEUKUPNO” <strong className="f-mono">{eur(k.stanjeSpecifikacije)}</strong>, ERP <strong className="f-mono">{eur(p.ukupno.neto)}</strong> (razlika {eur(p.ukupno.neto - k.stanjeSpecifikacije)} — računi koji još nisu u specifikaciji, uplate s izvoda koje još nisu upisane i retci koje ERP čita drugačije od tablice; vidi „Za provjeru”).
          {p.ukupno.interno > 0.99 && <> Računi vlastitoj podružnici (interno) {eur(p.ukupno.interno)} nisu u dugu kupaca.</>}
        </div>
      )}

      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
        <input className="input" style={{ maxWidth: 280 }} placeholder="Traži kupca ili broj računa" value={trazi} onChange={(e) => setTrazi(e.target.value)} />
        <label style={{ fontSize: 12.5, display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={samoDospjelo} onChange={(e) => setSamoDospjelo(e.target.checked)} /> samo s dospjelim</label>
      </div>
      <div className="card" style={{ padding: 10, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Kupac</th><th style={thD}>Otvorenih</th><th style={thD} title="s PDV-om, umanjeno za preplate i odobrenja">Duguje</th><th style={thD}>Dospjelo</th><th style={thD}>Najdulje kasni</th><th style={th}>Provjera</th></tr></thead>
          <tbody>
            {kupci.map((ku) => (
              <React.Fragment key={ku.kupac}>
                <tr style={{ cursor: "pointer" }} onClick={() => setOtvoren(otvoren === ku.kupac ? null : ku.kupac)}>
                  <td style={td}><strong>{ku.kupac || "(bez kupca)"}</strong>{ku.interni && <span style={{ fontSize: 11, color: "var(--ink-faint)", marginLeft: 6 }}>interno — podružnica</span>}{(Math.abs(ku.preplaceno) > 0.99 || Math.abs(ku.odobrenja || 0) > 0.99) && <div style={{ fontSize: 11, color: "var(--ink-faint)" }}>otvoreno {eur(ku.otvoreno)}{Math.abs(ku.preplaceno) > 0.99 && <>, preplate {eur(ku.preplaceno)}</>}{Math.abs(ku.odobrenja || 0) > 0.99 && <>, odobrenja {eur(ku.odobrenja)}</>}</div>}</td>
                  <td style={tdD}>{ku.otvorenih}</td>
                  <td style={tdD}>{eur(ku.neto)}</td>
                  <td style={{ ...tdD, color: ku.dospjeloNeto > 0.99 ? "var(--rust)" : "var(--ink-faint)" }}>{ku.dospjeloNeto > 0.99 ? eur(ku.dospjeloNeto) : "—"}</td>
                  <td style={{ ...tdD, color: kasniBoja(ku.najduljeKasni) }}>{ku.najduljeKasni ? `${ku.najduljeKasni} d` : "—"}</td>
                  <td style={{ ...td, fontSize: 11.5, color: ku.razlika ? "#b7791f" : "var(--ink-faint)" }}>{ku.razlika ? `${ku.razlika} razlika` : ""}</td>
                </tr>
                {otvoren === ku.kupac && (
                  <tr><td colSpan={6} style={{ padding: "0 6px 10px 18px", background: "var(--surface)" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead><tr><th style={th}>Račun</th><th style={th}>Datum</th><th style={th}>Dospijeće</th><th style={thD}>Iznos</th><th style={thD}>Plaćeno</th><th style={thD}>Otvoreno</th><th style={thD}>Kasni</th><th style={th}>Napomena</th></tr></thead>
                      <tbody>
                        {racuniKupca(ku.kupac).map((r) => (
                          <tr key={`${r.broj}|${r.godina}`}>
                            <td style={{ ...td, whiteSpace: "nowrap" }}><span className="f-mono">{r.broj}</span>{r.rn && <div style={{ fontSize: 10.5, color: "var(--ink-faint)" }}>RN {r.rn}</div>}{!r.uSpecifikaciji && <div style={{ fontSize: 10.5, color: "#b7791f" }}>nije u specifikaciji</div>}{!r.uErpu && <div style={{ fontSize: 10.5, color: "var(--ink-faint)" }}>samo u specifikaciji</div>}</td>
                            <td style={td}>{dat(r.datum)}</td>
                            <td style={td}>{dat(r.dospijece)}</td>
                            <td style={tdD}>{eur(r.iznos)}</td>
                            <td style={tdD}>{eur(r.placeno)}<div style={{ fontSize: 10.5, color: "var(--ink-faint)", fontFamily: "inherit" }}>{[r.izIzvoda > 0.99 && `izvod ${eur(r.izIzvoda)}`, r.avans > 0.99 && `avans ${eur(r.avans)}`, r.kompenzacija && "kompenzacija"].filter(Boolean).join(" · ")}</div></td>
                            <td style={{ ...tdD, fontWeight: 600, color: r.otvoreno < -0.99 ? "#b7791f" : undefined }}>{eur(r.otvoreno)}</td>
                            <td style={{ ...tdD, color: kasniBoja(r.danaKasni) }}>{r.danaKasni ? `${r.danaKasni} d` : r.otvoreno > 0.99 ? "nije dospio" : ""}</td>
                            <td style={{ ...td, fontSize: 11.5, color: "var(--ink-soft)" }}>{[r.napomena, r.tekstPlacanja].filter(Boolean).join(" · ")}{r.razlike.map((x) => <div key={x} style={{ color: "#b7791f" }}>{x}</div>)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </td></tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
        {!kupci.length && <div style={{ padding: 12, fontSize: 12.5, color: "var(--ink-faint)" }}>Nema otvorenih računa za prikaz.</div>}
      </div>

      <h4 style={{ margin: "18px 0 6px" }}>Za provjeru ({zaProvjeru.length})</h4>
      <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 6 }}>Računi gdje se izvod i specifikacija ne slažu, preplaćeni računi i računi kojih nema u specifikaciji.</div>
      <div className="card" style={{ padding: 10, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Račun</th><th style={th}>Kupac</th><th style={thD}>Iznos</th><th style={thD}>Otvoreno</th><th style={th}>Što provjeriti</th></tr></thead>
          <tbody>{ograniceno(zaProvjeru, "prov", 30).map((r) => (
            <tr key={`${r.broj}|${r.godina}`}><td style={{ ...td, whiteSpace: "nowrap" }} className="f-mono">{r.broj}</td><td style={td}>{r.kupac}</td><td style={tdD}>{eur(r.iznos)}</td><td style={tdD}>{eur(r.otvoreno)}</td>
              <td style={{ ...td, fontSize: 11.5 }}>{r.otvoreno < -0.99 && !r.storno && <div>Plaćeno više nego iznos računa (preplata ili avans upisan na ovaj račun).</div>}{r.razlike.map((x) => <div key={x}>{x}</div>)}</td></tr>
          ))}</tbody>
        </table>
        {zaProvjeru.length > 30 && !svePuno.prov && <button className="btn btn-sm btn-ghost" onClick={() => pokaziSve("prov")}>Prikaži sve ({zaProvjeru.length})</button>}
      </div>

      <h4 style={{ margin: "18px 0 6px" }}>Uplate bez računa ({p.nespojeneUplate.length})</h4>
      <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 6 }}>Priljevi na izvodima u kojima ERP nije prepoznao broj izlaznog računa (avansi, računi njemačke podružnice, krediti, povrati…).</div>
      <div className="card" style={{ padding: 10, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Datum</th><th style={th}>Račun</th><th style={thD}>Iznos</th><th style={th}>Uplatitelj</th><th style={th}>Opis</th></tr></thead>
          <tbody>{ograniceno([...p.nespojeneUplate].sort((a, b) => b.datum.localeCompare(a.datum)), "nesp", 30).map((u, i) => (
            <tr key={i}><td style={td}>{dat(u.datum)}</td><td style={td}>{u.racun === "db" ? "Deutsche Bank" : "RBA"}</td><td style={tdD}>{eur(u.iznos)}</td><td style={td}>{u.partner || "—"}</td><td style={{ ...td, fontSize: 11.5, color: "var(--ink-soft)" }}>{u.opis}</td></tr>
          ))}</tbody>
        </table>
        {p.nespojeneUplate.length > 30 && !svePuno.nesp && <button className="btn btn-sm btn-ghost" onClick={() => pokaziSve("nesp")}>Prikaži sve ({p.nespojeneUplate.length})</button>}
      </div>

      <h4 style={{ margin: "18px 0 6px" }}>Naplata domaćih računa za Poreznu</h4>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 6, fontSize: 12.5 }}>
        <select className="select" style={{ width: 200 }} value={mjesec} onChange={(e) => setMjesec(e.target.value)}>{mjeseci.map((m) => <option key={m} value={m}>{nazivMjeseca(m)}</option>)}</select>
        <span style={{ color: "var(--ink-soft)" }}>{porezna.length} naplata · {eur(porezna.reduce((a, x) => a + x.iznos, 0))} · prijava do 20. u idućem mjesecu</span>
        <button className="btn btn-ghost btn-sm" onClick={izveziPoreznu} disabled={!porezna.length}>Izvezi u Excel</button>
      </div>
      <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginBottom: 6 }}>Službene oznake načina naplate za prijavu potvrdite s knjigovodstvom; ovdje piše odakle je podatak (izvod, specifikacija, kompenzacija).</div>
      <div className="card" style={{ padding: 10, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Račun</th><th style={th}>Kupac</th><th style={th}>OIB</th><th style={th}>Naplaćeno</th><th style={thD}>Iznos</th><th style={th}>Način</th></tr></thead>
          <tbody>{porezna.map((x, i) => (
            <tr key={i}><td style={td} className="f-mono">{x.broj}</td><td style={td}>{x.kupac}</td><td style={td} className="f-mono">{x.oib || "—"}</td><td style={td}>{dat(x.datum)}</td><td style={tdD}>{eur(x.iznos)}</td><td style={{ ...td, fontSize: 11.5 }}>{x.nacin}</td></tr>
          ))}</tbody>
        </table>
      </div>

      <Pristup pristup={p.pristup} api={api} showToast={showToast} onSpremljeno={ucitaj} mozeMijenjati={mozeMijenjati} />
    </div>
  );
}

// ---------------- Računi ulazni ----------------
export function UlazniRacuniKnjigaTab({ api }) {
  const [p, setP] = useState(null);
  const [greska, setGreska] = useState("");
  const [trazi, setTrazi] = useState("");
  const [samoDospjelo, setSamoDospjelo] = useState(false);
  const [otvoren, setOtvoren] = useState(null);
  const [svePuno, setSvePuno] = useState({});
  const ucitaj = async () => { try { setP(await api("GET", "/api/racuni/ulazni")); setGreska(""); } catch (e) { setGreska(e.message); } };
  const zastarjelo = greska && p ? <div style={{ padding: "6px 10px", marginBottom: 8, background: "var(--rust-soft, #fbe9e4)", color: "var(--rust)", fontSize: 12.5, borderRadius: 6 }}>Osvježavanje nije uspjelo ({greska}) — prikazani su ranije učitani podaci.</div> : null;
  useEffect(() => { ucitaj(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (greska && !p) return <p style={{ color: "var(--rust)" }}>{greska}</p>;
  if (!p) return <div style={{ padding: 20, color: "var(--ink-faint)" }}>Učitavanje…</div>;
  const q = trazi.trim().toLowerCase();
  const dob = p.dobavljaci.filter((d) => d.otvorenih && (!samoDospjelo || d.dospjelo > 0.99) && (!q || d.dobavljac.toLowerCase().includes(q) || p.racuni.some((r) => r.dobavljac === d.dobavljac && r.broj.toLowerCase().includes(q))));
  const neupisano = p.racuni.filter((r) => r.razlike.length);
  const maxT = Math.max(1, ...p.tjedni.map((t) => t.iznos));
  const ograniceno = (lista, kljuc, n) => (svePuno[kljuc] ? lista : lista.slice(0, n));
  return (
    <div>
      <p style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 0 }}>
        Knjiga ulaznih računa {p.knjiga ? <>(<span className="f-mono">{p.knjiga.datoteka}</span>, izmijenjena {datVr(p.knjiga.izmijenjenoDatoteke)})</> : <strong style={{ color: "var(--rust)" }}>— most je još nije poslao</strong>} + isplate s izvoda RBA (od {dat(p.pocetakIzvoda)}). Plaćeno = upisano u knjigu ili isplata na izvodu.
        <button className="btn btn-sm btn-ghost" style={{ marginLeft: 8 }} onClick={ucitaj}>Osvježi</button>
      </p>
      {zastarjelo}
      {!p.knjiga && <div style={{ padding: "8px 10px", marginBottom: 10, border: "1px solid var(--rust)", color: "var(--rust)", fontSize: 12.5, borderRadius: 6 }}><strong>Knjiga ulaznih računa još nije stigla.</strong> Most je šalje kad je prvi put pročita.</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, marginBottom: 10 }}>
        <Kartica naslov="Otvoreno (s PDV-om)" vrijednost={eur0(p.ukupno.otvoreno)} pod={`${p.ukupno.racuna} računa u knjizi`} />
        <Kartica naslov="Dospjelo, nije plaćeno (s PDV-om)" vrijednost={eur0(p.ukupno.dospjelo)} boja="var(--rust)" />
        <Kartica naslov="Još nije dospjelo (s PDV-om)" vrijednost={eur0(p.ukupno.prijeDospijeca)} />
        <Kartica naslov="Isplate bez računa" vrijednost={p.nespojeneIsplate.length} pod="ERP ih nije spojio" />
      </div>
      <div className="card" style={{ padding: 12, marginBottom: 10 }}>
        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6 }}>Dospijeva po tjednima (neplaćeno)</div>
        {p.tjedni.map((t) => (
          <div key={t.od} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, margin: "3px 0" }}>
            <span style={{ width: 190, flexShrink: 0, color: "var(--ink-soft)", whiteSpace: "nowrap" }}>{dat(t.od)} – {dat(t.do)}</span>
            <div style={{ flex: 1, background: "var(--surface)", height: 10, borderRadius: 3 }}><div style={{ width: `${(t.iznos / maxT) * 100}%`, height: 10, borderRadius: 3, background: "var(--steel, #5b7a99)" }} /></div>
            <span className="f-mono" style={{ width: 110, textAlign: "right" }}>{eur0(t.iznos)}</span>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
        <input className="input" style={{ maxWidth: 280 }} placeholder="Traži dobavljača ili broj računa" value={trazi} onChange={(e) => setTrazi(e.target.value)} />
        <label style={{ fontSize: 12.5, display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={samoDospjelo} onChange={(e) => setSamoDospjelo(e.target.checked)} /> samo s dospjelim</label>
      </div>
      <div className="card" style={{ padding: 10, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Dobavljač</th><th style={thD}>Otvorenih</th><th style={thD}>Otvoreno</th><th style={thD}>Dospjelo</th><th style={thD}>Najdulje kasni</th></tr></thead>
          <tbody>
            {ograniceno(dob, "dob", 80).map((d) => (
              <React.Fragment key={d.dobavljac}>
                <tr style={{ cursor: "pointer" }} onClick={() => setOtvoren(otvoren === d.dobavljac ? null : d.dobavljac)}>
                  <td style={td}><strong>{d.dobavljac}</strong></td><td style={tdD}>{d.otvorenih}</td><td style={tdD}>{eur(d.otvoreno)}</td>
                  <td style={{ ...tdD, color: d.dospjelo > 0.99 ? "var(--rust)" : "var(--ink-faint)" }}>{d.dospjelo > 0.99 ? eur(d.dospjelo) : "—"}</td>
                  <td style={{ ...tdD, color: kasniBoja(d.najduljeKasni) }}>{d.najduljeKasni ? `${d.najduljeKasni} d` : "—"}</td>
                </tr>
                {otvoren === d.dobavljac && (
                  <tr><td colSpan={5} style={{ padding: "0 6px 10px 18px", background: "var(--surface)" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead><tr><th style={th}>Račun</th><th style={th}>Datum računa</th><th style={th}>Dospijeće</th><th style={th}>RN</th><th style={thD}>Iznos</th><th style={thD}>Otvoreno</th><th style={thD}>Kasni</th></tr></thead>
                      <tbody>{p.racuni.filter((r) => r.dobavljac === d.dobavljac && r.otvoreno > 0.99).map((r, i) => (
                        <tr key={i}><td style={td} className="f-mono">{r.broj}</td><td style={td}>{dat(r.datumRacuna)}</td><td style={td}>{dat(r.dospijece)}</td><td style={td}>{r.rn || "—"}</td><td style={tdD}>{eur(r.iznos)}</td><td style={{ ...tdD, fontWeight: 600 }}>{eur(r.otvoreno)}</td>
                          <td style={{ ...tdD, color: kasniBoja(r.danaKasni) }}>{r.danaKasni ? `${r.danaKasni} d` : "nije dospio"}</td></tr>
                      ))}</tbody>
                    </table>
                  </td></tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
        {dob.length > 80 && !svePuno.dob && <button className="btn btn-sm btn-ghost" onClick={() => setSvePuno({ ...svePuno, dob: true })}>Prikaži sve ({dob.length})</button>}
      </div>

      <h4 style={{ margin: "18px 0 6px" }}>Plaćeno, a u knjizi nije upisano ({neupisano.length})</h4>
      <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 6 }}>Isplata je na izvodu, a stupac „Plaćeno” u knjizi je prazan — za upis u knjigu.</div>
      <div className="card" style={{ padding: 10, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Dobavljač</th><th style={th}>Račun</th><th style={thD}>Iznos</th><th style={th}>Isplaćeno</th></tr></thead>
          <tbody>{ograniceno(neupisano, "neu", 30).map((r, i) => (
            <tr key={i}><td style={td}>{r.dobavljac}</td><td style={td} className="f-mono">{r.broj}</td><td style={tdD}>{eur(r.iznos)}</td><td style={{ ...td, fontSize: 11.5 }}>{r.isplate.map((x) => `${dat(x.datum)} ${eur(x.iznos)}`).join(", ")}</td></tr>
          ))}</tbody>
        </table>
        {neupisano.length > 30 && !svePuno.neu && <button className="btn btn-sm btn-ghost" onClick={() => setSvePuno({ ...svePuno, neu: true })}>Prikaži sve ({neupisano.length})</button>}
      </div>

      <h4 style={{ margin: "18px 0 6px" }}>Isplate bez računa ({p.nespojeneIsplate.length})</h4>
      <div className="card" style={{ padding: 10, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Datum</th><th style={thD}>Iznos</th><th style={th}>Primatelj</th><th style={th}>Opis</th></tr></thead>
          <tbody>{ograniceno([...p.nespojeneIsplate].sort((a, b) => b.datum.localeCompare(a.datum)), "nesp", 30).map((x, i) => (
            <tr key={i}><td style={td}>{dat(x.datum)}</td><td style={tdD}>{eur(x.iznos)}</td><td style={td}>{x.partner || "—"}</td><td style={{ ...td, fontSize: 11.5, color: "var(--ink-soft)" }}>{x.opis}</td></tr>
          ))}</tbody>
        </table>
        {p.nespojeneIsplate.length > 30 && !svePuno.nesp && <button className="btn btn-sm btn-ghost" onClick={() => setSvePuno({ ...svePuno, nesp: true })}>Prikaži sve ({p.nespojeneIsplate.length})</button>}
      </div>
    </div>
  );
}
