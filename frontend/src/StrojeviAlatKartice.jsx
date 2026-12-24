// Strojevi i alat → kartice Strojevi i Alati: registar s inventarnim brojem, statusom, zaduženjem (radnik i/ili mjesto) i poviješću promjena.
// Podaci i pravila su na poslužitelju (backend/oprema.js); ovdje je samo prikaz, uređivanje i izvoz u Excel. Logika prikaza: strojeviAlat.js.
import React, { useEffect, useMemo, useState } from "react";
import { mozeSeZaduziti, STATUSI, NAZIV_STATUSA, BOJA_STATUSA, filtriraj, poStatusu, stanjeGarancije, prikazDatuma, opisZaduzenja, imeRadnika, retciZaExcel, skupine as popisSkupina, mjestaIzStavki } from "./strojeviAlat.js";
import { preuzmiDatoteku } from "./pdfNabave";

const danasHr = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });
const datVr = (d) => (d ? new Date(d).toLocaleString("hr-HR", { dateStyle: "short", timeStyle: "short" }) : "");
const mali = { fontSize: 11.5, color: "var(--ink-faint)" };

function Prozor({ naslov, onClose, children, podnozje }) {
  return (
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-panel" style={{ maxWidth: 860 }}>
        <div className="modal-header"><h3>{naslov}</h3><button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Zatvori">✕</button></div>
        <div className="modal-body">{children}</div>
        {podnozje && <div className="modal-footer">{podnozje}</div>}
      </div>
    </div>
  );
}

export function StatusOznaka({ status }) {
  return <span className="badge" style={{ background: BOJA_STATUSA[status] || "var(--ink-faint)", color: "#fff", whiteSpace: "nowrap" }}>{NAZIV_STATUSA[status] || status}</span>;
}

const Polje = ({ naziv, children, siroko }) => (
  <div style={{ gridColumn: siroko ? "1 / -1" : undefined }}>
    <label className="label">{naziv}</label>
    {children}
  </div>
);

// Prozor za novu ili postojeću stavku: podaci, status (s napomenom o promjeni), zaduženje i povijest.
function UrediStavku({ stavka, vrsta, api, showToast, zaposlenici, mjesta, skupine, mozeMijenjati, mozeOstaluVrstu, onSpremljeno, onClose }) {
  const nova = !stavka.id;
  const [s, setS] = useState(() => ({ ...stavka, podaci: { ...(stavka.podaci || {}) } }));
  const [napomenaPromjene, setNapomenaPromjene] = useState("");
  const [povijest, setPovijest] = useState(null);
  const [sprema, setSprema] = useState(false);
  const [sukob, setSukob] = useState(false);
  // datum nabave: stari upisi imaju samo godinu — tada se upisuje kao tekst, dok korisnik ne prijeđe na puni datum
  const [samoGodina, setSamoGodina] = useState(() => /^\d{4}$/.test(stavka.podaci?.datumNabave || ""));
  const p = s.podaci;
  const postavi = (k, v) => setS((x) => ({ ...x, podaci: { ...x.podaci, [k]: v } }));
  const stroj = s.vrsta === "stroj";
  useEffect(() => {
    if (nova) return;
    api("GET", `/api/oprema/${encodeURIComponent(stavka.id)}/povijest`).then((r) => setPovijest(r.dogadaji || [])).catch(() => setPovijest([]));
  }, [stavka.id, stavka.verzija]); // eslint-disable-line react-hooks/exhaustive-deps
  const aktivni = useMemo(() => (zaposlenici || []).filter((z) => mozeSeZaduziti(z, danasHr()) || z.id === p.zaduzenId).sort((a, b) => `${a.prezime} ${a.ime}`.localeCompare(`${b.prezime} ${b.ime}`, "hr")), [zaposlenici, p.zaduzenId]);
  const promijenjenStatus = !nova && s.status !== stavka.status;
  const spremi = async () => {
    setSprema(true);
    try {
      const tijelo = { inv: s.inv, vrsta: s.vrsta, status: s.status, podaci: p, ...(nova ? {} : { verzija: stavka.verzija, napomenaPromjene }) };
      const r = nova ? await api("POST", "/api/oprema", tijelo) : await api("PUT", `/api/oprema/${encodeURIComponent(stavka.id)}`, tijelo);
      showToast(nova ? `Dodano: ${r.stavka.inv} ${r.stavka.podaci.naziv}` : "Spremljeno.");
      onSpremljeno(r.stavka);
    } catch (e) {
      showToast(e.message);
      // netko je u međuvremenu spremio istu stavku: prozor ostaje otvoren (upisano se vidi), popis se osvježi
      if (/u međuvremenu/.test(e.message)) { setSukob(true); onSpremljeno(null, true); }
    } finally { setSprema(false); }
  };
  const ul = (k, props = {}) => <input className="input" value={p[k] || ""} disabled={!mozeMijenjati} onChange={(e) => postavi(k, e.target.value)} {...props} />;
  const gar = stanjeGarancije(p.garancijaDo, danasHr());
  return (
    <Prozor naslov={nova ? `Novi ${stroj ? "stroj" : "alat"}` : `${s.inv} — ${stavka.podaci?.naziv || ""}`} onClose={onClose}
      podnozje={mozeMijenjati ? <><button className="btn btn-ghost" onClick={onClose}>Odustani</button><button className="btn btn-primary" disabled={sprema || sukob} onClick={spremi}>{sprema ? "Spremam…" : "Spremi"}</button></> : <button className="btn btn-ghost" onClick={onClose}>Zatvori</button>}>
      {sukob && <div className="card" style={{ padding: 10, marginBottom: 12, borderColor: "var(--rust)", color: "var(--rust)", fontSize: 13 }}>Netko je u međuvremenu promijenio ovu stavku. Vaše izmjene nisu spremljene — zatvorite prozor, otvorite stavku ponovno i upišite ih još jednom.</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: "10px 14px" }}>
        <Polje naziv="Inventarni broj"><input className="input f-mono" maxLength={20} value={s.inv || ""} disabled={!mozeMijenjati} onChange={(e) => setS((x) => ({ ...x, inv: e.target.value }))} /></Polje>
        <Polje naziv="Naziv" siroko={false}>{ul("naziv")}</Polje>
        <Polje naziv="Skupina">
          <input className="input" list="oprema-skupine" value={p.skupina || ""} disabled={!mozeMijenjati} onChange={(e) => postavi("skupina", e.target.value)} />
          <datalist id="oprema-skupine">{skupine.map((x) => <option key={x} value={x} />)}</datalist>
        </Polje>
        <Polje naziv="Vrsta">
          <select className="select" value={s.vrsta} disabled={!mozeMijenjati || !mozeOstaluVrstu} onChange={(e) => setS((x) => ({ ...x, vrsta: e.target.value }))}>
            <option value="stroj">Stroj</option><option value="alat">Alat</option>
          </select>
        </Polje>
        <Polje naziv="Šifra robe">{ul("sifra")}</Polje>
        <Polje naziv="Proizvođač">{ul("proizvodjac")}</Polje>
        <Polje naziv="Tip / model">{ul("tip")}</Polje>
        <Polje naziv="Tvornički / serijski broj">{ul("tvornickiBroj")}</Polje>
        {stroj && <Polje naziv="Godina proizvodnje">{ul("godinaProizvodnje", { inputMode: "numeric" })}</Polje>}
        {stroj && <Polje naziv="Kapacitet">{ul("kapacitet")}</Polje>}
      </div>

      <h4 style={{ margin: "18px 0 8px" }}>Nabava i garancija</h4>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: "10px 14px" }}>
        <Polje naziv="Datum nabave">
          {samoGodina
            ? <div style={{ display: "flex", gap: 6, alignItems: "center" }}><input className="input" inputMode="numeric" maxLength={4} placeholder="godina" value={p.datumNabave || ""} disabled={!mozeMijenjati} onChange={(e) => postavi("datumNabave", e.target.value.replace(/\D/g, ""))} />{mozeMijenjati && <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setSamoGodina(false); postavi("datumNabave", ""); }}>puni datum</button>}</div>
            : <input type="date" className="input" value={p.datumNabave || ""} disabled={!mozeMijenjati} onChange={(e) => postavi("datumNabave", e.target.value)} />}
        </Polje>
        <Polje naziv="Nabavljeno od (dobavljač)">{ul("dobavljac")}</Polje>
        <Polje naziv="Račun / otpremnica">{ul("dokument")}</Polje>
        <Polje naziv="Garancija do">
          <input type="date" className="input" value={p.garancijaDo || ""} disabled={!mozeMijenjati} onChange={(e) => postavi("garancijaDo", e.target.value)} />
          {gar && <div style={{ ...mali, color: gar.istekla ? "var(--rust)" : "var(--ink-faint)" }}>{gar.istekla ? "garancija je istekla" : `još ${gar.dana} dana`}</div>}
        </Polje>
      </div>

      {stroj && (
        <>
          <h4 style={{ margin: "18px 0 8px" }}>Pregledi i atesti</h4>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: "10px 14px" }}>
            <Polje naziv="Vrsta pregleda">{ul("vrstaPregleda", { placeholder: "npr. validacija, pregled krana" })}</Polje>
            <Polje naziv="Rok sljedećeg pregleda"><input type="date" className="input" value={p.rokPregleda || ""} disabled={!mozeMijenjati} onChange={(e) => postavi("rokPregleda", e.target.value)} /></Polje>
            <Polje naziv="Atest">{ul("atest")}</Polje>
            <Polje naziv="Broj uvjerenja">{ul("brojUvjerenja")}</Polje>
          </div>
        </>
      )}

      <h4 style={{ margin: "18px 0 8px" }}>Status i zaduženje</h4>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: "10px 14px" }}>
        <Polje naziv="Status">
          <select className="select" value={s.status} disabled={!mozeMijenjati} onChange={(e) => setS((x) => ({ ...x, status: e.target.value }))}>
            {STATUSI.map((x) => <option key={x.key} value={x.key}>{x.naziv}</option>)}
          </select>
        </Polje>
        {promijenjenStatus && <Polje naziv="Napomena uz promjenu statusa"><input className="input" value={napomenaPromjene} maxLength={300} placeholder="npr. poslano serviseru…" onChange={(e) => setNapomenaPromjene(e.target.value)} /></Polje>}
        <Polje naziv="Zadužen radnik">
          <select className="select" value={p.zaduzenId || ""} disabled={!mozeMijenjati} onChange={(e) => postavi("zaduzenId", e.target.value)}>
            <option value="">— nitko —</option>
            {aktivni.map((z) => <option key={z.id} value={z.id}>{z.prezime} {z.ime}{z.datumOdlaska ? " (otišao)" : ""}</option>)}
          </select>
        </Polje>
        <Polje naziv="Mjesto">
          <input className="input" list="oprema-mjesta" value={p.lokacija || ""} disabled={!mozeMijenjati} placeholder="npr. Hala 2" onChange={(e) => postavi("lokacija", e.target.value)} />
          <datalist id="oprema-mjesta">{mjesta.map((x) => <option key={x} value={x} />)}</datalist>
        </Polje>
        <Polje naziv="Napomena" siroko><textarea className="textarea" rows={2} value={p.napomena || ""} disabled={!mozeMijenjati} onChange={(e) => postavi("napomena", e.target.value)} /></Polje>
      </div>

      {!nova && (
        <>
          <h4 style={{ margin: "18px 0 8px" }}>Povijest</h4>
          {povijest === null ? <div style={mali}>Učitavam…</div> : povijest.length === 0 ? <div style={mali}>Nema zapisa.</div> : (
            <div style={{ maxHeight: 220, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 4 }}>
              {povijest.map((d) => (
                <div key={d.id} style={{ padding: "6px 10px", borderBottom: "1px solid var(--line)", fontSize: 12.5, display: "flex", gap: 10 }}>
                  <span className="f-mono" style={{ ...mali, whiteSpace: "nowrap" }}>{datVr(d.vrijeme)}</span>
                  <span style={{ flex: 1 }}>{d.opis}{d.vrsta === "izmjena" && Array.isArray(d.podaci?.polja) && <span style={mali}> ({d.podaci.polja.map((x) => `${x.od || "—"} → ${x.na || "—"}`).join("; ").slice(0, 200)})</span>}</span>
                  <span style={{ ...mali, whiteSpace: "nowrap" }}>{d.korisnik}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Prozor>
  );
}

// Jedna kartica (Strojevi ili Alati). vrsta = "stroj" | "alat".
export function OpremaTab({ vrsta, api, showToast, zaposlenici }) {
  const [podaci, setPodaci] = useState(null); // { stavke, prava }
  const [greska, setGreska] = useState("");
  const [filtar, setFiltar] = useState({ trazi: "", skupina: "", status: "", zaduzen: "" });
  const [otvorena, setOtvorena] = useState(null);
  const stroj = vrsta === "stroj";
  const ucitaj = () => api("GET", "/api/oprema").then((r) => { setPodaci(r); setGreska(""); }).catch((e) => setGreska(e.message));
  useEffect(() => { ucitaj(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const sve = useMemo(() => (podaci?.stavke || []).filter((s) => s.vrsta === vrsta), [podaci, vrsta]);
  const prikaz = useMemo(() => filtriraj(sve, filtar, zaposlenici), [sve, filtar, zaposlenici]);
  const brojevi = useMemo(() => poStatusu(sve), [sve]);
  // odabrana vrijednost filtra ostaje u izborniku i kad je više nema ni na jednoj stavci (inače bi izbornik bio prazan, a tablica prazna)
  const skupine = useMemo(() => [...new Set([...popisSkupina(sve), ...(filtar.skupina ? [filtar.skupina] : [])])], [sve, filtar.skupina]);
  const mjesta = useMemo(() => mjestaIzStavki(podaci?.stavke), [podaci]);
  const zaduzeni = useMemo(() => [...new Set([...sve.map((s) => s.podaci?.zaduzenId), filtar.zaduzen.startsWith("r:") ? filtar.zaduzen.slice(2) : ""].filter(Boolean))].map((id) => ({ id, ime: imeRadnika(zaposlenici, id) })).sort((a, b) => a.ime.localeCompare(b.ime, "hr")), [sve, zaposlenici, filtar.zaduzen]);
  const mjestaUPopisu = useMemo(() => [...new Set([...sve.map((s) => s.podaci?.lokacija), filtar.zaduzen.startsWith("m:") ? filtar.zaduzen.slice(2) : ""].filter(Boolean))].sort((a, b) => a.localeCompare(b, "hr")), [sve, filtar.zaduzen]);
  const mozeMijenjati = !!podaci?.prava?.[vrsta]?.izmjene;
  const mozeOstaluVrstu = !!podaci?.prava?.[stroj ? "alat" : "stroj"]?.izmjene;
  const danas = danasHr();

  const dodaj = async () => {
    try {
      const r = await api("GET", "/api/oprema/sljedeci-broj");
      setOtvorena({ inv: r.inv, vrsta, status: "ispravan", podaci: {} });
    } catch (e) { showToast(e.message); }
  };
  const nakonSpremanja = (s, ostaviOtvoreno) => {
    if (!s) { ucitaj(); if (!ostaviOtvoreno) setOtvorena(null); return; }
    setPodaci((d) => ({ ...d, stavke: [...(d?.stavke || []).filter((x) => x.id !== s.id), s] }));
    setOtvorena(null);
  };
  const izvoz = async () => {
    try {
      const XLSX = await import("xlsx");
      const ws = XLSX.utils.aoa_to_sheet(retciZaExcel(prikaz, zaposlenici, vrsta));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, stroj ? "Strojevi" : "Alati");
      preuzmiDatoteku(new Blob([XLSX.write(wb, { type: "array", bookType: "xlsx" })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${stroj ? "Strojevi" : "Alati"} ${danas}.xlsx`);
    } catch (e) { console.error(e); showToast("Greška pri izradi Excela."); }
  };

  if (greska) return <div className="card" style={{ padding: 14, color: "var(--rust)" }}>{greska}</div>;
  if (!podaci) return <div style={mali}>Učitavam…</div>;
  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <input className="input" style={{ maxWidth: 260 }} placeholder="Traži (broj, naziv, tip, dobavljač…)" value={filtar.trazi} onChange={(e) => setFiltar({ ...filtar, trazi: e.target.value })} />
        <select className="select" style={{ maxWidth: 200 }} value={filtar.skupina} onChange={(e) => setFiltar({ ...filtar, skupina: e.target.value })}>
          <option value="">Sve skupine</option>{skupine.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <select className="select" style={{ maxWidth: 200 }} value={filtar.status} onChange={(e) => setFiltar({ ...filtar, status: e.target.value })}>
          <option value="">U upotrebi (bez rashodovanih)</option>
          {STATUSI.map((x) => <option key={x.key} value={x.key}>{x.naziv}</option>)}
          <option value="svi">Svi, i rashodovani</option>
        </select>
        <select className="select" style={{ maxWidth: 220 }} value={filtar.zaduzen} onChange={(e) => setFiltar({ ...filtar, zaduzen: e.target.value })}>
          <option value="">Svi (zaduženje)</option>
          <option value="nitko">Nije zaduženo</option>
          {zaduzeni.length > 0 && <optgroup label="Radnik">{zaduzeni.map((z) => <option key={z.id} value={`r:${z.id}`}>{z.ime}</option>)}</optgroup>}
          {mjestaUPopisu.length > 0 && <optgroup label="Mjesto">{mjestaUPopisu.map((m) => <option key={m} value={`m:${m}`}>{m}</option>)}</optgroup>}
        </select>
        <span style={{ flex: 1 }} />
        <button className="btn btn-sm btn-ghost" onClick={izvoz} disabled={!prikaz.length}>Izvoz u Excel</button>
        {mozeMijenjati && <button className="btn btn-sm btn-primary" onClick={dodaj}>+ Dodaj {stroj ? "stroj" : "alat"}</button>}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10, fontSize: 12.5 }}>
        {STATUSI.map((x) => (
          <button key={x.key} className="btn btn-sm btn-ghost" style={{ borderColor: filtar.status === x.key ? x.boja : undefined }} onClick={() => setFiltar({ ...filtar, status: filtar.status === x.key ? "" : x.key })}>
            <span style={{ display: "inline-block", width: 9, height: 9, borderRadius: 9, background: x.boja }} />{x.naziv}: <strong>{brojevi[x.key] || 0}</strong>
          </button>
        ))}
        <span style={{ ...mali, alignSelf: "center" }}>Prikazano: {prikaz.length}</span>
      </div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="erp-table">
          <thead>
            <tr>
              <th>Inv. br.</th><th>Naziv</th><th>Skupina</th>
              {stroj && <th>Proizvođač / tip</th>}
              <th>Nabava</th><th>Račun</th><th>Garancija</th><th>Zaduženo</th><th>Status</th>
              {stroj && <th>Rok pregleda</th>}
            </tr>
          </thead>
          <tbody>
            {prikaz.map((s) => {
              const p = s.podaci || {};
              const gar = stanjeGarancije(p.garancijaDo, danas);
              const rok = stanjeGarancije(p.rokPregleda, danas);
              return (
                <tr key={s.id} style={{ cursor: "pointer", opacity: s.status === "rashodovan" ? 0.6 : 1 }} onClick={() => setOtvorena(s)}>
                  <td className="f-mono" style={{ whiteSpace: "nowrap" }}>{s.inv}</td>
                  <td>{p.naziv}{p.napomena && <div style={mali}>{p.napomena.slice(0, 90)}{p.napomena.length > 90 ? "…" : ""}</div>}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{p.skupina}</td>
                  {stroj && <td>{[p.proizvodjac, p.tip].filter(Boolean).join(" · ")}{p.tvornickiBroj && <div style={mali} className="f-mono">tv. br. {p.tvornickiBroj}</div>}</td>}
                  <td style={{ whiteSpace: "nowrap" }}>{prikazDatuma(p.datumNabave)}{p.dobavljac && <div style={mali}>{p.dobavljac}</div>}</td>
                  <td style={{ fontSize: 12.5 }}>{p.dokument}</td>
                  <td style={{ whiteSpace: "nowrap", color: gar?.istekla ? "var(--ink-faint)" : undefined }}>{prikazDatuma(p.garancijaDo)}{gar && <div style={mali}>{gar.istekla ? "istekla" : "vrijedi"}</div>}</td>
                  <td>{opisZaduzenja(p, zaposlenici)}</td>
                  <td><StatusOznaka status={s.status} /></td>
                  {stroj && <td style={{ whiteSpace: "nowrap", color: rok && rok.dana < 30 ? "var(--rust)" : undefined }}>{prikazDatuma(p.rokPregleda)}{p.vrstaPregleda && <div style={mali}>{p.vrstaPregleda}</div>}</td>}
                </tr>
              );
            })}
            {prikaz.length === 0 && <tr><td colSpan={stroj ? 10 : 8} style={{ ...mali, textAlign: "center", padding: 20 }}>Nema stavki za odabrani filtar.</td></tr>}
          </tbody>
        </table>
      </div>
      {otvorena && <UrediStavku stavka={otvorena} vrsta={vrsta} api={api} showToast={showToast} zaposlenici={zaposlenici} mjesta={mjesta} skupine={popisSkupina(podaci.stavke)} mozeMijenjati={mozeMijenjati} mozeOstaluVrstu={mozeOstaluVrstu} onSpremljeno={nakonSpremanja} onClose={() => setOtvorena(null)} />}
    </div>
  );
}
