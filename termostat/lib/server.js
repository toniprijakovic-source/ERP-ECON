// HTTP server: aplikacija za mobitel (mapa public/) i mali API za upravljanje termostatom.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { nacinUredjaja, postaviNacin, postaviTemperaturu } from "./naredbe.js";
import { GreskaOblaka } from "./oblak.js";

const VRSTE = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};
const KOLACIC = "termostat";
const TRAJANJE_PRIJAVE_S = 180 * 24 * 3600;
const MAX_POGRESNIH = 5;
const BLOKADA_MS = 5 * 60 * 1000;

const hmac = (tajna, tekst) => crypto.createHmac("sha256", tajna).update(tekst).digest("hex");
const jednako = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function procitajKolacice(req) {
  const out = {};
  for (const dio of (req.headers.cookie || "").split(";")) {
    const i = dio.indexOf("=");
    if (i > 0) out[dio.slice(0, i).trim()] = decodeURIComponent(dio.slice(i + 1).trim());
  }
  return out;
}

function posaljiJson(res, status, podaci, zaglavlja = {}) {
  const tijelo = JSON.stringify(podaci);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...zaglavlja });
  res.end(tijelo);
}

async function procitajTijelo(req) {
  const vrsta = req.headers["content-type"] || "";
  if (!vrsta.includes("application/json")) throw Object.assign(new Error("Očekujem JSON."), { status: 415 });
  let tekst = "";
  for await (const dio of req) {
    tekst += dio;
    if (tekst.length > 10_000) throw Object.assign(new Error("Prevelik zahtjev."), { status: 413 });
  }
  if (!tekst) return {};
  try {
    return JSON.parse(tekst);
  } catch {
    throw Object.assign(new Error("Neispravan JSON."), { status: 400 });
  }
}

function ucitajDatoteke(mapa) {
  const datoteke = new Map();
  for (const ime of fs.readdirSync(mapa)) {
    const vrsta = VRSTE[path.extname(ime)];
    if (!vrsta) continue;
    datoteke.set(`/${ime}`, { sadrzaj: fs.readFileSync(path.join(mapa, ime)), vrsta });
  }
  datoteke.set("/", datoteke.get("/index.html"));
  return datoteke;
}

/**
 * @param {object} o
 * @param {object} o.upravljac   oblak / lokalno / demo upravljač
 * @param {string} o.pin         prazno = bez prijave
 * @param {string} o.tajna       tajna za potpis kolačića
 * @param {object} [o.nazivi]    { "<id uređaja>": "Dnevna soba" }
 * @param {string} o.javnaMapa   mapa s aplikacijom (public/)
 */
export function napraviServer({ upravljac, pin = "", tajna, nazivi = {}, javnaMapa, kasnjenjePogreskeMs = 600 }) {
  if (!tajna) throw new Error("Nedostaje tajna za prijavu.");
  const datoteke = ucitajDatoteke(javnaMapa);
  const otisakPina = hmac(tajna, `pin|${pin}`); // promjena PIN-a poništi stare prijave
  const pogresni = new Map(); // ip → { broj, do }
  let red = Promise.resolve(); // naredbe termostatu idu jedna po jedna

  const uRed = (posao) => {
    const p = red.then(posao, posao);
    red = p.catch(() => {});
    return p;
  };

  const napraviKolacic = (req) => {
    const istek = Math.floor(Date.now() / 1000) + TRAJANJE_PRIJAVE_S;
    const vrijednost = `${istek}.${hmac(tajna, `${istek}|${otisakPina}`)}`;
    const sigurno = req.headers["x-forwarded-proto"] === "https" || req.socket.encrypted ? "; Secure" : "";
    return `${KOLACIC}=${vrijednost}; Max-Age=${TRAJANJE_PRIJAVE_S}; Path=/; HttpOnly; SameSite=Strict${sigurno}`;
  };

  const prijavljen = (req) => {
    if (!pin) return true;
    const k = procitajKolacice(req)[KOLACIC];
    if (!k) return false;
    const [istek, potpis] = k.split(".");
    if (!istek || !potpis || Number(istek) < Date.now() / 1000) return false;
    return jednako(potpis, hmac(tajna, `${istek}|${otisakPina}`));
  };

  const stanje = () => ({
    veza: upravljac.vrsta,
    greska: upravljac.greska || null,
    azurirano: upravljac.azurirano || null,
    uredjaji: upravljac.popis().map((u) => ({ ...u, naziv: nazivi[u.id] || u.naziv, nacinRada: nacinUredjaja(u) })),
  });

  const uredjajZaOdgovor = (u) => (u ? { ...u, naziv: nazivi[u.id] || u.naziv, nacinRada: nacinUredjaja(u) } : null);

  async function api(req, res, url) {
    const ip = req.socket.remoteAddress || "?";

    if (url.pathname === "/api/prijava" && req.method === "POST") {
      const b = pogresni.get(ip);
      if (b && b.do > Date.now()) {
        return posaljiJson(res, 429, { greska: "Previše pogrešnih PIN-ova. Pokušaj ponovno za nekoliko minuta." });
      }
      const { pin: uneseni } = await procitajTijelo(req);
      if (!pin || jednako(String(uneseni ?? ""), pin)) {
        pogresni.delete(ip);
        return posaljiJson(res, 200, { ok: true }, { "Set-Cookie": napraviKolacic(req) });
      }
      const broj = (b?.broj || 0) + 1;
      pogresni.set(ip, { broj, do: broj >= MAX_POGRESNIH ? Date.now() + BLOKADA_MS : 0 });
      await new Promise((r) => setTimeout(r, kasnjenjePogreskeMs));
      return posaljiJson(res, 401, { greska: "Pogrešan PIN.", prijava: true });
    }

    if (url.pathname === "/api/odjava" && req.method === "POST") {
      return posaljiJson(res, 200, { ok: true }, { "Set-Cookie": `${KOLACIC}=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict` });
    }

    if (!prijavljen(req)) return posaljiJson(res, 401, { greska: "Potrebna je prijava.", prijava: true });

    if (url.pathname === "/api/stanje" && req.method === "GET") {
      return posaljiJson(res, 200, { ...stanje(), pinPostoji: Boolean(pin) });
    }

    if (url.pathname === "/api/osvjezi" && req.method === "POST") {
      await procitajTijelo(req);
      await uRed(() => upravljac.osvjezi()).catch(() => {});
      return posaljiJson(res, 200, stanje());
    }

    const m = /^\/api\/uredjaji\/([0-9A-Za-z]{1,40})\/(temperatura|nacin)$/.exec(url.pathname);
    if (m && req.method === "POST") {
      const [, id, sto] = m;
      const tijelo = await procitajTijelo(req);
      const rezultat = await uRed(() =>
        sto === "temperatura"
          ? postaviTemperaturu(upravljac, id, Number(tijelo.temperatura))
          : postaviNacin(upravljac, id, String(tijelo.nacin)),
      );
      return posaljiJson(res, 200, { uredjaj: uredjajZaOdgovor(rezultat.uredjaj), napomena: rezultat.napomena || null });
    }

    return posaljiJson(res, 404, { greska: "Nepoznata adresa." });
  }

  return http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    let url;
    try {
      url = new URL(req.url, "http://termostat.local");
    } catch {
      return posaljiJson(res, 400, { greska: "Neispravna adresa." });
    }
    try {
      if (url.pathname.startsWith("/api/")) return await api(req, res, url);
      if (req.method !== "GET" && req.method !== "HEAD") return posaljiJson(res, 405, { greska: "Nije dopušteno." });
      const d = datoteke.get(url.pathname);
      if (!d) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("Nema te stranice.");
      }
      res.writeHead(200, {
        "Content-Type": d.vrsta,
        "Cache-Control": d.vrsta.startsWith("image/") ? "public, max-age=86400" : "no-cache",
        "Content-Security-Policy":
          "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      });
      return res.end(req.method === "HEAD" ? undefined : d.sadrzaj);
    } catch (e) {
      const status = e.status || (e instanceof GreskaOblaka ? 502 : 500);
      if (status >= 500) console.error(`[${new Date().toISOString()}] ${req.method} ${url.pathname}: ${e.message}`);
      if (!res.headersSent) posaljiJson(res, status, { greska: e.message || "Greška." });
      else res.end();
    }
  });
}
