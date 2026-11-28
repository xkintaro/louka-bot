# Proje bağlamı

- Çalışmaya başlamadan önce `PROJECT_CONTEXT.md` dosyasını okuyun; ilgili ayrıntılar için README ve docs altındaki belgeleri inceleyin.
- Anlamlı kod, özellik, mimari, ürün kararı veya işletim değişikliğinden sonra `PROJECT_CONTEXT.md` dosyasını aynı çalışma kapsamında güncelleyin. Tarih, tamamlanan/bekleyen işler, test sonuçları ve commit/yayın durumu gerçek durumu yansıtsın.
- Kullanıcı kararı, öneri ve uygulanmış davranışı birbirinden açıkça ayırın. Yeni sohbette çalıştırılacak işi eski planlardan kendiliğinden başlatmayın.
- PID, log ve bağlantı bilgilerini tarihsel doğrulama olarak kaydedin; kontrol etmeden hâlen geçerli olduklarını varsaymayın.
- Token, `.env` içeriği, özel anahtar veya gerçek kullanıcı oyun verilerini bağlam belgelerine yazmayın.
- Belgeyi güncellemek otomatik commit/push, Discord yayını veya canlı veriyi sıfırlama talimatı değildir; bunları oturumdaki kullanıcı yetkisi kapsamında ele alın.

# Kullanıcı metinleri

- Uygulamanın yazdığı bütün metinlerin tek kaynağı `src/messages.ts` dosyasıdır: yanıtlar, açıklamalar, butonlar, durumlar, tepkiler, hata/log/CLI metinleri ve değişkenli şablonlar. Yeni metni başka üretim dosyasına yazmayın; katalogdan alın. Dinamik metinlerde tipli biçimlendiricileri kullanın.

- Bot yanıtları ve komut açıklamaları kısa, sade ve tutarlı olmalı. Sonuç mesajına sonraki adım, oyun kuralı veya gereksiz sayı eklemeyin: `İlerleme silindi.` ve `Kelime geçmişi silindi.` yeterlidir.
- Onay metni yalnızca silinecek şeyi ve soruyu içersin: `Ses kanalı ayarları silinecek. Emin misin?` Kullanıcının verdiği metni aynen koruyun.
- Gerekli status/ölçüm değerlerini koruyun; genel hata yanıtlarına otomatik “tekrar dene” eklemeyin. Aynı duruma aynı ifadeyi kullanın. Ayrıntılı kural: `docs/message-style.md`.

# Komut adları

- Yönetim işlemlerinde `/özellik işlem` alt komut düzenini kullanın: `/counting reset`, `/wordchain reset`, `/jumpvoice reset`. Yeni işlem için ayrı tireli kök komut eklemeyin. Komut köklerinde de tire kullanmayın: `counting`, `wordchain`, `jumpvoice`.
- Disable/disabled komutları kullanıcı kararıyla kaldırılmıştır; yeniden eklemeyin.
