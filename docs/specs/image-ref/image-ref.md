# Embedding the ER diagram in the PR comment

- Date: 2026-12-01
- Status: accepted
- Category: comment
- Related design: docs/design/image-ref.md
- Related ADR: none

## Overview

Show the ER diagram as an image in the PR comment. The image is stored in a ref under `refs/er-diff-action/` of the repository. The user's workflow needs `contents: write`. When the image cannot be stored, the comment has one line in place of the diagram and no diagram.

## Background

Issue #8 asks to show the ER diagram directly inside the PR comment. To show a diagram in a comment, GitHub needs a URL it can read as an `<img>`. A URL that points to the SHA of a commit stored in a ref can be read with the viewer's own permissions, so the diagram also shows in a private repository. Storing it on a branch would make it appear in the branch list and in clones.

## Functional requirements

### FR-1: Embedding the diagram

- Description: When the image was stored, the comment shows the diagram as an `<img>`.
- Priority: Must
- Acceptance criteria:
  - [ ] AC-1: The comment has one line with an `<img>` (alt is `ER diagram`) wrapped in a link to the image URL
  - [ ] AC-2: The diagram is shown at a size that keeps its aspect ratio and fits in an 800 × 360 box, and a diagram smaller than the box is not enlarged
  - [ ] AC-3: The comment has no paragraph for the color legend and no sentence about image expiry
  - [ ] AC-21: Even if the image URL contains `"` or `<`, it does not break out of the HTML attribute

### FR-2: Where the image is stored

- Description: For each image, create one ref under `refs/er-diff-action/`.
- Priority: Must
- Acceptance criteria:
  - [ ] AC-4: The image is stored in a parentless commit that a ref under `refs/er-diff-action/` points to
  - [ ] AC-5: The image URL is `<server>/<owner>/<repo>/raw/<commit SHA>/pr<PR number>-<id>.png`
  - [ ] AC-6: The image expires after the number of days given by the input `retention-days` (default 7)

### FR-3: Cleaning up old images

- Description: Every time an image is written, delete the refs of images that are no longer needed.
- Priority: Must
- Acceptance criteria:
  - [ ] AC-7: Delete the refs of images that are past their expiry
  - [ ] AC-8: Delete the refs of images of earlier runs for the same PR and id
  - [ ] AC-9: Keep the refs of images of later runs for the same PR and id, because their comments may already point to those images
  - [ ] AC-10: Keep the refs of images of other PRs or other ids, and refs whose names do not match the format
  - [ ] AC-11: Even if another job already deleted an image ref, the job does not fail and shows the diagram
  - [ ] AC-12: Even if listing or deleting old images fails with an HTTP error, log a warning and show the diagram

### FR-4: When the image cannot be stored

- Description: When GitHub refuses the write or returns an error, write the comment with one line at the diagram's position that says how to fix it, and leave the rest unchanged.
- Priority: Must
- Acceptance criteria:
  - [ ] AC-13: When GitHub returns 403 or 404, one line that says `contents: write` is needed appears at the diagram's position, and no `<img>` appears
  - [ ] AC-14: When GitHub returns any other HTTP error, one line that asks to re-run appears at the diagram's position, and no `<img>` appears
  - [ ] AC-15: When the write fails, the job does not fail and the reason goes to a warning
  - [ ] AC-16: When an exception that is not an HTTP error occurs, the job fails
  - [ ] AC-17: A comment whose diagram could not be stored is redrawn on a re-run, even when the migrations are the same

### FR-5: Validating the input `id`

- Description: `id` goes into the name of the image ref. A git ref name cannot contain `..`, so it is rejected at input.
- Priority: Must
- Acceptance criteria:
  - [ ] AC-18: When `id` contains `..`, the input validation reports an error and the job fails

### FR-6: What users see

- Description: Users check, in their own repository, how the diagram shows and how the ref appears.
- Priority: Must
- Acceptance criteria:
  - [ ] AC-19（手動）: When a PR is opened in a private repository with a workflow that has `contents: write`, the viewer can see the diagram in the comment
  - [ ] AC-20（手動）: Even after the image is stored, the image ref does not appear in the branch and tag lists

## Non-functional requirements

### NFR-1: Parallel jobs

- Description: Jobs for several ids on the same PR, and jobs for other PRs, run in parallel.
- Criterion: Each job creates a ref with a different name, so jobs do not wait for each other's writes and do not corrupt each other's images.

## User stories

- As a user, I want to read the diagram in the comment while the PR stays open, so that I do not have to open a link.
- As a repository administrator, I do not want images to fill the branch and tag lists, so that my usual work is not disturbed.

## Constraints and assumptions

- The user's workflow has `contents: write` and `pull-requests: write`.
- A PR from a fork gets a read-only token, so neither the image nor the comment can be written. The Action logs warnings and puts the result, without the diagram, in the job summary.
- How long an image stays is decided by `retention-days`. An image past its expiry is redrawn on the next push or re-run. Until then the alt text `ER diagram` shows.
- Image refs do not appear in the UI. The image of a public repository can be read by anyone who knows the URL.

## Glossary

| Term | Definition |
|------|------|
| Image ref | `refs/er-diff-action/<name>`. It points to a parentless commit that holds exactly one PNG |
| Expiry | The time after which the image may be deleted. It is the same as `expires` in the comment's marker |
| Same PR and id | The PR number and `id` in the image name are the same. They are images of the same comment |

## Out of scope

- A setting to not write images. If you do not pass `contents: write`, the comment has no diagram.
- Making the prefix of the image ref an input.
- Changing the look of the diagram, and adding a legend to the diagram.
