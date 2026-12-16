import { fetchDiscourseCategory } from "./discourse.ts";
import type { Connector } from "./types.ts";

export const bubbleConnector: Connector = {
  id: "bubble",
  label: "Bubble Forum",
  enabledEnv: "ENABLE_BUBBLE",
  async fetchCandidates(ctx) {
    return fetchDiscourseCategory({
      platform: "bubble",
      base: "https://forum.bubble.io",
      categoryPath: "/c/jobs-freelance/13.json",
      ctx,
      keepTitle: (title) =>
        /(?:^|\b)(?:available|seeking work|looking for work|for hire|freelance(?:r)? available)\b/i.test(title) ||
        (!/^(?:hiring|looking for (?:a |an )?.*(?:developer|engineer)|procuro|job)\b/i.test(title) &&
          /available|seeking|for hire|open to work|freelance/i.test(title)),
      candidateBiasTitle: /(?:available|seeking work|looking for work|for hire|freelance(?:r)? available)/i,
    });
  },
};
