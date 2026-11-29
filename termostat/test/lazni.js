// Lažni Saswell oblak (HTTP) i lažni termostat (TCP 2000) za testove — ponašaju se kao pravi
// (prema pyscinan/PROTOCOL.md). Koriste se u termostat.test.js.

import http from "node:http";
import net from "node:net";
import { potpisi, md5 } from "../lib/oblak.js";

// ======================================================================= lažni oblak

export const EMAIL = "korisnik@primjer.hr";
export const LOZINKA = "tajna-lozinka";

export function lazniOblak() {
  const o = {
    zahtjevi: [],
    tokeni: new Set(["tok-1"]),
    sljedeciToken: "tok-1",
    uredjaji: {
      "1038ACCF230EB5AC": { s00: "1764000000000,1,22.4,23.5,0,0,0,0,0,0,05,35", ignoriraSnagu: true },
    },
  };
  o.server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const p = Object.fromEntries(url.searchParams);
    o.zahtjevi.push({ putanja: url.pathname, p, metoda: req.method });
    const posalji = (kod, podaci = null, poruka = "") => {
      res.writeHead(200, { "Content-Type": "text/html" }); // pravi poslužitelj ne šalje uvijek JSON tip
      res.end(JSON.stringify({ result_code: kod, result_message: poruka, result_data: podaci }));
    };
    const { sign, ...bez } = p;
    if (req.method !== "POST" || sign !== potpisi(bez)) return posalji("10001", null, "sign error");
    if (url.pathname === "/v2.0/user/login") {
      if (p.account !== EMAIL) return posalji("20014");
      if (p.password !== md5(LOZINKA)) return posalji("20007");
      o.tokeni.add(o.sljedeciToken);
      return posalji("0", { access_token: o.sljedeciToken });
    }
    if (!o.tokeni.has(p.token)) return posalji("10003", null, "token expired");
    if (url.pathname === "/v2.0/device/list") {
      return posalji("0", [
        { type: "9", devices: Object.entries(o.uredjaji).map(([id, d]) => ({ id, title: `Thermostat-${id.slice(-6)}`, company_id: "1038", online: "1", s00: d.s00 })) },
        { type: "99", devices: [{ id: "1015000000000001", title: "Gateway", company_id: "1015", online: "1" }] },
      ]);
    }
    if (url.pathname === "/v2.0/sensor/control") {
      const d = o.uredjaji[p.device_id];
      if (!d) return posalji("20001");
      const v = JSON.parse(p.control_data).value;
      const polja = d.s00.split(",");
      if (p.sensor_id === "01" && !d.ignoriraSnagu) polja[1] = v;
      if (p.sensor_id === "02") (polja[3] = v), (polja[5] = "0");
      if (p.sensor_id === "03") polja[5] = v;
      if (p.sensor_id === "12") polja[9] = v;
      d.s00 = polja.join(",");
      return posalji("0");
    }
    return posalji("404");
  });
  return o;
}

// ======================================================================= lažni termostat (TCP)

export function lazniTermostat({ id = "1038ACCF23000A01", tip = 9, ignoriraSnagu = true } = {}) {
  const t = {
    primljeno: [],
    klijenti: [],
    s: { snaga: 1, trenutna: 21.5, zeljena: 22.0, odsutan: 0, nacin: 0 },
    status() {
      const s = t.s;
      return `${s.snaga},${s.trenutna.toFixed(1)},${(s.odsutan ? 5 : s.zeljena).toFixed(1).padStart(4, "0")},0,${s.odsutan},${s.nacin === 1 ? 1 : 0},0,0,${s.nacin},05,35`;
    },
    redak: (kod, podaci) => `/${id}/${kod}/1/${podaci}\r\n`,
    gurni() {
      for (const k of t.klijenti) k.write(t.redak("S00", t.status()));
    },
    prekini() {
      for (const k of t.klijenti) k.destroy();
      t.klijenti = [];
    },
  };
  t.server = net.createServer((sock) => {
    t.klijenti.push(sock);
    sock.write(`/${id}/type/1/${tip}\n`); // pozdrav završava samo s \n
    sock.write(t.redak("S00", t.status()));
    let ostatak = "";
    sock.on("data", (b) => {
      ostatak += b;
      const retci = ostatak.split("\r\n");
      ostatak = retci.pop();
      for (const r of retci) {
        t.primljeno.push(r);
        const [, , kod, , podaci] = r.split("/");
        const s = t.s;
        if (kod === "SPOLL") { sock.write(t.redak("SPOLL", "OK")); continue; }
        if (kod === "S01" && ignoriraSnagu) continue; // prešuti, kao SAS920FHL
        if (kod === "S01") s.snaga = Number(podaci);
        else if (kod === "S02") (s.zeljena = Number(podaci)), (s.odsutan = 0);
        else if (kod === "S03") s.odsutan = Number(podaci);
        else if (kod === "S12") s.nacin = Number(podaci);
        else if (kod !== "S00") continue;
        sock.write(t.redak("S00", t.status()));
      }
    });
    sock.on("error", () => {});
  });
  return t;
}

export const slusaj = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));

