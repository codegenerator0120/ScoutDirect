export type LocationClass = "explicit_us" | "probable_us" | "non_us" | "unknown" | "conflicting";

const stateNames: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO",
  connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID",
  illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA",
  maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN",
  mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV",
  "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR",
  pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD",
  tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA",
  "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "district of columbia": "DC", "washington dc": "DC", "washington d.c.": "DC",
};

const stateCodes = new Set(Object.values(stateNames));
const majorCities: Record<string, { city: string; state: string }> = {
  "new york": { city: "New York", state: "NY" },
  "new york city": { city: "New York", state: "NY" },
  nyc: { city: "New York", state: "NY" },
  "san francisco": { city: "San Francisco", state: "CA" },
  "los angeles": { city: "Los Angeles", state: "CA" },
  seattle: { city: "Seattle", state: "WA" },
  boston: { city: "Boston", state: "MA" },
  chicago: { city: "Chicago", state: "IL" },
  austin: { city: "Austin", state: "TX" },
  denver: { city: "Denver", state: "CO" },
  miami: { city: "Miami", state: "FL" },
  "salt lake city": { city: "Salt Lake City", state: "UT" },
  brooklyn: { city: "Brooklyn", state: "NY" },
  portland: { city: "Portland", state: "OR" },
  atlanta: { city: "Atlanta", state: "GA" },
  philadelphia: { city: "Philadelphia", state: "PA" },
  dallas: { city: "Dallas", state: "TX" },
  houston: { city: "Houston", state: "TX" },
  phoenix: { city: "Phoenix", state: "AZ" },
};

const nonUs = /\b(canada|ontario|toronto|vancouver|india|bangalore|bengaluru|uk|united kingdom|london|europe|germany|france|berlin|paris|australia|sydney|mexico city|brazil|nigeria|pakistan|philippines|poland|spain|italy|netherlands|sweden|norway|denmark|ireland|scotland|china|japan|korea|singapore|uae|dubai|israel|argentina|chile|colombia|peru|egypt|south africa|romania|ukraine|russia|vietnam|thailand|indonesia|malaysia|taiwan|hong kong)\b/i;

const weakUsMention = /\b(?:US|USA|United States)\b.+\b(?:hours|timezone|time zone|clients|citizen|working|relocate|only|overlap|opportunit)/i;

export type ParsedLocation = {
  country: string | null;
  state: string | null;
  city: string | null;
  timezone: string | null;
  classification: LocationClass;
  raw: string;
};

export function classifyLocation(raw: string): ParsedLocation {
  const text = String(raw || "").trim();
  const empty: ParsedLocation = { country: null, state: null, city: null, timezone: null, classification: "unknown", raw: text };
  if (!text) return empty;

  const tz = text.match(/\b(UTC[+-]\d{1,2}|PST|PDT|MST|MDT|CST|CDT|EST|EDT|PT|MT|CT|ET)\b/i)?.[1] || null;
  const hasNonUs = nonUs.test(text);
  const countryUs = /\b(?:USA|United States(?: of America)?|U\.S\.A?\.?)\b/i.test(text) || /\bUS\b/.test(text);
  const weak = weakUsMention.test(text);

  let state: string | null = null;
  let city: string | null = null;

  const cityState = text.match(/\b([A-Za-z .'-]+?),\s*([A-Z]{2})\b/);
  if (cityState && stateCodes.has(cityState[2].toUpperCase())) {
    city = cityState[1].trim();
    state = cityState[2].toUpperCase();
  }

  if (!state) {
    for (const [name, code] of Object.entries(stateNames)) {
      if (new RegExp("\\b" + name.replace(/ /g, "\\s+") + "\\b", "i").test(text)) {
        state = code;
        break;
      }
    }
  }

  if (!city) {
    for (const [name, info] of Object.entries(majorCities)) {
      if (new RegExp("\\b" + name.replace(/ /g, "\\s+") + "\\b", "i").test(text)) {
        city = info.city;
        state = state || info.state;
        break;
      }
    }
  }

  if (hasNonUs && (state || countryUs)) {
    return { country: null, state, city, timezone: tz, classification: "conflicting", raw: text };
  }
  if (hasNonUs) {
    return { country: null, state: null, city, timezone: tz, classification: "non_us", raw: text };
  }
  if (state || (countryUs && !weak)) {
    return { country: "United States", state, city, timezone: tz, classification: "explicit_us", raw: text };
  }
  if (countryUs && weak) {
    return { country: null, state, city, timezone: tz, classification: "probable_us", raw: text };
  }
  if (city && state) {
    return { country: "United States", state, city, timezone: tz, classification: "explicit_us", raw: text };
  }
  return { ...empty, timezone: tz, city, state };
}

/** Compatibility helper for existing HN filter. */
export function us(location: string) {
  const result = classifyLocation(location);
  return result.classification === "explicit_us" || result.classification === "probable_us";
}
