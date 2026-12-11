# Zenith — Android Remote Client for Antigravity

Native Kotlin & Jetpack Compose Android application for controlling desktop **Gemini Antigravity** sessions securely from anywhere — built to pair in one scan with the PC bridge in the [root repository](../README.md).

## Features

- **Single-Use QR Pairing + Hardware-Encrypted Storage**: Scan the 5-minute single-use `pairCode` QR displayed by `Start-Zenith.bat`, exchange it via `POST /pair/exchange`, and store the resulting session token encrypted with **Android Keystore (`AES/GCM/NoPadding`)**.
- **Reliable Connection State Machine**: Observes OS connectivity via `ConnectivityManager`, displays explicit states (`Çevrimdışı`, `Kontrol ediliyor`, `Yeniden bağlanıyor`, `Bağlandı`, `Token gerekli`, `Oturum süresi doldu`, `Bağlantı hatası`), measures round-trip latency, sends 20s heartbeats, and auto-reconnects with exponential backoff + jitter.
- **Live Agent Control Center**:
  - Real-time agent status bar with **Durdur (Stop Generation)** control.
  - Interactive **Git Status & Diff Viewer** bottom sheet filtered by changed file.
  - **Son Görev Geçmişi** (Task History) on the Windows/Dispatch tab and **Güvenlik Denetim Günlüğü** (Sanitized Audit Logs) viewer.
  - **Active Device Sessions** manager with biometric-guarded one-tap **Revoke** (`İptal Et`).
- **Notifications & Biometric Protection**:
  - Android notification channels for **Onay Bekleyen İşlemler** (pending approvals), **Görev Durumu**, and **Bağlantı ve Hatalar**.
  - Optional **Biometric Lock** (`BiometricPrompt`) protecting remote approvals, permission mode changes, and session revocation.
- **Model & Local Permissions Control**: Switch Antigravity models and safe permission modes (`Request Review`, `Default`), with clear security feedback when `Auto`/`Turbo` are blocked remotely.
- **Obsidian Dark & Clean Light Themes**: Minimalist high-contrast neutral UI matching Antigravity Desktop (`Koyu`, `Açık`, `Sistem`).
- **Fast Native Chat & Media Upload**: `reverseLayout = true` `LazyColumn`, background markdown rendering, collapsible long replies, workspace `@` context search, voice input (`tr-TR` / `en`), and safe on-device image compression before upload.
- **Security by Design**: Release builds enforce HTTPS for non-local hosts (`android:usesCleartextTraffic="false"`), disable cloud backup (`android:allowBackup="false"`), and use non-retrying mutation clients with `Idempotency-Key` headers.

## Quick Install (`Zenith.apk` from GitHub Releases)

1. **Start the PC Bridge**: Clone or download the [main repository](../README.md) on Windows and double-click **`Start-Zenith.bat`**.
2. **Install `Zenith.apk`**: Download **`Zenith.apk`** from [GitHub Releases](https://github.com/eminbtmn/Zenith/releases/latest) (verify its `.sha256` checksum if provided) and install it on your Android device.
3. **Scan QR Code**: Open **Zenith**, go to the **Bağlantı** tab, tap **QR ile Bağlan**, and scan the terminal QR code.

## Building & Testing from Source

1. Open `android-remote/` in **Android Studio** (JDK 17 or JDK 21) and let Gradle 8.7 sync.
2. Run unit tests and build the debug or release APK from the command line:

```bash
cd android-remote
gradle testDebugUnitTest assembleDebug
gradle :app:assembleRelease
```

Or compute the APK SHA256 digest from the repository root after assembling:

```bash
npm run checksum:apk
```
