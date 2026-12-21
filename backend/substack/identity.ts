export type IdentityStatus = "confirmed" | "possible_match" | "unverified";

function tokens(value: string) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 1);
}

function namesOverlap(a: string, b: string) {
  const left = new Set(tokens(a));
  const right = tokens(b);
  if (!left.size || !right.length) return false;
  const hits = right.filter((part) => left.has(part));
  return hits.length >= Math.min(2, right.length);
}

export function verifyIdentity(input: {
  fullName?: string | null;
  username?: string | null;
  bio?: string | null;
  skills?: string[];
  githubUrl?: string | null;
  linkedinUrl?: string | null;
  websiteUrl?: string | null;
  githubName?: string | null;
  githubBio?: string | null;
  websiteText?: string | null;
}) {
  const evidence: string[] = [];
  let score = 0;
  const bio = String(input.bio || "");
  const skills = input.skills || [];

  if (input.githubUrl && bio.toLowerCase().includes("github.com/")) {
    score += 2;
    evidence.push("Substack text links to GitHub");
  }
  if (input.linkedinUrl && /linkedin\.com\/in\//i.test(bio)) {
    score += 2;
    evidence.push("Substack text links to LinkedIn");
  }
  if (input.websiteUrl && bio.includes(input.websiteUrl.replace(/^https?:\/\//, ""))) {
    score += 1;
    evidence.push("Substack text links to a professional website");
  }
  if (input.fullName && input.githubName && namesOverlap(input.fullName, input.githubName)) {
    score += 2;
    evidence.push("Professional names match");
  }
  if (input.githubBio && skills.some((skill) => input.githubBio!.toLowerCase().includes(skill.toLowerCase()))) {
    score += 1;
    evidence.push("Technical specialties overlap");
  }
  if (input.websiteText && input.fullName && namesOverlap(input.fullName, input.websiteText.slice(0, 200))) {
    score += 1;
    evidence.push("Website text mentions the same professional name");
  }
  if (input.username && input.githubUrl && input.githubUrl.toLowerCase().endsWith("/" + input.username.toLowerCase()) && score < 2) {
    evidence.push("Username match alone is not enough to confirm identity");
  }

  let status: IdentityStatus = "unverified";
  if (score >= 4) status = "confirmed";
  else if (score >= 2) status = "possible_match";

  return { status, evidence: evidence.join("; ") || "No cross-source identity evidence", score };
}
