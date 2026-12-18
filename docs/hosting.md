# Setup and hosting

## Discord side

1. Create an application in the [Developer Portal](https://discord.com/developers/applications). Under **Bot**, get the token and enable **Message Content Intent** (the games read message content). If `FEATURE_LOGS=on` is used, enable **Server Members Intent** as well.
2. Under **OAuth2 → URL Generator**, create an invite link with the `bot` and `applications.commands` scopes and add the bot to the server.
3. Bot permissions for the fun features: View Channel, Send Messages, Read Message History, Add Reactions, Manage Messages (to delete wrong game messages) and Attach Files. Administrator is not needed. If moderation, logging or voice is turned on, add the permissions listed in [features](features.md) and move the bot's role above the roles it should manage.

## Configuration

All settings are environment variables. Locally, copy `.env.example` to `.env`; on a host, enter the same variables in the panel's environment section or upload a `.env` file. A value set in the panel takes precedence over `.env`. Every line is explained in [.env.example](../.env.example).

| Variable | Default | Description |
|---|---|---|
| `DISCORD_TOKEN` | — | Required. Bot token. |
| `DISCORD_GUILD_ID` | — | Required. The server the bot runs in. |
| `FEATURE_<COMMAND>` | fun `on`, others `off` | Per-command switch: `on`/`off` (also `true`/`false`, `1`/`0`). |
| `COMMAND_SYNC` | `on` | On startup, replaces the server's command list with the enabled commands. |
| `DISCORD_APPLICATION_ID` | — | Only for `npm run commands:deploy`. |
| `DATABASE_PATH` | `data/louka.sqlite` | Database file. |
| `DATABASE_BACKUP_DIR` | `backups` | Automatic backup folder. |
| `DATABASE_BACKUP_DAYS` | `7` | A new backup is taken when the latest is at least this many days old (0–365); `0` disables automatic backups. |
| `DATABASE_BACKUP_KEEP` | `4` | Number of automatic backups kept (0–1000); `0` deletes none. |
| `BOT_ADMINS` | — | Comma-separated user ids of bot administrators. When set, only they can use `/counting` and `/wordchain`; empty means Manage Server decides. |
| `WORDCHAIN_REPLIES` | `on` | Word chain error and warning replies; `off` leaves only ✅/❌ reactions. |
| `SHIP_PERFECT_PAIRS` | — | User pairs whose `/ship` result is always 100%: comma-separated `id:id` entries, in any order. |
| `SHUTDOWN_TIMEOUT_MS` | `10000` | Longest wait for open work on shutdown (1000–60000). |

An invalid value stops startup and names the variable. If all commands of a feature are off, its module is not loaded, so its intents and event listeners are not used either. Changes take effect after a restart; with `COMMAND_SYNC=on`, switched-off commands also disappear from the server.

## Starting

Node.js 22.14 or later is required.

```sh
npm ci
npm start
```

`npm start` and `node index.js` are the same. The launcher:

1. Loads `.env` if it exists.
2. If `dist/` is missing or a file in `src/` is newer than its `dist/` counterpart, transpiles the code without type checking. This uses less memory than a full build; type checking is done by `npm run check`.
3. Starts the bot: validates the settings, takes the process lock that prevents a second copy on the same machine, creates or upgrades the database schema if needed, connects to Discord and syncs the commands.

Measured memory: about 80 MB while running; about 165 MB peak including the first-start transpile.

## Hosting checklist

- Choose Node 22. Start command `npm start`; if a file name is asked for, `index.js`.
- `npm install` or `npm ci` must run. TypeScript, needed for the transpile, is a regular dependency, so the bot starts even without dev dependencies.
- **Persistent storage is required.** `DATABASE_PATH` and `DATABASE_BACKUP_DIR` must point to a location that survives restarts, otherwise game progress and profile totals are lost.
- At least 256 MB RAM is recommended.
- Run a single copy per token. Copies on different machines cannot block each other and would process every message twice.
- The bot does not restart itself; restarting after a crash or exit is the host's job.

## Monitoring

- `info` entries go to stdout, `warn` and `error` entries to stderr, as JSON lines. Tokens and message content are not written.
- On startup you should see `Discord'a bağlandı: ...` (connected) and `Komutlar eşitlendi: count=N` (commands synced).
- A health entry is written every minute: active tasks, memory, event-loop delay, ready state and gateway ping.
- `/ping` shows latency; `/logs status` (if enabled) shows log delivery.

## Backup and restore

- An automatic backup is taken when the latest one is at least `DATABASE_BACKUP_DAYS` days old; this is checked hourly. Restarts do not create backups. Only the last `DATABASE_BACKUP_KEEP` automatic backups are kept. A failed backup is logged and the bot keeps running.
- If a schema upgrade is needed, the bot first takes a verified `louka-pre-...sqlite` backup; if that fails, no upgrade happens.
- Manual backup: `npm run db:backup`. Backups are verified with `integrity_check`. Manually named files are never deleted automatically.
- Restore only while the bot is stopped, and only to a new file:

```sh
npm run db:restore -- backups/louka-EXAMPLE.sqlite data/restored.sqlite
```

Then point `DATABASE_PATH` to the new file. Restore never overwrites an existing database or WAL file. Backups on the same disk do not protect against disk failure; download the `backups/` folder now and then.

## Running locally

```sh
npm run dev
```

Runs from source and restarts on changes. On networks that cannot reach Discord directly, the bot only connects while a VPN or similar is active; otherwise startup stops with `UND_ERR_CONNECT_TIMEOUT`. See [troubleshooting](troubleshooting.md) for other startup errors.
