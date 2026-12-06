# Louka

A fun Discord bot for a single server: counting and word chain games, a game profile card and ship. Moderation, a log channel and voice idling are also in the code and off by default. Every command can be switched on or off on its own in `.env`.

The bot speaks Turkish: replies, command descriptions and image labels are all Turkish. The word chain uses a Turkish dictionary.

| Switch | Command | Default |
|---|---|---|
| `FEATURE_COUNTING` | `/counting` counting game | on |
| `FEATURE_WORDCHAIN` | `/wordchain` word chain game | on |
| `FEATURE_PROFILE` | `/profile` game profile card | on |
| `FEATURE_SHIP` | `/ship` compatibility percentage image | on |
| `FEATURE_AVATAR`, `FEATURE_BANNER` | `/avatar`, `/banner` | off |
| `FEATURE_PING` | `/ping` | off |
| `FEATURE_JUMPVOICE` | `/jumpvoice` keeps the bot in a voice channel | off |
| `FEATURE_CLEAR`, `FEATURE_CHANNEL` | `/clear`, `/channel` | off |
| `FEATURE_WARN`, `FEATURE_TIMEOUT`, `FEATURE_KICK`, `FEATURE_BAN`, `FEATURE_HISTORY` | Punishment commands with numbered cases | off |
| `FEATURE_LOGS` | `/logs` log channel | off |

## Highlights

- **Games:** counting and word chain run in their own channels with ✅/❌ reactions. Wrong moves get a short reply and are deleted after 10 seconds; off-topic messages are deleted with a warning after 5 seconds.
- **Cards:** `/profile` shows lifetime game totals and `/ship` a random percentage, both rendered as PNG images.
- **Operations:** SQLite storage with automatic weekly backups, command sync on startup, JSON logs and a per-minute health entry.
- **Low footprint:** about 80 MB of memory while running; runs on free bot hosting with `npm start` or `node index.js`.

## Quick start

Requires Node.js 22.14 or later.

1. Create the bot in the Developer Portal, enable **Message Content Intent**, and add it to your server with the `bot` and `applications.commands` scopes.
2. Copy `.env.example` to `.env`, fill in `DISCORD_TOKEN` and `DISCORD_GUILD_ID`, and choose the features.
3. Run:

```sh
npm ci
npm start
```

The bot publishes its commands to the server on startup. On a host, the start command must be `npm start` (or `node index.js`) and the database must be on persistent storage.

## Development

```sh
npm run dev     # run from source in watch mode
npm run check   # type check, 244 tests and build
```

CI runs `npm run check` on Windows and Linux for every push and pull request.

## Documentation

- [Features](docs/features.md): every command, game rules and required permissions.
- [Setup and hosting](docs/hosting.md): configuration, starting, hosting checklist, backup and restore.
- [Troubleshooting](docs/troubleshooting.md): startup, command and game problems.
- [Development](docs/development.md): architecture, module contract, database, tests.
- [Bot texts](docs/message-style.md): `src/messages.ts` and the writing style.
- [Decisions](docs/decisions.md): product and technical decisions.

The word chain dictionary comes from the Zemberek project (Apache 2.0): [assets/word-chain](assets/word-chain/README.md).
