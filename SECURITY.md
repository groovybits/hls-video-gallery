# Security policy

## Reporting a vulnerability

Do not open a public issue containing credentials, share tokens, private filenames,
or a reproducible exploit against a live gallery. Contact the repository owner
privately and include the affected version and a minimal reproduction.

## Deployment expectations

- Use HTTPS. The shipped Apache rules redirect HTTP to HTTPS.
- Keep `config/gallery.json`, `config/users.txt`, and `config/bunny.env` out of Git.
- Keep the generated private directory outside the document root.
- Use long, unique passwords and rotate them if a configuration file is exposed.
- Treat guest share URLs as bearer secrets. Anyone holding one can watch that one
  cached version until its source is replaced or removed.
- Review the Apache virtual host to ensure `AllowOverride All` (or equivalent
  explicit rules) applies to the gallery directory.
- Keep `/usr/local/libexec/hls-video-gallery/prepare-media-permissions.py`
  root-owned. The permission service deliberately skips symlinks and unsupported
  file types while making source videos readable by the unprivileged scanner.
- Keep objective quality reports behind the gallery's authentication. Generated
  JSON, CSV, and HTML can disclose source-relative filenames, durations, scene
  boundaries, and detailed per-frame measurements even though they do not expose
  the original source file.
- Do not point the standalone quality analyzer at untrusted playlists or paths
  under a more privileged account. The gallery service runs it as the configured
  unprivileged site owner and validates catalog-derived source/cache paths.
- Keep the OS, Apache, PHP, FFmpeg, and Python packages updated.

## Live streaming

The optional live path is private by design:

- Publish from OBS with RTMPS. Do not expose or document an unencrypted RTMP
  fallback.
- Require `access.basic_auth` whenever `live_stream.enabled` is true. Live HLS
  uses the same HTTPS origin and authenticated Apache boundary as the gallery.
- Expose only the configured RTMPS TCP port to publishers. Restrict it to known
  source addresses when practical. MediaMTX HLS and API ports must remain bound
  to loopback and blocked by host/provider firewalls.
- Loopback is not a security boundary on a multi-user host. Keep the generated
  HLS-reader and API credentials enabled, distinct, and private. Do not restore
  MediaMTX's anonymous localhost user.
- Keep the generated Apache live-auth include root-only. It is scoped to the
  exact gallery host and live filename pattern and replaces the viewer's Basic
  Auth header only immediately before the loopback proxy request.
- Treat `PRIVATE_DIR/live-obs.txt` as a credential file. It contains the
  generated publisher secret, must remain outside the document root, and should
  be readable only by administrators who configure OBS.
- Do not place the publisher password in `gallery.json`, OBS screenshots,
  service command lines, shell history, browser JavaScript, logs, tickets, or
  Git. The same rule applies to `live.env`, `live-status.env`, and the root-only
  Apache live-auth include. Rerunning the installer preserves valid generated
  secrets; remove the private files first only when intentionally rotating them.
- Keep certificate source files and their private runtime copies narrowly
  permissioned. The certificate-refresh service verifies that the certificate
  and key match before replacing the MediaMTX copies.
- Keep raw `data/live-status.json` denied by Apache. It can contain operational
  details. Authenticated browsers poll `live-access.php`, which reconstructs an
  allowlisted response and exposes only a fresh, current session.
- Keep HLS URLs session-scoped and same-origin. The client rejects non-HTTPS or
  cross-origin live playlist URLs even if an endpoint is misconfigured.
- Do not make `live-access.php` or `live/` part of the public teaser exceptions.
  Password-free VOD share tokens do not grant access to the live stream.
- Do not open the MediaMTX API or HLS listener publicly to diagnose a proxy
  problem. Fix Apache proxy modules, authentication, firewall, or SELinux policy
  instead.
- Replay recording and library handoff are disabled unless
  `live_stream.archive` is explicitly enabled. When enabled, keep growing
  recordings outside `media/` and the document root. Only the archive handoff
  should place a completed, validated recording into `media/Live/`.

The recommended H.264/AAC path is a remux, not a live transcode. Besides reducing
CPU load, avoiding a shell-launched per-stream transcoder keeps the live service
smaller and easier to confine. Background VOD and analysis workers defer while a
fresh live session is active.

RTMPS protects ingest in transit, and gallery authentication controls viewing;
neither prevents an authorized publisher or viewer from saving and
redistributing the broadcast.

This project does not provide DRM. Authentication and signed URLs control access;
an authorized viewer can still record or redistribute media.
