# ساخت اپلیکیشن اندروید (`apps/android`)

این پوشه پروژه **Capacitor** را برای بسته‌بندی نسخه وب/PWA به عنوان اپلیکیشن بومی اندروید (به همراه سرویس پس‌زمینه Kotlin برای ضبط میکروفون و صدای داخلی اپ‌ها) آماده می‌کند.

## مراحل ساخت APK
1. ابتدا از ریشه پروژه نسخه وب را بیلد کنید:
   ```bash
   npm run build:web
   ```
2. پلتفرم اندروید را ایجاد و همگام‌سازی کنید:
   ```bash
   cd apps/android
   npx cap add android
   npx cap sync android
   ```
3. فایل‌های پلاگین بومی در `android-plugin/MeetingAudioService.kt` و `android-plugin/MeetingAudioPlugin.kt` را به پوشه `android/app/src/main/java/com/nota/android/audio/` کپی کرده و در `AndroidManifest.xml` مجوزهای `RECORD_AUDIO`، `FOREGROUND_SERVICE` و `FOREGROUND_SERVICE_MICROPHONE` را ثبت کنید.
4. با اجرای `npx cap open android` پروژه را در Android Studio باز کرده و خروجی APK/AAB بگیرید.
