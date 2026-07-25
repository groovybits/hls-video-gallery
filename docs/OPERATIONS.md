# Operations

Examples below use the instance ID `my-video-gallery` and document root
`/var/www/html/videos`. Substitute your configured values.

## Services

| Unit | Purpose |
|---|---|
| `hls-gallery-my-video-gallery-scan.timer` | Checks for stable changed sources after each scan completes. |
| `hls-gallery-my-video-gallery-scan.service` | One locked, one-at-a-time FFmpeg/catalog pass. |
| `hls-gallery-my-video-gallery-media-permissions.path` | Notices newly copied source files. |
| `hls-gallery-my-video-gallery-media-permissions.timer` | Fallback permission check for replaced files. |
| `hls-gallery-my-video-gallery-media-permissions.service` | Makes supported sources readable by the configured site account. |
| `hls-gallery-my-video-gallery-monitor.service` | Publishes live FFmpeg and queue telemetry. |
| `hls-gallery-my-video-gallery-analyzer.timer` | Optional low-priority visual-tag batches. |
| `hls-gallery-my-video-gallery-analyzer.service` | Optional cached-thumbnail model run. |
| `hls-gallery-my-video-gallery-quality.timer` | Optional post-encode objective-quality batches. |
| `hls-gallery-my-video-gallery-quality.service` | Serial VMAF/SSIM/PSNR/pHash measurement worker. |
| `hls-gallery-my-video-gallery-bunny.service` | Optional continuous Bunny upload/prune worker. |
| `hls-gallery-my-video-gallery-live.service` | Optional MediaMTX RTMPS ingest and HLS remux; fMP4 recording is added only when replay archiving is explicitly enabled. |
| `hls-gallery-my-video-gallery-live-status.service` | Publishes the current allowlisted live/offline state for the authenticated UI and terminal command. |
| `hls-gallery-my-video-gallery-live-archive.path` | Watches for completed MediaMTX recordings when archiving is enabled. |
| `hls-gallery-my-video-gallery-live-archive.service` | Atomically hands one completed recording to `media/Live/`. |
| `hls-gallery-my-video-gallery-live-cert.timer` | Periodically checks the configured RTMPS certificate and key. |
| `hls-gallery-my-video-gallery-live-cert.service` | Validates and refreshes private MediaMTX TLS copies, restarting it only after a change. |

Useful commands:

```bash
systemctl status hls-gallery-my-video-gallery-scan.timer
systemctl list-timers 'hls-gallery-*'
journalctl -fu hls-gallery-my-video-gallery-scan.service
journalctl -fu hls-gallery-my-video-gallery-analyzer.service
journalctl -fu hls-gallery-my-video-gallery-quality.service
journalctl -fu hls-gallery-my-video-gallery-bunny.service
journalctl -fu hls-gallery-my-video-gallery-live.service
journalctl -fu hls-gallery-my-video-gallery-live-status.service
journalctl -fu hls-gallery-my-video-gallery-live-archive.service
```

The scan log is also written to `data/scan.log` for control panels and ordinary
SSH sessions.

## Terminal status

```bash
hls-gallery-status-my-video-gallery --watch
hls-gallery-status-my-video-gallery --watch --command --all
hls-gallery-status-my-video-gallery --json
```

Queue position and total describe the current scan run, not the all-time catalog.
Pending sources are processed oldest upload first, and the same telemetry feeds
the authenticated web status panel.

Optional quality analysis has a separate status command:

```bash
hls-gallery-quality-status-my-video-gallery --watch
hls-gallery-quality-status-my-video-gallery --watch --all --command
hls-gallery-quality-status-my-video-gallery --json
```

Its queue contains only current catalog versions that do not yet have a current
quality report. It processes one video at a time, defers to encoding and visual
analysis, and uses shared locks so those jobs cannot start during a measurement.
The displayed forecast learns from completed analysis-time/source-duration
ratios; before enough history exists it intentionally uses a conservative
estimate.

To refresh only the compact dashboard and self-contained standalone HTML for
completed measurements, without decoding video or running VMAF, use:

```bash
hls-gallery-quality-status-my-video-gallery --render-reports-only
```

## Live streaming

After enabling `live_stream` and rerunning the dependency and application
installers, check all live components before opening OBS:

```bash
systemctl status hls-gallery-my-video-gallery-live.service
systemctl status hls-gallery-my-video-gallery-live-status.service
systemctl status hls-gallery-my-video-gallery-live-archive.path
systemctl status hls-gallery-my-video-gallery-live-cert.timer
hls-gallery-live-status-my-video-gallery
hls-gallery-live-status-my-video-gallery --watch
hls-gallery-live-status-my-video-gallery --json
```

The root-only `PRIVATE_DIR/live-obs.txt` contains the exact RTMPS server URL and
its component values for OBS. Use OBS's Custom service, paste that URL into
Server, and leave Stream Key empty; the URL already includes the stream path and
publisher authentication. Do not paste the private file or URL into a ticket,
terminal transcript, chat, or repository.

Recommended OBS output:

- H.264 video and AAC audio;
- a constant two-second keyframe interval matching the default live segment
  duration;
- 30 fps unless the content requires more;
- a bitrate the slowest expected viewer connection can sustain; and
- one directly playable rendition rather than server-side live transcoding.

With that format, MediaMTX remuxes the OBS packets into HLS and, when replay
archiving is enabled, fMP4. It does not decode the picture, so CPU use remains
low. The scanner, visual analyzer, and quality analyzer defer while a fresh live
heartbeat is active. Normal queued work resumes after the stream ends, or after
the recording handoff finishes when replay archiving is enabled.

The authenticated browser polls `live-access.php`, never the raw worker status
file. While live, Apache proxies only a session-scoped HLS playlist and
allowlisted segment filenames from the loopback MediaMTX listener. The player
requests muted inline autoplay because phones generally reject autoplay with
sound. “Tap for sound” is expected behavior, not a server fault.

MediaMTX does not trust anonymous localhost requests. Its publisher, HLS reader,
and Control API each use a different generated credential and permission. The
HLS credential is injected only by a root-owned Apache include scoped to the
configured host and live route; the API credential is available only to the
status worker through `PRIVATE_DIR/live-status.env`.
The installer supports standard `httpd` `conf.d`, Debian/Ubuntu
`conf-available`, and DirectAdmin's `httpd-includes.conf` hook without placing
the credential in that shared hook file.

### Network and TLS

- Allow inbound TCP to `live_stream.rtmps_port` only. Restrict it to trusted
  broadcaster source addresses at the provider firewall when practical.
- Keep `live_stream.hls_port` and `live_stream.api_port` closed externally.
  They are loopback-only implementation ports and must still reject anonymous
  local requests on shared hosts.
- Keep ordinary HTTPS/443 available for authenticated gallery and HLS viewers.
- Ensure the configured certificate covers the gallery/ingest hostname and the
  full chain is current.
- Apache needs rewrite, headers, proxy, and proxy-http support. On a
  SELinux-enforcing host, its policy must permit the narrowly scoped loopback
  proxy connection; do not disable SELinux globally.

After a certificate renewal, the timer will copy the certificate and matching
key into the private runtime directory and restart MediaMTX only when bytes
changed. To check immediately:

```bash
systemctl start hls-gallery-my-video-gallery-live-cert.service
systemctl status hls-gallery-my-video-gallery-live-cert.service
journalctl -u hls-gallery-my-video-gallery-live-cert.service --since today
```

### Replay archiving

Replay archiving is off by default. When `live_stream.archive` is explicitly
enabled, MediaMTX writes fMP4 outside the public
media collection. The archive path/service notices a completed recording,
validates its queued file identity, and atomically places it in `media/Live/`
with a collision-safe timestamped `.mp4` name. Growing or partial recordings are
never exposed to the normal scanner. A broadcast longer than
`max_recording_hours` can produce more than one archived source file.

The completed file then behaves like any other source: the scan timer assigns
upload order, creates VOD HLS and thumbnails, and queues optional content and
quality analysis. The live panel shows finalization progress and links to the
replay after its catalog item is ready.

If a stream or host stops unexpectedly, inspect the live and archive service
journals before moving any recording by hand. Restarting the archive path unit
is safe; do not copy a still-growing recording directly into `media/`.

## Adding, replacing, and deleting media

- Add: finish copying a file into `media/`. It is processed after `settle_seconds`.
- Administrator uploads are automatically reassigned to the configured site
  account and made readable; the scanner itself remains unprivileged.
- Replace: replace the source while preserving its relative path. The changed size
  or mtime creates a new cache version and invalidates its prior guest link.
- Rename: treated as deleting one gallery ID and adding another.
- Delete: the next scan removes it from the catalog immediately. After
  `cache_retention_seconds`, generated cache output is removed.

Supported extensions include 3GP, AVI, FLV, M2TS, M4V, MKV, MOV, MP4, MPEG/MPG,
MTS, MXF, OGV, TS, WebM, and WMV. Actual decodability depends on the installed
FFmpeg build.

Hidden files/directories and symlinks under `media/` are ignored.

## Cache cleanup

The scanner retains unchanged output indefinitely and never re-encodes it merely
because time passed. Old versions are subject to the configured grace period.

For an immediate, explicit cleanup:

```bash
sudo -u www-data /var/www/html/videos/_tools/cleanup_cache.py --dry-run
sudo -u www-data /var/www/html/videos/_tools/cleanup_cache.py
```

The cleanup tool requires the application marker and a valid live catalog, takes
the scan lock, and only removes directory names matching the generated cache
format. Unknown directories are ignored.

## Backups

Back up:

- source `media/`;
- `config/gallery.json`;
- the private directory, especially `users.htpasswd`, `share.key`, and
  `live.env`, `live-status.env`, and `live-obs.txt` when live streaming is
  enabled;
- `data/content-overrides.json` if you use manual tag corrections.

The `cache/` directory can be recreated from sources, so it is optional. Catalog
and visual-analysis JSON can also be rebuilt, though saving them avoids work.
Objective quality output under `data/quality/` and `data/quality-index.json` can
also be regenerated, but backing it up can avoid many hours of full-frame
measurement. `data/quality-cards.json` is a small derived browser projection and
does not need to be backed up separately.

Never publish a backup containing Bunny credentials or the Basic Auth file.

## Updating encoding settings

Edit `config/gallery.json`, then rerun:

```bash
sudo ./scripts/install.sh
```

If the encoding hash changed, `data/force-rebuild` is created. The next complete
scan rebuilds every source once, then removes the marker. If the scan is
interrupted, it safely resumes and reuses already completed current-version
output where appropriate.

## Troubleshooting

### The player is blank

1. Open browser developer tools and check requests for `master.m3u8` and `.ts`.
2. Confirm `.htaccess` is honored and MIME types are present.
3. Confirm completed cache directories are traversable (`0755`) and files readable.
4. Run `scripts/doctor.sh`.
5. Check `data/scan.log` for build errors.

### OBS cannot connect

1. Confirm OBS is using `rtmps://`, not unencrypted `rtmp://`.
2. Re-enter the values from root-only `live-obs.txt`; do not infer or reuse a
   web-gallery password.
3. Confirm the RTMPS certificate covers the hostname and has not expired.
4. Check the provider and host firewalls for the configured RTMPS TCP port.
5. Check `hls-gallery-my-video-gallery-live.service` and its journal.

Do not open the HLS or API ports to work around an ingest failure.

### OBS connects but the gallery remains offline

- Run `hls-gallery-live-status-my-video-gallery --watch`.
- Check the live-status service journal and the MediaMTX service journal.
- Confirm OBS is publishing H.264/AAC to the configured stream path.
- Confirm the server clock is synchronized; stale-heartbeat checks are
  deliberately fail-closed.

### The live service cannot read `live_ingest.py`

The installer verifies that its dedicated, non-login live account can traverse
the configured document root. Some hosting control panels give a parent
directory to a different traversal group even when the site files themselves
have the expected owner and group.

Use `namei -l /var/www/html/videos/_tools/live_ingest.py` to locate the
restrictive parent. Grant the live account execute-only access to that parent,
not read access to unrelated contents, then rerun the installer. For example:

```bash
setfacl -m u:hlslive-my-video-gallery:--x /path/to/restrictive/parent
```

Do not make a private home or domain directory world-readable as a workaround.

### Live status appears but playback fails

- Confirm Apache proxy and proxy-http modules are enabled and `.htaccess` is
  honored.
- Run the doctor and confirm the root-owned Apache live-auth include exists,
  is mode `0600`, and anonymous loopback HLS/API probes are rejected.
- Request the authenticated `live-access.php` endpoint in the same browser; do
  not attempt to expose `data/live-status.json`.
- Confirm the browser URL is HTTPS and has not redirected to another hostname.
- Check requests under the session-scoped `live/` URL for authentication,
  proxy, MIME, or mixed-content errors.
- Treat muted autoplay and the tap-for-sound prompt as normal mobile behavior.

### A completed live replay is missing

- Check `hls-gallery-my-video-gallery-live-archive.path` and the archive service
  journal.
- Confirm `live_stream.archive` is enabled and `media/Live/` is writable by the
  configured gallery owner.
- Confirm the broadcast is fully stopped; only completed recordings are handed
  to the scanner.
- Then inspect the ordinary scan service and `data/scan.log`.

### A newly uploaded file is not visible

- Verify its extension is supported.
- Wait through `settle_seconds`.
- Confirm the upload has stopped changing the file.
- Check `systemctl status hls-gallery-my-video-gallery-media-permissions.service`
  if the file was copied by another account.
- Run a scan manually and watch the scan log.
- Use `ffprobe` on the source; incomplete browser-recorded WebM files may require
  the scanner’s packet-timestamp fallback and therefore take longer to probe.

### Browser keeps asking for a password

Confirm the site remains on one HTTPS hostname, there is no redirect between
hostnames, the realm is stable, and a proxy is not stripping `Authorization`.
Browser Basic Auth caching is browser-controlled.

### SELinux

The installer runs `restorecon` when available. Custom document roots may still
need an administrator-defined persistent file-context rule. Do not solve this by
disabling SELinux globally.

### DirectAdmin or other control panels

Set `install.owner` to the domain account and `document_root` to an isolated
subdirectory such as `.../public_html/video`. Confirm the panel’s Apache template
permits `.htaccess` overrides for that path.

### Quality analysis is waiting or missing

- Confirm both `quality_analysis.enabled` and
  `gallery.show_quality_analysis` have the intended values; the first runs work,
  while the second displays it.
- Run `ffmpeg -hide_banner -filters` and confirm `libvmaf`, `scdet`,
  `colorspace`, `zscale`, and `tonemap` are present.
- Check the quality status reason. Active encoding, visual analysis, the
  one-minute load ceiling, or another quality worker can legitimately defer it.
- If visual analysis is enabled, the exact current cache version must finish that
  stage before entering the quality queue.
- Check `systemctl status hls-gallery-my-video-gallery-quality.timer` and the
  quality service journal.

Quality reports are source-aware and settings-aware. An unchanged video is not
remeasured merely because time passed. Replacing or touching a source, or
changing a quality setting, makes the prior report stale without rebuilding HLS
solely for the quality stage. See
[Objective quality analysis](QUALITY_ANALYSIS.md) for scoring and standalone use.
