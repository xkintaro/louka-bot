# Proje bağlamı

- Çalışmaya başlamadan önce README ve docs altındaki ilgili belgeleri inceleyin.
- Kullanıcı kararı, öneri ve uygulanmış davranışı birbirinden açıkça ayırın. Yeni sohbette çalıştırılacak işi eski planlardan kendiliğinden başlatmayın.
- Token, `.env` içeriği, özel anahtar veya gerçek kullanıcı oyun verilerini belgelere yazmayın.
- Commit/push, Discord yayını ve canlı veriyi sıfırlama oturumdaki kullanıcı yetkisi kapsamında yapılır.

# Kullanıcı metinleri

- Uygulamanın yazdığı bütün metinlerin tek kaynağı `src/messages.ts` dosyasıdır: yanıtlar, açıklamalar, butonlar, durumlar, tepkiler, hata/log/CLI metinleri ve değişkenli şablonlar. Yeni metni başka üretim dosyasına yazmayın; katalogdan alın. Dinamik metinlerde tipli biçimlendiricileri kullanın.

- Bot yanıtları ve komut açıklamaları kısa, sade ve tutarlı olmalı. Sonuç mesajına sonraki adım, oyun kuralı veya gereksiz sayı eklemeyin: `İlerleme silindi.` ve `Kelime geçmişi silindi.` yeterlidir.
- Onay metni yalnızca silinecek şeyi ve soruyu içersin: `Ses kanalı ayarları silinecek. Emin misin?` Kullanıcının verdiği metni aynen koruyun.
- Gerekli status/ölçüm değerlerini koruyun; genel hata yanıtlarına otomatik “tekrar dene” eklemeyin. Aynı duruma aynı ifadeyi kullanın. Ayrıntılı kural: `docs/message-style.md`.

# Komut adları

- Yönetim işlemlerinde `/özellik işlem` alt komut düzenini kullanın: `/counting reset`, `/wordchain reset`, `/jumpvoice reset`. Yeni işlem için ayrı tireli kök komut eklemeyin. Komut köklerinde de tire kullanmayın: `counting`, `wordchain`, `jumpvoice`.
- Disable/disabled komutları kullanıcı kararıyla kaldırılmıştır; yeniden eklemeyin.
