# جدول المباريات — عـباس (النسخة المحمية v3)

واجهة عربية سريعة لعرض **جدول مباريات كرة القدم المباشر** مع الترتيب والإحصائيات والهدافين ومعلومات الفرق.

## أبرز التحسينات في الإصدار v3
- استبدال السورس السابق بالكامل بحزم مشوّشة ومحمية داخل `assets/` مع تعطيل الروابط القديمة.
- حماية متعددة الطبقات: تشفير نصوص (`RC4`)، تعقيد تدفق الكود (`Control Flow Flattening`)، حماية ذاتية ضد إعادة التنسيق (`Self-Defending`)، قفل النطاق (`Domain Lock`)، بصمات سلامة الملفات (`SRI SHA-384`)، وسياسة `CSP` صارمة بدون `unsafe-inline` للسكربتات.
- تحسين كبير في الأداء: إزالة تأثيرات `blur` الثقيلة عن العناصر المتكررة، تفعيل `content-visibility: auto`، تحميل كسول للشعارات (`lazy`)، ضغط التخزين المحلي (`compactEventForCache`)، تأخير البحث (`debounce`)، وإلغاء الطلبات المتأخرة (`AbortController`).
- جاهز للنشر على **Firebase Hosting** عبر `firebase.json` مع ترويسات أمان HTTP كاملة (`HSTS`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, `COOP`).

راجع ملف [`FIREBASE-DEPLOY.md`](./FIREBASE-DEPLOY.md) لخطوات الرفع على Firebase Hosting.
