/**
 * Utility pure per normalizzare città e provincia evitando duplicazioni
 * come "LUNATA (LU) (LU) (LU)" o "TASSIGNANO LU (LU)".
 */

export interface ParsedCityProvince {
  city: string;
  province: string;
}

const TRAILING_PAREN_PROV_RE = /\s*\(([A-Za-z]{2})\)\s*$/;
const TRAILING_DASH_PROV_RE = /\s+-\s+([A-Za-z]{2})\s*$/;

/**
 * Estrae città pulita e sigla provincia (2 lettere maiuscole) da valori grezzi,
 * rimuovendo eventuali sigle provincia ripetute in coda (es. "LUNATA (LU) (LU) (LU)",
 * "LUNATA (LU) - LU", "CARRAIA LU (LU)").
 */
export function parseCityAndProvince(
  rawCity?: string | null,
  rawProvince?: string | null
): ParsedCityProvince {
  let city = (rawCity || "").trim();
  let province = (rawProvince || "").trim().toUpperCase();

  // Normalizza eventuale provincia tra parentesi es. "(LU)" -> "LU"
  const parenOnlyProv = province.match(/^\(([A-Za-z]{2})\)$/);
  if (parenOnlyProv) {
    province = parenOnlyProv[1].toUpperCase();
  }

  let extractedProvince = "";
  let changed = true;
  while (changed && city) {
    changed = false;

    const dashMatch = city.match(TRAILING_DASH_PROV_RE);
    if (dashMatch) {
      const candidate = dashMatch[1].toUpperCase();
      const rest = city.slice(0, dashMatch.index).trim();
      if (rest) {
        if (!extractedProvince) extractedProvince = candidate;
        city = rest;
        changed = true;
        continue;
      }
    }

    const parenMatch = city.match(TRAILING_PAREN_PROV_RE);
    if (parenMatch) {
      const candidate = parenMatch[1].toUpperCase();
      const rest = city.slice(0, parenMatch.index).trim();
      if (rest) {
        if (!extractedProvince) extractedProvince = candidate;
        city = rest;
        changed = true;
        continue;
      }
    }
  }

  const effectiveProvince = province || extractedProvince;

  // Rimuove anche eventuali sigle provincia nude ripetute in coda se coincidono con la provincia nota
  // (es. "TASSIGNANO LU LU" con province "LU" -> "TASSIGNANO")
  if (effectiveProvince && /^[A-Za-z]{2}$/.test(effectiveProvince) && city) {
    const bareProvRe = new RegExp(`\\s+${effectiveProvince}$`, "i");
    while (bareProvRe.test(city)) {
      const stripped = city.replace(bareProvRe, "").trim();
      if (!stripped || stripped === city) break;
      city = stripped;
    }
  }

  return {
    city,
    province: effectiveProvince,
  };
}

const LOWERCASE_IT_WORDS = new Set([
  "di", "del", "della", "dei", "delle", "dello", "degli",
  "da", "dal", "dalla", "dai", "dalle", "dallo", "dagli",
  "in", "con", "su", "per", "a", "e", "ed", "il", "lo", "la", "i", "gli", "le",
]);

/**
 * Formatta un testo (indirizzo, località, destinazione) con iniziale maiuscola e resto minuscolo,
 * mantenendo maiuscole le sigle con numeri (es. "CV7", "218/A", "SS12") e le sigle provincia "(LU)",
 * e minuscole le preposizioni italiane non iniziali (es. "Via di Carraia", "Pieve di Compito").
 */
export function formatDdtTitleCase(raw?: string | null): string {
  const cleaned = (raw || "").trim().replace(/\s+/g, " ");
  if (!cleaned) return "";

  return cleaned
    .split(" ")
    .map((token, idx) => {
      // Sigla provincia tra parentesi es. "(lu)" -> "(LU)"
      if (/^\([A-Za-z]{2}\)$/.test(token)) {
        return token.toUpperCase();
      }
      // Sigle o civici alfanumerici (es. "CV7", "218/a", "SS12") -> maiuscolo
      if (/\d/.test(token)) {
        return token.toUpperCase();
      }
      // Gestione apostrofo (es. "D'ANNUNZIO", "DELL'OSTE", "L'AQUILA")
      if (token.includes("'")) {
        const parts = token.split("'");
        return parts
          .map((part, pIdx) => {
            if (!part) return "";
            const lower = part.toLowerCase();
            if (pIdx === 0 && idx > 0 && (lower === "d" || lower === "l" || lower === "un")) {
              return lower;
            }
            return lower.charAt(0).toUpperCase() + lower.slice(1);
          })
          .join("'");
      }
      const lower = token.toLowerCase();
      if (idx > 0 && LOWERCASE_IT_WORDS.has(lower)) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

/**
 * Formatta il nome cliente/destinazione tutto in MAIUSCOLO.
 */
export function formatDdtUpperName(raw?: string | null): string {
  return (raw || "").trim().replace(/\s+/g, " ").toUpperCase();
}

/**
 * Formatta città, provincia e (opzionalmente) CAP per i DDT nella forma "Città - PR":
 * - Senza CAP: "Carraia - LU"
 * - Con CAP: "55012 Carraia - LU"
 */
export function formatCityForDdt(
  rawCity?: string | null,
  rawProvince?: string | null,
  rawPostalCode?: string | null
): string {
  const { city, province } = parseCityAndProvince(rawCity, rawProvince);
  const formattedCity = formatDdtTitleCase(city);
  const base =
    formattedCity && province
      ? `${formattedCity} - ${province}`
      : formattedCity || province;
  const cap = (rawPostalCode || "").trim();
  if (cap && base) {
    return base.startsWith(cap) ? base : `${cap} ${base}`;
  }
  return base || cap;
}

/**
 * Formatta città e provincia per la tabella anagrafica clienti: "LUNATA (LU)"
 * garantendo che la provincia non venga mai duplicata.
 */
export function formatCityForAnagrafica(
  rawCity?: string | null,
  rawProvince?: string | null
): string {
  const { city, province } = parseCityAndProvince(rawCity, rawProvince);
  if (city && province) return `${city} (${province})`;
  return city || (province ? `(${province})` : "");
}

/**
 * Formatta la località per Supabase ("LUNATA - LU") senza mai duplicare la provincia.
 */
export function formatLocalitaForSupabase(
  rawCity?: string | null,
  rawProvince?: string | null
): string {
  const { city, province } = parseCityAndProvince(rawCity, rawProvince);
  return [city, province].filter(Boolean).join(" - ");
}

/**
 * Collassa eventuali sigle provincia ripetute in coda a una stringa già salvata
 * (es. "LUNATA (LU) (LU) (LU)" -> "LUNATA (LU)", "CARRAIA LU (LU)" -> "CARRAIA (LU)").
 * Lascia invariate le stringhe che non hanno ripetizioni.
 */
export function collapseDuplicateProvinces(raw?: string | null): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  // Rileva se ci sono almeno due suffissi provincia consecutivi (es. "(LU) (LU)" o "LU (LU)")
  const hasRepeatedParens = /\s*\(([A-Za-z]{2})\)\s*\(([A-Za-z]{2})\)\s*$/i.test(trimmed);
  const bareThenParen = trimmed.match(/\s+([A-Za-z]{2})\s*\(([A-Za-z]{2})\)\s*$/i);
  const hasBareThenSameParen =
    Boolean(bareThenParen) &&
    bareThenParen![1].toUpperCase() === bareThenParen![2].toUpperCase();

  if (!hasRepeatedParens && !hasBareThenSameParen) {
    return trimmed;
  }

  const { city, province } = parseCityAndProvince(trimmed);
  return city && province ? `${city} (${province})` : city || trimmed;
}
