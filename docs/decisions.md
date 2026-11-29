# Kararlar

## Ürün

- **Eğlence botu.** Sayı sayma, kelime türetme, profil kartı ve ship varsayılan olarak açık; avatar, banner ve ping varsayılan kapalı. Bot ücretsiz bir hosting'de yayımlanacak.
- **Moderasyon, kayıt ve ses kodda kalır, varsayılan kapalıdır.** Ücretsiz hosting'de token sızarsa moderasyon izinleriyle verilebilecek zarar büyüktür; kesintiler moderasyon ve kayıt için kabul edilemez, oyunlar için önemsizdir. Silmek yerine anahtarla kapatmak emeği korur. Aynı kod güvenilir bir ortamda ayrı bir moderasyon botu olarak açılabilir.
- **Kapsam dışı:** yapay zekâ sohbeti; XP, seviye, sıralama ve başarımlar; yeni oyunlar; Windows otomatik başlangıcı; web arayüzü. Web arayüzü tek sunuculu ve az ayarlı bir bot için giriş sistemi ve dışa açık sunucu gerektirir, Discord içi komutlara yeni yetenek eklemez.
- **Kelime oyunu olduğu gibi kalır.** Yaklaşık 5 bin kelimeden sonra `ı` ile biten kelimelerin fazlalığı nedeniyle zincir tıkanabilir; bilinçli olarak değiştirilmedi.
- Yönetim komutları `/özellik işlem` düzenindedir, kökler tiresizdir. Disable/disabled komutları ve tek seferlik join eklenmez.
- Sıfırlama 30 saniyelik, sahibine özel butonlu onaydır. Oyun sıfırlaması kanal ayarını ve kişisel toplamları silmez.
- Oyunlar ✅/❌ ve hatada 5 saniyelik kısa yanıt kullanır; hatalı mesajın kendisi 10 saniye sonra silinir (Mesajları Yönet izni gerekir); oyun kanalındaki oyun dışı mesajlar (başka bot, görsel vb.) uyarıyla birlikte 5 saniye sonra silinir; DM ve etiket yoktur.

## Yapılandırma ve işletim

- **Komut başına anahtar.** `FEATURE_<KOMUT>=on/off`. Bütün komutları kapalı modül oluşturulmaz, intent ve olay eklemez. Kısmen açık modülde yalnızca kapalı komut kaydedilmez. Kayıt grupları ayrıca Discord'da `/logs category` ile çalışma anında yönetilir.
- **Açılışta komut eşitleme** (`COMMAND_SYNC=on`). Hosting panelinde ayar değiştirip yeniden başlatmak yeterli olsun diye. Elle yayın aracı kalır.
- **Kök başlatıcı** (`index.js`). Bazı hostlar yalnızca `node index.js` çalıştırır ve ayrı derleme adımı sunmaz. Tam `tsc` derlemesi yaklaşık 220 MB bellek kullandığı için açılışta tip kontrolsüz çeviri yapılır; bu yüzden `typescript` normal bağımlılıktır. Tip kontrolü `npm run check`'tedir.
- **Seyrek yedek.** Yeniden başlatma yedek almaz; en yeni yedek 7 günden eskiyse yedek alınır, son 4 yedek tutulur. Şema yükseltmesinden önceki doğrulanmış yedek kalır.
- **Tek başlangıç şeması.** İlk yayından önce veritabanı sıfırlandığı için geliştirme sırasındaki migration'lar tek bir sürüm 1'de birleştirildi; bundan sonra migration'lar yalnızca sona eklenir.
- Ses kütüphanesi özellik kapalıyken de yüklenir: maliyeti yaklaşık 2,7 MB, tembel yüklemenin karmaşıklığına değmez.

## Teknik tercihler

- Modüler monolit: açık bağımlılık aktarımı, statik modül listesi, tek sunucu filtresi. Sharding, Redis, mikroservis yok.
- SQLite WAL/FULL ve atomik oyun yazıları. Oyunlar son değerlendirilen mesaj kimliğini saklar; geciken olaylar yeni hamle olmaz.
- Görsel üretimi, okuma ve geri bildirim işleri sınırlı kuyruklardadır; taşmada geri bildirim atlanır, oyun durumu değişmez.
- Kayıt kartları tek kanalda; uzun metin `kayit.txt` olarak eklenir. Silme kartı içerik ve silen yetkiliyi denetim kaydı sayaçlarıyla birleştirir; tahmin yapılmaz.
- Cezalar numaralı vaka açar; uyarı kaldırma geçmişi silmez; otomatik ceza her uyarıyı bir kez sayar ve daha uzun susturmayı kısaltmaz. Spam ve küfür filtresi için Discord AutoMod kullanılır.
- İkinci kopya aynı makinede OS kilidiyle engellenir. `info` stdout'a, `warn`/`error` stderr'e; dakikalık sağlık kaydı.
