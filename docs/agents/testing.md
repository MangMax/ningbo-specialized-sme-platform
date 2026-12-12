# Tests

## Ownership and naming

- Put tests under `tests/<business-module>/<feature>/`. A file covers a coherent function or set of scenarios, not one ticket or PR.
- Name files and cases after observable behavior. Keep necessary issue references in comments or GitHub Issues, not directory, file, fixture factory or suite names.
- Extend the owning suite for a regression. Create a new file only when it has a distinct responsibility.
- Keep business fixtures, assertions and independent oracles near their owning feature. `tests/support/` contains genuinely shared adapters; `tests/fixtures/` contains retained source data.

## Execution

- `runtime`: in-process domain, Vue, H3 and database tests; ordinary `.test.ts` files.
- `upgrade`: PostgreSQL upgrade and compaction tests; `.upgrade.test.ts` files.
- `app`: real Nuxt/Nitro or business-worker process tests; `.app.test.ts` files. HTTP and MCP app tests use an isolated PostgreSQL 19 instance. Set `ROSTER_TEST_POSTGRES_BIN` to its bin directory for local runs. `http` or `mcp` alone does not establish this execution class.
- `test` runs all four projects. `test:runtime`, `test:upgrade` and `test:app` select a class without weakening the full entry point. Classify by actual execution, including fixture adapters, rather than filename guesses.
- The development discovery job downloads signed PostgreSQL 19 packages on Ubuntu 24.04. It validates the extracted binaries against a real development server before publishing the packages and OpenAPI capture. All consumers verify the archive digest and unpack into a job-local prefix without system package installation. Only the binaries are shared. Each fixture owns its disposable cluster. Only initdb skips the initial disk flush. Do not reuse running clusters across jobs.
- The build and development discovery jobs start independently. Native groups wait for scope and discovery. Application groups additionally require the shared build. The capture comes from Nuxt dev at the exact checkout HEAD. Use the shared readDevelopmentDiscovery helper in tests/support/development-discovery.mjs to validate the artifact or capture it locally. The application test matrix also owns the development watcher.
- Generate current business groups with `node scripts/business-test-groups.mjs matrix`. The native groups own both runtime and selected upgrade files. The watcher is added separately by scope selection. Every test file has a single business owner and runs once in a full matrix. `pnpm test:groups` prints each file's business and execution class; `pnpm test:business "<check name>"` runs the exact group. Check names use `检查类型 · 模块 · 功能`, for example `应用进程 · 名录 · 工作簿导出`. Unknown directories fail matrix creation. Use suiteFor in scripts/business-test-groups.mjs to split slow suites along feature boundaries and consolidate light suites within a module. For full runs the app matrix groups recognition reads with little giant, runs current qualification separately, and separates OCR from file handling and title downloads from workbook eligibility checks. The native matrix separates database and authentication from UI and infrastructure, and official evidence from imports and event correction. Workbook content and export execution share a native runner and retain separate app runners. Keep one worker: additional workers would compete with the suites’ native readers, renderers and export subprocesses, and parallel local discovery can race on the runner-owned capture cache. Tests never invoke a build themselves. Run `pnpm build` before local app tests that consume `.output`.
- PR scope uses `scripts/select-business-tests.mjs` without installed dependencies. An existing test selects its business's native and app groups; historical tests retain the upgrade lane. Explicit logging HTTP routes select their business and runtime interface coverage. Other HTTP routes remain full coverage because their cross-business workflows are not isolated. Shared implementation (`lib/`, `server/utils/`, workers), database/schema, dependencies, test resources, CI configuration, deleted source/test paths and every unknown path select all groups including deep tests. This is a conservative boundary map, not an inferred import graph: qualification implementation changes still cover every downstream list and export consumer. Add narrower source rules only with verified consumer coverage.
- Markdown in docs outside docs/adr and root README documentation select no business groups; ADRs select full coverage. Rename detection is disabled for scope calculation so both old and new paths are checked. Main pushes, nightly and manual dispatch always select full coverage. Build, typecheck, static checks and development discovery remain mandatory. The CI summary lists selected and unselected groups and selection reasons; unselected means not run, never passed. Empty native/app matrices skip their jobs, and the final gate accepts a skipped job only when its successful scope output explicitly selected zero groups. Any selected job failure, cancellation or unexpected skip fails the gate.
- `scripts/select-upgrade-tests.mjs` controls historical inclusion within selected business groups. Production server/lib/db source, ADRs and unclassified paths conservatively include history. Existing ordinary runtime/app tests can skip history. Deployment acceptance requires a full successful run for the exact candidate; retain offline entry points until their supported recovery path is explicitly retired.

- Disposable fixtures use the runner’s ordinary temporary filesystem. Size production-copy rehearsals from the source, the restored database, and temporary rewrite space.
- The final `check` requires coverage selection, every selected business group, build and typecheck to pass. No known failure is allow-listed. Preserve per-business JSON reports; use job logs if timeout prevents JSON. Each test lane retains the five-minute workflow budget measured from run-attempt start including setup and queue time; only the remaining time is available to tests. Timeout fails, never semantic success. More runners improve scheduling headroom but do not establish the 2–5 minute goal without measured CI evidence.

## Evidence and deployment

- The business runner validates successful Vitest JSON against the selected files, checks unique case names and totals, and rejects unexpected skips. Use distinct parameterized case titles. Review private-input suite names and PostgreSQL coverage minima in `scripts/verify-test-report.mjs` when changing those suites. The receipt restore case must run with the shared PostgreSQL installation. TEST_IMPORT_RECEIPTS_PG_BIN can select another PostgreSQL 19 installation for the restored cluster.
- CI uses the PR base SHA for SQL_GUARD_BASE. Historical SQL signatures can only shrink. A new justified exception must state why the installed query builder cannot express the operation.
- The deployment check runs for packaging, dependency, CI, schema and deployment script changes, and on main, nightly and manual runs. It uses the same discovery artifact and disposable Compose resources. See [deployment checks](postgresql-deployment.md).

## Test surface

- Test through the module's real interface. Preserve independent literal business results, source bytes, hashes, ownership, privacy, atomicity and replay invariants.
- Share process/transport plumbing when multiple callers need it. Keep scenario input and independent expected results outside that adapter; avoid universal fixtures and assertions that recalculate the production algorithm.
- Retire tests for deleted behavior, transient implementation steps or unsupported corruption-and-repair paths. Record the reason in the relevant Issue; do not restore compatibility code or add exclusions just to turn a failure green.
- Keep artifacts and local test databases outside Git. Synthetic fixtures use owned temporary directories with cleanup; private evidence lanes require explicit inputs.
- Keep short default test budgets. Give a genuine long integration case its own justified budget, preserving explicit performance assertions and reporting timing separately from semantic success.

## Development watcher

The real Nuxt development watcher belongs to the `deep` project. `pnpm test`
continues to include it; `pnpm test --project=deep --maxWorkers=1` runs it alone.
CI selects it for Nuxt/package/lock/test configuration, its owning tests/shared
support and workflow changes, and always on main/nightly/manual runs. The app
matrix requires the selected watcher result. A PR without that selection has no
fresh development watcher evidence. Deployment acceptance requires the full run.

## Upgrade coverage

The upgrade project covers PostgreSQL compaction and data upgrades. Current collection commands, declarations and recognized-directory reads belong to their runtime suites.
