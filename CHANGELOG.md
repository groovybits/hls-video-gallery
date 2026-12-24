# TapeDeck · Changelog and tests

By [Christi Kennedy](https://github.com/groovybits)

[Run the tests](#reproduce-the-final-frame-regression) · [Latest commits](https://github.com/groovybits/hls-video-gallery/commits/main/) · [Releases](https://github.com/groovybits/hls-video-gallery/releases) · [Version history](#version-history)

[Source at b5f24cb](https://github.com/groovybits/hls-video-gallery/tree/b5f24cbea5104b2d8053d7450ff34229c904a8c1) · [History through b5f24cb](https://github.com/groovybits/hls-video-gallery/commits/b5f24cbea5104b2d8053d7450ff34229c904a8c1/) · [Installation guide](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/README.md) · [Public sample report](https://ensomnia.net/hls-video-gallery/?video=current)

The gallery turns uploaded recordings into HLS playlists and thumbnail timelines. Its optional quality analyzer compares the selected source stream with an encoded rendition. The installed player preserves the requested time when a viewer selects one of the last pictures in a report or thumbnail strip.

## Perception Studio 0.3 · In development

* [Resume a private MinIO or S3 save](tools/tape-archive/STORAGE.md#resume-an-interrupted-minio-or-s3-save). Use `--resumable` from the first upload. Repeating the command checks the complete source and saved files, uploads missing files and returns a verified inventory receipt. [Retry tests](tests/test_tape_storage.py) cover interruption, changed inputs, denied access and a lost receipt.

## [Perception Studio 0.2.0](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0)

* The TapeDeck library, share cards and VideoBench player use one visual identity. Select a tape and compare the same frame at two sizes, or follow the timing and coverage in the report. The archive remains at 1.6.0.

## 1.6.0 · [Suite Beta 15](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.15)

* [Private tape storage](tools/tape-archive/STORAGE.md) adds offline archive and verified restore, MinIO over the S3 API and HLS interval planning. The [local MinIO check](tests/minio_roundtrip.py) verifies TLS, restored timestamps and duplicate write protection.
* The HLS library and link previews identify the Perception Studio suite and its VideoBench player by Ensomnia Labs. The [Current example](README.md#try-an-experiment) shows why the viewing size matters when comparing scores.
* The public HLS library is now called **TapeDeck**. Its home, watch and report views share the new name. The [link preview](docs/public-demo/README.md) uses the same three public posters.
* Existing `hls-video-gallery` URLs, install commands, package names, storage paths and report fields remain compatible. The recordings and measurements are unchanged.

## 1.5.4 · [Suite Beta 10](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.10)

* The setup script and release metadata now identify Gallery 1.5.4. The [tape window](https://github.com/groovybits/videobench/tree/suite-v0.2.0-beta.10/tools/tape-window) and native build links point to the versions in the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.10/suite.json). Existing HLS recordings, measurements and local save behavior are unchanged.
* Use [Perception Studio experiments](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.10/EXPERIMENTS.md) for new encodes and repeatable comparisons from a local master.

## December 23, 2026 · [Suite Beta 9](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.9)

* The suite keeps [Gallery 1.5.3](https://github.com/groovybits/hls-video-gallery/tree/98cc32d11164d0c5f7bc5dd1ac7e93dfb145900e) and its existing catalog. The [VideoBench tape window](https://github.com/groovybits/videobench/tree/cfe8d4ce105ffa1635be0b8058c218bf35873baa/tools/tape-window) now carries capture warnings with a saved comparison. Reopen a tape to review the active files or download its saved report.
* [Rebuild the archive preview](https://github.com/groovybits/videobench/blob/cfe8d4ce105ffa1635be0b8058c218bf35873baa/tools/tape-window/README.md#build-and-test) from the pinned player. The public sample recordings and their existing measurements are unchanged.

## 1.5.3 · December 23, 2026 · Test archive preview

Part of [suite Beta 8](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.8). The preview exposes the independent CLI and FFmpeg measurements for three public tapes. Personal tape saves are local to the browser profile.

[Rebuild the three public tapes](tools/tape-archive/) with Rust, FrameAlign and FFmpeg. Review each map, coverage and paired SSIM, download JSON and open the tape on VideoBench. The hosted previews use the existing public HLS streams. The authenticated library and historical releases are unchanged.

## Changelog

Version numbers follow the repository’s [changelog](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/CHANGELOG.md) and [VERSION file](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/VERSION). The reviewed snapshot still identifies itself as **1.5.2**. The subsequent changes have no separate version number. Each short hash links to one commit, including the merges for the first five pull requests.

### Public Gallery previews · December 20, 2026

The [sample gallery](https://ensomnia.net/hls-video-gallery/) now has a dedicated 1200 × 630 card built from Alpine light, Current and Orbit. Its static head includes a canonical URL, Open Graph and X card tags, large preview settings and CollectionPage structured data. The watch and report links share this preview. The private Gallery and guest link settings are unchanged.

[Build and verify the card](https://github.com/groovybits/hls-video-gallery/blob/a86bdc8f5a5c4c831d08af2cf767e5bcfc5c5f89/docs/public-demo/README.md) · [Preview tests](https://github.com/groovybits/hls-video-gallery/blob/a86bdc8f5a5c4c831d08af2cf767e5bcfc5c5f89/docs/public-demo/test_preview.py) · [Generator and tests](https://github.com/groovybits/hls-video-gallery/commit/a86bdc8f5a5c4c831d08af2cf767e5bcfc5c5f89) · [Earlier changelog and verification guide](https://github.com/groovybits/hls-video-gallery/commit/c944fc771bf049606a088b99e14f22879a515035)

### After 1.5.2

| Change | What changed and where to check it | Commits |
| --- | --- | --- |
| Final-frame seeking | Removed the 100 ms cutoff in the [quality report](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/site/assets/app.js#L2683-L2702) and [thumbnail timeline](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/site/assets/app.js#L4012-L4024). Both use the same [seek calculation](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/site/assets/quality-explorer.js#L466-L473). See the [four-rate regression](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tests/test_quality_explorer.js#L293-L311). | [b5f24cb](https://github.com/groovybits/hls-video-gallery/commit/b5f24cbea5104b2d8053d7450ff34229c904a8c1) |
| Mac progress display | The [status display](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/hls-gallery-manager.py#L772-L797) now reads `processing_fps`, shows zero and accepts the earlier `fps` field. The README gained a development note. | [f4d6c2f](https://github.com/groovybits/hls-video-gallery/commit/f4d6c2fd9851d1efa96dde0fafd03d0eeca74a8f) [93e7d05](https://github.com/groovybits/hls-video-gallery/commit/93e7d052c49c0930fc7b59a2e8d998905bed34e0) |
| Setup and examples | Added project credits and sample links. Clarified the difference between a private installation and the sample site, plus upload, sharing and [quality measurement](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/docs/QUALITY_ANALYSIS.md) instructions. | [d2c76bc](https://github.com/groovybits/hls-video-gallery/commit/d2c76bc2b8b14cc067985a9bd5691fdc0588616e) [ba424f4](https://github.com/groovybits/hls-video-gallery/commit/ba424f4ca3b861ded69e861c52843a020665c77f) [e333d9a](https://github.com/groovybits/hls-video-gallery/commit/e333d9a3653700170e65514b5587eeafe7ad07b6) |

### Live video

| Version | What changed and where to check it | Commits |
| --- | --- | --- |
| 1.5.2 | Made replay archiving opt-in. The live panel and archive watcher follow that choice. See the [configuration tests](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tests/test_live_configuration.py) and [recording check](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tests/test_live_backend.py#L97-L128). | [7bc3c36](https://github.com/groovybits/hls-video-gallery/commit/7bc3c36191dfa59ece0b37e59564eee44af6170f) |
| 1.5.1 | Fixed native iPhone and iPad HLS session startup. The [live endpoint](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/site/live-access.php) prepares the required cookie during authenticated status discovery. See the [session checks](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tests/test_live_access.py). | [309d6cb](https://github.com/groovybits/hls-video-gallery/commit/309d6cb82fbf88f0f91bd1f7c6406245173a843b) |
| 1.5.0 | Added optional private OBS ingest over RTMPS, MediaMTX services, authenticated HLS playback, a live panel and a path for completed recordings to enter the library. See the [ingest code](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/site/_tools/live_ingest.py) and [backend tests](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tests/test_live_backend.py). | [9e788e2](https://github.com/groovybits/hls-video-gallery/commit/9e788e2a6e8e6805500e751e6dd298556e2a2dd1) |

### Quality measurement and reports

| Version | What changed and where to check it | Commits |
| --- | --- | --- |
| 1.4.1 | Added a [standalone report renderer](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/quality-analyzer/src/report_renderer_main.cpp). It can refresh detailed HTML from saved measurements without rerunning VMAF. See the [renderer tests](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/quality-analyzer/test-renderer.sh). | [e22c80e](https://github.com/groovybits/hls-video-gallery/commit/e22c80e7bad436a18e51515bf4e33b07dc8fbf43) |
| 1.4.0 | Added the [quality explorer](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/site/assets/quality-explorer.js), metric inspection, scene and segment ranges, zoom and a dashboard cache. The [JavaScript tests](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tests/test_quality_explorer.js) check playlist ranges, score summaries and retention of extrema. | [7ed71a3](https://github.com/groovybits/hls-video-gallery/commit/7ed71a339be5eb3d5944444e33b47f08e6321a0c) |
| 1.3.2 | Fixed 60-to-30 fps sample selection. Added conditional deinterlacing on the reference, used the encoder’s selected video stream, invalidated rebuilt output and improved queue scheduling. See the [generated comparisons](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/quality-analyzer/test-smoke.sh#L111-L253) and [worker tests](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tests/test_quality_analysis.py). | [9b5d19a](https://github.com/groovybits/hls-video-gallery/commit/9b5d19a719e8a29dc995b6c5d2e710f891c4f4a5) |
| 1.3.1 | Added compact quality summaries on gallery cards and the latest result in idle status. Existing reports can populate summaries without new measurements. See the [summary builder](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/site/_tools/quality_analyzer.py#L198-L227). | [99e2b90](https://github.com/groovybits/hls-video-gallery/commit/99e2b90dd571f4d821612283a564779206a2b3ed) |
| 1.3.0 | Added an optional analysis queue and [C++17 analyzer](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/quality-analyzer/src/main.cpp) with VMAF, SSIM, PSNR, perceptual hashes and frame-level reports. Added FFmpeg to [validation](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/.github/workflows/validate.yml). | [3647c80](https://github.com/groovybits/hls-video-gallery/commit/3647c80b6cb29270fc04925c12097632c6aa3ccc) [0a3f67c](https://github.com/groovybits/hls-video-gallery/commit/0a3f67cfe6a59cd612b27f96bbc91016ec0a5f55) [f674d4c](https://github.com/groovybits/hls-video-gallery/commit/f674d4cdc51cd8cdf3bb51dee7d78ad3ac99b8da) |

### Library and uploads

| Version | What changed and where to check it | Commits |
| --- | --- | --- |
| 1.2.1 | Fixed SSH and SCP control socket paths on macOS when the configuration directory contains spaces. See the [path regression](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tests/test_mac_manager.py#L104-L132). | [162986b](https://github.com/groovybits/hls-video-gallery/commit/162986b26119c38b410d44d8201fbc34456d7c66) [f565c92](https://github.com/groovybits/hls-video-gallery/commit/f565c92e7650a24a328e94cf2133bd9f5d196ef2) |
| 1.2.0 | Added a [Mac Gallery Manager](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/docs/MAC_MANAGER.md) for Photos originals, uploads, inventory and processing status. See the [manager tests](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tests/test_mac_manager.py). | [eee9174](https://github.com/groovybits/hls-video-gallery/commit/eee9174e36107e82f45f279408f68d82a5221b63) [d3b94fa](https://github.com/groovybits/hls-video-gallery/commit/d3b94fa818575cf3d27ef357d9fc4b4c2936581c) |
| 1.1.0 | Preserved upload order, processed the oldest upload first and repaired permissions for supported regular files. See the [ingest tests](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tests/test_ingest_order.py). | [bc96e30](https://github.com/groovybits/hls-video-gallery/commit/bc96e30447e49cf8420c3764e744acd6e25f9536) [5c7ece5](https://github.com/groovybits/hls-video-gallery/commit/5c7ece5e2aeb311bc8d2112067523e3993029519) |
| 1.0.1 | Added synchronized paging controls above and below the grid, hidden when everything fits on one page. | [b42fa2e](https://github.com/groovybits/hls-video-gallery/commit/b42fa2ebfe8467e86bcb4c5767d317acc43e9ed6) [3d19219](https://github.com/groovybits/hls-video-gallery/commit/3d19219a6e621d87a05757c4edc11b0a541f6269) |
| 1.0.0 | Introduced the [scanner](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/site/_tools/scan.py), single-decode HLS and thumbnail generation, private catalog, player, search, optional categorization and guest sharing. | [c19a768](https://github.com/groovybits/hls-video-gallery/commit/c19a7689d45d25dd8e3591cbb8db4f1d2b27c831) |

## Reproduce the final-frame regression

This check needs Git and Node.js. The [validation workflow](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/.github/workflows/validate.yml) uses Node 22. Run from a fresh checkout.

```sh
git clone https://github.com/groovybits/hls-video-gallery.git
cd hls-video-gallery
git checkout --detach b5f24cbea5104b2d8053d7450ff34229c904a8c1
node tests/test_quality_explorer.js
```

Expected output is `quality explorer tests passed`. The test checks all 192 sample times at each of 24, 30, 60000/1001 and 120 fps. It also checks requests at and beyond the duration, a 50 ms clip, negative times and unknown durations.

At 24 fps the 192nd picture starts at **7.958333 seconds** in an eight-second clip. The [updated calculation](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/site/assets/quality-explorer.js#L466-L473) preserves that time. The older cutoff would have sent the viewer to 7.9 seconds. The Node test verifies the requested timestamp. A browser and decoder still determine the picture actually displayed.

## Run the repository checks

From the same checkout, use Linux or macOS with Bash, Python 3.8 or newer, Node.js, Make, a C++17 compiler, FFmpeg and ffprobe on PATH. Include PHP CLI for the live endpoint tests and PHP linting. Those tests start a temporary loopback server. The checks use sample configuration and generated inputs. They do not install the gallery or require OBS, a CDN account or a production library.

The [analyzer requirements](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/quality-analyzer/README.md#dependencies) list `libvmaf`, `scdet`, `colorspace`, `zscale` and `tonemap`. The generated checks also use FFV1, libx264, HLS, `yadif` and `tinterlace`. In particular, an FFmpeg build without `libvmaf` skips the analyzer smoke test.

```sh
ffmpeg -hide_banner -filters | grep -E 'libvmaf|scdet|colorspace|zscale|tonemap|yadif|tinterlace'
ffmpeg -hide_banner -encoders | grep -E 'ffv1|libx264'
./scripts/validate.sh
```

The [validation script](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/scripts/validate.sh) builds both C++ tools, runs their tests, checks shell and Python files, runs Python and Node tests, checks JSON, renders the sample site and lints rendered PHP when available. Check the output for skips even if the final line says `Validation passed.` To repeat just the C++ renderer and comparison tests, use `make quality-test`.

| Check | Evidence and acceptance condition |
| --- | --- |
| HLS measurement | The [four-second case](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/quality-analyzer/test-smoke.sh#L25-L107) compares 120 pictures at 256 × 144. It checks frame and scene counts and recomputes the composite from individual measurements. |
| Rate conversion | The [60-to-30 fps case](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/quality-analyzer/test-smoke.sh#L111-L143) requires 60 analyzed pictures, overall score above 99 and minimum frame pHash similarity above 99.9. The [filter graph](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/quality-analyzer/src/main.cpp#L690-L707) selects frames in the input time base before changing the time base and resetting timestamps. |
| Stream choice | The [multistream and audio-first cases](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/quality-analyzer/test-smoke.sh#L145-L203) check an explicit global stream index and the default first video stream. |
| Optional formats | The [interlace case](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/quality-analyzer/test-smoke.sh#L205-L253) checks reference-only deinterlacing. The [HDR case](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/tools/quality-analyzer/test-smoke.sh#L310-L347) checks five frames of HLG normalization when the filters are available. |

One run with Python 3.14.7, Node 24.24.0 and FFmpeg 9.0.1 passed the renderer, JavaScript checks and the generated SDR and interlaced comparisons. Python discovered 91 tests. **82 passed and nine skipped** because PHP CLI was unavailable. PHP linting also did not run. The HDR case skipped because FFmpeg lacked `zscale`.

## Check the Mac progress display

This small check calls the formatting function with three sample messages. It runs without connecting to a server or opening Photos.

```sh
python3 - <<'PY'
import contextlib, io, runpy
status = runpy.run_path("tools/hls-gallery-manager.py")["print_status"]
for progress, expected in [({"processing_fps": 0, "fps": 7}, "0"),
                           ({"processing_fps": 52}, "52"), ({"fps": 19}, "19")]:
    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        status({"progress": progress})
    assert output.getvalue().split("FFmpeg FPS:")[-1].strip() == expected
print("Three progress cases passed")
PY
```

## Limits

The quality analyzer compares time-aligned pictures from a source and an encode. These checks do not establish recovery after an inserted or missing scene. The [measurement guide](https://github.com/groovybits/hls-video-gallery/blob/b5f24cbea5104b2d8053d7450ff34229c904a8c1/docs/QUALITY_ANALYSIS.md#measurement-method) explains the comparison at the encoded dimensions. Neither the command-line tests nor the [static sample library](https://ensomnia.net/hls-video-gallery/) verifies a particular server’s authentication, live playback on a physical device or network behavior.

## Version history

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
