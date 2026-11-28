# Geliştirme

TypeScript (strict, `exactOptionalPropertyTypes`), discord.js 14, better-sqlite3 ve `@napi-rs/canvas` ile tek sunucuya özel, tek süreçli modüler bir bot. Testler `node:test` ve `tsx` ile Discord'a bağlanmadan çalışır.

```sh
npm run dev              # kaynaktan, izleme modunda
npm run check            # tip kontrolü + testler + derleme (CI aynı komutu Windows ve Linux'ta çalıştırır)
npm run commands:plan    # açık özelliklerin komut JSON'u; ağ kullanmaz
npm run commands:deploy  # komutları elle yayımlar; DISCORD_APPLICATION_ID gerekir
npm run db:migrate | db:backup | db:restore -- <yedek> <yeni-dosya>
```

## Dosya düzeni

```text
index.js               Başlatıcı: .env, gerektiğinde tip kontrolsüz çeviri, dist/index.js
src/
  index.ts             Süreç sinyalleri, kritik hatalar, kapanış süresi sınırı
  app.ts               Yaşam döngüsü: kilit, veritabanı, yedek zamanlayıcısı, intent'ler, komut eşitleme, sağlık kaydı
  config.ts            Ortam değişkenleri; FEATURES listesi ve varsayılan açık özellikler
  messages.ts          Bütün kullanıcı, log ve CLI metinleri
  core/                Modül sözleşmesi, kayıt (registry), slash yönlendirme, iş takibi, log, süreç kilidi
  modules/index.ts     Modül listesi: her modülün taşıdığı komutlar ve özellik süzgeci
  modules/<özellik>/   Komutlar, olay adaptörleri, servisler, veri erişimi
  storage/             SQLite bağlantısı, migration'lar, yedek ve geri yükleme
  scripts/             Komut yayını ve veritabanı CLI'si
assets/                Kart arka planı ve kelime oyunu sözlüğü (dist/ yanında bulunmalı)
test/                  Davranış testleri
```

## Modüller

`BotModule`:

- `id`: benzersiz, küçük harfli kimlik. `dependencies`: önce başlatılacak modüller; eksik bağımlılık veya döngü açılışı durdurur.
- `intents`, `partials`: modülün istediği Discord intent'leri. İstemci yalnızca yüklenen modüllerinkini ister.
- `register(registrar)`: senkron komut ve olay kaydı. Ağ, zamanlayıcı veya başka yan etki başlatmaz; komut yayını aracı da bu metodu çağırır.
- `start(context)`, `stop()`: kaynakları açar ve kapatır. `stop()` kısmen açılmış kaynakları da kapatabilmeli; modüller ters bağımlılık sırasıyla kapanır.

`registrar.on()` olayın `guildId`/`guild.id` alanını denetler; yapılandırılmamış sunucunun ve sunucusu belirlenemeyen olaylar işlenmez. Ürün olayları doğrudan `client.on()` ile kaydedilmez.

Yeni bir komut eklemek için: modülü `src/modules/<özellik>/` altında yazın, `modules/index.ts` listesine komut adlarıyla ekleyin, komut adını `config.ts` içindeki `FEATURES` listesine (gerekirse `DEFAULT_FEATURES`'a) ve `.env.example`'a ekleyin. `test/features.test.ts` her anahtarın yalnızca kendi komutunu açtığını doğrular.

## Komut yürütme

- Komutlarda `data` ve `execute()` zorunludur. `userPermissions`, `botPermissions` ve `policies` ortak kontrol noktalarıdır; alan kuralları (ör. rol hiyerarşisi) modüle aittir. Discord'daki görünürlük için builder'a ayrıca `default_member_permissions` verilir.
- Uzun işler `defer: 'ephemeral'` veya `'public'` seçer ve `editReply()` kullanır; Discord ilk yanıt için 3 saniye tanır.
- `UserError` kullanıcıya gösterilebilen rettir; diğer hatalar loglanır ve genel hata yanıtı verilir. Komutun `audit` sonucu, kayıt kanalı açıksa komut kartına eklenir.
- Kapanışta yeni iş alınmaz, `context.signal` iptal edilir, aktif işler beklenir, modüller ve istemci kapatılır. Ağ çağrıları sinyali kullanmalı; transaction içinde ağ beklenmez.

## Veritabanı

- SQLite, WAL, `synchronous=FULL`, `foreign_keys=ON`, 5 saniye busy timeout. Bağlantı ömrü boyunca en fazla 128 hazır SQL ifadesi paylaşılır.
- Migration'lar `src/storage/database.ts` içindedir ve **yalnızca sona eklenir**: uygulanmış bir migration'ın SQL'i değiştirilmez, sürüm ve SHA-256 sağlama toplamı `schema_migrations` tablosunda tutulur; değişmiş veya bilinmeyen migration açılışı durdurur. Sürüm 1 ilk yayının tam şemasıdır.
- Kullanıcı, hamle, oyun durumu ve kişisel toplam aynı immediate transaction'da yazılır. Oyunlar son değerlendirilen mesaj kimliğini saklar; geciken veya tekrar gelen olaylar yeni hamleye dönüşmez.
- Şema gerektiğinde açılıştan önce doğrulanmış `louka-pre-...` yedeği alınır. Otomatik yedekler en yeni yedeğin yaşına göre alınır ([hosting](hosting.md#yedek-ve-geri-yükleme)).

## Testler

- Testler gerçek token ve ağ kullanmaz; süreç kilidi testi yerel bir OS endpoint'i açar.
- `test/messages.test.ts` üretim koduna dağılmış metinleri yakalar: yeni metin `src/messages.ts`'e eklenir ([metin kuralları](message-style.md)).
- Canlı Discord izinleri ve bağlantısı testlerle doğrulanmış sayılmaz.

Sharding yöneticisi, dağıtık kilit, kalıcı iş kuyruğu veya harici servis yoktur.
