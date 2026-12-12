# Backend, Phoenix, Ecto, HTTP & Observability Reference

Detailed guidelines for Elixir backend services built with Phoenix contexts, Ecto, `Req`, `Oban`, and `:telemetry`.

---

## Architecture & Context Boundaries

- Respect Phoenix/domain context boundaries: callers should interact through public context APIs rather than querying another context's internal schemas or Repo directly when invariants belong to that context.
- Avoid circular dependencies between contexts. Extract shared value objects, domain events, or higher-level orchestration contexts when two contexts need to coordinate.
- At public or cross-context boundaries, avoid pattern-matching struct fields the function does not use so callers remain decoupled from internal schema evolution.
- Move non-interactive, retryable, or eventually consistent external work out of the request path into a supervised background job or durable queue (`Oban`) when it fits the delivery model. Keep synchronous calls only when the response semantically depends on them, protected by strict latency budgets, timeouts, retry limits, and overload controls.

---

## Ecto Schemas, Changesets & Validation

- Use changesets for validation and transformation of data entering persistence-oriented Ecto workflows.
- Treat all external input as untrusted and use `cast/4` with an explicit field allowlist. Never pass `Map.keys(params)` or include authorization-sensitive fields (`role`, `is_admin`, `tenant_id`, `user_id`) in `cast/4` from untrusted request params; set trusted/derived fields via `put_change/3` or `change/2`.
- Use `change/2` or direct constructors for trusted internal data when casting is unnecessary.
- For input validation unrelated to DB persistence (e.g., API query filters, command payloads), use embedded schemas / schemaless changesets (`{data, types}`) or plain validator functions—choose whichever best fits the error-reporting contract.
- Use `Ecto.Changeset.validate_*` functions for early, user-facing feedback, and back every persistence-critical invariant with database constraints (`NOT NULL`, foreign keys, unique indexes, check constraints, exclusion constraints).
- Pair database constraints with changeset constraint functions (`unique_constraint/3`, `foreign_key_constraint/3`, `check_constraint/3`) to translate known DB violations into structured changeset errors.
- Separate `create_changeset/2` and `update_changeset/2` when permitted fields, defaults, required fields, or invariants differ; share a private helper only when rules are genuinely identical.
- Prefer UTC-aware `DateTime` (`:utc_datetime_usec` for sub-second precision and reliable ordering, or `:utc_datetime` when matching existing schema conventions) for persisted instants and events. Use `NaiveDateTime` only when timezone/offset is intentionally undefined (e.g., recurring local wall-clock schedules).

---

## Ecto Queries, Projections & Multi-Tenancy

- Use either keyword or expression query syntax consistently within a module according to readability.
- Build conditional and composable queries with `dynamic/2`, named bindings (`as: :user`), subqueries, or composable query helper functions.
- Never interpolate untrusted values into `fragment` or `Ecto.Adapters.SQL.query/4`; always use parameterized placeholders (`?` in fragments, `$1` in Postgres raw SQL).
- Select only the columns needed by read-heavy or high-volume queries, and optimize query shape, projection, preload strategy, and query count together (selecting fewer columns does not compensate for N+1 queries or excessive round trips).
- Prefer explicit maps or tuples for partial projections; avoid returning partially populated Ecto structs unless downstream code clearly understands missing fields.
- Choose preload strategy intentionally: use `join` + `preload` for `belongs_to`/`has_one` or filtered associations, and separate-query `preload` for multiple `has_many` associations to avoid Cartesian row explosion.
- In prefix-based multi-tenancy:
  - Apply the tenant prefix consistently to every relevant read and write.
  - Centralize tenant-context resolution and propagate it explicitly across `Task`s, background jobs (`Oban`), and async boundaries.
  - Never derive the tenant solely from untrusted request parameters without authorization against the authenticated principal.

---

## Database Transactions, Bulk Operations, Migrations & Indexing

### Bulk Operations & `Ecto.Multi`
- Avoid issuing one `Repo.insert` / `Repo.update` per item for large homogeneous collections. Prefer set-based or bulk operations (`insert_all`, `update_all`, upserts, staging tables) when per-record changesets, callbacks, and individual results are not required. Individual operations remain fine for small collections or heterogeneous workflows when throughput and transaction semantics are measured and acceptable.
- Remember `insert_all` bypasses changesets, application validations, and automatic schema fields like `inserted_at`/`updated_at` (provide timestamps and generated values explicitly; DB defaults and adapter behavior still apply).
- Use `placeholders` in `insert_all` as an optimization when repeating large encoded values on supported adapters, not as a blanket requirement.
- Derive bulk chunk sizes from adapter parameter limits (e.g., Postgres 65,535 bind params), row width, payload size, transaction duration, and measured throughput.
- Use `Ecto.Multi` to compose multiple named `Repo` operations that must succeed or fail atomically—especially when later steps depend on earlier results.
- Do not use `Ecto.Multi` as a bulk-performance optimization (many individual `Multi.insert` steps still execute individually). Use `Ecto.Multi.insert_all/4` when a bulk operation must be composed atomically with other transactional steps.

### Transaction Discipline, Concurrency & Streaming
- Keep database transactions as short as practical. Never perform external HTTP/network calls, filesystem I/O, sleeps, or unrelated heavy work while holding a transaction.
- Prevent race conditions with database constraints, atomic conditional updates (`update_all` with `WHERE`), appropriate isolation levels, optimistic locking (`optimistic_lock/3`), advisory locks, or row locks (`lock("FOR UPDATE")`) according to the invariant. `Ecto.Multi` composes transactions; it is not concurrency control by itself.
- Use `Repo.stream/2` inside a transaction to process large result sets incrementally instead of materializing everything with `Repo.all/2`. Avoid accumulating streamed rows in memory and keep the transaction and checked-out connection lifetime bounded.

### Indexing & Safe Migrations
- Add indexes based on measured query patterns, selectivity, cardinality, join paths, ordering requirements, and query plans. Foreign keys typically need indexes on the referencing side (verify DB-specific behavior).
- Validate important indexes and query plans with `EXPLAIN (ANALYZE, BUFFERS)` against representative data.
- Never reference live application schema modules (e.g., `MyApp.Accounts.User`) inside migration files—schemas evolve over time and can break historical migrations. Use raw SQL or inline migration-local queries/maps instead.
- For zero-downtime index creation on large production Postgres tables, create indexes concurrently (`@disable_ddl_transaction true` and `@disable_migration_lock true`, `create index(..., concurrently: true)`).

---

## HTTP Client (`Req`)

- Default to `Req` for HTTP requests. Do not introduce `HTTPoison`, `Tesla`, or multiple HTTP client stacks without concrete interoperability, ecosystem, or migration justification.
- Define an explicit total latency budget for each external integration—accounting for connection timeout, pool checkout timeout, receive timeout, retry count, and backoff.
- Bound dependency latency to prevent cascading failures; derive timeouts from measured downstream latency and the caller's overall deadline rather than arbitrarily small numbers.
- Configure transport-specific connection options (e.g., Finch pool settings) through the selected `Req` adapter.
- Retry only transient, idempotent operations or operations protected by explicit idempotency keys/mechanisms.

---

## Logging, Observability & Telemetry

### Logging
- Use `Logger` for operational events and diagnostics; never rely on logs for performance monitoring.
- Use appropriate log levels and emit structured metadata from a strict allowlist. Never attach raw credentials, authorization headers, full request bodies, PII dumps, or unrestricted external payloads.
- Treat Ecto `@derive {Inspect, except: [...]}` / schema redaction and formatter filtering as defense-in-depth, not a substitute for metadata allowlisting.
- Use a JSON log formatter/backend when the deployment's log pipeline requires JSON.

### Telemetry & Distributed Tracing
- Prefer existing Ecto, Phoenix, Req, Broadway, and Oban telemetry events before adding custom spans around low-level calls.
- Use `:telemetry.span/3` at meaningful domain or integration boundaries with stable event names such as `[:my_app, :context, :operation]`.
- Let `:telemetry.span/3` emit standard `:start`, `:stop`, and `:exception` events (with standard `:duration` on terminal events).
- Put numeric metrics (`:duration`, `:queue_time`, `:count`) in the measurements map, never in the event name. Add domain measurements only when they have stable units, bounded cardinality, and clear aggregation semantics.
- Extract and validate supported distributed-tracing context at ingress, propagate trace/span context across `Oban` jobs and downstream HTTP calls using the tracing library's standard propagator, and never trust arbitrary user-supplied trace IDs as unrestricted log metadata.

---

## Backend & Database Testing

- Use `Ecto.Adapters.SQL.Sandbox` properly: keep DB tests `async: true` whenever possible; when testing spawned processes (`Task`, `GenServer`, `Oban` inline workers), grant explicit sandbox allowances or use `{:shared, self()}` only in `async: false` tests.
- Test database-enforced invariants (unique constraints, foreign keys, optimistic locks, transaction rollbacks) explicitly rather than relying solely on unit-level changeset checks.
- Verify authorization and tenant isolation at context boundaries in tests (e.g., cross-tenant reads/updates must fail or return not found).
