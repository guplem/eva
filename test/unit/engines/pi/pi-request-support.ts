/** One Assistant turn for a test of a part of the pi engine. */
import type { TurnRequest } from "../../../../src/shared/engine-port.ts";
import { defaultOutwardActionLevels } from "../../../../src/shared/outward-actions.ts";

export function piRequest(given: Partial<TurnRequest> = {}): TurnRequest {
  return {
    mode: "assistant",
    history: { kind: "new", engineSessionId: "session-1" },
    startFolder: "/demo-vault",
    projectFolder: null,
    prompt: "Hello",
    model: "opus",
    effort: null,
    appendSystemPrompt: null,
    pluginFolders: [],
    mcpServers: {},
    trusted: true,
    harnessMemory: true,
    folderHooks: true,
    fileWall: null,
    environment: { PATH: "/bin" },
    requestApproval: () => Promise.resolve("allow"),
    outwardActionLevels: () => defaultOutwardActionLevels,
    askQuestions: () => Promise.resolve("declined"),
    signal: new AbortController().signal,
    ...given,
  };
}
