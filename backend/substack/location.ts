import { classifyLocation } from "../lib/location.ts";

export type SubstackLocationStatus = "confirmed_us" | "outside_us" | "unknown";

export function verifySubstackLocation(evidence: string) {
  const parsed = classifyLocation(evidence);
  // Time zone, employer HQ, and weak "US hours" mentions are not location proof.
  if (parsed.classification === "explicit_us" && (parsed.state || /\b(?:USA|United States)\b/i.test(evidence))) {
    return {
      status: "confirmed_us" as const,
      country: "United States",
      state: parsed.state,
      city: parsed.city,
      evidence: evidence.slice(0, 500),
    };
  }
  if (parsed.classification === "non_us") {
    return {
      status: "outside_us" as const,
      country: parsed.country,
      state: parsed.state,
      city: parsed.city,
      evidence: evidence.slice(0, 500),
    };
  }
  return {
    status: "unknown" as const,
    country: parsed.country,
    state: parsed.state,
    city: parsed.city,
    evidence: evidence ? evidence.slice(0, 500) : "",
  };
}

export function locationLabel(status: string) {
  if (status === "confirmed_us") return "Confirmed US";
  if (status === "outside_us") return "Outside US";
  return "Unknown";
}
