// Strojevi i alat → kartice Strojevi i Alati: registar s inventarnim brojem, statusom, zaduženjem (radnik i/ili mjesto) i poviješću promjena;
// kartica Održavanje: zahvati (kiosk i ERP), sati po stroju i po radniku, vanjski servis s troškom, storno.
// Podaci i pravila su na poslužitelju (backend/oprema.js); ovdje je samo prikaz, uređivanje i izvoz u Excel. Logika prikaza: strojeviAlat.js.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { mozeSeZaduziti, STATUSI, NAZIV_STATUSA, BOJA_STATUSA, filtriraj, poStatusu, stanjeGarancije, prikazDatuma, opisZaduzenja, imeRadnika, retciZaExcel, skupine as popisSkupina, mjestaIzStavki, usporediInv,
  VRSTE_DOKUMENATA, NAJVISE_DOKUMENT, stanjeDokumentaZ, VRSTE_SERVISA, NAZIV_VRSTE_SERVISA, NAZIV_STANJA_NAKON, STANJA_NAKON_ERP, fmtSati, fmtEur, zbrojServisa, filtrirajServise, retciServisaZaExcel } from "./strojeviAlat.js";
import { preuzmiDatoteku } from "./pdfNabave";

const danasHr = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zagreb" });
const datVr = (d) => (d ? new Date(d).toLocaleString("hr-HR", { dateStyle: "short", timeStyle: "short" }) : "");
const mali = { fontSize: 11.5, color: "var(--ink-faint)" };

function Prozor({ naslov, onClose, children, podnozje, sirina = 860 }) {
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

export function StatusOznaka({ status }) {
  return <span className="badge" style={{ background: BOJA_STATUSA[status] || "var(--ink-faint)", color: "#fff", whiteSpace: "nowrap" }}>{NAZIV_STATUSA[status] || status}</span>;
}

const Polje = ({ naziv, children, siroko }) => (
  <div style={{ gridColumn: siroko ? "1 / -1" : undefined }}>
    <label className="label">{naziv}</label>
    {children}
  </div>
);

// Mapa stavke na Z: i dokumenti (garancija, računi, zapisnici): učitavaju se u ERP, a most ih prepisuje u mapu stavke
// (Z:\ECON_TRAJNO\Econ_Alat\Inventar\<inv> <naziv>); do tada su sačuvani u ERP-u. Brisanje u ERP-u ne briše datoteku na Z:.
function DokumentiStavke({ stavka, api, apiDatoteka, MapaGumbi, showToast, mozeMijenjati }) {
  const [podaci, setPodaci] = useState(null); // { prilozi, mapaZ, mapaGreska }
  const [vrstaDok, setVrstaDok] = useState("");
  const [datoteka, setDatoteka] = useState(null);
  const [radi, setRadi] = useState(false);
  const [brisem, setBrisem] = useState(null);
  const ulaz = useRef(null);
  const put = `/api/oprema/${encodeURIComponent(stavka.id)}`;
  useEffect(() => { api("GET", `${put}/prilozi`).then(setPodaci).catch(() => setPodaci({ prilozi: [], mapaZ: "", mapaGreska: "", nedostupno: true })); }, [stavka.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const posalji = async () => {
    if (!vrstaDok || !datoteka) return;
    if (datoteka.size > NAJVISE_DOKUMENT) { showToast("Datoteka je prevelika (najviše 15 MB)."); return; }
    setRadi(true);
    try {
      const j = await (await apiDatoteka("PUT", `${put}/prilog?vrsta=${vrstaDok}&naziv=${encodeURIComponent(datoteka.name)}`, datoteka)).json();
      setPodaci((p) => ({ ...p, prilozi: j.prilozi || [] }));
      setDatoteka(null); setVrstaDok("");
      if (ulaz.current) ulaz.current.value = "";
      showToast("Dokument je učitan — most ga sprema u mapu stavke na Z:.");
    } catch (e) { showToast(e.message); } finally { setRadi(false); }
  };
  // Prozor se otvara odmah (na klik), inače ga preglednik nakon dugog preuzimanja blokira; ako nema prozora, datoteka se preuzme.
  const otvoriDok = async (p) => {
    const prozor = window.open("", "_blank");
    try {
      const blob = await (await apiDatoteka("GET", `${put}/prilog/${encodeURIComponent(p.id)}`)).blob();
      const url = URL.createObjectURL(blob);
      if (prozor && !prozor.closed) prozor.location.href = url;
      else preuzmiDatoteku(blob, p.naziv);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { if (prozor) prozor.close(); showToast(e.message); }
  };
  const radnja = async (metoda, p, poruka) => {
    try { const r = await api(metoda, `${put}/prilog/${encodeURIComponent(p.id)}${metoda === "POST" ? "/ponovi" : ""}`, metoda === "POST" ? {} : undefined); setPodaci((x) => ({ ...x, prilozi: r.prilozi || [] })); showToast(poruka); } catch (e) { showToast(e.message); }
    setBrisem(null);
  };
  if (!podaci || podaci.nedostupno) return null;
  const stroj = stavka.vrsta === "stroj";
  return (
    <>
      <h4 style={{ margin: "18px 0 8px" }}>Mapa i dokumenti</h4>
      <div style={{ fontSize: 12.5, marginBottom: 8 }}>
        {podaci.mapaZ
          ? <span>Mapa na Z: <span className="f-mono" style={mali}>{podaci.mapaZ}</span>{MapaGumbi && <MapaGumbi putanja={podaci.mapaZ} />}</span>
          : <span style={mali}>{stroj ? "Mapu stroja na Z: (ECON_TRAJNO\\Econ_Alat\\Inventar) stvara most na serveru." : "Mapa alata na Z: stvara se kod prvog dokumenta."}</span>}
        {podaci.mapaGreska && !podaci.mapaZ && <div style={{ ...mali, color: "var(--rust)" }}>Mapa još nije stvorena: {podaci.mapaGreska}</div>}
      </div>
      {podaci.prilozi.length > 0 && (
        <div style={{ border: "1px solid var(--line)", borderRadius: 4, marginBottom: 8 }}>
          {podaci.prilozi.map((p) => {
            const st = stanjeDokumentaZ(p, !!podaci.mapaZ);
            return (
              <div key={p.id} style={{ padding: "6px 10px", borderBottom: "1px solid var(--line)", fontSize: 12.5, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-sm btn-ghost" style={{ padding: "2px 6px" }} onClick={() => otvoriDok(p)} title="Otvori dokument">{p.naziv}</button>
                <span style={{ ...mali, color: st.boja, flex: 1 }} title={p.zPutanja || undefined}>{st.tekst}</span>
                <span style={{ ...mali, whiteSpace: "nowrap" }}>{datVr(p.dodano)} · {p.dodao}</span>
                {mozeMijenjati && p.zStatus === "greska" && <button type="button" className="btn btn-sm btn-ghost" onClick={() => radnja("POST", p, "Dokument je ponovno u redu za Z:.")}>Ponovi</button>}
                {mozeMijenjati && (brisem === p.id
                  ? <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><span style={mali}>{p.zStatus === "spremljeno" ? "Obrisati iz ERP-a (na Z: ostaje)?" : "Obrisati?"}</span><button type="button" className="btn btn-sm btn-primary" onClick={() => radnja("DELETE", p, "Dokument je obrisan iz ERP-a.")}>Da</button><button type="button" className="btn btn-sm btn-ghost" onClick={() => setBrisem(null)}>Ne</button></span>
                  : <button type="button" className="btn btn-sm btn-ghost" onClick={() => setBrisem(p.id)}>Obriši</button>)}
              </div>
            );
          })}
        </div>
      )}
      {mozeMijenjati && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <select className="select" style={{ maxWidth: 190 }} value={vrstaDok} onChange={(e) => setVrstaDok(e.target.value)}>
            <option value="">— vrsta dokumenta —</option>{VRSTE_DOKUMENATA.map((v) => <option key={v.key} value={v.key}>{v.naziv}</option>)}
          </select>
          <input ref={ulaz} type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setDatoteka(e.target.files?.[0] || null)} style={{ fontSize: 12.5 }} />
          <button type="button" className="btn btn-sm btn-primary" disabled={!vrstaDok || !datoteka || radi} onClick={posalji}>{radi ? "Učitavam…" : "Učitaj"}</button>
          <span style={mali}>PDF, JPG ili PNG do 15 MB</span>
        </div>
      )}
    </>
  );
}

// Prozor za novu ili postojeću stavku: podaci, status (s napomenom o promjeni), zaduženje i povijest.
function UrediStavku({ stavka, vrsta, api, apiDatoteka, MapaGumbi, showToast, zaposlenici, mjesta, skupine, mozeMijenjati, mozeDokumente, mozeOstaluVrstu, onSpremljeno, onClose }) {
  const nova = !stavka.id;
  const [s, setS] = useState(() => ({ ...stavka, podaci: { ...(stavka.podaci || {}) } }));
  const [napomenaPromjene, setNapomenaPromjene] = useState("");
  const [povijest, setPovijest] = useState(null);
  const [servisi, setServisi] = useState(null); // null = učitava se ili nema pristupa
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
    api("GET", `/api/oprema/${encodeURIComponent(stavka.id)}/servisi`).then((r) => setServisi(r.servisi || [])).catch(() => setServisi(null));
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

      {!nova && apiDatoteka && <DokumentiStavke stavka={stavka} api={api} apiDatoteka={apiDatoteka} MapaGumbi={MapaGumbi} showToast={showToast} mozeMijenjati={mozeDokumente} />}

      {!nova && servisi && servisi.length > 0 && (() => {
        const zb = zbrojServisa(servisi);
        return (
          <>
            <h4 style={{ margin: "18px 0 8px" }}>Održavanje <span style={{ ...mali, fontWeight: 400 }}>— {zb.broj} zahvata · {fmtSati(zb.sati)} h{zb.trosak ? ` · ${fmtEur(zb.trosak)}` : ""}</span></h4>
            <div style={{ maxHeight: 200, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 4 }}>
              {servisi.map((x) => (
                <div key={x.id} style={{ padding: "6px 10px", borderBottom: "1px solid var(--line)", fontSize: 12.5, display: "flex", gap: 10, textDecoration: x.storno ? "line-through" : undefined, opacity: x.storno ? 0.55 : 1 }}>
                  <span className="f-mono" style={{ ...mali, whiteSpace: "nowrap" }}>{prikazDatuma(x.datum)}</span>
                  <span style={{ flex: 1 }}>{NAZIV_VRSTE_SERVISA[x.vrsta] || x.vrsta}{x.sati > 0 ? ` ${fmtSati(x.sati)} h` : ""} — {x.vrsta === "vanjski" ? x.dobavljac : x.zaposlenik}{x.dijelovi ? `; dijelovi: ${x.dijeloviOpis}` : ""}{x.opis ? `; ${x.opis}` : ""}{x.trosak != null ? `; ${fmtEur(x.trosak)}` : ""}</span>
                  <span style={{ ...mali, whiteSpace: "nowrap" }}>{x.izvor === "kiosk" ? "kiosk" : "ERP"}</span>
                </div>
              ))}
            </div>
          </>
        );
      })()}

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
export function OpremaTab({ vrsta, api, apiDatoteka, MapaGumbi, showToast, zaposlenici }) {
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
      {otvorena && <UrediStavku stavka={otvorena} vrsta={vrsta} api={api} apiDatoteka={apiDatoteka} MapaGumbi={MapaGumbi} showToast={showToast} zaposlenici={zaposlenici} mjesta={mjesta} skupine={popisSkupina(podaci.stavke)} mozeMijenjati={mozeMijenjati} mozeDokumente={mozeMijenjati || !!podaci?.prava?.odrzavanje?.izmjene} mozeOstaluVrstu={mozeOstaluVrstu} onSpremljeno={nakonSpremanja} onClose={() => setOtvorena(null)} />}
    </div>
  );
}

// Prozor za upis zahvata iz ERP-a (popravak / održavanje s radnikom ili vanjski servis sa serviserom, troškom i računom).
function UpisZahvata({ api, showToast, zaposlenici, onSpremljeno, onClose }) {
  const [stavke, setStavke] = useState(null);
  const [inv, setInv] = useState("");
  const [z, setZ] = useState({ vrsta: "popravak", datum: danasHr(), zaposlenikId: "", dobavljac: "", sati: "", dijelovi: false, dijeloviOpis: "", opis: "", trosak: "", racun: "", stanjeNakon: "" });
  const [sprema, setSprema] = useState(false);
  useEffect(() => { api("GET", "/api/oprema/izbor").then((r) => setStavke((r.stavke || []).sort((a, b) => usporediInv(a.inv, b.inv)))).catch((e) => { showToast(e.message); setStavke([]); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const kljuc = (v) => String(v || "").trim().toUpperCase().replace(/\s+/g, " ");
  const stavka = (stavke || []).find((s) => kljuc(s.inv) === kljuc(inv.split(" — ")[0]));
  const vanjski = z.vrsta === "vanjski";
  const radnici = useMemo(() => (zaposlenici || []).filter((x) => mozeSeZaduziti(x, danasHr())).sort((a, b) => `${a.prezime} ${a.ime}`.localeCompare(`${b.prezime} ${b.ime}`, "hr")), [zaposlenici]);
  const postavi = (k, v) => setZ((x) => ({ ...x, [k]: v }));
  const spremi = async () => {
    if (!stavka) { showToast("Odaberite stroj ili alat (inventarni broj)."); return; }
    setSprema(true);
    try {
      // polja vanjskog servisa (serviser, trošak, račun) šalju se samo uz vanjski servis, inače samo radnik
      await api("POST", "/api/oprema/servisi", { ...z, opremaId: stavka.id, zaposlenikId: vanjski ? "" : z.zaposlenikId, dobavljac: vanjski ? z.dobavljac : "", trosak: vanjski ? z.trosak : "", racun: vanjski ? z.racun : "" });
      showToast(`Zahvat upisan: ${stavka.inv} ${stavka.naziv || ""}`);
      onSpremljeno();
    } catch (e) { showToast(e.message); } finally { setSprema(false); }
  };
  return (
    <Prozor naslov="Upiši zahvat" onClose={onClose} sirina={720}
      podnozje={<><button className="btn btn-ghost" onClick={onClose}>Odustani</button><button className="btn btn-primary" disabled={sprema || !stavka} onClick={spremi}>{sprema ? "Spremam…" : "Spremi"}</button></>}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: "10px 14px" }}>
        <Polje naziv="Stroj ili alat (inv. broj)" siroko>
          <input className="input" list="zahvat-stavke" value={inv} placeholder={stavke === null ? "Učitavam…" : "upišite inventarni broj ili naziv"} onChange={(e) => setInv(e.target.value)} />
          <datalist id="zahvat-stavke">{(stavke || []).map((s) => <option key={s.id} value={`${s.inv} — ${s.naziv || ""}`} />)}</datalist>
          {inv && <div style={{ ...mali, color: stavka ? "var(--ink-faint)" : "var(--rust)" }}>{stavka ? <>{stavka.naziv} · <StatusOznaka status={stavka.status} /></> : "Nema stavke s tim inventarnim brojem."}</div>}
        </Polje>
        <Polje naziv="Zahvat">
          <select className="select" value={z.vrsta} onChange={(e) => postavi("vrsta", e.target.value)}>{VRSTE_SERVISA.map((v) => <option key={v.key} value={v.key}>{v.naziv}</option>)}</select>
        </Polje>
        <Polje naziv="Datum"><input type="date" className="input" max={danasHr()} value={z.datum} onChange={(e) => postavi("datum", e.target.value)} /></Polje>
        {vanjski
          ? <Polje naziv="Serviser (tvrtka)"><input className="input" value={z.dobavljac} maxLength={120} onChange={(e) => postavi("dobavljac", e.target.value)} /></Polje>
          : <Polje naziv="Radnik"><select className="select" value={z.zaposlenikId} onChange={(e) => postavi("zaposlenikId", e.target.value)}><option value="">— odaberite —</option>{radnici.map((x) => <option key={x.id} value={x.id}>{x.prezime} {x.ime}</option>)}</select></Polje>}
        <Polje naziv={vanjski ? "Naših sati (ako ih je bilo)" : "Utrošeno sati"}><input className="input" inputMode="decimal" placeholder="npr. 1,5" value={z.sati} onChange={(e) => postavi("sati", e.target.value)} /></Polje>
        {vanjski && <Polje naziv="Trošak (€, bez PDV-a)"><input className="input" inputMode="decimal" value={z.trosak} onChange={(e) => postavi("trosak", e.target.value)} /></Polje>}
        {vanjski && <Polje naziv="Račun servisera"><input className="input" value={z.racun} maxLength={60} onChange={(e) => postavi("racun", e.target.value)} /></Polje>}
        <Polje naziv="Ugrađeni dijelovi">
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}><input type="checkbox" checked={z.dijelovi} onChange={(e) => postavi("dijelovi", e.target.checked)} /> da</label>
        </Polje>
        {z.dijelovi && <Polje naziv="Koji dijelovi"><input className="input" value={z.dijeloviOpis} maxLength={300} onChange={(e) => postavi("dijeloviOpis", e.target.value)} /></Polje>}
        <Polje naziv="Opis" siroko><input className="input" value={z.opis} maxLength={300} onChange={(e) => postavi("opis", e.target.value)} /></Polje>
        <Polje naziv="Stanje nakon zahvata (mijenja status)">
          <select className="select" value={z.stanjeNakon} onChange={(e) => postavi("stanjeNakon", e.target.value)}>{STANJA_NAKON_ERP.map((s) => <option key={s.key} value={s.key}>{s.naziv}</option>)}</select>
        </Polje>
      </div>
    </Prozor>
  );
}

const GODINA = () => Number(danasHr().slice(0, 4));
const MJESECI = ["siječanj", "veljača", "ožujak", "travanj", "svibanj", "lipanj", "srpanj", "kolovoz", "rujan", "listopad", "studeni", "prosinac"];

// Kartica Održavanje: zahvati u odabranoj godini / mjesecu, zbroj sati (po stroju i po radniku) i trošak vanjskog servisa.
export function OdrzavanjeTab({ api, showToast, zaposlenici }) {
  const [godina, setGodina] = useState(GODINA());
  const [mjesec, setMjesec] = useState(""); // "" = cijela godina, inače 1–12
  const [podaci, setPodaci] = useState(null); // { servisi, prava }
  const [greska, setGreska] = useState("");
  const [filtar, setFiltar] = useState({ trazi: "", vrsta: "", opremaVrsta: "" });
  const [upis, setUpis] = useState(false);
  const [storno, setStorno] = useState(null);
  const razdoblje = () => {
    if (!mjesec) return [`${godina}-01-01`, `${godina}-12-31`];
    const m = String(mjesec).padStart(2, "0");
    return [`${godina}-${m}-01`, `${godina}-${m}-${String(new Date(Date.UTC(godina, Number(mjesec), 0)).getUTCDate()).padStart(2, "0")}`];
  };
  const ucitaj = () => { const [od, do_] = razdoblje(); return api("GET", `/api/oprema/servisi?od=${od}&do=${do_}`).then((r) => { setPodaci(r); setGreska(""); }).catch((e) => setGreska(e.message)); };
  useEffect(() => { ucitaj(); }, [godina, mjesec]); // eslint-disable-line react-hooks/exhaustive-deps
  const prikaz = useMemo(() => filtrirajServise(podaci?.servisi, filtar), [podaci, filtar]);
  const zb = useMemo(() => zbrojServisa(prikaz), [prikaz]);
  const mozeMijenjati = !!podaci?.prava?.odrzavanje?.izmjene;
  const izvoz = async () => {
    try {
      const XLSX = await import("xlsx");
      const ws = XLSX.utils.aoa_to_sheet(retciServisaZaExcel(prikaz));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Održavanje");
      preuzmiDatoteku(new Blob([XLSX.write(wb, { type: "array", bookType: "xlsx" })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `Održavanje ${godina}${mjesec ? `-${String(mjesec).padStart(2, "0")}` : ""}.xlsx`);
    } catch (e) { console.error(e); showToast("Greška pri izradi Excela."); }
  };
  const stornirajZahvat = async () => {
    try { await api("POST", `/api/oprema/servisi/${encodeURIComponent(storno.id)}/storno`, {}); showToast("Zahvat je storniran."); setStorno(null); ucitaj(); } catch (e) { showToast(e.message); }
  };
  const godine = Array.from({ length: Math.max(1, GODINA() - 2025) }, (_, i) => 2026 + i);
  if (!godine.includes(godina)) godine.push(godina);

  return (
    <div>
      {greska && <div className="card" style={{ padding: 10, marginBottom: 10, color: "var(--rust)", display: "flex", gap: 10, alignItems: "center" }}>{greska}<button className="btn btn-sm btn-ghost" onClick={ucitaj}>Pokušaj ponovno</button></div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <select className="select" style={{ maxWidth: 110 }} value={godina} onChange={(e) => setGodina(Number(e.target.value))}>{godine.map((g) => <option key={g} value={g}>{g}.</option>)}</select>
        <select className="select" style={{ maxWidth: 160 }} value={mjesec} onChange={(e) => setMjesec(e.target.value)}>
          <option value="">Cijela godina</option>{MJESECI.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <input className="input" style={{ maxWidth: 240 }} placeholder="Traži (broj, naziv, radnik, opis…)" value={filtar.trazi} onChange={(e) => setFiltar({ ...filtar, trazi: e.target.value })} />
        <select className="select" style={{ maxWidth: 190 }} value={filtar.vrsta} onChange={(e) => setFiltar({ ...filtar, vrsta: e.target.value })}>
          <option value="">Svi zahvati</option>{VRSTE_SERVISA.map((v) => <option key={v.key} value={v.key}>{v.naziv}</option>)}
        </select>
        <select className="select" style={{ maxWidth: 150 }} value={filtar.opremaVrsta} onChange={(e) => setFiltar({ ...filtar, opremaVrsta: e.target.value })}>
          <option value="">Strojevi i alati</option><option value="stroj">Samo strojevi</option><option value="alat">Samo alati</option>
        </select>
        <span style={{ flex: 1 }} />
        <button className="btn btn-sm btn-ghost" onClick={izvoz} disabled={!prikaz.length}>Izvoz u Excel</button>
        {mozeMijenjati && <button className="btn btn-sm btn-primary" onClick={() => setUpis(true)}>+ Upiši zahvat</button>}
      </div>
      {!podaci ? <div style={mali}>Učitavam…</div> : (
        <>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
            {[["Zahvata", zb.broj], ["Utrošeno sati", `${fmtSati(zb.sati)} h`], ["Trošak vanjskog servisa", fmtEur(zb.trosak)]].map(([n, v]) => (
              <div key={n} className="card" style={{ padding: "10px 14px", minWidth: 160 }}><div style={mali}>{n}</div><div style={{ fontSize: 20, fontWeight: 700 }}>{v}</div></div>
            ))}
          </div>
          {zb.broj > 0 && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 12, marginBottom: 12 }}>
              <div className="card" style={{ padding: 0, overflowX: "auto" }}>
                <div style={{ padding: "8px 12px", fontWeight: 600, fontSize: 13 }}>Po stroju / alatu</div>
                <table className="erp-table"><thead><tr><th>Inv. br.</th><th>Naziv</th><th style={{ textAlign: "right" }}>Zahvata</th><th style={{ textAlign: "right" }}>Sati</th><th style={{ textAlign: "right" }}>Trošak</th></tr></thead>
                  <tbody>{zb.poStavci.slice(0, 10).map((x) => <tr key={x.opremaId}><td className="f-mono">{x.inv}</td><td>{x.naziv}</td><td style={{ textAlign: "right" }}>{x.broj}</td><td style={{ textAlign: "right" }}>{fmtSati(x.sati)}</td><td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{x.trosak ? fmtEur(x.trosak) : ""}</td></tr>)}</tbody>
                </table>
                {zb.poStavci.length > 10 && <div style={{ ...mali, padding: "6px 12px" }}>+ još {zb.poStavci.length - 10} (vidi popis ispod)</div>}
              </div>
              <div className="card" style={{ padding: 0 }}>
                <div style={{ padding: "8px 12px", fontWeight: 600, fontSize: 13 }}>Po radniku</div>
                <table className="erp-table"><thead><tr><th>Radnik</th><th style={{ textAlign: "right" }}>Zahvata</th><th style={{ textAlign: "right" }}>Sati</th></tr></thead>
                  <tbody>{zb.poRadniku.map((x) => <tr key={x.kljuc}><td>{x.ime}</td><td style={{ textAlign: "right" }}>{x.broj}</td><td style={{ textAlign: "right" }}>{fmtSati(x.sati)}</td></tr>)}
                    {zb.poRadniku.length === 0 && <tr><td colSpan={3} style={mali}>Samo vanjski servis.</td></tr>}</tbody>
                </table>
              </div>
            </div>
          )}
          <div className="card" style={{ padding: 0, overflowX: "auto" }}>
            <table className="erp-table">
              <thead><tr><th>Datum</th><th>Inv. br.</th><th>Naziv</th><th>Zahvat</th><th>Radnik / serviser</th><th style={{ textAlign: "right" }}>Sati</th><th>Dijelovi</th><th>Opis</th><th>Stanje nakon</th><th style={{ textAlign: "right" }}>Trošak</th><th>Upisano</th>{mozeMijenjati && <th />}</tr></thead>
              <tbody>
                {prikaz.map((x) => (
                  <tr key={x.id} style={{ opacity: x.storno ? 0.5 : 1, textDecoration: x.storno ? "line-through" : undefined }}>
                    <td style={{ whiteSpace: "nowrap" }}>{prikazDatuma(x.datum)}</td>
                    <td className="f-mono">{x.inv}</td>
                    <td>{x.naziv}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{NAZIV_VRSTE_SERVISA[x.vrsta] || x.vrsta}</td>
                    <td>{x.vrsta === "vanjski" ? x.dobavljac : x.zaposlenik}</td>
                    <td style={{ textAlign: "right" }}>{x.sati > 0 ? fmtSati(x.sati) : ""}</td>
                    <td style={{ fontSize: 12.5 }}>{x.dijelovi ? x.dijeloviOpis : ""}</td>
                    <td style={{ fontSize: 12.5 }}>{x.opis}{x.racun && <div style={mali}>račun {x.racun}</div>}</td>
                    <td style={{ fontSize: 12.5 }}>{NAZIV_STANJA_NAKON[x.stanjeNakon] || ""}</td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{x.trosak != null ? fmtEur(x.trosak) : ""}</td>
                    <td style={{ ...mali, whiteSpace: "nowrap" }}>{x.izvor === "kiosk" ? "kiosk" : `ERP${x.korisnik ? ` · ${x.korisnik}` : ""}`}{x.storno && " · storno"}</td>
                    {mozeMijenjati && <td>{!x.storno && <button className="btn btn-sm btn-ghost" onClick={() => setStorno(x)}>Storno</button>}</td>}
                  </tr>
                ))}
                {prikaz.length === 0 && <tr><td colSpan={mozeMijenjati ? 12 : 11} style={{ ...mali, textAlign: "center", padding: 20 }}>Nema upisanih zahvata u odabranom razdoblju.</td></tr>}
              </tbody>
            </table>
          </div>
          <div style={{ ...mali, marginTop: 8 }}>Zahvate upisuju radnici održavanja na kiosku potrošnog materijala (gumb Održavanje, kartica radnika) ili se upisuju ovdje. Storno ne vraća status stroja — po potrebi ga promijenite na kartici Strojevi / Alati.</div>
        </>
      )}
      {upis && <UpisZahvata api={api} showToast={showToast} zaposlenici={zaposlenici} onSpremljeno={() => { setUpis(false); ucitaj(); }} onClose={() => setUpis(false)} />}
      {storno && (
        <Prozor naslov="Stornirati zahvat?" onClose={() => setStorno(null)} sirina={520}
          podnozje={<><button className="btn btn-ghost" onClick={() => setStorno(null)}>Odustani</button><button className="btn btn-primary" onClick={stornirajZahvat}>Storniraj</button></>}>
          <div style={{ fontSize: 13.5 }}>{prikazDatuma(storno.datum)} · {storno.inv} {storno.naziv} · {NAZIV_VRSTE_SERVISA[storno.vrsta]}{storno.sati > 0 ? ` ${fmtSati(storno.sati)} h` : ""} — {storno.vrsta === "vanjski" ? storno.dobavljac : storno.zaposlenik}</div>
          <div style={{ ...mali, marginTop: 8 }}>Zahvat ostaje u popisu prekrižen i više se ne broji u sate i trošak. Status stroja se ne vraća.</div>
        </Prozor>
      )}
    </div>
  );
}
