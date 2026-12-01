---
id: DESIGN-0002
title: Store the ER diagram PNG in a dedicated ref and embed it in the comment
status: accepted
---

# Store the ER diagram PNG in a dedicated ref and embed it in the comment

## 1. Purpose and scope

Show the ER diagram as an image inside the PR comment (Issue #8). The PNG is stored in a dedicated ref of the repository, and the comment shows it as an `<img>`.

The user's workflow needs `contents: write`. The threats this permission adds, and their mitigations, are in the threat model section.

## 2. Layout

Each image gets one ref. The ref is `refs/er-diff-action/<name>`. The prefix is fixed in `IMAGE_REF_PREFIX` in `src/github/const.ts`. It is outside refs/heads and refs/tags, so it appears neither in the branch list nor in a normal clone.

The name is `<expiry>-pr<PR number>-<id>-r<run ID>-<attempt>`. For example, `20261208T100000Z-pr12-sqlite-r123456-1`. `IMAGE_REF_NAME` decides the format.

- The expiry is the same time as `expires` in the marker (`src/comment/marker.ts`), written without separators.
- The run ID and the attempt decide which of the images for the same PR and id was written first. A run that was created later has a larger run ID.

The ref points to a parentless commit that holds exactly one PNG. The file name is `pr<PR number>-<id>.png`.

## 3. Write steps and cleanup

`storeDiagram` in `src/github/imageRef.ts` writes in this order.

1. Create a blob, a tree, and a parentless commit, then create the ref with `createRef`.
2. List the refs under `refs/er-diff-action/` with `listMatchingRefs`, and delete each ref that meets either condition below. When deleting, ignore 404 and 422, because another job deleted the ref first.
   - The expiry in its name has passed.
   - It has the same PR and id as this run, and its run ID and attempt are smaller than this run's.
3. Return `<server>/<owner>/<repo>/raw/<commit SHA>/<file name>` as the URL.

The refs to delete are only those whose name matches the format and that meet one of the two conditions above. Refs of later runs stay, because their comments may already point to those images.

Jobs that run in parallel (SQLite and PostgreSQL on the same PR, or different PRs) create refs with different names, so they can run in parallel without locking. A ref is only created and never updated, so an existing ref is never overwritten.

If listing or deleting fails with an HTTP error, log a warning, stop the cleanup, and still return the image URL. Only old images stay, and the comment can still be shown.

## 4. URL

- The URL points to the commit SHA. The commit changes on every run, so the URL changes when you push again, and a stale diagram cached in the browser does not show.
- GitHub turns a `raw` URL on `github.com` into the `<img src>` as it is, without going through camo, so the viewer's own permissions apply when reading it.

## 5. When writing is not possible

When the image cannot be stored, `storeDiagram` logs the detailed reason with `core.warning`. It returns the reason (`IMAGE_FAILURE` in `src/comment/const.ts`) in place of the image. The comment is then written without a diagram, and the job still succeeds.

| Reason | When it applies |
| --- | --- |
| `NO_PERMISSION` | The GitHub API returned 403 or 404. A read-only token on a PR from a fork, or a token without `contents: write` |
| `ERROR` | The GitHub API returned any other HTTP error |

The marker is then written without `key`. `isUpToDate` never matches a marker without a key, so after you fix the permission and re-run, the diagram is redrawn even when the migrations are the same.

An exception that is not an HTTP error is a bug in the code, so it is rethrown and fails the job.

## 6. Comment body

- When the image was stored, show exactly one line: `<a href="URL"><img src="URL" alt="ER diagram" width="W" height="H"></a>`.
- When it could not be written, show one line at the diagram's position that says how to fix it (`describeImageFailure` in `src/comment/body.ts`). For `NO_PERMISSION`, it says that the workflow needs `contents: write`.
- The embedded diagram is shown at a size that keeps its aspect ratio and fits in `IMAGE_BOX` (an 800 × 360 box, in `src/comment/const.ts`). It is never enlarged. Opening the link shows the PNG at its original size.
- The diagram's position holds only the one image line. How to read the diagram is in the "The diagram" section of the README.
- An image past its expiry is redrawn on the next push or re-run. Until then the image does not show, and the alt text "ER diagram" appears.

## 7. Modules

Dependency directions follow §2 of DESIGN-0001 (`typescript-port.md`).

- Writing and cleaning up images lives in `src/github/imageRef.ts`. Only `src/github` touches the GitHub API.
- `src/comment/body.ts` receives only the image URL and size, or the reason it could not be written. How the image is stored stays inside `src/github/imageRef.ts`.
- `src/run.ts` passes the result of `storeDiagram` (`StoredDiagram` in `src/comment/type.ts`) to `src/github/publish.ts`, which writes the comment.

## 8. Out of scope

- Pushing with the git CLI is not used. This avoids putting a token in the runner's git configuration.
- Writing to refs outside `refs/er-diff-action/`, and updating a ref, are not used. The Action only creates and deletes image refs, so that no path can break other refs.
- Collecting images in one dedicated branch is not used. It would show up in the branch list and in clones, and parallel jobs would need locking when they write.
- Splitting rendering and writing into separate jobs is not used. The user's workflow would need two jobs and a way to pass the PNG between them (the remaining risk is accepted in TM1).
- A `raw.githubusercontent.com` URL is not used. The image of a private repository would not show in the comment.
- A setting to not write images is not used. If you do not pass `contents: write`, the comment has no diagram.
- Changing the look of the diagram, and adding a legend or a sentence about image expiry to the diagram, are not included. This design decides only where the image is stored and how it is embedded.

## 脅威モデル (Threat model)

This design gives the Action's token `contents: write`, and creates and deletes refs in the repository. The permissions, the output destination, and the input path (the names of existing refs) change, so it has a threat model. The threats of the part that reads the PR's SQL and runs it on a database are in the threat model of DESIGN-0001 and are not repeated here.

### Assets

| Asset | Property to protect | Location |
| --- | --- | --- |
| `contents: write` of `GITHUB_TOKEN` | Integrity | `permissions` of the job, the Action's process |
| Repository refs (branches, tags, refs of other tools) | Integrity | GitHub |
| The image the comment points to | Availability | A ref under `refs/er-diff-action/` |
| The image of the diagram | Confidentiality | A ref under `refs/er-diff-action/` |

### Trust boundaries

| ID | Boundary | Data that crosses | Direction |
| --- | --- | --- | --- |
| B1 | PR → the Action's process | Migration SQL (it flows in the same process as the write token) | Inbound |
| B2 | Action → GitHub Git Data API | PNG, tree, commit, creating and deleting refs | Outbound |
| B3 | GitHub ref list → Action | Names of refs under `refs/er-diff-action/` | Inbound |
| B4 | Image ref → the viewer's browser | PNG | Outbound |

### Threats and mitigations

| ID | Boundary | Class | Threat | Mitigation | Principle | Remaining risk |
| --- | --- | --- | --- | --- | --- | --- |
| TM1 | B1 | E | SQL from the PR reads the write token in the same process and rewrites the default branch or similar | SQL runs where it cannot reach files, the network, or environment variables (TM1 and TM2 of DESIGN-0001). PRs from forks get a read-only token. It runs only on the `pull_request` event | P1, P3 | If an engine hole is used to escape, the token is exposed. A person who can open a PR from the same repository already has write access, so this is accepted. Protecting the default branch is left to the user |
| TM2 | B2 | T | Rewrite or delete a ref other than an image ref | Ref names are built in one place, `buildImageRef` in `imageRef.ts`, under `IMAGE_REF_PREFIX`. Ref operations are only create and delete | P1, P5 | The token itself can write other refs too. GitHub permissions cannot be narrowed per ref |
| TM3 | B2 | T | A crafted id or PR number points the ref name or the tree path somewhere else | The id is validated by `MARKER_ID` (an id that contains `..` is rejected at input), and the PR number and run ID are integers. The built name is checked with `IMAGE_REF_NAME`, and written only if it matches | P8 | None |
| TM4 | B3 | T | A person with write access puts a ref under `refs/er-diff-action/` and makes the Action delete it | Only refs whose names match the format are deleted | P4, P8 | A ref whose name matches the format is deleted as expired or as an old run. A person who can create one already has write access |
| TM5 | B2 | D | Cleanup in another job deletes the image the comment points to | Only expired images, and images of earlier runs for the same PR and id, are deleted. Parallel jobs write to different refs | P4 | If an earlier run writes its comment after a later run, the later run has already deleted that comment's image. This rarely happens with `cancel-in-progress` in `concurrency` and is fixed by the next push, so it is accepted |
| TM6 | B2 | D | Refs and images pile up and the repository keeps growing | Every write deletes expired images and images of old runs | P2 | If `listMatchingRefs` is unavailable, they stay (a warning is logged). The number of refs within the expiry grows with the number of runs |
| TM7 | B4 | I | The image of a public repository is visible to people who are not logged in | Accepted | — | The diagram is built from the PR's migrations, and people who can read the PR can already see them |
| TM8 | B2 | I | Images stay in a place where they cannot be seen | Accepted | — | Refs do not show in the UI, so this is easy to miss, and deleting by hand needs the API or `git push --delete`. `git clone --mirror` fetches them. A deleted image can be read by SHA until GitHub removes it |

These classes did not apply.

- S, T, R, I, D of B1: Covered by the threat model of DESIGN-0001.
- S, R of B2: GitHub authenticates writes by the token, and creating and deleting refs are recorded in the run log.
- S, R, I, D, E of B3: The names that are read are used only to delete refs that match the format.
- S, T, R, D, E of B4: GitHub serves the image with the viewer's permissions.
