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
4. Filmi oynadan tərəf **Ekranı paylaş** → filmin pəncərəsini (VLC, brauzer…) və ya bütün ekranı seç.
   - **"Sistem səsini də paylaş"** açıq qalsın — filmin səsi belə gedir.
5. Film başlayanda idarəetmə paneli 3 saniyə sonra gizlənir, siçanı tərpətsən geri gəlir.

### ⌨️ Qısayollar (`?` ilə tətbiqdə də görünür)

| Düymə | Funksiya |
|---|---|
| `M` | Mikrofon aç/bağla |
| `V` | Kamera aç/bağla |
| `S` | Ekranı paylaş / dayandır |
| `C` | Çat |
| `F` (və ya səhnəyə iki klik) | Tam ekran |
| `R` | Reaksiya paneli |
| `1`–`8` | Reaksiya göndər: 😂 ❤️ 😮 😢 👏 🔥 🍿 😱 |
| `K` | Kamera pəncərələrini gizlət/göstər |
| `N` | Səs bildirişlərini aç/bağla |
| `Esc` | Pəncərəni / paneli bağla |

### Digər imkanlar
- **Reaksiyalar** — emoji hər iki ekranda film üzərində uçur.
- **Bağlantı keyfiyyəti** — yuxarı sağda ping və siqnal çubuqları; kliklə: birbaşa/relay, görüntü ölçüsü, fps, bitrate, paket itkisi.
- **Səs bildirişləri** — partnyor qoşulanda/çıxanda, mesaj gələndə və qapını "döyəndə" (🔔 ilə söndürülür).
- **Səs səviyyəsi** (🔊) — filmin və partnyorun səsi ayrıca, yalnız sənin tərəfində.
- Çat bağlı olanda yeni mesaj **bildiriş** kimi görünür, 💬 düyməsində oxunmamış sayı.

### Məsləhətlər
- **Filmi tam ekran oynatma** — pəncərə rejimində oynat, tətbiq onu tutur; izləyən tərəf öz tətbiqində `F` ilə tam ekran edir.
- **Başqa proqramların səsini söndür** (Spotify, bildirişlər) — sistem səsi bütövlükdə paylaşılır.
- Partnyor öz səsini exo kimi eşidirsə: paylaşan tərəf **qulaqlıq** taxsın və partnyor səsini bir az azaltsın.
  Tətbiq öz səsini sistem səsindən çıxarmağı xahiş edir (`restrictOwnAudio`); sistem bunu dəstəkləmirsə, çatda xəbərdarlıq görəcəksən.
- **Netflix, Disney+, Prime** kimi DRM-li xidmətlər ekran paylaşımında **qara ekran** göstərir — bu, onların qorumasıdır.

## ⚙️ Necə işləyir

```
 Sən (Watch Party.exe) ◄──── WebRTC P2P: ekran, səs, kamera, çat ────► Partner
          │                                                            │
          └──────────── PeerJS signaling (0.peerjs.com) ───────────────┘
                     yalnız "tanışlıq" üçün — video oradan keçmir
```

- Otaq kodu → `wparty-v1-<kod>` ID-si. İlk gələn bu ID-ni tutur (**host**), ikinci gələn ona qoşulur (**qonaq**).
  Üçüncü şəxs "otaq doludur" mesajı alır. Host çıxsa, qonaq avtomatik host olur və partnyor geri qayıdanda yenidən qoşulur.
- Wi-Fi düşsə: ölü bağlantı 15 san ərzində aşkarlanır, yenidən qoşulma artan fasilələrlə (1.5 → 30 san) avtomatik olur;
  kamera/ekran zəngi düşsə, data bağlantısı sağ olduqca özü bərpa olunur.
- Birbaşa bağlantı qurula bilməsə (CGNAT, mobil internet), PeerJS-in pulsuz **TURN** serverləri avtomatik istifadə olunur.
- Ekran: 1080p/30fps-ə qədər, ~6 Mbps, `contentHint = motion`; film səsi **Opus stereo, 256 kbps**.

## 🔒 Təhlükəsizlik

| Qoruma | Necə |
|---|---|
| Otağa yad girişi | Qonaq **otaq sahibinin təsdiqi** olmadan heç bir kamera/mikrofon/ekran almır; qəbul ediləndən sonra 128-bit token yadda saxlanılır |
| Kodun təxmin edilməsi | Kod `crypto.getRandomValues` ilə 12 simvol (~59 bit); əl ilə yazılan kod ən azı 8 simvol olmalıdır |
| Spam / flood | Saniyədə 40 mesaj limiti, reaksiya limiti, çat tarixçəsi 300 mesajla məhdud |
| Electron | `contextIsolation`, `sandbox`, Node API yoxdur, sərt CSP, DevTools quraşdırılmış versiyada bağlı, naviqasiya/yönləndirmə/webview/yeni pəncərə bloklanır |
| IPC | Yalnız öz səhifəmizdən gələn sorğular; ekran yalnız seçicidə göstərilən mənbədən, seçimdən 15 san ərzində, bir dəfə tutulur |
| İcazələr | Yalnız kamera/mikrofon, ekran, tam ekran, kopyalama — və yalnız tətbiqin öz səhifəsinə |
| Electron fuses | `RunAsNode`, `NODE_OPTIONS`, `--inspect` söndürülüb; ASAR bütövlüyü yoxlanılır, tətbiq yalnız ASAR-dan yüklənir |
| CI | Action-lar commit SHA ilə bərkidilib, build job-u yalnız oxuma icazəsi ilə işləyir, PeerJS faylının hash-i npm paketi ilə yoxlanılır |

**Bilinməli məhdudiyyətlər**
- P2P bağlantıda partnyor sənin **IP ünvanını** görə bilər (bütün P2P zəng tətbiqlərində belədir).
- Kodu bilən biri sizdən **əvvəl** otağı açarsa, qoşulanda partnyorunun adını yox, onun adını görəcəksən — tanımırsansa **Rədd et**.
- PeerJS-in pulsuz serverləri (signaling + TURN) ictimaidir; yüklənmə olanda gecikə bilər. Relay (TURN) bağlantısında keyfiyyət aşağı ola bilər.

## 🛠️ Mənbədən işə salmaq / build

```bash
npm install
npm start            # tətbiqi development rejimində açır
npm run dist         # dist/WatchParty-Setup-<versiya>.exe (Windows-da və ya wine ilə)
```

### Yeni versiya buraxmaq
1. `package.json`-da `version`-u artır (məs. `1.1.1`), commit və push et.
2. GitHub-da **Releases → Draft a new release** → yeni tag yaz (`v1.1.1`) → **Publish release**.
3. GitHub Actions Windows-da `.exe`-ni build edib həmin Release-ə avtomatik əlavə edir (~5-10 dəq,
   `.github/workflows/build.yml`).

Actions tabında **Run workflow** ilə Release-siz də build etmək olar — `.exe` artifact kimi yüklənir.

### Brauzer versiyası
`src/` qovluğu statik saytdır — Electron olmadan brauzerdə də işləyir (məs. GitHub Pages-də host etmək olar).
Beləliklə partnyor telefondan və ya Linux/macOS-dan da qoşula bilər (telefondan yalnız izləmək mümkündür).

## 📁 Fayllar

| Fayl | Rolu |
|---|---|
| `main.js` | Electron main: pəncərə, icazələr, ekran seçicisi, `setDisplayMediaRequestHandler` (sistem səsi), IPC yoxlaması |
| `preload.js` | Renderer-ə yalnız `getSources` / `selectSource` açır |
| `src/app.js` | Otaq məntiqi, təsdiq, WebRTC zəngləri, ekran paylaşımı, çat, reaksiyalar, keyfiyyət, qısayollar |
| `src/index.html`, `src/style.css` | UI (kinoteatr teması) |
| `src/vendor/peerjs.min.js` | PeerJS 1.5.5 (MIT) |
| `build/icon.*` | Tətbiq ikonu |
| `docs/*.jpg` | README şəkilləri |
| `.github/workflows/build.yml` | Windows `.exe` build + Release |
