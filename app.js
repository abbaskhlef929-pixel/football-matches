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
    theme: "ms_theme_v1",
  };

  // ---------------- الحالة العامة ----------------
  const cfg = window.SITE_CONFIG || {};
  const state = {
    selectedDate: getTodayDateStr(),
    statusFilter: "all", // all | live | pre | post | fav
    leagueFilter: "all",
    searchQuery: "",
    matches: [],
    prevScores: new Map(),
    flashedIds: new Set(),
    leagueCache: loadJSON(STORAGE_KEYS.leagueCache, {}),
    favorites: new Set(loadJSON(STORAGE_KEYS.favorites, [])),
    standingsCache: new Map(), // slug -> { fetchedAt, data }
    activeStandingsSlug: (cfg.standingsLeagues && cfg.standingsLeagues[0]) || "eng.1",
    activeModalMatchId: null,
    activeModalTab: "events",
    lastMatchSummary: null,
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
    return url;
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

  function renderLogoImg(url, alt, className, isLeague = false) {
    const baseUrl = sanitizeLogoUrl(url);
    const themedUrl = getThemedLogoUrl(url, isLeague);
    const fallback = makeFallbackSvg(alt, isLeague);
    const src = themedUrl || fallback;
    const altFallback = themedUrl !== baseUrl && baseUrl ? baseUrl : fallback;
    return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" class="${className}" loading="lazy" decoding="async" data-base-src="${escapeHtml(baseUrl)}" data-fallback="${escapeHtml(fallback)}" onerror="if(this.dataset.altTried!=='1'&&this.dataset.altSrc){this.dataset.altTried='1';this.src=this.dataset.altSrc;}else{this.onerror=null;this.src=this.dataset.fallback;}" data-alt-src="${escapeHtml(altFallback)}" />`;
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

  // ---------------- جلب بيانات المباريات الحية ----------------
  async function fetchMatches({ silent = false } = {}) {
    if (state.isFetching) return;
    state.isFetching = true;

    const refreshBtn = document.getElementById("refreshBtn");
    refreshBtn.classList.add("is-loading");

    if (!silent) {
      renderSkeleton();
    }

    try {
      const apiDate = toApiDate(state.selectedDate);
      const url = `${API_BASE}/all/scoreboard?dates=${apiDate}`;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const rawEvents = Array.isArray(data.events) ? data.events : [];
      const parsed = rawEvents.map(normalizeEvent).filter(Boolean);

      // كشف تغير النتائج لإبراز الأهداف الجديدة
      if (silent && state.prevScores.size > 0) {
        parsed.forEach((m) => {
          const prev = state.prevScores.get(m.id);
          if (
            prev &&
            m.state !== "pre" &&
            (prev.home !== m.home.score || prev.away !== m.away.score)
          ) {
            state.flashedIds.add(m.id);
            notifyGoalIfNeeded(m, prev);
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
      if (!silent || state.matches.length === 0) {
        renderErrorState();
      }
      document.getElementById("lastUpdatedLabel").textContent = "تعذّر التحديث حالياً";
      console.error("Match feed error:", err);
    } finally {
      state.isFetching = false;
      refreshBtn.classList.remove("is-loading");
      resetCountdown();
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

    document.getElementById("statTotal").textContent = String(total);
    document.getElementById("statLive").textContent = String(live);
    document.getElementById("statLiveChip").style.display = live > 0 ? "inline-flex" : "none";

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
        <div class="team-side team-side--home ${homeDim ? "team-row-dim" : ""}">
          <div class="team-names">
            <span class="team-name">${escapeHtml(m.home.nameAr)}</span>
            ${showEn && m.home.nameEn !== m.home.nameAr ? `<span class="team-en">${escapeHtml(m.home.nameEn)}</span>` : ""}
          </div>
          ${renderLogoImg(m.home.logo, m.home.nameEn || m.home.nameAr, "team-logo", false)}
        </div>

        <div class="match-center">${centerHtml}</div>

        <div class="team-side team-side--away ${awayDim ? "team-row-dim" : ""}">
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

  async function loadStandings(slug) {
    state.activeStandingsSlug = slug;
    renderStandingsTabs();

    const cached = state.standingsCache.get(slug);
    if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
      renderStandingsTables(cached.data);
      return;
    }

    document.getElementById("miniStandingsBody").innerHTML = `<div class="mini-skeleton"></div>`;
    document.getElementById("fullStandingsBody").innerHTML = `<div class="mini-skeleton"></div>`;

    try {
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
      if (state.activeStandingsSlug === slug) {
        renderStandingsTables(rows);
      }
    } catch {
      const errHtml = `<p style="text-align:center;color:var(--text-muted);font-size:0.82rem;padding:24px 0">تعذّر تحميل جدول الترتيب حالياً.</p>`;
      document.getElementById("miniStandingsBody").innerHTML = errHtml;
      document.getElementById("fullStandingsBody").innerHTML = errHtml;
    }
  }

  function renderStandingsTables(rows) {
    const miniBody = document.getElementById("miniStandingsBody");
    const fullBody = document.getElementById("fullStandingsBody");

    if (!rows || rows.length === 0) {
      const empty = `<p style="text-align:center;color:var(--text-muted);font-size:0.82rem;padding:18px 0">لا تتوفر بيانات ترتيب حالياً.</p>`;
      miniBody.innerHTML = empty;
      fullBody.innerHTML = empty;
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
            <tr>
              <td>
                <span class="standings-rank" style="${r.noteColor ? `background:${escapeHtml(r.noteColor)}26;color:${escapeHtml(r.noteColor)}` : ""}">
                  ${r.rank}
                </span>
              </td>
              <td class="col-team">
                <div class="standings-team-cell">
                  ${renderLogoImg(r.logo, r.teamEn, "", false)}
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
              <th class="col-team">الفريق</th>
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
              <tr>
                <td>
                  <span class="standings-rank" style="${r.noteColor ? `background:${escapeHtml(r.noteColor)}28;color:${escapeHtml(r.noteColor)}` : ""}">
                    ${r.rank}
                  </span>
                </td>
                <td class="col-team">
                  <div class="standings-team-cell">
                    ${renderLogoImg(r.logo, r.teamEn, "", false)}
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
        <div class="hero-team">
          ${renderLogoImg(m.home.logo, m.home.nameEn || m.home.nameAr, "", false)}
          <span class="hero-team-name">${escapeHtml(m.home.nameAr)}</span>
          ${m.home.nameEn !== m.home.nameAr ? `<span class="hero-team-en">${escapeHtml(m.home.nameEn)}</span>` : ""}
        </div>
        <div class="hero-score-box">${scoreHtml}</div>
        <div class="hero-team">
          ${renderLogoImg(m.away.logo, m.away.nameEn || m.away.nameAr, "", false)}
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
              ? "⚽"
              : isRed
              ? `<span class="tl-card-red"></span>`
              : isYellow
              ? `<span class="tl-card-yellow"></span>`
              : isSub
              ? "⇄"
              : "•";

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

    // النقرات على قائمة المباريات والمفضلة والبطاقة البارزة
    document.addEventListener("click", (e) => {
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
        loadStandings(openLgStandings.dataset.openLeagueStandings);
        return;
      }

      const stTab = e.target.closest("[data-standings-slug]");
      if (stTab) {
        loadStandings(stTab.dataset.standingsSlug);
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
        ["matchModal", "standingsModal", "settingsModal"].forEach((id) => {
          if (!document.getElementById(id).hidden) closeModal(id);
        });
      } else if (e.key === "Enter" && e.target.matches?.("[data-match-id]")) {
        openMatchModal(e.target.dataset.matchId);
      }
    });

    // تبويبات نافذة تفاصيل المباراة
    document.querySelectorAll(".modal-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        state.activeModalTab = tab.dataset.mtab;
        document.querySelectorAll(".modal-tab").forEach((t) => {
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

    // فتح نافذة الترتيب
    document.getElementById("openStandingsBtn").addEventListener("click", () => {
      openModal("standingsModal");
      loadStandings(state.activeStandingsSlug);
    });
    document.getElementById("expandStandingsBtn").addEventListener("click", () => {
      openModal("standingsModal");
      loadStandings(state.activeStandingsSlug);
    });

    // مسح المفضلة
    document.getElementById("clearFavsBtn").addEventListener("click", () => {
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
      renderDateStrip();
      updateStatusTabUI();
      fetchMatches();
    });

    // تحديث فوري عند العودة لتبويب المتصفح
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.settings.refreshSeconds > 0) {
        fetchMatches({ silent: true });
      }
    });
  }

  // ---------------- التهيئة ----------------
  function init() {
    applyBrandingAndTheme();
    renderDateStrip();
    bindEvents();
    fetchMatches();
    loadStandings(state.activeStandingsSlug);
    startAutoRefreshLoop();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
