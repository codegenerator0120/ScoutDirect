export function normalizeGithub(value: string) {
  let token = String(value || "").trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
  if (!token) return "";
  token = token.replace(/^github\.com\//i, "").split(/[/?#]/)[0];
  if (!token || /^(orgs|topics|search|features|settings|marketplace|sponsors|users)$/i.test(token)) return "";
  return "github.com/" + token;
}

export function normalizeGitlab(value: string) {
  let token = String(value || "").trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
  if (!token) return "";
  token = token.replace(/^gitlab\.com\//i, "").split(/[/?#]/)[0];
  if (!token || /^(users|explore|help|api)$/i.test(token)) return "";
  return "gitlab.com/" + token;
}

export function normalizeLinkedin(value: string) {
  let token = String(value || "").trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
  if (!token) return "";
  token = token.replace(/^[a-z]{2,3}\.linkedin\.com\//i, "linkedin.com/").replace(/^linkedin\.com\/in\//i, "").replace(/^linkedin\.com\//i, "").split(/[/?#]/)[0];
  if (!token) return "";
  return "linkedin.com/in/" + decodeURIComponent(token).toLowerCase();
}

const trackingParams = /^(utm_|ref$|ref_|fbclid$|gclid$|mc_cid$|mc_eid$|igshid$)/i;

export function normalizeUrl(value: string) {
  try {
    const url = new URL(String(value || "").trim().replace(/[),.;\]]+$/g, ""));
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (trackingParams.test(key)) url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return "";
  }
}

export function githubUsername(value: string) {
  const normalized = normalizeGithub(value);
  return normalized ? normalized.replace(/^github\.com\//i, "") : "";
}

export function gitlabUsername(value: string) {
  const normalized = normalizeGitlab(value);
  return normalized ? normalized.replace(/^gitlab\.com\//i, "") : "";
}
