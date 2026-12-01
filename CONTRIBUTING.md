# Contributing

Thank you for helping with er-diff-action. By taking part you agree to follow
the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems as
described in [SECURITY.md](SECURITY.md), not in public issues.

## Reporting bugs and proposing features

- Search the [existing issues](https://github.com/torikatsupg/er-diff-action/issues) first.
- Open an issue with the bug report or feature request form. For a bug, include
  the action version (tag or SHA), the dialect, your workflow snippet, a
  migration excerpt or minimal reproduction, and the comment or log output.
- For anything larger than a small fix (new inputs, new databases, changes to
  the diagram or the comment), open an issue and agree on the approach before
  you write code.

## Development setup

Use the Node.js version in [`.tool-versions`](.tool-versions), then:

```sh
pnpm install
pnpm run check   # lint, type check, tests and build; CI runs this
```

Run `pnpm run check` before you open a pull request. Other scripts are listed
in the [Development section of the README](README.md#development).

## `dist/` must be committed

The action runs the bundle in `dist/`, so a change to the source needs a
rebuild:

```sh
pnpm run build
git add dist/
```

CI fails when `dist/` is out of date. This also applies to dependency update
pull requests (Dependabot): rebuild `dist/` and push it to the branch.

## Code and docs

- Coding standards: [`docs/coding-standards.md`](docs/coding-standards.md).
- Design documents are in [`docs/design/`](docs/design/) and specifications in
  [`docs/specs/`](docs/specs/). For a behavior change, update the matching
  document and the README.

## Commits and pull requests

- Write commit messages in English, as
  [Conventional Commits](https://www.conventionalcommits.org/): `feat:`,
  `fix:`, `docs:`, `build:`, `test:`, `refactor:`, `chore:`, `ci:`.
- Keep a pull request to one topic and describe what changed and why. Link the
  issue it closes.
- Pull requests from forks: the demo workflow is skipped for them, because
  GitHub gives their runs a read-only token and the comment cannot be written.
  CI still runs. A maintainer can check the demo by pushing the branch to this
  repository.
