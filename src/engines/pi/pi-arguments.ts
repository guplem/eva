import { join } from "node:path";
import type { TurnRequest } from "../../shared/engine-port.ts";

export interface PiArgumentInputs {
  /** Null for a subagent's turn, which nobody continues (#824). */
  readonly sessionFile: string | null;
  readonly sessionsFolder: string;
  readonly extensionFile: string;
  /** Eva's wrap of each shell command in the sandbox, in a walled Project chat (#759). */
  readonly shellWrapExtensionFile: string | null;
  /** Eva's MCP bridge, when the turn has MCP servers. */
  readonly mcpExtensionFile: string | null;
  /** Eva's filter of the instruction files above a Project chat's project folder. */
  readonly contextExtensionFile: string | null;
  /** Eva's question form tool, in an Assistant chat. */
  readonly questionExtensionFile: string | null;
  /** Eva's subagent tool, in an Assistant chat that is not itself a subagent. */
  readonly subagentExtensionFile: string | null;
  readonly promptFile: string | null;
  readonly model: string | null;
}

/** The pi command line for one turn (contract-tested like the Claude Code options). */
export function buildPiArguments(request: TurnRequest, inputs: PiArgumentInputs): string[] {
  const args = [
    "--mode",
    "rpc",
    // A model call and a subagent are never continued, so their text must not stay on disk.
    ...(request.mode === "model-call" || inputs.sessionFile === null
      ? ["--no-session"]
      : // Always a path: a bare name makes pi search every project and ask y/N on stdin.
        ["--session", inputs.sessionFile, "--session-dir", inputs.sessionsFolder]),
    // No update check or telemetry at each start.
    "--offline",
    "-e",
    inputs.extensionFile,
  ];
  // Right after the approval: a call that it blocks is never wrapped, and Eva's other extensions see the wrap.
  if (inputs.shellWrapExtensionFile !== null) args.push("-e", inputs.shellWrapExtensionFile);
  if (inputs.mcpExtensionFile !== null) args.push("-e", inputs.mcpExtensionFile);
  if (inputs.contextExtensionFile !== null) args.push("-e", inputs.contextExtensionFile);
  if (inputs.questionExtensionFile !== null) args.push("-e", inputs.questionExtensionFile);
  if (inputs.subagentExtensionFile !== null) args.push("-e", inputs.subagentExtensionFile);
  if (inputs.model !== null) args.push("--model", inputs.model);
  // pi has no level above `xhigh`, so Max asks for pi's highest level.
  if (request.effort !== null) args.push("--thinking", request.effort === "max" ? "xhigh" : request.effort);
  if (request.mode === "model-call") {
    // Eva's own extension still loads with `-e`, so a tool that still appears gets a refusal.
    args.push("--no-extensions", "--no-tools", "--no-skills", "--no-prompt-templates", "--no-context-files");
    if (inputs.promptFile !== null) args.push("--system-prompt", inputs.promptFile);
  } else if (request.mode === "assistant") {
    // Assistant mode has no hooks; pi's hooks are extensions. Eva's own extension still loads.
    args.push("--no-extensions");
    if (inputs.promptFile !== null) args.push("--append-system-prompt", inputs.promptFile);
    for (const folder of request.pluginFolders) args.push("--skill", join(folder, "skills"));
  } else if (!request.trusted || !request.folderHooks) {
    // Project mode on an untrusted clone, or a specialist: none of the folder's own extensions.
    // pi keeps no memory of its own, so `harnessMemory` changes nothing here.
    args.push("--no-extensions");
  }
  return args;
}
