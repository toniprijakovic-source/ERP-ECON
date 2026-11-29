// Izravna veza s termostatom / prijemnikom u kućnoj mreži (TCP port 2000), bez oblaka.
//
// Protokol: ASCII retci "/<ID>/<KOD>/1/<PODACI>\r\n".
// - nakon spajanja uređaj pošalje "/<ID>/type/1/<tip>" i odmah status (S00),
// - status šalje sam svakih ~15 s i odmah nakon svake promjene (i promjene na termostatu ili u aplikaciji),
// - prihvaćenu naredbu potvrdi punim statusom; naredbu koju ne podržava prešuti,
// - "SPOLL" je provjera veze (odgovor "OK"); aplikacija ga šalje svakih ~8 s.
// Bez šifriranja i lozinke: tko god je u kućnoj mreži može upravljati termostatom.

import net from "node:net";
import { EventEmitter } from "node:events";
import { KOD, napraviUredjaj, procitajStatus } from "./status.js";

const REDAK = /^\/([0-9A-Za-z]{6,32})\/([^/]+)\/([^/]*)\/(.*)$/;
const PONOVNO_SPAJANJE_S = [1, 2, 5, 10, 30, 60];

export function procitajRedak(redak) {
  const m = REDAK.exec(redak.trim());
  if (!m) return null;
  return { id: m[1], kod: m[2], tipSenzora: m[3], podaci: m[4] };
}

export class UpravljacLokalno extends EventEmitter {
  constructor({
    ip,
    port = 2000,
    naziv = null,
    spajanjeMs = 5000,
    naredbaMs = 5000,
    pingMs = 8000,
    tisinaMs = 30000,
    djelomicniRedakMs = 500,
    ponovnoSpajanje = PONOVNO_SPAJANJE_S.map((s) => s * 1000),
  }) {
    super();
    if (!ip) throw new Error("Za lokalnu vezu treba IP adresa termostata (prijemnika).");
    this.vrsta = "lokalno";
    this.ip = ip;
    this.port = port;
    this.naziv = naziv;
    this.o = { spajanjeMs, naredbaMs, pingMs, tisinaMs, djelomicniRedakMs, ponovnoSpajanje };
    this.id = null;
    this.tip = null;
    this.status = null;
    this.spojen = false;
    this.greska = null;
    this.azurirano = null;
    this._socket = null;
    this._ostatak = "";
    this._cekaStatus = [];
    this._cekaPozdrav = null;
    this._zatvaranje = false;
    this._pokusaj = 0;
    this._timeri = {};
  }

  // ------------------------------------------------------------------ API upravljača

  async pokreni() {
    this._zatvaranje = false;
    try {
      await this._spoji();
    } catch (e) {
      this.greska = e.message;
      this.emit("promjena");
      this._zakaziPonovnoSpajanje();
    }
  }

  async zaustavi() {
    this._zatvaranje = true;
    for (const t of Object.values(this._timeri)) clearTimeout(t); // clearTimeout zaustavlja i setInterval
    this._timeri = {};
    this._neuspjehSpajanja?.("Zaustavljeno.");
    this._socket?.destroy();
    this._socket = null;
    this.spojen = false;
  }

  popis() {
    return this.id ? [this._uredjaj()] : [];
  }

  uredjaj(id) {
    return this.id && id === this.id ? this._uredjaj() : null;
  }

  async osvjezi() {
    if (this.spojen) await this.zatraziStatus();
  }

  async zatraziStatus() {
    return this._posaljiICekaj(KOD.STATUS, "-1", { rezerva: false });
  }

  /** Pošalje naredbu i vrati uređaj nakon odgovora (ili nepromijenjen ako je uređaj prešuti). */
  async naredba(id, kod, vrijednost) {
    if (id !== this.id) throw new Error("Nepoznat uređaj.");
    await this._posaljiICekaj(kod, vrijednost, { rezerva: kod !== KOD.STATUS });
    return this._uredjaj();
  }

  // ------------------------------------------------------------------ unutarnje

  _uredjaj() {
    return napraviUredjaj({
      id: this.id,
      naziv: this.naziv || `Termostat ${this.id.slice(-6)}`,
      tip: this.tip,
      online: this.spojen,
      status: this.status,
    });
  }

  _spoji() {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.ip, port: this.port });
      socket.setNoDelay(true);
      let gotovo = false;
      const neuspjeh = (poruka) => {
        if (gotovo) return;
        gotovo = true;
        clearTimeout(timer);
        clearTimeout(this._timeri.pozdrav);
        this._cekaPozdrav = null;
        this._neuspjehSpajanja = null;
        if (this._socket === socket) this._socket = null;
        socket.destroy();
        reject(new Error(poruka));
      };
      this._neuspjehSpajanja = neuspjeh;
      const timer = setTimeout(() => neuspjeh(`Termostat na ${this.ip}:${this.port} se ne javlja.`), this.o.spajanjeMs);
      socket.once("error", (e) => neuspjeh(`Ne mogu se spojiti na ${this.ip}:${this.port} (${e.code || e.message}).`));
      socket.once("connect", () => {
        this._socket = socket;
        this._ostatak = "";
        socket.on("data", (b) => this._primi(b));
        socket.on("close", () => this._prekid(socket));
        socket.on("error", () => {});
        // Uređaj se predstavi sam; ako ne, pitamo za status (ako mu već znamo ID).
        this._cekaPozdrav = () => {
          gotovo = true;
          clearTimeout(timer);
          clearTimeout(this._timeri.pozdrav);
          this._cekaPozdrav = null;
          this._neuspjehSpajanja = null;
          this.spojen = true;
          this.greska = null;
          this._pokusaj = 0;
          this._zadnjiPodaci = Date.now();
          this._pokreniPing();
          this.emit("promjena");
          resolve();
        };
        this._timeri.pozdrav = setTimeout(() => {
          if (this._cekaPozdrav && this.id) {
            this._posalji(KOD.STATUS, "-1");
          }
        }, 1500);
      });
    });
  }

  _primi(buffer) {
    this._zadnjiPodaci = Date.now();
    this._ostatak += buffer.toString("latin1");
    const dijelovi = this._ostatak.split(/[\r\n]+/);
    this._ostatak = dijelovi.pop();
    for (const r of dijelovi) if (r.trim()) this._obradi(r);
    // Pozdrav ponekad stigne bez kraja retka.
    clearTimeout(this._timeri.djelomicni);
    if (this._ostatak) {
      this._timeri.djelomicni = setTimeout(() => {
        const r = this._ostatak;
        this._ostatak = "";
        if (r.trim()) this._obradi(r);
      }, this.o.djelomicniRedakMs);
    }
  }

  _obradi(tekst) {
    this.emit("redak", tekst);
    const r = procitajRedak(tekst);
    if (!r) return;
    if (!this.id) this.id = r.id;
    if (r.id !== this.id) return;
    if (r.kod === "type") {
      const tip = Number.parseInt(r.podaci, 10);
      this.tip = Number.isFinite(tip) ? tip : null;
      this._cekaPozdrav?.();
      return;
    }
    if (r.kod === "S00") {
      const status = procitajStatus(r.podaci);
      if (!status) return;
      this.status = status;
      this.azurirano = new Date().toISOString();
      this._cekaPozdrav?.();
      const cekaju = this._cekaStatus;
      this._cekaStatus = [];
      for (const c of cekaju) c.resolve(status);
      this.emit("promjena");
    }
  }

  _posalji(kod, vrijednost) {
    if (!this._socket || this._socket.destroyed) throw new Error("Termostat nije spojen.");
    const k = /^S/i.test(kod) ? kod : `S${kod}`;
    this._socket.write(`/${this.id}/${k}/1/${vrijednost}\r\n`);
  }

  _cekajStatus() {
    let c;
    const p = new Promise((resolve, reject) => (c = { resolve, reject }));
    c.timer = setTimeout(() => {
      this._cekaStatus = this._cekaStatus.filter((x) => x !== c);
      c.reject(new Error("Termostat nije odgovorio."));
    }, this.o.naredbaMs);
    const ok = c.resolve;
    c.resolve = (s) => {
      clearTimeout(c.timer);
      ok(s);
    };
    this._cekaStatus.push(c);
    return p;
  }

  async _posaljiICekaj(kod, vrijednost, { rezerva }) {
    if (!this.spojen || !this.id) throw new Error(`Termostat na ${this.ip} nije spojen; pokušavam ponovno u pozadini.`);
    const cekanje = this._cekajStatus();
    this._posalji(kod, vrijednost);
    try {
      return await cekanje;
    } catch (e) {
      if (!rezerva) throw e;
    }
    // Naredbu koju ne podržava uređaj prešuti — pitamo za status da vidimo što vrijedi.
    const opet = this._cekajStatus();
    this._posalji(KOD.STATUS, "-1");
    return opet;
  }

  _pokreniPing() {
    clearInterval(this._timeri.ping);
    this._timeri.ping = setInterval(() => {
      if (Date.now() - this._zadnjiPodaci > this.o.tisinaMs) {
        this._socket?.destroy(); // → _prekid → ponovno spajanje
        return;
      }
      try {
        this._socket.write(`/${this.id}/SPOLL/1/1\r\n`);
      } catch {
        /* prekid se obrađuje u _prekid */
      }
    }, this.o.pingMs);
    this._timeri.ping.unref?.();
  }

  _prekid(socket) {
    if (socket !== this._socket) return;
    if (this._neuspjehSpajanja) {
      this._neuspjehSpajanja(`Termostat na ${this.ip}:${this.port} je zatvorio vezu.`);
      return;
    }
    clearInterval(this._timeri.ping);
    this._socket = null;
    const bio = this.spojen;
    this.spojen = false;
    for (const c of this._cekaStatus) c.reject(new Error("Veza s termostatom je prekinuta."));
    this._cekaStatus = [];
    if (bio) {
      this.greska = "Veza s termostatom je prekinuta, spajam se ponovno.";
      this.emit("promjena");
    }
    this._zakaziPonovnoSpajanje();
  }

  _zakaziPonovnoSpajanje() {
    if (this._zatvaranje) return;
    const niz = this.o.ponovnoSpajanje;
    const ms = niz[Math.min(this._pokusaj, niz.length - 1)];
    this._pokusaj++;
    clearTimeout(this._timeri.ponovno);
    this._timeri.ponovno = setTimeout(async () => {
      if (this._zatvaranje) return;
      try {
        await this._spoji();
      } catch (e) {
        this.greska = e.message;
        this.emit("promjena");
        this._zakaziPonovnoSpajanje();
      }
    }, ms);
    this._timeri.ponovno.unref?.();
  }
}
