/**
 * The services of the core: each class does the work of one subject, and `eva.ts` joins them. The parts that several
 * services share, such as `LiveSettings`, `SessionManager` and `VaultUpkeep`, are not in this list.
 */
const services = [
  "alerts/(engine-alerts|machine-relay|problems|push-alerts)",
  "engine-install/tools",
  "files/(files|search-index)",
  "google/google-connection",
  "instance/(housekeeping|hub-role)",
  "life/life",
  "location/location",
  "migrations/vault-migrations",
  "pages/page-keeper",
  "projects/(projects|trusted-repositories)",
  "remote-access/phone-access",
  "sessions/(chats|explanations|scheduled-chats)",
  "settings/eva-settings",
  "setup/(connection-checks|engine-logins|setup)",
  "shell-sandbox/shell-walls",
  "things/(eva-work|thing-calendar-keeper|things)",
  "updates/(engine-updates|updates)",
  "vault/(essential-places|github-connection|personal-facts|secret-notices|structure-upgrades|template-parts)",
  "voice/voice",
];
const servicePath = `^src/core/(${services.join("|")})\\.ts$`;

/** Enforces the source layers and the borders of the modules (the Architecture section of AGENTS.md). */
module.exports = {
  forbidden: [
    {
      name: "shared-imports-nothing-of-ours",
      comment: "src/shared is the kernel: types, errors, seams. It never imports another layer.",
      severity: "error",
      from: { path: "^src/shared/" },
      to: { path: "^src/(core|engines|frontends)/" },
    },
    {
      name: "core-imports-only-shared",
      comment: "The core never knows which engine or front end exists.",
      severity: "error",
      from: { path: "^src/core/" },
      to: { path: "^src/(engines|frontends)/" },
    },
    {
      name: "engines-import-only-shared",
      comment: "An engine adapter implements the engine port from src/shared and nothing else.",
      severity: "error",
      from: { path: "^src/engines/" },
      to: { path: "^src/(core|frontends)/" },
    },
    {
      name: "engines-stay-apart",
      comment: "One engine adapter never imports another.",
      severity: "error",
      from: { path: "^src/engines/([^/]+)/" },
      to: { path: "^src/engines/", pathNot: "^src/engines/$1/" },
    },
    {
      name: "frontends-never-import-engines",
      comment: "A front end never names an engine.",
      severity: "error",
      from: { path: "^src/frontends/" },
      to: { path: "^src/engines/" },
    },
    {
      name: "only-main-wires",
      comment: "Only src/main.ts imports across every layer.",
      severity: "error",
      from: { path: "^src/", pathNot: "^src/main\\.ts$" },
      to: { path: "^src/main\\.ts$" },
    },
    {
      name: "core-modules-never-import-eva",
      comment: "Eva joins the modules, so no module knows her. Take what you need through the options.",
      severity: "error",
      from: { path: "^src/core/", pathNot: "^src/core/eva(-options|-status)?\\.ts$" },
      to: { path: "^src/core/eva(-options|-status)?\\.ts$" },
    },
    {
      name: "services-stay-apart",
      comment:
        "A service of the core never imports another one. Take a callback in the options, and join them in eva.ts.",
      severity: "error",
      from: { path: servicePath },
      to: { path: servicePath },
    },
    {
      name: "api-route-modules-stay-apart",
      comment: "The routes of one module never import those of another. Shared code goes beside local-api.ts.",
      severity: "error",
      from: { path: "^src/frontends/api/routes/" },
      to: { path: "^src/frontends/api/routes/", pathNot: "/route-module\\.ts$" },
    },
    {
      name: "client-ui-knows-no-feature",
      comment: "client/ui/ holds parts for every page. A part that knows a feature goes in the folder of the feature.",
      severity: "error",
      from: { path: "^src/frontends/web/client/ui/" },
      to: { path: "^src/frontends/web/client/", pathNot: "^src/frontends/web/client/ui/" },
    },
    {
      name: "client-text-knows-no-feature",
      comment: "client/text/ shows and edits text for every page, so it uses only the base folders.",
      severity: "error",
      from: { path: "^src/frontends/web/client/text/" },
      to: { path: "^src/frontends/web/client/", pathNot: "^src/frontends/web/client/(api|text|ui)/" },
    },
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
  },
};
