# Troubleshooting

Log messages and bot replies are in Turkish; the quoted text below is what you will see.

## Startup

| Symptom | Cause and fix |
|---|---|
| `DISCORD_TOKEN gerekli. .env dosyasını kontrol edin.` | The token is missing. Set `DISCORD_TOKEN` in `.env` or in the hosting panel. |
| `DISCORD_GUILD_ID geçersiz veya eksik.` | The server id is missing or not a 17–20 digit number. Copy it with Developer Mode on. |
| `<NAME> on veya off olmalı.` | A `FEATURE_*`, `COMMAND_SYNC` or `WORDCHAIN_REPLIES` value is not `on`/`off`, `true`/`false` or `1`/`0`. |
| `BOT_ADMINS biçimi geçersiz.` | Every entry must be a 17–20 digit user id, separated by commas. |
| `SHIP_PERFECT_PAIRS biçimi geçersiz.` | Each entry must be two different 17–20 digit user ids joined by `:`, entries separated by commas. |
| `... arasında olmalı.` | `SHUTDOWN_TIMEOUT_MS`, `DATABASE_BACKUP_DAYS` or `DATABASE_BACKUP_KEEP` is out of range ([configuration](hosting.md#configuration)). |
| `Bu sunucu için başka bir bot süreci çalışıyor veya süreç kilidi alınamıyor.` | Another copy for the same server is already running on this machine. Stop it first. |
| Gateway closes with code 4014 (disallowed intents) | Enable **Message Content Intent** in the Developer Portal, and **Server Members Intent** if `FEATURE_LOGS=on`. |
| `UND_ERR_CONNECT_TIMEOUT` | The machine cannot reach Discord. Check the network; on restricted networks connect a VPN. |
| `Bilinmeyen veya değiştirilmiş veritabanı migration sürümü.` | The database was created by a different migration history. Use the matching code version or restore a backup to a new file. |
| `Kelime oyunu sözlüğü eksik veya bozuk.` | `assets/word-chain/master-dictionary.dict` is missing or altered. The `assets/` folder must be uploaded next to `dist/`. |
| npm warns that the better-sqlite3 install script was blocked | Some hosts block install scripts. If the bot still starts, nothing is needed; if loading better-sqlite3 fails, allow install scripts or use a host with build tools. |

## Commands

| Symptom | Cause and fix |
|---|---|
| `Komutlar eşitlenemedi.` with `Missing Access` (50001) | The bot is not in the server set by `DISCORD_GUILD_ID`, or was invited without the `applications.commands` scope. Invite it again with both scopes. |
| Commands do not appear or are outdated | With `COMMAND_SYNC=off`, run `npm run commands:deploy`. Otherwise restart the bot and reload the Discord client (Ctrl+R). |
| A switched-off command is still listed | Restart with `COMMAND_SYNC=on`; the list is replaced on startup. |
| `Bu işlem için yetkin yok.` | The user lacks the permission listed in [features](features.md), or `BOT_ADMINS` is set and the user is not on it. |
| `Bu kanalda yetkim yetersiz.` | The bot lacks a channel permission. For game setup: View Channel, Send Messages, Read Message History, Add Reactions and Manage Messages. |

## Games

| Symptom | Cause and fix |
|---|---|
| No ✅/❌ reactions | Check that the channel is the one shown by `/counting status` or `/wordchain status`, that Message Content Intent is on, and that the bot can add reactions there. |
| Wrong moves or off-topic messages are not deleted | The bot needs Manage Messages in the game channel. The logs show the warning `Hatalı oyun mesajı silinemedi.` |
| Progress is gone after a restart | The database is on non-persistent storage. Move `DATABASE_PATH` and `DATABASE_BACKUP_DIR` to a persistent disk ([hosting checklist](hosting.md#hosting-checklist)). |
| Every move is handled twice | Two copies are running with the same token on different machines. Keep one. |
