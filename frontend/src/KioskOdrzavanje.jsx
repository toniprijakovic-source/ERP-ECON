// Kiosk (tablet za potrošni materijal) → "Održavanje": ovlašteni radnik je prislonio karticu i upisuje zahvat na stroju ili alatu:
// inventarni broj (velika tipkovnica na zaslonu) → potvrda naziva → vrsta zahvata, utrošeni sati (+/− 0,5 h), ugrađeni dijelovi, stanje nakon zahvata.
// Svaki dodir produljuje vrijeme neaktivnosti (onAktivnost); poslužitelj: /api/kiosk/odrzavanje/* (backend/oprema.js).
import React, { useState } from "react";
import { NAZIV_STATUSA } from "./strojeviAlat.js";

export const VRSTE_ZAHVATA = [
  { key: "popravak", naziv: "Popravak" },
  { key: "odrzavanje", naziv: "Redovno održavanje" },
];
export const STANJA_NAKON = [
  { key: "ispravan", naziv: "Ispravan", boja: "var(--success)" },
  { key: "interni_servis", naziv: "Još u popravku", boja: "#2b6cb0" },
  { key: "treba_vanjski", naziv: "Treba vanjski servis", boja: "#c05621" }, // stavka ostaje "Prijavljen kvar"; u servis je šalje skladištar
];
const TIPKE = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "G", "0", "⌫"];
const SLOVA = ["F", "B", "-"];

export function KioskOdrzavanje({ ime, prezime, onTrazi, onPotvrdi, onOdustani, onAktivnost, saljem, greska }) {
  const [inv, setInv] = useState("");
  const [stavka, setStavka] = useState(null); // { id, inv, naziv, vrsta, status }
  const [trazim, setTrazim] = useState(false);
  const [greskaBroja, setGreskaBroja] = useState("");
  const [vrsta, setVrsta] = useState("popravak");
  const [sati, setSati] = useState(1);
  const [dijelovi, setDijelovi] = useState(null); // true / false
  const [dijeloviOpis, setDijeloviOpis] = useState("");
  const [opis, setOpis] = useState("");
  const [stanje, setStanje] = useState("ispravan");
  const gumb = { minWidth: 76, height: 76, fontSize: 34, fontWeight: 700, borderRadius: 10, border: "1px solid var(--line)", background: "var(--surface)", color: "var(--ink)", cursor: "pointer", lineHeight: 1 };
  const odabran = (da) => (da ? { background: "var(--accent)", color: "var(--accent-ink)", border: "none" } : {});
  const tipka = (t) => {
    onAktivnost();
    setGreskaBroja("");
    if (t === "⌫") setInv((x) => x.slice(0, -1));
    else setInv((x) => (x.length < 12 ? x + t : x));
  };
  const trazi = async () => {
    if (!inv || trazim) return;
    onAktivnost();
    setTrazim(true);
    setGreskaBroja("");
    try {
      const s = await onTrazi(inv);
      setStavka(s);
      setStanje("ispravan");
    } catch (e) { setGreskaBroja(e.message || "Nije pronađeno."); } finally { setTrazim(false); }
  };
  const mozePotvrditi = stavka && sati > 0 && dijelovi !== null && (!dijelovi || dijeloviOpis.trim());
  const naslov = (
    <div style={{ textAlign: "center", color: "var(--sidebar-ink)" }}>
      <div style={{ fontSize: 22, opacity: 0.8 }}>Održavanje</div>
      <div style={{ fontSize: 34, fontWeight: 700 }}>{ime} {prezime}</div>
    </div>
  );
  const okvir = { width: "min(980px, 100%)", display: "flex", flexDirection: "column", gap: 14 };
  const kartica = { background: "var(--surface)", color: "var(--ink)", borderRadius: 12, padding: 20, display: "flex", flexDirection: "column", gap: 14 };
  const naziv = { fontSize: 24, fontWeight: 600 };

  if (!stavka) {
    return (
      <div style={okvir}>
        {naslov}
        <div style={{ ...kartica, alignItems: "center" }}>
          <div style={naziv}>Upiši inventarni broj stroja ili alata</div>
          <div className="f-mono" style={{ fontSize: 56, fontWeight: 700, minHeight: 70, letterSpacing: 4, borderBottom: "3px solid var(--line)", minWidth: 260, textAlign: "center" }}>{inv || " "}</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 96px)", gap: 10 }}>
            {TIPKE.map((t) => <button key={t} type="button" style={{ ...gumb, width: 96 }} onClick={() => tipka(t)} aria-label={t === "⌫" ? "Obriši znak" : t}>{t}</button>)}
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            {SLOVA.map((t) => <button key={t} type="button" style={{ ...gumb, width: 96, fontSize: 28 }} onClick={() => tipka(t)}>{t}</button>)}
          </div>
          {greskaBroja && <div style={{ fontSize: 24, color: "var(--danger)", textAlign: "center" }}>{greskaBroja}</div>}
        </div>
        <div style={{ display: "flex", gap: 14, justifyContent: "center" }}>
          <button type="button" onClick={onOdustani} style={{ ...gumb, padding: "0 40px", fontSize: 28 }}>Odustani</button>
          <button type="button" disabled={!inv || trazim} onClick={trazi} style={{ ...gumb, padding: "0 56px", fontSize: 30, background: inv ? "var(--success)" : "#9AA3A9", color: "#fff", border: "none" }}>{trazim ? "Tražim…" : "Dalje"}</button>
        </div>
      </div>
    );
  }

  return (
    <div style={okvir}>
      {naslov}
      <div style={kartica}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div>
            <div className="f-mono" style={{ fontSize: 22, color: "var(--ink-soft)" }}>Inv. br. {stavka.inv}</div>
            <div style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.15 }}>{stavka.naziv}</div>
            <div style={{ fontSize: 20, color: "var(--ink-soft)" }}>Sada: {NAZIV_STATUSA[stavka.status] || stavka.status}</div>
          </div>
          <button type="button" style={{ ...gumb, fontSize: 22, padding: "0 20px", height: 60 }} onClick={() => { onAktivnost(); setStavka(null); setInv(""); }}>Drugi broj</button>
        </div>

        <div style={naziv}>Što je rađeno?</div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {VRSTE_ZAHVATA.map((v) => <button key={v.key} type="button" style={{ ...gumb, fontSize: 26, padding: "0 26px", ...odabran(vrsta === v.key) }} onClick={() => { onAktivnost(); setVrsta(v.key); }}>{v.naziv}</button>)}
        </div>

        <div style={naziv}>Utrošeno sati</div>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <button type="button" aria-label="Manje sati" style={{ ...gumb, width: 96 }} onClick={() => { onAktivnost(); setSati((s) => Math.max(0.5, s - 0.5)); }}>−</button>
          <div style={{ fontSize: 52, fontWeight: 700, minWidth: 150, textAlign: "center" }}>{sati.toLocaleString("hr-HR", { minimumFractionDigits: 1 })} h</div>
          <button type="button" aria-label="Više sati" style={{ ...gumb, width: 96, ...odabran(true) }} onClick={() => { onAktivnost(); setSati((s) => Math.min(24, s + 0.5)); }}>+</button>
        </div>

        <div style={naziv}>Jesu li ugrađeni dodatni dijelovi?</div>
        <div style={{ display: "flex", gap: 10 }}>
          <button type="button" style={{ ...gumb, padding: "0 40px", fontSize: 28, ...odabran(dijelovi === false) }} onClick={() => { onAktivnost(); setDijelovi(false); }}>NE</button>
          <button type="button" style={{ ...gumb, padding: "0 40px", fontSize: 28, ...odabran(dijelovi === true) }} onClick={() => { onAktivnost(); setDijelovi(true); }}>DA</button>
        </div>
        {dijelovi && (
          <input className="input" style={{ fontSize: 24, height: 60 }} placeholder="Koji dijelovi? (npr. četkice, prekidač)" value={dijeloviOpis} maxLength={300} onChange={(e) => { onAktivnost(); setDijeloviOpis(e.target.value); }} />
        )}
        <input className="input" style={{ fontSize: 22, height: 56 }} placeholder="Kratki opis (nije obavezno)" value={opis} maxLength={300} onChange={(e) => { onAktivnost(); setOpis(e.target.value); }} />

        <div style={naziv}>Stanje nakon zahvata</div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {STANJA_NAKON.map((s) => <button key={s.key} type="button" style={{ ...gumb, fontSize: 24, padding: "0 22px", ...(stanje === s.key ? { background: s.boja, color: "#fff", border: "none" } : {}) }} onClick={() => { onAktivnost(); setStanje(s.key); }}>{s.naziv}</button>)}
        </div>
      </div>
      {greska && <div style={{ background: "var(--danger-soft)", border: "1px solid var(--danger-line)", borderRadius: 8, padding: "14px 18px", fontSize: 24, color: "var(--danger)", textAlign: "center" }}>{greska}</div>}
      <div style={{ position: "sticky", bottom: 0, display: "flex", gap: 14, justifyContent: "center", padding: "10px 0", background: "var(--sidebar)" }}>
        <button type="button" onClick={onOdustani} disabled={saljem} style={{ ...gumb, padding: "0 40px", fontSize: 28 }}>Odustani</button>
        <button type="button" disabled={!mozePotvrditi || saljem} onClick={() => onPotvrdi({ opremaId: stavka.id, vrsta, sati, dijelovi, dijeloviOpis: dijelovi ? dijeloviOpis.trim() : "", opis: opis.trim(), stanjeNakon: stanje })}
          style={{ ...gumb, padding: "0 56px", fontSize: 30, background: mozePotvrditi ? "var(--success)" : "#9AA3A9", color: "#fff", border: "none", opacity: saljem ? 0.6 : 1 }}>
          {saljem ? "Spremam…" : mozePotvrditi ? "Potvrdi" : dijelovi === null ? "Odaberi DA / NE" : "Upiši dijelove"}
        </button>
      </div>
    </div>
  );
}
