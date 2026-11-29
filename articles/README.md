# Articles

`/articles/` is built only from `articles/_src/YYYY-MM-DD-slug.md` files whose front matter says `status: approved`.

Drafts stay in an open pull request. They are not rendered, and they must not be merged to `main`. A sibling `*.review.md` file is reviewer notes. The build ignores it. GitHub Pages serves every file in this repository, so a draft or a review note on `main` would be public at `biocat.ai/articles/_src/...`.

On `main`, `scripts/articles/check.mjs --main` fails if any source file is not approved or if any `*.review.md` exists. Pull requests may hold drafts. An approved article must have `claim.audio_checked: true`, or `quote_verification: official_transcript_accepted_by_publisher` with a `quote_verification_date` of `YYYY-MM-DD`. Anything else is refused. The build never copies a non-approved file into the public HTML.
