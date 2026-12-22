/** A change that a page asks for on a Thing, and the problem that it can end with. */
import type { formOf } from "./thing-form.ts";

export type Problem = { readonly text: string; readonly changed: boolean } | null;

export type ThingChangeBody =
  | { readonly action: "edit" | "reject"; readonly form: ReturnType<typeof formOf> }
  | { readonly action: "complete" | "delete" | "restore" }
  | { readonly action: "uncomplete"; readonly at: string };
