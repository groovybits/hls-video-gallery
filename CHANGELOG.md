# Changelog

All notable changes are documented here.

## Unreleased

- Preserve the requested timestamp when seeking from the quality report or
  thumbnail timeline in the final 100 milliseconds of a video.

## 1.5.2 — 2026-07-24

- Made completed live-stream replay archiving an explicit opt-in instead of the
  default, while retaining `live_stream.archive: true` for installations that
  want automatic VOD imports.
- Hid replay-to-library promises and archive progress in the live panel whenever
  archiving is disabled.
- Kept the archive watcher disabled when replay archiving is off so stale
  private queue entries cannot be imported unexpectedly.

## 1.5.1 — 2026-07-24

- Fixed native HLS playback on iPhone and iPad by priming MediaMTX's required
  iOS cookie from authenticated live-status discovery while retaining
  current-session proxy validation and private internal HLS credentials.

## 1.5.0 — 2026-07-24

- Added optional private OBS ingest over RTMPS using a pinned,
  checksum-verified MediaMTX binary and per-instance systemd services.
- Added an authenticated same-origin live HLS proxy and a fail-closed,
  allowlisted status/playback endpoint. Raw worker state, publisher credentials,
  loopback HLS, and the MediaMTX API remain inaccessible to viewers.
- Added distinct generated credentials for the loopback HLS reader and Control
  API, with a root-only, host-scoped Apache header injector so other local
  accounts cannot bypass gallery authentication on shared hosts.
- Added a responsive live panel with offline, starting, live, ending, error, and
  archive states; dedicated HLS reconnect handling; muted inline autoplay;
  tap-for-sound/play fallback; and a dynamic LIVE NOW link from VOD pages.
- Added optional fMP4 replay archiving with atomic handoff into `media/Live/`,
  after which the existing scanner creates the normal VOD HLS, thumbnails,
  metadata, tags, and quality results.
- Added certificate/key validation and periodic private RTMPS certificate
  refresh, generated root-only OBS credentials, live terminal status, and
  explicit loopback/firewall boundaries.
- Added an install-time live-service traversal check with narrowly scoped ACL
  guidance for hosting panels that restrict a document root's parent directory.
- Deferred VOD scanning and optional analysis while a fresh live session is
  active, and recommended direct H.264/AAC remuxing instead of CPU-intensive
  live transcoding.

## 1.4.1 — 2026-07-23

- Brought the self-contained `report.html` artifact up to the same detailed
  multi-metric experience as the authenticated video page, including
  scene/segment overlays, inspection, zooming, and complete drill-down tables.
- Added a separate C++ report renderer so completed JSON measurements can be
  refreshed without decoding video or running VMAF again.
- Reclassified standalone HTML as a fingerprinted presentation cache while
  keeping `report.json` and `frames.csv` as the immutable measurement identity.
- Added an explicit presentation-only backfill command and exact HLS segment
  detail when the gallery dashboard projection is available.

## 1.4.0 — 2026-07-23

- Replaced the compact quality timeline with an interactive, Grafana-inspired
  explorer that compares overall score, Standard and Phone VMAF, normalized
  SSIM and PSNR, pHash, and temporal consistency on one 0–100 chart.
- Added range zooming, keyboard inspection, exact-time playback, quality-band
  backgrounds, scene overlays, HLS-segment boundaries, and a fixed multi-metric
  readout for close comparison.
- Added complete scene and HLS-segment drill-down tables with timeline/weakest
  sorting, per-metric averages and worst deciles, byte sizes, and focus/play
  controls.
- Added a separately versioned `dashboard.json` presentation cache. It is
  backfilled from existing frame reports and exact media playlists without
  decoding video, rerunning VMAF, or invalidating current quality reports.
- Kept a report-only fallback with nominal segment boundaries so older
  installations remain useful while the small dashboard cache is prepared.

## 1.3.2 — 2026-07-23

- Removed the multi-minute gaps between objective-quality jobs: the queue now
  checks again after one second without timer jitter, while failed measurements
  become eligible for retry after 30 seconds. Never-attempted videos run before
  expired retries so one broken source cannot starve the queue. Completed and
  resource-waiting queues adaptively poll every 30 seconds to avoid idle churn.
- Allowed `quality_analysis.max_load` to be `0`, disabling the self-defeating
  one-minute load gate while retaining process checks, locks, low priority, and
  the two-core CPU quota.
- Fixed periodic wrong-frame comparisons when 60 fps sources are measured
  against 30 fps HLS output by preserving the source time base through frame
  selection.
- Added reference-only YADIF preprocessing for genuinely interlaced sources,
  matching the HLS encoder instead of comparing progressive output to combed
  source frames.
- Matched the reference probe, filter graph, and interlace decision to the
  exact global source video stream selected by the encoder. This avoids false
  low scores for files containing cover art, proxy, or alternate video tracks.
- Selected the highest explicit HLS rendition for measurement and invalidated a
  cached report when its encoded output is rebuilt in place.

## 1.3.1 — 2026-07-23

- Kept the quality-analysis overview visible while its timer is idle, waiting
  for another media task, or temporarily unable to refresh telemetry.
- Added overall quality, Standard VMAF, SSIM, PSNR, and pHash summaries to
  video cards using one compact authenticated summary request.
- Kept the full worker index private and ignored late responses from overlapping
  browser refreshes so older telemetry cannot replace newer results.
- Added the newest completed report to idle browser and terminal status.
- Backfilled compact summaries from existing cached reports without
  reprocessing their source videos.

## 1.3.0 — 2026-07-23

- Added an optional, low-priority post-encode objective-quality queue.
- Added a standalone C++17 analyzer with Standard VMAF, Phone VMAF, SSIM, PSNR,
  and perceptual-hash measurements from one paired FFmpeg pass.
- Added frame-level CSV/JSON output, scene-aware scoring, a standalone visual
  report, live command-line and browser progress, and per-video quality views.
- Added source- and settings-aware report caching, safe stale-report cleanup,
  failure cooldowns, and shared locks that avoid competing with encoding or
  optional visual categorization.
- Added installation, configuration, operations, security, and validation
  support for the quality-analysis feature.

## 1.2.1 — 2026-07-23

- Fixed macOS SSH and SCP startup failures caused by placing `ControlPath` under
  the space-containing `Library/Application Support` directory.

## 1.2.0 — 2026-07-23

- Added a double-clickable macOS collection manager.
- Added direct Apple Photos selection and album exports using unmodified
  originals, including automatic retrieval of iCloud-backed originals.
- Added atomic SCP uploads, upload-order inventory, live processing status,
  source details, and confirmation-protected source deletion.

## 1.1.0 — 2026-07-23

- Added persistent upload timestamps and upload-order sorting in the gallery.
- Changed the encoding queue to oldest-upload-first order and labeled that order
  in live status.
- Added automatic ownership and permission repair for newly uploaded media,
  including files copied by an administrator account.

## 1.0.1 — 2026-07-23

- Added synchronized pagination controls above and below the video grid.
- Hid pagination controls when the active filters fit on one page.

## 1.0.0 — 2026-07-22

- Initial public release.
- Configurable branding, theme, paths, authentication, HLS settings, and taxonomy.
- Incremental one-decode HLS and thumbnail pipeline with source-aware caching.
- Phone-friendly player, pagination, search, sorting, duration filters, tag filters,
  previous/next navigation, and filtered shuffle playback.
- Live browser and terminal views for queue, FFmpeg progress, FPS, ETA, and commands.
- Optional low-priority visual classification from cached thumbnails.
- Optional Bunny Storage/CDN synchronization, signed playback, and guest share links.
- AlmaLinux/Rocky and Debian/Ubuntu dependency installers.
