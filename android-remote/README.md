# Zenith — Android Remote Client for Antigravity

Native Kotlin & Jetpack Compose Android app for controlling desktop **Gemini Antigravity** sessions from anywhere — built to pair in one scan with the PC bridge in the [root repository](../README.md).

## Features

- **Cloudflare Tunnel + 1-Scan QR Pairing**: Scan the QR code printed by `Start-Zenith.bat` (`npm run remote`) to auto-configure your encrypted tunnel URL and private token over Wi-Fi or mobile data.
- **Obsidian Dark & Clean Light Themes**: Minimalist, high-contrast neutral UI matching Antigravity Desktop, with persisted theme switcher (`Koyu`, `Açık`, `Sistem`).
- **Model & Local Permissions Switchers**: Switch the active AI model and Local Permissions mode (`Request Review`, `Default`, `Auto`, `Turbo`) directly from the mobile composer.
- **Live Approval & Reject Cards**: Detects pending Antigravity Run / Approve / Reject confirmation prompts in real time and executes your decision remotely with one tap.
- **Native Chat History & Fast Scrolling**: Browse conversations and read formatted Markdown replies with collapsible long blocks, syntax-styled code cards, and gzip + ETag caching.
- **Workspace Context (`+`) & Slash Actions**: Search PC workspace files and folders (`@path/to/file`) or insert `/` commands straight into your prompt.
- **Voice Input**: Built-in speech-to-text supporting Turkish (`tr-TR`) and English.
- **Phone Image & File Uploads**: Pick screenshots, photos, or documents on your phone; images are resized/compressed on-device (`ImageDecoder` / `BitmapFactory`), uploaded securely to `.zenith-uploads/`, and pasted directly into the Antigravity composer via clipboard.
- **Privacy by Design**: Requests only `INTERNET` and `RECORD_AUDIO` permissions, sets `android:allowBackup="false"` so saved tokens are excluded from cloud backup, and contains zero hardcoded server URLs or credentials.

## Quick Install (`Zenith.apk` from GitHub Releases)

1. **Start the PC Bridge**: Download or clone the [main repository](../README.md) on your Windows PC and double-click **`Start-Zenith.bat`**.
2. **Install `Zenith.apk`**: Download **`Zenith.apk`** from [GitHub Releases](https://github.com/eminbtmn/Zenith/releases/latest) and install it on your Android device (allow installs from unknown sources if prompted).
3. **Scan QR Code**: Open **Zenith**, go to the **Bağlantı** (Connection) tab, tap **QR ile Bağlan**, and scan the QR code printed in the PC terminal.

> **Using local LAN instead of Cloudflare Tunnel?** You can also enter your PC's local address (e.g. `http://<PC-IP>:3847`) and the token from your local `.zenith-token` file manually in the **Bağlantı** tab.

## Building from Source

For contributors or custom builds:

1. Open the `android-remote/` folder in **Android Studio** (JDK 17 or JDK 21) and let Gradle 8.7 sync automatically.
2. Connect an Android device over USB or Wireless Debugging and click **Run**, or build a release APK from the command line:

```bash
cd android-remote
./gradlew :app:assembleRelease
```

The release APK will be output to `android-remote/app/build/outputs/apk/release/`.
