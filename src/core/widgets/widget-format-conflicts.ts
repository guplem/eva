/** The formats that a widget writes, against the data that its folders hold already (#692). */
import type { FormatConflict } from "./data-formats.ts";
import type { WidgetAddress } from "./widget-address.ts";
import type { ApprovedPath } from "./widget-approvals.ts";
import type { WidgetManifest } from "./widget-contract.ts";
import type { WidgetCopies } from "./widget-copies.ts";
import type { WidgetFormats } from "./widget-formats.ts";
import { oneLine } from "./widget-prompt.ts";

/** The schema of each input with a path, read at the commit, by its path in the widget. */
export async function schemasAt(
  copies: Pick<WidgetCopies, "readAt">,
  address: WidgetAddress,
  commit: string,
  paths: readonly ApprovedPath[],
): Promise<Map<string, unknown>> {
  const schemas = new Map<string, unknown>();
  for (const approved of paths) {
    if (approved.schema === null || approved.path === null || schemas.has(approved.schema)) continue;
    const text = await copies.readAt(address, commit, approved.schema);
    try {
      if (text !== null) schemas.set(approved.schema, JSON.parse(text) as unknown);
    } catch {
      // The review refuses a schema that does not parse, so only a changed commit has one.
    }
  }
  return schemas;
}

/** The warning of each written input whose format conflicts with its folder (#692), or null. A read never conflicts. */
export function writeConflict(
  formats: WidgetFormats,
  id: string,
  manifest: WidgetManifest,
  paths: readonly ApprovedPath[],
  schemas: ReadonlyMap<string, unknown>,
): string | null {
  const conflicts = formats.conflictsOf(id, manifest.name, paths, schemas);
  const written = new Map(
    [...conflicts].filter(([input]) => paths.some((each) => each.input === input && each.access === "write")),
  );
  return written.size === 0 ? null : conflictText(manifest, written);
}

/** The warning of a conflict: each folder and field, and what the person can do. */
export function conflictText(
  manifest: WidgetManifest,
  conflicts: ReadonlyMap<string, readonly FormatConflict[]>,
): string {
  const lines = [...conflicts].map(([input, found]) => {
    const folder = manifest.inputs.find((candidate) => candidate.id === input)?.label ?? input;
    const fields = found.map((conflict) => `the field "${conflict.path}" is ${conflict.reason}`).join("; ");
    return `${folder}: ${fields}.`;
  });
  return oneLine(
    `${manifest.name} does not fit the data that the folder holds already. ${lines.join(" ")} Turn it on with read access only, or pick another folder.`,
  );
}
