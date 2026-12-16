const candidateSignals = [
  /seeking work/i,
  /available for hire/i,
  /available for work/i,
  /open to work/i,
  /open to opportunities/i,
  /looking for (?:a )?work\b/i,
  /looking for (?:a )?job\b/i,
  /looking for (?:a )?(?:full[- ]?time|part[- ]?time|contract|freelance)?(?:\s+\w+){0,3}\s+(?:opportunity|position|role|gig|job)\b/i,
  /looking for contracts?\b/i,
  /available for freelance/i,
  /independent contractor/i,
  /available immediately/i,
  /open to contract/i,
  /open to part[- ]?time/i,
  /who wants to be hired/i,
  /seeking freelancer\?/i,
  /\bfor hire\b/i,
  /\bi(?:'m| am) (?:a )?(?:available|open to|looking for (?:work|a (?:job|role|position)))/i,
  /\bavailable\b.*\b(hire|contract|freelance)/i,
];

const employerSignals = [
  /we are hiring/i,
  /we(?:'re| are) looking for/i,
  /join our team/i,
  /hiring developers?/i,
  /apply (?:here|now)/i,
  /job opening/i,
  /looking to hire/i,
  /seeking freelancer(?!\?)/i,
  /\bhiring:\b/i,
  /\bwe're hiring\b/i,
  /\bpositions? available\b/i,
  /\b(?:looking|searching) for (?:a |an )?(?:strong |senior |junior |mid(?:\/|\s)?senior |experienced )?(?:\w+\/)*(?:golang |go |react |python |bubble |full[- ]?stack |backend |frontend )?(?:developer|engineer|designer|freelancer)s?\b/i,
  /\b(?:need|needs|needed|want|seeking) (?:a |an )?(?:remote )?(?:developer|engineer|freelancer)\b/i,
  /\bprocuro (?:um |uma )?(?:desenvolvedor|developer|engineer)/i,
  /\bhiring (?:a |an )?/i,
  /\b(?:internship|intern) (?:role|position|opening)?\b.*\b(?:developer|engineer)\b/i,
  /\blooking for (?:a |an ).*(?:developer|engineer)s?\b(?!.*\b(?:role|position|opportunity|job)\b)/i,
];

const agencySignals = [/staffing agency/i, /\brecruit(?:er|ing) firm\b/i, /\btalent agency\b/i];
const recruiterSignals = [/\bi(?:'m| am) (?:a )?recruiter\b/i, /\brecruiting for\b/i];

export type RoleClass = "candidate" | "employer" | "agency" | "recruiter" | "uncertain";

export function classifyRole(text: string, title = ""): RoleClass {
  const blob = title + "\n" + text;
  const employer = employerSignals.some((re) => re.test(blob));
  const candidate = candidateSignals.some((re) => re.test(blob));
  if (agencySignals.some((re) => re.test(blob))) return "agency";
  if (recruiterSignals.some((re) => re.test(blob))) return "recruiter";

  // Title-only employer patterns (common on job boards)
  if (/^(?:hiring|job(?:s)?|we(?:'re| are) hiring)\b/i.test(title.trim())) return "employer";
  if (/\blooking for (?:a |an ).*(?:developer|engineer)s?\b/i.test(title) && !/\b(?:role|position|opportunity|job)\b/i.test(title)) {
    return "employer";
  }

  if (employer && !candidate) return "employer";
  if (candidate && !employer) return "candidate";
  if (employer && candidate) return "uncertain";
  if (/who wants to be hired|seeking work|forhire|for-hire|member profile|available for (?:hire|work|freelance)/i.test(title)) return "candidate";
  if (/hiring|job opening|we are looking|looking for a .*developer/i.test(title)) return "employer";
  return "uncertain";
}

export function availabilityFlags(text: string) {
  return {
    freelance: /freelance|independent contractor|contract(?:or|ing)?|hourly/i.test(text),
    contract: /contract|c2c|corp[- ]to[- ]corp/i.test(text),
    fullTime: /full[- ]?time|ft\b|permanent/i.test(text),
    partTime: /part[- ]?time|pt\b/i.test(text),
    remote: /remote|distributed|work from (?:home|anywhere)/i.test(text),
  };
}

/** Drop clear non-candidates; keep uncertain posts for manual review unless the title is an employer ask. */
export function shouldKeepRole(role: RoleClass, text = "", title = "") {
  if (role === "candidate") return true;
  if (role === "employer" || role === "agency" || role === "recruiter") return false;
  const heading = String(title || "").trim();
  if (/^(?:hiring\b|job opening\b|we(?:'re| are) (?:hiring|looking for)\b|procuro\b)/i.test(heading)) return false;
  if (/\blooking for (?:a |an ).*(?:developer|engineer)s?\b/i.test(heading) && !/\b(?:role|position|opportunity|job)\b/i.test(heading)) return false;
  const blob = heading + "\n" + text;
  // Keep self-description posts even without explicit "available for hire" wording.
  if (/\b(?:developer|engineer|software|programmer|devops|full[- ]?stack|backend|frontend|SWE|SDE)\b/i.test(blob)) return true;
  if (/github\.com\/|linkedin\.com\/in\/|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(blob)) return true;
  return candidateSignals.some((re) => re.test(blob));
}
