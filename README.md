# 🎬 Watch Party

İki nəfərlik "birlikdə film izlə" tətbiqi — **ekran paylaşımı (sistem səsi ilə) + mətn çatı + səs/video zəngi**.
Windows üçün quraşdırıcı (`.exe`), heç bir server qurmağa ehtiyac yoxdur.

## 📥 Yükləmə (Windows)

1. Bu repo-nun **[Releases](../../releases/latest)** səhifəsindən `WatchParty-Setup-x.y.z.exe` faylını yüklə.
2. Aç. Windows **"Windows protected your PC"** desə → **More info → Run anyway**
   (tətbiq imzalanmayıb, ona görə SmartScreen xəbərdarlıq edir — bu normaldır).
3. Quraşdırıcı masaüstünə və Start menyusuna **Watch Party** ikonu əlavə edir.

## ▶️ İstifadə

1. Biriniz **🎲** ilə otaq kodu yaradır (məs. `kino-x7k2p9qa`), kodu partnyoruna göndərir.
2. Hər ikiniz adınızı və **eyni kodu** yazıb **Otağa qoşul** sıxırsınız.
3. Filmi oynadan tərəf **🖥️ Ekranı paylaş** → filmin pəncərəsini (VLC, brauzer…) və ya bütün ekranı seç.
   - **"Sistem səsini də paylaş"** işarəli qalsın — filmin səsi belə gedir.
4. İdarəetmə:
   | Düymə | Funksiya |
   |---|---|
   | 🎙️ / 📷 | Mikrofon / kamera |
   | 🎬 | Filmin səs səviyyəsi (yalnız sənin tərəfində) |
   | 🗣️ | Partnyorun səs səviyyəsi |
   | ⛶ (və ya səhnəyə iki klik) | Tam ekran |
   | 💬 | Çatı gizlət/göstər |

### Məsləhətlər
- **Filmi tam ekran oynatma** — pəncərə rejimində oynat, tətbiq onu tutur; izləyən tərəf öz tətbiqində ⛶ ilə tam ekran edir.
- **Başqa proqramların səsini söndür** (Spotify, bildirişlər) — sistem səsi bütövlükdə paylaşılır.
- Partnyor öz səsini exo kimi eşidirsə: paylaşan tərəf **qulaqlıq** taxsın və 🗣️ səsini bir az azaltsın.
  Tətbiq Windows-dan öz səsini sistem səsindən çıxarmağı xahiş edir (`restrictOwnAudio`); əgər sistem bunu
  dəstəkləmirsə, çatda xəbərdarlıq görəcəksən.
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
- Birbaşa bağlantı qurula bilməsə (CGNAT, mobil internet), PeerJS-in pulsuz **TURN** serverləri (`eu-0.turn.peerjs.com`) avtomatik istifadə olunur.
- Ekran: 1080p/30fps-ə qədər, ~6 Mbps; `contentHint = motion` — film üçün axıcılıq prioritetdir.
- Təhlükəsizlik: `contextIsolation`, `sandbox`, Node API renderer-də yoxdur, CSP aktivdir, xarici naviqasiya bloklanır,
  ekran yalnız tətbiqin öz seçicisindən keçəndə tutulur.

## 🛠️ Mənbədən işə salmaq / build

```bash
npm install
npm start            # tətbiqi development rejimində açır
npm run dist         # dist/WatchParty-Setup-<versiya>.exe (Windows-da və ya wine ilə)
```

### Yeni versiya buraxmaq
1. `package.json`-da `version`-u artır (məs. `1.0.1`), commit və push et.
2. GitHub-da **Releases → Draft a new release** → yeni tag yaz (`v1.0.1`) → **Publish release**.
3. GitHub Actions Windows-da `.exe`-ni build edib həmin Release-ə avtomatik əlavə edir (~5-10 dəq,
   `.github/workflows/build.yml`).

Actions tabında **Run workflow** ilə Release-siz də build etmək olar — `.exe` artifact kimi yüklənir.

### Brauzer versiyası
`src/` qovluğu statik saytdır — Electron olmadan brauzerdə də işləyir (məs. GitHub Pages-də host etmək olar).
Beləliklə partnyor telefondan və ya Linux/macOS-dan da qoşula bilər (telefondan yalnız izləmək mümkündür).

## 📁 Fayllar

| Fayl | Rolu |
|---|---|
| `main.js` | Electron main: pəncərə, icazələr, ekran seçicisi, `setDisplayMediaRequestHandler` (sistem səsi) |
| `preload.js` | Renderer-ə yalnız `getSources` / `selectSource` açır |
| `src/app.js` | PeerJS otaq məntiqi, WebRTC zəngləri, ekran paylaşımı, çat |
| `src/index.html`, `src/style.css` | UI |
| `src/vendor/peerjs.min.js` | PeerJS 1.5.5 (MIT) |
| `build/icon.*` | Tətbiq ikonu |
| `.github/workflows/build.yml` | Windows `.exe` build + Release |
