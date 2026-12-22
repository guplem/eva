/** The schemas that more than one module reads. The schema of one module lives in its route file. */
import { z } from "zod";

export const engineSchema = z.enum(["claude-code", "pi"]);
/** A project file is a note: 1 MB is far more than one needs. */
export const projectFileSchema = z.object({ version: z.string().min(1), text: z.string().max(1_000_000) });
export const vaultFilePathSchema = z.object({ path: z.string() });
export const widgetReleaseSchema = z.object({ tokens: z.array(z.string().max(100)).max(100) });
