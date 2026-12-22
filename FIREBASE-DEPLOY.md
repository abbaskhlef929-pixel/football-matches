# رفع الموقع على Firebase Hosting

الموقع جاهز ومُعدّ للرفع على **Firebase Hosting** مع ترويسات أمان HTTP حقيقية (`CSP` صارم بدون `unsafe-inline`، `HSTS`، `X-Frame-Options: DENY`، `X-Content-Type-Options: nosniff`، `Permissions-Policy`، و`COOP`).

## خطوات الرفع خلال دقيقة

1. أنشئ مشروعاً مجانياً في [Firebase Console](https://console.firebase.google.com/).
2. انسخ ملف `.firebaserc.example` إلى `.firebaserc` وضع معرّف مشروعك مكان `YOUR_FIREBASE_PROJECT_ID`.
3. من داخل مجلد المشروع نفّذ:
   ```bash
   npx firebase-tools login
   npx firebase-tools deploy --only hosting
   ```
4. سيعمل الموقع تلقائياً على رابط `https://YOUR_PROJECT_ID.web.app` و `https://YOUR_PROJECT_ID.firebaseapp.com` (النطاقان مسموح بهما مسبقاً داخل قفل النطاق في ملفات الحماية).
