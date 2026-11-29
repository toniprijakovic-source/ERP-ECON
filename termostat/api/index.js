// Vercel: cijeli API kao jedna funkcija (vercel.json preusmjerava /api/* ovamo).
// Aplikaciju (public/) Vercel poslužuje sam. Postavke dolaze iz varijabli okruženja projekta:
// SASWELL_EMAIL, SASWELL_LOZINKA, TERMOSTAT_PIN (barem 8 znakova), po želji TERMOSTAT_TAJNA i TERMOSTAT_VEZA.

import { napraviObradu } from "../lib/server.js";
import { napraviUpravljac, tajnaBezDiska, ucitajPostavke } from "../lib/postavke.js";

let obrada = null; // jedna po pokrenutoj instanci; prijava na Saswell i zadnji status se pamte između poziva

function pripremi() {
  const postavke = ucitajPostavke("/nepostojeca-mapa"); // na Vercelu nema postavke.json, sve je u okruženju
  if (postavke.veza === "lokalno") {
    throw new Error('Na Vercelu radi samo veza "oblak" (do prijemnika u kućnoj mreži se s interneta ne može).');
  }
  return napraviObradu({
    upravljac: napraviUpravljac(postavke), // bez pokreni(): nema osvježavanja u pozadini, oblak se pita na zahtjev
    pin: postavke.pin,
    tajna: tajnaBezDiska(postavke),
    nazivi: (() => {
      try {
        return JSON.parse(process.env.TERMOSTAT_NAZIVI || "{}");
      } catch {
        return {};
      }
    })(),
    izaProxyja: true,
    minDuljinaPina: 8,
  });
}

export default async function handler(req, res) {
  // vercel.json šalje /api/<put> kao /api?__put=<put>
  const url = new URL(req.url, "http://termostat.local");
  const put = url.searchParams.get("__put");
  if (put !== null) {
    url.searchParams.delete("__put");
    req.url = `/api/${put}${url.search}`;
  }
  try {
    obrada ??= pripremi();
  } catch (e) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.end(JSON.stringify({ greska: e.message }));
  }
  return obrada(req, res);
}
