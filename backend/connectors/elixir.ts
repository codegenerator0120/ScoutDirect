import { fetchDiscourseCategory } from "./discourse.ts";
import type { Connector } from "./types.ts";

export const elixirConnector: Connector = {
  id: "elixir",
  label: "Elixir Forum",
  enabledEnv: "ENABLE_ELIXIR",
  async fetchCandidates(ctx) {
    return fetchDiscourseCategory({
      platform: "elixir",
      base: "https://forum.elixirforum.com",
      categoryPath: "/c/jobs-member-profiles/member-profiles/51.json",
      ctx,
      candidateBiasTitle: /available|seeking|hire|profile|work/i,
    });
  },
};
