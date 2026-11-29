// Izmišljeni termostat za isprobavanje aplikacije bez pravog uređaja ("veza": "demo").
// Ponaša se kao pravi: grije dok trenutna ne dođe do željene, odsutan = 5 °C, naredbe vraćaju novi status.

import { EventEmitter } from "node:events";
import { KOD, NACIN, napraviUredjaj } from "./status.js";

export class UpravljacDemo extends EventEmitter {
  constructor({ naziv = "Dnevna soba", ignoriraGasenje = false, korakMs = 5000 } = {}) {
    super();
    this.vrsta = "demo";
    this.id = "DEMO00000000BEEF";
    this.naziv = naziv;
    this.ignoriraGasenje = ignoriraGasenje; // kao SAS920FHL: S01 se prešuti
    this.korakMs = korakMs;
    this.greska = null;
    this.azurirano = new Date().toISOString();
    this.s = { ukljucen: true, trenutna: 21.4, zeljena: 22.5, odsutan: false, nacin: NACIN.RUCNO, rasporedTemp: 20.0 };
    this._timer = null;
  }

  async pokreni() {
    this._timer = setInterval(() => this._korak(), this.korakMs);
    this._timer.unref?.();
  }

  async zaustavi() {
    clearInterval(this._timer);
  }

  _status() {
    const s = this.s;
    const zeljena = s.odsutan ? 5 : s.nacin === NACIN.RASPORED ? s.rasporedTemp : s.zeljena;
    return {
      ukljucen: s.ukljucen,
      trenutna: Math.round(s.trenutna * 10) / 10,
      zeljena,
      jedinica: 0,
      odsutan: s.odsutan,
      program: s.nacin === NACIN.RASPORED,
      nacin: s.nacin,
      min: 5,
      max: 35,
      vrijeme: null,
      sirovo: null,
    };
  }

  _korak() {
    const st = this._status();
    const grije = st.ukljucen && st.trenutna < st.zeljena;
    const cilj = grije ? st.zeljena + 0.3 : 17.5;
    this.s.trenutna += Math.sign(cilj - this.s.trenutna) * 0.1;
    this.azurirano = new Date().toISOString();
    this.emit("promjena");
  }

  popis() {
    return [this.uredjaj(this.id)];
  }

  uredjaj(id) {
    if (id !== this.id) return null;
    const status = this._status();
    status.sirovo = [status.ukljucen ? 1 : 0, status.trenutna.toFixed(1), status.zeljena.toFixed(1).padStart(4, "0"), 0,
      status.odsutan ? 1 : 0, status.program ? 1 : 0, 0, 0, status.nacin, "05", "35"].join(",");
    return napraviUredjaj({ id: this.id, naziv: this.naziv, tip: 0, online: true, status });
  }

  async osvjezi() {}

  async zatraziStatus() {}

  async naredba(id, kod, vrijednost) {
    if (id !== this.id) throw new Error("Nepoznat uređaj.");
    const s = this.s;
    if (kod === KOD.SNAGA && !this.ignoriraGasenje) s.ukljucen = vrijednost === "1";
    else if (kod === KOD.TEMPERATURA) {
      s.zeljena = Number(vrijednost);
      s.odsutan = false; // kao pravi termostat: postavljanje temperature prekida odsutnost
      if (s.nacin === NACIN.RASPORED) s.nacin = NACIN.RUCNO;
    } else if (kod === KOD.ODSUTAN) s.odsutan = vrijednost === "1";
    else if (kod === KOD.NACIN && ["0", "1", "2"].includes(vrijednost)) s.nacin = Number(vrijednost);
    this.azurirano = new Date().toISOString();
    this.emit("promjena");
    return this.uredjaj(id);
  }
}
