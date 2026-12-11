# Antigravity Uzaktan (Android)

Kotlin ve Jetpack Compose ile geliştirilmiş yerel ağ (LAN) uzaktan kontrol Android uygulaması.

## Özellikler

- **Bağlantı & Token Ayarları**: `baseUrl` (örn. `http://<PC-IP>:3847` veya QR ile alınan tünel adresi) ve `bridgeToken` değerlerini cihazda `SharedPreferences` içinde kalıcı olarak saklar; `GET /health` ile bağlantıyı test eder (`Bağlandı`, `Token gerekli`, `Bağlantı hatası`).
- **Açık Pencereler & Gönderim**: `GET /windows` ile açık Antigravity pencerelerini başlık ve PID bilgisiyle listeler, `GET /projects` ile proje önerilerini getirir, `POST /windows/dispatch` ile talimatı hedef pencereye gönderir. Sunucuda `/windows/dispatch` yoksa otomatik olarak `POST /tasks` kuyruğuna geri düşer.
- **Yerel HTTP Desteği**: `INTERNET` izni, `usesCleartextTraffic="true"` ve `network_security_config.xml` ile yerel ağdaki `http://192.168.x.x:3847` isteklerine izin verir.

## Android Studio ile Açma ve Telefona Kurma

1. **Android Studio** içinde **File > Open...** seçerek `android-remote` klasörünü açın.
2. Android Studio, `gradle/wrapper/gradle-wrapper.properties` üzerinden Gradle 8.7 kurulumunu otomatik indirip projeyi senkronize edecektir.
3. Telefonunuzda **Geliştirici Seçenekleri > USB Hata Ayıklama** veya **Kablosuz Hata Ayıklama (Wireless Debugging)** özelliğini açıp cihazı seçin ve **Run (Shift+F10)** ile yükleyin.

## Bilgisayar Tarafı (`bridge.ts`) Notları

- Telefonun yerel ağdan bilgisayara erişebilmesi için köprü sunucusunu LAN arayüzünde çalıştırın (ör. `.env` içinde `BRIDGE_HOST=0.0.0.0`, `BRIDGE_PORT=3847`, güçlü bir `BRIDGE_AUTH_TOKEN`).
- Windows Güvenlik Duvarı engellerse `3847` TCP portuna yerel ağ (Private network) için gelen kuralı ekleyin.
- Sunucuda henüz `/windows` veya `/windows/dispatch` uç noktaları yoksa uygulama bunu bildirir ve talimatları otomatik olarak `POST /tasks` kuyruğuna ekler.
