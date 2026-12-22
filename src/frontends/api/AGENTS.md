# Local API

- Listen on `127.0.0.1` only.
- Check `Host` and `Origin` on every request and every WebSocket upgrade.
- In `Bun.serve` `routes`, serve a file as a `Response`, never as `Bun.file`: the single executable refuses `Bun.file`.
- After you change the served files, run `bun run build:executable` and start `dist/eva` once. The CI smoke test does not load the web app.
- Bun closes a request after `idleTimeout` (255 seconds, the maximum). For a route that waits longer, answer true in `waitsLong` of its module.
- Put a new route and its schema in the file of its module in `routes/`. A new module also goes in the list `routeModules` of `local-api.ts`. Add each new route to `test/unit/frontends/api/route-table.test.ts`.
- A route that answers without the login (`browser-login.ts`, `widget-files.ts`) stays out of `routes/`: `local-api.ts` calls it at its place in the order of the checks.
- Keep `sandbox` without `allow-same-origin` in the policy of each answer that `widgetRoute` builds. It stops a script of a widget or a page from acting as the person. The stored XSS that CodeQL reports there (alert 23) is a false positive for this reason. `test/e2e/widget-origin.spec.ts` tries the attack from a widget.
