# Louka

Tek bir Discord sunucusu için eğlence botu: sayı sayma ve kelime türetme oyunları, oyun profili kartı ve ship. Moderasyon, kayıt kanalı ve ses özellikleri de kodda hazırdır; varsayılan olarak kapalıdır. Her komut `.env` içindeki bir anahtarla ayrı ayrı açılıp kapatılır.

| Anahtar | Komut | Varsayılan |
|---|---|---|
| `FEATURE_COUNTING` | `/counting` sayı sayma oyunu | açık |
| `FEATURE_WORDCHAIN` | `/wordchain` kelime türetme oyunu | açık |
| `FEATURE_PROFILE` | `/profile` oyun profili kartı | açık |
| `FEATURE_SHIP` | `/ship` uyum yüzdesi görseli | açık |
| `FEATURE_AVATAR`, `FEATURE_BANNER` | `/avatar`, `/banner` | kapalı |
| `FEATURE_PING` | `/ping` | kapalı |
| `FEATURE_JUMPVOICE` | `/jumpvoice` botu ses kanalında bekletir | kapalı |
| `FEATURE_CLEAR`, `FEATURE_CHANNEL` | `/clear`, `/channel` | kapalı |
| `FEATURE_WARN`, `FEATURE_TIMEOUT`, `FEATURE_KICK`, `FEATURE_BAN`, `FEATURE_HISTORY` | Vaka kayıtlı ceza komutları | kapalı |
| `FEATURE_LOGS` | `/logs` kayıt kanalı | kapalı |

## Hızlı başlangıç

Node.js 22.14 veya üstü gerekir.

1. Developer Portal'da botu oluşturun, **Message Content Intent**'i açın ve botu `bot` + `applications.commands` kapsamlarıyla sunucuya ekleyin.
2. `.env.example` dosyasını `.env` olarak kopyalayın; `DISCORD_TOKEN` ve `DISCORD_GUILD_ID` girin, özellikleri seçin.
3. Çalıştırın:

```sh
npm ci
npm start
```

Bot açılışta komutları sunucuya kendisi yükler. Ücretsiz hosting'de başlatma komutu `npm start` (veya `node index.js`) olmalı ve veritabanı kalıcı diskte durmalıdır.

## Belgeler

- [Özellikler](docs/features.md): bütün komutlar, oyun kuralları, gereken izinler.
- [Kurulum ve hosting](docs/hosting.md): ayarlar, başlatma, hosting kontrol listesi, yedek ve geri yükleme.
- [Geliştirme](docs/development.md): mimari, modül sözleşmesi, veritabanı, testler.
- [Bot metinleri](docs/message-style.md): `src/messages.ts` ve metin üslubu.
- [Kararlar](docs/decisions.md): ürün ve teknik kararlar.

Devam eden çalışmanın güncel durumu [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) içindedir.

Kelime oyunu sözlüğü Zemberek projesinden alınmıştır (Apache 2.0): [assets/word-chain](assets/word-chain/README.md).
