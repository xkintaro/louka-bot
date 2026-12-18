# Decisions

## Product

- **A fun bot.** Counting, word chain, the profile card and ship are on by default; avatar, banner and ping are off. It was built to run on free Discord bot hosting.
- **Moderation, logging and voice stay in the code but are off by default.** On free hosting a leaked token with moderation permissions can do serious damage, and outages are unacceptable for moderation and logging but harmless for games. Switching them off instead of deleting them keeps the work; the same code can run as a separate moderation bot in a trusted environment.
- **Out of scope:** AI chat; XP, levels, leaderboards and achievements; new games; Windows autostart; a web interface. A web interface would need a login system and a public server for a single-guild bot with few settings, and adds nothing the in-Discord commands cannot do.
- **The word chain stays as it is.** After roughly 5,000 words the chain can get stuck because many words end in `ı`; this was deliberately left unchanged.
- Management commands follow the `/feature action` pattern and command roots contain no hyphens. Disable/disabled commands and a one-off join command are not added.
- Word chain error and warning replies can be switched off with `WORDCHAIN_REPLIES=off`; reactions and message cleanup stay. Counting has no such switch. It is an environment variable like the other switches rather than a command; migration 2 added a database column for an earlier command version and is now unused.
- `BOT_ADMINS` lists bot administrators by user id in the environment. It currently covers `/counting` and `/wordchain`; the generic name leaves room to cover other commands later. Without it, Discord's Manage Server permission decides.
- Resets use a 30-second, owner-only button confirmation. A game reset keeps the channel setting and personal totals.
- Games use ✅/❌ and a short 5-second reply on errors; the wrong message itself is deleted after 10 seconds (needs Manage Messages); off-topic messages in a game channel (other bots, images, etc.) are deleted with a warning after 5 seconds; no DMs and no mentions.
- The bot's language is Turkish; documentation is in English.

## Configuration and operations

- **One switch per command.** `FEATURE_<COMMAND>=on/off`. A module whose commands are all off is not created and adds no intents or events. In a partially enabled module only the switched-off commands are not registered. Log groups are managed separately at runtime with `/logs category`.
- **Command sync on startup** (`COMMAND_SYNC=on`), so that changing a setting in the hosting panel and restarting is enough. The manual deploy script remains.
- **Root launcher** (`index.js`). Some hosts only run `node index.js` and offer no build step. A full `tsc` build uses about 220 MB of memory, so startup does a type-check-free transpile instead; that is why `typescript` is a regular dependency. Type checking lives in `npm run check`.
- **Infrequent backups.** Restarts take no backup; a backup is taken when the latest is older than 7 days, and the last 4 are kept. The verified backup before a schema upgrade is kept separately.
- **Single initial schema.** The database was reset before the first release, so development migrations were squashed into version 1; from now on migrations are only appended.
- The voice library is loaded even when the feature is off: it costs about 2.7 MB, not worth the complexity of lazy loading.
- Profile and ship each have their own background image, so either card can be restyled without affecting the other.

## Technical choices

- Modular monolith: explicit dependency passing, a static module list, a single guild filter. No sharding, Redis or microservices.
- SQLite WAL/FULL and atomic game writes. Games store the last evaluated message id; late events never become new moves.
- Image rendering, reads and feedback run in bounded queues; on overflow feedback is skipped and game state is unaffected.
- Log cards go to a single channel; long text is attached as `kayit.txt`. A deletion card combines the content with the deleting moderator using audit-log counters; nothing is guessed.
- Punishments open numbered cases; removing a warning does not erase history; an automatic punishment counts each warning once and never shortens a longer timeout. Spam and profanity filtering is left to Discord AutoMod.
- A second copy on the same machine is blocked by an OS lock. `info` goes to stdout, `warn`/`error` to stderr; a health entry every minute.
