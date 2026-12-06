# Louka — güncel proje bağlamı

Son güncelleme: **6 Aralık 2026 — Europe/Istanbul**.

Önce bunu, sonra [README](README.md) ve ilgili [docs](docs/) belgesini okuyun. Bu repo 22 Kasım 2026'da temiz bir başlangıçla yeniden oluşturuldu; önceki commit geçmişi repoda yoktur.

## Durum

- **Ürün:** Eğlence botu; ücretsiz bir Discord bot hosting'inde yayımlanacak. Varsayılan açık: `/counting`, `/wordchain`, `/profile`, `/ship`. Varsayılan kapalı (28 Kasım'da kullanıcı kararıyla): `/avatar`, `/banner`, `/ping`. Moderasyon (`/clear`, `/channel`, `/warn`, `/timeout`, `/kick`, `/ban`, `/history`), `/logs` ve `/jumpvoice` kodda ve testlerde, varsayılan kapalı. Gerekçeler: [kararlar](docs/decisions.md).
- **Kaynak:** 10 modül, 16 komut, 16 `FEATURE_*` anahtarı, şema sürüm 1 (ilk yayının tam şeması).
- **Doğrulama:** `npm run check` 6 Aralık 2026'da **244/244 test**, strict tip kontrolü ve derleme ile geçti.
- **Veri:** Yerel veritabanı, yedekler ve loglar temizlik sırasında silindi; ilk açılışta boş veritabanı oluşur. Kimsenin ilerlemesi yoktu.
- **Canlı durum (tarihsel, 28 Kasım):** Yayına alındı; önceki not: bot çalışmıyordu. Yerel ağdan Discord'a erişim VPN (Cloudflare WARP) bağlıyken mümkün; 22 Kasım akşamı WARP bağlı değildi. Hosting seçimi kullanıcıda.

## Son çalışma — 22 Kasım 2026, yayın öncesi temizlik

Kullanıcı isteği: eğlence botu olarak yayın, her ayarın ayrı açılıp kapatılabilmesi, `.env` düzeninin anlaşılır olması, veritabanı ve yedeklerin sıfırlanması, belgelerin baştan yazılması, daha seyrek yedek, temiz repo.

Uygulanan:
- Komut başına `FEATURE_<KOMUT>` anahtarı (`config.ts`, `modules/index.ts`); açılışta komut eşitleme (`COMMAND_SYNC`); kök `index.js` başlatıcısı (`.env` yükleme, düşük bellekli çeviri); `typescript` normal bağımlılık.
- Yedek: yeniden başlatma yedek almaz; en yeni otomatik yedek `DATABASE_BACKUP_DAYS` (varsayılan 7) günden eskiyse saatte bir yapılan kontrolde alınır; son `DATABASE_BACKUP_KEEP` (varsayılan 4) tutulur; yedek hatası botu durdurmaz. Migration öncesi yedek kalır.
- Migration'lar tek sürüm 1'de birleştirildi; eski sürümlerden yükseltme testleri kaldırıldı.
- `.env.example` bölümlü ve açıklamalı; yerel `.env` aynı düzende, mevcut token/sunucu/uygulama değerleri korunarak.
- Hazır log metni "Discord'a bağlandı" oldu: log maskeleyicisi "Bot <değer>" biçimini yetkilendirme başlığı sayıp "Bot hazır"ı bozuyordu.
- Silinen: `data/`, `backups/`, `logs/`, `dist/`, eski `docs/` (arşivler, eski raporlar). Yeni belgeler: `docs/features.md`, `hosting.md`, `development.md`, `message-style.md`, `decisions.md`.
- Eski commit geçmişi repo dışında `Desktop/louka-bot-history.bundle` dosyasında (213 commit, `git bundle verify` geçti). Proje klasöründe git sıfırdan başlatıldı.

Bekleyen:
- 28 Kasım: avatar/banner/ping varsayılanı kapalı yapıldı (`config.ts`, `.env`, `.env.example`, README, docs, test); `npm run check` 241/241 geçti. İlk commit "İlk sürüm" atıldı ve origin/main'e push edildi (28 Kasım 2026).
- GitHub reposu açıldı; hosting (bot-hosting.net) yüklemesi bekliyor.
- 29 Kasım (kullanıcı kararı): oyunlarda hatalı mesajın kendisi 10 saniye sonra silinir (bot yanıtı 5 saniye); bunun için oyun kanalında bota Mesajları Yönet izni gerekir, setup bu izni denetler. `GameReplies.discard`; `npm run check` 242/242 geçti. Commit `92ec712`, push edildi; canlı botta izin verilip yeniden başlatılmalı.
- 29 Kasım (kullanıcı kararı): oyun kanalındaki oyun dışı mesajlar (başka bot, webhook/slash yanıtı, görsel, çıkartma, embed, boş mesaj) "Bu kanal oyun için ayrılmış." uyarısı alır; uyarı ve mesaj 5 saniye sonra silinir (`isOffTopic`, `GameReplies.stray`). Botun kendi mesajları ve sistem mesajları hariç. `npm run check` 244/244. Commit `f732dc4`, push edildi.
- Hosting: bot-hosting.net'te yayında (28 Kasım 2026 akşamı); kullanıcıya göre oyunlar oynanıyor. İlk denemede sunucuya eklenmediği için `Missing Access` (50001) alındı, bot davet edilince çözüldü. npm, better-sqlite3 kurulum betiğini engelledi (uyarı); bot yine açıldı. Yedekler veritabanıyla aynı diskte; ara sıra `backups/` indirilmeli.
- Moderasyon açılırsa: yerel sunucuda bot rolü `</>` rolünün altında; ceza komutları o rolü taşıyan üyelere işlemez.
- Uygulanmayan küçük riskler: kapanışta REST çağrıları `SHUTDOWN_TIMEOUT_MS`'i aşabilir; `db:migrate` süreç kilidi almaz; moderasyonda kanal kapsamlı `memberPermissions` kullanımı.

## Son çalışma — 6 Aralık 2026, arşiv öncesi genel kontrol

Kullanıcı isteği: repo GitHub'da arşivlenecek; son genel kontrol (hata, tutarsızlık, çöp). Ardından docs/ ve README düzenlemesi yapılacak (henüz başlanmadı).

- Kontrol: `npm run check` 244/244; geçmişte token izi yok; sözlük SHA-256 ve 26.614 girdi belgeyle uyumlu; mesaj kataloğunda kullanılmayan anahtar taraması yapıldı.
- Temizlenen ölü kod: `messages.punishments.kinds`, yalnızca testte kullanılan `VoiceIdleSettings.channel()`, `/jumpvoice setup` içinde gereksiz `if` ve boş satır. Davranış değişmedi.
- Bu bağlam belgesindeki "henüz commit/push yok" notları düzeltildi (iki commit de push edilmişti).
- Kullanıcıya bırakılan açık noktalar (docs/README aşaması): kökte LICENSE dosyası ve `package.json` `license` alanı yok; `assets/ship/ship-bg.jpg` için kaynak/lisans bilgisi yok.
- Commit/push bu çalışmada yapılmadı.

## Kesin kullanıcı kuralları

- Bütün uygulama metinleri **`src/messages.ts`**; kısa ve tutarlı ([metin kuralları](docs/message-style.md)). Birebir metinler: "İlerleme silindi.", "Kelime geçmişi silindi.", "Ses kanalı ayarları silinecek. Emin misin?".
- Yönetim komutları `/özellik işlem`; kökler tiresiz; disable/disabled ve tek seferlik join yeniden eklenmez.
- Kapsam dışı: AI sohbeti, XP/seviye/sıralama/başarımlar, yeni oyunlar, Windows otomatik başlangıcı, web arayüzü. Kelime oyununa dokunulmaz.
- Teknik kararlar kullanıcıya seçenek olarak geri verilmez: en doğru çözüm seçilir, uygulanır, sonuç gösterilir. Kullanıcının önerisi otomatik doğru kabul edilmez.
- Commit/push, canlı veri silme ve dışa dönük yayın oturumdaki kullanıcı onayıyla yapılır. Token, `.env` içeriği ve gerçek kullanıcı verisi belgelere yazılmaz. Eski planlar kendiliğinden başlatılmaz.
