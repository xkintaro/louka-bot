# Kurulum ve hosting

## Discord tarafı

1. [Developer Portal](https://discord.com/developers/applications)'da uygulama oluşturun. **Bot** bölümünde token alın ve **Message Content Intent**'i açın (oyunlar mesaj içeriğini okur). `FEATURE_LOGS=on` kullanılacaksa **Server Members Intent** de açılmalıdır.
2. **OAuth2 → URL Generator**'da `bot` ve `applications.commands` kapsamlarıyla davet bağlantısı oluşturup botu sunucuya ekleyin.
3. Eğlence özellikleri için bot izinleri: Kanalı Görüntüle, Mesaj Gönder, Mesaj Geçmişini Oku, Tepki Ekle, Mesajları Yönet (hatalı oyun mesajlarını silmek için), Dosya Ekle. Yönetici izni gerekmez. Moderasyon, kayıt veya ses açılırsa [özellikler](features.md) belgesindeki izinler eklenir ve bot rolü yönetilecek rollerin üstüne taşınır.

## Ayarlar

Bütün ayarlar ortam değişkenidir. Yerelde `.env.example` dosyası `.env` olarak kopyalanır; hosting'de aynı değişkenler panelin ortam değişkenleri bölümüne girilir veya `.env` dosyası yüklenir. Panelde tanımlı değer `.env`'dekinin önüne geçer. Her satırın açıklaması [.env.example](../.env.example) içindedir.

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `DISCORD_TOKEN` | — | Zorunlu. Bot token'ı. |
| `DISCORD_GUILD_ID` | — | Zorunlu. Botun çalışacağı sunucu. |
| `FEATURE_<KOMUT>` | eğlence `on`, diğerleri `off` | Komut başına aç/kapat: `on`/`off` (`true`/`false`, `1`/`0`). |
| `COMMAND_SYNC` | `on` | Açılışta sunucunun komut listesini açık komutlarla değiştirir. |
| `DISCORD_APPLICATION_ID` | — | Yalnızca `npm run commands:deploy` için. |
| `DATABASE_PATH` | `data/louka.sqlite` | Veritabanı dosyası. |
| `DATABASE_BACKUP_DIR` | `backups` | Otomatik yedek klasörü. |
| `DATABASE_BACKUP_DAYS` | `7` | Son yedek bu kadar günden eskiyse yeni yedek alınır; `0` kapatır. |
| `DATABASE_BACKUP_KEEP` | `4` | Saklanan otomatik yedek sayısı; `0` hiçbirini silmez. |
| `SHUTDOWN_TIMEOUT_MS` | `10000` | Kapanışta açık işler için en uzun bekleme. |

Hatalı değer açılışı durdurur ve hatalı değişkenin adını yazar. Bir özelliğin bütün komutları kapalıysa o özelliğin modülü yüklenmez; intent'leri ve olay dinleyicileri de devreye girmez. Ayar değişikliği yeniden başlatınca geçerli olur; `COMMAND_SYNC=on` iken kapatılan komutlar sunucudan da kalkar.

## Başlatma

Node.js 22.14 veya üstü gerekir.

```sh
npm ci
npm start
```

`npm start` ve `node index.js` aynıdır. Başlatıcı:

1. `.env` dosyası varsa yükler.
2. `src/` içindeki bir dosya `dist/` karşılığından yeniyse veya `dist/` yoksa kodu tip kontrolü yapmadan çevirir. Bu yol tam derlemeden daha az bellek kullanır; tip kontrolü `npm run check` ile yapılır.
3. Botu açar: ayarları doğrular, aynı makinede ikinci kopyayı engelleyen süreç kilidini alır, gerekiyorsa veritabanı şemasını kurar veya yükseltir, Discord'a bağlanır ve komutları eşitler.

Ölçülen bellek: çalışan bot yaklaşık 80 MB; ilk açılıştaki çeviri dahil en yüksek değer yaklaşık 165 MB.

## Hosting kontrol listesi

- Node 22 seçin. Başlatma komutu `npm start`; dosya adı soruluyorsa `index.js`.
- `npm install` veya `npm ci` çalışmalı. Çeviri için gereken TypeScript normal bağımlılıktır; geliştirme paketleri kurulmasa da bot açılır.
- **Kalıcı disk şarttır.** `DATABASE_PATH` ve `DATABASE_BACKUP_DIR` yeniden başlatmada silinmeyen bir yerde olmalı; yoksa oyun ilerlemesi ve profil toplamları sıfırlanır.
- En az 256 MB RAM önerilir.
- Aynı token'la tek kopya çalıştırın. Farklı makinelerdeki iki kopya birbirini engelleyemez ve her mesajı iki kez işler.
- Bot kendi başına yeniden başlamaz; çökme veya kapanmada yeniden başlatma hosting'in işidir.

## İzleme

- `info` kayıtları stdout'a, `warn` ve `error` kayıtları stderr'e JSON olarak gider. Token ve mesaj içeriği yazılmaz.
- Açılışta `Discord'a bağlandı: ...` ve `Komutlar eşitlendi: count=N` kayıtları görünür.
- Dakikada bir sağlık kaydı: aktif iş sayısı, bellek, olay döngüsü gecikmesi, hazır durumu ve Gateway ping'i.
- `/ping` gecikmeyi, `/logs status` (açıksa) kayıt teslim durumunu gösterir.

## Yedek ve geri yükleme

- Otomatik yedek, en yeni yedek `DATABASE_BACKUP_DAYS` günden eskiyse alınır; saatte bir kontrol edilir. Yeniden başlatma yedek üretmez. Yalnızca son `DATABASE_BACKUP_KEEP` otomatik yedek tutulur. Yedek hatası loglanır, bot çalışmaya devam eder.
- Şema yükseltmesi gerekiyorsa bot önce doğrulanmış `louka-pre-...sqlite` yedeği alır; yedek alınamazsa yükseltme yapılmaz.
- Elle yedek: `npm run db:backup`. Yedekler `integrity_check` ile doğrulanır. Elle ad verilmiş dosyalar otomatik silinmez.
- Geri yükleme bot durdurulmuşken ve yalnızca yeni bir dosyaya yapılır:

```sh
npm run db:restore -- backups/louka-ORNEK.sqlite data/geri-yuklenen.sqlite
```

Ardından `DATABASE_PATH` yeni dosyaya yönlendirilir. Var olan bir veritabanının veya WAL dosyasının üzerine kopyalanmaz. Aynı diskteki yedek disk arızasına karşı koruma değildir.

## Yerel çalıştırma

```sh
npm run dev
```

Kaynaktan, değişiklikleri izleyerek çalıştırır. Discord'a doğrudan erişilemeyen ağlarda bot ancak VPN veya benzeri bir bağlantı açıkken bağlanır; bağlantı yoksa açılış `UND_ERR_CONNECT_TIMEOUT` ile durur.
