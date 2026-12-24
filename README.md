# TapeDeck · GroovyVideoBench

**Release reference · 1.6.0 · [Suite Beta 15](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.15)** · [Rebuild the public tape catalog](tools/tape-archive/) · [Changelog](CHANGELOG.md)

**[GroovyVideoBench](https://ensomnia.net/lab/videobench/) · Your video lab. From signal to screen.**

[Ensomnia Labs](https://ensomnia.net/lab/) · The lab that never sleeps.

By Christi Kennedy

[Full changelog](CHANGELOG.md) · [Reproduce the tests](CHANGELOG.md#reproduce-the-final-frame-regression) · [All commits](https://github.com/groovybits/hls-video-gallery/commits/main/)

TapeDeck is the HLS library in GroovyVideoBench. [Browse the public tapes](https://ensomnia.net/hls-video-gallery/) to play an example and inspect its frame maps, or [install your own library](#install-the-gallery) for private recordings.

The repository keeps its original `hls-video-gallery` name. Existing watch links, commands, service names, saved tapes and storage paths still work.

[Open the tape shelf](https://ensomnia.net/hls-video-gallery/bench.html#shelf) in GroovyVideoBench to play both HLS renditions, save a local comparison or open another window. The [Rust archive builder](tools/tape-archive/) provides the streaming test catalog and separate FrameAlign CLI and FFmpeg reports.

Beta 15 uses [archive version 1.6.0](https://github.com/groovybits/hls-video-gallery/tree/suite-v0.2.0-beta.15) and the [shared player](https://github.com/groovybits/videobench/tree/suite-v0.2.0-beta.15/tools/tape-window). In **My tapes**, open a saved comparison or choose **Report** to download its measurements and capture warnings. Local tape saves copy both active videos into browser storage. Clearing site data can erase them.

For a fresh native comparison, use [framealign 0.3.0-beta.10](https://crates.io/crates/framealign/0.3.0-beta.10) and [ffmpeg-phalign 0.2.0-beta.10](https://crates.io/crates/ffmpeg-phalign/0.2.0-beta.10) with the [paired FFmpeg build](https://github.com/groovybits/ffmpeg-phalign/blob/suite-v0.2.0-beta.15/BRIDGE.md). See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.15/suite.json) for the exact source revisions.

To create your own variants from a local master, use [GroovyVideoBench experiments](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.15/EXPERIMENTS.md) on Mac or from the command line. The public tape catalog keeps its existing recordings and measurements.

[Archive a private recording](tools/tape-archive/STORAGE.md) locally, restore a verified tape folder or [run MinIO with Compose](tools/tape-archive/STORAGE.md#run-minio-locally-with-compose) for S3 storage.

## Try an experiment

Open [Current](https://ensomnia.net/hls-video-gallery/?video=current). Its 180p encode wins on the composite score at its own resolution. At the same display size, 360p scores higher. Watch the weakest segment in both versions to see where detail changed.

For a repeatable recipe, start with a broadcast master or a streaming clip. Hold the scene, resolution and frame rate steady. Vary only the bitrate, then compare file size, matched frames and visible detail.

**Planned work.** Groovy Super Intelligence (GSI 🇺🇸) would use measurements from a run to suggest a recipe for your next experiment. You would review the settings and decide whether to run it. A shared media catalog with editorial review and publishing is a separate future project.

## Self-hosted recordings

Upload videos to your own server, find them in a private catalog and play
them on demand. You can send someone a link to one recording and keep the
rest of the list behind a login.

[Watch Current](https://ensomnia.net/hls-video-gallery/?watch=current) opens
a single video. [Open its report](https://ensomnia.net/hls-video-gallery/?video=current)
to compare the 180p and 360p encodes and jump to a frame in the player.

The [sample library](https://ensomnia.net/hls-video-gallery/) is a separate
static site. Its three clips, watch links and precomputed reports are public.
A video you open from your computer stays in your browser. Only the published
clips have reports and share links. [Check or rebuild the sample gallery’s
link preview](docs/public-demo/README.md).

[More video tools](https://ensomnia.net/lab/)

## How the private library works

The full gallery runs on Apache. It serves recordings directly from your
server, with no database or front-end build step. A CDN is optional. The
built-in password-free guest links use Bunny.

1. Copy a recording into `media/` or select it in Finder or Photos with the
   [Mac Gallery Manager](docs/MAC_MANAGER.md). Uploads go to your server.
2. The scanner waits for the file to settle, then runs FFmpeg. One decode
   feeds both the HLS encoder and the thumbnail timeline. Each video appears
   in the catalog as soon as it’s ready.
3. Sign in, search by title or filename, or sort by upload date. Open a
   recording and pick a thumbnail to start watching at that point.
4. With [guest sharing](#share-one-video) enabled, click **Share** on a card
   or **Copy guest link** on the player. Anyone with that link can watch that
   version of the video. They don’t get a login or a list of the other videos.

The supplied configuration keeps the catalog behind Apache Basic Auth.
Visitors see a landing page with **Enter gallery**. Set `site.public_landing`
to `false` to go straight to the login. The names, page text, images and
colors come from your configuration.

![Default private library social card](site/assets/default-social-card.png)

## Install the gallery

### Prepare the server

Start with a Linux server running systemd and Apache 2.4. You’ll need root
access for installation, a working HTTPS virtual host, PHP 7.4 or newer
configured to serve PHP files, and an existing Unix account for the site.
The dependency script installs PHP CLI and Apache utilities. The web server
and its PHP handler need to be in place separately.

Enable Apache rewrite, headers, Basic Auth and file-based authentication.
Allow the gallery’s `.htaccess` rules in its own directory. Adjust this
path to match `install.document_root`.

```apache
<Directory "/var/www/html/videos">
    AllowOverride All
    Require all granted
</Directory>
```

If a reverse proxy terminates TLS, configure it to set
`X-Forwarded-Proto: https` on HTTPS requests.

The dependency installer supports AlmaLinux 9 and 10, Rocky Linux 9 and 10,
and Debian and Ubuntu releases with the required packages. On AlmaLinux and
Rocky it enables CRB, EPEL and RPM Fusion. See the
[AlmaLinux multimedia instructions](https://wiki.almalinux.org/series/system/SystemSeriesA06.html)
and [RPM Fusion packages](https://download1.rpmfusion.org/free/el/).
Debian and Ubuntu use the distribution’s [FFmpeg package](https://packages.debian.org/search?keywords=ffmpeg).

For a manual setup, install Python 3.8 or newer, OpenSSL, `htpasswd`, FFmpeg
and ffprobe. FFmpeg needs H.264 encoding through `libx264`, AAC, scaling,
MJPEG and HLS. The optional analysis and live streaming sections below list
their dependencies.

### Configure the site

Keep this checkout outside the web root. Run the following on the server.

```bash
git clone https://github.com/groovybits/hls-video-gallery.git
cd hls-video-gallery
sudo ./scripts/install-dependencies.sh
cp config/gallery.example.json config/gallery.json
cp config/users.example config/users.txt
chmod 600 config/users.txt
nano config/gallery.json
nano config/users.txt
```

| Setting | What to put there |
| --- | --- |
| `instance_id` | A unique name for this gallery’s systemd units and status commands. Keep it stable across updates. |
| `install.document_root` | The absolute path to a dedicated, initially empty directory served by Apache. |
| `install.owner` | The Unix account that owns the site files and runs the scanner. |
| `site.public_base_url` | The full HTTPS gallery URL, including its path, with no trailing slash. |
| `site.main_site_url` | The HTTPS address for the link back to your main site. |
| `brand` | Your name, gallery title, page text and optional images. Review what a visitor will see on the landing page and a shared video. |
| `access.basic_auth` | Leave this set to `true` to keep the list and video details private. |

Replace the sample login in `config/users.txt`. Use one `username:password`
pair per line. The installer writes bcrypt hashes outside the web root.
The default private directory is `/etc/hls-video-gallery/<instance_id>`.
See [Configuration](docs/CONFIGURATION.md) for paths, permissions and settings.

### Install and check access

```bash
./scripts/install.sh --render-only
sudo ./scripts/install.sh
sudo ./scripts/doctor.sh --config config/gallery.json
```

The first command checks the settings and renders the site and units under
`build/rendered/`. The installer deploys the site and starts the services.
The doctor checks the server’s dependencies and configuration.

Open the gallery in a signed-out browser. With the default settings, **Enter
gallery** should ask for credentials. Check that `data/catalog.json` also
requires a login before you put private recordings on the server.

Once you’ve verified the login, remove `config/users.txt` from the checkout.
An installer run that finds the file rebuilds the login list from it.
Use this command to add a viewer or change a password after that.

```bash
sudo ./scripts/add-user.sh viewer
```

## Upload, find and play a recording

The commands below use the sample instance name `my-video-gallery`, directory
`/var/www/html/videos` and account `www-data`. Use the paths and status
commands printed by your installer.

```bash
cp my-video.mp4 /var/www/html/videos/media/
hls-gallery-status-my-video-gallery --watch
```

The scanner checks for stable files on a timer. The default wait is 30 seconds
from the last modification. A root-owned permission watcher makes supported
uploads readable by the site account. The scanner processes one recording
at a time, oldest upload first.

The default encode produces one H.264 stream, up to 1080p, with AAC if the
source has audio. It avoids upscaling, targets six-second HLS segments
and saves a thumbnail every ten seconds. The player uses browser HLS
support or the bundled hls.js.

The library shows ten videos per page by default. Search, filter by length
or tags, sort by upload time or modification time, and use **Previous**,
**Next** or shuffle within the filtered list. **Media facts**, **Source
tracks** and **Streaming renditions** show what came in and what the encoder
produced.

**Recently uploaded** and **First uploaded** use the scanner’s recorded
order. On the first scan of an existing collection, file modification times
supply the initial upload dates. Later scans record when a new file first
appears. The original creation and modification dates are separate.

### Upload from a Mac

Run this in a checkout on the Mac.

```bash
./scripts/install-mac-manager.sh
```

Open `HLS Gallery Manager.command` in your home Applications folder. Enter
the server, SSH user and remote gallery root. The SSH account needs write
access to `media/`. Choose a Finder file, your current Photos selection or
a Photos album. Photos retrieves iCloud originals as needed.

The manager transfers each file over SCP under a temporary name and renames
it when the upload finishes. You can browse queued and published files,
check processing status, inspect a recording or confirm a source deletion.
[Mac Gallery Manager](docs/MAC_MANAGER.md) covers permissions and command-line use.

## Share one video

For a private library served directly from Apache, leave `cdn.provider` set
to `none`. A link copied from the address bar still requires a gallery login.
To give somebody access to just one video without a login, configure
[Bunny Storage and CDN](docs/BUNNY_CDN.md).

1. Create a Storage Zone and a Pull Zone backed by that storage. Enable token
   authentication and allow the gallery origin in the Pull Zone’s CORS settings.
2. Copy `config/bunny.example.env` to `config/bunny.env`, set mode `600` and
   fill in the storage and delivery settings. Set `BUNNY_CORS_READY=1` after
   checking CORS.
3. In `config/gallery.json`, set `cdn.provider` to `bunny` and
   `cdn.config_file` to `config/bunny.env`. Set `access.public_share_links`
   to `true` and leave `access.basic_auth` enabled.
4. Reinstall and check the sync status.

```bash
sudo ./scripts/install.sh
hls-gallery-bunny-status-my-video-gallery
```

Bunny sync copies the completed streams and thumbnails for the catalog.
Choosing **Share** determines which watch link you give someone. A signed-in
viewer can play a recording from the server while it’s still syncing. The
guest link needs that recording’s CDN copy to be ready.

Open the copied `/watch/<token>` link in a separate signed-out browser.
Check that the title, poster and video load and that the library still asks
for a login. Anyone who receives or forwards the link can use it.

The watch link is tied to the catalog’s version of the source. The signed
CDN addresses it requests at playback time expire separately. Once the
scanner drops that version after a rename, removal or replacement, the old
watch link stops resolving. A viewer can still save or forward a copy of
the video. See [Security](SECURITY.md).

## Check the encode

The status panel below the gallery shows queue position, processing speed,
frames per second, the current thumbnail and estimated time remaining.
At `2×`, FFmpeg processes two seconds of video per second of elapsed time.
This panel tracks encoding after the upload. It doesn’t measure upload speed.

```bash
hls-gallery-status-my-video-gallery --watch --all --command
sudo journalctl -fu hls-gallery-my-video-gallery-scan.service
```

The first command includes the queue and active FFmpeg command. The second
follows the scanner log. Use either while a recording is being processed.

### Compare the encode with its source

The **Quality** control in the player selects a stream. The **Encoded
quality report** measures what changed between the source and the encode.
If a score drops, select that frame in the chart and watch the video there.

Analysis is off by default. Set `quality_analysis.enabled` and
`gallery.show_quality_analysis` to `true`. The first runs the worker. The
second shows the results in the signed-in gallery. You’ll need a C++17
compiler, Make and FFmpeg with `libvmaf`, `scdet`, `colorspace`, `zscale` and
`tonemap`.

```bash
sudo ./scripts/install-dependencies.sh
sudo ./scripts/install.sh
hls-gallery-quality-status-my-video-gallery --watch
```

By default the analyzer scales the reference to the encoded picture size,
aligns both videos at 30 fps and compares every aligned frame. The score
combines standard VMAF, SSIM, PSNR and 64-bit perceptual hash similarity.
The summary gives extra weight to the lowest-scoring tenth of the frames.
Phone VMAF, when available, and temporal hash consistency are reported separately.

Open a video to inspect scores by frame, scene or HLS segment, jump to the
weakest scene, download JSON or CSV, or open the standalone HTML report.
These reports can contain filenames and timing details. Keep them private.

The worker waits for encoding and any enabled visual tagging to finish.
It runs one comparison at a time with a two-core limit and reuses matching
reports. The default retry delay is 30 seconds.
[Objective quality analysis](docs/QUALITY_ANALYSIS.md) covers the formula, HDR handling and the standalone command for comparing a
source and encode on demand.

### Find videos by what’s in the picture

Filename hints work from the text in a filename. Optional visual analysis
uses MobileCLIP2-S0 to score the categories in
[`config/tags-general.json`](config/tags-general.json). The supplied labels
cover activities, group size, setting and framing.

Set `content_analysis.enabled` and `gallery.show_content_analysis` to `true`.
Install the gallery first, then the model and its Python environment.

```bash
sudo ./scripts/install.sh
sudo ./scripts/install-analyzer.sh
```

The worker samples every third cached thumbnail, up to 72 per video. Short
events can fall between samples. The output is a set of labels for a video.
It doesn’t identify people, draw boxes around objects or follow them from
frame to frame.

Under **All content tags**, choose **Visual analysis only** or **Filename
hints only**. Open **Content signals** on a video to see the two sources
side by side. Check the picture before relying on a label.

## Stream live from OBS

Live streaming is off by default. It uses RTMPS for publishing, MediaMTX to
repackage H.264 and AAC as HLS, and Apache to serve the stream under the same
hostname and login as the gallery. The player starts muted when autoplay is
allowed. The panel shows an offline state when the broadcast ends.

1. Provide a certificate and matching private key for the gallery hostname.
   Enable Apache’s proxy and proxy-http modules. The installer also needs
   `curl`, a trusted CA bundle and `tar`.
2. Set `live_stream.enabled` to `true` in `config/gallery.json`, configure the
   certificate paths and stream settings, and keep `access.basic_auth` enabled.
3. Allow the configured RTMPS TCP port from the broadcaster’s addresses where
   possible. Keep the MediaMTX HLS and control API listeners on loopback.
4. Run the installers and check the status.

```bash
sudo ./scripts/install-dependencies.sh
sudo ./scripts/install.sh
hls-gallery-live-status-my-video-gallery --watch
```

The installer verifies the pinned MediaMTX download and generates separate
publisher, HLS reader and API credentials. A root-only Apache include supplies
the reader credentials to the local proxy.

In OBS, choose **Custom** and copy the complete server URL from the root-only
`live-obs.txt` in the private directory. The URL contains the publisher
credentials. Keep it private and leave **Stream Key** empty. Use H.264 and
AAC with a two-second keyframe interval.

Set `live_stream.archive` to `true` to save replays. The archive service moves
completed recordings into `media/Live/` for the regular on-demand workflow.
Live streams stay on the server. The scanner and analysis workers defer new
work while a live session is active.

See [Configuration](docs/CONFIGURATION.md#live_stream),
[Operations](docs/OPERATIONS.md#live-streaming) and
[Security](SECURITY.md#live-streaming).

## Update and maintain the library

Back up your recordings, configuration and private directory. From the
checkout, update the code and rerun the installer.

```bash
git pull --ff-only
sudo ./scripts/install.sh
```

The installer preserves media, catalogs, analysis results and caches.
Changing branding leaves the encodes alone. Changes to encoding settings
or the pipeline version can trigger a rebuild.

The scanner reuses a cached version when the source path, size and
modification time match. Removing a source removes its listing on the next
scan. Automatic cleanup retires old cache directories according to
`encoding.cache_retention_seconds`.

To run a scan on demand, start the service for your instance.

```bash
sudo systemctl start hls-gallery-my-video-gallery-scan.service
```

Preview which generated directories are unused before removing them.

```bash
sudo -u www-data /var/www/html/videos/_tools/cleanup_cache.py --dry-run
```

The manual cleanup below removes the unused generated directories immediately.

```bash
sudo -u www-data /var/www/html/videos/_tools/cleanup_cache.py
```

See [Operations](docs/OPERATIONS.md) for service names, logs, backup details
and troubleshooting.

## Repository and releases

| Directory | Contents |
| --- | --- |
| `config/` | Sample settings, login template and tag definitions |
| `docs/` | Setup and operating instructions |
| `presets/` | Starting configurations |
| `scripts/` | Setup, validation, user management and packaging |
| `site/` | Gallery templates, player, PHP endpoints and workers |
| `systemd/` | Service and timer templates |
| `tools/` | Mac Gallery Manager and standalone quality analyzer |

For a new checkout with no remote, add your own repository before publishing.

```bash
git remote add origin git@github.com:YOUR-ACCOUNT/hls-video-gallery.git
git push -u origin main
```

Keep local settings, credentials, source media, generated data and releases
out of Git. Check what’s staged before committing. Run the repository checks
from a checkout with Python 3, Node.js, Make and a C++17 compiler.

```bash
./scripts/validate.sh
```

The packaging script also needs `shasum`. After committing, run
`./scripts/package-release.sh`. It validates the
checkout and writes a source archive, Git bundle and SHA-256 checksums to
`dist/`. The bundle contains the repository history and branches. Clone the
bundle for the release you built.

```bash
git clone "dist/hls-video-gallery-$(cat VERSION).bundle" hls-video-gallery-copy
```

## Development

I used AI to check the code, update the documentation and test the encoding progress display.

## License

The gallery uses the [MIT license](LICENSE). The bundled hls.js distribution
has its own [license notice](site/assets/hls-LICENSE.txt). Model packages and
weights have separate upstream licenses. Check those terms before redistributing
them.
