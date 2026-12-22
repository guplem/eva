import type { LifeKind } from "../../shared/life-kinds.ts";
import { requireVault } from "../vault/vault-presence.ts";
import {
  discoverLifeEntities,
  readLifeEntity,
  redactLifeEntity,
  type LifeEntity,
  type LifeEntityDetail,
} from "./life-catalog.ts";

export interface LifeOptions {
  readonly vaultPath: string | null;
  readonly redact: (text: string) => string;
}

/** The entities of `Life/`, for the pages of the web app (#911). */
export class Life {
  private readonly options: LifeOptions;

  constructor(options: LifeOptions) {
    this.options = options;
  }

  /** The entities of one kind of `Life/`, for its page of the web app (#911). */
  entities(kind: LifeKind): LifeEntity[] {
    return discoverLifeEntities(requireVault(this.options.vaultPath), kind).map((entity) =>
      redactLifeEntity(entity, (text) => this.options.redact(text)),
    );
  }

  /** One entity of `Life/` with its text and files, or null when the id names none. */
  entity(kind: LifeKind, id: string): LifeEntityDetail | null {
    const entity = readLifeEntity(requireVault(this.options.vaultPath), kind, id);
    return entity === null ? null : redactLifeEntity(entity, (text) => this.options.redact(text));
  }
}
