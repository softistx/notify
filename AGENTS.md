# AGENTS.md

`notify` is a **notifications library** for Bun applications: an app records a
notice once, and its users get it where they chose (the in-app centre, Web Push
on their devices, or e-mail), per notice type and channel. Web Push is built in
(VAPID and encrypted payloads on WebCrypto, no third-party service). It is a
**public repository**, published to registry.npmjs.org only, through CI's
`publish.yml`.

The owner's global rules apply (worktrees, commits, integration branches,
merges and releases, questions); this file states only what is this
repository's own.

Read this file, then the README of the package you touch
(`packages/<name>/README.md`). The plan lives in each package's `docs/roadmap.md` (`docs/roadmap.md` at the root is an index).

## Packages and dependency direction

```
@softistx/push  <-  @softistx/notify  <-  @softistx/notify-mongo
                        |  <-  @softistx/notify-sql
                        |
                        +-- ./redis subpath --> @softistx/redis (optional peer)
```

- `@softistx/push`: the Web Push sender (VAPID RFC 8292, aes128gcm RFC 8291).
  **No runtime dependency: WebCrypto only.**
- `@softistx/notify`: the core service, catalogue, ports, preview rule. Subpaths
  `.`, `./testing` (conformance and fakes) and `./redis` (queues on
  `@softistx/redis`). The core imports nothing from the store or Redis.
- `@softistx/notify-mongo`: the MongoDB store, an adapter of the core's port.
- `@softistx/notify-sql`: the PostgreSQL store on `@softistx/sql`, an adapter of
  the same port. A migration function it shipped is never edited: a table change
  is a new one. Its specs need PostgreSQL 17 (`NOTIFY_POSTGRES_URL`).

A dependency never points the other way. Siblings are peers (`workspace:^`),
never bundled: one copy of each at run time.

## Invariants

- **An absence is `null`, a failure throws.** A store port answers `null` for
  what does not exist and throws `StoreFailure` (defined once, in the core; an
  adapter throws the peer's own class) for what failed.
- **The recipient is keyed `(iss, sub)`** and the library depends on **no
  identity provider**: no import of an identity package, no session shape.
- **No runtime dependency in `@softistx/push`.**
- **No `snake_case`, anywhere** (identifiers, properties, options); Biome's
  `useNamingConvention` holds it. Wire formats that mandate it are mapped at
  the edge. SQL is such an edge: PostgreSQL folds unquoted names, so tables and
  columns are `snake_case` inside SQL text only, aliased back in every select.

## Public repository

Never name a private application in any file, issue or commit. Fixtures hold no
real key, token or endpoint: generate test keys at run time or use obviously
fake values.

## House rules

- Imports carry **no extension** in the sources. The declarations do: they come
  from the same `Bun.build` as the JavaScript (`dts: true`), each relative
  import written with its `.js`, so a consumer resolves them under `bundler`
  and `nodenext`. `build.ts` fails on one without it and removes the
  `.aot.ts` files `dts` also writes; no declaration maps. Generated code
  lives in a `generated/` folder, never a `.generated.ts` suffix.
- Files are split by responsibility, none grows large.
- Commits and PR titles are Conventional Commits (`type(scope): description`).
- Typecheck is `bun check --no-script`. `bun run lint` also refuses a promise nobody awaits (`lint:promises`). `bun.lock` is committed.

## Verifying order

```sh
bun install
bun run lint            # biome lint (bun run fix to apply)
bun run build           # before typecheck: notify-mongo's typecheck reads notify's dist
bun run typecheck
bun run verify:artifacts
bun run changeset:private
bun run plugins:index   # then git diff --exit-code plugins
bun run test            # targeted specs of what changed
```

## Browser round trip (daily full pass)

`bun run push:browser` (`scripts/push-browser/`) is run by hand, in the daily
full pass: never in CI, not part of `test`. Chromium on a throwaway profile
subscribes to its real push service with a VAPID pair made for the run,
`@softistx/push` sends to it, and the service worker receives the payload. It
needs the network, and the browser once: `bunx playwright install chromium`.

## Layout

- `packages/<name>/`: `src/`, `README.md` (API and Traps sections), `docs/`.
- `plugins/notify/`: the thin Claude Code plugin (`use-notify` skill, generated
  `references/packages.md`, `notify-upgrade-assistant` agent, no `version`),
  changed in the same PR as the code.
- `scripts/`: build, artifact checks, publish with retry, `affected.ts`,
  `push-browser/`.
