# Project Constitution (Project-specific)

> This file holds the project's non-negotiable principles. The shared principles are injected by the claude-dev-framework (cdf) plugin.

<!-- BEGIN resident -->
<!-- END resident -->

## 5. Immutable code structure rules

1. This Action is a single package. Dependency directions follow §2 of `docs/design/typescript-port.md`, and `.dependency-cruiser.cjs` fails the build when they are broken.
2. The diagram and the list of risky changes take the schema that the database returns as the source of truth. Do not add inference from names or declarations in a configuration file. The only exception is `ALTER TABLE ... RENAME TO` written in a migration.
3. Do not create files that only re-export other modules (barrels).

## 6. セキュリティ原則 (Security principles)

1. Never pass the contents of a PR (file names, table names, SQL) to a shell. Call git with an array of arguments.
2. Escape names before they go into the diagram or the comment. Output PNG only, and never let SVG leave the process.
3. Grant the Action only the `contents: write` and `pull-requests: write` permissions. In the Action, use `contents: write` only to write images to refs under `refs/er-diff-action/` (`docs/design/image-ref.md`), and add no path that writes to any other ref. The token comes from the input `github-token`, which defaults to `github.token`.
4. Do not put the schema or table names of torioki-yoyaku in this repository.
5. `.github/workflows/release.yml` is the one other writer of refs. With `contents: write`, it moves `refs/tags/v<major>` only for a published stable release that is on `main` and is the newest release of its major version. Add no other workflow that writes refs.

## 7. Quality gate

1. Run `pnpm run check` before submitting a change. It runs lint (Biome, dependency-cruiser, knip), type checking, tests, and the build. CI runs the same steps and also checks that `dist/` matches the build output.

## 8. Project-specific working rules

1. Write commit messages in English, in Conventional Commits format (`feat:`, `fix:`, `refactor:`, `chore:`, and so on).
2. Write everything in English: documents under `docs/`, the README, code comments, test names, and the text of PR comments.

## Tooling markers

The claude-dev-framework (cdf) tooling reads some of these documents by text. The items below keep a Japanese name, with an English translation next to it where the tool still matches, because changing them would silently disable the tooling. Do not translate them.

| Where | Kept as | Why |
| --- | --- | --- |
| Threat model section in a design document (`docs/design/*.md`) | `## 脅威モデル (Threat model)` | `/cdf:review` and the security reviewer find designs that have a threat model with `awk '/^## 脅威モデル/'`. Without the heading, the threat model check is skipped. |
| `docs/constitution.project.md`, the security principles section | `## 6. セキュリティ原則 (Security principles)` | The security reviewer looks the section up by the heading name 「セキュリティ原則」, not by number. |
| `docs/specs/index.md`, the updated-date column | `更新日` | docs-lint reads the date from the column with exactly this header to check that the index was updated with the document. |
| `docs/specs/**`, a criterion that is checked by hand | `AC-<n>（手動）:` | `ac-trace` accepts only this marker (full-width parentheses) for manual criteria. |

These are kept as they are, and the rest is in English: the `**Decision**` / `**Measured**` / `**Informational**` markers, the `AC-<n>` IDs, the `TM<n>` IDs, `DESIGN-<n>` IDs, and the numbered section headings that other documents refer to.
