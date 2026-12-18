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
     Tek sunucu için oyun, moderasyon ve kayıt özellikli Discord botu.
  </p>

![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white)
![Discord.js](https://img.shields.io/badge/discord.js-5865F2?style=for-the-badge&logo=discord&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?style=for-the-badge&logo=sqlite&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)

  <p>
    <a href="#info">Bilgilendirme</a> •
    <a href="#about">Hakkında</a> •
    <a href="#features">Özellikler</a> •
    <a href="#tech">Teknolojiler</a> •
    <a href="#setup">Kurulum</a> •
    <a href="#license">Lisans</a>
  </p>

  <br />
  <br />
</div>

## <a id="info"></a> 📌 Bilgilendirme

Kelime türetme sözlüğü [Zemberek NLP](https://github.com/ahmetaa/zemberek-nlp) projesinden alınmıştır ve Apache 2.0 lisansı altındadır. Kaynak lisansı ve bildirimler [assets/word-chain](assets/word-chain/README.md) klasöründe saklanır.

## <a id="about"></a> 📋 Hakkında

**Louka**, tek bir Discord sunucusu için geliştirilmiş bir bottur. Sayı sayma ve kelime türetme oyunlarını kendi kanallarında yürütür, oyun profili kartı ile uyum görseli çizer, numaralı vakalarla çalışan bir moderasyon araç takımı ve ayrıntılı bir kayıt kanalı ekler. Moderasyon, kayıt kanalı ve ses özellikleri varsayılan olarak kapalıdır, her komut `.env` içindeki bir `FEATURE_` anahtarıyla ayrı ayrı açılıp kapatılır.

Bot Türkçe konuşur. Yanıtlar, komut açıklamaları ve görsel etiketleri Türkçedir, kelime türetme de Türkçe bir sözlük kullanır.

## <a id="features"></a> ✨ Özellikler

- **Sayı sayma oyunu**: `/counting` bir kanalı sayı sayma oyununa çevirir. Doğru hamle ✅ alır, hatalı hamleye kısa bir yanıt verilir ve birkaç saniye sonra silinir.
- **Kelime türetme oyunu**: `/wordchain` oyuncuların önceki kelimenin son harfiyle devam etmesini ister, kelimeleri 26.614 maddelik Türkçe bir sözlükle denetler. `WORDCHAIN_REPLIES=off` ile hata ve uyarı yanıtları kapatılır; oyuncular yalnızca ✅/❌ görür.
- **Profil kartı**: `/profile` avatarı, adı ve iki oyundaki toplam hamle sayısını içeren bir PNG kart gönderir.
- **Ship**: `/ship` iki üye için rastgele bir uyum yüzdesini görsel olarak gönderir.
- **Özellik anahtarları**: Her komutu kendi `FEATURE_` anahtarıyla açıp kapatın, bot yalnızca açık komutları kaydeder.
- **Moderasyon**: `/warn`, `/timeout`, `/kick`, `/ban` ve `/history` numaralı vakalar tutar ve nedenleri denetim kaydına yazar, uyarılar otomatik susturmayı tetikleyebilir, `/clear` ve `/channel` kanalları temizler ve kilitler. Hepsi varsayılan olarak kapalıdır.
- **Kayıt kanalı**: `/logs` mesaj, üye, ceza, ses, kanal, rol ve AutoMod olaylarını sorumlu yetkiliyle birlikte bir kanala kaydeder, her kayıt grubu ayrı ayrı açılıp kapatılır. Varsayılan olarak kapalıdır.
- **Ses kanalında bekleme**: `/jumpvoice` botu seçilen ses kanalında bekletir. Varsayılan olarak kapalıdır.
- **Yardımcı komutlar**: `/avatar`, `/banner` ve `/ping` isteğe bağlı komutlardır.
- **Veritabanı ve yedekler**: Oyun ilerlemesi SQLite içinde saklanır, otomatik yedek alınır ve yedekleme ile geri yükleme için betikler vardır.
- **Komut eşitleme**: Bot açılışta komutlarını sunucuya yayımlar.

## <a id="tech"></a> 🛠️ Teknolojiler

- `Node.js`: sunucu ortamı
- `TypeScript`: tür güvenli kod
- `discord.js`: Discord API ve komutlar
- `@discordjs/voice`: ses kanalı bağlantısı
- `@discordjs/ws`: Discord ağ geçidi bağlantısı
- `better-sqlite3`: SQLite veritabanı
- `@napi-rs/canvas`: profil ve ship görsellerini çizme
- `tsx`: geliştirmede TypeScript çalıştırma

## <a id="setup"></a> 🚀 Kurulum

### Gereksinimler

- **Node.js 22.14 veya üzeri**

### Adım Adım Kurulum

1. **Depoyu klonlayın**

   ```bash
   git clone https://github.com/xkintaro/louka-bot.git
   cd louka-bot
   ```

2. **Botu oluşturun**

   [Discord Developer Portal](https://discord.com/developers/applications) üzerinde bir uygulama oluşturun, **Message Content Intent** seçeneğini açın ve botu `bot` ile `applications.commands` kapsamlarıyla sunucunuza ekleyin.

3. **Ortamı yapılandırın**

   `.env.example` dosyasını `.env` olarak kopyalayın, iki zorunlu değeri girin ve istediğiniz özellikleri seçin.

   **Zorunlu**

   ```env
   DISCORD_TOKEN=
   DISCORD_GUILD_ID=
   ```

   **Özellikler**

   Her komutun kendi anahtarı vardır. Eğlence komutları varsayılan olarak açık, diğerleri kapalıdır.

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

   **Diğer ayarlar**

   | Değişken | Varsayılan | Açıklama |
   | --- | --- | --- |
   | `COMMAND_SYNC` | `on` | Açılışta sunucunun komut listesini açık komutlarla değiştirir |
   | `DISCORD_APPLICATION_ID` | — | Yalnızca `npm run commands:deploy` için gerekir |
   | `DATABASE_PATH` | `data/louka.sqlite` | Veritabanı dosyası |
   | `DATABASE_BACKUP_DIR` | `backups` | Otomatik yedek klasörü |
   | `DATABASE_BACKUP_DAYS` | `7` | Yeni yedek alınması için geçmesi gereken gün sayısı, `0` otomatik yedeği kapatır |
   | `DATABASE_BACKUP_KEEP` | `4` | Saklanan otomatik yedek sayısı, `0` hiçbirini silmez |
   | `BOT_ADMINS` | — | `/counting` ve `/wordchain` kullanabilecek kullanıcı kimlikleri, virgülle ayrılır; boşsa Sunucuyu Yönet yetkisi geçerlidir |
   | `WORDCHAIN_REPLIES` | `on` | Kelime türetmede hata ve uyarı yanıtları, `off` yalnızca ✅/❌ tepkisini bırakır |
   | `SHIP_PERFECT_PAIRS` | — | `/ship` sonucu her zaman %100 olan kullanıcı çiftleri, virgülle ayrılmış `kimlik:kimlik` girdileri |
   | `SHUTDOWN_TIMEOUT_MS` | `10000` | Kapanışta açık işler için en uzun bekleme |

4. **Bağımlılıkları yükleyin**

   ```bash
   npm ci
   ```

5. **Botu başlatın**

   ```bash
   npm start
   ```

Bot açılışta komutlarını sunucuya yayımlar. Bir hosting üzerinde veritabanı kalıcı diskte durmalıdır.

### Belgeler

Ayrıntılı belgeler `docs/` dizinindedir ve İngilizce yazılmıştır.

- [Özellikler](docs/features.md): bütün komutlar, oyun kuralları ve gereken izinler
- [Kurulum ve hosting](docs/hosting.md): ayarlar, başlatma, hosting kontrol listesi, yedek ve geri yükleme
- [Sorun giderme](docs/troubleshooting.md): başlatma, komut ve oyun sorunları
- [Geliştirme](docs/development.md): mimari, modül sözleşmesi, veritabanı ve testler
- [Bot metinleri](docs/message-style.md): `src/messages.ts` ve metin üslubu
- [Kararlar](docs/decisions.md): ürün ve teknik kararlar

## <a id="license"></a> 📄 Lisans

Bu proje MIT Lisansı altında lisanslanmıştır. Detaylar için [LICENSE](LICENSE) dosyasına bakabilirsiniz.

#

<p align="center">
  <sub>❤️ Mustafa TAŞAL (kintaro)</sub>
</p>
