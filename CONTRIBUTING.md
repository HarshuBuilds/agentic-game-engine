# Contributing to Agentic Game Engine

## Developer Certificate of Origin

All contributions must include a `Signed-off-by` trailer to certify the Developer Certificate of Origin (DCO):

```
Signed-off-by: Harshvardhan Singh Chauhan hschauhan.code@gmail.com
```

Create commits with `git commit -s`.

```
Developer Certificate of Origin
Version 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```

CI enforces DCO via `reuse lint` and a signed-off check. PRs without `Signed-off-by` are blocked.

## Workflow

1. Fork, create a feature branch.
2. Run `npm run build` and `npm test` inside `core_platform/`.
3. Ensure `reuse lint` passes if you add files (SPDX headers required).
4. Commit with `git commit -s -m "feat: ..."`.
5. Open a PR; fill the template.

## License Headers

Every source file must start with:

```
// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 Agentic Game Engine Contributors
```

## Code Style

- ESM, TypeScript strict, relative imports use `.js` extensions (NodeNext).
- SQLite via `node:sqlite` (no native `better-sqlite3`).
- Tests use `vitest` in `core_platform/tests/`.
