/**
 * The folders of a new vault, with what each one is for, in words for the person. Setup shows them
 * before it creates the vault. The web page imports this file, so it must stay free of Node modules.
 * The vault's `AGENTS.md` is the map for agents; a test keeps the two lists aligned.
 */
export interface VaultFolder {
  readonly path: string;
  readonly purpose: string;
}

export const vaultFolders: readonly VaultFolder[] = [
  { path: "Principles", purpose: "Your values, mantras and philosophy." },
  { path: "Methods", purpose: "Your own ways to do or decide things." },
  { path: "Toolbox", purpose: "Things to copy and use: commands, scripts, prompts and cheat sheets." },
  { path: "Library", purpose: "Explanations that you want to keep." },
  {
    path: "Life",
    purpose: "Your life: the basics about you, and your cases, inventory, people, pets, periods, health and diary.",
  },
  { path: "Projects", purpose: "Things you build, such as an app or a book, and Eva's specialists." },
  { path: ".eva", purpose: "Your rules and skills for Eva. Not notes: keep this folder." },
];

/** Eva needs the places of `src/core/vault/vault-places.ts`, so the hint offers to remove only the other folders (#1183). */
export const vaultFoldersHint =
  "Eva needs .eva, Projects, the About me note and the Life folders of cases, people, inventory, pets and periods. To remove any other folder, or to add one later, ask Eva. She also updates the map of the vault in AGENTS.md.";
