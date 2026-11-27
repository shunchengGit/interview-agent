# Upstream

`apps/desktop` and `services/relay` were imported once from Meetingly and are now
maintained here. There is no git link to upstream: changes from Meetingly are not
merged automatically. When an upstream fix is worth having, port it by hand and add a
line to the log below.

## Import

| | |
|---|---|
| Source | https://github.com/iskandaryv/meetingly-ai |
| Commit | `fba3a2e43eb077a01409373553e44189d68d10b2` (2026-11-13) |
| License | Apache-2.0 |
| Method | `git archive` of that commit, committed tree only |

Uncommitted local experiments in the original checkout (`app/electron/lan/`,
`app/src/lib/echo.ts` and related edits) were **not** imported.

## Path mapping

| Upstream | Here |
|---|---|
| `app/` | `apps/desktop/` |
| `relay/` | `services/relay/` |
| `docs/`, `README*.md` | `docs/upstream/` (reference only) |
| `LICENSE` | `LICENSE` |
| `.github/` | `.github/` (paths updated) |

Changes made only to fit this layout, with no behavior change:

- `.gitignore`, `.github/dependabot.yml`, `.github/workflows/*.yml`: paths rewritten to the table above.
- `.github/workflows/ui-test.yml`: removed the `v1.2.0` regression-control job, which reads upstream tag history that is not in this repository.

## Required before the first release

These are still upstream values and must be replaced:

- Product name, `appId` (`com.aiprimetech.meetingly`), icons, author and homepage in `apps/desktop/package.json`.
- Hard-coded endpoints in `apps/desktop/shared/relay.ts` and `apps/desktop/shared/cloud.ts`.
- The `APP_TOKEN` shipped inside the client (`apps/desktop/shared/relay.ts`). Replace with a short-lived token issued by `services/api` after login.
- Update feed URL (`publish.url` in `apps/desktop/package.json`).

## Ported fixes

| Date | Upstream commit | What |
|---|---|---|
| | | |
