// Poruka korisniku kad poslužitelj odbije spremanje. Prije se odbijeno spremanje cijelog popisa uopće nije prikazivalo (vidjela se samo
// greška mreže), pa je korisnik mislio da je izmjena spremljena. Testirano u porukaSpremanja.test.js.
//   status            → HTTP status odgovora
//   greskaPosluzitelja → tekst iz odgovora ({ error }), ako ga ima
//   opca              → opća poruka za tu vrstu podataka (npr. "Greška pri spremanju narudžbe kupca.")
export const porukaZaStatus = (status, greskaPosluzitelja, opca = "") => {
  const greska = typeof greskaPosluzitelja === "string" ? greskaPosluzitelja.trim() : "";
  if (status === 401) return "Promjena NIJE spremljena — prijava je istekla. Odjavite se, prijavite ponovno i ponovite izmjenu.";
  // 409 = sukob s tuđom izmjenom (npr. komad već na drugoj otpremnici): poruka poslužitelja već objašnjava što se dogodilo.
  if (status === 409 && greska) return greska;
  if ((status === 400 || status === 403) && greska) return `Promjena NIJE spremljena: ${greska}`;
  const uvod = (opca || "Greška pri spremanju.").replace(/\.\s*$/, "");
  return `${uvod} — promjena NIJE spremljena (greška poslužitelja ${status}). Pokušajte ponovno za minutu.`;
};
