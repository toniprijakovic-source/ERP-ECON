// Saswell oblak (API v2.0) — isti poslužitelj s kojim radi Saswellova aplikacija "Thermostat".
// Prijava je e-mail i lozinka iz te aplikacije.
//
// Napomena: Saswellov poslužitelj radi samo preko običnog HTTP-a (bez šifriranja). Tako radi i njihova
// aplikacija; ovaj program ne šalje ništa što ona već ne šalje.

import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { KOD, napraviUredjaj, naredbaProvedena, procitajStatus } from "./status.js";

export const ADRESA_OBLAKA = "http://api.saswell.com.cn";

// Vrijednosti aplikacije "Thermostat" (iste koristi pyscinan / hass-scinan-thermostat).
const TAJNA_APLIKACIJE = Buffer.from("RTE0OTkwQ0JGNUM3NDBEQjg1MzBBQTZCRTA0REQ5RjM=", "base64").toString();
const OSNOVNI_PARAMETRI = { app_key: "100027", company_id: "1038", imei: "357014732382494" };

const PORUKE_GRESAKA = {
  "1": "Račun je privremeno blokiran nakon 5 pogrešnih lozinki. Pričekaj pa pokušaj ponovno.",
  "10001": "Saswell je odbio potpis zahtjeva.",
  "10002": "Prijava je potrebna.",
  "10003": "Prijava je istekla.",
  "20001": "Taj uređaj nije na ovom računu.",
  "20007": "Pogrešna lozinka (lozinka iz aplikacije Thermostat).",
  "20014": "Na Saswellu ne postoji račun s tim e-mailom (koristi e-mail iz aplikacije Thermostat).",
};
const KODOVI_PRIJAVE = new Set(["1", "20007", "20014"]);
const KODOVI_TOKENA = new Set(["10002", "10003"]);

export class GreskaOblaka extends Error {
  constructor(poruka, { kod = null, prijava = false, veza = false } = {}) {
    super(poruka);
    this.name = "GreskaOblaka";
    this.kod = kod;
    this.prijava = prijava; // pogrešan e-mail/lozinka
    this.veza = veza; // mreža / poslužitelj ne odgovara
  }
}

export const md5 = (tekst) => crypto.createHash("md5").update(tekst).digest("hex");

/** MD5(tajna + k1v1k2v2... (ključevi po abecedi) + tajna), velikim slovima. */
export function potpisi(parametri, tajna = TAJNA_APLIKACIJE) {
  const niz = Object.keys(parametri).sort().map((k) => `${k}${parametri[k]}`).join("");
  return md5(tajna + niz + tajna).toUpperCase();
}

function vrijemeZahtjeva(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const spavaj = (ms) => new Promise((r) => setTimeout(r, ms));

export const sakrijEmail = (e) => String(e).replace(/^(.)[^@]*(@.*)$/, "$1***$2");

/** Kopija podataka bez tokena, lozinke, cijelog e-maila i javne IP adrese (za dijagnostiku). */
export function sakrijOsjetljivo(vrijednost, email) {
  return JSON.parse(
    JSON.stringify(vrijednost ?? null, (k, v) => {
      if (["token", "access_token", "password", "passwd"].includes(k)) return "***";
      if (k === "ip" && typeof v === "string") return v.replace(/\.\d+\.\d+$/, ".x.x");
      if (typeof v === "string" && email && v.toLowerCase() === String(email).toLowerCase()) return sakrijEmail(v);
      return v;
    }),
  );
}

/** Niska razina: prijava i pozivi API-ja. */
export class SaswellOblak {
  constructor({ email, lozinka, adresa = ADRESA_OBLAKA, timeoutMs = 20000, odgodaPonavljanjaMs = 3000 }) {
    if (!email || !lozinka) throw new GreskaOblaka("Za oblak trebaju e-mail i lozinka iz aplikacije Thermostat.", { prijava: true });
    this.email = email;
    this.lozinka = lozinka;
    this.adresa = adresa.replace(/\/+$/, "");
    this.timeoutMs = timeoutMs;
    this.odgodaPonavljanjaMs = odgodaPonavljanjaMs;
    this.token = null;
  }

  async prijava() {
    const podaci = await this._jednom("/v2.0/user/login", { account: this.email, password: md5(this.lozinka) });
    const token = podaci && podaci.access_token;
    if (!token) throw new GreskaOblaka("Saswell nije vratio prijavu (nema tokena).", { prijava: true });
    this.token = token;
    return token;
  }

  /** Poziv s ponovnom prijavom kad token istekne i jednim ponavljanjem kod greške mreže. */
  async zahtjev(putanja, parametri = {}) {
    if (!this.token) await this.prijava();
    try {
      return await this._jednom(putanja, parametri);
    } catch (e) {
      if (!(e instanceof GreskaOblaka)) throw e;
      if (KODOVI_TOKENA.has(e.kod)) {
        await this.prijava();
      } else if (e.veza) {
        await spavaj(this.odgodaPonavljanjaMs);
      } else {
        throw e;
      }
    }
    return this._jednom(putanja, parametri);
  }

  async _jednom(putanja, parametri) {
    const p = { ...parametri, ...OSNOVNI_PARAMETRI, timestamp: vrijemeZahtjeva() };
    if (this.token && putanja !== "/v2.0/user/login") p.token = this.token;
    p.sign = potpisi(p);
    const url = `${this.adresa}${putanja}?${new URLSearchParams(p)}`;
    let odgovor;
    let tijelo;
    try {
      odgovor = await fetch(url, { method: "POST", signal: AbortSignal.timeout(this.timeoutMs) });
      tijelo = await odgovor.text();
    } catch (e) {
      throw new GreskaOblaka(`Saswell oblak ne odgovara (${e.cause?.code || e.name}).`, { veza: true });
    }
    if (!odgovor.ok) throw new GreskaOblaka(`Saswell oblak je vratio HTTP ${odgovor.status}.`, { veza: true });
    let json;
    try {
      json = JSON.parse(tijelo);
    } catch {
      throw new GreskaOblaka("Saswell oblak je vratio neočekivan odgovor.", { veza: true });
    }
    const kod = String(json.result_code ?? "");
    if (kod !== "0") {
      const poruka = PORUKE_GRESAKA[kod] || `Saswell greška ${kod}: ${json.result_message || "nepoznato"}`;
      throw new GreskaOblaka(poruka, { kod, prijava: KODOVI_PRIJAVE.has(kod) });
    }
    return json.result_data;
  }

  /** Svi uređaji na računu, kako ih Saswell vraća (grupirani po tipu). */
  async sirovPopis() {
    return this.zahtjev("/v2.0/device/list");
  }

  async popisUredjaja() {
    const grupe = await this.sirovPopis();
    if (!Array.isArray(grupe)) throw new GreskaOblaka("Saswell je vratio neispravan popis uređaja.");
    const uredjaji = [];
    for (const grupa of grupe) {
      for (const d of grupa?.devices || []) {
        if (!d || !d.id) continue;
        const tip = Number.parseInt(d.type ?? grupa.type, 10);
        uredjaji.push(
          napraviUredjaj({
            id: d.id,
            naziv: d.title,
            tip: Number.isFinite(tip) ? tip : null,
            tvrtka: d.company_id ?? null,
            online: String(d.online) === "1",
            status: procitajStatus(d.s00, { oblak: true }),
            sirovo: d.s00 ?? null,
          }),
        );
      }
    }
    return uredjaji;
  }

  async statusUredjaja(id) {
    return this.zahtjev("/v2.0/device/status", { device_id: id });
  }

  /** Naredba uređaju; `kod` je bez "S" (npr. "02"). */
  async posalji(id, kod, vrijednost) {
    await this.zahtjev("/v2.0/sensor/control", {
      device_id: id,
      sensor_id: kod,
      sensor_type: "1",
      control_data: `{"value": "${vrijednost}"}`,
    });
  }
}

/**
 * Upravljač za server: drži zadnji popis uređaja, osvježava ga svakih `intervalMs`
 * i nakon naredbe (oblak pokaže novi status ~2 s nakon naredbe).
 */
export class UpravljacOblak extends EventEmitter {
  constructor(oblak, { intervalMs = 60000, odgodaNakonNaredbeMs = 2500, pokusajaPotvrde = 3 } = {}) {
    super();
    this.vrsta = "oblak";
    this.oblak = oblak;
    this.intervalMs = intervalMs;
    this.odgodaNakonNaredbeMs = odgodaNakonNaredbeMs;
    this.pokusajaPotvrde = pokusajaPotvrde;
    this.uredjaji = new Map();
    this.greska = null;
    this.azurirano = null;
    this._timer = null;
  }

  async pokreni() {
    await this.osvjezi().catch(() => {});
    this._timer = setInterval(() => this.osvjezi().catch(() => {}), this.intervalMs);
    this._timer.unref?.();
  }

  async zaustavi() {
    clearInterval(this._timer);
    this._timer = null;
  }

  async osvjezi() {
    try {
      const popis = await this.oblak.popisUredjaja();
      this.uredjaji = new Map(popis.map((u) => [u.id, u]));
      this.greska = null;
      this.azurirano = new Date().toISOString();
    } catch (e) {
      this.greska = e.message;
      throw e;
    } finally {
      this.emit("promjena");
    }
  }

  /** Osvježi samo ako su podaci stariji od `maksStarostMs` (ili ih još nema). */
  async svjez(maksStarostMs) {
    const starost = this.azurirano ? Date.now() - Date.parse(this.azurirano) : Infinity;
    if (starost > maksStarostMs || this.greska) await this.osvjezi();
  }

  /** Sirovi odgovori Saswella (bez tokena, lozinke i e-maila) — za provjeru kad nešto ne radi. */
  async dijagnostika() {
    const ispis = { vrijeme: new Date().toISOString(), racun: sakrijEmail(this.oblak.email) };
    try {
      ispis.popis = sakrijOsjetljivo(await this.oblak.sirovPopis(), this.oblak.email);
      const uredjaji = await this.oblak.popisUredjaja();
      ispis.razumijem = uredjaji.map((u) => ({
        id: u.id, naziv: u.naziv, tip: u.tip, tvrtka: u.tvrtka, online: u.online, podrzan: u.podrzan,
        ukljucen: u.ukljucen, trenutna: u.trenutna, zeljena: u.zeljena, odsutan: u.odsutan, nacin: u.nacin,
      }));
      ispis.status = {};
      for (const u of uredjaji) {
        try {
          ispis.status[u.id] = sakrijOsjetljivo(await this.oblak.statusUredjaja(u.id), this.oblak.email);
        } catch (e) {
          ispis.status[u.id] = { greska: e.message };
        }
      }
    } catch (e) {
      ispis.greska = `${e.message}${e.kod ? ` (kod ${e.kod})` : ""}`;
    }
    return ispis;
  }

  popis() {
    return [...this.uredjaji.values()];
  }

  uredjaj(id) {
    return this.uredjaji.get(id) || null;
  }

  /**
   * Oblak prihvati i naredbu koju termostat prešuti, pa se nakon naredbe status gleda do 3 puta
   * dok se promjena ne vidi. Ako se ne vidi, vraća se nepromijenjen uređaj.
   */
  async naredba(id, kod, vrijednost) {
    await this.oblak.posalji(id, kod, vrijednost);
    for (let i = 0; i < this.pokusajaPotvrde; i++) {
      await spavaj(this.odgodaNakonNaredbeMs);
      await this.osvjezi();
      if (naredbaProvedena(this.uredjaj(id), kod, vrijednost)) break;
    }
    return this.uredjaj(id);
  }

  async zatraziStatus() {
    await this.osvjezi();
  }
}

export { KOD };
