import { bubbleConnector } from "./bubble.ts";
import { devtoConnector } from "./devto.ts";
import { elixirConnector } from "./elixir.ts";
import { githubConnector } from "./github.ts";
import { gitlabConnector } from "./gitlab.ts";
import { golangConnector } from "./golang.ts";
import { hackernewsConnector } from "./hackernews.ts";
import { jobicyConnector } from "./jobicy.ts";
import { remoteConnector } from "./remote.ts";
import { substackConnector } from "./substack.ts";
import type { Connector, PlatformId } from "./types.ts";

export const connectors: Connector[] = [
  hackernewsConnector,
  elixirConnector,
  golangConnector,
  bubbleConnector,
  remoteConnector,
  devtoConnector,
  githubConnector,
  gitlabConnector,
  substackConnector,
  jobicyConnector,
];

export function enabledConnectors(ids?: PlatformId[]) {
  return connectors.filter((connector) => {
    if (ids && !ids.includes(connector.id)) return false;
    const flag = process.env[connector.enabledEnv];
    if (flag == null || flag === "") return true;
    return !["0", "false", "off", "no"].includes(String(flag).toLowerCase());
  });
}

export function listPlatforms() {
  return connectors.map((connector) => ({
    id: connector.id,
    label: connector.label,
    enabled: enabledConnectors([connector.id]).length > 0,
    enabledEnv: connector.enabledEnv,
  }));
}
