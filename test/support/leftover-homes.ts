import { existsSync, readdirSync, rmSync } from "node:fs";

/**
 * Fails when a removed home folder exists again. Work that Eva started and no teardown waited for
 * writes its state later, and so makes the folder again. Call it in an `afterAll`.
 */
export function refuseLeftoverHomes(homes: readonly string[]): void {
  const left = homes.filter((folder) => existsSync(folder));
  const files = left.flatMap((folder) => readdirSync(folder, { recursive: true, encoding: "utf8" }));
  for (const folder of left) rmSync(folder, { recursive: true, force: true });
  if (left.length > 0) throw new Error(`Eva wrote to a home after the end of its test: ${files.join(", ")}`);
}
