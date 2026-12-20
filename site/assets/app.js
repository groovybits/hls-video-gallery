(function () {
  "use strict";

  var app = document.getElementById("app");
  var headerStatus = document.getElementById("header-status");
  var updatedNode = document.getElementById("catalog-updated");
  var catalog = null;
  var contentIndex = { items: {}, analyzed_count: 0, pending_count: 0 };
  var qualityIndex = { items: {}, analyzed_count: 0, pending_count: 0 };
  var activeHls = null;
  var activeLiveHls = null;
  var activeLiveSession = "";
  var activeLiveSource = "";
  var liveSoundRequested = false;
  var liveSoundSession = "";
  var liveStatus = null;
  var livePanel = null;
  var liveTimer = null;
  var liveStatusRequestId = 0;
  var mediaAccessCache = {};
  var shareLinkCache = {};
  var encodeProgress = null;
  var categoryProgress = null;
  var qualityProgress = null;
  var qualityTelemetryStale = false;
  var telemetryTimer = null;
  var categoryTimer = null;
  var qualityTimer = null;
  var catalogTimer = null;
  var contentIndexTimer = null;
  var qualityIndexTimer = null;
  var qualityProgressRequestId = 0;
  var qualityIndexRequestId = 0;
  var CONFIG = window.HLS_GALLERY_CONFIG || {};
  var SITE = CONFIG.site || {};
  var BRAND = CONFIG.brand || {};
  var FEATURES = CONFIG.features || {};
  var GALLERY = CONFIG.gallery || {};
  var LIVE = CONFIG.live || CONFIG.live_stream || {};
  if (FEATURES.live_stream && typeof FEATURES.live_stream === "object") {
    LIVE = Object.assign({}, LIVE, FEATURES.live_stream);
  }
  var LIVE_ENABLED = FEATURES.live_stream === true || LIVE.enabled === true;
  var LIVE_POLL_MS = Math.max(2000, Math.min(60000, Number(LIVE.status_poll_seconds || LIVE.poll_seconds) * 1000 || 5000));
  var LIVE_STALE_MS = Math.max(5000, Math.min(300000, Number(LIVE.stale_after_seconds) * 1000 || 20000));
  var QUALITY_EXPLORER = window.HlsQualityExplorer || null;
  var PAGE_SIZE = Math.max(1, Number(GALLERY.page_size) || 10);
  var CONTENT_TAGS = Array.isArray(CONFIG.content_tags) ? CONFIG.content_tags : [
    { key: "uncategorized", label: "Uncategorized", group: "Other", filename_patterns: [] }
  ];
  function escapePattern(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  var ACTIVITY_RULES = CONTENT_TAGS.filter(function (tag) {
    return tag.key !== "uncategorized" && Array.isArray(tag.filename_patterns) && tag.filename_patterns.length;
  }).map(function (tag) {
    return {
      key: tag.key,
      label: tag.label,
      pattern: new RegExp(tag.filename_patterns.map(escapePattern).join("|"), "i")
    };
  });
  var libraryState = { query: "", sort: "newest", tags: [], tagMode: "all", tagSource: "all", length: "all", page: 1 };
  var shuffleState = { active: false, order: [], position: 0, signature: "" };
  var tagDrawerOpen = false;
  var monitorUiState = {
    queueOpen: false,
    queueScrollTop: 0,
    commandOpen: false,
    commandScrollTop: 0,
    copiedUntil: 0
  };
  var categoryUiState = { queueOpen: false, queueScrollTop: 0 };
  var qualityUiState = {
    queueOpen: false,
    queueScrollTop: 0,
    commandOpen: false,
    commandScrollTop: 0,
    detailsOpen: false,
    copiedUntil: 0
  };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function append(parent) {
    for (var i = 1; i < arguments.length; i += 1) {
      if (arguments[i]) parent.appendChild(arguments[i]);
    }
    return parent;
  }

  function brandText(key, fallback) {
    var value = BRAND[key];
    return typeof value === "string" && value.trim() ? value.trim() : fallback;
  }

  function videoNoun(count) {
    return Number(count) === 1
      ? brandText("video_singular", "video")
      : brandText("video_plural", "videos");
  }

  function copyText(value) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(value);
    }
    return new Promise(function (resolve, reject) {
      var field = document.createElement("textarea");
      field.value = value;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      try {
        if (!document.execCommand("copy")) throw new Error("Copy command was rejected");
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        field.remove();
      }
    });
  }

  function formatDuration(value) {
    var seconds = Math.max(0, Math.round(Number(value) || 0));
    var hours = Math.floor(seconds / 3600);
    var minutes = Math.floor((seconds % 3600) / 60);
    var remainder = seconds % 60;
    if (hours) return hours + ":" + String(minutes).padStart(2, "0") + ":" + String(remainder).padStart(2, "0");
    return minutes + ":" + String(remainder).padStart(2, "0");
  }

  function formatNumber(value, decimals) {
    var amount = Number(value);
    if (!Number.isFinite(amount)) amount = 0;
    return amount.toFixed(decimals === undefined ? 1 : decimals);
  }

  function formatPercent(value) {
    return formatNumber(Math.min(100, Math.max(0, Number(value) || 0)), 1) + "%";
  }

  function formatLongDuration(value) {
    var seconds = Math.max(0, Math.round(Number(value) || 0));
    if (!seconds) return "Calculating…";
    var days = Math.floor(seconds / 86400);
    var hours = Math.floor((seconds % 86400) / 3600);
    var minutes = Math.floor((seconds % 3600) / 60);
    var parts = [];
    if (days) parts.push(days + "d");
    if (hours || days) parts.push(hours + "h");
    parts.push(minutes + "m");
    return parts.join(" ");
  }

  function formatFinishTime(value) {
    if (!value) return "Calculating…";
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Calculating…";
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    }).format(date);
  }

  function formatBytes(value) {
    var bytes = Number(value) || 0;
    if (!bytes) return "0 B";
    var units = ["B", "KB", "MB", "GB", "TB"];
    var index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    var amount = bytes / Math.pow(1024, index);
    return amount.toFixed(amount >= 10 || index === 0 ? 0 : 1) + " " + units[index];
  }

  function formatBitrate(value) {
    var bits = Number(value) || 0;
    if (!bits) return "Unknown";
    if (bits >= 1000000) return (bits / 1000000).toFixed(bits >= 10000000 ? 0 : 1) + " Mb/s";
    return Math.round(bits / 1000) + " kb/s";
  }

  function formatDate(value, includeTime) {
    if (!value) return "Unknown";
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Unknown";
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: includeTime ? "numeric" : undefined,
      minute: includeTime ? "2-digit" : undefined
    }).format(date);
  }

  function titleCaseCodec(value) {
    if (!value) return "Unknown";
    var known = { h264: "H.264", hevc: "H.265 / HEVC", vp9: "VP9", av1: "AV1", aac: "AAC", mp3: "MP3", opus: "Opus", prores: "ProRes" };
    return known[String(value).toLowerCase()] || String(value).toUpperCase();
  }

  function prettyVideoTitle(value) {
    var text = String(value || "Untitled video").split(/[\\/]/).pop().replace(/\.[a-z0-9]{2,5}$/i, "");
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    function readableDate(year, month, day) {
      var monthIndex = Number(month) - 1;
      var dayNumber = Number(day);
      if (monthIndex < 0 || monthIndex > 11 || dayNumber < 1 || dayNumber > 31) return null;
      return months[monthIndex] + " " + dayNumber + ", " + year;
    }
    text = text.replace(/\b(20\d{2})[_-]?(\d{2})[_-]?(\d{2})\b/g, function (match, year, month, day) {
      return readableDate(year, month, day) || match;
    });
    text = text.replace(/\b(\d{1,2})[_-](\d{1,2})[_-](20\d{2})\b/g, function (match, month, day, year) {
      return readableDate(year, month, day) || match;
    });
    text = text
      .replace(/[_-]+/g, " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/\s+/g, " ")
      .trim();

    var special = GALLERY.title_words || { "4k": "4K", "8k": "8K", hls: "HLS", hdr: "HDR", pov: "POV", hd: "HD", uhd: "UHD" };
    var minor = { a: true, an: true, and: true, at: true, for: true, in: true, of: true, on: true, the: true, to: true, with: true };
    return text.split(" ").map(function (word, index) {
      if (/^[A-Z][a-z]{2} \d{1,2},$/.test(word)) return word;
      var lower = word.toLocaleLowerCase();
      if (special[lower]) return special[lower];
      if (index && minor[lower]) return lower;
      if (/^\d/.test(word)) return word;
      return lower.charAt(0).toLocaleUpperCase() + lower.slice(1);
    }).join(" ");
  }

  function resolution(item) {
    var stream = item.video_streams && item.video_streams[0];
    return stream && stream.width && stream.height ? stream.width + "×" + stream.height : "Unknown";
  }

  function filenameWords(item) {
    return (String(item.title || "") + " " + String(item.source_relative || ""))
      .replace(/[_./\\-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function visualRecordFor(item) {
    var record = (contentIndex.items || {})[item.id];
    if (!record || record.cache_key !== item.cache_key || !Array.isArray(record.tags)) return null;
    return record;
  }

  function qualityRecordFor(item) {
    var record = (qualityIndex.items || {})[item.id];
    if (!record || record.cache_key !== item.cache_key) return null;
    return record;
  }

  function filenameActivitiesFor(item) {
    var words = filenameWords(item);
    return ACTIVITY_RULES.filter(function (rule) { return rule.pattern.test(words); }).map(function (rule) {
      return { key: rule.key, label: rule.label, group: "Activity", source: "filename" };
    });
  }

  function analyzedActivitiesFor(item) {
    var record = visualRecordFor(item);
    return (record ? record.tags : []).filter(function (tag) {
      return tag && tag.key;
    }).map(function (tag) {
      var normalized = Object.assign({}, tag);
      normalized.source = normalized.source || "visual";
      return normalized;
    });
  }

  function activitiesFor(item) {
    var activities = analyzedActivitiesFor(item);
    var keys = activities.map(function (tag) { return tag.key; });
    filenameActivitiesFor(item).forEach(function (tag) {
      if (keys.indexOf(tag.key) !== -1) return;
      activities.push(tag);
      keys.push(tag.key);
    });
    return activities.length ? activities : [{ key: "uncategorized", label: "Uncategorized", group: "Other", source: "none" }];
  }

  function activitiesForSource(item, source) {
    if (source === "visual") return analyzedActivitiesFor(item);
    if (source === "filename") return filenameActivitiesFor(item);
    return activitiesFor(item);
  }

  function confidenceText(tag) {
    var confidence = Number(tag && tag.confidence);
    return Number.isFinite(confidence) ? Math.round(confidence * 100) + "%" : "";
  }

  function analysisSourceLabel(tag) {
    if (tag.source === "manual") return "Manually curated";
    if (tag.source === "derived") return "Analysis inferred";
    return "Visually detected";
  }

  function durationClass(item) {
    var seconds = Number(item.duration_seconds) || 0;
    if (seconds < 300) return { key: "short", label: "Short", description: "under 5 min" };
    if (seconds < 1200) return { key: "medium", label: "Medium", description: "5–20 min" };
    return { key: "long", label: "Long", description: "20+ min" };
  }

  function loadLibraryStateFromUrl() {
    var params = new URLSearchParams(window.location.search);
    var validSorts = ["newest", "oldest", "uploaded-newest", "uploaded-oldest", "name", "activity", "shortest", "longest", "size"];
    var tagKeys = CONTENT_TAGS.map(function (tag) { return tag.key; });
    var sort = params.get("sort") || "newest";
    if (sort === "duration") sort = "longest";
    libraryState.query = params.get("q") || "";
    libraryState.sort = validSorts.indexOf(sort) === -1 ? "newest" : sort;
    libraryState.tags = (params.get("tags") || "").split(",").filter(function (key, index, values) {
      return tagKeys.indexOf(key) !== -1 && values.indexOf(key) === index;
    });
    var legacyActivity = params.get("activity");
    if (!libraryState.tags.length && tagKeys.indexOf(legacyActivity) !== -1) libraryState.tags = [legacyActivity];
    libraryState.tagMode = params.get("tagmode") === "any" ? "any" : "all";
    libraryState.tagSource = ["visual", "filename"].indexOf(params.get("tagsource")) !== -1 ? params.get("tagsource") : "all";
    libraryState.length = ["all", "short", "medium", "long"].indexOf(params.get("length")) === -1 ? "all" : params.get("length");
    libraryState.page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
  }

  function syncLibraryUrl() {
    var url = new URL(window.location.href);
    function setOptional(name, value, defaultValue) {
      if (value && value !== defaultValue) url.searchParams.set(name, value);
      else url.searchParams.delete(name);
    }
    setOptional("q", libraryState.query.trim(), "");
    setOptional("sort", libraryState.sort, "newest");
    setOptional("tags", libraryState.tags.join(","), "");
    setOptional("tagmode", libraryState.tagMode, "all");
    setOptional("tagsource", libraryState.tagSource, "all");
    url.searchParams.delete("activity");
    setOptional("length", libraryState.length, "all");
    setOptional("page", String(libraryState.page), "1");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
  }

  function shuffleRequested() {
    return new URLSearchParams(window.location.search).get("shuffle") === "1";
  }

  function resetShuffleState() {
    shuffleState.active = false;
    shuffleState.order = [];
    shuffleState.position = 0;
    shuffleState.signature = "";
  }

  function routeHref(videoId, shuffleMode) {
    var url = new URL(window.location.href);
    if (videoId) url.searchParams.set("video", videoId);
    else url.searchParams.delete("video");
    if (shuffleMode === true) url.searchParams.set("shuffle", "1");
    if (shuffleMode === false) url.searchParams.delete("shuffle");
    return url.pathname + url.search + url.hash;
  }

  function currentVideoId() {
    return new URLSearchParams(window.location.search).get("video");
  }

  function mediaAssetSuffix(item, catalogUrl) {
    var prefix = "cache/" + item.cache_key + "/";
    var value = String(catalogUrl || "");
    if (value.indexOf(prefix) !== 0) throw new Error("Unexpected media asset path");
    return value.slice(prefix.length);
  }

  function originMediaAccess(item) {
    var base = "cache/" + item.cache_key + "/";
    return {
      mode: "origin",
      cache_key: item.cache_key,
      base_url: base,
      hls_url: base + "hls/master.m3u8",
      expires_at: Math.floor(Date.now() / 1000) + 300
    };
  }

  function mediaAssetUrl(item, access, catalogUrl) {
    return access.base_url + mediaAssetSuffix(item, catalogUrl);
  }

  function loadMediaAccess(item) {
    var cached = mediaAccessCache[item.cache_key];
    var now = Math.floor(Date.now() / 1000);
    if (cached && cached.value && Number(cached.value.expires_at || 0) > now + 60) {
      return Promise.resolve(cached.value);
    }
    if (cached && cached.promise) return cached.promise;

    var endpoint = "media-access.php?id=" + encodeURIComponent(item.id) + "&version=" + encodeURIComponent(item.version);
    var promise = fetch(endpoint, { cache: "no-store", credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) throw new Error("Media access returned " + response.status);
        return response.json();
      })
      .then(function (access) {
        if (!access || access.cache_key !== item.cache_key || !access.base_url || !access.hls_url) {
          throw new Error("Media access response is invalid");
        }
        mediaAccessCache[item.cache_key] = { value: access };
        return access;
      })
      .catch(function () {
        var fallback = originMediaAccess(item);
        mediaAccessCache[item.cache_key] = { value: fallback };
        return fallback;
      });
    mediaAccessCache[item.cache_key] = { promise: promise };
    return promise;
  }

  function loadShareLink(item) {
    if (shareLinkCache[item.cache_key]) return Promise.resolve(shareLinkCache[item.cache_key]);
    var endpoint = "share-create.php?id=" + encodeURIComponent(item.id) + "&version=" + encodeURIComponent(item.version);
    return fetch(endpoint, { cache: "no-store", credentials: "same-origin" })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          if (!response.ok) throw new Error(data.error || "Share link could not be prepared");
          return data;
        });
      })
      .then(function (data) {
        var candidate;
        var expected;
        try {
          candidate = new URL(String(data && data.url || ""));
          expected = new URL(String(SITE.public_base_url || window.location.href));
        } catch (_error) {
          throw new Error("Share link response is invalid");
        }
        var expectedPrefix = expected.pathname.replace(/\/+$/, "") + "/watch/";
        if (
          !data ||
          candidate.protocol !== "https:" ||
          candidate.origin !== expected.origin ||
          candidate.pathname.indexOf(expectedPrefix) !== 0 ||
          !/^[A-Za-z0-9_-]{43}$/.test(candidate.pathname.slice(expectedPrefix.length))
        ) {
          throw new Error("Share link response is invalid");
        }
        shareLinkCache[item.cache_key] = data;
        return data;
      });
  }

  function buildShareButton(item, className, defaultLabel) {
    if (!FEATURES.share_links) return null;
    var button = el("button", className, defaultLabel);
    button.type = "button";
    button.title = "Copy a password-free link that opens only this video";
    button.setAttribute("aria-label", "Copy password-free share link for " + prettyVideoTitle(item.title || item.source_relative));
    button.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      button.textContent = "Preparing…";
      loadShareLink(item).then(function (share) {
        return copyText(share.url).then(function () {
          button.textContent = "Link copied ✓";
        }).catch(function () {
          window.prompt("Copy this password-free video link:", share.url);
          button.textContent = "Link ready ✓";
        });
      }).catch(function (error) {
        button.textContent = error && error.message ? error.message : "Try again shortly";
      }).finally(function () {
        window.setTimeout(function () {
          if (!button.isConnected) return;
          button.textContent = defaultLabel;
          button.disabled = false;
        }, 3200);
      });
    });
    return button;
  }

  function navigate(videoId, options) {
    options = options || {};
    var url = new URL(window.location.href);
    if (videoId) url.searchParams.set("video", videoId);
    else url.searchParams.delete("video");
    if (options.shuffle === true) url.searchParams.set("shuffle", "1");
    if (options.shuffle === false || !videoId) {
      url.searchParams.delete("shuffle");
      if (!videoId || options.shuffle === false) resetShuffleState();
    }
    window.history.pushState({}, "", url.pathname + url.search + url.hash);
    renderRoute();
    if (!videoId) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      if (FEATURES.encoder_status) loadEncodingProgress();
      if (FEATURES.content_analysis) loadCategoryProgress();
      if (FEATURES.quality_analysis !== false) loadQualityProgress();
    }
  }

  function destroyPlayer() {
    if (activeHls) {
      activeHls.destroy();
      activeHls = null;
    }
    destroyLivePlayer();
  }

  function liveTimestamp(value) {
    if (!value) return 0;
    var timestamp = new Date(value).getTime();
    return Number.isFinite(timestamp) ? timestamp : 0;
  }

  function liveElapsed(value) {
    var started = liveTimestamp(value);
    if (!started) return "";
    var seconds = Math.max(0, Math.round((Date.now() - started) / 1000));
    if (seconds < 60) return "Live for less than a minute";
    var hours = Math.floor(seconds / 3600);
    var minutes = Math.floor((seconds % 3600) / 60);
    if (hours) return "Live for " + hours + "h " + minutes + "m";
    return "Live for " + minutes + "m";
  }

  function normalizeLiveState(value) {
    var state = String(value || "offline").trim().toLocaleLowerCase();
    var aliases = {
      disabled: "offline",
      idle: "offline",
      stopped: "offline",
      unavailable: "error",
      connecting: "starting",
      preparing: "starting",
      publishing: "live",
      online: "live",
      stopping: "ending",
      finalizing: "ending",
      archiving: "archive",
      processing: "archive",
      failed: "error"
    };
    state = aliases[state] || state;
    return ["offline", "starting", "live", "ending", "error", "archive"].indexOf(state) === -1 ? "error" : state;
  }

  function normalizeLiveStatus(payload) {
    payload = payload && typeof payload === "object" ? payload : {};
    var archiveValue = payload.archive && typeof payload.archive === "object" ? payload.archive : {};
    var archiveState = String(
      archiveValue.state || archiveValue.status || payload.archive_state || ""
    ).trim().toLocaleLowerCase();
    var archiveSignal = Object.prototype.hasOwnProperty.call(archiveValue, "enabled")
      ? archiveValue.enabled
      : payload.archive_enabled;
    var archiveEnabled = LIVE.archive === true && archiveSignal === true;
    var state = normalizeLiveState(payload.state || payload.status);
    if (!archiveEnabled && state === "archive") state = "offline";
    if (payload.enabled === false && state !== "error") state = "offline";
    if (state === "live" && payload.online === false) state = "offline";
    if (
      archiveEnabled &&
      state === "offline" &&
      ["saving", "finalizing", "processing", "queued", "archiving"].indexOf(archiveState) !== -1
    ) {
      state = "archive";
    }
    var freshness = liveTimestamp(payload.last_segment_at || payload.updated_at || payload.generated_at);
    var stale = state === "live" && freshness && Date.now() - freshness > LIVE_STALE_MS;
    if (stale) state = "error";
    return {
      state: state,
      stale: Boolean(stale),
      session_id: String(payload.session_id || payload.stream_id || payload.session || ""),
      title: String(payload.title || LIVE.title || "Live now"),
      message: String(payload.message || payload.note || ""),
      updated_at: payload.updated_at || payload.generated_at || null,
      started_at: payload.started_at || payload.published_at || null,
      last_segment_at: payload.last_segment_at || null,
      poster_url: String(payload.poster_url || payload.preview_url || ""),
      hls_url: String(payload.hls_url || payload.playlist_url || ""),
      archive: {
        enabled: archiveEnabled,
        state: archiveState,
        video_id: String(archiveValue.video_id || payload.archive_video_id || ""),
        title: String(archiveValue.title || ""),
        error: String(archiveValue.error || payload.archive_error || "")
      }
    };
  }

  function liveIsOnAir(status) {
    return Boolean(status && status.state === "live" && !status.stale);
  }

  function liveRouteHref() {
    var url = new URL(window.location.href);
    url.searchParams.delete("video");
    url.searchParams.delete("shuffle");
    url.hash = "live-stream";
    return url.pathname + url.search + url.hash;
  }

  function syncLiveNowLinks() {
    var onAir = liveIsOnAir(liveStatus);
    document.querySelectorAll(".live-now-link").forEach(function (link) {
      link.hidden = !onAir;
      link.setAttribute("aria-hidden", onAir ? "false" : "true");
      link.href = liveRouteHref();
    });
  }

  function buildLiveNowLink() {
    var link = el("a", "live-now-link");
    link.href = liveRouteHref();
    link.hidden = !liveIsOnAir(liveStatus);
    link.setAttribute("aria-hidden", link.hidden ? "true" : "false");
    append(link, el("span", "live-now-dot"), el("strong", "", "Live now"));
    link.addEventListener("click", function (event) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigate(null, { shuffle: false });
      window.history.replaceState({}, "", liveRouteHref());
      window.setTimeout(function () {
        var target = document.getElementById("live-stream");
        if (!target) return;
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        target.focus({ preventScroll: true });
      }, 50);
    });
    return link;
  }

  function setLivePlayerMessage(message) {
    if (!livePanel) return;
    livePanel.playerMessage.textContent = message || "";
    livePanel.playerMessage.classList.toggle("visible", Boolean(message));
  }

  function destroyLivePlayer(preserveSound) {
    if (activeLiveHls) {
      activeLiveHls.destroy();
      activeLiveHls = null;
    }
    activeLiveSession = "";
    activeLiveSource = "";
    if (!preserveSound) {
      liveSoundRequested = false;
      liveSoundSession = "";
    }
    if (livePanel && livePanel.video) {
      livePanel.video.pause();
      livePanel.video.removeAttribute("src");
      livePanel.video.load();
      livePanel.soundButton.hidden = true;
    }
  }

  function startLivePlayback(video) {
    if (!livePanel || video !== livePanel.video) return;
    if (liveSoundRequested) {
      video.muted = false;
      video.defaultMuted = false;
      video.volume = 1;
      video.removeAttribute("muted");
    } else {
      video.muted = true;
      video.defaultMuted = true;
      video.volume = 0;
      video.setAttribute("muted", "");
    }
    livePanel.soundButton.textContent = "Tap for sound";
    livePanel.soundButton.hidden = liveSoundRequested;
    if (LIVE.autoplay === false && !liveSoundRequested) {
      livePanel.soundButton.textContent = "Tap to watch live";
      livePanel.statusText.textContent = "Ready · tap to watch live";
      return;
    }
    var playback = video.play();
    if (playback && typeof playback.catch === "function") {
      playback.catch(function () {
        if (!livePanel || video !== livePanel.video) return;
        livePanel.soundButton.textContent = "Tap to watch live";
        livePanel.soundButton.hidden = false;
        livePanel.statusText.textContent = "Ready · tap to watch live";
      });
    }
  }

  function attachLiveHlsPlayer(video, source, sessionId) {
    var preserveSound = liveSoundRequested && liveSoundSession === sessionId;
    destroyLivePlayer(preserveSound);
    if (!livePanel || video !== livePanel.video || !liveIsOnAir(liveStatus)) return;
    activeLiveSession = sessionId;
    activeLiveSource = source;
    var nativeHls = Boolean(video.canPlayType("application/vnd.apple.mpegurl"));
    var applePlatform = /Apple/i.test(navigator.vendor || "") || /iPhone|iPad|iPod/i.test(navigator.userAgent || "");

    if (nativeHls && applePlatform) {
      video.src = source;
      video.load();
      livePanel.statusText.textContent = "Joining the live stream…";
      startLivePlayback(video);
      return;
    }

    if (window.Hls && window.Hls.isSupported()) {
      var instance = new window.Hls({
        enableWorker: true,
        lowLatencyMode: true,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 7,
        maxLiveSyncPlaybackRate: 1.5,
        maxBufferLength: 12,
        backBufferLength: 12,
        manifestLoadingMaxRetry: 6,
        levelLoadingMaxRetry: 6,
        fragLoadingMaxRetry: 6
      });
      activeLiveHls = instance;
      instance.loadSource(source);
      instance.attachMedia(video);
      instance.on(window.Hls.Events.MANIFEST_PARSED, function () {
        if (activeLiveHls !== instance) return;
        setLivePlayerMessage("");
        livePanel.statusText.textContent = "Live stream connected";
        startLivePlayback(video);
      });
      instance.on(window.Hls.Events.LEVEL_SWITCHED, function (_event, data) {
        if (activeLiveHls !== instance || !livePanel) return;
        var level = instance.levels[data.level];
        livePanel.statusText.textContent = "Live" + (level && level.height ? " · " + level.height + "p" : "");
      });
      instance.on(window.Hls.Events.ERROR, function (_event, data) {
        if (activeLiveHls !== instance || !data.fatal || !livePanel) return;
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
          setLivePlayerMessage("The live signal was interrupted. Reconnecting…");
          livePanel.statusText.textContent = "Reconnecting to live…";
          window.setTimeout(function () {
            if (activeLiveHls !== instance || activeLiveSource !== source) return;
            instance.loadSource(source);
            instance.startLoad(-1);
          }, 1200);
        } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          setLivePlayerMessage("Recovering live playback…");
          instance.recoverMediaError();
        } else {
          setLivePlayerMessage("Live playback stopped. Retrying shortly…");
          instance.destroy();
          if (activeLiveHls === instance) activeLiveHls = null;
          activeLiveSession = "";
          window.setTimeout(loadLiveStatus, 1800);
        }
      });
      return;
    }

    if (nativeHls) {
      video.src = source;
      video.load();
      livePanel.statusText.textContent = "Joining the live stream…";
      startLivePlayback(video);
      return;
    }

    activeLiveSession = "";
    activeLiveSource = "";
    livePanel.statusText.textContent = "Live playback unsupported";
    setLivePlayerMessage("This browser does not support HLS or Media Source playback.");
  }

  function liveAccessUrl(value) {
    var candidate = new URL(String(value || ""), window.location.href);
    if (
      candidate.protocol !== "https:" ||
      candidate.origin !== window.location.origin ||
      candidate.username ||
      candidate.password
    ) {
      throw new Error("The live playback URL must use this site's secure origin");
    }
    return candidate.href;
  }

  function beginLiveSession(status) {
    if (!livePanel || !liveIsOnAir(status)) return;
    var sessionId = status.session_id;
    if (!sessionId || !status.hls_url) {
      livePanel.statusText.textContent = "The live stream is starting…";
      setLivePlayerMessage("Waiting for a secure playback session…");
      return;
    }
    var source;
    try {
      source = liveAccessUrl(status.hls_url);
    } catch (error) {
      activeLiveSession = "";
      activeLiveSource = "";
      livePanel.statusText.textContent = "Live playback is unavailable";
      setLivePlayerMessage(error.message);
      return;
    }
    if (activeLiveSession === sessionId && activeLiveSource === source) return;
    livePanel.statusText.textContent = "Preparing secure live playback…";
    setLivePlayerMessage("Joining the live stream…");
    attachLiveHlsPlayer(livePanel.video, source, sessionId);
  }

  function liveDefaultMessage(status) {
    var archiveEnabled = Boolean(status.archive && status.archive.enabled === true);
    if (status.message) return status.message;
    if (status.stale) return "The live signal stopped updating. We are trying to reconnect.";
    if (status.state === "starting") return "OBS is connected. The first live segments are being prepared.";
    if (status.state === "live") return "Streaming live now.";
    if (status.state === "ending") {
      return archiveEnabled
        ? "The stream has ended and the replay is being finalized."
        : "The live stream has ended.";
    }
    if (status.state === "archive") {
      return archiveEnabled
        ? "Saving the completed stream to the video library."
        : "The live stream has ended.";
    }
    if (status.state === "error") return "Live status could not be confirmed. Try again shortly.";
    return "The live window will open automatically when the next stream begins.";
  }

  function updateLiveArchive(status) {
    if (!livePanel) return;
    var archive = status.archive || {};
    if (archive.enabled !== true) {
      livePanel.archiveRow.hidden = true;
      livePanel.archiveText.textContent = "";
      livePanel.archiveLink.hidden = true;
      livePanel.archiveLink.removeAttribute("href");
      livePanel.archiveLink.onclick = null;
      return;
    }
    var state = String(archive.state || "").toLocaleLowerCase();
    var ready = ["ready", "complete", "completed"].indexOf(state) !== -1;
    var active = ["recording", "saving", "finalizing", "processing", "queued", "archiving"].indexOf(state) !== -1;
    var failed = ["error", "failed"].indexOf(state) !== -1 || Boolean(archive.error);
    livePanel.archiveRow.hidden = !(ready || active || failed || status.state === "archive" || status.state === "ending");
    livePanel.archiveLink.hidden = true;
    if (ready && archive.video_id) {
      var item = catalog && catalog.items.find(function (entry) { return entry.id === archive.video_id; });
      if (item) {
        livePanel.archiveText.textContent = "Replay ready · " + prettyVideoTitle(item.title || item.source_relative);
        livePanel.archiveLink.textContent = "Watch replay →";
        livePanel.archiveLink.href = routeHref(item.id, false);
        livePanel.archiveLink.hidden = false;
        livePanel.archiveLink.onclick = function (event) {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          navigate(item.id, { shuffle: false });
        };
        return;
      }
      livePanel.archiveText.textContent = "Replay saved · adding it to the library…";
      return;
    }
    if (failed) {
      livePanel.archiveText.textContent = archive.error || "The replay could not be saved.";
    } else if (active || status.state === "archive" || status.state === "ending") {
      livePanel.archiveText.textContent = "Replay in progress · it will appear in the library when ready.";
    } else {
      livePanel.archiveRow.hidden = true;
    }
  }

  function updateLivePanel(status) {
    syncLiveNowLinks();
    if (!livePanel || !livePanel.root.isConnected) return;
    var state = status ? status.state : "offline";
    livePanel.root.className = "live-panel is-" + state;
    livePanel.badge.className = "live-state-badge is-" + state;
    livePanel.badgeText.textContent = state === "live"
      ? "Live"
      : (state === "starting"
        ? "Starting"
        : (state === "ending"
          ? "Ending"
          : (state === "archive" ? "Saving replay" : (state === "error" ? "Connection issue" : "Offline"))));
    livePanel.title.textContent = status.title || LIVE.title || "Live now";
    livePanel.summary.textContent = liveDefaultMessage(status);
    livePanel.meta.textContent = state === "live"
      ? [status.started_at ? "Started " + formatDate(status.started_at, true) : "", liveElapsed(status.started_at)].filter(Boolean).join(" · ")
      : (status.updated_at ? "Updated " + formatDate(status.updated_at, true) : "");
    livePanel.retryButton.hidden = state !== "error";
    livePanel.stage.hidden = state !== "live" && state !== "starting";
    var poster = status.poster_url || CONFIG.profile_image || "";
    if (poster) livePanel.video.poster = poster;
    else livePanel.video.removeAttribute("poster");

    if (state === "live") {
      beginLiveSession(status);
    } else {
      destroyLivePlayer();
      if (state === "starting") setLivePlayerMessage("Preparing the first live segments…");
      else setLivePlayerMessage("");
    }
    updateLiveArchive(status);
  }

  function buildLivePanel() {
    var section = el("section", "live-panel is-offline");
    section.id = "live-stream";
    section.tabIndex = -1;
    section.setAttribute("aria-labelledby", "live-stream-title");

    var head = el("div", "live-panel-head");
    var copy = el("div", "live-panel-copy");
    var badge = el("span", "live-state-badge is-offline");
    var badgeText = el("span", "", "Checking live");
    append(badge, el("i", "live-state-dot"), badgeText);
    var title = el("h2", "", LIVE.title || "Live now");
    title.id = "live-stream-title";
    var summary = el("p", "", "Checking whether a stream is live…");
    summary.setAttribute("aria-live", "polite");
    append(copy, badge, title, summary);
    var meta = el("p", "live-panel-meta", "");
    append(head, copy, meta);

    var stage = el("div", "live-stage");
    stage.hidden = true;
    var video = el("video", "live-video");
    video.controls = true;
    video.autoplay = LIVE.autoplay !== false;
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.setAttribute("muted", "");
    video.setAttribute("crossorigin", "anonymous");
    video.setAttribute("aria-label", "Live video stream");
    var playerMessage = el("div", "live-player-message");
    playerMessage.setAttribute("role", "status");
    var soundButton = el("button", "live-sound-button", "Tap for sound");
    soundButton.type = "button";
    soundButton.hidden = true;
    soundButton.addEventListener("click", function () {
      liveSoundRequested = true;
      liveSoundSession = activeLiveSession;
      video.muted = false;
      video.defaultMuted = false;
      video.volume = 1;
      video.removeAttribute("muted");
      var playback = video.play();
      if (playback && typeof playback.catch === "function") {
        playback.catch(function () {
          soundButton.textContent = "Tap to watch live";
          soundButton.hidden = false;
        });
      }
    });
    append(stage, video, playerMessage, soundButton);

    var foot = el("div", "live-panel-foot");
    var statusText = el("span", "live-player-status", "Live player standing by");
    var retryButton = el("button", "live-retry-button", "Check again");
    retryButton.type = "button";
    retryButton.hidden = true;
    retryButton.addEventListener("click", loadLiveStatus);
    append(foot, statusText, retryButton);

    var archiveRow = el("div", "live-archive-row");
    archiveRow.hidden = true;
    var archiveText = el("span", "", "");
    var archiveLink = el("a", "live-replay-link", "Watch replay →");
    archiveLink.hidden = true;
    append(archiveRow, archiveText, archiveLink);
    append(section, head, stage, foot, archiveRow);

    livePanel = {
      root: section,
      badge: badge,
      badgeText: badgeText,
      title: title,
      summary: summary,
      meta: meta,
      stage: stage,
      video: video,
      playerMessage: playerMessage,
      soundButton: soundButton,
      statusText: statusText,
      retryButton: retryButton,
      archiveRow: archiveRow,
      archiveText: archiveText,
      archiveLink: archiveLink
    };
    video.addEventListener("playing", function () {
      if (!livePanel || video !== livePanel.video) return;
      setLivePlayerMessage("");
      livePanel.statusText.textContent = video.muted ? "Live · tap for sound" : "Live with sound";
      livePanel.soundButton.textContent = "Tap for sound";
      livePanel.soundButton.hidden = !video.muted;
    });
    video.addEventListener("volumechange", function () {
      if (!livePanel || video !== livePanel.video || video.paused) return;
      liveSoundRequested = !video.muted && video.volume > 0;
      liveSoundSession = liveSoundRequested ? activeLiveSession : "";
      livePanel.statusText.textContent = video.muted ? "Live · tap for sound" : "Live with sound";
      livePanel.soundButton.hidden = !video.muted;
    });
    video.addEventListener("waiting", function () {
      if (livePanel && video === livePanel.video) livePanel.statusText.textContent = "Catching up to live…";
    });
    video.addEventListener("stalled", function () {
      if (livePanel && video === livePanel.video) setLivePlayerMessage("The live signal is buffering…");
    });
    video.addEventListener("error", function () {
      if (!livePanel || video !== livePanel.video || activeLiveHls) return;
      livePanel.statusText.textContent = "Reconnecting to live…";
      setLivePlayerMessage("Live playback was interrupted. Retrying…");
      activeLiveSession = "";
      activeLiveSource = "";
      window.setTimeout(loadLiveStatus, 1500);
    });
    return section;
  }

  function loadLiveStatus() {
    if (!LIVE_ENABLED) return Promise.resolve();
    var requestId = ++liveStatusRequestId;
    return fetch("live-access.php?_=" + Date.now(), { cache: "no-store", credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) throw new Error("Live status returned " + response.status);
        return response.json();
      })
      .then(function (payload) {
        if (requestId !== liveStatusRequestId) return;
        liveStatus = normalizeLiveStatus(payload);
        updateLivePanel(liveStatus);
      })
      .catch(function () {
        if (requestId !== liveStatusRequestId) return;
        var lastUpdate = liveTimestamp(liveStatus && (liveStatus.last_segment_at || liveStatus.updated_at));
        var recentlyLive = liveIsOnAir(liveStatus) && lastUpdate && Date.now() - lastUpdate <= LIVE_STALE_MS;
        if (recentlyLive && (activeLiveHls || activeLiveSource)) {
          if (livePanel && livePanel.root.isConnected) {
            livePanel.statusText.textContent = "Live · status check delayed";
          }
          return;
        }
        liveStatus = normalizeLiveStatus({
          state: "error",
          message: "Live status is temporarily unavailable. The gallery will keep checking."
        });
        updateLivePanel(liveStatus);
      });
  }

  function showError(title, message) {
    destroyPlayer();
    app.replaceChildren();
    var section = el("section", "error-state");
    append(section, el("p", "eyebrow", "Library unavailable"), el("h1", "", title), el("p", "", message));
    app.appendChild(section);
    headerStatus.textContent = "Unable to load catalog";
  }

  function buildHero(items) {
    var hero = el("section", "library-hero");
    var copy = el("div", "hero-copy");
    append(copy,
      el("p", "eyebrow", brandText("hero_eyebrow", "Personal collection")),
      el("h1", "", brandText("hero_title", "A private place for my videos.")),
      el("p", "", brandText("hero_body", "Browse a phone-friendly collection with smooth HLS playback."))
    );
    var portrait = null;
    if (CONFIG.profile_image) {
      portrait = el("div", "hero-profile");
      var portraitImage = el("img");
      portraitImage.src = CONFIG.profile_image;
      portraitImage.alt = brandText("owner_name", "Gallery owner");
      portraitImage.loading = "eager";
      portraitImage.addEventListener("error", function () {
        portrait.remove();
        hero.classList.add("no-profile");
      });
      append(portrait, portraitImage, el("span", "profile-label", brandText("owner_name", "Gallery owner")));
    } else {
      hero.classList.add("no-profile");
    }
    var count = el("div", "hero-count");
    append(count, el("strong", "", items.length), el("span", "", videoNoun(items.length)));
    return append(hero, copy, portrait, count);
  }

  function buildEncodingMonitor() {
    var section = el("section", "encoding-monitor");
    section.classList.add("library-monitor");
    section.id = "encode-monitor";
    section.setAttribute("aria-label", "Video encoding status");

    if (!encodeProgress) {
      section.classList.add("telemetry-loading");
      append(section, el("span", "monitor-pulse"), el("p", "", "Checking the encoder…"));
      return section;
    }

    var active = Boolean(encodeProgress.active);
    section.classList.toggle("is-idle", !active);
    var top = el("div", "monitor-top");
    var heading = el("div", "monitor-heading");
    var badgeRow = el("div", "monitor-badge-row");
    var badge = el("span", "monitor-badge " + (active ? "is-active" : "is-idle"), active ? "Live encode" : "Encoder idle");
    badgeRow.appendChild(badge);
    if (active) badgeRow.appendChild(el("span", "monitor-pass-badge", encodeProgress.pass_label || "Processing"));
    append(heading,
      badgeRow,
      el("h2", "", active ? encodeProgress.phase_label : "Everything is caught up"),
      el("p", "monitor-source", active ? prettyVideoTitle(encodeProgress.source_name || encodeProgress.source) : (encodeProgress.note || "No FFmpeg job is running."))
    );
    var queue = encodeProgress.queue || {};
    var libraryTotal = queue.library_total != null ? queue.library_total : queue.total;
    var libraryReady = queue.library_ready != null ? queue.library_ready : (queue.ready || queue.completed || 0);
    var libraryPublished = queue.library_published != null ? queue.library_published : (queue.published || 0);
    var queueTag = el("div", "monitor-queue");
    append(queueTag,
      el("strong", "", active ? (queue.position || 0) + " / " + (queue.total || 0) : String(libraryTotal || 0)),
      el("span", "", active ? "current queue" : "source videos"),
      el("small", "", active ? (queue.completed || 0) + " processed · " + (queue.remaining_after_current || 0) + " after this" : libraryPublished + " live · " + libraryReady + " ready")
    );
    append(top, heading, queueTag);
    section.appendChild(top);

    if (!active) return section;

    var metrics = el("div", "monitor-metrics");
    [
      [formatNumber(encodeProgress.processing_fps, 1), "processing fps"],
      [formatNumber(encodeProgress.speed, 2) + "×", "real-time speed"],
      [formatPercent(encodeProgress.percent), encodeProgress.pass_total === 1 ? "single-pass progress" : "current pass"],
      [formatDuration(encodeProgress.eta_seconds), "phase ETA"]
    ].forEach(function (metric) {
      var card = el("div", "monitor-metric");
      append(card, el("strong", "", metric[0]), el("span", "", metric[1]));
      metrics.appendChild(card);
    });
    section.appendChild(metrics);

    var progressWrap = el("div", "monitor-progress-wrap");
    var progressLabels = el("div", "monitor-progress-labels");
    append(progressLabels,
      el("span", "", (encodeProgress.pass_label || "Current pass") + " · " + formatDuration(encodeProgress.position_seconds) + " / " + formatDuration(encodeProgress.duration_seconds)),
      el("span", "", formatPercent(encodeProgress.percent) + " of this pass")
    );
    var track = el("div", "monitor-progress");
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", String(Number(encodeProgress.percent) || 0));
    var fill = el("span");
    fill.style.width = formatPercent(encodeProgress.percent);
    track.appendChild(fill);
    append(progressWrap, progressLabels, track);
    section.appendChild(progressWrap);

    var overallWrap = el("div", "monitor-progress-wrap monitor-overall-progress");
    var overallLabels = el("div", "monitor-progress-labels");
    append(overallLabels,
      el("span", "", "Full library · " + libraryReady + " ready of " + libraryTotal),
      el("span", "", formatPercent(encodeProgress.overall_percent) + " complete")
    );
    var overallTrack = el("div", "monitor-progress is-overall");
    overallTrack.setAttribute("role", "progressbar");
    overallTrack.setAttribute("aria-label", "Full library scan progress");
    overallTrack.setAttribute("aria-valuemin", "0");
    overallTrack.setAttribute("aria-valuemax", "100");
    overallTrack.setAttribute("aria-valuenow", String(Number(encodeProgress.overall_percent) || 0));
    var overallFill = el("span");
    overallFill.style.width = formatPercent(encodeProgress.overall_percent);
    overallTrack.appendChild(overallFill);
    append(overallWrap, overallLabels, overallTrack);
    section.appendChild(overallWrap);

    var forecast = el("div", "monitor-forecast");
    var pace = el("div", "monitor-pace");
    var paceRing = el("div", "monitor-pace-ring");
    paceRing.style.setProperty("--pace", Math.min(100, Math.max(0, Number(encodeProgress.speed) || 0) * 100) + "%");
    var paceCore = el("div", "monitor-pace-core");
    append(paceCore,
      el("strong", "", formatNumber(encodeProgress.speed, 2) + "×"),
      el("span", "", "real time")
    );
    paceRing.appendChild(paceCore);
    append(pace, paceRing, el("p", "", "Observed HLS pace"));

    var durationReady = Boolean(queue.duration_index_complete);
    var timeGrid = el("div", "monitor-time-grid");
    [
      [formatLongDuration(queue.total_duration_seconds), "current queue runtime"],
      [formatLongDuration(queue.remaining_duration_seconds), "media still queued"],
      [durationReady ? formatLongDuration(queue.predicted_processing_seconds) : "Indexing…", "predicted processing"],
      [durationReady ? formatFinishTime(queue.predicted_finish_at) : (queue.duration_indexed_count || 0) + " / " + (queue.total || 0), durationReady ? "estimated finish" : "durations indexed"]
    ].forEach(function (metric) {
      var card = el("div", "monitor-time-card");
      append(card, el("strong", "", metric[0]), el("span", "", metric[1]));
      timeGrid.appendChild(card);
    });
    append(forecast, pace, timeGrid);
    section.appendChild(forecast);

    var columns = el("div", "monitor-columns");
    var previewSection = el("div", "monitor-preview-section");
    previewSection.appendChild(el("h3", "", "Current 10-second frame"));
    if (encodeProgress.preview_url) {
      var preview = el("div", "monitor-preview");
      var previewImage = el("img");
      previewImage.src = encodeProgress.preview_url;
      previewImage.alt = "Preview near the current encode point in " + encodeProgress.source_name;
      previewImage.decoding = "async";
      append(preview, previewImage, el("span", "", formatDuration(encodeProgress.preview_time_seconds)));
      previewSection.appendChild(preview);
    } else {
      previewSection.appendChild(el("div", "monitor-preview-empty", "Waiting for the first timeline frame…"));
    }
    var parameterSection = el("div", "monitor-parameters");
    parameterSection.appendChild(el("h3", "", "FFmpeg parameters"));
    var parameterList = el("dl", "monitor-parameter-list");
    Object.keys(encodeProgress.parameters || {}).forEach(function (label) {
      append(parameterList, el("dt", "", label), el("dd", "", encodeProgress.parameters[label]));
    });
    parameterSection.appendChild(parameterList);

    var upcomingSection = el("div", "monitor-upcoming");
    upcomingSection.appendChild(el("h3", "", "Up next · " + (queue.order_label || "queue order")));
    var upcoming = queue.upcoming || [];
    if (upcoming.length) {
      var previewList = el("ol", "monitor-upcoming-preview");
      previewList.start = 1;
      upcoming.slice(0, 3).forEach(function (name) {
        var item = el("li");
        item.title = name;
        item.appendChild(el("span", "", prettyVideoTitle(name)));
        previewList.appendChild(item);
      });
      upcomingSection.appendChild(previewList);
      if (upcoming.length > 3) {
        var drawer = el("details", "queue-drawer");
        drawer.open = monitorUiState.queueOpen;
        var queueSummary = el("summary", "", drawer.open ? "Hide complete queue" : "Browse all " + upcoming.length + " queued videos");
        drawer.appendChild(queueSummary);
        var fullList = el("ol", "queue-full-list");
        fullList.start = 1;
        upcoming.forEach(function (name) {
          var fullItem = el("li");
          fullItem.title = name;
          fullItem.appendChild(el("span", "", prettyVideoTitle(name)));
          fullList.appendChild(fullItem);
        });
        fullList.scrollTop = monitorUiState.queueScrollTop;
        fullList.addEventListener("scroll", function () {
          monitorUiState.queueScrollTop = fullList.scrollTop;
        }, { passive: true });
        drawer.addEventListener("toggle", function () {
          monitorUiState.queueOpen = drawer.open;
          queueSummary.textContent = drawer.open ? "Hide complete queue" : "Browse all " + upcoming.length + " queued videos";
        });
        drawer.appendChild(fullList);
        upcomingSection.appendChild(drawer);
      }
    } else {
      upcomingSection.appendChild(el("p", "monitor-none", "Nothing else is queued after this file."));
    }
    append(columns, previewSection, parameterSection, upcomingSection);
    section.appendChild(columns);

    var commandBar = el("div", "monitor-command-bar");
    var details = el("details", "monitor-command");
    details.open = monitorUiState.commandOpen;
    var commandSummary = el("summary", "", details.open ? "Hide active FFmpeg command" : "Show active FFmpeg command");
    details.appendChild(commandSummary);
    var pre = el("pre");
    pre.appendChild(el("code", "", encodeProgress.command || "Command unavailable"));
    pre.scrollTop = monitorUiState.commandScrollTop;
    pre.addEventListener("scroll", function () {
      monitorUiState.commandScrollTop = pre.scrollTop;
    }, { passive: true });
    details.addEventListener("toggle", function () {
      monitorUiState.commandOpen = details.open;
      commandSummary.textContent = details.open ? "Hide active FFmpeg command" : "Show active FFmpeg command";
    });
    details.appendChild(pre);
    var copyButton = el("button", "copy-command", Date.now() < monitorUiState.copiedUntil ? "Copied ✓" : "Copy FFmpeg command");
    copyButton.type = "button";
    copyButton.addEventListener("click", function () {
      copyButton.disabled = true;
      copyText(encodeProgress.command || "").then(function () {
        monitorUiState.copiedUntil = Date.now() + 2500;
        copyButton.textContent = "Copied ✓";
        window.setTimeout(function () {
          if (copyButton.isConnected) {
            copyButton.textContent = "Copy FFmpeg command";
            copyButton.disabled = false;
          }
        }, 2500);
      }).catch(function () {
        copyButton.textContent = "Select command below to copy";
        details.open = true;
        monitorUiState.commandOpen = true;
        copyButton.disabled = false;
      });
    });
    append(commandBar, details, copyButton);
    section.appendChild(commandBar);
    section.appendChild(el("p", "monitor-note", encodeProgress.note));
    return section;
  }

  function refreshEncodingMonitor() {
    var existing = document.getElementById("encode-monitor");
    if (existing) {
      var oldQueue = existing.querySelector(".queue-full-list");
      var oldCommand = existing.querySelector(".monitor-command pre");
      if (oldQueue) monitorUiState.queueScrollTop = oldQueue.scrollTop;
      if (oldCommand) monitorUiState.commandScrollTop = oldCommand.scrollTop;
      var replacement = buildEncodingMonitor();
      existing.replaceWith(replacement);
      var newQueue = replacement.querySelector(".queue-full-list");
      var newCommand = replacement.querySelector(".monitor-command pre");
      if (newQueue) newQueue.scrollTop = monitorUiState.queueScrollTop;
      if (newCommand) newCommand.scrollTop = monitorUiState.commandScrollTop;
    }
  }

  function buildCategoryMonitor() {
    var section = el("section", "encoding-monitor category-monitor library-monitor");
    section.id = "category-monitor";
    section.setAttribute("aria-label", "Video category analysis status");

    var progress = categoryProgress;
    if (!progress) {
      var indexed = Number(contentIndex.analyzed_count || 0);
      var pending = Number(contentIndex.pending_count || 0);
      if (indexed || pending) {
        progress = {
          state: "waiting", phase_label: "Category index is available",
          analyzed_count: indexed, pending_count: pending,
          catalog_count: indexed + pending,
          percent: indexed + pending ? 100 * indexed / (indexed + pending) : 100,
          model: "MobileCLIP2-S0", upcoming: []
        };
      } else {
        section.classList.add("telemetry-loading");
        append(section, el("span", "monitor-pulse"), el("p", "", "Checking category analysis…"));
        return section;
      }
    }

    var state = String(progress.state || "unknown");
    var active = state === "analyzing";
    var complete = state === "complete" || Number(progress.pending_count || 0) === 0;
    var failed = state === "error";
    var categoryPercent = Number(progress.percent);
    if (!Number.isFinite(categoryPercent)) {
      categoryPercent = Number(progress.catalog_count) ? 100 * Number(progress.analyzed_count || 0) / Number(progress.catalog_count) : 100;
    }
    section.classList.toggle("is-idle", !active);
    section.classList.toggle("is-complete", complete);
    section.classList.toggle("is-error", failed);

    var top = el("div", "monitor-top");
    var heading = el("div", "monitor-heading");
    var badgeText = active ? "Live categorization" : (complete ? "Categories complete" : (failed ? "Analyzer needs attention" : "Category queue"));
    var badgeRow = el("div", "monitor-badge-row");
    badgeRow.appendChild(el("span", "monitor-badge " + (active ? "is-active" : "is-idle"), badgeText));
    if (active && progress.batch_total) {
      badgeRow.appendChild(el("span", "monitor-pass-badge", "Batch " + (progress.batch_position || 1) + " of " + progress.batch_total));
    }
    var sourceText = progress.source ? prettyVideoTitle(progress.source) : (progress.reason || (complete ? "Every cached video has category metadata." : "Completed results stay cached while the next batch waits."));
    append(heading,
      badgeRow,
      el("h2", "", progress.phase_label || (active ? "Analyzing cached thumbnail frames" : "Visual category analysis")),
      el("p", "monitor-source", sourceText)
    );
    var count = el("div", "monitor-queue category-count");
    append(count,
      el("strong", "", (progress.analyzed_count || 0) + " / " + (progress.catalog_count || 0)),
      el("span", "", "videos categorized"),
      el("small", "", (progress.pending_count || 0) + " pending")
    );
    append(top, heading, count);
    section.appendChild(top);

    var metrics = el("div", "monitor-metrics category-metrics");
    [
      [formatPercent(categoryPercent), "library categorized"],
      [String(progress.pending_count || 0), "videos pending"],
      [formatNumber(progress.videos_per_hour, 1), "videos per hour"],
      [complete ? "Complete" : formatLongDuration(progress.eta_seconds), "estimated remaining"]
    ].forEach(function (metric) {
      var card = el("div", "monitor-metric");
      append(card, el("strong", "", metric[0]), el("span", "", metric[1]));
      metrics.appendChild(card);
    });
    section.appendChild(metrics);

    var overallWrap = el("div", "monitor-progress-wrap");
    var overallLabels = el("div", "monitor-progress-labels");
    append(overallLabels,
      el("span", "", (progress.analyzed_count || 0) + " analyzed of " + (progress.catalog_count || 0) + " videos"),
      el("span", "", formatPercent(categoryPercent) + " complete")
    );
    var overallTrack = el("div", "monitor-progress category-progress");
    overallTrack.setAttribute("role", "progressbar");
    overallTrack.setAttribute("aria-label", "Category analysis progress");
    overallTrack.setAttribute("aria-valuemin", "0");
    overallTrack.setAttribute("aria-valuemax", "100");
    overallTrack.setAttribute("aria-valuenow", String(categoryPercent));
    var overallFill = el("span");
    overallFill.style.width = formatPercent(categoryPercent);
    overallTrack.appendChild(overallFill);
    append(overallWrap, overallLabels, overallTrack);
    section.appendChild(overallWrap);

    if (active && Number(progress.frames_total || 0) > 0) {
      var frameWrap = el("div", "monitor-progress-wrap category-frame-progress");
      var frameLabels = el("div", "monitor-progress-labels");
      append(frameLabels,
        el("span", "", "Current video · " + (progress.frames_done || 0) + " of " + progress.frames_total + " thumbnail frames"),
        el("span", "", formatPercent(progress.frame_percent))
      );
      var frameTrack = el("div", "monitor-progress is-overall");
      frameTrack.setAttribute("role", "progressbar");
      frameTrack.setAttribute("aria-label", "Current category frame progress");
      frameTrack.setAttribute("aria-valuemin", "0");
      frameTrack.setAttribute("aria-valuemax", "100");
      frameTrack.setAttribute("aria-valuenow", String(Number(progress.frame_percent) || 0));
      var frameFill = el("span");
      frameFill.style.width = formatPercent(progress.frame_percent);
      frameTrack.appendChild(frameFill);
      append(frameWrap, frameLabels, frameTrack);
      section.appendChild(frameWrap);
    }

    var lower = el("div", "category-lower");
    var facts = el("div", "category-facts");
    [
      [formatNumber(progress.average_seconds_per_video, 1) + " sec", "compute per video"],
      [progress.batch_total ? (progress.batch_position || 0) + " / " + progress.batch_total : "—", "current timer batch"],
      [complete ? "Complete" : formatFinishTime(progress.estimated_finish_at), "estimated finish"],
      [progress.model || "MobileCLIP2-S0", "visual model"]
    ].forEach(function (metric) {
      var card = el("div", "monitor-time-card");
      append(card, el("strong", "", metric[0]), el("span", "", metric[1]));
      facts.appendChild(card);
    });
    lower.appendChild(facts);

    var upcoming = progress.upcoming || [];
    var queueSection = el("div", "monitor-upcoming category-upcoming");
    queueSection.appendChild(el("h3", "", "Waiting for category analysis"));
    if (upcoming.length) {
      var drawer = el("details", "queue-drawer");
      drawer.open = categoryUiState.queueOpen;
      var summary = el("summary", "", drawer.open ? "Hide category queue" : "Browse all " + upcoming.length + " pending videos");
      var list = el("ol", "queue-full-list");
      upcoming.forEach(function (name) {
        var item = el("li");
        item.title = name;
        item.appendChild(el("span", "", prettyVideoTitle(name)));
        list.appendChild(item);
      });
      list.scrollTop = categoryUiState.queueScrollTop;
      list.addEventListener("scroll", function () { categoryUiState.queueScrollTop = list.scrollTop; }, { passive: true });
      drawer.addEventListener("toggle", function () {
        categoryUiState.queueOpen = drawer.open;
        summary.textContent = drawer.open ? "Hide category queue" : "Browse all " + upcoming.length + " pending videos";
      });
      append(drawer, summary, list);
      queueSection.appendChild(drawer);
    } else {
      queueSection.appendChild(el("p", "monitor-none", complete ? "The category queue is empty." : "The next queue update is being prepared."));
    }
    lower.appendChild(queueSection);
    section.appendChild(lower);
    if (failed && progress.error) section.appendChild(el("p", "category-error", progress.error));
    section.appendChild(el("p", "monitor-note", "Categories use existing 10-second thumbnails; source videos are not decoded again and completed results remain cached."));
    return section;
  }

  function refreshCategoryMonitor() {
    var existing = document.getElementById("category-monitor");
    if (!existing) return;
    var oldQueue = existing.querySelector(".queue-full-list");
    if (oldQueue) categoryUiState.queueScrollTop = oldQueue.scrollTop;
    var replacement = buildCategoryMonitor();
    existing.replaceWith(replacement);
    var newQueue = replacement.querySelector(".queue-full-list");
    if (newQueue) newQueue.scrollTop = categoryUiState.queueScrollTop;
  }

  function loadCategoryProgress() {
    if (currentVideoId()) return;
    fetch("data/content-analysis-progress.json?_=" + Date.now(), { cache: "no-store", credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) throw new Error("Category telemetry request returned " + response.status);
        return response.json();
      })
      .then(function (data) {
        categoryProgress = data;
        refreshCategoryMonitor();
      })
      .catch(function () {
        if (!categoryProgress) refreshCategoryMonitor();
      });
  }

  function qualityMonitorVisible() {
    if (FEATURES.quality_analysis === false) return false;
    if (!qualityProgress) return true;
    if (qualityProgress.enabled === false) return false;
    return String(qualityProgress.state || "").toLowerCase() !== "disabled";
  }

  function buildQualityMonitor() {
    if (!qualityMonitorVisible()) return null;

    var progress = qualityProgress;
    if (!progress) {
      var reportsReady = Number(qualityIndex.analyzed_count || 0);
      var reportsPending = Number(qualityIndex.pending_count || 0);
      var knownTotal = Number(qualityIndex.catalog_count || 0) || (catalog && catalog.items ? catalog.items.length : 0);
      if (!qualityIndex.updated_at && knownTotal) reportsPending = Math.max(0, knownTotal - reportsReady);
      if (!qualityIndex.updated_at && !knownTotal) {
        var loadingSection = el("section", "encoding-monitor quality-monitor library-monitor telemetry-loading");
        loadingSection.id = "quality-monitor";
        loadingSection.setAttribute("aria-label", "Streaming quality analysis status");
        append(loadingSection, el("span", "monitor-pulse"), el("p", "", "Checking encoded quality reports…"));
        return loadingSection;
      }
      progress = {
        state: reportsPending ? "waiting" : "complete",
        phase: reportsPending ? "waiting_for_next_batch" : "complete",
        phase_label: reportsPending ? "Quality reports are queued" : "Quality analysis complete",
        catalog_count: knownTotal,
        analyzed_count: reportsReady,
        pending_count: reportsPending,
        waiting_content_count: 0,
        percent: knownTotal ? 100 * reportsReady / knownTotal : 100,
        upcoming: [],
        last_result: qualityIndex.last_result || null,
        updated_at: qualityIndex.updated_at
      };
    }
    var state = String(progress.state || (progress.active ? "analyzing" : "waiting")).toLowerCase();
    var active = Boolean(progress.active) || state === "analyzing" || state === "running" || state === "processing";
    var complete = state === "complete" || state === "idle" && Number(progress.pending_count || 0) === 0;
    var failed = state === "error" || state === "failed";
    var current = progress.current || {};
    var engine = progress.engine || progress;
    var catalogCount = Number(progress.catalog_count || 0);
    var analyzedCount = Number(progress.analyzed_count || 0);
    var pendingCount = Number(progress.pending_count || 0);
    var overallPercent = Number(progress.percent);
    if (!Number.isFinite(overallPercent)) {
      overallPercent = catalogCount ? 100 * analyzedCount / catalogCount : (complete ? 100 : 0);
    }
    var enginePercent = Number(engine.percent);
    if (!Number.isFinite(enginePercent)) enginePercent = 0;
    var frameTotal = Number(engine.frames_total || engine.total_frames || 0);
    var frameDone = Number(engine.frames_done || 0);
    var framePercent = frameTotal ? 100 * frameDone / frameTotal : 0;
    var currentTitle = current.title || current.source_relative || progress.source || "";
    var lastResult = progress.last_result && typeof progress.last_result === "object"
      ? progress.last_result
      : (qualityIndex.last_result && typeof qualityIndex.last_result === "object" ? qualityIndex.last_result : {});
    var lastSummary = lastResult.summary && typeof lastResult.summary === "object" ? lastResult.summary : lastResult;
    var lastScore = qualityMetricValue(lastSummary.score != null ? lastSummary.score : lastResult.score);
    var lastVmaf = qualityMetricValue(lastSummary.vmaf_standard);

    var section = el("section", "encoding-monitor quality-monitor library-monitor");
    section.id = "quality-monitor";
    section.setAttribute("aria-label", "Streaming quality analysis status");
    section.classList.toggle("is-idle", !active);
    section.classList.toggle("is-complete", complete);
    section.classList.toggle("is-error", failed);

    var top = el("div", "monitor-top");
    var heading = el("div", "monitor-heading");
    var badgeRow = el("div", "monitor-badge-row");
    var badgeText = active ? "Live quality analysis" : (complete ? "Quality analysis complete" : (failed ? "Quality analyzer needs attention" : "Quality queue"));
    badgeRow.appendChild(el("span", "monitor-badge " + (active ? "is-active" : "is-idle"), badgeText));
    if (engine.phase || progress.phase) {
      badgeRow.appendChild(el("span", "monitor-pass-badge", engine.phase || progress.phase));
    }
    append(
      heading,
      badgeRow,
      el("h2", "", progress.phase_label || (active ? "Measuring encoded video quality" : "Perceptual quality analysis")),
      el("p", "monitor-source", currentTitle ? prettyVideoTitle(currentTitle) : (
        lastResult.title
          ? "Last completed: " + prettyVideoTitle(lastResult.title) + (
            lastScore === null ? "" : " · " + lastScore.toFixed(1) + (lastSummary.band ? " · " + lastSummary.band : "")
          )
          : progress.note || progress.reason || (
            Number(progress.pending_count || 0) > 0
              ? "The next queued video will start when the timer runs and resources are free."
              : "Waiting for an encoded video to analyze."
          )
      ))
    );
    var count = el("div", "monitor-queue quality-count");
    var queueTotal = Number(progress.queue_total || 0);
    var queuePosition = Number(progress.queue_position || 0);
    append(
      count,
      el("strong", "", active && queueTotal ? queuePosition + " / " + queueTotal : analyzedCount + " / " + catalogCount),
      el("span", "", active && queueTotal ? "current quality queue" : "quality reports ready"),
      el("small", "", active && queueTotal
        ? analyzedCount + " reports ready · " + Math.max(0, queueTotal - queuePosition) + " after this"
        : pendingCount + " pending · " + Number(progress.waiting_content_count || 0) + " waiting on content")
    );
    append(top, heading, count);
    section.appendChild(top);

    var metrics = el("div", "monitor-metrics quality-live-metrics");
    var metricValues = active ? [
      [formatNumber(engine.fps, 1), "analysis fps"],
      [formatNumber(engine.speed, 2) + "×", "real-time speed"],
      [formatPercent(enginePercent), "current metric"],
      [formatDuration(engine.eta_seconds || progress.eta_seconds), "estimated remaining"]
    ] : [
      [lastScore === null ? "—" : lastScore.toFixed(1), "last overall score"],
      [lastVmaf === null ? "—" : lastVmaf.toFixed(1), "last standard VMAF"],
      [String(analyzedCount), "reports ready"],
      [String(pendingCount + Number(progress.waiting_content_count || 0)), complete ? "videos remaining" : "videos queued"]
    ];
    metricValues.forEach(function (metric) {
      var card = el("div", "monitor-metric");
      append(card, el("strong", "", metric[0]), el("span", "", metric[1]));
      metrics.appendChild(card);
    });
    section.appendChild(metrics);

    var overallWrap = el("div", "monitor-progress-wrap");
    var overallLabels = el("div", "monitor-progress-labels");
    append(
      overallLabels,
      el("span", "", analyzedCount + " analyzed of " + catalogCount + " videos"),
      el("span", "", formatPercent(overallPercent) + " of the library")
    );
    var overallTrack = el("div", "monitor-progress quality-progress");
    overallTrack.setAttribute("role", "progressbar");
    overallTrack.setAttribute("aria-label", "Library quality analysis progress");
    overallTrack.setAttribute("aria-valuemin", "0");
    overallTrack.setAttribute("aria-valuemax", "100");
    overallTrack.setAttribute("aria-valuenow", String(overallPercent));
    var overallFill = el("span");
    overallFill.style.width = formatPercent(overallPercent);
    overallTrack.appendChild(overallFill);
    append(overallWrap, overallLabels, overallTrack);
    section.appendChild(overallWrap);

    if (active) {
      var metricWrap = el("div", "monitor-progress-wrap quality-current-progress");
      var metricLabels = el("div", "monitor-progress-labels");
      var processedText = Number(engine.duration_seconds || 0) > 0
        ? formatDuration(engine.processed_seconds) + " / " + formatDuration(engine.duration_seconds)
        : formatPercent(enginePercent);
      append(
        metricLabels,
        el("span", "", "Current metric · " + (engine.phase || progress.phase || "measuring")),
        el("span", "", processedText)
      );
      var metricTrack = el("div", "monitor-progress is-overall");
      metricTrack.setAttribute("role", "progressbar");
      metricTrack.setAttribute("aria-label", "Current quality metric progress");
      metricTrack.setAttribute("aria-valuemin", "0");
      metricTrack.setAttribute("aria-valuemax", "100");
      metricTrack.setAttribute("aria-valuenow", String(enginePercent));
      var metricFill = el("span");
      metricFill.style.width = formatPercent(enginePercent);
      metricTrack.appendChild(metricFill);
      append(metricWrap, metricLabels, metricTrack);
      section.appendChild(metricWrap);

      if (frameTotal || Number(engine.scenes_detected || 0)) {
        var sceneWrap = el("div", "monitor-progress-wrap quality-scene-progress");
        var sceneLabels = el("div", "monitor-progress-labels");
        append(
          sceneLabels,
          el("span", "", frameTotal ? frameDone + " of " + frameTotal + " metric frames" : "Scene detection"),
          el("span", "", Number(engine.scenes_detected || 0) + " scenes detected")
        );
        var sceneTrack = el("div", "monitor-progress is-overall");
        sceneTrack.setAttribute("role", "progressbar");
        sceneTrack.setAttribute("aria-label", "Quality frame and scene progress");
        sceneTrack.setAttribute("aria-valuemin", "0");
        sceneTrack.setAttribute("aria-valuemax", "100");
        sceneTrack.setAttribute("aria-valuenow", String(framePercent));
        var sceneFill = el("span");
        sceneFill.style.width = formatPercent(framePercent);
        sceneTrack.appendChild(sceneFill);
        append(sceneWrap, sceneLabels, sceneTrack);
        section.appendChild(sceneWrap);
      }
    }

    var lower = el("div", "quality-monitor-lower");
    var facts = el("div", "category-facts quality-facts");
    [
      [formatNumber(progress.average_seconds_per_video, 1) + " sec", "average per video"],
      [active ? formatDuration(progress.elapsed_seconds) : (lastResult.analyzed_at ? formatDate(lastResult.analyzed_at, true) : "Not yet"), active ? "current run elapsed" : "last report"],
      [complete ? "Complete" : formatFinishTime(progress.estimated_finish_at), "estimated finish"],
      [Number(engine.scenes_detected || 0), "current scenes"]
    ].forEach(function (metric) {
      var card = el("div", "monitor-time-card");
      append(card, el("strong", "", metric[0]), el("span", "", metric[1]));
      facts.appendChild(card);
    });
    lower.appendChild(facts);

    var upcoming = Array.isArray(progress.upcoming) ? progress.upcoming : [];
    var queueSection = el("div", "monitor-upcoming quality-upcoming");
    queueSection.appendChild(el("h3", "", upcoming.length ? "Up next" : "Quality queue"));
    if (upcoming.length) {
      var drawer = el("details", "queue-drawer");
      drawer.open = qualityUiState.queueOpen;
      var queueSummary = el("summary", "", drawer.open ? "Hide quality queue" : "Browse all " + upcoming.length + " pending videos");
      var queueList = el("ol", "queue-full-list");
      queueList.start = active && queuePosition ? queuePosition + 1 : 1;
      upcoming.forEach(function (name) {
        var queueItem = el("li");
        queueItem.title = name;
        queueItem.appendChild(el("span", "", prettyVideoTitle(name)));
        queueList.appendChild(queueItem);
      });
      queueList.scrollTop = qualityUiState.queueScrollTop;
      queueList.addEventListener("scroll", function () { qualityUiState.queueScrollTop = queueList.scrollTop; }, { passive: true });
      drawer.addEventListener("toggle", function () {
        qualityUiState.queueOpen = drawer.open;
        queueSummary.textContent = drawer.open ? "Hide quality queue" : "Browse all " + upcoming.length + " pending videos";
      });
      append(drawer, queueSummary, queueList);
      queueSection.appendChild(drawer);
    } else {
      queueSection.appendChild(el("p", "monitor-none", complete ? "The quality queue is empty." : "The next quality job is being prepared."));
    }
    lower.appendChild(queueSection);
    section.appendChild(lower);

    var detailBar = el("div", "quality-monitor-details");
    var runDetails = el("details", "monitor-command quality-run-details");
    runDetails.open = qualityUiState.detailsOpen;
    var runSummary = el("summary", "", runDetails.open ? "Hide run details" : "Show run details");
    runDetails.addEventListener("toggle", function () {
      qualityUiState.detailsOpen = runDetails.open;
      runSummary.textContent = runDetails.open ? "Hide run details" : "Show run details";
    });
    var detailList = el("dl", "monitor-parameter-list quality-detail-list");
    [
      ["State", progress.state || "Unknown"],
      ["Phase", engine.phase || progress.phase || "Waiting"],
      ["Run started", formatDate(progress.run_started_at, true)],
      ["Item started", formatDate(progress.item_started_at, true)],
      ["Video ID", current.video_id || "—"],
      ["Cache key", current.cache_key || "—"]
    ].forEach(function (pair) { append(detailList, el("dt", "", pair[0]), el("dd", "", pair[1])); });
    append(runDetails, runSummary, detailList);
    detailBar.appendChild(runDetails);

    var analysisCommand = engine.command || engine.ffmpeg_command || (Array.isArray(engine.ffmpeg_args) ? engine.ffmpeg_args.join(" ") : "");
    if (analysisCommand) {
      var commandDetails = el("details", "monitor-command quality-command");
      commandDetails.open = qualityUiState.commandOpen;
      var commandSummary = el("summary", "", commandDetails.open ? "Hide analysis command" : "Show analysis command");
      var commandPre = el("pre");
      commandPre.appendChild(el("code", "", analysisCommand));
      commandPre.scrollTop = qualityUiState.commandScrollTop;
      commandPre.addEventListener("scroll", function () { qualityUiState.commandScrollTop = commandPre.scrollTop; }, { passive: true });
      commandDetails.addEventListener("toggle", function () {
        qualityUiState.commandOpen = commandDetails.open;
        commandSummary.textContent = commandDetails.open ? "Hide analysis command" : "Show analysis command";
      });
      append(commandDetails, commandSummary, commandPre);
      var copyButton = el("button", "copy-command", Date.now() < qualityUiState.copiedUntil ? "Copied ✓" : "Copy analysis command");
      copyButton.type = "button";
      copyButton.addEventListener("click", function () {
        copyButton.disabled = true;
        copyText(analysisCommand).then(function () {
          qualityUiState.copiedUntil = Date.now() + 2500;
          copyButton.textContent = "Copied ✓";
          window.setTimeout(function () {
            if (copyButton.isConnected) {
              copyButton.textContent = "Copy analysis command";
              copyButton.disabled = false;
            }
          }, 2500);
        }).catch(function () {
          qualityUiState.commandOpen = true;
          commandDetails.open = true;
          copyButton.textContent = "Select the command to copy";
          copyButton.disabled = false;
        });
      });
      append(detailBar, commandDetails, copyButton);
    }
    section.appendChild(detailBar);
    if (failed && progress.error) section.appendChild(el("p", "category-error", progress.error));
    if (qualityTelemetryStale) {
      section.appendChild(el("p", "category-error quality-stale-note", "The last quality overview is still displayed, but its newest telemetry refresh was unavailable."));
    }
    section.appendChild(el("p", "monitor-note", "Quality reports compare the encoded rendition with its source. Completed reports remain cached until that source version changes."));
    return section;
  }

  function refreshQualityMonitor() {
    if (currentVideoId()) return;
    var existing = document.getElementById("quality-monitor");
    var replacement = buildQualityMonitor();
    if (!replacement) {
      if (existing) existing.remove();
      return;
    }
    if (existing) {
      var oldQueue = existing.querySelector(".queue-full-list");
      var oldCommand = existing.querySelector(".quality-command pre");
      if (oldQueue) qualityUiState.queueScrollTop = oldQueue.scrollTop;
      if (oldCommand) qualityUiState.commandScrollTop = oldCommand.scrollTop;
      existing.replaceWith(replacement);
    } else if (catalog) {
      var anchor = document.getElementById("category-monitor") || document.getElementById("encode-monitor");
      if (anchor) anchor.insertAdjacentElement("afterend", replacement);
      else app.appendChild(replacement);
    }
    var newQueue = replacement.querySelector(".queue-full-list");
    var newCommand = replacement.querySelector(".quality-command pre");
    if (newQueue) newQueue.scrollTop = qualityUiState.queueScrollTop;
    if (newCommand) newCommand.scrollTop = qualityUiState.commandScrollTop;
  }

  function loadQualityProgress() {
    if (currentVideoId()) return;
    var requestId = ++qualityProgressRequestId;
    fetch("data/quality-analysis-progress.json?_=" + Date.now(), { cache: "no-store", credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) throw new Error("Quality telemetry request returned " + response.status);
        return response.json();
      })
      .then(function (data) {
        if (requestId !== qualityProgressRequestId) return;
        var previousAnalyzed = Number(qualityProgress && qualityProgress.analyzed_count || 0);
        qualityProgress = data;
        qualityTelemetryStale = false;
        refreshQualityMonitor();
        if (Number(data.analyzed_count || 0) !== previousAnalyzed) loadQualityIndex(true);
      })
      .catch(function () {
        if (requestId !== qualityProgressRequestId) return;
        qualityTelemetryStale = Boolean(qualityProgress || qualityIndex.updated_at);
        refreshQualityMonitor();
      });
  }

  function refreshVisibleCardQuality() {
    if (!catalog || currentVideoId()) return;
    var byId = {};
    catalog.items.forEach(function (item) { byId[item.id] = item; });
    document.querySelectorAll(".video-card[data-video-id]").forEach(function (card) {
      var item = byId[card.getAttribute("data-video-id")];
      var link = card.querySelector("a");
      var existing = card.querySelector(".card-quality");
      if (!item || !link || !existing) return;
      existing.replaceWith(buildCardQuality(item, link));
    });
  }

  function loadQualityIndex() {
    if (FEATURES.quality_analysis === false) return;
    var requestId = ++qualityIndexRequestId;
    fetch("data/quality-cards.json?_=" + Date.now(), { cache: "no-store", credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) throw new Error("Quality card summary request returned " + response.status);
        return response.json();
      })
      .then(function (data) {
        if (requestId !== qualityIndexRequestId) return;
        if (!data || !data.items || typeof data.items !== "object") return;
        qualityIndex = data;
        refreshVisibleCardQuality();
        refreshQualityMonitor();
      })
      .catch(function () {
        // Keep the last valid card summaries and monitor counts on transient failures.
      });
  }

  function loadEncodingProgress() {
    if (currentVideoId()) return;
    fetch("data/encode-progress.json?_=" + Date.now(), { cache: "no-store", credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) throw new Error("Telemetry request returned " + response.status);
        return response.json();
      })
      .then(function (data) {
        encodeProgress = data;
        refreshEncodingMonitor();
      })
      .catch(function () {
        if (!encodeProgress) refreshEncodingMonitor();
      });
  }

  function buildCardQuality(item, link) {
    var record = qualityRecordFor(item);
    var summary = record && record.summary && typeof record.summary === "object"
      ? record.summary
      : record || {};
    var score = qualityMetricValue(summary.score != null ? summary.score : record && record.score);
    var band = String(summary.band || record && record.band || "").trim();
    var block = el("section", "card-quality" + (record ? "" : " is-pending"));
    block.setAttribute("aria-label", record ? "Encoded quality scores" : "Encoded quality analysis pending");
    var head = el("div", "card-quality-head");
    var headingId = "card-quality-" + String(item.id).replace(/[^A-Za-z0-9_-]/g, "");
    head.id = headingId;
    append(
      head,
      el("span", "", "Encoded quality"),
      el("strong", "", record
        ? (score === null ? "Report ready" : score.toFixed(1)) + (band ? " · " + band : "")
        : "Analysis pending")
    );
    block.appendChild(head);
    if (link) link.setAttribute("aria-describedby", headingId);
    if (!record) {
      block.appendChild(el("p", "card-quality-pending", "Scores will appear here when the queued comparison finishes."));
      return block;
    }

    var metrics = el("dl", "card-quality-metrics");
    [
      ["VMAF", summary.vmaf_standard, 1, ""],
      ["SSIM", summary.ssim, 4, ""],
      ["PSNR", summary.psnr_y, 2, " dB"],
      ["pHash", summary.phash_similarity, 1, ""]
    ].forEach(function (metric) {
      var wrap = el("div", "card-quality-metric");
      append(
        wrap,
        el("dt", "", metric[0]),
        el("dd", "", metricDisplay(metric[1], metric[2], metric[3]))
      );
      metrics.appendChild(wrap);
    });
    block.appendChild(metrics);
    return block;
  }

  function buildCard(item, cardIndex) {
    var displayTitle = prettyVideoTitle(item.title || item.source_relative);
    var card = el("article", "video-card");
    card.setAttribute("data-video-id", item.id);
    var link = el("a");
    link.href = routeHref(item.id);
    link.setAttribute("aria-label", "Open " + displayTitle);
    link.addEventListener("click", function (event) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigate(item.id);
    });

    var poster = el("div", "card-poster");
    var image = el("img");
    image.className = "card-image";
    image.alt = "";
    image.loading = "eager";
    image.fetchPriority = cardIndex < 4 ? "high" : "auto";
    image.decoding = "async";
    function revealPoster() {
      image.classList.add("is-ready");
      poster.classList.add("is-ready");
    }
    image.addEventListener("load", revealPoster, { once: true });
    image.addEventListener("error", function () { poster.classList.add("is-ready"); }, { once: true });
    loadMediaAccess(item).then(function (access) {
      if (!image.isConnected) return;
      image.src = mediaAssetUrl(item, access, item.poster_url);
      if (image.complete) revealPoster();
    });
    append(poster,
      image,
      el("span", "card-stream", "PLAY · " + ((item.hls_variants[0] || {}).name || "HLS")),
      el("span", "card-duration", formatDuration(item.duration_seconds))
    );

    var body = el("div", "card-body");
    var title = el("h2", "card-title", displayTitle);
    title.title = displayTitle;
    var path = el("p", "card-path", item.source_relative);
    path.title = item.source_relative;
    var tagSources = el("div", "card-tag-sources");
    var analyzed = analyzedActivitiesFor(item);
    var record = visualRecordFor(item);
    var detectedRow = el("div", "card-tag-row is-analysis");
    detectedRow.appendChild(el("span", "card-tag-label", "✦ Video analysis"));
    var detectedTags = el("div", "card-tags");
    if (analyzed.length) {
      analyzed.slice(0, 3).forEach(function (activity) {
        var chip = el("span", "category-chip is-visual source-" + activity.source, activity.label + (confidenceText(activity) ? " · " + confidenceText(activity) : ""));
        chip.title = analysisSourceLabel(activity) + (confidenceText(activity) ? " with " + confidenceText(activity) + " model confidence" : "");
        detectedTags.appendChild(chip);
      });
    } else {
      detectedTags.appendChild(el("span", "tag-empty", record ? "No confident detections" : "Analysis pending"));
    }
    detectedRow.appendChild(detectedTags);
    tagSources.appendChild(detectedRow);

    var filenameTags = filenameActivitiesFor(item);
    var filenameRow = el("div", "card-tag-row is-filename");
    filenameRow.appendChild(el("span", "card-tag-label", "Aa Filename hints"));
    var filenameTagList = el("div", "card-tags");
    if (filenameTags.length) {
      filenameTags.slice(0, 3).forEach(function (activity) {
        var chip = el("span", "category-chip is-filename", activity.label);
        chip.title = "Unverified hint inferred only from the source filename";
        filenameTagList.appendChild(chip);
      });
    } else {
      filenameTagList.appendChild(el("span", "tag-empty", "No filename hints"));
    }
    filenameRow.appendChild(filenameTagList);
    tagSources.appendChild(filenameRow);
    var length = durationClass(item);
    var lengthTag = el("div", "card-length-row");
    lengthTag.appendChild(el("span", "length-chip length-" + length.key, length.label + " · " + length.description));
    var quality = FEATURES.quality_analysis === false ? null : buildCardQuality(item, link);
    var facts = el("div", "card-facts");
    var video = item.video_streams[0] || {};
    append(facts,
      el("span", "chip", resolution(item)),
      el("span", "chip", titleCaseCodec(video.codec_name)),
      el("span", "chip", formatBytes(item.size_bytes)),
      item.uploaded_at ? el("span", "chip", "Uploaded " + formatDate(item.uploaded_at, false)) : null
    );
    append(body, title, path, quality, tagSources, lengthTag, facts);
    append(link, poster, body);
    card.appendChild(link);
    var shareButton = buildShareButton(item, "card-share-button", "Share ↗");
    if (shareButton) card.appendChild(shareButton);
    return card;
  }

  function filteredItems() {
    var query = libraryState.query.trim().toLocaleLowerCase();
    var items = catalog.items.filter(function (item) {
      var activities = activitiesFor(item);
      var filterActivities = activitiesForSource(item, libraryState.tagSource);
      var length = durationClass(item);
      var searchable = [item.title, item.source_relative, item.format_long_name || "", length.label, length.description]
        .concat(activities.map(function (activity) { return activity.label; }))
        .join(" ")
        .toLocaleLowerCase();
      var matchesQuery = !query || searchable.indexOf(query) !== -1;
      var itemTagKeys = filterActivities.map(function (activity) { return activity.key; });
      var matchesTags = !libraryState.tags.length || (libraryState.tagMode === "any"
        ? libraryState.tags.some(function (key) { return itemTagKeys.indexOf(key) !== -1; })
        : libraryState.tags.every(function (key) { return itemTagKeys.indexOf(key) !== -1; }));
      var matchesLength = libraryState.length === "all" || length.key === libraryState.length;
      return matchesQuery && matchesTags && matchesLength;
    });

    items.sort(function (a, b) {
      if (libraryState.sort === "uploaded-newest" || libraryState.sort === "uploaded-oldest") {
        var direction = libraryState.sort === "uploaded-oldest" ? 1 : -1;
        var aSequence = Number(a.upload_sequence) || 0;
        var bSequence = Number(b.upload_sequence) || 0;
        if (aSequence && bSequence && aSequence !== bSequence) return (aSequence - bSequence) * direction;
        var uploadOrder = String(a.uploaded_at || a.modified_at).localeCompare(String(b.uploaded_at || b.modified_at));
        if (uploadOrder) return uploadOrder * direction;
      }
      if (libraryState.sort === "oldest") return String(a.modified_at).localeCompare(String(b.modified_at));
      if (libraryState.sort === "name") return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
      if (libraryState.sort === "activity") {
        var activityOrder = activitiesFor(a)[0].label.localeCompare(activitiesFor(b)[0].label, undefined, { sensitivity: "base" });
        return activityOrder || a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
      }
      if (libraryState.sort === "shortest") return Number(a.duration_seconds) - Number(b.duration_seconds);
      if (libraryState.sort === "longest") return Number(b.duration_seconds) - Number(a.duration_seconds);
      if (libraryState.sort === "size") return Number(b.size_bytes) - Number(a.size_bytes);
      return String(b.modified_at).localeCompare(String(a.modified_at));
    });
    return items;
  }

  function randomizeIds(items) {
    var ids = items.map(function (item) { return item.id; });
    for (var index = ids.length - 1; index > 0; index -= 1) {
      var swapIndex = Math.floor(Math.random() * (index + 1));
      var temporary = ids[index];
      ids[index] = ids[swapIndex];
      ids[swapIndex] = temporary;
    }
    return ids;
  }

  function matchingSignature(items) {
    return items.map(function (item) { return item.id; }).sort().join("|");
  }

  function ensureShuffleOrder(currentId) {
    var items = filteredItems();
    var signature = matchingSignature(items);
    var currentPosition = shuffleState.order.indexOf(currentId);
    if (!shuffleState.active || shuffleState.signature !== signature || currentPosition === -1) {
      var order = randomizeIds(items);
      var incomingPosition = order.indexOf(currentId);
      if (incomingPosition > 0) {
        order.splice(incomingPosition, 1);
        order.unshift(currentId);
      }
      shuffleState.active = true;
      shuffleState.order = order;
      shuffleState.position = Math.max(0, order.indexOf(currentId));
      shuffleState.signature = signature;
    } else {
      shuffleState.position = currentPosition;
    }
    return shuffleState.order;
  }

  function startShufflePlayback() {
    var items = filteredItems();
    if (!items.length) return;
    shuffleState.active = true;
    shuffleState.order = randomizeIds(items);
    shuffleState.position = 0;
    shuffleState.signature = matchingSignature(items);
    navigate(shuffleState.order[0], { shuffle: true });
  }

  function shuffleNeighbor(item, direction) {
    var order = ensureShuffleOrder(item.id);
    if (order.length < 2) return null;
    var position = order.indexOf(item.id);
    var nextPosition = (position + direction + order.length) % order.length;
    return catalog.items.find(function (entry) { return entry.id === order[nextPosition]; }) || null;
  }

  function goToShuffleNeighbor(item, direction) {
    var target = shuffleNeighbor(item, direction);
    if (!target) return false;
    shuffleState.position = shuffleState.order.indexOf(target.id);
    navigate(target.id, { shuffle: true });
    return true;
  }

  function detailSequence(item) {
    var items = filteredItems();
    if (items.some(function (entry) { return entry.id === item.id; })) return items;
    return catalog.items.slice().sort(function (a, b) {
      return String(b.modified_at).localeCompare(String(a.modified_at));
    });
  }

  function pageNumbers(current, total) {
    var values = [1, total, current - 2, current - 1, current, current + 1, current + 2]
      .filter(function (value) { return value >= 1 && value <= total; })
      .sort(function (a, b) { return a - b; });
    return values.filter(function (value, index) { return index === 0 || value !== values[index - 1]; });
  }

  function renderPagination(paginations, totalItems, pageCount, grid, note, shuffleButton) {
    paginations = Array.isArray(paginations) ? paginations : [paginations];
    paginations.forEach(function (pagination) {
      pagination.replaceChildren();
      pagination.hidden = pageCount <= 1;
    });
    if (pageCount <= 1) return;

    function changePage(page) {
      libraryState.page = Math.min(pageCount, Math.max(1, page));
      syncLibraryUrl();
      renderGrid(grid, note, paginations, shuffleButton);
      note.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    paginations.forEach(function (pagination, paginationIndex) {
      var previous = el("button", "pager-step", "← Previous");
      previous.type = "button";
      previous.disabled = libraryState.page === 1;
      previous.addEventListener("click", function () { changePage(libraryState.page - 1); });
      pagination.appendChild(previous);

      var numbers = el("div", "pager-numbers");
      var shown = pageNumbers(libraryState.page, pageCount);
      shown.forEach(function (page, index) {
        if (index && page - shown[index - 1] > 1) numbers.appendChild(el("span", "pager-gap", "…"));
        var button = el("button", "pager-page", page);
        button.type = "button";
        button.setAttribute("aria-label", "Go to page " + page);
        if (page === libraryState.page) {
          button.classList.add("is-current");
          button.setAttribute("aria-current", "page");
        }
        button.addEventListener("click", function () { changePage(page); });
        numbers.appendChild(button);
      });
      pagination.appendChild(numbers);

      var next = el("button", "pager-step", "Next →");
      next.type = "button";
      next.disabled = libraryState.page === pageCount;
      next.addEventListener("click", function () { changePage(libraryState.page + 1); });
      pagination.appendChild(next);
      pagination.setAttribute(
        "aria-label",
        (paginationIndex === 0 ? "Video pages above results" : "Video pages below results") +
          " · " + totalItems + " matching videos"
      );
    });
  }

  function renderGrid(grid, note, paginations, shuffleButton) {
    var items = filteredItems();
    var pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    libraryState.page = Math.min(pageCount, Math.max(1, libraryState.page));
    syncLibraryUrl();
    var start = (libraryState.page - 1) * PAGE_SIZE;
    var visibleItems = items.slice(start, start + PAGE_SIZE);
    grid.replaceChildren();
    note.textContent = items.length
      ? "Showing " + (start + 1) + "–" + (start + visibleItems.length) + " of " + items.length + " matching videos · Page " + libraryState.page + " of " + pageCount
      : "0 of " + catalog.items.length + " videos";
    if (shuffleButton) {
      shuffleButton.disabled = !items.length;
      shuffleButton.querySelector("strong").textContent = items.length
        ? "Shuffle " + items.length + (items.length === 1 ? " match" : " matches")
        : "Nothing to shuffle";
    }

    if (!items.length) {
      var empty = el("div", "empty-state");
      append(empty, el("h2", "", "No matching videos"), el("p", "", "Try another search, tag combination, or duration."));
      grid.appendChild(empty);
      paginations.forEach(function (pagination) {
        pagination.replaceChildren();
        pagination.hidden = true;
      });
      return;
    }
    visibleItems.forEach(function (item, cardIndex) { grid.appendChild(buildCard(item, cardIndex)); });
    renderPagination(paginations, items.length, pageCount, grid, note, shuffleButton);
  }

  function renderLibrary() {
    destroyPlayer();
    document.title = brandText("gallery_name", "Video Gallery");
    app.replaceChildren();
    app.appendChild(buildHero(catalog.items));
    if (LIVE_ENABLED) {
      var initialLivePanel = buildLivePanel();
      app.appendChild(initialLivePanel);
      updateLivePanel(liveStatus || normalizeLiveStatus({ state: "offline" }));
    }

    if (!catalog.items.length) {
      var empty = el("section", "empty-state");
      append(empty,
        el("h2", "", brandText("empty_title", "The library is ready")),
        el("p", "", brandText("empty_body", "New videos are being prepared. Check back soon."))
      );
      app.appendChild(empty);
      if (FEATURES.encoder_status) app.appendChild(buildEncodingMonitor());
      if (FEATURES.content_analysis) app.appendChild(buildCategoryMonitor());
      if (qualityMonitorVisible()) app.appendChild(buildQualityMonitor());
      return;
    }

    var toolbar = el("section", "toolbar");
    toolbar.setAttribute("aria-label", "Library controls");
    var searchWrap = el("label", "search-wrap");
    var search = el("input");
    search.type = "search";
    search.placeholder = "Search " + brandText("video_plural", "videos");
    search.setAttribute("aria-label", "Search videos");
    search.value = libraryState.query;
    searchWrap.appendChild(search);

    var tagCounts = { all: {}, visual: {}, filename: {} };
    function countTags(bucket, tags) {
      var seen = {};
      tags.forEach(function (tag) {
        if (!tag || !tag.key || seen[tag.key]) return;
        seen[tag.key] = true;
        bucket[tag.key] = (bucket[tag.key] || 0) + 1;
      });
    }
    catalog.items.forEach(function (item) {
      countTags(tagCounts.all, activitiesFor(item));
      countTags(tagCounts.visual, analyzedActivitiesFor(item));
      countTags(tagCounts.filename, filenameActivitiesFor(item));
    });
    var activeTagCounts = tagCounts[libraryState.tagSource];

    var tagFilter = el("details", "tag-filter");
    tagFilter.open = tagDrawerOpen;
    var tagSummary = el("summary");
    function updateTagSummary() {
      var sourceLabel = libraryState.tagSource === "visual" ? "visual detections" : (libraryState.tagSource === "filename" ? "filename hints" : "content tags");
      if (!libraryState.tags.length) tagSummary.textContent = "All " + sourceLabel;
      else if (libraryState.tags.length === 1) {
        var single = CONTENT_TAGS.find(function (tag) { return tag.key === libraryState.tags[0]; });
        tagSummary.textContent = (single ? single.label : "1 tag") + " · " + sourceLabel;
      } else {
        tagSummary.textContent = libraryState.tags.length + " " + sourceLabel + " · match " + libraryState.tagMode;
      }
    }
    updateTagSummary();
    tagFilter.appendChild(tagSummary);
    var tagPanel = el("div", "tag-panel");
    var tagPanelTop = el("div", "tag-panel-top");
    var sourceLabel = el("label", "tag-mode tag-source-select");
    sourceLabel.appendChild(el("span", "", "Trust source"));
    var tagSource = el("select");
    [["all", "Any source"], ["visual", "Visual analysis only"], ["filename", "Filename hints only"]].forEach(function (choice) {
      var option = el("option", "", choice[1]);
      option.value = choice[0];
      option.selected = choice[0] === libraryState.tagSource;
      tagSource.appendChild(option);
    });
    sourceLabel.appendChild(tagSource);
    var modeLabel = el("label", "tag-mode");
    modeLabel.appendChild(el("span", "", "Selected tags"));
    var tagMode = el("select");
    [["all", "Match all"], ["any", "Match any"]].forEach(function (choice) {
      var option = el("option", "", choice[1]);
      option.value = choice[0];
      option.selected = choice[0] === libraryState.tagMode;
      tagMode.appendChild(option);
    });
    modeLabel.appendChild(tagMode);
    var clearTags = el("button", "clear-tags", "Clear");
    clearTags.type = "button";
    clearTags.disabled = !libraryState.tags.length;
    append(tagPanelTop, sourceLabel, modeLabel, clearTags);
    tagPanel.appendChild(tagPanelTop);
    var sourceNote = libraryState.tagSource === "visual"
      ? "✦ Visual analysis reads cached frames. It is the stronger automated signal, but model detections can still be wrong."
      : (libraryState.tagSource === "filename"
        ? "Aa Filename hints are text matches only. They have not been verified against the video."
        : "Choose Visual analysis only when you want the more trustworthy automated signal; filename hints remain clearly separate.");
    tagPanel.appendChild(el("p", "tag-source-note source-" + libraryState.tagSource, sourceNote));

    var tagGroups = CONTENT_TAGS.map(function (tag) { return tag.group; }).filter(function (group, index, groups) {
      return group && groups.indexOf(group) === index;
    });
    tagGroups.forEach(function (groupName) {
      var available = CONTENT_TAGS.filter(function (tag) {
        return tag.group === groupName && ((activeTagCounts[tag.key] || 0) > 0 || libraryState.tags.indexOf(tag.key) !== -1);
      });
      if (!available.length) return;
      var group = el("fieldset", "tag-group");
      group.appendChild(el("legend", "", groupName));
      available.forEach(function (tag) {
        var label = el("label", "tag-choice");
        var checkbox = el("input");
        checkbox.type = "checkbox";
        checkbox.value = tag.key;
        checkbox.checked = libraryState.tags.indexOf(tag.key) !== -1;
        append(label, checkbox, el("span", "", tag.label), el("small", "", activeTagCounts[tag.key] || 0));
        checkbox.addEventListener("change", function () {
          if (checkbox.checked && libraryState.tags.indexOf(tag.key) === -1) libraryState.tags.push(tag.key);
          if (!checkbox.checked) libraryState.tags = libraryState.tags.filter(function (key) { return key !== tag.key; });
          libraryState.page = 1;
          clearTags.disabled = !libraryState.tags.length;
          updateTagSummary();
          renderGrid(grid, note, paginations, shuffleButton);
        });
        group.appendChild(label);
      });
      tagPanel.appendChild(group);
    });
    tagMode.addEventListener("change", function () {
      libraryState.tagMode = tagMode.value;
      libraryState.page = 1;
      updateTagSummary();
      renderGrid(grid, note, paginations, shuffleButton);
    });
    tagSource.addEventListener("change", function () {
      libraryState.tagSource = tagSource.value;
      libraryState.page = 1;
      renderLibrary();
    });
    clearTags.addEventListener("click", function () {
      libraryState.tags = [];
      libraryState.page = 1;
      tagPanel.querySelectorAll('input[type="checkbox"]').forEach(function (checkbox) { checkbox.checked = false; });
      clearTags.disabled = true;
      updateTagSummary();
      renderGrid(grid, note, paginations, shuffleButton);
    });
    tagFilter.addEventListener("toggle", function () { tagDrawerOpen = tagFilter.open; });
    tagFilter.appendChild(tagPanel);

    var length = el("select");
    length.setAttribute("aria-label", "Filter by video duration");
    [
      ["all", "Any duration"],
      ["short", "Short · under 5 min"],
      ["medium", "Medium · 5–20 min"],
      ["long", "Long · 20+ min"]
    ].forEach(function (choice) {
      var option = el("option", "", choice[1]);
      option.value = choice[0];
      if (choice[0] === libraryState.length) option.selected = true;
      length.appendChild(option);
    });

    var sort = el("select");
    sort.setAttribute("aria-label", "Sort videos");
    [
      ["newest", "Recently modified"],
      ["oldest", "Oldest modified"],
      ["uploaded-newest", "Recently uploaded"],
      ["uploaded-oldest", "First uploaded"],
      ["name", "Title A–Z"],
      ["activity", "Activity A–Z"],
      ["shortest", "Shortest first"],
      ["longest", "Longest first"],
      ["size", "Largest first"]
    ].forEach(function (choice) {
      var option = el("option", "", choice[1]);
      option.value = choice[0];
      if (choice[0] === libraryState.sort) option.selected = true;
      sort.appendChild(option);
    });
    var shuffleButton = el("button", "shuffle-button");
    shuffleButton.type = "button";
    shuffleButton.title = "Play every matching video once in a random order";
    shuffleButton.setAttribute("aria-label", "Shuffle play the matching videos");
    append(shuffleButton, el("span", "shuffle-icon", "⤨"), el("strong", "", "Shuffle matches"));
    shuffleButton.addEventListener("click", startShufflePlayback);
    append(toolbar, searchWrap, tagFilter, length, sort, shuffleButton);
    app.appendChild(toolbar);

    var analyzerSummary = Number(contentIndex.analyzed_count || 0)
      ? contentIndex.analyzed_count + " visually analyzed · " + Number(contentIndex.pending_count || 0) + " waiting"
      : "Visual tags begin after encoding is idle";
    var sourceGuidance = libraryState.tagSource === "visual" ? "Filtering visual detections only" : (libraryState.tagSource === "filename" ? "Filtering unverified filename hints only" : "Filtering both sources");
    var guidance = el("p", "filter-guidance", analyzerSummary + " · " + sourceGuidance + " · Shuffle uses the active filters · Short under 5 min · Medium 5–20 min · Long 20+ min");
    app.appendChild(guidance);
    var note = el("p", "results-note");
    var grid = el("section", "video-grid");
    grid.setAttribute("aria-label", "Videos");
    var paginationTop = el("nav", "pagination pagination-top");
    var paginationBottom = el("nav", "pagination pagination-bottom");
    var paginations = [paginationTop, paginationBottom];
    append(app, note, paginationTop, grid, paginationBottom);

    search.addEventListener("input", function () {
      libraryState.query = search.value;
      libraryState.page = 1;
      renderGrid(grid, note, paginations, shuffleButton);
    });
    length.addEventListener("change", function () {
      libraryState.length = length.value;
      libraryState.page = 1;
      renderGrid(grid, note, paginations, shuffleButton);
    });
    sort.addEventListener("change", function () {
      libraryState.sort = sort.value;
      libraryState.page = 1;
      renderGrid(grid, note, paginations, shuffleButton);
    });
    renderGrid(grid, note, paginations, shuffleButton);
    if (FEATURES.encoder_status) app.appendChild(buildEncodingMonitor());
    if (FEATURES.content_analysis) app.appendChild(buildCategoryMonitor());
    if (qualityMonitorVisible()) app.appendChild(buildQualityMonitor());
  }

  function addStat(list, label, value) {
    var wrap = el("div", "stat");
    append(wrap, el("dt", "", label), el("dd", "", value || "Unknown"));
    list.appendChild(wrap);
  }

  function buildContentSignals(item) {
    var section = el("section", "section content-signals");
    var head = el("div", "section-head");
    append(head,
      el("h2", "", "Content signals"),
      el("p", "", "What the video analysis saw versus what the filename merely suggests")
    );
    section.appendChild(head);

    var grid = el("div", "signal-grid");
    var analyzed = analyzedActivitiesFor(item);
    var record = visualRecordFor(item);
    var analysisCard = el("article", "signal-card signal-analysis");
    var analysisHead = el("div", "signal-card-head");
    append(analysisHead,
      el("div", "", "✦ Visual category analysis"),
      el("span", "signal-trust is-stronger", record ? "Stronger automated signal" : "Pending")
    );
    analysisCard.appendChild(analysisHead);
    analysisCard.appendChild(el("p", "signal-explainer", record
      ? "Detected from cached frames sampled across this video. Confidence is shown for each model result; automated detections are useful, not guaranteed."
      : "This video is still waiting for frame analysis. Filename hints below are available in the meantime."));
    var analysisTags = el("div", "signal-tags");
    if (analyzed.length) {
      analyzed.forEach(function (tag) {
        var chip = el("span", "signal-chip source-" + tag.source);
        append(chip,
          el("strong", "", tag.label),
          el("small", "", analysisSourceLabel(tag) + (confidenceText(tag) ? " · " + confidenceText(tag) + " confidence" : ""))
        );
        var coverage = Number(tag.coverage);
        chip.title = Number.isFinite(coverage) && coverage > 0
          ? "Evidence appeared in " + Math.round(coverage * 100) + "% of sampled frames"
          : analysisSourceLabel(tag);
        analysisTags.appendChild(chip);
      });
    } else {
      analysisTags.appendChild(el("p", "signal-empty", record ? "No category passed the confidence threshold." : "Visual analysis pending."));
    }
    analysisCard.appendChild(analysisTags);

    var filenameCard = el("article", "signal-card signal-filename");
    var filenameHead = el("div", "signal-card-head");
    append(filenameHead,
      el("div", "", "Aa Filename hints"),
      el("span", "signal-trust is-unverified", "Unverified text only")
    );
    filenameCard.appendChild(filenameHead);
    filenameCard.appendChild(el("p", "signal-explainer", "Matched from words in the original filename. These hints are useful for finding clips, but they do not prove the activity appears in the video."));
    var filenameTags = el("div", "signal-tags");
    var hints = filenameActivitiesFor(item);
    if (hints.length) {
      hints.forEach(function (tag) {
        var chip = el("span", "signal-chip is-filename");
        append(chip, el("strong", "", tag.label), el("small", "", "Filename match · not verified"));
        filenameTags.appendChild(chip);
      });
    } else {
      filenameTags.appendChild(el("p", "signal-empty", "No category words were recognized in the filename."));
    }
    filenameCard.appendChild(filenameTags);
    append(grid, analysisCard, filenameCard);
    section.appendChild(grid);
    return section;
  }

  function qualityMetricValue(value) {
    if (value === null || value === undefined || value === "") return null;
    if (value && typeof value === "object") {
      var keys = ["mean", "average", "score", "weighted_mean", "value", "p50", "median"];
      for (var index = 0; index < keys.length; index += 1) {
        var raw = value[keys[index]];
        if (raw === null || raw === undefined || raw === "") continue;
        var nested = Number(raw);
        if (Number.isFinite(nested)) return nested;
      }
      return null;
    }
    var numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  }

  function qualityMetricObject(report, aliases) {
    var sources = [
      report && report.metrics,
      report && report.summary,
      report && report.summary && report.summary.metrics,
      report && report.overall && report.overall.metrics,
      report
    ];
    for (var sourceIndex = 0; sourceIndex < sources.length; sourceIndex += 1) {
      var source = sources[sourceIndex];
      if (!source || typeof source !== "object") continue;
      for (var aliasIndex = 0; aliasIndex < aliases.length; aliasIndex += 1) {
        if (Object.prototype.hasOwnProperty.call(source, aliases[aliasIndex])) return source[aliases[aliasIndex]];
      }
    }
    return null;
  }

  function qualityPointMetric(point, aliases) {
    if (!point || typeof point !== "object") return null;
    var sources = [point.metrics, point];
    for (var sourceIndex = 0; sourceIndex < sources.length; sourceIndex += 1) {
      var source = sources[sourceIndex];
      if (!source || typeof source !== "object") continue;
      for (var aliasIndex = 0; aliasIndex < aliases.length; aliasIndex += 1) {
        if (Object.prototype.hasOwnProperty.call(source, aliases[aliasIndex])) {
          return qualityMetricValue(source[aliases[aliasIndex]]);
        }
      }
    }
    return null;
  }

  function qualityPointTime(point, fallback) {
    var keys = ["time_seconds", "timestamp_seconds", "timestamp", "time", "pts_time", "start_seconds", "start"];
    for (var index = 0; index < keys.length; index += 1) {
      var value = Number(point && point[keys[index]]);
      if (Number.isFinite(value)) return Math.max(0, value);
    }
    return Math.max(0, Number(fallback) || 0);
  }

  function metricDisplay(value, decimals, suffix) {
    var numeric = qualityMetricValue(value);
    return numeric === null ? "—" : numeric.toFixed(decimals) + (suffix || "");
  }

  function metricDetail(value, decimals, suffix) {
    if (!value || typeof value !== "object") return "";
    var bits = [];
    [["p5", "P5"], ["p10", "P10"], ["worst_decile", "Worst decile"], ["min", "Minimum"], ["minimum", "Minimum"]].forEach(function (pair) {
      var raw = value[pair[0]];
      if (raw === null || raw === undefined || raw === "") return;
      var number = Number(raw);
      if (Number.isFinite(number)) {
        if (bits.length < 2) bits.push(pair[1] + " " + number.toFixed(decimals) + (suffix || ""));
      }
    });
    return bits.join(" · ");
  }

  function reportTimeline(report) {
    var values = report.timeline || report.samples || report.frames || report.quality_over_time || [];
    if (values && !Array.isArray(values)) values = values.samples || values.frames || values.points || [];
    if (!Array.isArray(values)) return [];
    return values.map(function (point, index) {
      return {
        source: point,
        time: qualityPointTime(point, index),
        composite: qualityPointMetric(point, ["composite", "score", "overall_score"]),
        vmaf: qualityPointMetric(point, ["vmaf", "vmaf_standard", "standard_vmaf", "libvmaf"]),
        phone: qualityPointMetric(point, ["vmaf_phone", "phone_vmaf", "vmaf_mobile"]),
        ssim: qualityPointMetric(point, ["ssim", "ssim_y"]),
        psnr: qualityPointMetric(point, ["psnr", "psnr_y"]),
        phash: qualityPointMetric(point, ["phash", "phash_similarity"]),
        temporalPhash: qualityPointMetric(point, ["temporal_phash", "temporal_consistency"])
      };
    }).filter(function (point) {
      return point.composite !== null || point.vmaf !== null;
    }).map(function (point) {
      if (point.composite === null) point.composite = point.vmaf;
      return point;
    }).sort(function (a, b) { return a.time - b.time; });
  }

  function downsampleQualityPoints(points, limit) {
    if (points.length <= limit) return points;
    var result = [points[0]];
    var bucketCount = limit - 2;
    for (var bucket = 0; bucket < bucketCount; bucket += 1) {
      var start = 1 + Math.floor(bucket * (points.length - 2) / bucketCount);
      var end = 1 + Math.floor((bucket + 1) * (points.length - 2) / bucketCount);
      var selected = points[start];
      for (var index = start + 1; index < Math.max(start + 1, end); index += 1) {
        if (points[index] && points[index].composite < selected.composite) selected = points[index];
      }
      if (selected) result.push(selected);
    }
    result.push(points[points.length - 1]);
    return result;
  }

  function mediaSeekTarget(video, seconds) {
    if (QUALITY_EXPLORER && QUALITY_EXPLORER.seekTarget) {
      return QUALITY_EXPLORER.seekTarget(seconds, video.duration);
    }
    // Leave native range clamping in place if the optional report module is absent.
    var target = Number(seconds);
    return Number.isFinite(target) ? Math.max(0, target) : 0;
  }

  function seekVideo(video, seconds) {
    var seek = function () {
      video.currentTime = mediaSeekTarget(video, seconds);
      video.focus({ preventScroll: true });
      var playback = video.play();
      if (playback && typeof playback.catch === "function") playback.catch(function () {});
    };
    if (video.readyState >= 1) seek();
    else video.addEventListener("loadedmetadata", seek, { once: true });
    video.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function svgNode(tag, attributes) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attributes || {}).forEach(function (name) { node.setAttribute(name, String(attributes[name])); });
    return node;
  }

  function buildQualityTimeline(report, video) {
    var allPoints = reportTimeline(report);
    if (allPoints.length < 2) return null;
    var points = downsampleQualityPoints(allPoints, 500);
    var section = el("div", "quality-timeline-wrap");
    var legend = el("div", "quality-chart-legend");
    append(
      legend,
      el("span", "quality-legend-composite", "Overall score"),
      el("span", "quality-legend-standard", "Standard VMAF"),
      points.some(function (point) { return point.phone !== null; }) ? el("span", "quality-legend-phone", "Phone VMAF · informational") : null
    );
    section.appendChild(legend);

    var chart = el("div", "quality-chart");
    chart.tabIndex = 0;
    chart.setAttribute("role", "group");
    chart.setAttribute("aria-label", "Quality over time. Use left and right arrows to inspect points and Enter to play from the selected time.");
    var svg = svgNode("svg", { viewBox: "0 0 1000 260", preserveAspectRatio: "none", "aria-hidden": "true" });
    var plotTop = 18;
    var plotBottom = 224;
    var plotLeft = 12;
    var plotRight = 988;
    [0, 25, 50, 75, 100].forEach(function (score) {
      var y = plotBottom - (score / 100) * (plotBottom - plotTop);
      svg.appendChild(svgNode("line", { x1: plotLeft, y1: y, x2: plotRight, y2: y, class: "quality-grid-line" }));
    });
    var maximumTime = Math.max(1, points[points.length - 1].time);
    function xFor(point) { return plotLeft + point.time / maximumTime * (plotRight - plotLeft); }
    function yFor(value) { return plotBottom - Math.max(0, Math.min(100, Number(value) || 0)) / 100 * (plotBottom - plotTop); }
    var compositeLine = svgNode("polyline", {
      points: points.map(function (point) { return xFor(point).toFixed(2) + "," + yFor(point.composite).toFixed(2); }).join(" "),
      class: "quality-line quality-line-composite"
    });
    svg.appendChild(compositeLine);
    var standardPoints = points.filter(function (point) { return point.vmaf !== null; });
    if (standardPoints.length > 1) {
      svg.appendChild(svgNode("polyline", {
        points: standardPoints.map(function (point) { return xFor(point).toFixed(2) + "," + yFor(point.vmaf).toFixed(2); }).join(" "),
        class: "quality-line quality-line-standard"
      }));
    }
    var phonePoints = points.filter(function (point) { return point.phone !== null; });
    if (phonePoints.length > 1) {
      svg.appendChild(svgNode("polyline", {
        points: phonePoints.map(function (point) { return xFor(point).toFixed(2) + "," + yFor(point.phone).toFixed(2); }).join(" "),
        class: "quality-line quality-line-phone"
      }));
    }
    var cursor = svgNode("line", { x1: plotLeft, y1: plotTop, x2: plotLeft, y2: plotBottom, class: "quality-chart-cursor" });
    var marker = svgNode("circle", { cx: plotLeft, cy: yFor(points[0].composite), r: 6, class: "quality-chart-marker" });
    append(svg, cursor, marker);
    chart.appendChild(svg);
    var readout = el("div", "quality-chart-readout");
    chart.appendChild(readout);
    section.appendChild(chart);
    var axis = el("div", "quality-chart-axis");
    append(axis, el("span", "", "0:00"), el("span", "", formatDuration(maximumTime)));
    section.appendChild(axis);

    var selectedIndex = 0;
    function updateSelection(index) {
      selectedIndex = Math.max(0, Math.min(points.length - 1, index));
      var point = points[selectedIndex];
      var x = xFor(point);
      cursor.setAttribute("x1", x);
      cursor.setAttribute("x2", x);
      marker.setAttribute("cx", x);
      marker.setAttribute("cy", yFor(point.composite));
      var values = [
        formatDuration(point.time),
        "Overall " + point.composite.toFixed(1)
      ];
      if (point.vmaf !== null) values.push("VMAF " + point.vmaf.toFixed(1));
      if (point.phone !== null) values.push("Phone " + point.phone.toFixed(1));
      if (point.ssim !== null) values.push("SSIM " + point.ssim.toFixed(4));
      if (point.psnr !== null) values.push("PSNR " + point.psnr.toFixed(2) + " dB");
      if (point.phash !== null) values.push("pHash " + point.phash.toFixed(1));
      if (point.temporalPhash !== null) values.push("Temporal pHash " + point.temporalPhash.toFixed(1));
      readout.textContent = values.join(" · ") + " · click to play";
      chart.setAttribute("aria-label", values.join(", ") + ". Press Enter to play from this point.");
    }
    function nearestIndex(clientX) {
      var bounds = chart.getBoundingClientRect();
      var ratio = Math.max(0, Math.min(1, (clientX - bounds.left) / Math.max(1, bounds.width)));
      var target = ratio * maximumTime;
      var bestIndex = 0;
      var bestDistance = Infinity;
      points.forEach(function (point, index) {
        var distance = Math.abs(point.time - target);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      });
      return bestIndex;
    }
    chart.addEventListener("pointermove", function (event) { updateSelection(nearestIndex(event.clientX)); });
    chart.addEventListener("click", function (event) {
      updateSelection(nearestIndex(event.clientX));
      seekVideo(video, points[selectedIndex].time);
    });
    chart.addEventListener("keydown", function (event) {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
        event.preventDefault();
        if (event.key === "Home") updateSelection(0);
        else if (event.key === "End") updateSelection(points.length - 1);
        else updateSelection(selectedIndex + (event.key === "ArrowRight" ? 1 : -1));
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        seekVideo(video, points[selectedIndex].time);
      }
    });
    updateSelection(0);
    return section;
  }

  function sceneMetric(scene, aliases) {
    return qualityPointMetric(scene, aliases);
  }

  function buildWorstSceneTable(report, video) {
    var scenes = report.worst_scenes || report.scenes || (report.scene_analysis && report.scene_analysis.scenes) || [];
    if (!Array.isArray(scenes) || !scenes.length) return null;
    var zeroBasedSceneIndexes = scenes.some(function (scene) { return Number(scene && scene.index) === 0; });
    scenes = scenes.slice().sort(function (left, right) {
      var leftScore = qualityMetricValue(left.score);
      var rightScore = qualityMetricValue(right.score);
      if (leftScore === null) leftScore = sceneMetric(left, ["composite", "vmaf", "vmaf_standard", "standard_vmaf"]);
      if (rightScore === null) rightScore = sceneMetric(right, ["composite", "vmaf", "vmaf_standard", "standard_vmaf"]);
      return (leftScore === null ? Infinity : leftScore) - (rightScore === null ? Infinity : rightScore);
    }).slice(0, 12);

    var wrap = el("div", "quality-scene-table-wrap");
    var table = el("table", "stream-table quality-scene-table");
    var thead = el("thead");
    var headRow = el("tr");
    ["Worst scene", "Time", "Score", "Band", "Standard VMAF", "SSIM", "PSNR", "pHash", "Phone VMAF", "Temporal pHash", ""].forEach(function (label) {
      headRow.appendChild(el("th", "", label));
    });
    thead.appendChild(headRow);
    var tbody = el("tbody");
    scenes.forEach(function (scene, index) {
      var start = qualityPointTime(scene, 0);
      var end = Number(scene.end_seconds != null ? scene.end_seconds : scene.end);
      var timeText = formatDuration(start) + (Number.isFinite(end) ? "–" + formatDuration(end) : "");
      var row = el("tr");
      var sceneScore = qualityMetricValue(scene.score);
      if (sceneScore === null) sceneScore = sceneMetric(scene, ["composite"]);
      var playCell = el("td");
      var play = el("button", "quality-scene-play", "Play");
      play.type = "button";
      play.addEventListener("click", function () { seekVideo(video, start); });
      playCell.appendChild(play);
      append(
        row,
        el("td", "", scene.label || scene.name || "Scene " + (
          scene.index != null
            ? Number(scene.index) + (zeroBasedSceneIndexes ? 1 : 0)
            : index + 1
        )),
        el("td", "", timeText),
        el("td", "", metricDisplay(sceneScore, 1)),
        el("td", "", scene.band || scene.quality_band || "—"),
        el("td", "", metricDisplay(sceneMetric(scene, ["vmaf", "vmaf_standard", "standard_vmaf"]), 1)),
        el("td", "", metricDisplay(sceneMetric(scene, ["ssim", "ssim_y"]), 4)),
        el("td", "", metricDisplay(sceneMetric(scene, ["psnr", "psnr_y"]), 2, " dB")),
        el("td", "", metricDisplay(sceneMetric(scene, ["phash", "phash_similarity"]), 1)),
        el("td", "", metricDisplay(sceneMetric(scene, ["vmaf_phone", "phone_vmaf", "vmaf_mobile"]), 1)),
        el("td", "", metricDisplay(sceneMetric(scene, ["temporal_phash", "temporal_consistency"]), 1)),
        playCell
      );
      tbody.appendChild(row);
    });
    append(table, thead, tbody);
    wrap.appendChild(table);
    return wrap;
  }

  var QUALITY_SERIES = [
    { key: "composite", label: "Overall", className: "composite", decimals: 1, primary: true },
    { key: "vmaf", label: "Standard VMAF", className: "standard", decimals: 1 },
    { key: "ssimNormalized", label: "SSIM score", className: "ssim", decimals: 1 },
    { key: "psnrNormalized", label: "PSNR score", className: "psnr", decimals: 1 },
    { key: "phash", label: "pHash", className: "phash", decimals: 1 },
    { key: "phone", label: "Phone VMAF", className: "phone", decimals: 1, informational: true },
    { key: "temporalPhash", label: "Temporal pHash", className: "temporal", decimals: 1, informational: true }
  ];

  var QUALITY_RANGE_ALIASES = {
    composite: ["composite"],
    vmaf: ["vmaf", "vmaf_standard", "standard_vmaf"],
    phone: ["phone", "vmaf_phone", "phone_vmaf"],
    ssim: ["ssim", "ssim_y"],
    ssimNormalized: ["ssimNormalized", "ssim_normalized"],
    psnr: ["psnr", "psnr_y"],
    psnrNormalized: ["psnrNormalized", "psnr_normalized"],
    phash: ["phash", "phash_similarity"],
    temporalPhash: ["temporalPhash", "temporal_consistency", "temporal_phash"]
  };

  function finiteQualityNumber(value) {
    if (value === null || value === undefined || value === "") return null;
    var numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  }

  function qualitySummaryNumber(value, aliases) {
    if (value === null || value === undefined) return null;
    if (typeof value !== "object") return finiteQualityNumber(value);
    for (var index = 0; index < aliases.length; index += 1) {
      var numeric = finiteQualityNumber(value[aliases[index]]);
      if (numeric !== null) return numeric;
    }
    return null;
  }

  function qualityRangeMetric(range, key) {
    var aliases = QUALITY_RANGE_ALIASES[key] || [key];
    var sources = [
      range && range.metrics,
      range && range.source && range.source.metrics,
      range,
      range && range.source
    ];
    var value = null;
    for (var sourceIndex = 0; sourceIndex < sources.length && value === null; sourceIndex += 1) {
      var source = sources[sourceIndex];
      if (!source || typeof source !== "object") continue;
      for (var aliasIndex = 0; aliasIndex < aliases.length; aliasIndex += 1) {
        if (Object.prototype.hasOwnProperty.call(source, aliases[aliasIndex])) {
          value = source[aliases[aliasIndex]];
          break;
        }
      }
    }
    return {
      mean: qualitySummaryNumber(value, ["mean", "average", "weighted_mean", "score", "value"]),
      worstDecile: qualitySummaryNumber(value, ["worstDecile", "worst_decile", "p10", "p5", "min", "minimum"]),
      min: qualitySummaryNumber(value, ["min", "minimum"]),
      max: qualitySummaryNumber(value, ["max", "maximum"])
    };
  }

  function normalizeQualityRange(raw, ordinal, kind) {
    raw = raw && typeof raw === "object" ? raw : {};
    var source = raw.source && typeof raw.source === "object" ? raw.source : raw;
    var start = finiteQualityNumber(raw.start);
    if (start === null) start = finiteQualityNumber(raw.start_seconds);
    if (start === null) start = finiteQualityNumber(source.start_seconds);
    if (start === null) start = finiteQualityNumber(source.start);
    if (start === null) start = 0;
    var end = finiteQualityNumber(raw.end);
    if (end === null) end = finiteQualityNumber(raw.end_seconds);
    if (end === null) end = finiteQualityNumber(source.end_seconds);
    if (end === null) end = finiteQualityNumber(source.end);
    var duration = finiteQualityNumber(raw.duration);
    if (duration === null) duration = finiteQualityNumber(raw.duration_seconds);
    if (duration === null) duration = finiteQualityNumber(source.duration_seconds);
    if (end === null && duration !== null) end = start + duration;
    if (end === null || end < start) end = start;
    var score = finiteQualityNumber(raw.score);
    if (score === null) score = finiteQualityNumber(source.score);
    var result = {
      index: raw.index !== undefined && raw.index !== null ? raw.index : (
        source.index !== undefined && source.index !== null ? source.index : ordinal + 1
      ),
      displayIndex: ordinal + 1,
      start: Math.max(0, start),
      end: Math.max(0, end),
      duration: Math.max(0, end - start),
      score: score,
      band: raw.band || source.band || source.quality_band || "Unrated",
      metrics: raw.metrics || source.metrics || {},
      source: source,
      exact: kind === "segment" ? raw.exact !== false : true,
      uri: raw.uri || source.uri || null,
      sequence: raw.sequence !== undefined ? raw.sequence : source.sequence,
      sizeBytes: finiteQualityNumber(raw.size_bytes != null ? raw.size_bytes : source.size_bytes),
      bitrate: finiteQualityNumber(raw.bitrate_bps != null ? raw.bitrate_bps : source.bitrate_bps),
      frameCount: finiteQualityNumber(raw.frame_count != null ? raw.frame_count : source.frame_count),
      sceneIndexes: raw.scene_indexes || source.scene_indexes || [],
      label: raw.label || source.label || source.name || null,
      sceneChangeStrength: finiteQualityNumber(
        raw.sceneChangeStrength != null ? raw.sceneChangeStrength : source.scene_change_strength
      )
    };
    var composite = qualityRangeMetric(result, "composite");
    if (result.score === null && composite.mean !== null && composite.worstDecile !== null) {
      result.score = .7 * composite.mean + .3 * composite.worstDecile;
    }
    if (!result.band || result.band === "Unrated") {
      result.band = result.score === null ? "Unrated" : (
        result.score >= 90 ? "Excellent" :
          result.score >= 80 ? "Very good" :
            result.score >= 70 ? "Good" :
              result.score >= 55 ? "Fair" : "Poor"
      );
    }
    return result;
  }

  function mergeRangeSummaries(ranges, summaries, kind) {
    return ranges.map(function (range, index) {
      var summary = summaries[index] || {};
      var merged = Object.assign({}, summary, range);
      if (!range.metrics || !Object.keys(range.metrics).length) merged.metrics = summary.metrics || {};
      if (range.score === null || range.score === undefined) merged.score = summary.score;
      if (!range.band || range.band === "Unrated") merged.band = summary.band;
      return normalizeQualityRange(merged, index, kind);
    });
  }

  function prepareQualityExplorerData(report, item) {
    if (!QUALITY_EXPLORER) return null;
    var overview = report && report.overview;
    var overviewPoints = overview && Array.isArray(overview.points) ? overview.points : (
      Array.isArray(report.overview_points) ? report.overview_points : null
    );
    var pointReport = overviewPoints
      ? Object.assign({}, report, { frames: overviewPoints })
      : report;
    var points = QUALITY_EXPLORER.reportPoints(pointReport);
    if (points.length < 2) return null;
    var duration = finiteQualityNumber(report && report.video && report.video.duration_seconds);
    if (duration === null) duration = finiteQualityNumber(item && item.duration_seconds);
    if (duration === null) duration = points[points.length - 1].time;
    duration = Math.max(0.1, duration, points[points.length - 1].time);

    var rawScenes = Array.isArray(report.scenes) ? report.scenes : [];
    var sceneRanges = rawScenes.length
      ? rawScenes.map(function (range, index) { return normalizeQualityRange(range, index, "scene"); })
      : QUALITY_EXPLORER.reportScenes(report).map(function (range, index) {
        return normalizeQualityRange(range, index, "scene");
      });
    var scenes = mergeRangeSummaries(
      sceneRanges,
      QUALITY_EXPLORER.summarizeRanges(points, sceneRanges),
      "scene"
    );

    var rawSegments = Array.isArray(report.hls_segments) ? report.hls_segments : [];
    var exactSegments = rawSegments.length > 0;
    var segmentRanges = rawSegments.map(function (range, index) {
      var normalized = normalizeQualityRange(range, index, "segment");
      normalized.exact = true;
      return normalized;
    });
    if (!segmentRanges.length) {
      segmentRanges = QUALITY_EXPLORER.nominalSegments(
        duration,
        Number(catalog && catalog.hls_segment_seconds) || 6
      ).map(function (range, index) {
        return normalizeQualityRange(range, index, "segment");
      });
    }
    var segments = mergeRangeSummaries(
      segmentRanges,
      QUALITY_EXPLORER.summarizeRanges(points, segmentRanges),
      "segment"
    );
    segments.forEach(function (segment) { segment.exact = exactSegments; });
    return {
      points: points,
      scenes: scenes,
      segments: segments,
      duration: duration,
      exactSegments: exactSegments,
      sourceFrameCount: finiteQualityNumber(overview && overview.source_frame_count) || points.length,
      displayedPointCount: points.length
    };
  }

  function qualityRangeAtTime(ranges, seconds) {
    var low = 0;
    var high = ranges.length - 1;
    while (low <= high) {
      var middle = Math.floor((low + high) / 2);
      var range = ranges[middle];
      if (seconds < range.start) high = middle - 1;
      else if (seconds >= range.end) low = middle + 1;
      else return range;
    }
    return null;
  }

  function qualityMetricReadout(point, key) {
    if (!point) return "—";
    if (key === "ssimNormalized") {
      return (point.ssim === null ? "—" : point.ssim.toFixed(4)) +
        (point.ssimNormalized === null ? "" : " · score " + point.ssimNormalized.toFixed(1));
    }
    if (key === "psnrNormalized") {
      return (point.psnr === null ? "—" : point.psnr.toFixed(2) + " dB") +
        (point.psnrNormalized === null ? "" : " · score " + point.psnrNormalized.toFixed(1));
    }
    var value = finiteQualityNumber(point[key]);
    return value === null ? "—" : value.toFixed(1);
  }

  function qualityTableMetricCell(range, key, decimals, suffix, secondaryKey) {
    var cell = el("td", "quality-table-metric");
    var metric = qualityRangeMetric(range, key);
    var primary = metric.mean === null ? "—" : metric.mean.toFixed(decimals) + (suffix || "");
    if (secondaryKey) {
      var secondary = qualityRangeMetric(range, secondaryKey);
      if (secondary.mean !== null) primary += " / " + secondary.mean.toFixed(1);
    }
    cell.appendChild(el("strong", "", primary));
    var worst = metric.worstDecile;
    if (secondaryKey) {
      var secondaryWorst = qualityRangeMetric(range, secondaryKey).worstDecile;
      cell.appendChild(el("small", "", "low 10% " + (
        worst === null ? "—" : worst.toFixed(decimals) + (suffix || "")
      ) + (secondaryWorst === null ? "" : " / " + secondaryWorst.toFixed(1))));
    } else {
      cell.appendChild(el("small", "", "low 10% " + (
        worst === null ? "—" : worst.toFixed(decimals) + (suffix || "")
      )));
    }
    return cell;
  }

  function buildQualityRangeTable(title, ranges, kind, video, focusRange, initiallyOpen) {
    var details = el("details", "quality-drilldown");
    details.open = initiallyOpen;
    var summary = el("summary");
    append(
      summary,
      el("strong", "", title),
      el("span", "", ranges.length.toLocaleString() + " " + (ranges.length === 1 ? "interval" : "intervals"))
    );
    details.appendChild(summary);
    var built = false;
    function build() {
      if (built) return;
      built = true;
      var body = el("div", "quality-drilldown-body");
      var tools = el("div", "quality-table-tools");
      var sortLabel = el("label");
      append(sortLabel, el("span", "", "Order"), el("select"));
      var sort = sortLabel.querySelector("select");
      append(sort, el("option", "", "Timeline"), el("option", "", "Weakest first"));
      sort.options[0].value = "timeline";
      sort.options[1].value = "weakest";
      var pager = el("div", "quality-mini-pager");
      var previous = el("button", "", "← Previous");
      var pageLabel = el("span");
      var next = el("button", "", "Next →");
      previous.type = "button";
      next.type = "button";
      append(pager, previous, pageLabel, next);
      append(tools, sortLabel, pager);
      body.appendChild(tools);

      var scroll = el("div", "quality-table-scroll");
      var table = el("table", "stream-table quality-detail-table");
      var thead = el("thead");
      var head = el("tr");
      [
        kind === "scene" ? "Scene" : "HLS segment",
        "Range", "Overall", "VMAF", "SSIM / score", "PSNR / score",
        "pHash", "Phone", "Temporal", kind === "segment" ? "Data" : "Frames", "Actions"
      ].forEach(function (label) { head.appendChild(el("th", "", label)); });
      thead.appendChild(head);
      var tbody = el("tbody");
      append(table, thead, tbody);
      scroll.appendChild(table);
      body.appendChild(scroll);
      details.appendChild(body);

      var page = 1;
      var pageSize = 100;
      function orderedRanges() {
        var result = ranges.slice();
        if (sort.value === "weakest") {
          result.sort(function (left, right) {
            var leftScore = finiteQualityNumber(left.score);
            var rightScore = finiteQualityNumber(right.score);
            return (leftScore === null ? Infinity : leftScore) - (rightScore === null ? Infinity : rightScore);
          });
        } else {
          result.sort(function (left, right) { return left.start - right.start; });
        }
        return result;
      }
      function renderRows() {
        var ordered = orderedRanges();
        var pages = Math.max(1, Math.ceil(ordered.length / pageSize));
        page = Math.max(1, Math.min(pages, page));
        tbody.replaceChildren();
        ordered.slice((page - 1) * pageSize, page * pageSize).forEach(function (range) {
          var row = el("tr", "quality-band-row is-" + String(range.band || "unrated").toLowerCase().replace(/\s+/g, "-"));
          var name = kind === "scene"
            ? (range.label || "Scene " + range.index)
            : "Segment " + range.displayIndex;
          var nameCell = el("td");
          nameCell.appendChild(el("strong", "", name));
          if (kind === "segment") {
            nameCell.appendChild(el("small", "", range.exact ? "Exact HLS" : "Nominal boundary"));
          } else if (range.sceneChangeStrength !== null) {
            nameCell.appendChild(el("small", "", "Cut strength " + range.sceneChangeStrength.toFixed(2)));
          }
          var timeCell = el("td");
          append(
            timeCell,
            el("strong", "", formatDuration(range.start) + "–" + formatDuration(range.end)),
            el("small", "", formatDuration(range.duration))
          );
          var scoreCell = el("td", "quality-table-score");
          append(
            scoreCell,
            el("strong", "", range.score === null ? "—" : range.score.toFixed(1)),
            el("small", "", range.band || "Unrated")
          );
          var dataCell = el("td");
          if (kind === "segment") {
            append(
              dataCell,
              el("strong", "", range.sizeBytes === null ? "—" : formatBytes(range.sizeBytes)),
              el("small", "", range.bitrate === null ? "" : formatBitrate(range.bitrate))
            );
          } else {
            append(
              dataCell,
              el("strong", "", range.frameCount === null ? "—" : Math.round(range.frameCount).toLocaleString()),
              el("small", "", "aligned frames")
            );
          }
          var actions = el("td", "quality-table-actions");
          var focus = el("button", "", "Focus");
          var play = el("button", "", "Play");
          focus.type = "button";
          play.type = "button";
          focus.addEventListener("click", function () { focusRange(range, name); });
          play.addEventListener("click", function () { seekVideo(video, range.start); });
          append(actions, focus, play);
          append(
            row,
            nameCell,
            timeCell,
            scoreCell,
            qualityTableMetricCell(range, "vmaf", 1),
            qualityTableMetricCell(range, "ssim", 4, "", "ssimNormalized"),
            qualityTableMetricCell(range, "psnr", 2, " dB", "psnrNormalized"),
            qualityTableMetricCell(range, "phash", 1),
            qualityTableMetricCell(range, "phone", 1),
            qualityTableMetricCell(range, "temporalPhash", 1),
            dataCell,
            actions
          );
          tbody.appendChild(row);
        });
        pageLabel.textContent = "Page " + page + " of " + pages;
        previous.disabled = page <= 1;
        next.disabled = page >= pages;
      }
      sort.addEventListener("change", function () { page = 1; renderRows(); });
      previous.addEventListener("click", function () { page -= 1; renderRows(); scroll.scrollTop = 0; });
      next.addEventListener("click", function () { page += 1; renderRows(); scroll.scrollTop = 0; });
      renderRows();
    }
    details.addEventListener("toggle", function () { if (details.open) build(); });
    if (details.open) build();
    return details;
  }

  function buildDetailedQualityExplorer(report, item, video) {
    var data = prepareQualityExplorerData(report, item);
    if (!data) return null;
    var root = el("div", "quality-explorer");
    var state = {
      start: 0,
      end: data.duration,
      selectedTime: 0,
      rangeLabel: "Full video",
      showScenes: true,
      showSegments: true,
      visible: {}
    };
    QUALITY_SERIES.forEach(function (series) { state.visible[series.key] = true; });

    var top = el("div", "quality-explorer-top");
    var heading = el("div");
    append(
      heading,
      el("span", "quality-kicker", "FRAME-LEVEL QUALITY"),
      el("h4", "", "Quality explorer"),
      el("p", "", "Compare every score, inspect scenes and HLS segments, then play any point.")
    );
    var rangeStats = el("div", "quality-range-stats");
    append(top, heading, rangeStats);
    root.appendChild(top);

    var metricBar = el("div", "quality-metric-toggles");
    QUALITY_SERIES.forEach(function (series) {
      var button = el("button", "quality-series-toggle is-" + series.className, series.label);
      button.type = "button";
      button.setAttribute("aria-pressed", "true");
      if (series.informational) button.title = "Informational metric; it is not part of the overall score";
      button.addEventListener("click", function () {
        state.visible[series.key] = !state.visible[series.key];
        button.setAttribute("aria-pressed", String(state.visible[series.key]));
        drawChart();
      });
      metricBar.appendChild(button);
    });
    [
      ["Scenes", "showScenes"],
      ["HLS segments", "showSegments"]
    ].forEach(function (overlay) {
      var button = el("button", "quality-overlay-toggle", overlay[0]);
      button.type = "button";
      button.setAttribute("aria-pressed", "true");
      button.addEventListener("click", function () {
        state[overlay[1]] = !state[overlay[1]];
        button.setAttribute("aria-pressed", String(state[overlay[1]]));
        drawChart();
      });
      metricBar.appendChild(button);
    });
    root.appendChild(metricBar);

    var controls = el("div", "quality-range-controls");
    var fullButton = el("button", "", "Full video");
    var zoomInButton = el("button", "", "Zoom in");
    var zoomOutButton = el("button", "", "Zoom out");
    var weakestButton = el("button", "is-accent", "Weakest scene");
    [fullButton, zoomInButton, zoomOutButton, weakestButton].forEach(function (button) {
      button.type = "button";
      controls.appendChild(button);
    });
    var rangeText = el("span");
    controls.appendChild(rangeText);
    root.appendChild(controls);

    var plotShell = el("div", "quality-plot-shell");
    var yAxis = el("div", "quality-y-axis");
    [100, 75, 50, 25, 0].forEach(function (value) {
      var label = el("span", "", value);
      label.style.top = (100 - value) + "%";
      yAxis.appendChild(label);
    });
    var chart = el("div", "quality-chart quality-chart-detailed");
    chart.tabIndex = 0;
    chart.setAttribute("role", "application");
    chart.setAttribute("aria-label", "Frame-level quality graph. Use arrow keys to inspect, Page Up and Page Down to move the range, and Enter to play.");
    var svg = svgNode("svg", {
      viewBox: "0 0 1000 320",
      preserveAspectRatio: "none",
      "aria-hidden": "true"
    });
    chart.appendChild(svg);
    append(plotShell, yAxis, chart);
    root.appendChild(plotShell);
    var xAxis = el("div", "quality-x-axis");
    root.appendChild(xAxis);

    var inspector = el("div", "quality-inspector");
    var inspectorContext = el("div", "quality-inspector-context");
    var inspectorMetrics = el("div", "quality-inspector-metrics");
    QUALITY_SERIES.forEach(function (series) {
      var card = el("article", "is-" + series.className);
      append(card, el("span", "", series.label), el("strong", "", "—"));
      inspectorMetrics.appendChild(card);
    });
    append(inspector, inspectorContext, inspectorMetrics);
    root.appendChild(inspector);

    var tracks = el("div", "quality-tracks");
    root.appendChild(tracks);
    var cursor = null;
    var marker = null;

    function xForTime(seconds) {
      return (seconds - state.start) / Math.max(.001, state.end - state.start) * 1000;
    }
    function yForScore(value) {
      return 320 - Math.max(0, Math.min(100, Number(value) || 0)) / 100 * 320;
    }
    function rangesInView(ranges) {
      return ranges.filter(function (range) {
        return range.end > state.start && range.start < state.end;
      });
    }
    function appendSeries(series, points) {
      var current = [];
      function flush() {
        if (current.length > 1) {
          svg.appendChild(svgNode("polyline", {
            points: current.join(" "),
            class: "quality-line quality-line-" + series.className
          }));
        }
        current = [];
      }
      points.forEach(function (point) {
        var value = finiteQualityNumber(point[series.key]);
        if (value === null) {
          flush();
          return;
        }
        current.push(xForTime(point.time).toFixed(2) + "," + yForScore(value).toFixed(2));
      });
      flush();
    }
    function appendIntervalOverlay(range, index, kind) {
      var start = Math.max(state.start, range.start);
      var end = Math.min(state.end, range.end);
      if (end <= start) return;
      if (kind === "scene") {
        var rectangle = svgNode("rect", {
          x: xForTime(start),
          y: 0,
          width: Math.max(.3, xForTime(end) - xForTime(start)),
          height: 320,
          class: "quality-scene-band " + (index % 2 ? "is-odd" : "is-even")
        });
        var title = svgNode("title");
        title.textContent = "Scene " + range.index + " · " + formatDuration(range.start) + "–" + formatDuration(range.end);
        rectangle.appendChild(title);
        svg.appendChild(rectangle);
      } else {
        svg.appendChild(svgNode("line", {
          x1: xForTime(start),
          y1: 0,
          x2: xForTime(start),
          y2: 320,
          class: "quality-segment-boundary " + (range.exact ? "is-exact" : "is-nominal")
        }));
      }
    }
    function drawTracks() {
      tracks.replaceChildren();
      [
        { title: "Scenes", ranges: data.scenes, kind: "scene", visible: state.showScenes },
        { title: data.exactSegments ? "Exact HLS segments" : "Nominal HLS segments", ranges: data.segments, kind: "segment", visible: state.showSegments }
      ].forEach(function (trackData) {
        if (!trackData.visible || !trackData.ranges.length) return;
        var wrap = el("div", "quality-track");
        var label = el("div");
        append(label, el("strong", "", trackData.title), el("span"));
        var bar = el("div", "quality-track-bar");
        var visible = rangesInView(trackData.ranges);
        label.querySelector("span").textContent = visible.length.toLocaleString() + " in view";
        var step = Math.max(1, Math.ceil(visible.length / 350));
        visible.forEach(function (range, index) {
          if (index % step !== 0 && index + 1 !== visible.length) return;
          var button = el("button", "is-" + String(range.band || "unrated").toLowerCase().replace(/\s+/g, "-"));
          button.type = "button";
          button.style.left = Math.max(0, xForTime(Math.max(state.start, range.start)) / 10) + "%";
          button.style.width = Math.max(.18, (
            xForTime(Math.min(state.end, range.end)) - xForTime(Math.max(state.start, range.start))
          ) / 10) + "%";
          button.title = (trackData.kind === "scene" ? "Scene " + range.index : "Segment " + range.displayIndex) +
            " · " + formatDuration(range.start) + "–" + formatDuration(range.end) +
            (range.score === null ? "" : " · " + range.score.toFixed(1));
          button.setAttribute("aria-label", button.title + ". Focus this interval.");
          button.addEventListener("click", function () {
            focusRange(
              range,
              trackData.kind === "scene" ? "Scene " + range.index : "HLS segment " + range.displayIndex
            );
          });
          bar.appendChild(button);
        });
        append(wrap, label, bar);
        tracks.appendChild(wrap);
      });
    }
    function updateInspector(point) {
      var scene = qualityRangeAtTime(data.scenes, point.time);
      var segment = qualityRangeAtTime(data.segments, point.time);
      inspectorContext.replaceChildren();
      append(
        inspectorContext,
        el("strong", "", formatDuration(point.time)),
        el("span", "", (scene ? "Scene " + scene.index : "No scene") + " · " + (
          segment ? "HLS " + segment.displayIndex : "No segment"
        )),
        el("small", "", "Frame " + (point.frame === null ? "—" : Math.round(point.frame).toLocaleString()) + " · click graph to play")
      );
      QUALITY_SERIES.forEach(function (series, index) {
        inspectorMetrics.children[index].querySelector("strong").textContent = qualityMetricReadout(point, series.key);
      });
      var x = xForTime(point.time);
      if (cursor) {
        cursor.setAttribute("x1", x);
        cursor.setAttribute("x2", x);
      }
      if (marker) {
        marker.setAttribute("cx", x);
        marker.setAttribute("cy", yForScore(point.composite));
      }
      chart.setAttribute(
        "aria-label",
        "Selected " + formatDuration(point.time) + ", overall " + qualityMetricReadout(point, "composite") +
        ". Press Enter to play."
      );
    }
    function selectTime(seconds) {
      var index = QUALITY_EXPLORER.nearestPointIndex(data.points, seconds);
      if (index < 0) return;
      state.selectedTime = data.points[index].time;
      updateInspector(data.points[index]);
    }
    function drawChart() {
      svg.replaceChildren();
      [
        [90, 100, "excellent"],
        [80, 90, "very-good"],
        [70, 80, "good"],
        [55, 70, "fair"],
        [0, 55, "poor"]
      ].forEach(function (band) {
        svg.appendChild(svgNode("rect", {
          x: 0,
          y: yForScore(band[1]),
          width: 1000,
          height: yForScore(band[0]) - yForScore(band[1]),
          class: "quality-score-band is-" + band[2]
        }));
      });
      if (state.showScenes) {
        rangesInView(data.scenes).forEach(function (range, index) {
          appendIntervalOverlay(range, index, "scene");
        });
      }
      [0, 25, 50, 75, 100].forEach(function (value) {
        svg.appendChild(svgNode("line", {
          x1: 0, y1: yForScore(value), x2: 1000, y2: yForScore(value),
          class: "quality-grid-line"
        }));
      });
      if (state.showSegments) {
        var visibleSegments = rangesInView(data.segments);
        var step = Math.max(1, Math.ceil(visibleSegments.length / 600));
        visibleSegments.forEach(function (range, index) {
          if (index % step === 0) appendIntervalOverlay(range, index, "segment");
        });
      }
      var visibleKeys = QUALITY_SERIES.filter(function (series) {
        return state.visible[series.key];
      }).map(function (series) { return series.key; });
      var sampled = QUALITY_EXPLORER.downsample(
        data.points, state.start, state.end, 850, visibleKeys
      );
      QUALITY_SERIES.forEach(function (series) {
        if (state.visible[series.key]) appendSeries(series, sampled);
      });
      cursor = svgNode("line", {
        x1: xForTime(state.selectedTime), y1: 0,
        x2: xForTime(state.selectedTime), y2: 320,
        class: "quality-chart-cursor"
      });
      marker = svgNode("circle", {
        cx: xForTime(state.selectedTime),
        cy: yForScore((data.points[QUALITY_EXPLORER.nearestPointIndex(data.points, state.selectedTime)] || {}).composite),
        r: 5,
        class: "quality-chart-marker"
      });
      append(svg, cursor, marker);
      xAxis.replaceChildren();
      for (var tick = 0; tick < 5; tick += 1) {
        var seconds = state.start + (state.end - state.start) * tick / 4;
        xAxis.appendChild(el("span", "", formatDuration(seconds)));
      }
      rangeText.textContent = formatDuration(state.start) + "–" + formatDuration(state.end) + " · " + state.rangeLabel;
      rangeStats.replaceChildren();
      var visibleFrames = data.points.filter(function (point) {
        return point.time >= state.start && point.time <= state.end;
      }).length;
      append(
        rangeStats,
        el("strong", "", visibleFrames.toLocaleString()),
        el("span", "", "plotted samples"),
        el("strong", "", rangesInView(data.scenes).length.toLocaleString()),
        el("span", "", "scenes"),
        el("strong", "", rangesInView(data.segments).length.toLocaleString()),
        el("span", "", data.exactSegments ? "exact segments" : "nominal segments")
      );
      drawTracks();
      selectTime(Math.max(state.start, Math.min(state.end, state.selectedTime)));
    }
    function setView(start, end, label) {
      var minimumSpan = Math.min(data.duration, 1);
      var nextStart = Math.max(0, Number(start) || 0);
      var nextEnd = Math.min(data.duration, Number(end) || data.duration);
      if (nextEnd - nextStart < minimumSpan) {
        var center = (nextStart + nextEnd) / 2;
        nextStart = Math.max(0, center - minimumSpan / 2);
        nextEnd = Math.min(data.duration, nextStart + minimumSpan);
        nextStart = Math.max(0, nextEnd - minimumSpan);
      }
      state.start = nextStart;
      state.end = Math.max(nextStart + .001, nextEnd);
      state.rangeLabel = label || "Custom range";
      state.selectedTime = Math.max(state.start, Math.min(state.end, state.selectedTime));
      drawChart();
    }
    function focusRange(range, label) {
      setView(range.start, range.end, label || "Focused interval");
      chart.focus({ preventScroll: true });
    }
    function zoom(factor, center) {
      var span = Math.min(data.duration, Math.max(1, (state.end - state.start) * factor));
      var point = finiteQualityNumber(center);
      if (point === null) point = state.selectedTime;
      var ratio = (point - state.start) / Math.max(.001, state.end - state.start);
      var start = point - span * Math.max(0, Math.min(1, ratio));
      start = Math.max(0, Math.min(data.duration - span, start));
      setView(start, start + span, factor < 1 ? "Zoomed in" : "Zoomed out");
    }
    fullButton.addEventListener("click", function () { setView(0, data.duration, "Full video"); });
    zoomInButton.addEventListener("click", function () { zoom(.5); });
    zoomOutButton.addEventListener("click", function () { zoom(2); });
    weakestButton.addEventListener("click", function () {
      var weakest = data.scenes.slice().sort(function (left, right) {
        var leftScore = finiteQualityNumber(left.score);
        var rightScore = finiteQualityNumber(right.score);
        return (leftScore === null ? Infinity : leftScore) - (rightScore === null ? Infinity : rightScore);
      })[0];
      if (weakest) focusRange(weakest, "Weakest scene " + weakest.index);
    });
    function eventTime(event) {
      var bounds = chart.getBoundingClientRect();
      var ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / Math.max(1, bounds.width)));
      return state.start + ratio * (state.end - state.start);
    }
    chart.addEventListener("pointermove", function (event) { selectTime(eventTime(event)); });
    chart.addEventListener("click", function (event) {
      selectTime(eventTime(event));
      seekVideo(video, state.selectedTime);
    });
    chart.addEventListener("wheel", function (event) {
      if (!event.ctrlKey && !event.shiftKey) return;
      event.preventDefault();
      zoom(event.deltaY > 0 ? 1.5 : .67, eventTime(event));
    }, { passive: false });
    chart.addEventListener("keydown", function (event) {
      var index = QUALITY_EXPLORER.nearestPointIndex(data.points, state.selectedTime);
      if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
        event.preventDefault();
        if (event.key === "Home") selectTime(state.start);
        else if (event.key === "End") selectTime(state.end);
        else {
          var direction = event.key === "ArrowRight" ? 1 : -1;
          var nextIndex = Math.max(0, Math.min(data.points.length - 1, index + direction));
          selectTime(data.points[nextIndex].time);
        }
      } else if (event.key === "PageUp" || event.key === "PageDown") {
        event.preventDefault();
        var shift = (state.end - state.start) * .75 * (event.key === "PageDown" ? 1 : -1);
        var start = Math.max(0, Math.min(data.duration - (state.end - state.start), state.start + shift));
        setView(start, start + (state.end - state.start), "Panned range");
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        seekVideo(video, state.selectedTime);
      }
    });

    var drilldowns = el("div", "quality-drilldowns");
    append(
      drilldowns,
      buildQualityRangeTable("Scene details", data.scenes, "scene", video, focusRange, true),
      buildQualityRangeTable(
        (data.exactSegments ? "Exact HLS segment details" : "Nominal HLS segment details"),
        data.segments,
        "segment",
        video,
        focusRange,
        false
      )
    );
    root.appendChild(drilldowns);
    drawChart();
    return root;
  }

  function qualityArtifactLink(basePath, filename, label, download) {
    if (!/^[A-Za-z0-9._-]+$/.test(filename)) return null;
    var link = el("a", "quality-artifact", label);
    link.href = basePath + filename;
    if (download) link.setAttribute("download", "");
    else {
      link.target = "_blank";
      link.rel = "noopener";
    }
    return link;
  }

  function reportIsHdrNormalized(report) {
    if (report.hdr_normalized === true || report.hdr_normalization === true) return true;
    var normalization = report.normalization || (report.settings && report.settings.normalization) || {};
    if (typeof normalization === "string") return /hdr|tone/i.test(normalization);
    return normalization.hdr_normalized === true || normalization.applied === true && /hdr|tone/i.test(String(normalization.method || normalization.label || ""));
  }

  function buildQualityReport(item, report, reportBase, video) {
    var section = el("section", "section quality-report");
    section.id = "quality-report";
    var standard = qualityMetricObject(report, ["vmaf", "vmaf_standard", "standard_vmaf", "libvmaf"]);
    var phone = qualityMetricObject(report, ["vmaf_phone", "phone_vmaf", "vmaf_mobile"]);
    var ssim = qualityMetricObject(report, ["ssim", "ssim_y"]);
    var ssimNormalized = qualityMetricObject(report, ["ssim_normalized", "normalized_ssim"]);
    var psnr = qualityMetricObject(report, ["psnr", "psnr_y"]);
    var psnrNormalized = qualityMetricObject(report, ["psnr_normalized", "normalized_psnr"]);
    var phash = qualityMetricObject(report, ["phash", "phash_similarity"]);
    var temporal = qualityMetricObject(report, ["temporal_consistency", "temporal_phash"]);
    var composite = qualityMetricObject(report, ["composite"]);
    var overall = report.overall || report.summary || {};
    var overallScore = qualityMetricValue(overall.score != null ? overall.score : report.overall_score);
    if (overallScore === null) overallScore = qualityMetricValue(composite);
    if (overallScore === null) overallScore = qualityMetricValue(standard);
    var band = overall.band || overall.quality_band || report.band || report.quality_band || "Unrated";

    var head = el("div", "section-head quality-report-head");
    var headCopy = el("div");
    append(headCopy, el("h2", "", "Encoded quality report"), el("p", "", "Objective comparison of this HLS rendition with its source"));
    var badges = el("div", "quality-report-badges");
    badges.appendChild(el("span", "quality-band", band));
    if (reportIsHdrNormalized(report)) {
      var hdr = el("span", "quality-hdr-badge", "HDR normalized");
      hdr.title = "The comparison was normalized to a common display-referred range before scoring.";
      badges.appendChild(hdr);
    }
    append(head, headCopy, badges);
    section.appendChild(head);

    var summary = el("div", "quality-summary");
    var scoreCard = el("article", "quality-score-card");
    append(
      scoreCard,
      el("span", "", "Overall quality"),
      el("strong", "", overallScore === null ? "—" : overallScore.toFixed(1)),
      el("small", "", band + " · standard VMAF is the primary perceptual metric")
    );
    summary.appendChild(scoreCard);
    var metricGrid = el("div", "quality-metric-grid");
    [
      ["Standard VMAF", standard, 1, "", "Primary perceptual score", "is-primary"],
      ["SSIM", ssim, 4, "", "Normalized score " + metricDisplay(ssimNormalized, 1), ""],
      ["PSNR", psnr, 2, " dB", "Normalized score " + metricDisplay(psnrNormalized, 1), ""],
      ["pHash", phash, 1, "", "Cross-stream visual similarity", ""],
      ["Phone VMAF", phone, 1, "", "Informational phone-viewing model", "is-informational"],
      ["Temporal pHash", temporal, 1, "", "Informational motion consistency", "is-informational"]
    ].forEach(function (metric) {
      var card = el("article", "quality-metric-card " + metric[5]);
      var label = el("div", "quality-metric-label");
      label.appendChild(el("span", "", metric[0]));
      if (metric[5] === "is-primary") label.appendChild(el("small", "", "Primary"));
      if (metric[5] === "is-informational") label.appendChild(el("small", "", "Informational"));
      append(
        card,
        label,
        el("strong", "", metricDisplay(metric[1], metric[2], metric[3])),
        el("p", "", metricDetail(metric[1], metric[2], metric[3]) || metric[4])
      );
      metricGrid.appendChild(card);
    });
    summary.appendChild(metricGrid);
    section.appendChild(summary);

    if (reportIsHdrNormalized(report)) {
      section.appendChild(el("p", "quality-normalization-note", "HDR-normalized comparison · source and encode were converted to the same analysis range so the scores remain comparable."));
    }

    var detailedExplorer = buildDetailedQualityExplorer(report, item, video);
    if (detailedExplorer) {
      var timelineSection = el("div", "quality-report-block");
      var timelineHead = el("div", "quality-subhead");
      append(
        timelineHead,
        el("h3", "", "Quality over time"),
        el("p", "", "Interactive score comparison · exact scene and HLS drill-down")
      );
      append(timelineSection, timelineHead, detailedExplorer);
      section.appendChild(timelineSection);
    } else {
      var timeline = buildQualityTimeline(report, video);
      if (timeline) {
        var fallbackSection = el("div", "quality-report-block");
        var fallbackHead = el("div", "quality-subhead");
        append(fallbackHead, el("h3", "", "Quality over time"), el("p", "", "Point at the graph to inspect · click to play that moment"));
        append(fallbackSection, fallbackHead, timeline);
        section.appendChild(fallbackSection);
      }
      var scenes = buildWorstSceneTable(report, video);
      if (scenes) {
        var sceneSection = el("div", "quality-report-block");
        var sceneHead = el("div", "quality-subhead");
        append(sceneHead, el("h3", "", "Worst scenes"), el("p", "", "Lowest overall score first · up to 12 scenes"));
        append(sceneSection, sceneHead, scenes);
        section.appendChild(sceneSection);
      }
    }

    var footer = el("div", "quality-report-footer");
    var generated = report.source && report.source.report_generated_at || report.generated_at || report.completed_at || report.analyzed_at;
    footer.appendChild(el("p", "", generated ? "Report generated " + formatDate(generated, true) : "Cached report for this exact source version"));
    var artifacts = el("div", "quality-artifacts");
    append(
      artifacts,
      qualityArtifactLink(reportBase, "report.json", "Download JSON", true),
      qualityArtifactLink(reportBase, "frames.csv", "Download frame CSV", true),
      qualityArtifactLink(reportBase, "report.html", "Open standalone report", false)
    );
    append(footer, artifacts);
    section.appendChild(footer);
    return section;
  }

  function loadQualityReport(item) {
    if (FEATURES.quality_analysis === false) return Promise.resolve(null);
    var safeKey = String(item.cache_key || "");
    if (!/^[0-9a-f]{18}--[0-9a-f]{14}$/.test(safeKey)) return Promise.resolve(null);
    var reportBase = "data/quality/" + encodeURIComponent(safeKey) + "/";
    function request(filename) {
      return fetch(reportBase + filename + "?_=" + Date.now(), {
        cache: "no-store",
        credentials: "same-origin"
      })
        .then(function (response) {
          if (response.status === 404) return null;
          if (!response.ok) throw new Error("Quality report request returned " + response.status);
          return response.json();
        });
    }
    function validForItem(report) {
      if (!report || report.enabled === false || String(report.state || "").toLowerCase() === "disabled") return false;
      if (report.cache_key && report.cache_key !== item.cache_key) return false;
      if (report.video_id && report.video_id !== item.id) return false;
      if (report.source && report.source.cache_key && report.source.cache_key !== item.cache_key) return false;
      if (report.gallery && report.gallery.cache_key && report.gallery.cache_key !== item.cache_key) return false;
      if (report.gallery && report.gallery.video_id && report.gallery.video_id !== item.id) return false;
      return true;
    }
    return request("dashboard.json")
      .catch(function () { return null; })
      .then(function (dashboard) {
        if (
          validForItem(dashboard) &&
          dashboard.overview &&
          Array.isArray(dashboard.overview.points)
        ) {
          dashboard._quality_dashboard = true;
          return dashboard;
        }
        return request("report.json");
      })
      .then(function (response) {
        if (!validForItem(response)) return null;
        return { report: response, base: reportBase };
      })
      .catch(function () { return null; });
  }

  function buildTrackCard(stream, kind, index) {
    var card = el("article", "track-card");
    var title = kind + " track " + (index + 1);
    if (stream.language && stream.language !== "und") title += " · " + stream.language.toUpperCase();
    card.appendChild(el("h3", "", title));
    var list = el("dl", "track-list");
    function pair(label, value) { append(list, el("dt", "", label), el("dd", "", value || "Unknown")); }
    pair("Codec", titleCaseCodec(stream.codec_name));
    if (stream.profile) pair("Profile", stream.profile);
    if (kind === "Video") {
      pair("Dimensions", stream.width && stream.height ? stream.width + "×" + stream.height : "Unknown");
      pair("Frame rate", stream.frame_rate ? Number(stream.frame_rate).toFixed(3).replace(/\.0+$/, "") + " fps" : "Unknown");
      pair("Pixel format", stream.pixel_format);
      pair("Bit rate", formatBitrate(stream.bit_rate));
      if (stream.color_space) pair("Color", [stream.color_space, stream.color_primaries, stream.color_transfer].filter(Boolean).join(" / "));
    } else if (kind === "Audio") {
      pair("Channels", stream.channel_layout || (stream.channels ? stream.channels + " channels" : "Unknown"));
      pair("Sample rate", stream.sample_rate ? Number(stream.sample_rate).toLocaleString() + " Hz" : "Unknown");
      pair("Bit rate", formatBitrate(stream.bit_rate));
      if (stream.sample_format) pair("Sample format", stream.sample_format);
    } else {
      if (stream.title) pair("Title", stream.title);
    }
    card.appendChild(list);
    return card;
  }

  function setPlayerMessage(node, message) {
    node.textContent = message || "";
    node.classList.toggle("visible", Boolean(message));
  }

  function startConfiguredPlayback(video, status) {
    var startMuted = FEATURES.unmuted === false;
    video.muted = startMuted;
    video.defaultMuted = startMuted;
    video.volume = startMuted ? 0 : 1;
    if (startMuted) video.setAttribute("muted", "");
    else video.removeAttribute("muted");
    if (FEATURES.autoplay === false) {
      status.textContent = startMuted ? "Ready · tap play to begin" : "Ready with sound · tap play to begin";
      return;
    }
    var playback = video.play();
    if (playback && typeof playback.catch === "function") {
      playback.catch(function () {
        status.textContent = startMuted ? "Ready · tap play to begin" : "Ready with sound · tap play to begin";
      });
    }
  }

  function attachHlsPlayer(video, source, qualitySelect, status, message) {
    var nativeHls = Boolean(video.canPlayType("application/vnd.apple.mpegurl"));
    var applePlatform = /Apple/i.test(navigator.vendor || "") || /iPhone|iPad|iPod/i.test(navigator.userAgent || "");

    qualitySelect.replaceChildren();
    var automatic = el("option", "", "Auto");
    automatic.value = "-1";
    qualitySelect.appendChild(automatic);

    if (nativeHls && applePlatform) {
      video.src = source;
      qualitySelect.disabled = true;
      status.textContent = "Starting automatically…";
      startConfiguredPlayback(video, status);
      return;
    }

    if (window.Hls && window.Hls.isSupported()) {
      activeHls = new window.Hls({
        enableWorker: true,
        startLevel: -1,
        capLevelToPlayerSize: true,
        maxBufferLength: 30,
        backBufferLength: 30
      });
      activeHls.loadSource(source);
      activeHls.attachMedia(video);
      activeHls.on(window.Hls.Events.MANIFEST_PARSED, function (_event, data) {
        setPlayerMessage(message, "");
        status.textContent = "HLS ready · " + data.levels.length + " " + (data.levels.length === 1 ? "quality" : "qualities");
        data.levels.forEach(function (level, index) {
          var label = level.height ? level.height + "p" : Math.round(level.bitrate / 1000) + " kb/s";
          var option = el("option", "", label);
          option.value = String(index);
          qualitySelect.appendChild(option);
        });
        startConfiguredPlayback(video, status);
      });
      activeHls.on(window.Hls.Events.LEVEL_SWITCHED, function (_event, data) {
        if (activeHls.autoLevelEnabled) qualitySelect.value = "-1";
        var level = activeHls.levels[data.level];
        status.textContent = "Playing " + (level && level.height ? level.height + "p" : "HLS");
      });
      activeHls.on(window.Hls.Events.ERROR, function (_event, data) {
        if (!data.fatal) return;
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
          setPlayerMessage(message, "The stream was interrupted. Retrying…");
          activeHls.startLoad();
        } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          setPlayerMessage(message, "The player encountered a media error. Recovering…");
          activeHls.recoverMediaError();
        } else {
          setPlayerMessage(message, "This HLS stream could not be played in the current browser.");
          activeHls.destroy();
          activeHls = null;
        }
      });
      qualitySelect.disabled = false;
      qualitySelect.addEventListener("change", function () {
        if (activeHls) activeHls.currentLevel = Number(qualitySelect.value);
      });
      return;
    }

    if (nativeHls) {
      video.src = source;
      qualitySelect.disabled = true;
      status.textContent = "Starting automatically…";
      startConfiguredPlayback(video, status);
      return;
    }

    qualitySelect.disabled = true;
    status.textContent = "Playback unsupported";
    setPlayerMessage(message, "This browser does not support HLS or Media Source playback.");
  }

  function buildTimeline(item, video, access) {
    var section = el("section", "section");
    var head = el("div", "section-head");
    append(head,
      el("h2", "", "Visual timeline"),
      el("p", "", "A frame every " + catalog.thumbnail_interval_seconds + " seconds · tap to seek")
    );
    var timeline = el("div", "timeline");
    timeline.setAttribute("aria-label", "Video thumbnail timeline");
    item.thumbnails.forEach(function (thumbnail) {
      var button = el("button");
      button.type = "button";
      button.setAttribute("aria-label", "Seek to " + formatDuration(thumbnail.time_seconds));
      var image = el("img");
      image.src = mediaAssetUrl(item, access, thumbnail.url);
      image.alt = "";
      image.loading = "lazy";
      append(button, image, el("time", "", formatDuration(thumbnail.time_seconds)));
      button.addEventListener("click", function () {
        var seek = function () {
          video.currentTime = mediaSeekTarget(video, thumbnail.time_seconds);
          video.focus({ preventScroll: true });
        };
        if (video.readyState >= 1) seek();
        else video.addEventListener("loadedmetadata", seek, { once: true });
        video.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      timeline.appendChild(button);
    });
    append(section, head, timeline);
    return section;
  }

  function buildDetailNavigation(item) {
    var shuffleMode = shuffleRequested();
    var sequence;
    var position;
    if (shuffleMode) {
      var order = ensureShuffleOrder(item.id);
      sequence = order.map(function (id) {
        return catalog.items.find(function (entry) { return entry.id === id; });
      }).filter(Boolean);
      position = sequence.findIndex(function (entry) { return entry.id === item.id; });
    } else {
      sequence = detailSequence(item);
      position = sequence.findIndex(function (entry) { return entry.id === item.id; });
    }
    position = Math.max(0, position);

    var navigation = el("nav", "detail-navigation");
    navigation.setAttribute("aria-label", "Move between gallery videos");
    var back = el("a", "back-link", shuffleMode ? "← Gallery · stop shuffle" : "← Back to gallery");
    back.href = routeHref(null, false);
    back.addEventListener("click", function (event) {
      event.preventDefault();
      navigate(null, { shuffle: false });
    });
    var primaryActions = el("div", "detail-primary-actions");
    primaryActions.appendChild(back);
    if (LIVE_ENABLED) primaryActions.appendChild(buildLiveNowLink());

    var sequenceNote = el("div", "detail-sequence");
    append(sequenceNote,
      el("strong", "", shuffleMode ? "Shuffle play" : "Filtered order"),
      el("span", "", sequence.length ? (position + 1) + " of " + sequence.length : "Current video")
    );

    var steps = el("div", "detail-steps");
    function buildStep(direction, label) {
      var target = sequence.length > 1
        ? sequence[(position + direction + sequence.length) % sequence.length]
        : null;
      var className = "video-step video-step-" + (direction < 0 ? "previous" : "next");
      if (!target) {
        var disabled = el("span", className + " is-disabled");
        append(disabled, el("b", "", label), el("small", "", "No other match"));
        return disabled;
      }
      var link = el("a", className);
      link.href = routeHref(target.id, shuffleMode);
      link.setAttribute("aria-label", label + " video: " + prettyVideoTitle(target.title || target.source_relative));
      append(link,
        el("b", "", direction < 0 ? "← " + label : label + " →"),
        el("small", "", prettyVideoTitle(target.title || target.source_relative))
      );
      link.addEventListener("click", function (event) {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (shuffleMode) goToShuffleNeighbor(item, direction);
        else navigate(target.id, { shuffle: false });
      });
      return link;
    }
    append(steps, buildStep(-1, "Previous"), buildStep(1, "Next"));
    append(navigation, primaryActions, sequenceNote, steps);
    return navigation;
  }

  function renderDetail(item) {
    destroyPlayer();
    var displayTitle = prettyVideoTitle(item.title || item.source_relative);
    document.title = displayTitle + " · " + brandText("gallery_name", "Video Gallery");
    app.replaceChildren();

    app.appendChild(buildDetailNavigation(item));

    var heading = el("header", "detail-heading");
    var sourceLine = el("p", "detail-file");
    append(sourceLine, el("span", "", "Original file"), el("code", "", item.source_relative));
    append(
      heading,
      el("p", "eyebrow", (shuffleRequested() ? "Shuffle playing · " : "Now playing · ") + brandText("owner_name", "Gallery")),
      el("h1", "", displayTitle),
      sourceLine
    );
    app.appendChild(heading);

    var player = el("section", "player-shell");
    player.setAttribute("tabindex", "-1");
    var stage = el("div", "player-stage");
    var video = el("video");
    video.controls = true;
    video.autoplay = FEATURES.autoplay !== false;
    video.muted = FEATURES.unmuted === false;
    video.defaultMuted = FEATURES.unmuted === false;
    video.volume = FEATURES.unmuted === false ? 0 : 1;
    video.playsInline = true;
    video.preload = "auto";
    video.setAttribute("crossorigin", "anonymous");
    video.setAttribute("aria-label", "Play " + displayTitle);
    var playerMessage = el("div", "player-message");
    playerMessage.setAttribute("role", "status");
    append(stage, video, playerMessage);

    var bar = el("div", "player-bar");
    var playerStatus = el("span", "player-status", "Preparing HLS stream…");
    var qualityWrap = el("label", "quality-wrap");
    qualityWrap.appendChild(el("span", "", "Quality"));
    var quality = el("select", "quality-select");
    quality.setAttribute("aria-label", "Streaming quality");
    qualityWrap.appendChild(quality);
    var playerActions = el("div", "player-actions");
    append(playerActions, buildShareButton(item, "detail-share-button", "Copy guest link"), qualityWrap);
    append(bar, playerStatus, playerActions);
    append(player, stage, bar);
    app.appendChild(player);
    video.addEventListener("playing", function () {
      playerStatus.textContent = (video.muted ? "Playing muted · tap the speaker for sound" : "Playing with sound") + (shuffleRequested() ? " · shuffle on" : "");
    });
    video.addEventListener("volumechange", function () {
      if (!video.paused) playerStatus.textContent = (video.muted ? "Playing muted · tap the speaker for sound" : "Playing with sound") + (shuffleRequested() ? " · shuffle on" : "");
    });
    video.addEventListener("ended", function () {
      if (!shuffleRequested()) return;
      playerStatus.textContent = "Shuffle · choosing the next matching video…";
      window.setTimeout(function () {
        if (!video.isConnected) return;
        if (!goToShuffleNeighbor(item, 1)) playerStatus.textContent = "Shuffle finished · this is the only matching video";
      }, 650);
    });
    loadMediaAccess(item).then(function (access) {
      if (!video.isConnected) return;
      video.poster = mediaAssetUrl(item, access, item.poster_url);
      attachHlsPlayer(video, access.hls_url, quality, playerStatus, playerMessage);
    }).catch(function () {
      playerStatus.textContent = "Stream unavailable";
      setPlayerMessage(playerMessage, "The streaming URL could not be prepared. Please reload and try again.");
    });
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () {
        if (!player.isConnected) return;
        var reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        player.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
        window.setTimeout(function () {
          if (!video.isConnected) return;
          try {
            video.focus({ preventScroll: true });
          } catch (_error) {
            video.focus();
          }
        }, reducedMotion ? 0 : 350);
      });
    });

    var contentSignals = buildContentSignals(item);
    app.appendChild(contentSignals);
    loadQualityReport(item).then(function (loaded) {
      if (!loaded || !contentSignals.isConnected) return;
      contentSignals.insertAdjacentElement("afterend", buildQualityReport(item, loaded.report, loaded.base, video));
    });

    var overview = el("section", "section");
    var overviewHead = el("div", "section-head");
    append(overviewHead, el("h2", "", "Media facts"), el("p", "", "Read from the original file"));
    var stats = el("dl", "stat-grid");
    var firstVideo = item.video_streams[0] || {};
    var firstAudio = item.audio_streams[0] || {};
    addStat(stats, "Duration", formatDuration(item.duration_seconds));
    addStat(stats, "Length", durationClass(item).label + " · " + durationClass(item).description);
    addStat(stats, "File size", formatBytes(item.size_bytes));
    addStat(stats, "Resolution", resolution(item));
    addStat(stats, "Source video", titleCaseCodec(firstVideo.codec_name));
    addStat(stats, "Source audio", item.audio_streams.length ? titleCaseCodec(firstAudio.codec_name) : "No audio");
    addStat(stats, "Container", item.format_long_name || item.format_name);
    addStat(stats, "Overall rate", formatBitrate(item.bit_rate));
    addStat(stats, "Uploaded", item.uploaded_at ? formatDate(item.uploaded_at, true) : "Not yet indexed");
    addStat(stats, "Created", item.creation_at ? formatDate(item.creation_at, true) : "Not embedded in source");
    addStat(stats, "Modified", formatDate(item.modified_at, true));
    append(overview, overviewHead, stats);
    app.appendChild(overview);

    var streamSection = el("section", "section");
    var streamHead = el("div", "section-head");
    append(streamHead, el("h2", "", "Source tracks"), el("p", "", (item.video_streams.length + item.audio_streams.length + item.subtitle_streams.length) + " detected"));
    var tracks = el("div", "track-grid");
    item.video_streams.forEach(function (stream, index) { tracks.appendChild(buildTrackCard(stream, "Video", index)); });
    item.audio_streams.forEach(function (stream, index) { tracks.appendChild(buildTrackCard(stream, "Audio", index)); });
    item.subtitle_streams.forEach(function (stream, index) { tracks.appendChild(buildTrackCard(stream, "Subtitle", index)); });
    append(streamSection, streamHead, tracks);
    app.appendChild(streamSection);

    var hlsSection = el("section", "section");
    var hlsHead = el("div", "section-head");
    append(
      hlsHead,
      el("h2", "", "Streaming renditions"),
      el("p", "", "H.264 + AAC · " + Number(catalog.hls_segment_seconds || 6) + "-second HLS segments")
    );
    var table = el("table", "stream-table");
    var thead = el("thead");
    var headRow = el("tr");
    ["Quality", "Dimensions", "Video rate", "Audio rate", "Bandwidth"].forEach(function (label) { headRow.appendChild(el("th", "", label)); });
    thead.appendChild(headRow);
    var tbody = el("tbody");
    item.hls_variants.forEach(function (variant) {
      var row = el("tr");
      append(row,
        el("td", "", variant.name),
        el("td", "", variant.width + "×" + variant.height),
        el("td", "", formatBitrate(variant.video_bitrate)),
        el("td", "", variant.audio_bitrate ? formatBitrate(variant.audio_bitrate) : "No audio"),
        el("td", "", formatBitrate(variant.bandwidth))
      );
      tbody.appendChild(row);
    });
    append(table, thead, tbody);
    append(hlsSection, hlsHead, table);
    app.appendChild(hlsSection);

    if (item.thumbnails.length) {
      var timelinePlaceholder = el("section", "section timeline-loading");
      append(timelinePlaceholder, el("div", "section-head"), el("p", "monitor-note", "Preparing the visual timeline…"));
      app.appendChild(timelinePlaceholder);
      loadMediaAccess(item).then(function (access) {
        if (timelinePlaceholder.isConnected) timelinePlaceholder.replaceWith(buildTimeline(item, video, access));
      });
    }
  }

  function renderRoute() {
    if (!catalog) return;
    var id = currentVideoId();
    if (!id) {
      renderLibrary();
      return;
    }
    var item = catalog.items.find(function (entry) { return entry.id === id; });
    if (!item) {
      document.title = "Video not found · " + brandText("gallery_name", "Video Gallery");
      app.replaceChildren();
      var missing = el("section", "error-state");
      var home = el("a", "button", "Return to the archive");
      home.href = "./";
      home.addEventListener("click", function (event) { event.preventDefault(); navigate(null); });
      append(missing, el("p", "eyebrow", "Not found"), el("h1", "", "That video is no longer listed."), el("p", "", "It may have been moved, renamed, or removed."), home);
      app.appendChild(missing);
      return;
    }
    renderDetail(item);
  }

  function loadCatalog(refreshOnly) {
    fetch("data/catalog.json?_=" + Date.now(), { cache: "no-store", credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) throw new Error("Catalog request returned " + response.status);
        return response.json();
      })
      .then(function (data) {
        if (!data || !Array.isArray(data.items)) throw new Error("Catalog data is invalid");
        var changed = !catalog || catalog.generated_at !== data.generated_at || catalog.items.length !== data.items.length;
        catalog = data;
        headerStatus.textContent = data.items.length + " " + videoNoun(data.items.length) + " · updated " + formatDate(data.generated_at, true);
        updatedNode.textContent = "Catalog updated " + formatDate(data.generated_at, true);
        if (!refreshOnly || (changed && !currentVideoId())) renderRoute();
      })
      .catch(function (error) {
        if (!catalog) showError("The video catalog could not be opened.", "Run the media scanner once, then reload this page. " + error.message);
      });
  }

  function loadContentIndex(refreshOnly) {
    fetch("data/content-index.json?_=" + Date.now(), { cache: "no-store", credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) throw new Error("Content index request returned " + response.status);
        return response.json();
      })
      .then(function (data) {
        if (!data || !data.items || typeof data.items !== "object") return;
        var changed = contentIndex.updated_at !== data.updated_at || Number(contentIndex.analyzed_count || 0) !== Number(data.analyzed_count || 0);
        contentIndex = data;
        var focusedControl = document.activeElement && document.activeElement.closest && document.activeElement.closest(".toolbar");
        if (catalog && currentVideoId() && !refreshOnly) renderRoute();
        else if (catalog && !currentVideoId() && (!refreshOnly || changed) && !focusedControl) renderLibrary();
      })
      .catch(function () {
        // Filename tags remain available if the optional visual analyzer is not installed yet.
      });
  }

  window.addEventListener("popstate", function () {
    loadLibraryStateFromUrl();
    renderRoute();
    if (!currentVideoId()) {
      if (FEATURES.encoder_status) loadEncodingProgress();
      if (FEATURES.content_analysis) loadCategoryProgress();
      if (FEATURES.quality_analysis !== false) loadQualityProgress();
    }
  });
  window.addEventListener("beforeunload", function () {
    destroyPlayer();
    if (telemetryTimer) window.clearInterval(telemetryTimer);
    if (categoryTimer) window.clearInterval(categoryTimer);
    if (qualityTimer) window.clearInterval(qualityTimer);
    if (catalogTimer) window.clearInterval(catalogTimer);
    if (contentIndexTimer) window.clearInterval(contentIndexTimer);
    if (qualityIndexTimer) window.clearInterval(qualityIndexTimer);
    if (liveTimer) window.clearInterval(liveTimer);
  });
  loadLibraryStateFromUrl();
  if (LIVE_ENABLED) {
    loadLiveStatus();
    liveTimer = window.setInterval(loadLiveStatus, LIVE_POLL_MS);
  }
  if (FEATURES.encoder_status) {
    loadEncodingProgress();
    telemetryTimer = window.setInterval(loadEncodingProgress, 5000);
  }
  if (FEATURES.content_analysis) {
    loadCategoryProgress();
    categoryTimer = window.setInterval(loadCategoryProgress, 5000);
    loadContentIndex();
    contentIndexTimer = window.setInterval(function () { loadContentIndex(true); }, 60000);
  }
  if (FEATURES.quality_analysis !== false) {
    loadQualityIndex();
    qualityIndexTimer = window.setInterval(loadQualityIndex, 30000);
    loadQualityProgress();
    qualityTimer = window.setInterval(loadQualityProgress, 5000);
  }
  loadCatalog();
  catalogTimer = window.setInterval(function () { loadCatalog(true); }, 30000);
}());
