# Third-party license texts

`scripts/build.ts` gathers these, together with the license files that ship inside
the npm packages, into `dist/THIRD_PARTY_NOTICES.txt`. The files here are the ones
the npm packages do not carry. They are stored verbatim so builds stay offline.
Fetched on 2026-12-01.

| File | Source |
| --- | --- |
| `resvg-MPL-2.0.txt` | https://raw.githubusercontent.com/yisibl/resvg-js/v2.6.2/LICENSE (tag `v2.6.2`; `@resvg/resvg-wasm` 2.6.2 is built from resvg-js, which has no LICENSE file in the npm package) |
| `pg_query-BSD-3-Clause.txt` | https://raw.githubusercontent.com/constructive-io/libpg_query/18-constructive/LICENSE (branch `18-constructive`, which `libpg-query` 18.2.4 is built from; the commit is not pinned) |
| `PostgreSQL-COPYRIGHT.txt` | https://raw.githubusercontent.com/postgres/postgres/REL_18_6/COPYRIGHT (tag `REL_18_6`; `pglite.wasm` reports PostgreSQL 18.6 and libpg-query embeds PostgreSQL 18 code) |
