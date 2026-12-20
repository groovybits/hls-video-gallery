# Operations

After an upload, check the scanner first. Once the video appears in the
library, check the optional tag, quality or CDN job you’re waiting for.
For live video, start with the live status command.

The commands below use `my-video-gallery` and `/var/www/html/videos`.
Use your own instance name, site account and installation directory.

| What you want to check | Command |
| --- | --- |
| Encoding progress and queue | `hls-gallery-status-my-video-gallery --watch` |
| Visual tagging | `systemctl status hls-gallery-my-video-gallery-analyzer.timer` |
| Quality measurements | `hls-gallery-quality-status-my-video-gallery --watch` |
| Bunny synchronization | `hls-gallery-bunny-status-my-video-gallery` |
| Live playback status | `hls-gallery-live-status-my-video-gallery --watch` |

## Services

| Unit | Purpose |
|---|---|
| `hls-gallery-my-video-gallery-scan.timer` | Checks for stable changed sources after each scan completes. |
| `hls-gallery-my-video-gallery-scan.service` | Scans the collection, encodes one file at a time and updates the catalog. |
| `hls-gallery-my-video-gallery-media-permissions.path` | Notices newly copied source files. |
| `hls-gallery-my-video-gallery-media-permissions.timer` | Fallback permission check for replaced files. |
| `hls-gallery-my-video-gallery-media-permissions.service` | Makes supported sources readable by the configured site account. |
| `hls-gallery-my-video-gallery-monitor.service` | Publishes live FFmpeg and queue telemetry. |
| `hls-gallery-my-video-gallery-analyzer.timer` | Optional low-priority visual-tag batches. |
| `hls-gallery-my-video-gallery-analyzer.service` | Scores visual tags on cached thumbnails. |
| `hls-gallery-my-video-gallery-quality.timer` | Schedules comparisons after encoding. |
| `hls-gallery-my-video-gallery-quality.service` | Serial VMAF/SSIM/PSNR/pHash measurement worker. |
| `hls-gallery-my-video-gallery-bunny.service` | Optional continuous Bunny upload/prune worker. |
| `hls-gallery-my-video-gallery-live.service` | Receives RTMPS, repackages it as HLS and optionally records fMP4 for replays. |
| `hls-gallery-my-video-gallery-live-status.service` | Publishes the current allowlisted live/offline state for the authenticated UI and terminal command. |
| `hls-gallery-my-video-gallery-live-archive.path` | Watches for completed MediaMTX recordings when archiving is enabled. |
| `hls-gallery-my-video-gallery-live-archive.service` | Atomically hands one completed recording to `media/Live/`. |
| `hls-gallery-my-video-gallery-live-cert.timer` | Periodically checks the configured RTMPS certificate and key. |
| `hls-gallery-my-video-gallery-live-cert.service` | Validates and refreshes private MediaMTX TLS copies, restarting it only after a change. |

Check the timer and follow the log for the service you’re using.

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

Queue position counts the files in the current scan. Pending sources run
oldest upload first. The status panel in the signed-in gallery uses the same
data. Processing FPS and real-time speed come from completed HLS segments or
thumbnail intervals, so those estimates move as output appears.

Use the quality status command for post-encode measurements.

```bash
hls-gallery-quality-status-my-video-gallery --watch
hls-gallery-quality-status-my-video-gallery --watch --all --command
hls-gallery-quality-status-my-video-gallery --json
```

Its queue contains only current catalog versions that do not yet have a current
quality report. It processes one video at a time, defers to encoding and visual
analysis, and uses shared locks so those jobs cannot start during a measurement.
The displayed forecast learns from completed analysis-time/source-duration
ratios. Early estimates have less data to work with.

To refresh the dashboard and standalone HTML, run the renderer against
the existing reports. This skips decoding and measurement.

```bash
hls-gallery-quality-status-my-video-gallery --render-reports-only
```

## Live streaming

After enabling `live_stream.enabled` and running the installers, check the
services before opening OBS. The archive watcher applies only when
`live_stream.archive` is enabled.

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
Server, and leave Stream Key empty. The URL already includes the stream path and
publisher authentication. Do not paste the private file or URL into a ticket,
terminal transcript, chat, or repository.

Set OBS to H.264 video with AAC audio. Start with 30 fps and a constant
two-second keyframe interval to match the default segment length. OBS
supplies one rendition, so choose a bitrate your viewers can sustain.

MediaMTX repackages the packets as HLS and, with replay archiving enabled,
fMP4. The scanner, visual analyzer, and quality analyzer defer while a fresh live
heartbeat is active. Normal queued work resumes after the stream ends, or after
the recording handoff finishes when replay archiving is enabled.

The signed-in browser polls `live-access.php` for the current status. While live, Apache proxies only a session-scoped HLS playlist and
allowlisted segment filenames from the loopback MediaMTX listener. The player
requests muted inline autoplay because phones generally reject autoplay with
sound. Use **Tap for sound** to unmute the player.

MediaMTX does not trust anonymous localhost requests. Its publisher, HLS reader,
and Control API each use a different generated credential and permission. The
HLS credential is injected only by a root-owned Apache include scoped to the
configured host and live route. The API credential is available only to the
status worker through `PRIVATE_DIR/live-status.env`.
The installer supports standard `httpd` `conf.d`, Debian/Ubuntu
`conf-available`, and DirectAdmin's `httpd-includes.conf` hook without placing
the credential in that shared hook file.

### Network and TLS

- For OBS ingest, allow TCP on `live_stream.rtmps_port`. Restrict it to trusted
  broadcaster source addresses at the provider firewall when practical.
- Keep `live_stream.hls_port` and `live_stream.api_port` closed externally.
  They are loopback-only implementation ports and must still reject anonymous
  local requests on shared hosts.
- Keep ordinary HTTPS/443 available for authenticated gallery and HLS viewers.
- Ensure the configured certificate covers the gallery/ingest hostname and the
  full chain is current.
- Apache needs rewrite, headers, proxy, and proxy-http support. On a
  SELinux-enforcing host, its policy must permit the narrowly scoped loopback
  proxy connection. Keep SELinux enabled.

After a certificate renewal, the timer will copy the certificate and matching
key into the private runtime directory and restart MediaMTX only when bytes
changed. Use these commands to check immediately.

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

The completed file follows the usual upload process. The scan timer assigns
upload order, creates VOD HLS and thumbnails, and queues optional content and
quality analysis. The live panel shows finalization progress and links to the
replay after its catalog item is ready.

If a stream or host stops unexpectedly, inspect the live and archive service
journals before moving any recording by hand. Restarting the archive path unit
leaves the source untouched. Keep growing recordings outside `media/`.

## Adding, replacing, and deleting media

| Change | What the scanner does |
| --- | --- |
| Add a file under `media/` | Waits until the last modification is at least `settle_seconds` old. |
| Replace a file at the same path | A size or timestamp change creates a new version. The old guest link stops resolving once that version leaves the catalog. |
| Rename a file | Retires the old gallery ID and adds a new one. |
| Remove a file | Removes its listing on the next scan. Cleanup considers the age of the unused cache directory. |

A separate permission service assigns supported administrator uploads to
the configured site account. That account runs the scanner.

Supported extensions include 3GP, AVI, FLV, M2TS, M4V, MKV, MOV, MP4, MPEG/MPG,
MTS, MXF, OGV, TS, WebM, and WMV. Actual decodability depends on the installed
FFmpeg build.

Hidden files/directories and symlinks under `media/` are ignored.

## Cache cleanup

The scanner reuses current output. Automatic cleanup checks the modification
time of each unused cache directory against `cache_retention_seconds`. A
directory that’s already old enough can be removed on the first scan after
the source disappears.

Manual cleanup skips that waiting period. First review the list.

```bash
sudo -u www-data /var/www/html/videos/_tools/cleanup_cache.py --dry-run
```

Run the following only when you’re ready to remove the listed output.

```bash
sudo -u www-data /var/www/html/videos/_tools/cleanup_cache.py
```

The cleanup tool checks the application marker and current catalog and
takes the scan lock. It recognizes generated cache and temporary build
directories. It skips unknown names and symlinks.

## Backups

Keep a protected copy of the files you need for a restore.

- Original recordings in `media/`
- `config/gallery.json` and, if enabled, `config/bunny.env`
- Your private directory, including `users.htpasswd`, `share.key` if sharing
  is enabled and the live credential files `live.env`, `live-status.env` and
  `live-obs.txt` when applicable
- `data/ingest-order.json` to retain the original upload order and dates
- `data/content-overrides.json` for manual corrections

The `cache/` directory can be recreated from sources, so it is optional. Catalog
and visual-analysis JSON can also be rebuilt, though saving them avoids work.
Objective quality output under `data/quality/` and `data/quality-index.json` can
also be regenerated, but backing it up can avoid many hours of full-frame
measurement. `data/quality-cards.json` is a small derived browser projection and
does not need to be backed up separately.

Never publish a backup containing Bunny credentials or the Basic Auth file.

## Updating encoding settings

Edit `config/gallery.json` and run the installer again.

```bash
sudo ./scripts/install.sh
```

A change to the encoding settings hash creates `data/force-rebuild`.
The scanner removes the marker at the end of a run with no errors.
Check `data/scan.log` if it remains after a scan.

## Troubleshooting

### The player is blank

1. Open browser developer tools and check requests for `master.m3u8` and `.ts`.
2. Confirm `.htaccess` is honored and MIME types are present.
3. Confirm completed cache directories are traversable (`0755`) and files readable.
4. Run `scripts/doctor.sh`.
5. Check `data/scan.log` for build errors.

### OBS cannot connect

1. Confirm the OBS server address begins with `rtmps://`.
2. Re-enter the server address from the root-only `live-obs.txt`. OBS uses
   its own credentials.
3. Confirm the RTMPS certificate covers the hostname and has not expired.
4. Check the provider and host firewalls for the configured RTMPS TCP port.
5. Check `hls-gallery-my-video-gallery-live.service` and its journal.

Do not open the HLS or API ports to work around an ingest failure.

### OBS connects but the gallery remains offline

- Run `hls-gallery-live-status-my-video-gallery --watch`.
- Check the live-status service journal and the MediaMTX service journal.
- Confirm OBS is publishing H.264/AAC to the configured stream path.
- Check the server clock. An expired heartbeat makes the gallery report the stream as offline.

### The live service cannot read `live_ingest.py`

The installer verifies that its dedicated, non-login live account can traverse
the configured document root. Some hosting control panels give a parent
directory to a different traversal group even when the site files themselves
have the expected owner and group.

Use `namei -l /var/www/html/videos/_tools/live_ingest.py` to locate the
restrictive parent. Grant the live account only the traversal permission it
needs, then rerun the installer. Substitute the correct user and path below.

```bash
setfacl -m u:hlslive-my-video-gallery:--x /path/to/restrictive/parent
```

Do not make a private home or domain directory world-readable as a workaround.

### Live status appears but playback fails

- Confirm Apache proxy and proxy-http modules are enabled and `.htaccess` is
  honored.
- Run the doctor and confirm the root-owned Apache live-auth include exists,
  is mode `0600`, and anonymous loopback HLS/API probes are rejected.
- Check `live-access.php` in the signed-in browser. Keep the raw worker
  file `data/live-status.json` private.
- Confirm the browser URL is HTTPS and has not redirected to another hostname.
- Check requests under the session-scoped `live/` URL for authentication,
  proxy, MIME, or mixed-content errors.
- Treat muted autoplay and the tap-for-sound prompt as normal mobile behavior.

### A completed live replay is missing

- Check `hls-gallery-my-video-gallery-live-archive.path` and the archive service
  journal.
- Confirm `live_stream.archive` is enabled and `media/Live/` is writable by the
  configured gallery owner.
- Confirm the broadcast has stopped and the recording has finished.
- Then inspect the ordinary scan service and `data/scan.log`.

### A newly uploaded file is not visible

- Verify its extension is supported.
- Wait through `settle_seconds`.
- Confirm the upload has stopped changing the file.
- Check `systemctl status hls-gallery-my-video-gallery-media-permissions.service`
  if the file was copied by another account.
- Run a scan manually and watch the scan log.
- Check the source with `ffprobe`. Incomplete browser-recorded WebM files may require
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

Set `install.owner` to the domain account and `install.document_root` to an isolated
subdirectory such as `.../public_html/video`. Confirm the panel’s Apache template
permits `.htaccess` overrides for that path.

### Quality analysis is waiting or missing

- Confirm both `quality_analysis.enabled` and
  `gallery.show_quality_analysis` are set as intended. The first runs the
  worker and the second displays results.
- Run `ffmpeg -hide_banner -filters` and confirm `libvmaf`, `scdet`,
  `colorspace`, `zscale`, and `tonemap` are present.
- Check the quality status reason. Active encoding, visual analysis, the
  one-minute load ceiling, or another quality worker can legitimately defer it.
- If visual analysis is enabled, the exact current cache version must finish that
  stage before entering the quality queue.
- Check `systemctl status hls-gallery-my-video-gallery-quality.timer` and the
  quality service journal.

The worker reuses a matching report. A change to the source version, analyzer,
comparison frame rate or scene settings can trigger fresh measurements.
Scheduling changes alone leave existing results in place. See
[Objective quality analysis](QUALITY_ANALYSIS.md) for scoring and standalone use.
