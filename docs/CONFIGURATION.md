# Configuration

The installer reads `config/gallery.json`. Copy
`config/gallery.example.json` to create it. JSON does not support comments, so
this document describes each section.

## `schema_version`

Must be `1`. The validator rejects unknown schemas rather than guessing.

## `instance_id`

A unique lowercase identifier using letters, numbers, and hyphens. It becomes
part of systemd unit names and status commands. Keep it stable after installation.

## `install`

| Key | Meaning |
|---|---|
| `document_root` | Isolated absolute directory served by Apache. The installer refuses a nonempty unmarked directory. |
| `owner` | Existing Unix account that owns media, cache, data, and encoder work. On control-panel hosting, use the domain account. |
| `private_dir` | Optional secrets/model directory outside the web root. Empty means `/etc/hls-video-gallery/INSTANCE_ID`. |

Paths containing whitespace are deliberately rejected because they are also
rendered into systemd unit directives.

## `site`

| Key | Meaning |
|---|---|
| `public_base_url` | Exact HTTPS gallery URL without a trailing slash, including a path such as `/video` when applicable. |
| `main_site_url` | HTTPS URL used by Back to site links. |
| `language` | HTML language code, such as `en` or `en-US`. |
| `public_landing` | Exposes only the teaser and selected static assets before Basic Auth. The catalog remains protected. |

## `brand`

All visible names and landing-page copy live here. `profile_image` and
`social_image` can be absolute paths or paths relative to the configuration file
or repository. Supported files are JPG, PNG, and WebP.

If `social_image` is empty, the package uses its generic social card. If
`profile_image` is empty, no gallery portrait is shown.

## `theme`

Each value is a six-digit hex color. `accent` and `accent_alt` drive buttons,
meters, focus states, and ambient decoration. The generated `assets/theme.css`
overrides the neutral application defaults without rewriting the main stylesheet.

## `access`

| Key | Meaning |
|---|---|
| `basic_auth` | Protects the gallery with Apache Basic Auth. Recommended. |
| `realm` | Browser login prompt label. |
| `public_share_links` | Enables password-free bearer links for exactly one cached video version. Requires Bunny CDN. |

For initial installation, `config/users.txt` contains one `username:password`
pair per line. It is ignored by Git and converted into bcrypt hashes outside the
web root. Remove it after installation if you prefer, then manage users with
`scripts/add-user.sh`.

## `gallery`

| Key | Meaning |
|---|---|
| `page_size` | Videos per page, 1–100. |
| `autoplay` | Requests playback when a detail page is ready. Browsers may still require a tap. |
| `unmuted` | Requests sound by default. Browser autoplay rules commonly block sound until a user gesture. |
| `show_encoder_status` | Displays the live FFmpeg/queue panel to authenticated viewers. |
| `show_content_analysis` | Displays visual-analysis status and filters. |
| `show_quality_analysis` | Displays objective quality status and cached reports to authenticated viewers. |
| `title_words` | Lowercase filename words that need exact capitalization. |

## `encoding`

| Key | Default | Meaning |
|---|---:|---|
| `max_height` | `1080` | Maximum output height; smaller sources are not enlarged. |
| `preset` | `superfast` | x264 CPU/compression tradeoff: `ultrafast`, `superfast`, `veryfast`, `faster`, `fast`, or `medium`. |
| `video_bitrate` | `6500000` | Maximum bits/s cap. The selected height profile may use less. |
| `audio_bitrate` | `160000` | Maximum AAC bits/s cap. |
| `thumbnail_interval` | `10` | Seconds between timeline frames. |
| `thumbnail_width` | `480` | Maximum JPEG width without upscaling. |
| `hls_segment_seconds` | `6` | Target segment and GOP interval, 2–30 seconds. |
| `settle_seconds` | `30` | Minimum unchanged age before a newly uploaded file is processed. |
| `failure_retry_seconds` | `300` | Delay before retrying a failed source. |
| `cache_retention_seconds` | `86400` | Grace period before automatically removing unreferenced cache versions. |

The cache identity includes source relative path, byte size, and nanosecond mtime.
Unchanged files reuse HLS and thumbnails. Replacing or touching a source changes
its version. Renaming changes its stable gallery ID and guest links.

## `content_analysis`

`enabled` controls the systemd timer. `taxonomy` points to a validated tag JSON
file. `items_per_run`, `interval_seconds`, `max_load`, and `threads` constrain
resource use.

Every taxonomy tag needs:

- a unique `key`, display `label`, and `group`;
- a `threshold` from `0.5` to `0.99`;
- `filename_patterns`;
- one or more `positive` and `negative` visual prompts.

Filename patterns power instant filename hints whether or not the optional model
is installed.

## `quality_analysis`

Objective quality analysis compares each completed HLS rendition with its source
using VMAF, SSIM, PSNR, and perceptual hashes. It is independent of
`gallery.show_quality_analysis`: `enabled` controls background work, while the
gallery flag controls authenticated display.

| Key | Default | Meaning |
|---|---:|---|
| `enabled` | `false` | Builds the C++ analyzer and report renderer, then enables the instance's quality timer. |
| `items_per_run` | `1` | Maximum videos measured serially during one timer activation, 1–20. |
| `interval_seconds` | `1` | Delay between completed timer activations, 1–86400 seconds. |
| `max_load` | `0` | Optional one-minute load ceiling; `0` disables this gate while process/lock checks remain active. |
| `threads` | `2` | Analyzer processing threads, restricted to 1–2. |
| `frame_rate` | `30` | Aligned comparison frames per second, 1–120. The standard scoring baseline is 30. |
| `scene_threshold` | `10` | FFmpeg source-scene change threshold, 0.1–100. |
| `min_scene_seconds` | `2` | Shorter detected fragments are merged with an adjacent scene. |
| `failure_retry_seconds` | `30` | Cooldown before retrying one failed source/cache version. |

When `content_analysis.enabled` is true, the rendered quality service waits for a
current content-analysis record for each video. The installer also pins the
expected analyzer/taxonomy version into the quality service, so a self-consistent
but stale category index cannot unlock measurements after an upgrade. Both
optional stages remain separate; quality analysis begins only after that
prerequisite and encoding are complete.

Changing `frame_rate`, `scene_threshold`, or `min_scene_seconds` changes the
measurement signature and queues fresh reports. Scheduling, load, retry,
thread-count, and prerequisite-policy changes reuse valid metric results. None
of these settings rebuilds HLS media. The service is capped at two CPU cores
even if the host has more processors. See
[Objective quality analysis](QUALITY_ANALYSIS.md) for the exact scoring formula,
HDR normalization, standalone CLI, and outputs.

## `live_stream`

Private live streaming is optional and disabled by default. Enabling it requires
`access.basic_auth` so the browser status endpoint and same-origin HLS remain
authenticated. OBS publishes to MediaMTX over RTMPS; Apache proxies only the
current session's allowlisted HLS filenames from a loopback listener.

| Key | Default | Meaning |
|---|---:|---|
| `enabled` | `false` | Installs and starts the per-instance MediaMTX, status, and certificate-refresh units. The archive watcher starts only when `archive` is also enabled. |
| `title` | `Live now` | Heading shown in the authenticated live panel. |
| `autoplay` | `true` | Requests muted inline playback when a live HLS session becomes ready. Browsers may still require a tap. |
| `archive` | `false` | Opt in to recording completed broadcasts and atomically handing them to `media/Live/` for normal VOD processing. |
| `status_poll_seconds` | `4` | Browser and status refresh interval, 2–60 seconds. |
| `stale_after_seconds` | `15` | Age after which an unrefreshed live state is treated as an error, 5–300 seconds and at least twice the poll interval. |
| `rtmps_port` | `1936` | Public TCP ingest port used by OBS. |
| `hls_port` | `8888` | Loopback-only MediaMTX HLS port reached through Apache. Do not expose it publicly. |
| `api_port` | `9997` | Loopback-only MediaMTX control/status port. Do not expose it publicly. |
| `stream_path` | `live` | Lowercase MediaMTX publishing path included in the generated OBS server URL. |
| `publisher_username` | `obs` | Nonsecret OBS publisher username. The generated password is stored only in the private directory. |
| `tls_certificate` | empty | Path to the PEM certificate/full chain for the gallery hostname. Required when enabled. |
| `tls_private_key` | empty | Path to the matching PEM private key. Required when enabled. |
| `hls_segment_seconds` | `2` | Target live HLS segment duration, 1–10 seconds. Match OBS's keyframe interval for predictable latency. |
| `hls_segment_count` | `7` | Number of live segments retained in the rolling playlist, 7–30. Low-latency HLS requires at least seven. |
| `max_recording_hours` | `12` | Maximum duration of one fMP4 archive segment before a longer broadcast rolls into another file, 1–72 hours. |

The RTMPS, HLS, and API ports must be distinct. The certificate and private-key
paths must refer to different files without whitespace, and the installer
verifies that their public keys match before copying narrowly permissioned
runtime copies. Both the configured paths and their resolved targets must remain
outside `install.document_root`. Renewable symlink paths, including Certbot's
stable `live/` paths, are preserved so the certificate-refresh timer follows
future renewals. The certificate must cover the hostname in
`site.public_base_url`.

When enabled, the normal installer:

- installs a pinned, checksum-verified MediaMTX binary;
- generates distinct high-entropy publisher, HLS-reader, and API passwords;
- stores OBS connection details in root-only
  `PRIVATE_DIR/live-obs.txt`;
- binds HLS and API listeners to loopback and requires their separate internal
  credentials;
- installs a root-only Apache include that authenticates and proxies only the
  exact current live HLS route; and
- enables certificate refresh, live status, and optional archive handoff units.

The private publisher password is not placed in `gallery.json`, `config.js`,
catalog data, browser status, or installation output. In OBS's Custom service,
use the exact RTMPS server URL from `live-obs.txt` and leave Stream Key empty;
the generated URL already includes the configured path and publisher
authentication. Do not copy that file into the document root or a repository.

The recommended ingest is H.264 video plus AAC audio with a two-second keyframe
interval. MediaMTX can then remux the stream to HLS and fMP4 without a live
transcode. Server-side multi-rendition live encoding is intentionally not the
default because it consumes the same CPU needed by VOD preparation and optional
analysis.

Live HLS is not uploaded through the Bunny Storage synchronization worker.
Completed archived broadcasts become ordinary VOD items and follow the normal
CDN behavior after the scanner processes them.

## `cdn`

`provider` is `none` or `bunny`. With Bunny, `config_file` points to an ignored
environment file. See [Bunny CDN setup](BUNNY_CDN.md).

## Render without installing

Use this on a workstation or CI runner:

```bash
python3 scripts/configure.py \
  --config config/gallery.json \
  --output build/preview
```

The rendered directory contains no plaintext login, live-publisher, or Bunny
Storage password. The real installer separately creates narrowly scoped secret
files.
