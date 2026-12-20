# Configuration

Copy `config/gallery.example.json` to `config/gallery.json` and edit the
copy. Start with the installation directory, site owner, HTTPS URLs and
login settings. The private gallery runs with `cdn.provider` set to `none`.
Enable only the optional jobs you need.

Run `./scripts/install.sh --render-only` to check the settings and inspect
`build/rendered/`. Run `sudo ./scripts/install.sh` on the server to apply them.

## `schema_version`

Use `1`. The installer rejects other schema versions.

## `instance_id`

Use 1 to 40 lowercase letters, numbers or hyphens. Each installation needs
its own ID. This name appears in systemd units and status commands. Keep
it stable after installation.

## `install`

| Key | Meaning |
|---|---|
| `document_root` | Isolated absolute directory served by Apache. The installer refuses a nonempty unmarked directory. |
| `owner` | Existing Unix account that owns media, cache, data, and encoder work. On control-panel hosting, use the domain account. |
| `private_dir` | Optional secrets/model directory outside the web root. Empty means `/etc/hls-video-gallery/INSTANCE_ID`. |

Choose paths without whitespace. The installer uses them in systemd units.

## `site`

| Key | Meaning |
|---|---|
| `public_base_url` | Exact HTTPS gallery URL without a trailing slash, including a path such as `/video` when applicable. |
| `main_site_url` | HTTPS URL used by Back to site links. |
| `language` | HTML language code, such as `en` or `en-US`. |
| `public_landing` | Show a public landing page with **Enter gallery**. Catalog privacy depends on `access.basic_auth`. |

## `brand`

Set the owner name, gallery title and public landing-page text here. `profile_image` and
`social_image` can be absolute paths or paths relative to the configuration file
or repository. Supported files are JPG, PNG, and WebP.

If `social_image` is empty, the package uses its generic social card. If
`profile_image` is empty, no gallery portrait is shown.

## `theme`

Set colors as six-digit hex values with a leading `#`. The installer
writes the overrides to `assets/theme.css`. You can change the page colors
without rebuilding the media.

## `access`

| Key | Meaning |
|---|---|
| `basic_auth` | Keep this on to require a gallery login. Live streaming requires it. |
| `realm` | Browser login prompt label. |
| `public_share_links` | Allow a guest to watch one version of a recording by link. Requires `cdn.provider` set to `bunny`. |

For the first install, put one `username:password` pair per line in
`config/users.txt`. Keep this file private. The installer stores bcrypt
hashes outside the web root. Once you’ve verified access, remove
`config/users.txt` and run `sudo ./scripts/add-user.sh viewer` to add
or update a login. If you leave the file in place, the installer rebuilds
the entire login list from it on each run.

## `gallery`

| Key | Meaning |
|---|---|
| `page_size` | Videos per page, 1–100. |
| `autoplay` | Requests playback when a detail page is ready. Browsers may still require a tap. |
| `unmuted` | Requests sound by default. Browser autoplay rules commonly block sound until a user gesture. |
| `show_encoder_status` | Displays the live FFmpeg/queue panel to authenticated viewers. |
| `show_content_analysis` | Loads the visual results and shows the category worker’s status. Filename hints work independently. |
| `show_quality_analysis` | Displays objective quality status and cached reports to authenticated viewers. |
| `title_words` | Lowercase filename words that need exact capitalization. |

## `encoding`

| Key | Default | Meaning |
|---|---:|---|
| `max_height` | `1080` | Maximum output height. The encoder keeps smaller sources at or below their original height. |
| `preset` | `superfast` | Select an x264 preset from `ultrafast`, `superfast`, `veryfast`, `faster`, `fast`, or `medium`. |
| `video_bitrate` | `6500000` | Upper limit on the target video bitrate in bits per second. Smaller renditions can use a lower target. |
| `audio_bitrate` | `160000` | Upper limit on the target AAC bitrate in bits per second. |
| `thumbnail_interval` | `10` | Seconds between timeline frames. |
| `thumbnail_width` | `480` | Maximum JPEG width without upscaling. |
| `hls_segment_seconds` | `6` | Target segment and GOP interval, 2–30 seconds. |
| `settle_seconds` | `30` | Minimum unchanged age before a newly uploaded file is processed. |
| `failure_retry_seconds` | `300` | Delay before retrying a failed source. |
| `cache_retention_seconds` | `86400` | Minimum age of an unused cache directory before automatic cleanup, in seconds. |

The scanner uses relative path, byte size and modification time in
nanoseconds to identify each source version. A change to size or timestamp
creates a new version. Renaming a file also changes its gallery ID. Once
the old version leaves the catalog, its guest link stops working.

## `content_analysis`

Set `enabled` to `true` to run the worker and `gallery.show_content_analysis`
to `true` to show its results. Run `sudo ./scripts/install.sh` and then
`sudo ./scripts/install-analyzer.sh` to install the model environment.

The default service samples every third thumbnail, capped at 72 frames per
video. MobileCLIP2-S0 compares each sample with the configured prompts.
A label describes the recording as a whole. Confidence reflects the model’s
score and coverage reflects the fraction of sampled frames with evidence.
Brief events can fall between samples.

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `false` | Run visual analysis in the background. |
| `taxonomy` | `config/tags-general.json` | File containing the categories and prompts. |
| `items_per_run` | `4` | Maximum videos in a batch. |
| `interval_seconds` | `210` | Time between batches. |
| `max_load` | `1.5` | Defer when the one-minute load average exceeds this value. |
| `threads` | `1` | CPU threads used by the model. |

Each category needs a unique `key`, a display `label`, a `group`, a
`threshold` from `0.5` to `0.99`, `filename_patterns`, and at least one
`positive` and one `negative` prompt. Filename patterns provide text hints
even when the model is off. See the [supplied tags](../config/tags-general.json).

## `quality_analysis`

The worker compares the finished HLS encode with the source video. Set
`quality_analysis.enabled` to run it and `gallery.show_quality_analysis` to
show the results in the gallery. Playback quality selection is independent
of both settings.

| Key | Default | Meaning |
|---|---:|---|
| `enabled` | `false` | Builds the C++ analyzer and report renderer, then enables the instance's quality timer. |
| `items_per_run` | `1` | Maximum videos measured serially during one timer activation, 1–20. |
| `interval_seconds` | `1` | Delay between completed timer activations, 1–86400 seconds. |
| `max_load` | `0` | One-minute load limit. At `0` the worker still checks for competing jobs and locks. |
| `threads` | `2` | Analyzer processing threads, restricted to 1–2. |
| `frame_rate` | `30` | Aligned comparison frames per second, 1–120. The standard scoring baseline is 30. |
| `scene_threshold` | `10` | FFmpeg source-scene change threshold, 0.1–100. |
| `min_scene_seconds` | `2` | Shorter detected fragments are merged with an adjacent scene. |
| `failure_retry_seconds` | `30` | Cooldown before retrying one failed source/cache version. |

If visual analysis is enabled, the quality worker waits for that video’s
current cache key and tag settings to match a completed analysis. With
visual analysis off, measurement can start as soon as encoding finishes.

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
authenticated. OBS publishes to MediaMTX over RTMPS. Apache proxies only the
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

The installer verifies the pinned MediaMTX download, generates separate
publisher, HLS-reader and API credentials, and enables the status and
certificate services. It adds the recording watcher only when archiving
is on. A root-only Apache include supplies the HLS reader credentials to
the local proxy.

In OBS, choose **Custom** and paste the complete RTMPS URL from the
root-only `PRIVATE_DIR/live-obs.txt` into **Server**. Leave **Stream Key**
empty. The URL contains the publisher credentials and stream path.
Keep it out of Git, browser settings and the document root.

Send H.264 video and AAC audio with a two-second keyframe interval.
MediaMTX repackages the stream as HLS and optionally fMP4. Live HLS
stays on the server. After the scanner processes a finished recording
it follows the same delivery settings as any other video.

## `cdn`

Leave `provider` at `none` for local delivery. With `bunny`, point
`config_file` at `config/bunny.env`. The sync worker copies HLS files and
thumbnails for all eligible videos. Sharing one video by link requires
`access.public_share_links` as well. See [Bunny CDN setup](BUNNY_CDN.md).

## Render without installing

To choose a different output directory, run the renderer directly.

```bash
python3 scripts/configure.py \
  --config config/gallery.json \
  --output build/preview
```

The rendered directory contains no plaintext login, live-publisher, or Bunny
Storage password. The real installer separately creates narrowly scoped secret
files.
