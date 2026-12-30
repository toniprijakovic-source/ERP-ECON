// Financije → Novac: "Kupci – potraživanja" i "Dobavljači – obveze"; Mjesečno zatvaranje: "Porezna – naplata domaćih računa" i "Kontrola
// knjiženja" (backend/racuni-knjige.js, izračun backend/racuni-izracun.js). Vidi samo popis pristupa Novca (kartica Banka) uz šifru Banke.
// Podaci: izlazni računi (Konplast), specifikacija faktura (knjigovodstvo naplate), knjiga ulaznih računa (knjigovodstvo ulaznih) i bankovni
// izvodi — sve stiže samo (most), ovdje se ništa ne upisuje.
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
const PUT_NAPLATA = "/api/racuni/naplata", PUT_ULAZNI = "/api/racuni/ulazni";

// Kartica s brojem; s onClick je gumb (vodi na drugu karticu).
function Kartica({ naslov, vrijednost, pod, boja, onClick }) {
  const sadrzaj = (
    <>
      <div style={{ fontSize: 12, color: "var(--ink-soft)" }}>{naslov}</div>
      <div className="f-mono" style={{ fontSize: 20, fontWeight: 700, color: boja || "var(--ink)" }}>{vrijednost}</div>
      {pod && <div style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>{pod}</div>}
    </>
  );
  if (!onClick) return <div className="card" style={{ padding: "10px 14px" }}>{sadrzaj}</div>;
  return <button type="button" className="card" onClick={onClick} style={{ padding: "10px 14px", textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit", width: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-start" }}>{sadrzaj}</button>;
}

// Učitavanje jednog izvora (naplata / ulazni); greška nakon prvog učitavanja ostavlja stare podatke uz upozorenje.
function useIzvor(api, put) {
  const [p, setP] = useState(null);
  const [greska, setGreska] = useState("");
  const ucitaj = async () => { try { setP(await api("GET", put)); setGreska(""); } catch (e) { setGreska(e.message); } };
  useEffect(() => { ucitaj(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { p, greska, ucitaj };
}
const Zastarjelo = ({ greska }) => (greska ? <div style={{ padding: "6px 10px", marginBottom: 8, background: "var(--rust-soft, #fbe9e4)", color: "var(--rust)", fontSize: 12.5, borderRadius: 6 }}>Osvježavanje nije uspjelo ({greska}) — prikazani su ranije učitani podaci.</div> : null);
const Ucitava = () => <div style={{ padding: 20, color: "var(--ink-faint)" }}>Učitavanje…</div>;
// prazno: tekst umjesto prazne tablice
const Tablica = ({ children, prazno }) => (prazno ? <div className="card" style={{ padding: 12, fontSize: 12.5, color: "var(--ink-faint)" }}>{prazno}</div> : <div className="card" style={{ padding: 10, overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse" }}>{children}</table></div>);

// Računi kod kojih se izvod i specifikacija ne slažu ili su plaćeni više od iznosa — ista pravila za karticu Kupci i Kontrolu knjiženja.
const racuniZaProvjeru = (p) => p.racuni.filter((r) => r.razlike.length || (r.otvoreno < -0.99 && !r.storno));
const sortPoDatumu = (lista) => [...lista].sort((a, b) => b.datum.localeCompare(a.datum));

// ---------------- Kupci – potraživanja ----------------
export function NaplataRacunaTab({ api, otvoriKarticu }) {
  const { p, greska, ucitaj } = useIzvor(api, PUT_NAPLATA);
  const [trazi, setTrazi] = useState("");
  const [samoDospjelo, setSamoDospjelo] = useState(false);
  const [otvoren, setOtvoren] = useState(null);
  if (greska && !p) return <p style={{ color: "var(--rust)" }}>{greska}</p>;
  if (!p) return <Ucitava />;
  const q = trazi.trim().toLowerCase();
  const racuniKupca = (k) => p.racuni.filter((r) => r.kupac === k && (Math.abs(r.otvoreno) > 0.99 || r.razlike.length));
  const kupci = p.kupci.filter((k) => (k.otvorenih || k.razlika || Math.abs(k.preplaceno) > 0.99 || Math.abs(k.odobrenja || 0) > 0.99) && (!samoDospjelo || k.dospjeloNeto > 0.99) && (!q || k.kupac.toLowerCase().includes(q) || p.racuni.some((r) => r.kupac === k.kupac && r.broj.includes(q))));
  const zaProvjeru = racuniZaProvjeru(p);
  const naKontrolu = otvoriKarticu ? () => otvoriKarticu("kontrola") : undefined;
  return (
    <div>
      <p style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 0 }}>
        Izlazni računi (Konplast) + specifikacija faktura {p.specifikacija ? <>(<span className="f-mono">{p.specifikacija.datoteka}</span>, izmijenjena {datVr(p.specifikacija.izmijenjenoDatoteke)})</> : <strong style={{ color: "var(--rust)" }}>— most je još nije poslao</strong>} + uplate s izvoda (RBA od {dat(p.pocetakIzvoda)}).
        <button className="btn btn-sm btn-ghost" style={{ marginLeft: 8 }} onClick={ucitaj}>Osvježi</button>
      </p>
      <Zastarjelo greska={greska} />
      {!p.specifikacija && <div style={{ padding: "8px 10px", marginBottom: 10, border: "1px solid var(--rust)", color: "var(--rust)", fontSize: 12.5, borderRadius: 6 }}><strong>Specifikacija faktura još nije stigla.</strong> Brojke ispod računaju se samo iz računa u ERP-u i izvoda (od {dat(p.pocetakIzvoda)}) — računi plaćeni prije toga izgledaju otvoreni. Ne oslanjajte se na njih dok most ne pošalje specifikaciju.</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, marginBottom: 10 }}>
        <Kartica naslov="Kupci duguju (s PDV-om, umanjeno za preplate)" vrijednost={eur0(p.ukupno.neto)} pod={`otvoreno ${eur0(p.ukupno.otvoreno)} − preplate ${eur0(-p.ukupno.preplaceno)}${Math.abs(p.ukupno.odobrenja || 0) > 0.99 ? ` − odobrenja ${eur0(-p.ukupno.odobrenja)}` : ""}`} />
        <Kartica naslov="Dospjelo, nije plaćeno (s PDV-om)" vrijednost={eur0(p.ukupno.dospjeloNeto)} boja="var(--rust)" pod="preplate prebijene po kupcu" />
        <Kartica naslov="Za provjeru" vrijednost={zaProvjeru.length} pod={naKontrolu ? "razlike izvod ↔ specifikacija → Kontrola knjiženja" : "razlike izvod ↔ specifikacija"} onClick={naKontrolu} />
        <Kartica naslov="Uplate bez računa" vrijednost={p.nespojeneUplate.length} pod={naKontrolu ? "ERP ih nije spojio → Kontrola knjiženja" : "ERP ih nije spojio"} onClick={naKontrolu} />
      </div>
      {p.ukupno.interno > 0.99 && <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 10 }}>Računi vlastitoj podružnici (interno) {eur(p.ukupno.interno)} nisu u dugu kupaca.</div>}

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
    </div>
  );
}

// ---------------- Dobavljači – obveze ----------------
export function UlazniRacuniKnjigaTab({ api, otvoriKarticu }) {
  const { p, greska, ucitaj } = useIzvor(api, PUT_ULAZNI);
  const [trazi, setTrazi] = useState("");
  const [samoDospjelo, setSamoDospjelo] = useState(false);
  const [otvoren, setOtvoren] = useState(null);
  const [sviDob, setSviDob] = useState(false);
  if (greska && !p) return <p style={{ color: "var(--rust)" }}>{greska}</p>;
  if (!p) return <Ucitava />;
  const q = trazi.trim().toLowerCase();
  const dob = p.dobavljaci.filter((d) => d.otvorenih && (!samoDospjelo || d.dospjelo > 0.99) && (!q || d.dobavljac.toLowerCase().includes(q) || p.racuni.some((r) => r.dobavljac === d.dobavljac && r.broj.toLowerCase().includes(q))));
  const neupisano = p.racuni.filter((r) => r.razlike.length).length;
  const maxT = Math.max(1, ...p.tjedni.map((t) => t.iznos));
  const naKontrolu = otvoriKarticu ? () => otvoriKarticu("kontrola") : undefined;
  return (
    <div>
      <p style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 0 }}>
        Knjiga ulaznih računa {p.knjiga ? <>(<span className="f-mono">{p.knjiga.datoteka}</span>, izmijenjena {datVr(p.knjiga.izmijenjenoDatoteke)})</> : <strong style={{ color: "var(--rust)" }}>— most je još nije poslao</strong>} + isplate s izvoda RBA (od {dat(p.pocetakIzvoda)}). Plaćeno = upisano u knjigu ili isplata na izvodu.
        <button className="btn btn-sm btn-ghost" style={{ marginLeft: 8 }} onClick={ucitaj}>Osvježi</button>
      </p>
      <Zastarjelo greska={greska} />
      {!p.knjiga && <div style={{ padding: "8px 10px", marginBottom: 10, border: "1px solid var(--rust)", color: "var(--rust)", fontSize: 12.5, borderRadius: 6 }}><strong>Knjiga ulaznih računa još nije stigla.</strong> Most je šalje kad je prvi put pročita.</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, marginBottom: 10 }}>
        <Kartica naslov="Otvoreno (s PDV-om)" vrijednost={eur0(p.ukupno.otvoreno)} pod={`${p.ukupno.racuna} računa u knjizi`} />
        <Kartica naslov="Dospjelo, nije plaćeno (s PDV-om)" vrijednost={eur0(p.ukupno.dospjelo)} boja="var(--rust)" />
        <Kartica naslov="Još nije dospjelo (s PDV-om)" vrijednost={eur0(p.ukupno.prijeDospijeca)} />
        <Kartica naslov="Isplate bez računa" vrijednost={p.nespojeneIsplate.length} pod={`ERP ih nije spojio · plaćeno a neupisano: ${neupisano}${naKontrolu ? " → Kontrola knjiženja" : ""}`} onClick={naKontrolu} />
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
            {(sviDob ? dob : dob.slice(0, 80)).map((d) => (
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
        {dob.length > 80 && !sviDob && <button className="btn btn-sm btn-ghost" onClick={() => setSviDob(true)}>Prikaži sve ({dob.length})</button>}
      </div>
    </div>
  );
}

// ---------------- Mjesečno zatvaranje: Porezna – naplata domaćih računa ----------------
export function PoreznaNaplataTab({ api, showToast, preuzmiDatoteku }) {
  const { p, greska, ucitaj } = useIzvor(api, PUT_NAPLATA);
  const [mjesec, setMjesec] = useState("");
  const mjeseci = useMemo(() => Object.keys(p?.porezna || {}).sort().reverse(), [p]);
  // zadano: prošli mjesec (prijava do 20. u idućem mjesecu), inače najnoviji s naplatama
  useEffect(() => {
    if (!mjeseci.length || mjesec) return;
    const prosli = new Date(); prosli.setDate(1); prosli.setMonth(prosli.getMonth() - 1);
    const k = `${prosli.getFullYear()}-${String(prosli.getMonth() + 1).padStart(2, "0")}`;
    setMjesec(mjeseci.includes(k) ? k : mjeseci[0]);
  }, [mjeseci]); // eslint-disable-line react-hooks/exhaustive-deps
  if (greska && !p) return <p style={{ color: "var(--rust)" }}>{greska}</p>;
  if (!p) return <Ucitava />;
  const porezna = p.porezna?.[mjesec] || [];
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
  return (
    <div>
      <p style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 0 }}>
        Naplaćeni domaći računi po mjesecu naplate (izvod, specifikacija faktura, kompenzacija) — za prijavu Poreznoj do 20. u idućem mjesecu. Iznosi s PDV-om.
        <button className="btn btn-sm btn-ghost" style={{ marginLeft: 8 }} onClick={ucitaj}>Osvježi</button>
      </p>
      <Zastarjelo greska={greska} />
      {!p.specifikacija && <div style={{ padding: "8px 10px", marginBottom: 10, border: "1px solid var(--rust)", color: "var(--rust)", fontSize: 12.5, borderRadius: 6 }}><strong>Specifikacija faktura još nije stigla</strong> — vide se samo naplate s izvoda.</div>}
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 6, fontSize: 12.5 }}>
        <select className="select" style={{ width: 200 }} value={mjesec} onChange={(e) => setMjesec(e.target.value)} disabled={!mjeseci.length}>{mjeseci.map((m) => <option key={m} value={m}>{nazivMjeseca(m)}</option>)}</select>
        <span style={{ color: "var(--ink-soft)" }}>{porezna.length} naplata · {eur(porezna.reduce((a, x) => a + x.iznos, 0))}</span>
        <button className="btn btn-ghost btn-sm" onClick={izveziPoreznu} disabled={!porezna.length}>Izvezi u Excel</button>
      </div>
      <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginBottom: 6 }}>Službene oznake načina naplate za prijavu potvrdite s knjigovodstvom; ovdje piše odakle je podatak (izvod, specifikacija, kompenzacija).</div>
      <Tablica prazno={porezna.length ? "" : mjeseci.length ? "Nema naplata u tom mjesecu." : "Još nema naplaćenih domaćih računa."}>
        <thead><tr><th style={th}>Račun</th><th style={th}>Kupac</th><th style={th}>OIB</th><th style={th}>Naplaćeno</th><th style={thD}>Iznos</th><th style={th}>Način</th></tr></thead>
        <tbody>{porezna.map((x, i) => (
          <tr key={i}><td style={td} className="f-mono">{x.broj}</td><td style={td}>{x.kupac}</td><td style={td} className="f-mono">{x.oib || "—"}</td><td style={td}>{dat(x.datum)}</td><td style={tdD}>{eur(x.iznos)}</td><td style={{ ...td, fontSize: 11.5 }}>{x.nacin}</td></tr>
        ))}</tbody>
      </Tablica>
    </div>
  );
}

// ---------------- Mjesečno zatvaranje: Kontrola knjiženja ----------------
// Liste za usklađivanje knjiga s izvodima: kupci (razlike izvod ↔ specifikacija, uplate bez računa) i dobavljači (plaćeno a neupisano,
// isplate bez računa). Isti izračun kao kartice Kupci – potraživanja i Dobavljači – obveze.
export function KontrolaKnjizenjaTab({ api }) {
  const n = useIzvor(api, PUT_NAPLATA);
  const u = useIzvor(api, PUT_ULAZNI);
  const [svePuno, setSvePuno] = useState({});
  const ograniceno = (lista, kljuc) => (svePuno[kljuc] ? lista : lista.slice(0, 30));
  const vise = (lista, kljuc) => (lista.length > 30 && !svePuno[kljuc] ? <button className="btn btn-sm btn-ghost" onClick={() => setSvePuno({ ...svePuno, [kljuc]: true })}>Prikaži sve ({lista.length})</button> : null);
  if (!n.p && !u.p && (n.greska || u.greska)) return <p style={{ color: "var(--rust)" }}>{n.greska || u.greska}</p>;
  if (!n.p && !u.p) return <Ucitava />;
  const zaProvjeru = n.p ? racuniZaProvjeru(n.p) : [];
  const uplate = n.p ? sortPoDatumu(n.p.nespojeneUplate) : [];
  const neupisano = u.p ? u.p.racuni.filter((r) => r.razlike.length) : [];
  const isplate = u.p ? sortPoDatumu(u.p.nespojeneIsplate) : [];
  const k = n.p?.kontrola || {};
  const greskaIzvora = (x, sto) => (!x.p ? <p style={{ color: x.greska ? "var(--rust)" : "var(--ink-faint)", fontSize: 12.5 }}>{x.greska ? `${sto} nisu učitani: ${x.greska}` : "Učitavanje…"}</p> : <Zastarjelo greska={x.greska} />);
  return (
    <div>
      <p style={{ fontSize: 12.5, color: "var(--ink-soft)", marginTop: 0 }}>
        Što se u knjigama i na izvodima ne slaže — za knjigovodstvo pri mjesečnom zatvaranju. Iznosi s PDV-om.
        <button className="btn btn-sm btn-ghost" style={{ marginLeft: 8 }} onClick={() => { n.ucitaj(); u.ucitaj(); }}>Osvježi</button>
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, marginBottom: 12 }}>
        <Kartica naslov="Kupci: za provjeru" vrijednost={n.p ? zaProvjeru.length : "—"} pod="izvod ↔ specifikacija" boja={zaProvjeru.length ? "#b7791f" : undefined} />
        <Kartica naslov="Uplate bez računa" vrijednost={n.p ? uplate.length : "—"} pod="ERP ih nije spojio" />
        <Kartica naslov="Dobavljači: plaćeno, neupisano" vrijednost={u.p ? neupisano.length : "—"} pod="isplata na izvodu, knjiga prazna" boja={neupisano.length ? "#b7791f" : undefined} />
        <Kartica naslov="Isplate bez računa" vrijednost={u.p ? isplate.length : "—"} pod="ERP ih nije spojio" />
      </div>

      <h3 style={{ margin: "14px 0 6px", fontSize: 15 }}>Kupci (specifikacija faktura)</h3>
      {greskaIzvora(n, "Izlazni računi")}
      {n.p && <>
        {k.stanjeSpecifikacije != null && (
          <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 10 }}>
            Specifikacija sama računa „SVEUKUPNO” <strong className="f-mono">{eur(k.stanjeSpecifikacije)}</strong>, ERP <strong className="f-mono">{eur(n.p.ukupno.neto)}</strong> (razlika {eur(n.p.ukupno.neto - k.stanjeSpecifikacije)} — računi koji još nisu u specifikaciji, uplate s izvoda koje još nisu upisane i retci koje ERP čita drugačije od tablice; vidi „Za provjeru”).
            {n.p.ukupno.interno > 0.99 && <> Računi vlastitoj podružnici (interno) {eur(n.p.ukupno.interno)} nisu u dugu kupaca.</>}
          </div>
        )}
        <h4 style={{ margin: "12px 0 6px" }}>Za provjeru ({zaProvjeru.length})</h4>
        <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 6 }}>Računi gdje se izvod i specifikacija ne slažu, preplaćeni računi i računi kojih nema u specifikaciji.</div>
        <Tablica prazno={zaProvjeru.length ? "" : "Nema računa za provjeru."}>
          <thead><tr><th style={th}>Račun</th><th style={th}>Kupac</th><th style={thD}>Iznos</th><th style={thD}>Otvoreno</th><th style={th}>Što provjeriti</th></tr></thead>
          <tbody>{ograniceno(zaProvjeru, "prov").map((r) => (
            <tr key={`${r.broj}|${r.godina}`}><td style={{ ...td, whiteSpace: "nowrap" }} className="f-mono">{r.broj}</td><td style={td}>{r.kupac}</td><td style={tdD}>{eur(r.iznos)}</td><td style={tdD}>{eur(r.otvoreno)}</td>
              <td style={{ ...td, fontSize: 11.5 }}>{r.otvoreno < -0.99 && !r.storno && <div>Plaćeno više nego iznos računa (preplata ili avans upisan na ovaj račun).</div>}{r.razlike.map((x) => <div key={x}>{x}</div>)}</td></tr>
          ))}</tbody>
        </Tablica>
        {vise(zaProvjeru, "prov")}

        <h4 style={{ margin: "18px 0 6px" }}>Uplate bez računa ({uplate.length})</h4>
        <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 6 }}>Priljevi na izvodima u kojima ERP nije prepoznao broj izlaznog računa (avansi, računi njemačke podružnice, krediti, povrati…).</div>
        <Tablica prazno={uplate.length ? "" : "Sve uplate su spojene s računima."}>
          <thead><tr><th style={th}>Datum</th><th style={th}>Račun</th><th style={thD}>Iznos</th><th style={th}>Uplatitelj</th><th style={th}>Opis</th></tr></thead>
          <tbody>{ograniceno(uplate, "upl").map((x, i) => (
            <tr key={i}><td style={td}>{dat(x.datum)}</td><td style={td}>{x.racun === "db" ? "Deutsche Bank" : "RBA"}</td><td style={tdD}>{eur(x.iznos)}</td><td style={td}>{x.partner || "—"}</td><td style={{ ...td, fontSize: 11.5, color: "var(--ink-soft)" }}>{x.opis}</td></tr>
          ))}</tbody>
        </Tablica>
        {vise(uplate, "upl")}
      </>}

      <h3 style={{ margin: "22px 0 6px", fontSize: 15 }}>Dobavljači (knjiga ulaznih računa)</h3>
      {greskaIzvora(u, "Ulazni računi")}
      {u.p && <>
        <h4 style={{ margin: "12px 0 6px" }}>Plaćeno, a u knjizi nije upisano ({neupisano.length})</h4>
        <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 6 }}>Isplata je na izvodu, a stupac „Plaćeno” u knjizi je prazan — za upis u knjigu.</div>
        <Tablica prazno={neupisano.length ? "" : "Sve isplate s izvoda upisane su u knjigu."}>
          <thead><tr><th style={th}>Dobavljač</th><th style={th}>Račun</th><th style={thD}>Iznos</th><th style={th}>Isplaćeno</th></tr></thead>
          <tbody>{ograniceno(neupisano, "neu").map((r, i) => (
            <tr key={i}><td style={td}>{r.dobavljac}</td><td style={td} className="f-mono">{r.broj}</td><td style={tdD}>{eur(r.iznos)}</td><td style={{ ...td, fontSize: 11.5 }}>{r.isplate.map((x) => `${dat(x.datum)} ${eur(x.iznos)}`).join(", ")}</td></tr>
          ))}</tbody>
        </Tablica>
        {vise(neupisano, "neu")}

        <h4 style={{ margin: "18px 0 6px" }}>Isplate bez računa ({isplate.length})</h4>
        <Tablica prazno={isplate.length ? "" : "Sve isplate su spojene s računima."}>
          <thead><tr><th style={th}>Datum</th><th style={thD}>Iznos</th><th style={th}>Primatelj</th><th style={th}>Opis</th></tr></thead>
          <tbody>{ograniceno(isplate, "isp").map((x, i) => (
            <tr key={i}><td style={td}>{dat(x.datum)}</td><td style={tdD}>{eur(x.iznos)}</td><td style={td}>{x.partner || "—"}</td><td style={{ ...td, fontSize: 11.5, color: "var(--ink-soft)" }}>{x.opis}</td></tr>
          ))}</tbody>
        </Tablica>
        {vise(isplate, "isp")}
      </>}
    </div>
  );
}
