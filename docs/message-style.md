# Bot metinleri

Kısa, sade, anlaşılır ve tutarlı Türkçe.

## Tek kaynak

Bütün uygulama metinleri **`src/messages.ts`** dosyasındadır: Discord yanıtları, komut ve seçenek açıklamaları, butonlar, durum etiketleri, oyun tepkileri, görsellerdeki yazılar, hata, log ve CLI çıktıları. Ortak ifadeler bir kez tanımlanır.

Değişkenli metinler tipli fonksiyonlardır, örneğin `messages.counting.status({ channelId, lastNumber, nextNumber })`; eksik veya yanlış parametre derlemede yakalanır. Serbest `{placeholder}` değişimi yoktur. Katalog yalnızca biçimlendirir.

SQL, protokol kimlikleri, dosya yolları, regex ve çizim stilleri metin değildir; teknik yerlerinde kalır. Kullanıcı adları, URL'ler ve dış kütüphane hata ayrıntıları da katalog metni değildir. `test/messages.test.ts` üretim koduna dağılmış metinleri yakalar.

Metin değişince ilgili test beklentileri güncellenir ve `npm run check` çalıştırılır. Komut açıklaması değiştiyse `COMMAND_SYNC=on` iken yeniden başlatmak yeterlidir.

## Üslup

- Sonuç yalnızca sonucu söyler; sonraki adım, yeniden deneme önerisi veya bilinen oyun kuralı eklenmez.
- Onay silinecek şeyi ve "Emin misin?" sorusunu içerir.
- Hata tek bir nedeni veya gereken eylemi söyler; otomatik "Lütfen tekrar deneyin" eki yoktur.
- Komut açıklaması temel işi anlatır; yan davranışlar belgede kalır.
- Durum ve ölçüm komutlarında gereken değerler korunur. Değer yoksa "Yok", ölçülemeyen gecikmede "Ölçülmedi".
- Aynı durum aynı metni kullanır. Hitap tekildir ("yetkin"), karıştırılmaz.
- Kullanıcının verdiği birebir metin değiştirilmez.
- Bu kurallar kullanıcıya görünen metinler içindir; işletim logları gereken teknik ayrıntıyı korur.

| Durum | Metin |
|---|---|
| Sayı sayma sıfırlama sonucu | İlerleme silindi. |
| Kelime sıfırlama sonucu | Kelime geçmişi silindi. |
| Ses sıfırlama onayı | Ses kanalı ayarları silinecek. Emin misin? |
| Ses sıfırlama sonucu | Ses kanalı ayarları silindi. |
| İptal | İşlem iptal edildi. |
| Süre aşımı | Süre doldu. |
| Yetkisiz kullanıcı | Bu işlem için yetkin yok. |
| Eksik bot izni | Bu kanalda yetkim yetersiz. |
| Beklenmeyen hata | İşlem tamamlanamadı. |
| Kanal seçildi | Kanal: #kanal. |

Bir metni değiştirirken cümlenin tamamı okunur: sonuca iliştirilmiş ikinci cümle, tekrar eden bilgi veya aynı anlamda farklı ifade kalmaz.
