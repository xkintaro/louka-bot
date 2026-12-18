# Development

A single-guild, single-process modular bot written in TypeScript (strict, `exactOptionalPropertyTypes`) with discord.js 14, better-sqlite3 and `@napi-rs/canvas`. Tests run with `node:test` and `tsx` without connecting to Discord.

```sh
npm run dev              # from source, in watch mode
npm run check            # type check + tests + build (CI runs the same on Windows and Linux)
npm run commands:plan    # prints the command JSON for enabled features; no network
npm run commands:deploy  # publishes commands manually; needs DISCORD_APPLICATION_ID
npm run db:migrate | db:backup | db:restore -- <backup> <new-file>
```

## Layout

```text
index.js               Launcher: .env, type-check-free transpile when needed, dist/index.js
src/
  index.ts             Process signals, fatal errors, shutdown time limit
  app.ts               Lifecycle: lock, database, backup timer, intents, command sync, health log
  config.ts            Environment variables; FEATURES list and default-on features
  messages.ts          Every user, log and CLI text
  core/                Module contract, registry, slash routing, task tracking, logger, process lock
  modules/index.ts     Module list: the commands each module carries and the feature filter
  modules/<feature>/   Commands, event adapters, services, data access
  storage/             SQLite connection, migrations, backup and restore
  scripts/             Command deploy and database CLI
assets/                Card backgrounds (profile/, ship/) and the word chain dictionary; must sit next to dist/
test/                  Behaviour tests
```

## Modules

`BotModule`:

- `id`: unique lowercase id. `dependencies`: modules to start first; a missing dependency or a cycle stops startup.
- `intents`, `partials`: the Discord intents the module needs. The client requests only those of loaded modules.
- `register(registrar)`: synchronous command and event registration. It must not start network calls, timers or other side effects; the command deploy script calls it too.
- `start(context)`, `stop()`: open and close resources. `stop()` must also handle partially started resources; modules stop in reverse dependency order.

`registrar.on()` checks the event's `guildId`/`guild.id`; events from other guilds, or whose guild cannot be determined, are not handled. Product events are never registered directly with `client.on()`.

To add a command: write the module under `src/modules/<feature>/`, add it to the list in `modules/index.ts` with its command names, and add the command name to `FEATURES` in `config.ts` (and to `DEFAULT_FEATURES` if it should be on by default) and to `.env.example`. `test/features.test.ts` verifies that each switch enables only its own command.

## Command execution

- Commands require `data` and `execute()`. `userPermissions`, `botPermissions` and `policies` are the shared checks; domain rules (e.g. role hierarchy) belong to the module. Visibility in Discord additionally needs `default_member_permissions` on the builder.
- Slow work sets `defer: 'ephemeral'` or `'public'` and uses `editReply()`; Discord allows 3 seconds for the first response.
- `UserError` is a rejection safe to show to the user; other errors are logged and answered with a generic failure. A command's `audit` result is added to the command card when the log channel is enabled.
- On shutdown no new work is accepted, `context.signal` is aborted, active work is awaited, then modules and the client close. Network calls should use the signal; never await the network inside a transaction.

## Database

- SQLite with WAL, `synchronous=FULL`, `foreign_keys=ON` and a 5-second busy timeout. Up to 128 prepared statements are cached per connection.
- Migrations live in `src/storage/database.ts` and are **append-only**: an applied migration's SQL never changes; its version and SHA-256 checksum are stored in `schema_migrations`, and a changed or unknown migration stops startup. Version 1 is the full schema of the first release; version 2 adds a `word_chain_game.replies` column that is no longer used (the switch is `WORDCHAIN_REPLIES`).
- The user row, the move, the game state and the personal total are written in one immediate transaction. Games store the last evaluated message id, so late or repeated events never become new moves.
- When the schema needs an upgrade, a verified `louka-pre-...` backup is taken before opening. Automatic backups depend on the age of the latest backup ([hosting](hosting.md#backup-and-restore)).

## Tests

- Tests use no real token and no network; the process-lock test opens a local OS endpoint.
- `test/messages.test.ts` catches text scattered in production code: new text goes into `src/messages.ts` ([text rules](message-style.md)).
- Live Discord permissions and connectivity are not covered by the tests.

There is no sharding manager, distributed lock, persistent job queue or external service.
