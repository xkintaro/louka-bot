# Özellikler

Her komut `.env` içindeki kendi `FEATURE_<KOMUT>` anahtarıyla açılır veya kapanır ([hosting](hosting.md#ayarlar)). Yönetim yanıtları yalnızca komutu kullanana görünür. Sıfırlama komutları kırmızı **Sıfırla** / gri **Vazgeç** butonu gösterir; butona yalnızca komutu kullanan basabilir, onay tekrar yetki kontrolü yapar ve 30 saniye içinde onaylanmazsa işlem iptal olur.

## Oyunlar

### Sayı sayma — `/counting`

| Alt komut | İşlem |
|---|---|
| `setup channel` | Oyun kanalını seçer veya değiştirir; seri korunur. |
| `status` | Kanal, son sayı ve sıradaki sayı. |
| `reset` | Seriyi, son oyuncuyu ve hamle geçmişini siler. Kanal ayarı ve kişisel toplamlar kalır. |

Sunucuyu Yönet yetkisi gerekir. Setup botun Kanalı Görüntüle, Mesaj Gönder, Mesaj Geçmişini Oku, Tepki Ekle ve Mesajları Yönet izinlerini denetler.

Kurallar:
- İlk sayı 1'dir; yalnızca sıradaki pozitif tam sayı kabul edilir. `01`, `1.0`, formül veya açıklamalı mesaj kabul edilmez. En fazla 100 basamak (BigInt).
- Son geçerli sayıyı yazan bir sonrakini yazamaz; sıra kontrolü sayı kontrolünden önce gelir.
- Doğru hamle ✅, hatalı hamle ❌ alır. Hatalı hamleye kısa bir yanıt verilir ("Başka bir oyuncuyu bekle." veya "Sıradaki sayı: **N**.") ve 5 saniye sonra silinir. Hatalı mesajın kendisi 10 saniye sonra silinir. Kimse etiketlenmez, DM gönderilmez.
- Oyun kanalına başka bir bot, webhook veya slash komut yanıtı, görsel/dosya, çıkartma, embed ya da boş mesaj gelirse bot "Bu kanal oyun için ayrılmış." uyarısı verir; uyarı ve o mesaj 5 saniye sonra silinir. Sistem mesajlarına dokunulmaz.
- Hatalı mesaj seriyi değiştirmez. Düzenleme yeni hamle değildir; silme veya düzenleme ilerlemeyi geri almaz. Bot kapalıyken yazılan mesajlar sonradan taranmaz.

### Kelime türetme — `/wordchain`

| Alt komut | İşlem |
|---|---|
| `setup channel` | Oyun kanalını seçer veya değiştirir; zincir korunur. |
| `status` | Kanal, son kelime, sıradaki harf ve son sıfırlamadan beri kabul edilen kelime sayısı. |
| `reset` | Son kelimeyi, son oyuncuyu ve kullanılmış kelimeleri siler. |

Yetki ve izinler sayı saymayla aynıdır. İki oyun aynı kanala kurulamaz.

Kurallar:
- Mesaj en fazla 100 harflik tek kelime olmalı; noktalama, tire, kesme işareti ve rakam kabul edilmez. Büyük/küçük harf fark etmez; Türkçe kurala göre `İ` küçük `i`, `I` küçük `ı` sayılır.
- İlk kelime serbesttir; sonrakiler önceki kelimenin son harfiyle başlar. `ğ` ile bitene `g` ile devam edilir; `â/a`, `î/i`, `û/u` eşdeğerdir.
- Kelime sözlükte olmalı ve sıfırlamadan beri kullanılmamış olmalı. Aynı kişi art arda oynayamaz.
- Oyun dışı mesajlar (başka bot, görsel, çıkartma, embed, boş mesaj) sayı saymadaki gibi uyarılır ve 5 saniye sonra silinir.
- Hatalarda ❌ ve nedeni söyleyen 5 saniyelik yanıt; hatalı mesajın kendisi 10 saniye sonra silinir. Nedenler: sıra, biçim, sözlükte yok, yanlış harf veya kullanılmış kelime.
- Sözlük: Zemberek ana sözlüğünden süzülen 26.614 madde başı, Apache 2.0 ([kaynak ve lisans](../assets/word-chain/README.md)). Çekimli biçimler ve özel isimler sözlükte yoktur.

İki oyunda da yoğunlukta önce oyun durumu işlenir; tepki ve yanıt kuyrukları sınırlıdır, taşmada geri bildirim atlanır ama kabul ve toplamlar değişmez. Geçici ağ hatasında tepki 5 dakika boyunca tekrar denenir.

## Eğlence

### Profil — `/profile [user]`

Kendi profilini veya seçilen kişinin profilini 1000×500 PNG kart olarak herkese açık gönderir: hesap avatarı, görünen ad, sayı saymada ve kelime türetmede kabul edilen toplam hamle. Toplamlar oyun sıfırlamasıyla, kanal değişimiyle veya isim değişikliğiyle silinmez. XP, seviye ve sıralama yoktur. Bot için Dosya Ekle izni gerekir.

### Ship — `/ship user`

Komutu kullananla seçilen kişi için her seferinde yeni, 0–100 arası rastgele bir yüzde üretir ve 900×450 PNG olarak gönderir. Mesajda iki kişi etiketlenir; yüzde yalnızca görselde yazar. Sonuç saklanmaz. Dosya Ekle izni gerekir.

## İsteğe bağlı özellikler (varsayılan kapalı)

### Avatar ve banner — `/avatar user`, `/banner user`

Hesap avatarının veya bannerının bağlantısını herkese açık düz mesaj olarak gönderir (4096 boyut, hareketli görseller GIF kalır). Banner yoksa "Bu kullanıcının banner resmi yok." yazar.

### Ping — `/ping`

Yanıt süresini ve Discord bağlantı gecikmesini yalnızca kullanana gösterir: `Yanıt: 43 ms • Discord: 18 ms`.

### Ses kanalında bekleme — `/jumpvoice`

`setup channel` kanalı kaydeder ve bot oraya mikrofonu ve sesi kapalı girer; atılır veya taşınırsa 5 saniye sonra döner, hata durumunda en fazla 60 saniye arayla yeniden dener. `status` durumu gösterir, `reset` ayarı siler ve bot sesten çıkar. Sunucuyu Yönet gerekir; bot için kanala bağlanma izni gerekir.

### Mesaj temizleme — `/clear count`

Kanaldaki son 1–100 mesajı inceler ve uygun olanları siler. Sabitlenmiş ve 14 günden eski mesajlar atlanır, yerlerine daha eskileri aranmaz. Kullanıcı için Mesajları Yönet; bot için Kanalı Görüntüle, Mesaj Geçmişini Oku ve Mesajları Yönet gerekir.

### Kanal araçları — `/channel`

| Alt komut | İşlem |
|---|---|
| `lock [channel] [reason]` | @everyone için Mesaj Gönder, Alt Başlıklarda Mesaj Gönder ve alt başlık oluşturmayı kapatır. Önceki izinler kaydedilir. |
| `unlock [channel] [reason]` | Bu dört izni kilitten önceki hâline aynen döndürür; yalnızca botun kilitlediği kanallar açılır. |
| `slowmode seconds [channel]` | Yavaş modu Kapalı–6 saat arası ayarlar; yalnızca metin kanallarında. |

Kanal verilmezse komutun kullanıldığı kanal kullanılır. Kanalları Yönet gerekir; kilit için bot ayrıca Rolleri Yönet ve değiştirdiği dört izne sahip olmalıdır. Kanal içinde Mesaj Gönder izni açıkça verilmiş roller kilitten etkilenmez.

### Cezalar — `/warn`, `/timeout`, `/kick`, `/ban`, `/history`

| Komut | İşlem | Yetki |
|---|---|---|
| `/warn add user reason` | Uyarı verir, numaralı vaka açar | Üyelere Zaman Aşımı Uygula |
| `/warn list user` | Aktif uyarılar | Üyelere Zaman Aşımı Uygula |
| `/warn remove case [reason]` | Uyarıyı kaldırır; vaka geçmişte kalır | Üyelere Zaman Aşımı Uygula |
| `/warn setup count duration` | Otomatik susturma: 2–10 uyarı → seçilen süre | + Sunucuyu Yönet |
| `/warn status`, `/warn reset` | Otomatik ceza ayarını gösterir / onayla siler | reset için + Sunucuyu Yönet |
| `/timeout add user duration reason` | 1 dk, 5 dk, 10 dk, 1 saat, 1 gün veya 1 hafta susturur | Üyelere Zaman Aşımı Uygula |
| `/timeout remove user [reason]` | Susturmayı kaldırır | Üyelere Zaman Aşımı Uygula |
| `/kick user reason` | Üyeyi atar | Üyeleri At |
| `/ban add user reason [delete]` | Yasaklar; isteğe bağlı son 1 saat/1 gün/7 gün mesajlarını siler. Sunucuda olmayan kişi de yasaklanabilir | Üyeleri Yasakla |
| `/ban remove user [reason]` | Yasağı kaldırır | Üyeleri Yasakla |
| `/history user` | Bütün vakalar ve sayılar; kaldırılan uyarı üstü çizili | Üyelere Zaman Aşımı Uygula |

Kurallar:
- Kendine, bota ve sunucu sahibine işlem yapılamaz. Rolü seninkine eşit veya yüksek olana işlem yapılamaz; bu kural `/warn remove` için de geçerlidir. Yöneticiler susturulamaz.
- Botun rolü hedefin rolünden yüksek olmalıdır. Aynı kişiye eşzamanlı ikinci işlem reddedilir.
- Neden en fazla 300 karakterdir ve ekleme işlemlerinde zorunludur. Discord denetim kaydına `yetkili: neden` olarak yazılır. Hedefe DM gönderilmez.
- Vaka Discord işlemi başarılı olduktan sonra kaydedilir. Kayıt yazılamazsa işlem yine başarılı bildirilir, vaka numarası gösterilmez.
- Otomatik ceza: son otomatik cezadan sonra verilen aktif uyarılar eşiğe ulaşınca bot üyeyi susturur ve kendi adına bir vaka açar. Her uyarı yalnızca bir cezaya sayılır. Üye zaten daha uzun süre susturulmuşsa süre kısaltılmaz.

### Kayıt kanalı — `/logs`

| Alt komut | İşlem |
|---|---|
| `setup channel` | Kayıt kanalını seçer. Bot için Kanalı Görüntüle, Mesaj Gönder, Bağlantı Yerleştir ve Dosya Ekle gerekir. |
| `status` | Kanal, kapalı gruplar, bekleyen ve teslim edilemeyen kayıtlar, son gönderim ve son hata. |
| `category group state` | Bir kayıt grubunu açar veya kapatır (varsayılan hepsi açık). |
| `reset` | Kayıt kanalı ayarını siler; grup tercihleri kalır. |

Sunucuyu Yönet gerekir. Developer Portal'da **Server Members Intent** açık olmalı; denetim kaydı için bota Denetim Kaydını Görüntüle, davet takibi ve AutoMod kural adları için Sunucuyu Yönet izni verilmelidir.

| Grup | Kaydedilenler |
|---|---|
| Mesajlar | Silme (içerik ve varsa silen yetkili tek kartta), düzenleme (önce/sonra), toplu silme (silen yetkili), sabitleme |
| Üyeler | Katılma (hangi davetle), ayrılma, rol ve takma ad değişikliği |
| Cezalar | Atma, yasak, yasak kaldırma, susturma, üye temizleme ve ceza komutları; Discord menüsünden verilenler de yetkiliyle |
| Ses | Kanala girme, çıkma, geçiş; sunucu susturması, toplu taşıma, sesten çıkarma |
| Kanallar | Kanal ve alt başlık oluşturma/güncelleme/silme, izin değişiklikleri |
| Roller | Rol oluşturma/güncelleme/silme; verilen ve alınan yetkiler |
| Sunucu | Sunucu ayarları, webhook'lar, eklenen botlar |
| Davetler, Emoji ve çıkartmalar | Oluşturma, değiştirme, silme |
| AutoMod | Engellenen mesaj (kural, eşleşen ifade, içerik), AutoMod susturması, kural değişiklikleri |
| Komutlar | Bot komutlarının kullanımı ve sıfırlama sonuçları |

Görünüm ve sınırlar:
- Kartlar kalın etiketli dikey listedir; ham kimlikler karttaki **Kimlikler** butonuyla yalnızca tıklayana gösterilir. Düzenleme kartında **Mesaja git** bağlantısı vardır.
- Kullanıcı metnindeki Markdown, gizli bağlantı, başlık, liste ve alıntı etkisizleştirilir. Ekler adı, boyutu ve CDN bağlantısıyla listelenir; önizleme yoktur.
- 1.500 karakteri veya 20 satırı aşan mesaj metni kartta gösterilmez; kartta **İçerik:** `kayit.txt` yazar ve tam metin dosya olarak eklenir. Dosya eklenemiyorsa metin art arda kartlara bölünür.
- Yetkili mesaj silmede bot denetim kaydının sayaçlarını karşılaştırır; Discord art arda silmeleri birleştirse de silen kişi bulunur. Kişi kendi mesajını sildiyse Discord kayıt tutmaz, kart **Mesaj silindi** olarak kalır. Toplu silmede yetkili, toplu silme kaydından veya geçmişini silen yasaklamadan bulunur.
- Davet, kullanım sayaçları karşılaştırılarak bulunur; aynı anda birden çok katılım veya okunamayan davetler **Bilinmiyor** yazar. Üye temizleme tek kart üretir.
- Botun kendi işlemleri komut kartıyla bir kez yazılır. Bot, webhook ve sistem mesajları kaydedilmez. Mesaj içerikleri veritabanına arşivlenmez; teslim garanti edilmez.
