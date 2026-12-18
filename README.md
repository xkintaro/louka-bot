<a href="README.md">
  <img src="https://img.shields.io/badge/Language-English-blue?style=flat-square&logo=google-translate&logoColor=white" alt="English">
</a>
<a href="README-TR.md">
  <img src="https://img.shields.io/badge/Language-Türkçe-red?style=flat-square&logo=google-translate&logoColor=white" alt="Türkçe">
</a>

  <br />
  <br />

<div align="center">
  <img src="readme-assets/readme-logo.png" width="120" height="120" />
  <br />
  <br />

  <p>
     A Discord bot for one server with games, moderation and logging.
  </p>

![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white)
![Discord.js](https://img.shields.io/badge/discord.js-5865F2?style=for-the-badge&logo=discord&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?style=for-the-badge&logo=sqlite&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)

  <p>
    <a href="#info">Info</a> •
    <a href="#about">About</a> •
    <a href="#features">Features</a> •
    <a href="#tech">Tech</a> •
    <a href="#setup">Setup</a> •
    <a href="#license">License</a>
  </p>

  <br />
  <br />
</div>

## <a id="info"></a> 📌 Info

The word chain dictionary comes from the [Zemberek NLP](https://github.com/ahmetaa/zemberek-nlp) project and is licensed under Apache 2.0. The source license and notices are kept in [assets/word-chain](assets/word-chain/README.md).

## <a id="about"></a> 📋 About

**Louka** is a Discord bot built for a single server. It runs counting and word chain games in their own channels, draws a game profile card and a compatibility image, and adds a moderation toolkit with numbered cases and a detailed log channel. Moderation, the log channel and voice idling are off by default, and every command is switched on or off on its own with a `FEATURE_` key in `.env`.

The bot speaks Turkish. Replies, command descriptions and image labels are all Turkish, and the word chain uses a Turkish dictionary.

## <a id="features"></a> ✨ Features

- **Counting game**: `/counting` turns a channel into a counting game. Correct moves get a ✅, wrong moves get a short reply and are deleted after a few seconds.
- **Word chain game**: `/wordchain` asks players to continue with the last letter of the previous word, checked against a Turkish dictionary of 26,614 entries. `WORDCHAIN_REPLIES=off` turns the error and warning replies off so players only see ✅/❌.
- **Profile card**: `/profile` sends a PNG card with the avatar, name and lifetime totals of both games.
- **Ship**: `/ship` sends a random compatibility percentage as an image for two members.
- **Feature switches**: Turn each command on or off with its own `FEATURE_` key, and the bot only registers the commands that are on.
- **Moderation**: `/warn`, `/timeout`, `/kick`, `/ban` and `/history` keep numbered cases with reasons written to the audit log, warnings can trigger an automatic timeout, and `/clear` and `/channel` clean up and lock channels. All are off by default.
- **Log channel**: `/logs` records messages, members, punishments, voice, channels, roles and AutoMod events in a channel together with the responsible moderator, and each log group is switched on or off separately. Off by default.
- **Voice idling**: `/jumpvoice` keeps the bot in a chosen voice channel. Off by default.
- **Utility commands**: `/avatar`, `/banner` and `/ping` are available as optional commands.
- **Database and backups**: Game progress is stored in SQLite with automatic backups and scripts for backup and restore.
- **Command sync**: The bot publishes its commands to the server on startup.

## <a id="tech"></a> 🛠️ Tech

- `Node.js`: server runtime
- `TypeScript`: type-safe code
- `discord.js`: Discord API and commands
- `@discordjs/voice`: voice channel connection
- `@discordjs/ws`: gateway connection to Discord
- `better-sqlite3`: SQLite database
- `@napi-rs/canvas`: drawing the profile and ship images
- `tsx`: running TypeScript in development

## <a id="setup"></a> 🚀 Setup

### Requirements

- **Node.js 22.14 or newer**

### Step-by-Step Installation

1. **Clone the repository**

   ```bash
   git clone https://github.com/xkintaro/louka-bot.git
   cd louka-bot
   ```

2. **Create the bot**

   Create an application in the [Discord Developer Portal](https://discord.com/developers/applications), enable **Message Content Intent**, and add the bot to your server with the `bot` and `applications.commands` scopes.

3. **Configure the environment**

   Copy `.env.example` to `.env`, fill in the two required values, and choose the features you want.

   **Required**

   ```env
   DISCORD_TOKEN=
   DISCORD_GUILD_ID=
   ```

   **Features**

   Each command has its own switch. The fun commands are on by default and the rest are off.

   ```env
   FEATURE_COUNTING=on
   FEATURE_WORDCHAIN=on
   FEATURE_PROFILE=on
   FEATURE_SHIP=on
   FEATURE_AVATAR=off
   FEATURE_BANNER=off
   FEATURE_PING=off
   FEATURE_JUMPVOICE=off
   FEATURE_CLEAR=off
   FEATURE_CHANNEL=off
   FEATURE_WARN=off
   FEATURE_TIMEOUT=off
   FEATURE_KICK=off
   FEATURE_BAN=off
   FEATURE_HISTORY=off
   FEATURE_LOGS=off
   ```

   **Other settings**

   | Variable | Default | Description |
   | --- | --- | --- |
   | `COMMAND_SYNC` | `on` | Replaces the server's command list with the enabled commands on startup |
   | `DISCORD_APPLICATION_ID` | — | Only needed for `npm run commands:deploy` |
   | `DATABASE_PATH` | `data/louka.sqlite` | Database file |
   | `DATABASE_BACKUP_DIR` | `backups` | Automatic backup folder |
   | `DATABASE_BACKUP_DAYS` | `7` | Age in days after which a new backup is taken, `0` turns automatic backups off |
   | `DATABASE_BACKUP_KEEP` | `4` | Number of automatic backups kept, `0` deletes none |
   | `BOT_ADMINS` | — | Comma-separated user ids allowed to use `/counting` and `/wordchain`, empty means Manage Server |
   | `WORDCHAIN_REPLIES` | `on` | Word chain error and warning replies, `off` leaves only ✅/❌ reactions |
   | `SHIP_PERFECT_PAIRS` | — | User pairs whose `/ship` result is always 100%, as comma-separated `id:id` entries |
   | `SHUTDOWN_TIMEOUT_MS` | `10000` | Longest wait for open work on shutdown |

4. **Install dependencies**

   ```bash
   npm ci
   ```

5. **Start the bot**

   ```bash
   npm start
   ```

The bot publishes its commands to the server on startup. On a host, the database must be on persistent storage.

### Documentation

The `docs/` directory holds the detailed documentation, written in English.

- [Features](docs/features.md): every command, game rules and required permissions
- [Setup and hosting](docs/hosting.md): configuration, starting, hosting checklist, backup and restore
- [Troubleshooting](docs/troubleshooting.md): startup, command and game problems
- [Development](docs/development.md): architecture, module contract, database and tests
- [Bot texts](docs/message-style.md): `src/messages.ts` and the writing style
- [Decisions](docs/decisions.md): product and technical decisions

## <a id="license"></a> 📄 License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.

#

<p align="center">
  <sub>❤️ Mustafa TAŞAL (kintaro)</sub>
</p>
