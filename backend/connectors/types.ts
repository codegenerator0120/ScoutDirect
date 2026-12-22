export type PlatformId =
  | "hackernews"
  | "elixir"
  | "golang"
  | "bubble"
  | "remote"
  | "devto"
  | "github"
  | "gitlab"
  | "substack"
  | "jobicy";

export type RawCandidate = {
  platform: PlatformId;
  externalId: string;
  username: string | null;
  fullName: string | null;
  title: string | null;
  headline: string | null;
  body: string;
  locationRaw: string | null;
  sourceUrl: string;
  postedAt: string | null;
  email: string | null;
  github: string | null;
  gitlab: string | null;
  linkedin: string | null;
  portfolio: string | null;
  resume: string | null;
  roleClass: "candidate" | "employer" | "agency" | "recruiter" | "uncertain";
  skillsText?: string;
  meta?: Record<string, unknown>;
};

export type ConnectorProgress = {
  platform: PlatformId;
  phase: "idle" | "running" | "done" | "error" | "stopped";
  message: string;
  fetched: number;
  saved: number;
  page: number;
  error: string | null;
};

export type ConnectorContext = {
  signal?: AbortSignal;
  onProgress?: (update: Partial<ConnectorProgress> & { platform: PlatformId }) => void;
  getJson: (url: string, options?: RequestInit) => Promise<any>;
  months?: number;
  maxPages?: number;
  db?: import("node:sqlite").DatabaseSync;
};

export type Connector = {
  id: PlatformId;
  label: string;
  enabledEnv: string;
  fetchCandidates: (ctx: ConnectorContext) => Promise<RawCandidate[]>;
};
