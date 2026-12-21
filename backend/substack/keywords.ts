export const substackKeywords = [
  "Software Engineering",
  "Web Development",
  "Full Stack Development",
  "Backend Engineering",
  "Frontend Engineering",
  "Python",
  "JavaScript",
  "TypeScript",
  "React",
  "Node.js",
  "Java",
  "C#",
  ".NET",
  "Golang",
  "Rust",
  "C++",
  "Artificial Intelligence",
  "Machine Learning",
  "LLM",
  "Data Engineering",
  "AWS",
  "Azure",
  "Google Cloud",
  "Kubernetes",
  "Docker",
  "DevOps",
  "System Design",
  "Distributed Systems",
  "Cybersecurity",
  "Open Source",
];

export const substackRoles = [
  "Software Engineer",
  "Senior Software Engineer",
  "Staff Software Engineer",
  "Principal Engineer",
  "Full Stack Developer",
  "Frontend Developer",
  "Backend Developer",
  "Mobile Developer",
  "Python Developer",
  "JavaScript Developer",
  "TypeScript Developer",
  "Data Engineer",
  "AI Engineer",
  "Machine Learning Engineer",
  "DevOps Engineer",
  "Cloud Engineer",
  "Cybersecurity Engineer",
  "Software Architect",
  "Independent Software Consultant",
  "Freelance Software Developer",
  "Engineering Manager",
];

const unrelated = /\b(recipe|cookbook|poetry|novelist|fashion blog|travel blog|parenting|horoscope|crypto signals|onlyfans)\b/i;

export function matchKeywords(text: string, keywords = substackKeywords) {
  const blob = String(text || "");
  return keywords.filter((keyword) => {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
    const re = new RegExp("(?<![A-Za-z0-9])" + escaped + "(?![A-Za-z0-9])", "i");
    return re.test(blob);
  });
}

export function detectRole(text: string) {
  const blob = String(text || "");
  for (const role of substackRoles) {
    const re = new RegExp("\\b" + role.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i");
    if (re.test(blob)) return role;
  }
  if (/\bdata engineering\b/i.test(blob)) return "Data Engineer";
  if (/\b(software engineer|full[- ]?stack|backend|frontend|devops|machine learning|data engineer)\b/i.test(blob)) {
    return "Software Engineer";
  }
  return null;
}

export function isTechnicalProfile(text: string) {
  const blob = String(text || "");
  if (unrelated.test(blob) && !detectRole(blob) && !matchKeywords(blob).length) return false;
  return Boolean(
    detectRole(blob) ||
      matchKeywords(blob).length >= 2 ||
      (matchKeywords(blob).length >= 1 && /\b(software|engineer|engineering|developer|programmer|pipeline|backend|frontend)\b/i.test(blob)) ||
      /\b(software|engineer|developer|programmer)\b/i.test(blob),
  );
}

export function statedAvailability(text: string) {
  const blob = String(text || "");
  if (/\b(available for (?:hire|work|freelance)|open to work|seeking work|open to opportunities)\b/i.test(blob)) {
    return "available";
  }
  return null;
}

export function detectCompany(text: string) {
  const match = String(text || "").match(/\b(?:at|@)\s+([A-Z][A-Za-z0-9&.+-]{1,40})\b/);
  return match ? match[1] : null;
}
