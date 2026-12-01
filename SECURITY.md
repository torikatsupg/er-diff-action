# Security policy

## Supported versions

Only the latest 0.x release receives security fixes. Use the `v0` tag, or pin
the commit SHA of the latest release.

## Reporting a vulnerability

Use GitHub private vulnerability reporting: open the **Security** tab of
[torikatsupg/er-diff-action](https://github.com/torikatsupg/er-diff-action) and
choose **Report a vulnerability**, or go directly to
<https://github.com/torikatsupg/er-diff-action/security/advisories/new>.

Do not open a public issue or pull request for a vulnerability. Include the
affected version, what an attacker can do, and steps to reproduce.

## Security model

- The workflow token needs `contents: write` and `pull-requests: write`. The
  action writes and deletes only refs under `refs/er-diff-action/` (the stored
  diagram images) and one pull request comment.
- Migrations of the pull request run in an in-memory SQLite database or PGlite,
  which cannot reach files, the network or environment variables.
- Pull request content is never passed to a shell, and names are escaped before
  they are put into the diagram or the comment.
- The release workflow (`.github/workflows/release.yml`) is the only other
  writer. It runs when a maintainer publishes a release and moves only the
  `v<major>` tag, and only for the newest stable release on `main`.

Details are in the [README](README.md#permissions) and the design documents in
[`docs/design/`](docs/design/), including the
[threat model for image storage](docs/design/image-ref.md).
