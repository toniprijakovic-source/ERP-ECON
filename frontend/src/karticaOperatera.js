// QR kartica operatera: operater uz prešu (i kasnije na drugim stanicama) prvo skenira svoju karticu,
// pa onda profile — tako se zna tko je evidentirao. QR sadrži samo tekst "OP:<kiosk kod>" (isti kod kao
// NFC kartica za kiosk), a NE poveznicu: mobitel koji skenira karticu samo pokaže tekst i ništa ne otvara.
// Kad se kiosk kod zaposlenika promijeni (npr. izgubljena kartica), stara ispisana kartica više ne vrijedi.

export const PREFIKS_KARTICE_OPERATERA = "OP:";

export const normalizirajKod = (kod) => String(kod ?? "").trim().toUpperCase();

export const sadrzajKarticeOperatera = (kod) => {
  const k = normalizirajKod(kod);
  return k ? `${PREFIKS_KARTICE_OPERATERA}${k}` : "";
};

// Obrat: iz skeniranog teksta vrati kod ili null ako to nije kartica operatera.
export const kodIzKarticeOperatera = (tekst) => {
  const t = normalizirajKod(tekst);
  if (!t.startsWith(PREFIKS_KARTICE_OPERATERA)) return null;
  const kod = t.slice(PREFIKS_KARTICE_OPERATERA.length).trim();
  return kod || null;
};

// Popis za ispis: svaki zaposlenik s razlogom zašto mu se kartica ne može ispisati ("" = može).
// Isti kod kod dvije osobe ne smije se ispisati — skener ne bi znao tko je.
export const karticeZaIspis = (zaposlenici) => {
  const brojKoda = new Map();
  for (const z of zaposlenici || []) {
    const k = normalizirajKod(z?.rfidKod);
    if (k) brojKoda.set(k, (brojKoda.get(k) || 0) + 1);
  }
  return (zaposlenici || []).map((z) => {
    const kod = normalizirajKod(z?.rfidKod);
    const problem = !kod ? "nema kiosk kod" : brojKoda.get(kod) > 1 ? "isti kod ima još netko" : "";
    return { id: z.id, ime: z.ime || "", prezime: z.prezime || "", kod, problem };
  });
};
