import { classifyLocation } from "../lib/location.ts";

export type SubstackLocationStatus = "confirmed_us" | "outside_us" | "unknown";

const personalCue =
  /\b(?:based in|located in|living in|live in|lives in|residing in|reside in|moved(?: back)? to|i(?:['’]m| am) in)\s+([A-Z][^.\n]{1,60})/gi;
const fromPlace = /\bfrom\s+(?:the\s+)?(?:long-lost\s+country\s+of\s+)?([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?)\b/g;
const cityState = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2},\s*(?:A[LKZR]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY]))\b/g;
const pricingNoise = /\b(?:pricing|subscription|subscriber|opt for|paid subscription)\b/i;

export function personalLocationSnippets(text: string) {
  const blob = String(text || "");
  const snippets: string[] = [];
  for (const match of blob.matchAll(personalCue)) {
    if (!pricingNoise.test(match[0])) snippets.push(match[0]);
  }
  for (const match of blob.matchAll(fromPlace)) snippets.push(match[0]);
  for (const match of blob.matchAll(cityState)) snippets.push(match[0]);
  return snippets.filter(Boolean);
}

export function personalLocationEvidence(text: string) {
  return personalLocationSnippets(text).join(". ");
}

export function verifySubstackLocation(evidence: string) {
  const snippets = personalLocationSnippets(evidence);
  const personal = snippets.join(". ");
  let parsed = classifyLocation(personal);
  if (parsed.classification === "conflicting") {
    for (const snippet of [...snippets].reverse()) {
      const latest = classifyLocation(snippet);
      if (latest.classification === "explicit_us" || latest.classification === "non_us") {
        parsed = latest;
        break;
      }
    }
  }
  // Time zone, employer HQ, article titles, and weak "US hours" mentions are not location proof.
  if (!personal) {
    return {
      status: "unknown" as const,
      country: null,
      state: null,
      city: null,
      evidence: evidence ? evidence.slice(0, 500) : "",
    };
  }
  if (parsed.classification === "explicit_us" && (parsed.state || /\b(?:USA|United States)\b/i.test(personal))) {
    return {
      status: "confirmed_us" as const,
      country: "United States",
      state: parsed.state,
      city: parsed.city,
      evidence: personal.slice(0, 500),
    };
  }
  if (parsed.classification === "non_us") {
    return {
      status: "outside_us" as const,
      country: parsed.country,
      state: parsed.state,
      city: parsed.city,
      evidence: personal.slice(0, 500),
    };
  }
  return {
    status: "unknown" as const,
    country: parsed.country,
    state: parsed.state,
    city: parsed.city,
    evidence: personal ? personal.slice(0, 500) : evidence ? evidence.slice(0, 500) : "",
  };
}

export function locationLabel(status: string) {
  if (status === "confirmed_us") return "Confirmed US";
  if (status === "outside_us") return "Outside US";
  return "Unknown";
}
