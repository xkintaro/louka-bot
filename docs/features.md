# Features

The bot speaks Turkish: every reply, button, command description and image label is Turkish. Quoted strings below are the exact texts users see.

Each command is switched on or off by its own `FEATURE_<COMMAND>` variable ([configuration](hosting.md#configuration)). Management replies are visible only to the person who ran the command. Reset commands show a red **Sıfırla** (reset) and a grey **Vazgeç** (cancel) button. Only the person who ran the command can press them, the confirmation checks permissions again, and the prompt is cancelled if it is not confirmed within 30 seconds.

## Games

### Counting — `/counting`

| Subcommand | What it does |
|---|---|
| `setup channel` | Selects or changes the game channel; the current streak is kept. |
| `status` | Channel, last number and next number. |
| `reset` | Deletes the streak, the last player and the move history. The channel setting and personal totals stay. |

Requires Manage Server, or, when `BOT_ADMINS` is set ([configuration](hosting.md#configuration)), being on that list: then only the listed users can use `/counting` and `/wordchain` (including the reset confirmation), whatever their Discord permissions. With the list set the commands are no longer hidden from other members in Discord; restrict their visibility under Server Settings → Integrations if needed. Setup checks that the bot has View Channel, Send Messages, Read Message History, Add Reactions and Manage Messages in the channel.

Rules:
- The first number is 1; only the next positive integer is accepted. `01`, `1.0`, formulas and numbers with extra text are rejected. Up to 100 digits (BigInt).
- The player who wrote the last valid number cannot write the next one; the turn check comes before the number check.
- A correct move gets ✅, a wrong one ❌. A wrong move gets a short reply ("Başka bir oyuncuyu bekle." — wait for another player, or "Sıradaki sayı: **N**." — next number) that is deleted after 5 seconds. The wrong message itself is deleted after 10 seconds. Nobody is mentioned and no DMs are sent.
- Anything else posted in the game channel — another bot, a webhook or slash-command reply, an image or file, a sticker, an embed or an empty message — gets the warning "Bu kanal oyun için ayrılmış." (this channel is reserved for the game); the warning and the message are deleted after 5 seconds. System messages are left alone.
- A wrong message does not change the streak. Edits are not new moves; deleting or editing a message does not undo progress. Messages sent while the bot is offline are not scanned later.

### Word chain — `/wordchain`

| Subcommand | What it does |
|---|---|
| `setup channel` | Selects or changes the game channel; the chain is kept. |
| `status` | Channel, last word, next letter, the number of words accepted since the last reset, and whether error and warning replies are on. |
| `reset` | Deletes the last word, the last player and the used-word history. |

Permissions are the same as for counting. Both games cannot use the same channel. With `WORDCHAIN_REPLIES=off` ([configuration](hosting.md#configuration)) players only get ✅/❌ reactions: no error replies and no off-topic warnings, while wrong and off-topic messages are still deleted.

Rules:
- A message must be a single word of at most 100 letters; punctuation, hyphens, apostrophes and digits are rejected. Case does not matter; Turkish casing applies (`İ` → `i`, `I` → `ı`).
- The first word is free; each following word starts with the last letter of the previous one. A word ending in `ğ` continues with `g`; `â/a`, `î/i` and `û/u` are equivalent.
- The word must be in the dictionary and unused since the last reset. The same player cannot play twice in a row.
- Off-topic messages are warned about and deleted after 5 seconds, as in counting (without the warning when `WORDCHAIN_REPLIES=off`).
- Wrong moves get ❌ and, unless `WORDCHAIN_REPLIES=off`, a 5-second reply naming the reason (turn, format, not in dictionary, wrong letter or already used); the wrong message itself is deleted after 10 seconds.
- Dictionary: 26,614 headwords filtered from the Zemberek master dictionary, Apache 2.0 ([source and license](../assets/word-chain/README.md)). Inflected forms and proper names are not included.

In both games the game state is processed first under load; reaction and reply queues are bounded, and on overflow feedback is skipped while acceptance and totals are unaffected. Reactions are retried for 5 minutes after transient network errors.

## Fun

### Profile — `/profile [user]`

Posts a public 1000×500 PNG card for you or the selected user: account avatar, display name, and the total accepted moves in counting and word chain. Totals survive game resets, channel changes and name changes. There is no XP, level or leaderboard. The bot needs Attach Files.

### Ship — `/ship user`

Generates a fresh random percentage from 0 to 100 for you and the selected user and posts it as a 900×450 PNG. Pairs listed in `SHIP_PERFECT_PAIRS` always get 100. The message mentions both users; the percentage appears only in the image. Results are not stored. Needs Attach Files.

The profile and ship cards use separate background images: `assets/profile/profile-bg.jpg` and `assets/ship/ship-bg.jpg`.

## Optional features (off by default)

### Avatar and banner — `/avatar user`, `/banner user`

Posts a link to the account avatar or banner as a public plain message (size 4096; animated images stay GIF). Without a banner it says "Bu kullanıcının banner resmi yok." (this user has no banner).

### Ping — `/ping`

Shows the response time and the Discord gateway latency to the caller only: `Yanıt: 43 ms • Discord: 18 ms`.

### Voice idling — `/jumpvoice`

`setup channel` saves the channel and the bot joins it muted and deafened. If it is kicked or moved it returns after 5 seconds; on errors it retries with backoff of up to 60 seconds. `status` shows the state; `reset` deletes the setting and the bot leaves voice. Requires Manage Server; the bot needs permission to connect to the channel.

### Message cleanup — `/clear count`

Inspects the last 1–100 messages in the channel and deletes the eligible ones. Pinned messages and messages older than 14 days are skipped and not replaced by older ones. The user needs Manage Messages; the bot needs View Channel, Read Message History and Manage Messages.

### Channel tools — `/channel`

| Subcommand | What it does |
|---|---|
| `lock [channel] [reason]` | Denies Send Messages, Send Messages in Threads and thread creation for @everyone. The previous overwrite is saved. |
| `unlock [channel] [reason]` | Restores those four permissions exactly as they were before the lock; only channels the bot locked can be unlocked. |
| `slowmode seconds [channel]` | Sets slowmode from off up to 6 hours; text channels only. |

Without a channel the current channel is used. Requires Manage Channels; for locks the bot also needs Manage Roles and the four permissions it changes. Roles explicitly allowed Send Messages in the channel are not affected by a lock.

### Punishments — `/warn`, `/timeout`, `/kick`, `/ban`, `/history`

| Command | What it does | Permission |
|---|---|---|
| `/warn add user reason` | Warns and opens a numbered case | Timeout Members |
| `/warn list user` | Active warnings | Timeout Members |
| `/warn remove case [reason]` | Removes a warning; the case stays in history | Timeout Members |
| `/warn setup count duration` | Automatic timeout: 2–10 warnings → chosen duration | + Manage Server |
| `/warn status`, `/warn reset` | Shows / deletes (with confirmation) the automatic policy | + Manage Server for reset |
| `/timeout add user duration reason` | Times out for 1 min, 5 min, 10 min, 1 hour, 1 day or 1 week | Timeout Members |
| `/timeout remove user [reason]` | Removes a timeout | Timeout Members |
| `/kick user reason` | Kicks the member | Kick Members |
| `/ban add user reason [delete]` | Bans; optionally deletes the last 1 hour / 1 day / 7 days of messages. Users not in the server can be banned too | Ban Members |
| `/ban remove user [reason]` | Unbans | Ban Members |
| `/history user` | All cases and counts; removed warnings are struck through | Timeout Members |

Rules:
- Actions on yourself, the bot and the server owner are refused, as are actions on members whose highest role is equal to or above yours (this also applies to `/warn remove`). Administrators cannot be timed out.
- The bot's role must be above the target's. A second concurrent action on the same member is refused.
- Reasons are at most 300 characters and required for adding actions. They are written to Discord's audit log as `moderator: reason`. The target is not DMed.
- The case is saved after the Discord action succeeds. If saving fails, the action is still reported as successful without a case number.
- Automatic timeout: when active warnings given since the last automatic punishment reach the threshold, the bot times the member out and opens a case in its own name. Each warning counts towards one punishment only. A longer existing timeout is not shortened.

### Log channel — `/logs`

| Subcommand | What it does |
|---|---|
| `setup channel` | Selects the log channel. The bot needs View Channel, Send Messages, Embed Links and Attach Files. |
| `status` | Channel, disabled groups, pending and undeliverable entries, last delivery and last error. |
| `category group state` | Turns a log group on or off (all on by default). |
| `reset` | Deletes the log channel setting; group preferences stay. |

Requires Manage Server. **Server Members Intent** must be enabled in the Developer Portal; give the bot View Audit Log for audit-log attribution, and Manage Server for invite tracking and AutoMod rule names.

| Group | Logged |
|---|---|
| Messages | Deletions (content and, if any, the deleting moderator on one card), edits (before/after), bulk deletions (moderator), pins |
| Members | Joins (with invite), leaves, role and nickname changes |
| Punishments | Kicks, bans, unbans, timeouts, prunes and punishment commands, including actions from Discord's own menus with the moderator |
| Voice | Join, leave, move; server mute, mass move, disconnects |
| Channels | Channel and thread create/update/delete, permission changes |
| Roles | Role create/update/delete; granted and revoked permissions |
| Server | Server settings, webhooks, added bots |
| Invites, Emoji and stickers | Create, update, delete |
| AutoMod | Blocked messages (rule, matched keyword, content), AutoMod timeouts, rule changes |
| Commands | Bot command usage and reset outcomes |

Layout and limits:
- Cards are vertical lists with bold labels; raw IDs are shown only to the clicker via the card's **Kimlikler** (IDs) button. Edit cards have a **Mesaja git** (jump to message) link.
- Markdown, masked links, headings, lists and quotes in user text are neutralised. Attachments are listed by name, size and CDN link, without previews.
- Message text over 1,500 characters or 20 lines is not shown on the card; the card says **İçerik:** `kayit.txt` and the full text is attached as a file. If files cannot be attached, the text is split across consecutive cards.
- For moderator deletions the bot compares audit-log counters, so the deleter is found even when Discord merges consecutive deletions. When a user deletes their own message Discord keeps no record and the card stays **Mesaj silindi** (message deleted). For bulk deletions the moderator comes from the bulk-delete entry or from a ban that deleted history.
- Invites are found by comparing use counts; simultaneous joins or unreadable invites show **Bilinmiyor** (unknown). A prune produces a single card.
- The bot's own actions are logged once, through the command card. Bot, webhook and system messages are not logged. Message content is not archived in the database; delivery is not guaranteed.
