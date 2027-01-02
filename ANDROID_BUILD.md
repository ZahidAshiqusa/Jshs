# Zaid MD — Android APK Build Guide

This repository includes the full Capacitor config, launcher icons (`mipmap-*`), permissions (`AndroidManifest.xml`), and an automated GitHub Actions workflow (`.github/workflows/build-apk.yml`).

1. **Automated APK (recommended)**: Push this repository to GitHub (or run **Actions → Build Zaid MD Android APK → Run workflow**). Download the compiled `Zaid-MD-APK` (`zaid-md.apk`) directly from the workflow artifacts.
2. **Local Android Studio build**: Run `npm install && npm run build && npm install --no-save @capacitor/core @capacitor/cli @capacitor/android && npx cap sync android`, then open `android/` in Android Studio and select **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
3. **Instant home-screen install (PWA)**: Open Zaid MD in Chrome on Android and tap **Install App** inside the app header or **Settings**.
