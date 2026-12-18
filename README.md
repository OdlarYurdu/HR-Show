# 🎬 Watch Party

İki nəfərlik "birlikdə film izlə" tətbiqi — **ekran paylaşımı (sistem səsi ilə) + mətn çatı + səs/video zəngi**.
Windows üçün quraşdırıcı (`.exe`), heç bir server qurmağa ehtiyac yoxdur.

![Otaq](docs/room.jpg)

## 📥 Yükləmə (Windows)

1. Bu repo-nun **[Releases](../../releases/latest)** səhifəsindən `WatchParty-Setup-x.y.z.exe` faylını yüklə.
2. Aç. Windows **"Windows protected your PC"** desə → **More info → Run anyway**
   (tətbiq imzalanmayıb, ona görə SmartScreen xəbərdarlıq edir — bu normaldır).
3. Quraşdırıcı masaüstünə və Start menyusuna **Watch Party** ikonu əlavə edir.

## ▶️ İstifadə

![Lobby](docs/lobby.jpg)

1. Tətbiq açılanda **təsadüfi, təhlükəsiz otaq kodu** hazır olur (məs. `k7mq-9xpt-r2va`). 📋 ilə kopyala, partnyoruna göndər.
   Kamera önizləməsində mikrofon/kameranı qoşulmadan əvvəl yoxlaya bilərsən.
2. Hər ikiniz adınızı və **eyni kodu** yazıb **Otağa qoşul** sıxırsınız.
3. Otağı ilk açan (**otaq sahibi**) partnyor üçün **"… qoşulmaq istəyir"** pəncərəsi görür → **Qəbul et**.
   Bir dəfə qəbul edilən cihaz yadda qalır — növbəti dəfə təsdiq soruşulmur.
4. Heç nə paylaşılmayanda bu adi görüntülü zəngdir (Google Meet kimi): **partnyorun kamerası tam ekranda**, səninki küncdə.
5. Filmi oynadan tərəf **Ekranı paylaş** sıxır. Seçicidə üç yol var:
   - 🎬 **Kino brauzeri** (tövsiyə olunur, saytdakı filmlər üçün) — ünvanı yaz (məs. `youtube.com`) və ya axtarış sözü yaz → **Aç**. Sayt tətbiqin daxilində, gizli pəncərədə açılır və birbaşa paylaşılır (aşağıya bax).
   - 🖥️ **Pəncərələr** / **Ekranlar** — VLC, oyun və s. üçün. **"Sistem səsini də paylaş"** açıq qalsın (yalnız Windows).
6. Film başlayanda idarəetmə paneli 3 saniyə sonra gizlənir, siçanı tərpətsən geri gəlir.

### 🎬 Kino brauzeri — film arxa fonda dayanmır
Adi brauzerdə filmi tam ekran edib `Alt+Tab` ilə tətbiqə qayıdanda sayt "pəncərə gizləndi" siqnalı alır və filmi dayandırır.
Kino brauzerində bu problem yoxdur:
- Sayt **heç vaxt "gizli" olduğunu bilmir** (`document.hidden`, `visibilitychange`, `blur` bloklanır) və arxa fonda yavaşlatma söndürülüb — tətbiq kiçildilsə də film oynayır.
- Filmi **birbaşa səhnədən idarə edirsən**: klik, siçan təkəri, klaviatura (Space, oxlar, axtarış qutusuna yazmaq) sayta ötürülür.
  Səhnəyə klik edəndə ünvan panelində **⌨️ Filmdə** görünür; klaviaturanı tətbiqə qaytarmaq üçün kənara klik et.
- Yuxarıdakı panel: geri / irəli / yenilə / ünvan sətri / **ayrıca pəncərədə aç** (saytı birbaşa öz pəncərəsində idarə etmək üçün) / bağla.
- 🛡️ **Reklam bloklayıcı** daxildir — **uBlock Origin**-in filtr siyahıları (uBO filters, EasyList, EasyPrivacy, Peter Lowe), Ghostery-nin açıq mənbəli mühərriki ilə.
  Siyahılar gündə bir dəfə avtomatik yenilənir və kompüterdə saxlanılır. Ünvan panelindəki 🛡️ nişanı bu səhifədə neçə sorğunun bloklandığını göstərir;
  sayt düzgün işləməsə, 🛡️-ə klik → söndürülür (səhifə yenilənir), yenə klik → açılır.
- Yalnız **filmin səsi** gedir — sistem səsi, bildirişlər, partnyorun səsi qarışmır. Linux/macOS-da da səslə işləyir.
- Görüntü **avtomatik 1080p**: kompüterdə aparat (GPU) H.264 kodlayıcısı varsa 1920×1080 / 30 fps (~8 Mbps), yoxdursa 1600×900 (~6 Mbps) —
  prosessor yüklənmir. Partnyorda keyfiyyət ilk 2-3 saniyədə qalxır. (DevTools: `localStorage['wp-film-q'] = '900'` / `'1080'` ilə əl ilə seçmək olar.)
- **Ekran miqyası (125–250%) düzgün işləyir**: saytdakı video tam ekrana keçəndə səhifənin ölçüsü dəyişsə də, siçan həmişə düz yerə düşür
  (məs. YouTube-da tam ekrandan çıxış düyməsi). Kino pəncərəsi ekrana sığan 16:9 ölçüdə yaradılır.
- 🔄 **Video ilişəndə özü bərpa olunur**: YouTube bəzən bir müddət sonra *"Something went wrong. Refresh or try again later"* deyib dayanır
  (reklam bloklayıcı söndürülsə də). Kino bunu (və ya 30 san-dən uzun ilişməni) aşkarlayır, səhifəni özü yeniləyir və filmi
  **ilişdiyi saniyədən** davam etdirir — hər iki tərəfə çatda bildiriş gəlir. Sonsuz dövr olmasın deyə 10 dəqiqədə ən çox 3 dəfə.
- 🔄 **Yenilə və davam et**: ünvan panelindəki yeniləmə düyməsi səhifəni yeniləyir və filmi **eyni saniyədən** (oynayırdısa, oynayaraq)
  davam etdirir — "bir şey ilişdi, restart" lazım olanda artıq vaxtı əl ilə axtarmaq lazım deyil.
- Kino ayrıca, təcrid olunmuş sessiyadır: sayt kamera/mikrofon/ekran ala bilməz, yükləmə və popup bloklanır, tətbiqin API-sinə çıxışı yoxdur.
  Sayta bir dəfə daxil olsan (YouTube və s.), giriş növbəti dəfə yadda qalır.

### ⏯️ Filmi birlikdə idarə edin
Kino brauzerində film oynayanda səhnənin altında **pleyer paneli** çıxır — **hər iki tərəfdə**:
- ▶/⏸, **10 san geri/irəli**, zaman xətti (istədiyin yerə klik), keçən/ümumi vaxt.
- Partnyor da idarə edə bilər: onun əmri paylaşanın Kino-sundakı filmə çatır. Kim basdısa, ekranın ortasında görünür (məs. `⏸ · Stark`).
  Partnyora yalnız bu düymələr verilir — sənin klaviaturan/siçanın və ya sayta başqa giriş verilmir.
- **3·2·1** (film dayanıqkən) — hər iki ekranda geri sayım, sonra film özü başlayır. "Popkornu götür 🍿".
- Saytın öz pleyeri iframe-in içində olsa da (əksər film saytları) işləyir; səhifədəki ən böyük video tapılır.

### 📹 Kamera və "yer dəyiş"
- Film gedəndə ekran **maksimum filmə** verilir: yuxarıda nazik zolaq (ünvan paneli + iki kamera yan-yana), aşağıda bir sırada
  pleyer paneli və düymələr, qalan hər şey filmdir. `K` ilə kameraları gizlətmək olar.
- **Kameranın üzərinə klik et** (və ya `P`) — kamera böyük ekrana, film kiçik pəncərəyə keçir. Yenə klik → geri.
  Bu rejimdə kamera pəncərəsini **sol aşağı küncündən dartıb böyüt/kiçilt** — ölçü yadda qalır.
- Kamera 720p/30 fps tutulur: heç nə paylaşılmayanda (və ya partnyor sənin kamerani böyüdəndə) ~2 Mbps tam keyfiyyət,
  film gedəndə isə filmə yer açmaq üçün avtomatik 360p/20 fps-ə endirilir.

### ⌨️ Qısayollar (`?` ilə tətbiqdə də görünür)

| Düymə | Funksiya |
|---|---|
| `M` | Mikrofon aç/bağla |
| `V` | Kamera aç/bağla |
| `S` | Ekranı paylaş / dayandır |
| `C` | Çat |
| `Space` | Film: oynat / dayandır (hər iki tərəf) |
| `←` / `→` | Film: 10 san geri / irəli |
| `F` (və ya filmə iki klik) | Tam ekran |
| `Enter` | Film üstündə tez mesaj yaz (çatı açmadan) |
| `R` | Reaksiya paneli |
| `1`–`8` (yuxarı sıra və ya Numpad) | Reaksiya göndər: 😂 ❤️ 😮 😢 👏 🔥 🍿 😱 |
| `9` / `0` | 🎉 Konfeti / 💕 Ürək yağışı — tam ekran |
| `D` | Partnyoru "dürt" 👉 (ekranı silkələnir) |
| `P` | Partnyorun kamerası ⇄ film (yer dəyiş) |
| `K` | Kamera pəncərələrini gizlət/göstər |
| `N` | Səs bildirişlərini aç/bağla |
| `Esc` | Pəncərəni / paneli bağla |

> Kino brauzerində səhnəyə klik etmisənsə, düymələr filmə gedir (⌨️ Filmdə). Qısayollar üçün əvvəl kənara klik et.

### 💬 Ünsiyyət
- **Film üstündə çat** — çat bağlı olanda mesajlar filmin üzərində baloncuq kimi çıxır (avatarla); `Enter` ilə çatı açmadan cavab yaz.
- **"Yazır…"** göstəricisi və **✓ / ✓✓** (partnyor mesajı gördü).
- **Emoji seçici** — çatda 😊 düyməsi; emoji kursorun yerinə əlavə olunur.
- **Böyük reaksiyalar** — reaksiya panelində 🎉 Konfeti, 💕 Ürək yağışı, 🎆 Fişəng (bütün ekranda), 👉 Dürt.
- **Kameraya iki klik** → partnyora 💗 göndərir.

### 🎨 Görünüş
- **Mövzular** (yuxarıdakı 🎚️ düyməsi): Kino (qırmızı), Gecə (mavi), AMOLED (tam qara), Bənövşə.
- **Ambient işıq** — filmin rəngləri ekranın boş kənarlarına yumşaq işıq kimi yayılır (çat açıq olanda və ya film ekrana tam sığmayanda gözəl görünür). Standart olaraq bağlıdır — zəif kompüterdə filmi yavaşlada bilər.
- **Avatar** — lobby-də adın yanındakı dairəyə klik: emoji + rəng seç; partnyor da onu görür.
- **Son otaqlar** — lobby-də son 5 otaq partnyorun adı ilə; bir kliklə qoşul (qəbul edilmiş cihaz təsdiq gözləmir).
- **Kino əlfəcinləri** — ünvan panelindəki ⭐ ilə saytı yadda saxla; seçicidə əlfəcinlər və son açılan səhifələr görünür.
  Bütün bu ayarlar yalnız sənin kompüterində saxlanılır.

### ⬆️ Avtomatik yeniləmə
v1.6.0-dan başlayaraq tətbiq yeni versiyanı **özü yoxlayır və arxa fonda yükləyir** (GitHub Releases-dən, açılandan 8 san sonra və hər 4 saatdan bir).
Hazır olanda "**Yeni versiya hazırdır — Yenidən başlat**" zolağı çıxır; basmasan, tətbiqi bağlayanda özü quraşdırılır.
⚙️ → **Tətbiq** bölməsində versiyanı görmək və "Yeniləməni yoxla" basmaq olar.
> v1.5 və daha köhnə versiyadan v1.6.0-a **bir dəfə əl ilə** keçmək lazımdır (Releases-dən `.exe`); sonrakılar avtomatikdir.

### 🩺 Problem olanda: "Diaqnostikanı kopyala"
⚙️ → **Tətbiq → Diaqnostikanı kopyala** son hadisələri (bağlantı, siqnal, keyfiyyət, Kino xətaları, bərpa, yeniləmə) bir mətn kimi
panoya kopyalayır — mesajda göndər, problemi tapmaq asanlaşır. Hesabatda **çat mesajları, otaq kodu və tam ünvanlar yoxdur** (saytdan yalnız domen).
Jurnal yalnız yaddaşda saxlanılır, diskə yazılmır və heç yerə avtomatik göndərilmir.

### Digər imkanlar
- **Reaksiyalar** — emoji hər iki ekranda film üzərində uçur.
- **Bağlantı keyfiyyəti** — yuxarı sağda ping və siqnal çubuqları; kliklə: birbaşa/relay, görüntü ölçüsü, fps, bitrate, paket itkisi.
- **Səs bildirişləri** — partnyor qoşulanda/çıxanda, mesaj gələndə və qapını "döyəndə" (🔔 ilə söndürülür).
- **Səs səviyyəsi** (🔊) — filmin və partnyorun səsi ayrıca, yalnız sənin tərəfində.
- 💬 düyməsində oxunmamış mesaj sayı.

### 📉 Partnyor filmi bulanıq (144p kimi) görürsə
- **Kino brauzerini işlət.** Brauzer pəncərəsini kiçik açıb paylaşanda partnyor o kiçik pəncərəni böyüdülmüş görür, sayt da (YouTube və s.) kiçik pleyer üçün keyfiyyəti özü aşağı salır. Kino 1080p (və ya 900p) ölçüsündə işləyir.
- Yuxarı sağdakı **ping düyməsinə** klik et: *Göndərilir/Qəbul edilir* (ölçü, fps), *Kodek* (aparat/proqram) və *Məhdudiyyət* görünür:
  - **Prosessor** — kompüter kodlamağa çatdırmır: ağır proqramları bağla, noutbuku elektrikə qoş;
  - **İnternet sürəti** — 5 GHz Wi-Fi və ya kabel, başqa yükləmələri dayandır.
- Keyfiyyət 10 saniyədən çox aşağı qalsa, paylaşan tərəfə çatda səbəbi ilə birlikdə xəbərdarlıq gəlir.
- Tərtibatçılar üçün: mənbədən işə salanda DevTools-da `localStorage['wp-codec'] = 'h264'` və ya `'vp8'` ilə kodeki əl ilə seçmək olar.

### Məsləhətlər
- **Saytdakı film üçün Kino brauzerini işlət** — iki proqramı üst-üstə qoymağa ehtiyac qalmır.
- Pəncərə paylaşanda **filmi tam ekran oynatma** — pəncərə rejimində oynat, tətbiq onu tutur; izləyən tərəf öz tətbiqində `F` ilə tam ekran edir.
- **Başqa proqramların səsini söndür** (Spotify, bildirişlər) — sistem səsi bütövlükdə paylaşılır.
- Partnyor öz səsini exo kimi eşidirsə: paylaşan tərəf **qulaqlıq** taxsın və partnyor səsini bir az azaltsın.
  Tətbiq öz səsini sistem səsindən çıxarmağı xahiş edir (`restrictOwnAudio`); sistem bunu dəstəkləmirsə, çatda xəbərdarlıq görəcəksən.
- **Netflix, Disney+, Prime** kimi DRM-li xidmətlər ekran paylaşımında **qara ekran** göstərir, Kino brauzerində isə ümumiyyətlə oynamaya bilər — bu, onların qorumasıdır.

## ⚙️ Necə işləyir

```
 Sən (Watch Party.exe) ◄──── WebRTC P2P: ekran, səs, kamera, çat ────► Partner
          │                                                            │
          ├──────────── PeerJS signaling (0.peerjs.com) ───────────────┤
          └──── ehtiyat: Nostr relay-ləri (6 ədəd, şifrələnmiş) ─────────┘
                yalnız "tanışlıq" üçün — video oradan keçmir
```

- **Server çöksə də qoşulursunuz.** Hər "tanışlıq" mesajı eyni anda iki yoldan gedir: PeerJS-in pulsuz serveri və pulsuz, dünyada
  paylanmış **Nostr relay-ləri** (damus, nos.lol, primal, nostr.mom, snort, offchain). Hansı birinci çatırsa, o işlənir, təkrar atılır.
  PeerJS serveri çöksə və ya şəbəkən onu bloklasa, bağlantı ehtiyat yolla adi kimi qurulur (~3 san). Nostr mesajları otaq kodundan
  alınan açarla **AES-GCM şifrələnir** — relay-lər məzmunu görmür. Statusun üzərinə gələndə hansı yolların işlədiyi görünür.
  Köhnə versiya (≤1.4) ilə də qoşulur (ortaq yol PeerJS serveridir).
- Otaq kodu → `wparty-v1-<kod>` ID-si. İlk gələn bu ID-ni tutur (**host**), ikinci gələn ona qoşulur (**qonaq**).
  Üçüncü şəxs "otaq doludur" mesajı alır. Host çıxsa, qonaq avtomatik host olur və partnyor geri qayıdanda yenidən qoşulur.
- Server 10 san ərzində cavab verməsə (məs. 5 GHz Wi-Fi-da bağlantı "asılı" qalanda), əlaqə kəsilib yenidən qurulur — əvvəl bu, səhv vermədən sonsuz gözləyə bilirdi.
  Yenidən cəhd 1 → 2 → 4 → 8 → 15 san fasilə ilə olur; statusda geri sayım görünür, **statusa klik** dərhal yenidən cəhd edir.
  Wi-Fi/şəbəkə dəyişəndə (2.4 ↔ 5 GHz, mobil internet) gözləmədən dərhal yenidən qoşulur.
- Wi-Fi düşsə: ölü bağlantı 15 san ərzində aşkarlanır; kamera/ekran zəngi düşsə, data bağlantısı sağ olduqca özü bərpa olunur.
- Birbaşa bağlantı qurula bilməsə (CGNAT, mobil internet), PeerJS-in pulsuz **TURN** serverləri avtomatik istifadə olunur.
- Ekran: 1080p/30fps-ə qədər, ~6 Mbps, başlanğıc bitrate 2.5 Mbps (keyfiyyət dərhal yüksək olur), `degradationPreference = balanced`
  (zəif şəraitdə ölçü kəskin düşmür, əvvəl fps bir az azalır); aparat H.264 varsa o seçilir, yoxdursa VP8. Film səsi **Opus stereo, 256 kbps**.

## 🔒 Təhlükəsizlik

| Qoruma | Necə |
|---|---|
| Otağa yad girişi | Qonaq **otaq sahibinin təsdiqi** olmadan heç bir kamera/mikrofon/ekran almır; qəbul ediləndən sonra 128-bit token yadda saxlanılır |
| Kodun təxmin edilməsi | Kod `crypto.getRandomValues` ilə 12 simvol (~59 bit); əl ilə yazılan kod ən azı 8 simvol olmalıdır |
| Spam / flood | Saniyədə 40 mesaj limiti, reaksiya/effekt/dürt limitləri, partnyorun pleyer əmrləri saniyədə 8, çat tarixçəsi 300 mesajla məhdud |
| Electron | `contextIsolation`, `sandbox`, Node API yoxdur, sərt CSP, DevTools quraşdırılmış versiyada bağlı, naviqasiya/yönləndirmə/webview/yeni pəncərə bloklanır |
| IPC | Yalnız öz səhifəmizdən gələn sorğular; ekran yalnız seçicidə göstərilən mənbədən, seçimdən 15 san ərzində, bir dəfə tutulur |
| İcazələr | Yalnız kamera/mikrofon, ekran, tam ekran, kopyalama — və yalnız tətbiqin öz səhifəsinə |
| Kino brauzeri | Ayrı sessiya (`persist:film`), `sandbox`, Node/API yoxdur; yalnız `http(s)`; kamera/mikrofon/ekran/yükləmə/popup bloklanır; siçan/klaviatura ötürülməsi main-də yoxlanılır (tip, koordinat, limit); reklam/izləyici sorğuları uBO filtrləri ilə bloklanır; partnyor yalnız pleyer əmrləri (oynat/dayandır/irəli-geri) göndərə bilər, main-də yoxlanılır |
| Electron fuses | `RunAsNode`, `NODE_OPTIONS`, `--inspect` söndürülüb; ASAR bütövlüyü yoxlanılır, tətbiq yalnız ASAR-dan yüklənir |
| Ehtiyat siqnal kanalı | Nostr hadisələri otaq kodundan törədilən açarla AES-GCM şifrələnir, hər sessiya üçün yeni birdəfəlik açar; köhnə/təkrar hadisələr və başqa otaqlar atılır; yalnız "ephemeral" növ (relay-lər saxlamır) |
| CI | Action-lar commit SHA ilə bərkidilib, build job-u yalnız oxuma icazəsi ilə işləyir, PeerJS faylının hash-i npm paketi ilə, Nostr kripto paketi isə yenidən build edilərək yoxlanılır |
| Avtomatik yeniləmə | Yalnız bu repo-nun GitHub Releases-dən (HTTPS); quraşdırıcının SHA-512 hash-i `latest.yml` ilə yoxlanılır; yalnız quraşdırılmış Windows versiyasında aktivdir |

**Bilinməli məhdudiyyətlər**
- P2P bağlantıda partnyor sənin **IP ünvanını** görə bilər (bütün P2P zəng tətbiqlərində belədir).
- Kodu bilən biri sizdən **əvvəl** otağı açarsa, qoşulanda partnyorunun adını yox, onun adını görəcəksən — tanımırsansa **Rədd et**.
- PeerJS-in pulsuz serverləri (signaling + TURN) ictimaidir; yüklənmə olanda gecikə bilər. Siqnal üçün Nostr ehtiyatı var, amma TURN (relay) üçün yoxdur — relay bağlantısında keyfiyyət aşağı ola bilər.

## 🛠️ Mənbədən işə salmaq / build

```bash
npm install
npm start            # tətbiqi development rejimində açır
npm run dist         # dist/WatchParty-Setup-<versiya>.exe (Windows-da və ya wine ilə)
```

### 🧪 Testlər
```bash
npm run test:unit                # brauzersiz: modul ardıcıllığı, IPC kanalları, paket faylları, yeniləmə konfiqi (~1 san)
xvfb-run -a npm test             # hamısı: unit + brauzer E2E + Electron Kino (Linux-da virtual ekranla, ~10 dəq)
node tests/run.js --list         # suitlərin siyahısı; node tests/run.js kino — yalnız biri
```
E2E testləri iki Chromium + Electron açır, lokal serverlər qaldırır (`src/` → 8765, test film saytı → 8766) və
ictimai PeerJS serveri / Nostr relay-lərindən real yolla qoşulur. Test filmi (`film.webm`) ilk dəfə `ffmpeg` ilə yaradılır.
GitHub Actions-da hər push-da işləyir (`.github/workflows/test.yml`). Ekran şəkilləri və diaqnostika nümunəsi: `tests/output/`.

### Yeni versiya buraxmaq
1. `package.json`-da `version`-u artır (məs. `1.6.0`), commit və push et.
2. GitHub-da **Releases → Draft a new release** → yeni tag yaz (`v1.6.0`, versiya ilə **eyni** olmalıdır) → **Publish release**.
3. GitHub Actions Windows-da `.exe`-ni build edib həmin Release-ə `latest.yml` və `.blockmap` ilə birlikdə avtomatik əlavə edir
   (~5-10 dəq, `.github/workflows/build.yml`). Quraşdırılmış tətbiqlər yeni versiyanı bu fayllardan tapır.

Actions tabında **Run workflow** ilə Release-siz də build etmək olar — `.exe` artifact kimi yüklənir.

### Brauzer versiyası
`src/` qovluğu statik saytdır — Electron olmadan brauzerdə də işləyir (məs. GitHub Pages-də host etmək olar).
Beləliklə partnyor telefondan və ya Linux/macOS-dan da qoşula bilər (telefondan yalnız izləmək mümkündür).

## 📁 Fayllar

| Fayl | Rolu |
|---|---|
| `main.js` | Electron main: pəncərə, icazələr, ekran seçicisi, Kino brauzeri, `setDisplayMediaRequestHandler` (sistem səsi / tab səsi), IPC yoxlaması |
| `preload.js` | Renderer-ə yalnız ekran seçicisi və Kino idarəsi (naviqasiya, pleyer) API-sini açır |
| `adblock.js` | Kino üçün reklam bloklayıcı: filtr siyahılarını yükləyir/saxlayır, aç/söndür, bloklanan sayğac (`@ghostery/adblocker-electron`, MPL-2.0) |
| `updater.js` | Avtomatik yeniləmə (`electron-updater`, GitHub Releases) — yalnız quraşdırılmış Windows versiyasında |
| `diag.js` | Diaqnostika jurnalı (yaddaşda, son 500 sətir) |
| `film-guard.js` | Kino brauzerinin preload-u: saytdan "gizli pəncərə" siqnallarını gizlədir (API açmır) |
| `src/js/*.js` | Renderer, mövzulara bölünmüş (core, look, lobby, peer, conn, calls, share, kino, player, devices, stats, reactions, chat, ui, controls, system, boot) — `index.html`-də ardıcıllıqla yüklənir |
| `src/index.html`, `src/style.css` | UI (4 mövzu) |
| `src/signal.js` | Ehtiyat siqnal kanalı: PeerJS üçün "server" — PeerJS serveri + Nostr relay-ləri birlikdə |
| `src/vendor/peerjs.min.js` | PeerJS 1.5.5 (MIT) |
| `src/vendor/nostr-crypto.min.js` | Nostr imzası üçün `@noble/curves` + `@noble/hashes` (MIT); mənbə `tools/nostr-crypto.entry.js`, `npm run vendor:nostr` |
| `build/icon.*` | Tətbiq ikonu |
| `docs/*.jpg` | README şəkilləri |
| `tests/` | Unit (`node:test`) və E2E (Playwright: brauzer + Electron) testləri, `tests/run.js` |
| `.github/workflows/build.yml` | Windows `.exe` build + Release (`latest.yml` ilə) |
| `.github/workflows/test.yml` | Hər push-da testlər |
