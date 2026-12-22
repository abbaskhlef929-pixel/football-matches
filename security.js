/**
 * طبقة الحماية والأمان — برعاية عباس خليف
 * تتضمن: منع التضمين (Clickjacking)، تعطيل النقر الأيمن واختصارات فحص المصدر،
 * منع سحب الصور، تنقية الروابط ضد XSS، وحماية الإعدادات من العبث.
 */
(() => {
  "use strict";

  // 1. منع فتح الموقع داخل إطار خارجي (Anti-Clickjacking)
  try {
    if (window.top !== window.self) {
      window.top.location.replace(window.self.location.href);
    }
  } catch {
    // في حال تقييد المتصفح للوصول إلى window.top نكتفي بإخفاء المحتوى عند اللزوم
  }

  // 2. أداة تنقية الروابط لمنع حقن الأكواد (javascript: / data:text/html)
  window.SAFE_URL = function safeUrl(raw) {
    const val = String(raw || "").trim();
    if (!val) return "";
    if (val.startsWith("./") || val.startsWith("../")) return val;
    if (/^data:image\/(svg\+xml|png|jpeg|webp);/i.test(val)) return val;
    try {
      const parsed = new URL(val, window.location.origin);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.href;
      }
    } catch {
      return "";
    }
    return "";
  };

  // 3. منع القائمة المنبثقة (النقر الأيمن) خارج حقول الإدخال
  document.addEventListener(
    "contextmenu",
    (e) => {
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      e.preventDefault();
    },
    true
  );

  // 4. منع اختصارات عرض المصدر وأدوات المطورين والحفظ السريع
  document.addEventListener(
    "keydown",
    (e) => {
      const key = String(e.key || "").toUpperCase();
      const ctrl = e.ctrlKey || e.metaKey;
      const shift = e.shiftKey;
      const alt = e.altKey;

      const blocked =
        key === "F12" ||
        (ctrl && shift && (key === "I" || key === "J" || key === "C" || key === "K")) ||
        (ctrl && alt && (key === "I" || key === "J" || key === "C" || key === "U")) ||
        (ctrl && (key === "U" || key === "S"));

      if (blocked) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
    },
    true
  );

  // 5. منع سحب الصور والشعارات
  document.addEventListener(
    "dragstart",
    (e) => {
      if (e.target && (e.target.tagName === "IMG" || e.target.closest?.(".brand-mark"))) {
        e.preventDefault();
      }
    },
    true
  );

  // 6. تجميد الإعدادات بعد تحميل الصفحة لمنع العبث بها عبر السكربتات
  window.addEventListener("DOMContentLoaded", () => {
    try {
      if (window.SITE_CONFIG && typeof window.SITE_CONFIG === "object") {
        Object.freeze(window.SITE_CONFIG);
      }
    } catch {
      // تجاهل
    }
  });

  // 7. رسالة تحذيرية في وحدة التحكم
  try {
    console.log(
      "%cتنبيه أمني — برعاية عباس خليف",
      "color:#10b981;font-size:18px;font-weight:bold;"
    );
    console.log(
      "%cهذا الموقع محمي ضد العبث وحقن السكربتات. استخدام هذه الواجهة للتعديل أو النسخ غير المصرح به غير مسموح.",
      "color:#cbd5e1;font-size:13px;"
    );
  } catch {
    // تجاهل
  }
})();
