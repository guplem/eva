import type { ThingsOwner } from "../../../../core/things/thing-scan.ts";

/** The Things of a folder of the person, or Eva's own work, which has its own folder (#1417). */
export type ThingPlace = { readonly folder: string } | { readonly owner: Extract<ThingsOwner, "eva"> };
