// Učitavanje postavki iz postavke.json (vidi postavke.primjer.json) i varijabli okruženja.
// Varijable okruženja imaju prednost (korisno kad server radi na hostingu, npr. Renderu).

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ADRESA_OBLAKA, SaswellOblak, UpravljacOblak } from "./oblak.js";
import { UpravljacLokalno } from "./lokalno.js";
import { UpravljacDemo } from "./demo.js";

export const VEZE = ["oblak", "lokalno", "demo"];

export function ucitajPostavke(mapa, env = process.env) {
  const datoteka = path.join(mapa, "postavke.json");
  let p = {};
  if (fs.existsSync(datoteka)) {
    try {
      p = JSON.parse(fs.readFileSync(datoteka, "utf8"));
    } catch (e) {
      throw new Error(`postavke.json nije ispravan JSON: ${e.message}`);
    }
  }
  const email = env.SASWELL_EMAIL || p.oblak?.email || "";
  const postavke = {
    veza: env.TERMOSTAT_VEZA || p.veza || (email ? "oblak" : "demo"),
    oblak: {
      email,
      lozinka: env.SASWELL_LOZINKA || p.oblak?.lozinka || "",
      adresa: env.SASWELL_ADRESA || p.oblak?.adresa || ADRESA_OBLAKA,
      intervalSekundi: Number(p.oblak?.intervalSekundi) || 60,
    },
    lokalno: {
      ip: env.TERMOSTAT_IP || p.lokalno?.ip || "",
      port: Number(p.lokalno?.port) || 2000,
    },
    pin: String(env.TERMOSTAT_PIN ?? p.pin ?? ""),
    port: Number(env.PORT || p.port) || 8080,
    nazivi: p.nazivi && typeof p.nazivi === "object" ? p.nazivi : {},
    tajna: env.TERMOSTAT_TAJNA || "",
  };
  if (!VEZE.includes(postavke.veza)) throw new Error(`"veza" mora biti jedno od: ${VEZE.join(", ")}.`);
  return postavke;
}

/** Tajna za potpis kolačića prijave; čuva se u .tajna da prijava preživi ponovno pokretanje. */
export function tajnaSesije(mapa, postavke) {
  if (postavke.tajna) return postavke.tajna;
  const datoteka = path.join(mapa, ".tajna");
  try {
    const t = fs.readFileSync(datoteka, "utf8").trim();
    if (t.length >= 32) return t;
  } catch {
    /* nema je još */
  }
  const nova = crypto.randomBytes(32).toString("hex");
  try {
    fs.writeFileSync(datoteka, nova, { mode: 0o600 });
  } catch {
    /* npr. disk samo za čitanje: prijava tada vrijedi do ponovnog pokretanja */
  }
  return nova;
}

/**
 * Tajna kad nema diska (Vercel): TERMOSTAT_TAJNA ako je zadana, inače izvedena iz lozinke za Saswell i PIN-a
 * (tajna je tada jaka koliko i ta lozinka; promjena lozinke ili PIN-a odjavi sve mobitele).
 */
export function tajnaBezDiska(postavke) {
  if (postavke.tajna) return postavke.tajna;
  const izvor = `termostat|${postavke.oblak.email}|${postavke.oblak.lozinka}|${postavke.pin}`;
  return crypto.createHash("sha256").update(izvor).digest("hex");
}

export function napraviUpravljac(postavke) {
  if (postavke.veza === "oblak") {
    const oblak = new SaswellOblak({ email: postavke.oblak.email, lozinka: postavke.oblak.lozinka, adresa: postavke.oblak.adresa });
    return new UpravljacOblak(oblak, { intervalMs: Math.max(30, postavke.oblak.intervalSekundi) * 1000 });
  }
  if (postavke.veza === "lokalno") {
    return new UpravljacLokalno({ ip: postavke.lokalno.ip, port: postavke.lokalno.port });
  }
  return new UpravljacDemo();
}
