import { fetchDiscourseCategory } from "./discourse.ts";
import type { Connector } from "./types.ts";

export const golangConnector: Connector = {
  id: "golang",
  label: "Golang Bridge",
  enabledEnv: "ENABLE_GOLANG",
  async fetchCandidates(ctx) {
    return fetchDiscourseCategory({
      platform: "golang",
      base: "https://forum.golangbridge.org",
      categoryPath: "/c/jobs/8.json",
      ctx,
      keepTitle: (title) =>
        /seeking|available for|looking for (?:work|a (?:job|role|position|opportunity))|for hire|open to work/i.test(title) ||
        (!/^(?:hiring:|looking for (?:a |an )?(?:strong |senior |junior )?.*(?:developer|engineer))/i.test(title) &&
          /available|seeking|for hire|open to/i.test(title)),
      candidateBiasTitle: /seeking work|available for|looking for (?:work|a (?:job|role|position|opportunity))|for hire|open to work/i,
    });
  },
};
