# Bot texts

Short, plain, clear and consistent Turkish. These rules apply to what the bot says; the documentation itself is in English.

## Single source

Every application text lives in **`src/messages.ts`**: Discord replies, command and option descriptions, buttons, status labels, game reactions, text drawn on images, errors, logs and CLI output. Shared phrases are defined once.

Texts with variables are typed functions, for example `messages.counting.status({ channelId, lastNumber, nextNumber })`; a missing or wrong parameter fails at compile time. There is no free-form `{placeholder}` substitution. The catalog only formats.

SQL, protocol identifiers, file paths, regexes and drawing styles are not texts and stay where they are used. User names, URLs and error details from external libraries are not catalog texts either. `test/messages.test.ts` catches text scattered in production code.

When a text changes, update the matching test expectations and run `npm run check`. If a command description changed, restarting with `COMMAND_SYNC=on` is enough.

## Style

- A result states only the result; no next step, retry hint or known game rule is appended.
- A confirmation contains what will be deleted and the question "Emin misin?" (are you sure?).
- An error states one reason or the required action; there is no automatic "Lütfen tekrar deneyin" (please try again).
- A command description explains the main job; side behaviour stays in the documentation.
- Status and measurement commands keep the values they need. A missing value is "Yok" (none); an unmeasured latency is "Ölçülmedi" (not measured).
- The same situation always uses the same text. The user is addressed in the informal singular ("yetkin"), never mixed.
- Exact wording given by the project owner is not changed.
- These rules are for user-facing texts; operational logs keep the technical detail they need.

| Situation | Text | Meaning |
|---|---|---|
| Counting reset result | İlerleme silindi. | Progress deleted. |
| Word chain reset result | Kelime geçmişi silindi. | Word history deleted. |
| Voice reset confirmation | Ses kanalı ayarları silinecek. Emin misin? | Voice channel settings will be deleted. Are you sure? |
| Voice reset result | Ses kanalı ayarları silindi. | Voice channel settings deleted. |
| Cancelled | İşlem iptal edildi. | Operation cancelled. |
| Timed out | Süre doldu. | Time is up. |
| User lacks permission | Bu işlem için yetkin yok. | You lack permission for this. |
| Bot lacks permission | Bu kanalda yetkim yetersiz. | My permissions in this channel are insufficient. |
| Unexpected error | İşlem tamamlanamadı. | The operation could not be completed. |
| Channel selected | Kanal: #channel. | Channel: #channel. |

When changing a text, read the whole sentence: no second sentence tacked onto a result, no repeated information and no different wording for the same meaning.
