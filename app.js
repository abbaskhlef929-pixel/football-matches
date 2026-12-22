/**
 * محرك جدول المباريات المباشر — مفتوح المصدر وبدون حقوق نشر (CC0)
 * يتصل مباشرة بواجهات بيانات كرة القدم الحية (CORS مفعّل) مع تحديث تلقائي ذكي.
 */
(() => {
  "use strict";

  const API_BASE = "https://site.api.espn.com/apis/site/v2/sports/soccer";
  const STANDINGS_BASE = "https://site.api.espn.com/apis/v2/sports/soccer";

  const STORAGE_KEYS = {
    settings: "ms_settings_v1",
    favorites: "ms_favorites_v1",
    leagueCache: "ms_league_cache_v1",
    matchesCache: "ms_matches_cache_v2",
    standingsCache: "ms_standings_cache_v2",
    statsCache: "ms_stats_cache_v2",
    teamCache: "ms_team_cache_v2",
    theme: "ms_theme_v1",
  };

  // ---------------- الحالة العامة ----------------
  const cfg = window.SITE_CONFIG || {};
  const state = {
    selectedDate: getTodayDateStr(),
    statusFilter: "all", // all | live | pre | post | fav
    leagueFilter: "all",
    selectedSourceSlug: "all", // all | any ESPN league/national slug
    searchQuery: "",
    matches: [],
    prevScores: new Map(),
    flashedIds: new Set(),
    leagueCache: loadJSON(STORAGE_KEYS.leagueCache, {}),
    matchesCache: loadJSON(STORAGE_KEYS.matchesCache, {}),
    favorites: new Set(loadJSON(STORAGE_KEYS.favorites, [])),
    standingsCache: new Map(Object.entries(loadJSON(STORAGE_KEYS.standingsCache, {}))),
    leagueStatsCache: new Map(Object.entries(loadJSON(STORAGE_KEYS.statsCache, {}))),
    teamCache: new Map(Object.entries(loadJSON(STORAGE_KEYS.teamCache, {}))),
    activeStandingsSlug: (cfg.standingsLeagues && cfg.standingsLeagues[0]) || "eng.1",
    activeLeagueView: "table", // table | stats | scorers
    activeTeamTab: "overview", // overview | standings | scorers | squad
    activeTeamCtx: null,
    activeModalMatchId: null,
    activeModalTab: "events",
    lastMatchSummary: null,
    fetchAbortCtrl: null,
    countdown: 30,
    timerId: null,
    isFetching: false,
    lastUpdatedAt: null,
    settings: loadSettings(),
  };

  // ---------------- أدوات مساعدة ----------------
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // تجاهل أخطاء امتلاء التخزين
    }
  }

  function loadSettings() {
    const saved = loadJSON(STORAGE_KEYS.settings, {});
    return {
      siteName: saved.siteName ?? cfg.siteName ?? "جدول المباريات",
      siteSubtitle: saved.siteSubtitle ?? cfg.siteSubtitle ?? "نتائج ومواعيد حية بتحديث تلقائي",
      timezone: saved.timezone ?? cfg.defaultTimezone ?? "auto",
      refreshSeconds:
        typeof saved.refreshSeconds === "number"
          ? saved.refreshSeconds
          : (cfg.defaultRefreshSeconds ?? 30),
      showOriginalNames:
        typeof saved.showOriginalNames === "boolean"
          ? saved.showOriginalNames
          : Boolean(cfg.defaultShowOriginalNames),
      notifications: Boolean(saved.notifications),
    };
  }

  function getActiveTimezone() {
    if (state.settings.timezone && state.settings.timezone !== "auto") {
      return state.settings.timezone;
    }
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }

  function getTimezoneLabel(tz) {
    const found = (window.TIMEZONE_OPTIONS || []).find((t) => t.value === tz);
    if (found && tz !== "auto") return found.label.split(" — ")[0];
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        timeZoneName: "shortOffset",
      }).formatToParts(new Date());
      const offset = parts.find((p) => p.type === "timeZoneName")?.value || "";
      const city = tz.split("/").pop().replace(/_/g, " ");
      return `${city} (${offset})`;
    } catch {
      return tz;
    }
  }

  function getTodayDateStr() {
    const d = new Date();
    return formatDateKey(d);
  }

  function formatDateKey(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function toApiDate(dateStr) {
    return dateStr.replace(/-/g, "");
  }

  function addDays(dateStr, delta) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + delta);
    return formatDateKey(dt);
  }

  function formatTimeInTz(isoStr) {
    try {
      return new Intl.DateTimeFormat("en-GB", {
        timeZone: getActiveTimezone(),
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(isoStr));
    } catch {
      return "--:--";
    }
  }

  function formatFullArabicDate(dateStr) {
    try {
      const [y, m, d] = dateStr.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      return new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(dt);
    } catch {
      return dateStr;
    }
  }

  function formatShortDate(dateStr) {
    try {
      const [y, m, d] = dateStr.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      return new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      }).format(dt);
    } catch {
      return dateStr;
    }
  }

  function formatWeekday(dateStr) {
    try {
      const [y, m, d] = dateStr.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      return new Intl.DateTimeFormat("ar-EG", {
        weekday: "long",
        timeZone: "UTC",
      }).format(dt);
    } catch {
      return "";
    }
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // توليد شعار SVG احتياطي نظيف عند تعذّر تحميل شعار نادٍ أو بطولة
  function makeFallbackSvg(label, isLeague = false) {
    const clean = String(label || "FC").replace(/[^A-Za-z0-9\u0600-\u06FF\s]/g, "").trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    let initials = parts.length >= 2 ? parts[0][0] + parts[1][0] : clean.slice(0, 2);
    initials = initials.toUpperCase();

    let hash = 0;
    for (let i = 0; i < clean.length; i++) {
      hash = clean.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = Math.abs(hash) % 360;
    const bg = isLeague ? `hsl(${hue}, 45%, 24%)` : `hsl(${hue}, 50%, 30%)`;
    const fg = "#f8fafc";

    const svg = isLeague
      ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="${bg}"/><circle cx="20" cy="20" r="11" fill="none" stroke="${fg}" stroke-width="2" opacity="0.85"/><path d="M20 9v22M9 20h22" stroke="${fg}" stroke-width="1.4" opacity="0.5"/></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path d="M20 3l14 5v10c0 9-6 15.5-14 19-8-3.5-14-10-14-19V8l14-5z" fill="${bg}" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/><text x="20" y="24" text-anchor="middle" font-family="sans-serif" font-size="12.5" font-weight="700" fill="${fg}">${initials}</text></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  function sanitizeLogoUrl(url) {
    if (!url || typeof url !== "string") return "";
    if (url.includes("default-team-logo-500.png")) return "";
    return typeof window.SAFE_URL === "function" ? window.SAFE_URL(url) : url;
  }

  function getThemedLogoUrl(url, isLeague = false) {
    const clean = sanitizeLogoUrl(url);
    if (!clean) return "";
    const theme = document.documentElement.getAttribute("data-theme") || "dark";
    if (isLeague && theme === "dark" && clean.includes("/i/leaguelogos/soccer/500/")) {
      return clean.replace("/i/leaguelogos/soccer/500/", "/i/leaguelogos/soccer/500-dark/");
    }
    return clean;
  }

  function renderLogoImg(url, alt, className, isLeague = false, eager = true) {
    const baseUrl = sanitizeLogoUrl(url);
    const themedUrl = getThemedLogoUrl(url, isLeague);
    const fallback = makeFallbackSvg(alt, isLeague);
    const src = themedUrl || fallback;
    const altFallback = themedUrl !== baseUrl && baseUrl ? baseUrl : fallback;
    const loadingAttr = eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
    return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" class="${className}" ${loadingAttr} decoding="async" data-base-src="${escapeHtml(baseUrl)}" data-fallback="${escapeHtml(fallback)}" onerror="if(this.dataset.altTried!=='1'&&this.dataset.altSrc){this.dataset.altTried='1';this.src=this.dataset.altSrc;}else{this.onerror=null;this.src=this.dataset.fallback;}" data-alt-src="${escapeHtml(altFallback)}" />`;
  }

  function translateTeam(enName) {
    if (!enName) return "فريق";
    return window.TEAM_NAME_AR?.[enName] || enName;
  }

  function translateLeagueName(enName) {
    if (!enName) return "بطولة كرة قدم";
    const key = enName.toLowerCase().trim();
    return window.LEAGUE_NAME_AR?.[key] || enName;
  }

  function formatSlugReadable(slug) {
    if (!slug) return "بطولة كرة قدم";
    return slug
      .replace(/^\d{4}(-\d{2})?-/, "")
      .replace(/-/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function getLeagueInfo(leagueId, seasonSlug = "") {
    if (window.LEAGUE_CATALOG?.[leagueId]) {
      return { id: leagueId, ...window.LEAGUE_CATALOG[leagueId] };
    }
    if (state.leagueCache?.[leagueId]) {
      return { id: leagueId, ...state.leagueCache[leagueId] };
    }
    const readable = formatSlugReadable(seasonSlug);
    return {
      id: leagueId,
      slug: "",
      nameAr: translateLeagueName(readable) || readable,
      nameEn: readable,
      countryAr: "",
      logo: "",
      priority: 90,
      hasStandings: false,
      needsResolve: true,
    };
  }

  function extractLeagueId(uid) {
    if (!uid) return "other";
    const match = uid.match(/~l:(\d+)/);
    return match ? match[1] : "other";
  }

  function relativeCountdown(isoStr) {
    const diffMs = new Date(isoStr).getTime() - Date.now();
    if (diffMs <= 0) return "تنطلق قريباً";
    const mins = Math.floor(diffMs / 60000);
    if (mins < 60) return `بعد ${mins} د`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours < 24) {
      return remMins > 0 ? `بعد ${hours} س و${remMins} د` : `بعد ${hours} س`;
    }
    return "";
  }

  function translateStatusText(statusType, displayClock) {
    const name = statusType?.name || "";
    const shortDetail = statusType?.shortDetail || "";
    if (statusType?.state === "in") {
      if (name === "STATUS_HALFTIME" || shortDetail === "HT") return "استراحة";
      if (displayClock) return displayClock;
      return shortDetail || "مباشر";
    }
    if (statusType?.state === "post") {
      if (name === "STATUS_POSTPONED" || /postponed/i.test(shortDetail)) return "مؤجلة";
      if (name === "STATUS_CANCELED" || /cancel/i.test(shortDetail)) return "ملغاة";
      if (name === "STATUS_ABANDONED" || /abandon/i.test(shortDetail)) return "توقفت";
      if (shortDetail === "FT" || name === "STATUS_FULL_TIME") return "انتهت";
      if (/AET/i.test(shortDetail)) return "انتهت (وقت إضافي)";
      if (/Pen/i.test(shortDetail) || /PK/i.test(shortDetail)) return "انتهت (ترجيحية)";
      return "انتهت";
    }
    if (name === "STATUS_POSTPONED") return "مؤجلة";
    if (name === "STATUS_CANCELED") return "ملغاة";
    return "لم تبدأ";
  }

  function showToast(msg) {
    const region = document.getElementById("toastRegion");
    if (!region) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    region.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  // ---------------- تطبيق الإعدادات والسمة ----------------
  function applyBrandingAndTheme() {
    const title = state.settings.siteName || "جدول المباريات";
    const subtitle = state.settings.siteSubtitle || "نتائج ومواعيد حية بتحديث تلقائي";

    document.getElementById("siteTitle").textContent = title;
    document.getElementById("siteSubtitle").textContent = subtitle;
    document.title = `${title} — مواعيد ونتائج مباشرة لحظة بلحظة`;
    document.getElementById("footerCopy").textContent =
      `${title} • ${cfg.footerText || "مفتوح المصدر بدون حقوق نشر أو علامات مائية"}`;

    const savedTheme = localStorage.getItem(STORAGE_KEYS.theme) || cfg.defaultTheme || "dark";
    document.documentElement.setAttribute("data-theme", savedTheme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.content = savedTheme === "dark" ? "#0b1116" : "#f3f5f8";

    updateHeaderMeta();
    updateFooterStatus();
  }

  function updateHeaderMeta() {
    const today = getTodayDateStr();
    const heading = document.getElementById("pageHeading");
    if (state.selectedDate === today) heading.textContent = "مباريات اليوم";
    else if (state.selectedDate === addDays(today, 1)) heading.textContent = "مباريات الغد";
    else if (state.selectedDate === addDays(today, -1)) heading.textContent = "مباريات الأمس";
    else heading.textContent = `مباريات ${formatWeekday(state.selectedDate)}`;

    document.getElementById("currentDateLabel").textContent = formatFullArabicDate(state.selectedDate);
    document.getElementById("tzLabel").textContent = `بتوقيت ${getTimezoneLabel(getActiveTimezone())}`;

    if (state.lastUpdatedAt) {
      const t = new Intl.DateTimeFormat("en-GB", {
        timeZone: getActiveTimezone(),
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(state.lastUpdatedAt);
      document.getElementById("lastUpdatedLabel").textContent = `آخر تحديث: ${t}`;
    }
  }

  function updateFooterStatus() {
    const el = document.getElementById("footerStatus");
    if (!el) return;
    el.textContent =
      state.settings.refreshSeconds > 0
        ? `التحديث التلقائي كل ${state.settings.refreshSeconds} ثانية`
        : "التحديث التلقائي متوقف";
  }

  // ---------------- شريط التاريخ ----------------
  function renderDateStrip() {
    const strip = document.getElementById("dateStrip");
    const today = getTodayDateStr();
    const offsets = [-2, -1, 0, 1, 2, 3, 4, 5];

    const dates = offsets.map((off) => addDays(today, off));
    if (!dates.includes(state.selectedDate)) {
      dates.push(state.selectedDate);
      dates.sort();
    }

    strip.innerHTML = dates
      .map((dateStr) => {
        let label = formatWeekday(dateStr);
        if (dateStr === today) label = "اليوم";
        else if (dateStr === addDays(today, 1)) label = "غداً";
        else if (dateStr === addDays(today, -1)) label = "أمس";

        const active = dateStr === state.selectedDate ? "active" : "";
        return `
          <button type="button" class="date-btn ${active}" data-date="${dateStr}" role="tab" aria-selected="${dateStr === state.selectedDate}">
            <span class="d-label">${escapeHtml(label)}</span>
            <span class="d-sub">${escapeHtml(formatShortDate(dateStr))}</span>
          </button>
        `;
      })
      .join("");

    document.getElementById("datePickerInput").value = state.selectedDate;
  }

  function persistMapCache(storageKey, mapObj, maxEntries = 24) {
    try {
      const entries = [...mapObj.entries()].sort((a, b) => (b[1]?.fetchedAt || 0) - (a[1]?.fetchedAt || 0)).slice(0, maxEntries);
      saveJSON(storageKey, Object.fromEntries(entries));
    } catch {
      // تجاهل
    }
  }

  function pruneMatchesCache() {
    const keys = Object.keys(state.matchesCache).sort(
      (a, b) => (state.matchesCache[b]?.fetchedAt || 0) - (state.matchesCache[a]?.fetchedAt || 0)
    );
    if (keys.length > 7) {
      keys.slice(7).forEach((k) => delete state.matchesCache[k]);
    }
    saveJSON(STORAGE_KEYS.matchesCache, state.matchesCache);
  }

  // ---------------- جلب بيانات المباريات الحية (فوري عبر الكاش + تحديث بالخلفية) ----------------
  async function fetchMatches({ silent = false, dateOverride = null } = {}) {
    const targetDate = dateOverride || state.selectedDate;
    const sourceSlug = state.selectedSourceSlug || "all";
    const cacheKey = sourceSlug === "all" ? targetDate : `${targetDate}__${sourceSlug}`;

    // إذا كان تحديثاً تلقائياً صامتاً وهناك طلب جارٍ، نتجاهل التكرار
    if (silent && state.isFetching) return;

    // إلغاء أي طلب سابق عند تبديل التاريخ بسرعة
    if (!silent && state.fetchAbortCtrl) {
      try {
        state.fetchAbortCtrl.abort();
      } catch {
        // تجاهل
      }
    }

    const cached = state.matchesCache[cacheKey];
    const hasCache = cached && Array.isArray(cached.events) && cached.events.length > 0;

    // إظهار الكاش فوراً خلال 0ms بدون انتظار الشبكة
    if (!silent && hasCache && targetDate === state.selectedDate) {
      const cachedParsed = cached.events.map(normalizeEvent).filter(Boolean);
      const nextScores = new Map();
      cachedParsed.forEach((m) => nextScores.set(m.id, { home: m.home.score, away: m.away.score }));
      state.prevScores = nextScores;
      state.matches = cachedParsed;
      state.lastUpdatedAt = new Date(cached.fetchedAt || Date.now());
      updateHeaderMeta();
      renderAllViews();
    } else if (!silent && targetDate === state.selectedDate) {
      renderSkeleton();
    }

    const ctrl = new AbortController();
    if (!dateOverride) state.fetchAbortCtrl = ctrl;
    state.isFetching = true;

    const refreshBtn = document.getElementById("refreshBtn");
    refreshBtn.classList.add("is-loading");

    try {
      const apiDate = toApiDate(targetDate);
      const url = `${API_BASE}/${encodeURIComponent(sourceSlug)}/scoreboard?dates=${apiDate}`;
      const res = await fetch(url, { cache: "no-store", signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const rawEvents = Array.isArray(data.events) ? data.events : [];
      // حفظ النسخة المختصرة في الكاش المحلي للعرض الفوري لاحقاً
      state.matchesCache[cacheKey] = { fetchedAt: Date.now(), events: rawEvents };
      pruneMatchesCache();

      if (targetDate !== state.selectedDate || sourceSlug !== (state.selectedSourceSlug || "all")) return;

      const parsed = rawEvents.map(normalizeEvent).filter(Boolean);

      // كشف تغير النتائج لإبراز الأهداف الجديدة
      if ((silent || hasCache) && state.prevScores.size > 0) {
        parsed.forEach((m) => {
          const prev = state.prevScores.get(m.id);
          if (
            prev &&
            m.state !== "pre" &&
            (prev.home !== m.home.score || prev.away !== m.away.score)
          ) {
            state.flashedIds.add(m.id);
            if (silent) notifyGoalIfNeeded(m, prev);
            setTimeout(() => {
              state.flashedIds.delete(m.id);
              const row = document.querySelector(`.match-row[data-match-id="${m.id}"]`);
              if (row) row.classList.remove("goal-flash");
            }, 2200);
          }
        });
      }

      const nextScores = new Map();
      parsed.forEach((m) => nextScores.set(m.id, { home: m.home.score, away: m.away.score }));
      state.prevScores = nextScores;

      state.matches = parsed;
      state.lastUpdatedAt = new Date();
      updateHeaderMeta();
      renderAllViews();

      // استكمال أسماء وشعارات البطولات غير المعروفة بالخلفية وتخزينها محلياً
      resolveUnknownLeagues(parsed);

      // إذا كانت نافذة التفاصيل مفتوحة لمباراة جارية، حدّثها تلقائياً
      if (state.activeModalMatchId) {
        const activeMatch = state.matches.find((m) => m.id === state.activeModalMatchId);
        if (activeMatch && (activeMatch.state === "in" || silent)) {
          loadMatchSummary(state.activeModalMatchId, true);
        }
      }
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (targetDate === state.selectedDate && (!silent || state.matches.length === 0) && !hasCache) {
        renderErrorState();
      }
      document.getElementById("lastUpdatedLabel").textContent = hasCache
        ? "عرض سريع من الذاكرة (آخر نسخة)"
        : "تعذّر التحديث حالياً";
      console.error("Match feed error:", err);
    } finally {
      if (!dateOverride && state.fetchAbortCtrl === ctrl) {
        state.isFetching = false;
        refreshBtn.classList.remove("is-loading");
        resetCountdown();
      }
    }
  }

  // تحميل استباقي خفيف لأمس والغد وأبرز الدوريات في وقت فراغ المتصفح
  function prefetchInBackground() {
    const run = async () => {
      const today = getTodayDateStr();
      const neighbors = [addDays(today, 1), addDays(today, -1)];
      neighbors.forEach(async (dt) => {
        if (state.matchesCache[dt] && Date.now() - state.matchesCache[dt].fetchedAt < 3 * 60 * 1000) return;
        try {
          const res = await fetch(`${API_BASE}/all/scoreboard?dates=${toApiDate(dt)}`);
          if (!res.ok) return;
          const data = await res.json();
          if (Array.isArray(data.events)) {
            state.matchesCache[dt] = { fetchedAt: Date.now(), events: data.events };
            pruneMatchesCache();
          }
        } catch {
          // تجاهل
        }
      });

      const topLeagues = (cfg.standingsLeagues || []).slice(0, 5);
      topLeagues.forEach((slug) => {
        const cached = state.standingsCache.get(slug);
        if (!cached || Date.now() - cached.fetchedAt > 10 * 60 * 1000) {
          fetchStandingsData(slug).catch(() => {});
        }
      });
    };

    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(run, { timeout: 2500 });
    } else {
      setTimeout(run, 1500);
    }
  }

  function normalizeEvent(ev) {
    const comp = ev.competitions?.[0];
    if (!comp || !Array.isArray(comp.competitors) || comp.competitors.length < 2) return null;

    const homeComp = comp.competitors.find((c) => c.homeAway === "home") || comp.competitors[0];
    const awayComp = comp.competitors.find((c) => c.homeAway === "away") || comp.competitors[1];
    const statusObj = comp.status || ev.status || {};
    const statusType = statusObj.type || {};
    const leagueId = extractLeagueId(ev.uid);
    const leagueInfo = getLeagueInfo(leagueId, ev.season?.slug || "");

    const isPostponedOrCanceled =
      statusType.name === "STATUS_POSTPONED" || statusType.name === "STATUS_CANCELED";

    return {
      id: String(ev.id),
      date: ev.date,
      name: ev.name,
      shortName: ev.shortName,
      leagueId,
      seasonSlug: ev.season?.slug || "",
      league: leagueInfo,
      state: isPostponedOrCanceled ? "post" : statusType.state || "pre",
      isPostponed: isPostponedOrCanceled,
      statusName: statusType.name || "",
      statusText: translateStatusText(statusType, statusObj.displayClock),
      statusDetail: statusType.shortDetail || "",
      displayClock: statusObj.displayClock || "",
      venue: comp.venue?.fullName || "",
      city: comp.venue?.address?.city || "",
      broadcast: comp.broadcasts?.[0]?.names?.[0] || comp.broadcast || "",
      note: comp.notes?.[0]?.headline || comp.notes?.[0]?.text || "",
      home: {
        id: String(homeComp.team?.id || ""),
        nameEn: homeComp.team?.displayName || homeComp.team?.name || "",
        nameAr: translateTeam(homeComp.team?.displayName || homeComp.team?.name || ""),
        logo: sanitizeLogoUrl(homeComp.team?.logo),
        score: homeComp.score != null ? String(homeComp.score) : "0",
        winner: Boolean(homeComp.winner),
      },
      away: {
        id: String(awayComp.team?.id || ""),
        nameEn: awayComp.team?.displayName || awayComp.team?.name || "",
        nameAr: translateTeam(awayComp.team?.displayName || awayComp.team?.name || ""),
        logo: sanitizeLogoUrl(awayComp.team?.logo),
        score: awayComp.score != null ? String(awayComp.score) : "0",
        winner: Boolean(awayComp.winner),
      },
    };
  }

  async function resolveUnknownLeagues(matches) {
    const unknownByLeague = new Map();
    for (const m of matches) {
      if (m.league.needsResolve && !unknownByLeague.has(m.leagueId)) {
        unknownByLeague.set(m.leagueId, m.id);
      }
    }
    if (unknownByLeague.size === 0) return;

    const tasks = [...unknownByLeague.entries()].slice(0, 12).map(async ([lid, sampleEventId]) => {
      try {
        const res = await fetch(`${API_BASE}/all/summary?event=${sampleEventId}`);
        if (!res.ok) return;
        const sd = await res.json();
        const lg = sd.header?.league;
        if (!lg || !lg.name) return;
        const rawLogo = lg.logos?.[0]?.href || "";
        const entry = {
          slug: lg.slug || "",
          nameAr: translateLeagueName(lg.name),
          nameEn: lg.name,
          countryAr: "",
          logo: sanitizeLogoUrl(rawLogo),
          priority: 85,
          hasStandings: Boolean(window.LEAGUE_BY_SLUG?.[lg.slug]?.hasStandings),
        };
        state.leagueCache[lid] = entry;
      } catch {
        // تجاهل بصمت
      }
    });

    await Promise.allSettled(tasks);
    saveJSON(STORAGE_KEYS.leagueCache, state.leagueCache);

    let updated = false;
    state.matches.forEach((m) => {
      if (state.leagueCache[m.leagueId]) {
        m.league = { id: m.leagueId, ...state.leagueCache[m.leagueId] };
        updated = true;
      }
    });
    if (updated) renderAllViews();
  }

  function notifyGoalIfNeeded(match, prev) {
    const fav = state.favorites.has(match.id);
    if (fav) {
      showToast(`هدف! ${match.home.nameAr} ${match.home.score} - ${match.away.score} ${match.away.nameAr}`);
      if (
        state.settings.notifications &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          new Notification(`هدف جديد • ${match.league.nameAr}`, {
            body: `${match.home.nameAr} ${match.home.score} - ${match.away.score} ${match.away.nameAr}`,
            icon: match.home.logo || undefined,
          });
        } catch {
          // تجاهل
        }
      }
    }
  }

  // ---------------- عرض القوائم والمرشحات ----------------
  function renderAllViews() {
    renderCounts();
    renderLeaguePills();
    renderMatches();
    renderFeaturedMatch();
    renderFavoritesSummary();
  }

  function renderCounts() {
    const total = state.matches.length;
    const live = state.matches.filter((m) => m.state === "in").length;
    const pre = state.matches.filter((m) => m.state === "pre").length;
    const post = state.matches.filter((m) => m.state === "post").length;
    const fav = state.matches.filter((m) => state.favorites.has(m.id)).length;
    const leagueCount = new Set(state.matches.map((m) => m.leagueId)).size;

    document.getElementById("statTotal").textContent = String(total);
    document.getElementById("statLive").textContent = String(live);
    document.getElementById("statLiveChip").style.display = live > 0 ? "inline-flex" : "none";
    const lgStatEl = document.getElementById("statLeagues");
    if (lgStatEl) lgStatEl.textContent = String(leagueCount);

    document.getElementById("cntAll").textContent = String(total);
    document.getElementById("cntLive").textContent = String(live);
    document.getElementById("cntPre").textContent = String(pre);
    document.getElementById("cntPost").textContent = String(post);
    document.getElementById("cntFav").textContent = String(fav);
  }

  function renderLeaguePills() {
    const wrap = document.getElementById("leaguePills");
    const leagueMap = new Map();
    state.matches.forEach((m) => {
      if (!leagueMap.has(m.leagueId)) {
        leagueMap.set(m.leagueId, { ...m.league, count: 0 });
      }
      leagueMap.get(m.leagueId).count += 1;
    });

    const list = [...leagueMap.values()].sort(
      (a, b) => (a.priority ?? 99) - (b.priority ?? 99) || b.count - a.count
    );

    if (list.length <= 1) {
      wrap.innerHTML = "";
      return;
    }

    const pills = [
      `<button type="button" class="league-pill ${state.leagueFilter === "all" ? "active" : ""}" data-league="all">كل البطولات</button>`,
      ...list.map((lg) => {
        const active = state.leagueFilter === lg.id ? "active" : "";
        return `
          <button type="button" class="league-pill ${active}" data-league="${escapeHtml(lg.id)}">
            ${renderLogoImg(lg.logo, lg.nameEn || lg.nameAr, "", true)}
            <span>${escapeHtml(lg.nameAr)}</span>
          </button>
        `;
      }),
    ];

    wrap.innerHTML = pills.join("");
  }

  function getFilteredMatches() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.matches.filter((m) => {
      if (state.statusFilter === "live" && m.state !== "in") return false;
      if (state.statusFilter === "pre" && m.state !== "pre") return false;
      if (state.statusFilter === "post" && m.state !== "post") return false;
      if (state.statusFilter === "fav" && !state.favorites.has(m.id)) return false;
      if (state.leagueFilter !== "all" && m.leagueId !== state.leagueFilter) return false;
      if (q) {
        const hay = [
          m.home.nameAr,
          m.home.nameEn,
          m.away.nameAr,
          m.away.nameEn,
          m.league.nameAr,
          m.league.nameEn,
          m.venue,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderMatches() {
    const container = document.getElementById("matchesContainer");
    const filtered = getFilteredMatches();

    if (filtered.length === 0) {
      const title =
        state.statusFilter === "fav"
          ? "لا توجد مباريات في المفضلة لهذا اليوم"
          : state.statusFilter === "live"
          ? "لا توجد مباريات جارية الآن"
          : state.searchQuery
          ? "لا توجد نتائج مطابقة للبحث"
          : "لا توجد مباريات مجدولة في هذا اليوم";
      const desc =
        state.statusFilter === "fav"
          ? "اضغط على أيقونة النجمة بجانب أي مباراة لإضافتها هنا."
          : "جرّب تغيير يوم البحث أو إعادة ضبط عوامل التصفية.";

      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8">
              <circle cx="12" cy="12" r="9.5" />
              <path d="M8.5 15.5l7-7M15.5 15.5l-7-7" opacity="0.5"/>
            </svg>
          </div>
          <h3>${escapeHtml(title)}</h3>
          <p>${escapeHtml(desc)}</p>
          ${
            state.statusFilter !== "all" || state.leagueFilter !== "all" || state.searchQuery
              ? `<button type="button" class="btn btn-ghost" id="resetFiltersBtn">عرض كل مباريات اليوم</button>`
              : ""
          }
        </div>
      `;
      const resetBtn = document.getElementById("resetFiltersBtn");
      if (resetBtn) {
        resetBtn.addEventListener("click", () => {
          state.statusFilter = "all";
          state.leagueFilter = "all";
          state.searchQuery = "";
          document.getElementById("searchInput").value = "";
          document.getElementById("searchClear").hidden = true;
          updateStatusTabUI();
          renderAllViews();
        });
      }
      return;
    }

    // تجميع حسب البطولة
    const groups = new Map();
    filtered.forEach((m) => {
      if (!groups.has(m.leagueId)) {
        groups.set(m.leagueId, { league: m.league, matches: [] });
      }
      groups.get(m.leagueId).matches.push(m);
    });

    const sortedGroups = [...groups.values()].sort((a, b) => {
      const aLive = a.matches.some((m) => m.state === "in") ? 0 : 1;
      const bLive = b.matches.some((m) => m.state === "in") ? 0 : 1;
      if (aLive !== bLive) return aLive - bLive;
      return (a.league.priority ?? 99) - (b.league.priority ?? 99);
    });

    container.innerHTML = sortedGroups
      .map((g) => {
        const sortedMatches = g.matches.sort((a, b) => {
          const order = { in: 0, pre: 1, post: 2 };
          if (order[a.state] !== order[b.state]) return order[a.state] - order[b.state];
          return new Date(a.date).getTime() - new Date(b.date).getTime();
        });

        const showStandingsBtn =
          g.league.hasStandings &&
          g.league.slug &&
          (cfg.standingsLeagues || []).includes(g.league.slug);

        return `
          <article class="league-group">
            <header class="league-header">
              <div class="league-title-wrap">
                <div class="league-logo-box">
                  ${renderLogoImg(g.league.logo, g.league.nameEn || g.league.nameAr, "", true)}
                </div>
                <div class="league-name-stack">
                  <h2 class="league-name">${escapeHtml(g.league.nameAr)}</h2>
                  ${
                    state.settings.showOriginalNames && g.league.nameEn && g.league.nameEn !== g.league.nameAr
                      ? `<span class="league-sub">${escapeHtml(g.league.nameEn)}</span>`
                      : g.league.countryAr
                      ? `<span class="league-sub">${escapeHtml(g.league.countryAr)}</span>`
                      : ""
                  }
                </div>
              </div>
              <div class="league-actions">
                ${
                  showStandingsBtn
                    ? `<button type="button" class="league-standings-btn" data-open-league-standings="${escapeHtml(g.league.slug)}">الترتيب</button>`
                    : ""
                }
                <span class="league-count">${sortedMatches.length}</span>
              </div>
            </header>
            <div class="match-list">
              ${sortedMatches.map(renderMatchRow).join("")}
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderMatchRow(m) {
    const isFav = state.favorites.has(m.id);
    const isFlash = state.flashedIds.has(m.id);
    const showEn = state.settings.showOriginalNames;

    const homeDim = m.state === "post" && !m.isPostponed && Number(m.home.score) < Number(m.away.score);
    const awayDim = m.state === "post" && !m.isPostponed && Number(m.away.score) < Number(m.home.score);

    let centerHtml = "";
    if (m.state === "in") {
      centerHtml = `
        <div class="score-line">
          <span>${escapeHtml(m.home.score)}</span>
          <span class="score-sep">-</span>
          <span>${escapeHtml(m.away.score)}</span>
        </div>
        <span class="status-badge status-badge--live">
          <span class="live-dot" aria-hidden="true"></span>
          ${escapeHtml(m.statusText)}
        </span>
      `;
    } else if (m.state === "post") {
      centerHtml = m.isPostponed
        ? `<span class="status-badge status-badge--warn">${escapeHtml(m.statusText)}</span>
           <span class="status-badge">${escapeHtml(formatTimeInTz(m.date))}</span>`
        : `
          <div class="score-line">
            <span>${escapeHtml(m.home.score)}</span>
            <span class="score-sep">-</span>
            <span>${escapeHtml(m.away.score)}</span>
          </div>
          <span class="status-badge status-badge--post">${escapeHtml(m.statusText)}</span>
        `;
    } else {
      const rel = relativeCountdown(m.date);
      centerHtml = `
        <span class="kickoff-time">${escapeHtml(formatTimeInTz(m.date))}</span>
        <span class="status-badge status-badge--pre">${escapeHtml(rel || "قادمة")}</span>
      `;
    }

    return `
      <div
        class="match-row ${m.state === "in" ? "is-live" : ""} ${isFlash ? "goal-flash" : ""}"
        data-match-id="${escapeHtml(m.id)}"
        role="button"
        tabindex="0"
        aria-label="${escapeHtml(`${m.home.nameAr} ضد ${m.away.nameAr}`)}"
      >
        <div
          class="team-side team-side--home clickable-team-pill ${homeDim ? "team-row-dim" : ""}"
          data-team-open="1"
          data-team-id="${escapeHtml(m.home.id)}"
          data-team-slug="${escapeHtml(m.league?.slug || "")}"
          data-team-en="${escapeHtml(m.home.nameEn)}"
          data-team-logo="${escapeHtml(m.home.logo)}"
          title="اضغط لعرض معلومات ${escapeHtml(m.home.nameAr)} والمدرب واللاعبين والإحصائيات"
        >
          <div class="team-names">
            <span class="team-name">${escapeHtml(m.home.nameAr)}</span>
            ${showEn && m.home.nameEn !== m.home.nameAr ? `<span class="team-en">${escapeHtml(m.home.nameEn)}</span>` : ""}
          </div>
          ${renderLogoImg(m.home.logo, m.home.nameEn || m.home.nameAr, "team-logo", false)}
        </div>

        <div class="match-center">${centerHtml}</div>

        <div
          class="team-side team-side--away clickable-team-pill ${awayDim ? "team-row-dim" : ""}"
          data-team-open="1"
          data-team-id="${escapeHtml(m.away.id)}"
          data-team-slug="${escapeHtml(m.league?.slug || "")}"
          data-team-en="${escapeHtml(m.away.nameEn)}"
          data-team-logo="${escapeHtml(m.away.logo)}"
          title="اضغط لعرض معلومات ${escapeHtml(m.away.nameAr)} والمدرب واللاعبين والإحصائيات"
        >
          ${renderLogoImg(m.away.logo, m.away.nameEn || m.away.nameAr, "team-logo", false)}
          <div class="team-names">
            <span class="team-name">${escapeHtml(m.away.nameAr)}</span>
            ${showEn && m.away.nameEn !== m.away.nameAr ? `<span class="team-en">${escapeHtml(m.away.nameEn)}</span>` : ""}
          </div>
        </div>

        <button
          type="button"
          class="fav-btn ${isFav ? "active" : ""}"
          data-fav-id="${escapeHtml(m.id)}"
          aria-label="${isFav ? "إزالة من المفضلة" : "إضافة للمفضلة"}"
          title="${isFav ? "إزالة من المفضلة" : "إضافة للمفضلة"}"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
          </svg>
        </button>

        ${m.note ? `<div class="match-note">${escapeHtml(m.note)}</div>` : ""}
      </div>
    `;
  }

  function renderSkeleton() {
    const container = document.getElementById("matchesContainer");
    container.innerHTML = [1, 2]
      .map(
        () => `
      <div class="skeleton-group">
        <div class="skeleton-line skeleton-line--head"></div>
        <div class="skeleton-line skeleton-line--row"></div>
        <div class="skeleton-line skeleton-line--row"></div>
        <div class="skeleton-line skeleton-line--row"></div>
      </div>`
      )
      .join("");
  }

  function renderErrorState() {
    const container = document.getElementById("matchesContainer");
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon" aria-hidden="true">!</div>
        <h3>تعذّر الاتصال بخدمة النتائج الحية</h3>
        <p>تحقق من اتصال الإنترنت ثم أعد المحاولة.</p>
        <button type="button" class="btn btn-primary" id="retryBtn">إعادة المحاولة</button>
      </div>
    `;
    document.getElementById("retryBtn")?.addEventListener("click", () => fetchMatches());
  }

  // ---------------- بطاقة أبرز مواجهة ----------------
  function renderFeaturedMatch() {
    const card = document.getElementById("featuredMatchCard");
    if (!card) return;
    if (state.matches.length === 0) {
      card.hidden = true;
      return;
    }

    const sorted = [...state.matches].sort((a, b) => {
      const aScore = (a.state === "in" ? -100 : a.state === "pre" ? -20 : 0) + (a.league.priority ?? 99);
      const bScore = (b.state === "in" ? -100 : b.state === "pre" ? -20 : 0) + (b.league.priority ?? 99);
      return aScore - bScore;
    });
    const m = sorted[0];
    card.hidden = false;
    document.getElementById("featuredLeagueName").textContent = m.league.nameAr;

    const scoreHtml =
      m.state === "pre"
        ? `<strong>${escapeHtml(formatTimeInTz(m.date))}</strong><span class="status-badge status-badge--pre">${escapeHtml(relativeCountdown(m.date) || "قادمة")}</span>`
        : `<strong>${escapeHtml(m.home.score)} - ${escapeHtml(m.away.score)}</strong><span class="status-badge ${m.state === "in" ? "status-badge--live" : "status-badge--post"}">${m.state === "in" ? '<span class="live-dot"></span> ' : ""}${escapeHtml(m.statusText)}</span>`;

    document.getElementById("featuredMatchBody").innerHTML = `
      <div class="featured-box" data-match-id="${escapeHtml(m.id)}" role="button" tabindex="0">
        <div class="featured-teams">
          <div class="featured-team">
            ${renderLogoImg(m.home.logo, m.home.nameEn || m.home.nameAr, "", false)}
            <span>${escapeHtml(m.home.nameAr)}</span>
          </div>
          <div class="featured-score">${scoreHtml}</div>
          <div class="featured-team">
            ${renderLogoImg(m.away.logo, m.away.nameEn || m.away.nameAr, "", false)}
            <span>${escapeHtml(m.away.nameAr)}</span>
          </div>
        </div>
        <div class="featured-meta">
          <span>${escapeHtml(m.venue || m.league.countryAr || "ملعب المباراة")}</span>
          <span>اضغط للتفاصيل ←</span>
        </div>
      </div>
    `;
  }

  function renderFavoritesSummary() {
    const body = document.getElementById("favoritesSummary");
    const clearBtn = document.getElementById("clearFavsBtn");
    if (!body || !clearBtn) return;
    const favMatches = state.matches.filter((m) => state.favorites.has(m.id));
    clearBtn.hidden = state.favorites.size === 0;

    if (favMatches.length === 0) {
      body.textContent =
        state.favorites.size > 0
          ? `لديك ${state.favorites.size} مباراة محفوظة في أيام أخرى. اضغط على النجمة لحفظ مباريات اليوم.`
          : "اضغط على النجمة بجانب أي مباراة لحفظها ومتابعتها بسرعة.";
      return;
    }

    body.innerHTML = favMatches
      .slice(0, 5)
      .map(
        (m) => `
      <div class="fav-mini-item" data-match-id="${escapeHtml(m.id)}">
        <span>${escapeHtml(m.home.nameAr)} × ${escapeHtml(m.away.nameAr)}</span>
        <strong style="direction:ltr;font-variant-numeric:tabular-nums">
          ${m.state === "pre" ? escapeHtml(formatTimeInTz(m.date)) : `${escapeHtml(m.home.score)} - ${escapeHtml(m.away.score)}`}
        </strong>
      </div>`
      )
      .join("");
  }

  // ---------------- الترتيب المصغر والكامل ----------------
  function renderStandingsTabs() {
    const slugs = cfg.standingsLeagues || ["eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.champions", "ksa.1"];
    const miniTabs = document.getElementById("miniLeagueTabs");
    const fullTabs = document.getElementById("fullStandingsTabs");

    if (miniTabs) {
      miniTabs.innerHTML = slugs
        .map((slug) => {
          const lg = window.LEAGUE_BY_SLUG?.[slug] || { nameAr: slug, logo: "" };
          return `
            <button
              type="button"
              class="mini-lg-tab ${state.activeStandingsSlug === slug ? "active" : ""}"
              data-standings-slug="${escapeHtml(slug)}"
              title="${escapeHtml(lg.nameAr)}"
              aria-label="${escapeHtml(lg.nameAr)}"
            >
              ${renderLogoImg(lg.logo, lg.nameAr, "", true)}
            </button>
          `;
        })
        .join("");
    }

    fullTabs.innerHTML = slugs
      .map((slug) => {
        const lg = window.LEAGUE_BY_SLUG?.[slug] || { nameAr: slug, logo: "" };
        return `
          <button
            type="button"
            class="league-pill ${state.activeStandingsSlug === slug ? "active" : ""}"
            data-standings-slug="${escapeHtml(slug)}"
          >
            ${renderLogoImg(lg.logo, lg.nameAr, "", true)}
            <span>${escapeHtml(lg.nameAr)}</span>
          </button>
        `;
      })
      .join("");
  }

  function updateLeagueViewTabsUI() {
    document.querySelectorAll(".league-view-tab").forEach((btn) => {
      const active = btn.dataset.lview === state.activeLeagueView;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
  }

  async function fetchStandingsData(slug) {
    const res = await fetch(`${STANDINGS_BASE}/${slug}/standings`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const entries = json.children?.[0]?.standings?.entries || [];
    const rows = entries
      .map((e) => {
        const statMap = {};
        (e.stats || []).forEach((s) => {
          statMap[s.name] = s.value ?? s.displayValue ?? 0;
        });
        return {
          rank: Number(statMap.rank || 0),
          teamId: String(e.team?.id || ""),
          teamEn: e.team?.displayName || "",
          teamAr: translateTeam(e.team?.displayName || ""),
          logo: sanitizeLogoUrl(e.team?.logos?.[0]?.href || ""),
          played: Number(statMap.gamesPlayed || 0),
          wins: Number(statMap.wins || 0),
          draws: Number(statMap.ties || 0),
          losses: Number(statMap.losses || 0),
          gf: Number(statMap.pointsFor || 0),
          ga: Number(statMap.pointsAgainst || 0),
          gd: Number(statMap.pointDifferential || 0),
          pts: Number(statMap.points || 0),
          noteColor: e.note?.color || "",
          noteDesc: e.note?.description || "",
        };
      })
      .sort((a, b) => a.rank - b.rank);

    state.standingsCache.set(slug, { fetchedAt: Date.now(), data: rows });
    persistMapCache(STORAGE_KEYS.standingsCache, state.standingsCache, 24);
    return rows;
  }

  async function loadStandings(slug, viewOverride = null) {
    state.activeStandingsSlug = slug;
    if (viewOverride) {
      state.activeLeagueView = viewOverride;
    }
    renderStandingsTabs();
    updateLeagueViewTabsUI();

    const cached = state.standingsCache.get(slug);
    const hasFresh = cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000;

    if (cached && Array.isArray(cached.data)) {
      renderMiniStandingsTable(cached.data, slug);
      renderFullLeagueModalContent(slug, cached.data);
      if (hasFresh && state.activeLeagueView !== "scorers") return;
    } else {
      const miniEl = document.getElementById("miniStandingsBody");
      if (miniEl) miniEl.innerHTML = `<div class="mini-skeleton"></div>`;
      if (state.activeLeagueView !== "scorers") {
        document.getElementById("fullStandingsBody").innerHTML = `<div class="mini-skeleton"></div>`;
      }
    }

    if (state.activeLeagueView === "scorers") {
      loadAndRenderScorersView(slug);
    }

    try {
      const rows = await fetchStandingsData(slug);
      if (state.activeStandingsSlug === slug) {
        renderMiniStandingsTable(rows, slug);
        if (state.activeLeagueView !== "scorers") {
          renderFullLeagueModalContent(slug, rows);
        }
      }
    } catch {
      if (!cached) {
        const errHtml = `<p class="modal-empty-msg">تعذّر تحميل بيانات هذا الدوري حالياً.</p>`;
        const miniEl = document.getElementById("miniStandingsBody");
        if (miniEl) miniEl.innerHTML = errHtml;
        if (state.activeLeagueView !== "scorers") {
          document.getElementById("fullStandingsBody").innerHTML = errHtml;
        }
      }
    }
  }

  function renderMiniStandingsTable(rows, slug) {
    const miniBody = document.getElementById("miniStandingsBody");
    if (!miniBody) return;
    if (!rows || rows.length === 0) {
      miniBody.innerHTML = `<p class="modal-empty-msg">لا تتوفر بيانات ترتيب حالياً.</p>`;
      return;
    }

    miniBody.innerHTML = `
      <table class="standings-table">
        <thead>
          <tr>
            <th>#</th>
            <th class="col-team">الفريق</th>
            <th>ل</th>
            <th>فارق</th>
            <th>ن</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .slice(0, 8)
            .map(
              (r) => `
            <tr class="clickable-team-row" data-team-open="1" data-team-id="${escapeHtml(r.teamId)}" data-team-slug="${escapeHtml(slug)}" data-team-en="${escapeHtml(r.teamEn)}" data-team-logo="${escapeHtml(r.logo)}">
              <td>
                <span class="standings-rank" style="${r.noteColor ? `background:${escapeHtml(r.noteColor)}26;color:${escapeHtml(r.noteColor)}` : ""}">
                  ${r.rank}
                </span>
              </td>
              <td class="col-team">
                <div class="standings-team-cell">
                  ${renderLogoImg(r.logo, r.teamEn, "", false, true)}
                  <span>${escapeHtml(r.teamAr)}</span>
                </div>
              </td>
              <td>${r.played}</td>
              <td style="direction:ltr">${r.gd > 0 ? `+${r.gd}` : r.gd}</td>
              <td class="standings-pts">${r.pts}</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
    `;
  }

  function renderFullLeagueModalContent(slug, rows) {
    if (state.activeLeagueView === "stats") {
      renderLeagueStatsView(slug, rows);
    } else if (state.activeLeagueView === "scorers") {
      loadAndRenderScorersView(slug);
    } else {
      renderFullStandingsTable(slug, rows);
    }
  }

  function renderFullStandingsTable(slug, rows) {
    const fullBody = document.getElementById("fullStandingsBody");
    if (!rows || rows.length === 0) {
      fullBody.innerHTML = `<p class="modal-empty-msg">لا تتوفر بيانات ترتيب حالياً.</p>`;
      return;
    }

    const seenLegend = new Map();
    rows.forEach((r) => {
      if (r.noteColor && r.noteDesc && !seenLegend.has(r.noteDesc)) {
        seenLegend.set(r.noteDesc, r.noteColor);
      }
    });

    fullBody.innerHTML = `
      <div class="table-scroll">
        <table class="standings-table">
          <thead>
            <tr>
              <th>#</th>
              <th class="col-team">الفريق (اضغط للتفاصيل)</th>
              <th>لعب</th>
              <th>فاز</th>
              <th>تعادل</th>
              <th>خسر</th>
              <th>له</th>
              <th>عليه</th>
              <th>الفارق</th>
              <th>النقاط</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
              <tr class="clickable-team-row" data-team-open="1" data-team-id="${escapeHtml(r.teamId)}" data-team-slug="${escapeHtml(slug)}" data-team-en="${escapeHtml(r.teamEn)}" data-team-logo="${escapeHtml(r.logo)}">
                <td>
                  <span class="standings-rank" style="${r.noteColor ? `background:${escapeHtml(r.noteColor)}28;color:${escapeHtml(r.noteColor)}` : ""}">
                    ${r.rank}
                  </span>
                </td>
                <td class="col-team">
                  <div class="standings-team-cell">
                    ${renderLogoImg(r.logo, r.teamEn, "", false, true)}
                    <span>${escapeHtml(r.teamAr)}</span>
                  </div>
                </td>
                <td>${r.played}</td>
                <td>${r.wins}</td>
                <td>${r.draws}</td>
                <td>${r.losses}</td>
                <td>${r.gf}</td>
                <td>${r.ga}</td>
                <td style="direction:ltr">${r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                <td class="standings-pts">${r.pts}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
      ${
        seenLegend.size > 0
          ? `<div class="legend-bar">
              ${[...seenLegend.entries()]
                .map(
                  ([desc, color]) => `
                <span class="legend-item">
                  <span class="legend-dot" style="background:${escapeHtml(color)}"></span>
                  <span>${escapeHtml(translateQualificationNote(desc))}</span>
                </span>`
                )
                .join("")}
            </div>`
          : ""
      }
    `;
  }

  function renderLeagueStatsView(slug, rows) {
    const fullBody = document.getElementById("fullStandingsBody");
    if (!rows || rows.length === 0) {
      fullBody.innerHTML = `<p class="modal-empty-msg">لا تتوفر إحصائيات لهذا الدوري حالياً.</p>`;
      return;
    }

    const totalTeams = rows.length;
    const totalTeamMatches = rows.reduce((s, r) => s + r.played, 0);
    const totalMatches = Math.round(totalTeamMatches / 2);
    const totalGoals = rows.reduce((s, r) => s + r.gf, 0);
    const totalDraws = Math.round(rows.reduce((s, r) => s + r.draws, 0) / 2);
    const avgGoals = totalMatches > 0 ? (totalGoals / totalMatches).toFixed(2) : "0.00";
    const drawPct = totalMatches > 0 ? Math.round((totalDraws / totalMatches) * 100) : 0;

    const bestAttack = [...rows].sort((a, b) => b.gf - a.gf)[0];
    const bestDefense = [...rows].sort((a, b) => a.ga - b.ga)[0];
    const mostWins = [...rows].sort((a, b) => b.wins - a.wins)[0];
    const bestGD = [...rows].sort((a, b) => b.gd - a.gd)[0];
    const leader = rows[0];

    const lg = window.LEAGUE_BY_SLUG?.[slug] || { nameAr: slug, logo: "" };
    const topAttacks = [...rows].sort((a, b) => b.gf - a.gf).slice(0, 5);
    const maxGF = topAttacks[0]?.gf || 1;

    fullBody.innerHTML = `
      <div class="league-stats-head">
        ${renderLogoImg(lg.logo, lg.nameAr, "league-stats-logo", true, true)}
        <div>
          <h3>إحصائيات ${escapeHtml(lg.nameAr)}</h3>
          <p>تحليل مباشر لموسم ${escapeHtml(lg.countryAr || "البطولة")} بناءً على نتائج ${totalTeams} فريقاً</p>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-lbl">إجمالي الأهداف</span>
          <strong class="kpi-val">${totalGoals}</strong>
          <small class="kpi-sub">${totalMatches} مباراة ملعوبة</small>
        </div>
        <div class="kpi-card">
          <span class="kpi-lbl">معدل الأهداف / مباراة</span>
          <strong class="kpi-val">${avgGoals}</strong>
          <small class="kpi-sub">نسبة التعادلات ${drawPct}%</small>
        </div>
        <div class="kpi-card kpi-card--highlight clickable-team-row" data-team-open="1" data-team-id="${escapeHtml(bestAttack.teamId)}" data-team-slug="${escapeHtml(slug)}" data-team-en="${escapeHtml(bestAttack.teamEn)}" data-team-logo="${escapeHtml(bestAttack.logo)}">
          <span class="kpi-lbl">أقوى هجوم</span>
          <div class="kpi-team">
            ${renderLogoImg(bestAttack.logo, bestAttack.teamEn, "", false, true)}
            <strong>${escapeHtml(bestAttack.teamAr)}</strong>
          </div>
          <small class="kpi-sub">${bestAttack.gf} هدفاً مسجلاً</small>
        </div>
        <div class="kpi-card kpi-card--highlight clickable-team-row" data-team-open="1" data-team-id="${escapeHtml(bestDefense.teamId)}" data-team-slug="${escapeHtml(slug)}" data-team-en="${escapeHtml(bestDefense.teamEn)}" data-team-logo="${escapeHtml(bestDefense.logo)}">
          <span class="kpi-lbl">أقوى دفاع</span>
          <div class="kpi-team">
            ${renderLogoImg(bestDefense.logo, bestDefense.teamEn, "", false, true)}
            <strong>${escapeHtml(bestDefense.teamAr)}</strong>
          </div>
          <small class="kpi-sub">استقبل ${bestDefense.ga} هدفاً فقط</small>
        </div>
        <div class="kpi-card clickable-team-row" data-team-open="1" data-team-id="${escapeHtml(mostWins.teamId)}" data-team-slug="${escapeHtml(slug)}" data-team-en="${escapeHtml(mostWins.teamEn)}" data-team-logo="${escapeHtml(mostWins.logo)}">
          <span class="kpi-lbl">أكثر انتصارات</span>
          <div class="kpi-team">
            ${renderLogoImg(mostWins.logo, mostWins.teamEn, "", false, true)}
            <strong>${escapeHtml(mostWins.teamAr)}</strong>
          </div>
          <small class="kpi-sub">${mostWins.wins} فوزاً</small>
        </div>
        <div class="kpi-card clickable-team-row" data-team-open="1" data-team-id="${escapeHtml(leader.teamId)}" data-team-slug="${escapeHtml(slug)}" data-team-en="${escapeHtml(leader.teamEn)}" data-team-logo="${escapeHtml(leader.logo)}">
          <span class="kpi-lbl">المتصدر الحالي</span>
          <div class="kpi-team">
            ${renderLogoImg(leader.logo, leader.teamEn, "", false, true)}
            <strong>${escapeHtml(leader.teamAr)}</strong>
          </div>
          <small class="kpi-sub">${leader.pts} نقطة • فارق ${bestGD.teamId === leader.teamId ? `+${leader.gd}` : leader.gd}</small>
        </div>
      </div>

      <div class="attack-bars-card">
        <h4 class="attack-bars-title">أفضل 5 خطوط هجوم في الدوري</h4>
        <div class="attack-bars-list">
          ${topAttacks
            .map((t) => {
              const pct = Math.round((t.gf / maxGF) * 100);
              return `
              <div class="attack-bar-row clickable-team-row" data-team-open="1" data-team-id="${escapeHtml(t.teamId)}" data-team-slug="${escapeHtml(slug)}" data-team-en="${escapeHtml(t.teamEn)}" data-team-logo="${escapeHtml(t.logo)}">
                <div class="attack-bar-team">
                  ${renderLogoImg(t.logo, t.teamEn, "", false, true)}
                  <span>${escapeHtml(t.teamAr)}</span>
                </div>
                <div class="attack-bar-track">
                  <div class="attack-bar-fill" style="width:${pct}%"></div>
                </div>
                <strong class="attack-bar-num">${t.gf} هدف</strong>
              </div>`;
            })
            .join("")}
        </div>
      </div>
    `;
  }

  function parseLeaderMeta(item) {
    const disp = String(item.displayValue || "");
    const mMatch = disp.match(/Matches:\s*(\d+)/i);
    const gMatch = disp.match(/Goals:\s*(\d+)/i);
    const aMatch = disp.match(/Assists:\s*(\d+)/i);
    return {
      name: item.athlete?.displayName || item.athlete?.shortName || "لاعب",
      teamId: String(item.athlete?.team?.id || ""),
      teamEn: item.athlete?.team?.displayName || "",
      teamAr: translateTeam(item.athlete?.team?.displayName || ""),
      teamLogo: sanitizeLogoUrl(item.athlete?.team?.logos?.[0]?.href || ""),
      value: Number(item.value || 0),
      matches: mMatch ? Number(mMatch[1]) : "-",
      goals: gMatch ? Number(gMatch[1]) : null,
      assists: aMatch ? Number(aMatch[1]) : null,
    };
  }

  async function loadAndRenderScorersView(slug) {
    const fullBody = document.getElementById("fullStandingsBody");
    const cached = state.leagueStatsCache.get(slug);
    const hasFresh = cached && Date.now() - cached.fetchedAt < 15 * 60 * 1000;

    if (cached && cached.data) {
      renderScorersTables(slug, cached.data);
      if (hasFresh) return;
    } else {
      fullBody.innerHTML = `<div class="mini-skeleton"></div>`;
    }

    try {
      const res = await fetch(`${API_BASE}/${slug}/statistics`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const groups = Array.isArray(json.stats) ? json.stats : [];
      const goalsGrp = groups.find((g) => g.name === "goalsLeaders") || groups[0];
      const assistsGrp = groups.find((g) => g.name === "assistsLeaders") || groups[1];

      const data = {
        scorers: (goalsGrp?.leaders || []).slice(0, 15).map(parseLeaderMeta),
        assists: (assistsGrp?.leaders || []).slice(0, 15).map(parseLeaderMeta),
      };

      state.leagueStatsCache.set(slug, { fetchedAt: Date.now(), data });
      persistMapCache(STORAGE_KEYS.statsCache, state.leagueStatsCache, 20);

      if (state.activeStandingsSlug === slug && state.activeLeagueView === "scorers") {
        renderScorersTables(slug, data);
      }
    } catch {
      if (!cached && state.activeStandingsSlug === slug && state.activeLeagueView === "scorers") {
        fullBody.innerHTML = `<p class="modal-empty-msg">قائمة الهدافين غير متوفرة حالياً لهذا الدوري من المصدر. جرّب الدوريات الكبرى (الإنجليزي، الإسباني، الإيطالي، الألماني، الفرنسي، الأبطال، السعودي).</p>`;
      }
    }
  }

  function renderScorersTables(slug, data) {
    const fullBody = document.getElementById("fullStandingsBody");
    const scorers = data?.scorers || [];
    const assists = data?.assists || [];

    if (!scorers.length && !assists.length) {
      fullBody.innerHTML = `<p class="modal-empty-msg">لا تتوفر بيانات هدافين لهذا الدوري حالياً.</p>`;
      return;
    }

    const UI_ICONS = {
      trophy: `<svg class="ui-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`,
      target: `<svg class="ui-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>`,
    };

    const renderList = (list, label, valueKey, iconSvg = "") => `
      <div class="scorers-card">
        <h3 class="scorers-card-title">${iconSvg}${escapeHtml(label)}</h3>
        <div class="table-scroll">
          <table class="standings-table scorers-table">
            <thead>
              <tr>
                <th>#</th>
                <th class="col-team">اللاعب / الفريق</th>
                <th>م</th>
                <th>${valueKey === "goals" ? "الأهداف" : "التمريرات"}</th>
              </tr>
            </thead>
            <tbody>
              ${list
                .map((p, idx) => {
                  const medal = idx === 0 ? "rank-gold" : idx === 1 ? "rank-silver" : idx === 2 ? "rank-bronze" : "";
                  return `
                  <tr class="clickable-team-row" data-team-open="1" data-team-id="${escapeHtml(p.teamId)}" data-team-slug="${escapeHtml(slug)}" data-team-en="${escapeHtml(p.teamEn)}" data-team-logo="${escapeHtml(p.teamLogo)}">
                    <td><span class="standings-rank ${medal}">${idx + 1}</span></td>
                    <td class="col-team">
                      <div class="scorer-cell">
                        ${renderLogoImg(p.teamLogo, p.teamEn, "scorer-team-logo", false, true)}
                        <div>
                          <div class="scorer-name">${escapeHtml(p.name)}</div>
                          <div class="scorer-team">${escapeHtml(p.teamAr)}</div>
                        </div>
                      </div>
                    </td>
                    <td>${escapeHtml(p.matches)}</td>
                    <td class="standings-pts">${p.value}</td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    fullBody.innerHTML = `
      <div class="scorers-grid">
        ${scorers.length ? renderList(scorers, "جدول الهدافين", "goals", UI_ICONS.trophy) : ""}
        ${assists.length ? renderList(assists, "صناعة الأهداف (أسيست)", "assists", UI_ICONS.target) : ""}
      </div>
    `;
  }

  // ---------------- نافذة معلومات الفريق والمدرب والتشكيلة والترتيب والهدافين ----------------
  function updateTeamTabsUI() {
    document.querySelectorAll(".team-tab").forEach((btn) => {
      const active = btn.dataset.ttab === state.activeTeamTab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
  }

  function translateStandingSummary(summary, lg) {
    if (!summary) return "";
    const m = String(summary).match(/^(\d+)(?:st|nd|rd|th)\s+in\s+(.+)$/i);
    if (m) {
      return `المركز ${m[1]} في ${lg?.nameAr || m[2]}`;
    }
    return summary;
  }

  function renderTeamModalTab() {
    const ctx = state.activeTeamCtx;
    if (!ctx) return;
    const body = document.getElementById("teamModalBody");
    const { teamId, slug, teamEn, teamAr, teamLogo, meta, lg, extra, stRows, statsData } = ctx;
    const stEntry = (stRows || []).find(
      (r) => (teamId && r.teamId === String(teamId)) || (teamEn && r.teamEn === teamEn)
    );

    const displayLogo = sanitizeLogoUrl(extra.logo || teamLogo || stEntry?.logo || "");
    const coachName = meta?.coach || extra.coach || "غير محدد حالياً";
    const stadium = meta?.stadium || extra.stadium || "غير متوفر";
    const city = meta?.city || extra.city || "";
    const founded = meta?.founded || "—";
    const nickname = meta?.nickname || "—";
    const standingSummary = stEntry
      ? `المركز ${stEntry.rank} في ${lg?.nameAr || "الدوري"} • ${stEntry.pts} نقطة`
      : translateStandingSummary(extra.standingSummary, lg);

    const matchTeam = (p) => (teamId && p.teamId === String(teamId)) || (teamEn && p.teamEn === teamEn);
    const topScorer = (statsData?.scorers || []).find(matchTeam) || null;
    const topAssist = (statsData?.assists || []).find(matchTeam) || null;

    const heroHtml = `
      <div class="team-hero">
        <div class="team-hero-logo">
          ${renderLogoImg(displayLogo, teamEn || teamAr, "", false, true)}
        </div>
        <div class="team-hero-info">
          <h3>${escapeHtml(teamAr)}</h3>
          ${teamEn && teamEn !== teamAr ? `<span class="team-hero-en">${escapeHtml(teamEn)}</span>` : ""}
          ${standingSummary ? `<span class="team-rank-badge">${escapeHtml(standingSummary)}</span>` : ""}
        </div>
      </div>
    `;

    // تبويب 1: نظرة عامة شاملة (الترتيب + المدرب + الهداف + الصانع + الإحصائيات + على أرضه/خارج أرضه)
    if (state.activeTeamTab === "overview") {
      const nextEv = extra.nextEvent || null;
      const winPct = stEntry && stEntry.played > 0 ? Math.round((stEntry.wins / stEntry.played) * 100) : null;
      const rs = extra.recordStats || null;
      const hasHomeAway = rs && (rs.homeGamesPlayed > 0 || rs.awayGamesPlayed > 0);
      const gd = stEntry ? stEntry.gd : rs ? rs.pointDifferential : null;
      const gdStr = gd === null || gd === undefined ? "—" : gd > 0 ? `+${gd}` : String(gd);
      const loadingTxt = extra.loading ? "جاري التحميل..." : "غير متاح";

      body.innerHTML = `
        ${heroHtml}

        <div class="team-highlights-grid">
          <button type="button" class="th-card th-card--rank" data-switch-ttab="standings">
            <span class="th-icon">${stEntry ? `#${stEntry.rank}` : "#"}</span>
            <span class="th-content">
              <span class="th-label">الترتيب في الدوري</span>
              <strong class="th-value">${stEntry ? `المركز ${stEntry.rank} (${stEntry.pts} نقطة)` : loadingTxt}</strong>
              <span class="th-sub">${stEntry ? `فارق الأهداف: ${gdStr} • عرض الترتيب` : escapeHtml(lg?.nameAr || "")}</span>
            </span>
          </button>

          <div class="th-card th-card--coach">
            <span class="th-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9">
                <circle cx="12" cy="8" r="4" />
                <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
              </svg>
            </span>
            <span class="th-content">
              <span class="th-label">المدرب الفني</span>
              <strong class="th-value">${escapeHtml(coachName)}</strong>
              <span class="th-sub">${winPct !== null ? `نسبة الفوز: ${winPct}%` : "القيادة الفنية للفريق"}</span>
            </span>
          </div>

          <button type="button" class="th-card th-card--scorer" data-switch-ttab="scorers">
            <span class="th-icon" aria-hidden="true">
              <svg class="ui-icon" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><polygon points="12 7 15.8 9.8 14.3 14.2 9.7 14.2 8.2 9.8"/><path d="M12 2.5V7M21 9.5l-5.2.3M18 19.5l-3.7-5.3M6 19.5l3.7-5.3M3 9.5l5.2.3"/></svg>
            </span>
            <span class="th-content">
              <span class="th-label">هدّاف الفريق</span>
              <strong class="th-value">${topScorer ? escapeHtml(topScorer.name) : loadingTxt}</strong>
              <span class="th-sub">${topScorer ? `${topScorer.value} هدف (${escapeHtml(topScorer.matches)} مباراة)` : "اضغط لعرض هدافي الدوري"}</span>
            </span>
          </button>

          <button type="button" class="th-card th-card--assist" data-switch-ttab="scorers">
            <span class="th-icon" aria-hidden="true">
              <svg class="ui-icon" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>
            </span>
            <span class="th-content">
              <span class="th-label">أكثر صناعة أهداف</span>
              <strong class="th-value">${topAssist ? escapeHtml(topAssist.name) : loadingTxt}</strong>
              <span class="th-sub">${topAssist ? `${topAssist.value} أسيست (${escapeHtml(topAssist.matches)} مباراة)` : "اضغط لعرض الصنّاع"}</span>
            </span>
          </button>
        </div>

        ${
          stEntry
            ? `
          <div class="team-season-stats">
            <div><span>لعب</span><strong>${stEntry.played}</strong></div>
            <div><span>فاز</span><strong>${stEntry.wins}</strong></div>
            <div><span>تعادل</span><strong>${stEntry.draws}</strong></div>
            <div><span>خسر</span><strong>${stEntry.losses}</strong></div>
            <div><span>له</span><strong>${stEntry.gf}</strong></div>
            <div><span>عليه</span><strong>${stEntry.ga}</strong></div>
            <div><span>فارق</span><strong style="direction:ltr">${gdStr}</strong></div>
            <div><span>النقاط</span><strong class="pts-accent">${stEntry.pts}</strong></div>
          </div>`
            : ""
        }

        ${
          hasHomeAway
            ? `
          <div class="team-split-grid">
            <div class="team-split-card">
              <h4 class="team-split-title"><svg class="ui-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 10v10h14V10"/><path d="M9 20v-6h6v6"/></svg>إحصائيات على أرضه</h4>
              <div class="team-split-stats">
                <div><span>لعب</span><strong>${rs.homeGamesPlayed}</strong></div>
                <div><span>فاز</span><strong>${rs.homeWins}</strong></div>
                <div><span>تعادل</span><strong>${rs.homeTies}</strong></div>
                <div><span>خسر</span><strong>${rs.homeLosses}</strong></div>
                <div><span>له/عليه</span><strong style="direction:ltr">${rs.homePointsFor}:${rs.homePointsAgainst}</strong></div>
              </div>
            </div>
            <div class="team-split-card">
              <h4 class="team-split-title"><svg class="ui-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/></svg>إحصائيات خارج أرضه</h4>
              <div class="team-split-stats">
                <div><span>لعب</span><strong>${rs.awayGamesPlayed}</strong></div>
                <div><span>فاز</span><strong>${rs.awayWins}</strong></div>
                <div><span>تعادل</span><strong>${rs.awayTies}</strong></div>
                <div><span>خسر</span><strong>${rs.awayLosses}</strong></div>
                <div><span>له/عليه</span><strong style="direction:ltr">${rs.awayPointsFor}:${rs.awayPointsAgainst}</strong></div>
              </div>
            </div>
          </div>`
            : ""
        }

        <div class="team-meta-grid">
          <div class="team-meta-card">
            <span class="tm-lbl">الملعب</span>
            <strong class="tm-val">${escapeHtml(stadium)}${city ? ` (${escapeHtml(city)})` : ""}</strong>
          </div>
          <div class="team-meta-card">
            <span class="tm-lbl">سنة التأسيس</span>
            <strong class="tm-val">${escapeHtml(founded)}</strong>
          </div>
          <div class="team-meta-card">
            <span class="tm-lbl">اللقب</span>
            <strong class="tm-val">${escapeHtml(nickname)}</strong>
          </div>
          <div class="team-meta-card">
            <span class="tm-lbl">البطولة</span>
            <strong class="tm-val">${escapeHtml(lg?.nameAr || "بطولة كرة قدم")}</strong>
          </div>
        </div>

        ${
          nextEv
            ? `
          <div class="team-next-match">
            <span class="tm-lbl">المباراة القادمة</span>
            <div class="tnm-row">
              <strong>${escapeHtml(nextEv.name || "")}</strong>
              <span>${escapeHtml(nextEv.dateFormatted || "")}</span>
            </div>
          </div>`
            : ""
        }

        <div class="team-quick-links">
          <button type="button" class="team-quick-btn" data-switch-ttab="standings"><svg class="ui-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 20V10"/><path d="M12 20V4"/><path d="M6 20v-6"/></svg>جدول الترتيب الكامل</button>
          <button type="button" class="team-quick-btn" data-switch-ttab="scorers"><svg class="ui-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><polygon points="12 7 15.8 9.8 14.3 14.2 9.7 14.2 8.2 9.8"/></svg>الهدافين والصنّاع</button>
          <button type="button" class="team-quick-btn" data-switch-ttab="squad"><svg class="ui-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>قائمة اللاعبين (${Array.isArray(extra.roster) ? extra.roster.length : 0})</button>
        </div>
      `;
      return;
    }

    // تبويب 2: الترتيب في الدوري مع تمييز الفريق الحالي
    if (state.activeTeamTab === "standings") {
      if (!stRows || stRows.length === 0) {
        body.innerHTML = `${heroHtml}${extra.loading ? `<div class="mini-skeleton"></div>` : `<p class="modal-empty-msg">لا يتوفر جدول ترتيب لهذه البطولة حالياً.</p>`}`;
        return;
      }
      body.innerHTML = `
        ${heroHtml}
        <div class="table-scroll">
          <table class="standings-table">
            <thead>
              <tr>
                <th>#</th>
                <th class="col-team">الفريق</th>
                <th>لعب</th>
                <th>ف</th>
                <th>ت</th>
                <th>خ</th>
                <th>فارق</th>
                <th>النقاط</th>
              </tr>
            </thead>
            <tbody>
              ${stRows
                .map((r) => {
                  const isMe = (teamId && r.teamId === String(teamId)) || (teamEn && r.teamEn === teamEn);
                  return `
                  <tr class="clickable-team-row ${isMe ? "row-is-current-team" : ""}" data-team-open="1" data-team-id="${escapeHtml(r.teamId)}" data-team-slug="${escapeHtml(slug)}" data-team-en="${escapeHtml(r.teamEn)}" data-team-logo="${escapeHtml(r.logo)}">
                    <td><span class="standings-rank" style="${r.noteColor ? `background:${escapeHtml(r.noteColor)}28;color:${escapeHtml(r.noteColor)}` : ""}">${r.rank}</span></td>
                    <td class="col-team">
                      <div class="standings-team-cell">
                        ${renderLogoImg(r.logo, r.teamEn, "", false, true)}
                        <span>${escapeHtml(r.teamAr)}</span>
                      </div>
                    </td>
                    <td>${r.played}</td>
                    <td>${r.wins}</td>
                    <td>${r.draws}</td>
                    <td>${r.losses}</td>
                    <td style="direction:ltr">${r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                    <td class="standings-pts">${r.pts}</td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `;
      return;
    }

    // تبويب 3: هدّافو وصنّاع الفريق
    if (state.activeTeamTab === "scorers") {
      const matchTeam = (p) => (teamId && p.teamId === String(teamId)) || (teamEn && p.teamEn === teamEn);
      const myScorers = (statsData?.scorers || []).filter(matchTeam);
      const myAssists = (statsData?.assists || []).filter(matchTeam);
      const fallbackScorers = (statsData?.scorers || []).slice(0, 8);

      if (!statsData && extra.loading) {
        body.innerHTML = `${heroHtml}<div class="mini-skeleton"></div>`;
        return;
      }

      const trophyIcon = `<svg class="ui-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`;
      const targetIcon = `<svg class="ui-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>`;

      const renderMiniLeaders = (title, list, unit, iconSvg = "") => `
        <div class="scorers-card">
          <h4 class="scorers-card-title">${iconSvg}${escapeHtml(title)}</h4>
          <table class="standings-table scorers-table">
            <thead>
              <tr><th>#</th><th class="col-team">اللاعب</th><th>م</th><th>${escapeHtml(unit)}</th></tr>
            </thead>
            <tbody>
              ${list
                .map(
                  (p, i) => `
                <tr>
                  <td><span class="standings-rank ${i === 0 ? "rank-gold" : ""}">${i + 1}</span></td>
                  <td class="col-team">
                    <div class="scorer-cell">
                      ${renderLogoImg(p.teamLogo, p.teamEn, "scorer-team-logo", false, true)}
                      <div>
                        <div class="scorer-name">${escapeHtml(p.name)}</div>
                        <div class="scorer-team">${escapeHtml(p.teamAr)}</div>
                      </div>
                    </div>
                  </td>
                  <td>${escapeHtml(p.matches)}</td>
                  <td class="standings-pts">${p.value}</td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      `;

      body.innerHTML = `
        ${heroHtml}
        ${
          myScorers.length || myAssists.length
            ? `<div class="scorers-grid">
                ${myScorers.length ? renderMiniLeaders("هدّافو الفريق", myScorers, "الأهداف", trophyIcon) : ""}
                ${myAssists.length ? renderMiniLeaders("أكثر صناعة أهداف", myAssists, "أسيست", targetIcon) : ""}
              </div>`
            : fallbackScorers.length
            ? `<p class="team-info-note">لا يظهر لاعب من هذا الفريق في قائمة أعلى هدافي الدوري حالياً — إليك متصدري هدافي البطولة:</p>
               ${renderMiniLeaders("متصدرو هدافي البطولة", fallbackScorers, "الأهداف", trophyIcon)}`
            : `<p class="modal-empty-msg">قائمة الهدافين غير متاحة لهذه البطولة حالياً.</p>`
        }
      `;
      return;
    }

    // تبويب 4: اللاعبين والتشكيلة الكاملة مع الأعلام والأعمار وأرقام القمصان
    const roster = Array.isArray(extra.roster) ? extra.roster : [];
    if (!roster.length) {
      body.innerHTML = `${heroHtml}${extra.loading ? `<div class="mini-skeleton"></div>` : `<p class="modal-empty-msg">قائمة اللاعبين غير متاحة حالياً لهذا الفريق.</p>`}`;
      return;
    }

    const byPos = { GK: [], DF: [], MF: [], FW: [] };
    roster.forEach((p) => {
      const pos = String(p.position?.abbreviation || p.position?.name || "").toUpperCase();
      if (pos.startsWith("G")) byPos.GK.push(p);
      else if (pos.startsWith("D") || pos === "CB" || pos === "RB" || pos === "LB") byPos.DF.push(p);
      else if (pos.startsWith("M") || pos === "CM" || pos === "DM" || pos === "AM") byPos.MF.push(p);
      else byPos.FW.push(p);
    });

    const renderGroup = (title, players) => {
      if (!players.length) return "";
      return `
        <div class="team-pos-group">
          <h4 class="team-pos-title">${escapeHtml(title)} (${players.length})</h4>
          <div class="team-squad-grid team-squad-grid--rich">
            ${players
              .map((p) => {
                const flagUrl = sanitizeLogoUrl(p.flagHref || "");
                const metaLine = [p.citizenship || "", p.age ? `${p.age} سنة` : ""].filter(Boolean).join(" • ");
                return `
                <div class="squad-chip squad-chip--rich">
                  <span class="squad-num">${escapeHtml(p.jersey ?? "-")}</span>
                  <div class="squad-info">
                    <span class="squad-name">${escapeHtml(p.displayName || p.shortName || "")}</span>
                    ${metaLine ? `<small class="squad-meta">${escapeHtml(metaLine)}</small>` : ""}
                  </div>
                  ${flagUrl ? `<img src="${escapeHtml(flagUrl)}" alt="${escapeHtml(p.citizenship || "")}" class="squad-flag" width="20" height="14" loading="lazy" decoding="async" onerror="this.style.display='none'" />` : ""}
                </div>`;
              })
              .join("")}
          </div>
        </div>
      `;
    };

    body.innerHTML = `
      ${heroHtml}
      <div class="team-roster-wrap">
        <h3 class="team-section-title">قائمة اللاعبين الكاملة (${roster.length} لاعب)</h3>
        ${renderGroup("حراس المرمى", byPos.GK)}
        ${renderGroup("خط الدفاع", byPos.DF)}
        ${renderGroup("خط الوسط", byPos.MF)}
        ${renderGroup("خط الهجوم", byPos.FW)}
      </div>
    `;
  }

  async function openTeamModal({ teamId, slug, teamEn, teamLogo }) {
    if (!teamEn && !teamId) return;
    const teamAr = translateTeam(teamEn || "");
    const meta = window.TEAM_META_AR?.[teamEn] || null;
    const lg = window.LEAGUE_BY_SLUG?.[slug] || null;

    document.getElementById("teamModalTitle").textContent = teamAr || teamEn || "معلومات الفريق";
    state.activeTeamTab = "overview";
    updateTeamTabsUI();

    const cacheKey = `${slug}:${teamId}`;
    const cachedTeam = state.teamCache.get(cacheKey)?.data || {};
    const cachedStandings = slug ? state.standingsCache.get(slug)?.data || null : null;
    const cachedStats = slug ? state.leagueStatsCache.get(slug)?.data || null : null;

    state.activeTeamCtx = {
      teamId,
      slug,
      teamEn,
      teamAr,
      teamLogo,
      meta,
      lg,
      extra: { ...cachedTeam, loading: Boolean(teamId && slug) },
      stRows: cachedStandings,
      statsData: cachedStats,
    };

    renderTeamModalTab();
    openModal("teamModal");

    if (!teamId || !slug) {
      state.activeTeamCtx.extra.loading = false;
      renderTeamModalTab();
      return;
    }

    try {
      const [teamRes, rosterRes, standingsRes, statsRes] = await Promise.allSettled([
        fetch(`${API_BASE}/${slug}/teams/${teamId}`).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_BASE}/${slug}/teams/${teamId}/roster`).then((r) => (r.ok ? r.json() : null)),
        cachedStandings ? Promise.resolve(cachedStandings) : fetchStandingsData(slug),
        cachedStats
          ? Promise.resolve(cachedStats)
          : fetch(`${API_BASE}/${slug}/statistics`).then(async (r) => {
              if (!r.ok) return null;
              const j = await r.json();
              const grps = Array.isArray(j.stats) ? j.stats : [];
              const gGrp = grps.find((g) => g.name === "goalsLeaders") || grps[0];
              const aGrp = grps.find((g) => g.name === "assistsLeaders") || grps[1];
              const parsed = {
                scorers: (gGrp?.leaders || []).slice(0, 50).map(parseLeaderMeta),
                assists: (aGrp?.leaders || []).slice(0, 50).map(parseLeaderMeta),
              };
              state.leagueStatsCache.set(slug, { fetchedAt: Date.now(), data: parsed });
              persistMapCache(STORAGE_KEYS.statsCache, state.leagueStatsCache, 20);
              return parsed;
            }),
      ]);

      const tData = teamRes.status === "fulfilled" ? teamRes.value?.team : null;
      const rData = rosterRes.status === "fulfilled" ? rosterRes.value : null;

      let nextEvent = null;
      const ne = tData?.nextEvent?.[0];
      if (ne?.date) {
        const dt = new Date(ne.date);
        const dateFormatted = new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
          weekday: "short",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: getActiveTimezone(),
        }).format(dt);
        nextEvent = { name: ne.name || ne.shortName || "", dateFormatted };
      }

      const roster = Array.isArray(rData?.athletes)
        ? rData.athletes.map((a) => ({
            jersey: a.jersey,
            displayName: a.displayName,
            shortName: a.shortName,
            age: a.age || "",
            citizenship: a.citizenship || "",
            flagHref: a.flag?.href || "",
            position: a.position,
          }))
        : [];

      const rawStats = tData?.record?.items?.[0]?.stats;
      let recordStats = null;
      if (Array.isArray(rawStats) && rawStats.length > 0) {
        const sMap = {};
        rawStats.forEach((s) => {
          if (s && s.name) sMap[s.name] = Number(s.value ?? 0);
        });
        recordStats = {
          gamesPlayed: sMap.gamesPlayed ?? 0,
          wins: sMap.wins ?? 0,
          ties: sMap.ties ?? 0,
          losses: sMap.losses ?? 0,
          pointsFor: sMap.pointsFor ?? 0,
          pointsAgainst: sMap.pointsAgainst ?? 0,
          pointDifferential: sMap.pointDifferential ?? 0,
          points: sMap.points ?? 0,
          homeGamesPlayed: sMap.homeGamesPlayed ?? 0,
          homeWins: sMap.homeWins ?? 0,
          homeTies: sMap.homeTies ?? 0,
          homeLosses: sMap.homeLosses ?? 0,
          homePointsFor: sMap.homePointsFor ?? 0,
          homePointsAgainst: sMap.homePointsAgainst ?? 0,
          awayGamesPlayed: sMap.awayGamesPlayed ?? 0,
          awayWins: sMap.awayWins ?? 0,
          awayTies: sMap.awayTies ?? 0,
          awayLosses: sMap.awayLosses ?? 0,
          awayPointsFor: sMap.awayPointsFor ?? 0,
          awayPointsAgainst: sMap.awayPointsAgainst ?? 0,
        };
      }

      const merged = {
        logo: tData?.logos?.[0]?.href || "",
        stadium: tData?.franchise?.venue?.fullName || "",
        city: tData?.franchise?.venue?.address?.city || "",
        standingSummary: tData?.standingSummary || "",
        recordStats,
        nextEvent,
        roster,
        loading: false,
      };

      state.teamCache.set(cacheKey, { fetchedAt: Date.now(), data: merged });
      persistMapCache(STORAGE_KEYS.teamCache, state.teamCache, 24);

      if (state.activeTeamCtx && state.activeTeamCtx.teamId === teamId) {
        state.activeTeamCtx.extra = merged;
        if (standingsRes.status === "fulfilled" && Array.isArray(standingsRes.value)) {
          state.activeTeamCtx.stRows = standingsRes.value;
        }
        if (statsRes.status === "fulfilled" && statsRes.value) {
          state.activeTeamCtx.statsData = statsRes.value;
        }
        if (!document.getElementById("teamModal").hidden) {
          renderTeamModalTab();
        }
      }
    } catch {
      if (state.activeTeamCtx) {
        state.activeTeamCtx.extra.loading = false;
        renderTeamModalTab();
      }
    }
  }

  function translateQualificationNote(desc) {
    const map = {
      "Champions League": "التأهل لدوري أبطال أوروبا",
      "Champions League qualifying": "تصفيات دوري أبطال أوروبا",
      "UEFA Europa League": "التأهل للدوري الأوروبي",
      "Europa League": "التأهل للدوري الأوروبي",
      "UEFA Conference League": "دوري المؤتمر الأوروبي",
      "Conference League": "دوري المؤتمر الأوروبي",
      Relegation: "منطقة الهبوط",
      "Relegation playoff": "ملحق الهبوط",
      "Qualifies for round of 16": "تأهل مباشر لدور الـ 16",
      "Knockout phase play-offs": "ملحق الأدوار الإقصائية",
    };
    return map[desc] || desc;
  }

  // ---------------- نافذة تفاصيل المباراة ----------------
  function openMatchModal(matchId) {
    const m = state.matches.find((x) => x.id === matchId);
    if (!m) return;

    state.activeModalMatchId = matchId;
    state.activeModalTab = "events";
    state.lastMatchSummary = null;

    document.querySelectorAll(".modal-tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.mtab === "events");
      b.setAttribute("aria-selected", String(b.dataset.mtab === "events"));
    });

    updateModalFavButton(matchId);
    renderMatchModalHero(m);

    document.getElementById("matchModalBody").innerHTML = `
      <div class="skeleton-group" style="border:0;padding:8px 0">
        <div class="skeleton-line skeleton-line--row"></div>
        <div class="skeleton-line skeleton-line--row"></div>
        <div class="skeleton-line skeleton-line--row"></div>
      </div>
    `;

    openModal("matchModal");
    loadMatchSummary(matchId, false);
  }

  function renderMatchModalHero(m, extra = {}) {
    document.getElementById("modalLeagueInfo").innerHTML = `
      ${renderLogoImg(m.league.logo, m.league.nameEn || m.league.nameAr, "", true)}
      <span>${escapeHtml(m.league.nameAr)}</span>
    `;

    const scoreHtml =
      m.state === "pre"
        ? `<div class="hero-score">${escapeHtml(formatTimeInTz(m.date))}</div>
           <span class="status-badge status-badge--pre">${escapeHtml(relativeCountdown(m.date) || "لم تبدأ بعد")}</span>`
        : `<div class="hero-score">${escapeHtml(m.home.score)} - ${escapeHtml(m.away.score)}</div>
           <span class="status-badge ${m.state === "in" ? "status-badge--live" : "status-badge--post"}">${m.state === "in" ? '<span class="live-dot"></span> ' : ""}${escapeHtml(m.statusText)}</span>`;

    const attendance = extra.attendance
      ? `<span>الحضور: ${Number(extra.attendance).toLocaleString("en-US")}</span>`
      : "";
    const referee = extra.referee ? `<span>الحكم: ${escapeHtml(extra.referee)}</span>` : "";
    const broadcast = m.broadcast ? `<span>القناة: ${escapeHtml(m.broadcast)}</span>` : "";

    document.getElementById("matchModalHero").innerHTML = `
      <h2 id="matchModalTitle" class="sr-only">${escapeHtml(m.home.nameAr)} ضد ${escapeHtml(m.away.nameAr)}</h2>
      <div class="hero-grid">
        <div class="hero-team clickable-team-card" data-team-open="1" data-team-id="${escapeHtml(m.home.id)}" data-team-slug="${escapeHtml(m.league?.slug || state.activeStandingsSlug)}" data-team-en="${escapeHtml(m.home.nameEn)}" data-team-logo="${escapeHtml(m.home.logo)}" role="button" tabindex="0" title="عرض معلومات الفريق والمدرب">
          ${renderLogoImg(m.home.logo, m.home.nameEn || m.home.nameAr, "", false, true)}
          <span class="hero-team-name">${escapeHtml(m.home.nameAr)}</span>
          ${m.home.nameEn !== m.home.nameAr ? `<span class="hero-team-en">${escapeHtml(m.home.nameEn)}</span>` : ""}
        </div>
        <div class="hero-score-box">${scoreHtml}</div>
        <div class="hero-team clickable-team-card" data-team-open="1" data-team-id="${escapeHtml(m.away.id)}" data-team-slug="${escapeHtml(m.league?.slug || state.activeStandingsSlug)}" data-team-en="${escapeHtml(m.away.nameEn)}" data-team-logo="${escapeHtml(m.away.logo)}" role="button" tabindex="0" title="عرض معلومات الفريق والمدرب">
          ${renderLogoImg(m.away.logo, m.away.nameEn || m.away.nameAr, "", false, true)}
          <span class="hero-team-name">${escapeHtml(m.away.nameAr)}</span>
          ${m.away.nameEn !== m.away.nameAr ? `<span class="hero-team-en">${escapeHtml(m.away.nameEn)}</span>` : ""}
        </div>
      </div>
      <div class="hero-meta-bar">
        <span>${escapeHtml(formatFullArabicDate(state.selectedDate))}</span>
        ${m.venue ? `<span>الملعب: ${escapeHtml(m.venue)}${m.city ? ` (${escapeHtml(m.city)})` : ""}</span>` : ""}
        ${attendance}
        ${referee}
        ${broadcast}
      </div>
    `;
  }

  async function loadMatchSummary(matchId, silent = false) {
    try {
      const m = state.matches.find((x) => x.id === matchId);
      const slug = m?.league?.slug || "all";
      const res = await fetch(`${API_BASE}/${slug}/summary?event=${matchId}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const sd = await res.json();
      if (state.activeModalMatchId !== matchId) return;

      state.lastMatchSummary = sd;

      // تحديث الرأس بمعلومات الحضور والحكم إن توفرت
      if (m) {
        const attendance = sd.gameInfo?.attendance || "";
        const referee = sd.gameInfo?.officials?.[0]?.fullName || sd.gameInfo?.officials?.[0]?.displayName || "";
        renderMatchModalHero(m, { attendance, referee });
      }
      renderActiveModalTab();
    } catch {
      if (!silent) {
        document.getElementById("matchModalBody").innerHTML =
          `<p style="text-align:center;color:var(--text-muted);padding:26px 0">لا تتوفر تفاصيل إضافية لهذه المباراة حالياً.</p>`;
      }
    }
  }

  function renderActiveModalTab() {
    const body = document.getElementById("matchModalBody");
    const sd = state.lastMatchSummary;
    if (!sd) return;

    if (state.activeModalTab === "events") renderEventsTab(body, sd);
    else if (state.activeModalTab === "stats") renderStatsTab(body, sd);
    else renderLineupsTab(body, sd);
  }

  function renderEventsTab(body, sd) {
    const events = Array.isArray(sd.keyEvents) ? sd.keyEvents : [];
    if (events.length === 0) {
      body.innerHTML = `<p style="text-align:center;color:var(--text-muted);padding:28px 0">لم تُسجَّل أحداث بعد — ستظهر الأهداف والبطاقات والتبديلات تلقائياً فور انطلاق المباراة.</p>`;
      return;
    }

    const filtered = [...events].reverse();
    body.innerHTML = `
      <div class="timeline">
        ${filtered
          .map((ev) => {
            const rawType = (ev.type?.text || ev.type?.type || "").toLowerCase();
            const isGoal = Boolean(ev.scoringPlay) || rawType.includes("goal");
            const isYellow = rawType.includes("yellow card");
            const isRed = rawType.includes("red card");
            const isSub = rawType.includes("substitution");

            const iconHtml = isGoal
              ? `<svg class="ui-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><polygon points="12 7 15.8 9.8 14.3 14.2 9.7 14.2 8.2 9.8"/><path d="M12 2.5V7M21 9.5l-5.2.3M18 19.5l-3.7-5.3M6 19.5l3.7-5.3M3 9.5l5.2.3"/></svg>`
              : isRed
              ? `<span class="tl-card-red"></span>`
              : isYellow
              ? `<span class="tl-card-yellow"></span>`
              : isSub
              ? `<svg class="ui-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></svg>`
              : `<svg class="ui-icon" viewBox="0 0 24 24" width="10" height="10" fill="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="5"/></svg>`;

            const typeAr = window.EVENT_TYPE_AR?.[rawType] || ev.type?.text || "حدث";
            const player = ev.participants?.[0]?.athlete?.displayName || "";
            const teamName = ev.team?.displayName ? translateTeam(ev.team.displayName) : "";
            const minute = ev.clock?.displayValue || "—";

            return `
              <div class="timeline-item ${isGoal ? "timeline-item--goal" : ""}">
                <span class="tl-min">${escapeHtml(minute)}</span>
                <span class="tl-icon" aria-hidden="true">${iconHtml}</span>
                <div class="tl-content">
                  <strong>${escapeHtml(typeAr)}${player ? ` — ${escapeHtml(player)}` : ""}${teamName ? ` (${escapeHtml(teamName)})` : ""}</strong>
                  ${ev.text ? `<small dir="ltr" style="text-align:right">${escapeHtml(ev.text)}</small>` : ""}
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  function renderStatsTab(body, sd) {
    const teams = sd.boxscore?.teams || [];
    if (teams.length < 2 || !(teams[0].statistics || []).length) {
      body.innerHTML = `<p style="text-align:center;color:var(--text-muted);padding:28px 0">الإحصائيات غير متاحة بعد لهذه المباراة.</p>`;
      return;
    }

    const m = state.matches.find((x) => x.id === state.activeModalMatchId);
    const homeTeam = teams.find((t) => t.team?.id === m?.home?.id) || teams[0];
    const awayTeam = teams.find((t) => t.team?.id === m?.away?.id) || teams[1];

    const hMap = new Map((homeTeam.statistics || []).map((s) => [s.name, s.displayValue]));
    const aMap = new Map((awayTeam.statistics || []).map((s) => [s.name, s.displayValue]));

    const keys = [
      "possessionPct",
      "totalShots",
      "shotsOnTarget",
      "wonCorners",
      "foulsCommitted",
      "offsides",
      "yellowCards",
      "redCards",
      "saves",
    ].filter((k) => hMap.has(k) && aMap.has(k));

    if (keys.length === 0) {
      body.innerHTML = `<p style="text-align:center;color:var(--text-muted);padding:28px 0">لا توجد إحصائيات تفصيلية متاحة حالياً.</p>`;
      return;
    }

    body.innerHTML = `
      <div class="stats-list">
        ${keys
          .map((k) => {
            const hvRaw = hMap.get(k);
            const avRaw = aMap.get(k);
            const hv = parseFloat(hvRaw) || 0;
            const av = parseFloat(avRaw) || 0;
            const sum = hv + av || 1;
            const hPct = Math.round((hv / sum) * 100);
            const aPct = 100 - hPct;
            const suffix = k === "possessionPct" || k === "passPct" ? "%" : "";

            return `
              <div class="stat-bar-row">
                <div class="stat-bar-labels">
                  <span class="stat-val-home">${escapeHtml(hvRaw)}${suffix}</span>
                  <span class="stat-val-name">${escapeHtml(window.STAT_LABELS_AR?.[k] || k)}</span>
                  <span class="stat-val-away">${escapeHtml(avRaw)}${suffix}</span>
                </div>
                <div class="stat-track">
                  <div class="stat-track-side stat-track-side--home">
                    <div class="stat-fill-home" style="width:${hPct}%"></div>
                  </div>
                  <div class="stat-track-side stat-track-side--away">
                    <div class="stat-fill-away" style="width:${aPct}%"></div>
                  </div>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  function renderLineupsTab(body, sd) {
    const rosters = Array.isArray(sd.rosters) ? sd.rosters : [];
    if (rosters.length < 2 || rosters.every((r) => !(r.roster || []).length)) {
      body.innerHTML = `<p style="text-align:center;color:var(--text-muted);padding:28px 0">التشكيلة الرسمية لم تُعلن بعد.</p>`;
      return;
    }

    body.innerHTML = `
      <div class="lineups-grid">
        ${rosters
          .map((r) => {
            const tName = translateTeam(r.team?.displayName || "");
            const logo = sanitizeLogoUrl(r.team?.logo || "");
            const starters = (r.roster || []).filter((p) => p.starter);
            const bench = (r.roster || []).filter((p) => !p.starter);

            const renderPlayers = (list) =>
              list
                .map((p) => {
                  const posKey = p.position?.abbreviation || p.position?.name || "";
                  const posAr = window.POSITION_AR?.[posKey] || posKey;
                  return `
                    <div class="player-row">
                      <span class="player-num">${escapeHtml(p.jersey ?? "-")}</span>
                      <span class="player-name">${escapeHtml(p.athlete?.displayName || p.athlete?.shortName || "")}</span>
                      <span class="player-pos">${escapeHtml(posAr)}</span>
                    </div>
                  `;
                })
                .join("");

            return `
              <div class="lineup-card">
                <div class="lineup-head">
                  <div class="lineup-team-title">
                    ${renderLogoImg(logo, r.team?.displayName || tName, "", false)}
                    <span>${escapeHtml(tName)}</span>
                  </div>
                  ${r.formation ? `<span class="formation-badge">${escapeHtml(r.formation)}</span>` : ""}
                </div>
                <div class="lineup-subhead">التشكيلة الأساسية</div>
                ${renderPlayers(starters)}
                ${bench.length ? `<div class="lineup-subhead">البدلاء</div>${renderPlayers(bench)}` : ""}
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  function updateModalFavButton(matchId) {
    const btn = document.getElementById("modalFavBtn");
    const active = state.favorites.has(matchId);
    btn.classList.toggle("active", active);
    const svg = btn.querySelector("svg");
    if (svg) svg.style.fill = active ? "var(--amber)" : "none";
    btn.style.color = active ? "var(--amber)" : "";
  }

  function toggleFavorite(matchId) {
    if (state.favorites.has(matchId)) {
      state.favorites.delete(matchId);
    } else {
      state.favorites.add(matchId);
      showToast("تمت إضافة المباراة إلى المفضلة");
    }
    saveJSON(STORAGE_KEYS.favorites, [...state.favorites]);
    renderAllViews();
    if (state.activeModalMatchId === matchId) updateModalFavButton(matchId);
  }

  // ---------------- إدارة النوافذ ----------------
  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = true;
    if (id === "matchModal") {
      state.activeModalMatchId = null;
    }
    const anyOpen = [...document.querySelectorAll(".modal-backdrop")].some((m) => !m.hidden);
    if (!anyOpen) document.body.style.overflow = "";
  }

  // ---------------- مؤقّت التحديث التلقائي ----------------
  function resetCountdown() {
    state.countdown = state.settings.refreshSeconds > 0 ? state.settings.refreshSeconds : 0;
    updateCountdownLabel();
  }

  function updateCountdownLabel() {
    const el = document.getElementById("refreshCountdown");
    if (!el) return;
    if (state.settings.refreshSeconds <= 0) {
      el.textContent = "يدوي";
      return;
    }
    el.textContent = `${state.countdown}ث`;
  }

  function startAutoRefreshLoop() {
    if (state.timerId) clearInterval(state.timerId);
    resetCountdown();
    state.timerId = setInterval(() => {
      if (document.hidden || state.settings.refreshSeconds <= 0 || state.isFetching) return;
      state.countdown -= 1;
      if (state.countdown <= 0) {
        fetchMatches({ silent: true });
      } else {
        updateCountdownLabel();
      }
    }, 1000);
  }

  function updateStatusTabUI() {
    document.querySelectorAll(".status-tab").forEach((t) => {
      const active = t.dataset.filter === state.statusFilter;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", String(active));
    });
  }

  // ---------------- ربط الأحداث ----------------
  function bindEvents() {
    // شريط التاريخ
    document.getElementById("dateStrip").addEventListener("click", (e) => {
      const btn = e.target.closest(".date-btn");
      if (!btn || !btn.dataset.date) return;
      state.selectedDate = btn.dataset.date;
      state.leagueFilter = "all";
      renderDateStrip();
      updateHeaderMeta();
      fetchMatches();
    });

    document.getElementById("datePickerInput").addEventListener("change", (e) => {
      if (!e.target.value) return;
      state.selectedDate = e.target.value;
      state.leagueFilter = "all";
      renderDateStrip();
      updateHeaderMeta();
      fetchMatches();
    });

    // تبويبات الحالة
    document.getElementById("statusTabs").addEventListener("click", (e) => {
      const tab = e.target.closest(".status-tab");
      if (!tab) return;
      state.statusFilter = tab.dataset.filter;
      updateStatusTabUI();
      renderMatches();
    });

    // مرشحات البطولات
    document.getElementById("leaguePills").addEventListener("click", (e) => {
      const pill = e.target.closest(".league-pill");
      if (!pill) return;
      state.leagueFilter = pill.dataset.league;
      renderLeaguePills();
      renderMatches();
    });

    // البحث
    const searchInput = document.getElementById("searchInput");
    const searchClear = document.getElementById("searchClear");
    searchInput.addEventListener("input", () => {
      state.searchQuery = searchInput.value;
      searchClear.hidden = !state.searchQuery;
      renderMatches();
    });
    searchClear.addEventListener("click", () => {
      state.searchQuery = "";
      searchInput.value = "";
      searchClear.hidden = true;
      renderMatches();
      searchInput.focus();
    });

    // التحديث اليدوي
    document.getElementById("refreshBtn").addEventListener("click", () => {
      fetchMatches({ silent: state.matches.length > 0 });
    });

    // تبديل السمة
    document.getElementById("themeToggleBtn").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "dark";
      const next = current === "dark" ? "light" : "dark";
      localStorage.setItem(STORAGE_KEYS.theme, next);
      applyBrandingAndTheme();
      renderAllViews();
      renderStandingsTabs();
    });

    // النقرات على قائمة المباريات والمفضلة والبطاقة البارزة والفرق
    document.addEventListener("click", (e) => {
      const teamTrigger = e.target.closest("[data-team-open]");
      if (teamTrigger) {
        e.stopPropagation();
        openTeamModal({
          teamId: teamTrigger.dataset.teamId || "",
          slug: teamTrigger.dataset.teamSlug || state.activeStandingsSlug,
          teamEn: teamTrigger.dataset.teamEn || "",
          teamLogo: teamTrigger.dataset.teamLogo || "",
        });
        return;
      }

      const favBtn = e.target.closest("[data-fav-id]");
      if (favBtn) {
        e.stopPropagation();
        toggleFavorite(favBtn.dataset.favId);
        return;
      }

      const openLgStandings = e.target.closest("[data-open-league-standings]");
      if (openLgStandings) {
        e.stopPropagation();
        openModal("standingsModal");
        loadStandings(openLgStandings.dataset.openLeagueStandings, "table");
        return;
      }

      const stTab = e.target.closest("[data-standings-slug]");
      if (stTab) {
        loadStandings(stTab.dataset.standingsSlug);
        return;
      }

      const lvTab = e.target.closest(".league-view-tab");
      if (lvTab) {
        state.activeLeagueView = lvTab.dataset.lview || "table";
        updateLeagueViewTabsUI();
        const cached = state.standingsCache.get(state.activeStandingsSlug);
        if (cached && cached.data) {
          renderFullLeagueModalContent(state.activeStandingsSlug, cached.data);
        } else {
          loadStandings(state.activeStandingsSlug, state.activeLeagueView);
        }
        return;
      }

      const switchTtab = e.target.closest("[data-switch-ttab]");
      if (switchTtab) {
        state.activeTeamTab = switchTtab.dataset.switchTtab || "overview";
        updateTeamTabsUI();
        renderTeamModalTab();
        return;
      }

      const teamTab = e.target.closest(".team-tab");
      if (teamTab) {
        state.activeTeamTab = teamTab.dataset.ttab || "overview";
        updateTeamTabsUI();
        renderTeamModalTab();
        return;
      }

      const matchTrigger = e.target.closest("[data-match-id]");
      if (matchTrigger && !e.target.closest(".modal")) {
        openMatchModal(matchTrigger.dataset.matchId);
        return;
      }

      const closeBtn = e.target.closest("[data-close-modal]");
      if (closeBtn) {
        closeModal(closeBtn.dataset.closeModal);
        return;
      }

      if (e.target.classList.contains("modal-backdrop")) {
        closeModal(e.target.id);
      }
    });

    // لوحة المفاتيح (Esc لإغلاق النوافذ، Enter لفتح مباراة)
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        ["teamModal", "matchModal", "standingsModal", "settingsModal"].forEach((id) => {
          if (!document.getElementById(id).hidden) closeModal(id);
        });
      } else if (e.key === "Enter" && e.target.matches?.("[data-match-id]")) {
        openMatchModal(e.target.dataset.matchId);
      }
    });

    // تبويبات نافذة تفاصيل المباراة
    document.querySelectorAll(".modal-tab:not(.league-view-tab)").forEach((tab) => {
      tab.addEventListener("click", () => {
        state.activeModalTab = tab.dataset.mtab;
        document.querySelectorAll(".modal-tab:not(.league-view-tab)").forEach((t) => {
          const active = t === tab;
          t.classList.toggle("active", active);
          t.setAttribute("aria-selected", String(active));
        });
        renderActiveModalTab();
      });
    });

    document.getElementById("modalFavBtn").addEventListener("click", () => {
      if (state.activeModalMatchId) toggleFavorite(state.activeModalMatchId);
    });

    // فتح نافذة الترتيب والإحصائيات والهدافين
    document.getElementById("openStandingsBtn")?.addEventListener("click", () => {
      openModal("standingsModal");
      loadStandings(state.activeStandingsSlug, "table");
    });
    document.getElementById("expandStandingsBtn")?.addEventListener("click", () => {
      openModal("standingsModal");
      loadStandings(state.activeStandingsSlug, "table");
    });
    document.getElementById("openStatsBtn")?.addEventListener("click", () => {
      openModal("standingsModal");
      loadStandings(state.activeStandingsSlug, "scorers");
    });
    document.getElementById("openQuickStatsBtn")?.addEventListener("click", () => {
      openModal("standingsModal");
      loadStandings(state.activeStandingsSlug, "stats");
    });

    // مسح المفضلة
    document.getElementById("clearFavsBtn")?.addEventListener("click", () => {
      state.favorites.clear();
      saveJSON(STORAGE_KEYS.favorites, []);
      renderAllViews();
      showToast("تم مسح جميع المباريات المحفوظة");
    });

    // نافذة الإعدادات
    const tzSelect = document.getElementById("settingTimezone");
    tzSelect.innerHTML = (window.TIMEZONE_OPTIONS || [])
      .map((t) => `<option value="${escapeHtml(t.value)}">${escapeHtml(t.label)}</option>`)
      .join("");

    document.getElementById("openSettingsBtn").addEventListener("click", () => {
      document.getElementById("settingSiteName").value = state.settings.siteName;
      document.getElementById("settingSiteSubtitle").value = state.settings.siteSubtitle;
      tzSelect.value = state.settings.timezone;
      document.getElementById("settingRefresh").value = String(state.settings.refreshSeconds);
      document.getElementById("settingShowOriginal").checked = state.settings.showOriginalNames;
      document.getElementById("settingNotifications").checked = state.settings.notifications;
      openModal("settingsModal");
    });

    document.getElementById("settingsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const wantNotif = document.getElementById("settingNotifications").checked;
      if (wantNotif && "Notification" in window && Notification.permission === "default") {
        await Notification.requestPermission();
      }

      state.settings = {
        siteName: document.getElementById("settingSiteName").value.trim() || cfg.siteName || "جدول المباريات",
        siteSubtitle: document.getElementById("settingSiteSubtitle").value.trim() || cfg.siteSubtitle || "",
        timezone: tzSelect.value,
        refreshSeconds: Number(document.getElementById("settingRefresh").value),
        showOriginalNames: document.getElementById("settingShowOriginal").checked,
        notifications: wantNotif,
      };
      saveJSON(STORAGE_KEYS.settings, state.settings);
      applyBrandingAndTheme();
      renderAllViews();
      startAutoRefreshLoop();
      closeModal("settingsModal");
      showToast("تم حفظ الإعدادات بنجاح");
    });

    document.getElementById("resetSettingsBtn").addEventListener("click", () => {
      localStorage.removeItem(STORAGE_KEYS.settings);
      state.settings = loadSettings();
      applyBrandingAndTheme();
      renderAllViews();
      startAutoRefreshLoop();
      closeModal("settingsModal");
      showToast("تمت استعادة الإعدادات الافتراضية");
    });

    // العودة للرئيسية عند النقر على الشعار
    document.getElementById("brandHome").addEventListener("click", (e) => {
      e.preventDefault();
      state.selectedDate = getTodayDateStr();
      state.statusFilter = "all";
      state.leagueFilter = "all";
      state.selectedSourceSlug = "all";
      const glSel = document.getElementById("globalLeagueSelect");
      if (glSel) glSel.value = "all";
      renderDateStrip();
      updateStatusTabUI();
      fetchMatches();
    });

    // اختيار أي دوري أو بطولة منتخبات مباشرة لجلب جدولها
    const glSel = document.getElementById("globalLeagueSelect");
    if (glSel) {
      glSel.addEventListener("change", () => {
        state.selectedSourceSlug = glSel.value || "all";
        state.leagueFilter = "all";
        fetchMatches();
      });
    }

    // تحديث فوري عند العودة لتبويب المتصفح
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.settings.refreshSeconds > 0) {
        fetchMatches({ silent: true });
      }
    });
  }

  function populateGlobalLeagueSelect() {
    const sel = document.getElementById("globalLeagueSelect");
    if (!sel) return;
    const clubSlugs = Array.isArray(cfg.standingsLeagues) ? cfg.standingsLeagues : [];
    const natSlugs = Array.isArray(cfg.nationalLeagues) ? cfg.nationalLeagues : [];

    const mkOpts = (list) =>
      list
        .map((slug) => {
          const lg = window.LEAGUE_BY_SLUG?.[slug];
          const label = lg ? `${lg.nameAr}${lg.countryAr ? ` (${lg.countryAr})` : ""}` : slug;
          return `<option value="${escapeHtml(slug)}">${escapeHtml(label)}</option>`;
        })
        .join("");

    sel.innerHTML = `
      <option value="all">جميع مباريات اليوم (تلقائي)</option>
      <optgroup label="الدوريات والأندية العالمية (${clubSlugs.length})">
        ${mkOpts(clubSlugs)}
      </optgroup>
      <optgroup label="المنتخبات والبطولات الدولية (${natSlugs.length})">
        ${mkOpts(natSlugs)}
      </optgroup>
    `;
  }

  // ---------------- التهيئة ----------------
  function init() {
    applyBrandingAndTheme();
    populateGlobalLeagueSelect();
    renderDateStrip();
    bindEvents();
    fetchMatches();
    loadStandings(state.activeStandingsSlug);
    startAutoRefreshLoop();
    prefetchInBackground();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
