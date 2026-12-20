# Objective quality analysis

The report compares the picture in a finished HLS encode with the original
video. Open a recording, scroll to **Encoded quality report** and select a
low point in the chart. Play the scene and check the picture there.

The player’s **Quality** control chooses a rendition. The score comes from
a separate pass over the source and encode. It measures visual fidelity
at the encoded size. It can’t tell you whether a scene was in focus, how
the audio sounds or how a smaller picture looks on a larger screen.

The gallery worker, `_tools/quality_analyzer.py`, manages the queue, status
and cache. It invokes the C++ program `hls-quality-analyzer` for each pair.
You can also [compare two files directly](#standalone-command-line-use).

## Enable it

FFmpeg must include the `libvmaf`, `scdet`, `colorspace`, `zscale`, and `tonemap`
filters.
The dependency script installs build tools and the distribution’s FFmpeg
package. Check the available filters on your server.

Merge these settings into the existing sections of `config/gallery.json`.
The worker and the signed-in display have separate switches.

```json
{
  "gallery": {
    "show_quality_analysis": true
  },
  "quality_analysis": {
    "enabled": true,
    "items_per_run": 1,
    "interval_seconds": 1,
    "max_load": 0,
    "threads": 2,
    "frame_rate": 30,
    "scene_threshold": 10,
    "min_scene_seconds": 2,
    "failure_retry_seconds": 30
  }
}
```

Run the installers on the server.

```bash
sudo ./scripts/install-dependencies.sh
sudo ./scripts/install.sh
```

The installer builds the analyzer and renderer, installs the service and
timer, and starts the queue. It can measure existing encodes as they are.

Check the FFmpeg filters with this command.

```bash
ffmpeg -hide_banner -filters | grep -E 'libvmaf|scdet|colorspace|zscale|tonemap'
```

## Measurement method

The default comparison follows each frame through these steps.

1. The exact global video stream selected by the encoder from the original file
   is the reference. Attached pictures and unselected proxy or alternate tracks
   are not compared. The completed HLS rendition is the distorted input.
2. Timestamps are reset and both inputs are aligned at 30 frames per second.
3. The reference is scaled to the encoded display dimensions before comparison.
4. Both sides enter the same display-referred BT.709 comparison domain. SDR pairs
   receive matching normalization. HLG/BT.2020 pairs receive the same BT.709
   display transform on both the source and encode, and the report is labeled
   `HDR normalized`. This prevents mismatched transfer functions from being
   mistaken for compression damage.
5. The analyzer measures every aligned frame.
6. Scene changes are detected from the normalized source with threshold `10`.
   Fragments shorter than two seconds are merged with an adjacent scene.

The normal path uses one paired FFmpeg decode pass and fans the normalized frames
out to libvmaf, source-scene detection, and the C++ pHash reader. If an installed
libvmaf rejects the optional Phone model, the analyzer retries without that
model. The primary score stays the same.

New catalog entries record `primary_video_stream_index`. Legacy cached entries
derive the same default-first, then highest-resolution selection from their
stored stream metadata, so adding this field does not require rebuilding HLS.
The gallery passes that global index explicitly to the standalone analyzer, and
the report records it under both `inputs` and `settings`.

Changing frame rate or scene settings creates a new settings signature, so the
gallery does not silently mix unlike reports.

### Metrics

Four measurements contribute to each frame’s score.

| Metric | Meaning | Score conversion | Weight |
|---|---|---:|---:|
| Standard VMAF | Netflix's general 1080p viewing model | Model score, clamped to 0–100 | 50% |
| SSIM | Structural similarity | `SSIM × 100`, clamped to 0–100 | 20% |
| PSNR | Peak signal-to-noise ratio for the luma channel | `(PSNR dB - 20) / 30 × 100`, clamped to 0–100 | 15% |
| pHash | 64-bit perceptual-hash similarity between the aligned source and encode frame | `100 × (1 - Hamming distance / 64)` | 15% |

The analyzer combines those measurements on a 0–100 scale.

```text
0.50 × standard VMAF
+ 0.20 × normalized SSIM
+ 0.15 × normalized PSNR
+ 0.15 × normalized pHash
```

Phone VMAF estimates perception under a phone viewing model. Temporal
pHash measures how much of the frame-to-frame change survives the encode.
The report shows these two diagnostics separately. Both have zero weight
in the composite.

### Overall and scene scores

A brief error can disappear in the average for a long recording. The
summary gives extra weight to the lowest-scoring tenth of the frames.
The analyzer calculates the same summary for each scene.

```text
70% × duration-weighted mean composite
+ 30% × mean of the lowest-scoring 10% of aligned frames
```

The gallery assigns a label to the resulting score.

| Overall score | Assessment |
|---:|---|
| 90–100 | Excellent |
| 80–89.99 | Very good |
| 70–79.99 | Good |
| 55–69.99 | Fair |
| Below 55 | Poor |

Grain, dark images, animation and tone mapping can change how the scores
relate to what you see. Check the scene in the player before adjusting
the encoder.

## Resource and queue behavior

The worker measures one video at a time. The default thread limit is two.
The systemd CPU quota is 200%, equivalent to two fully occupied cores.
The worker waits while a live stream, encode or visual analysis is active.
A nonzero `max_load` adds a one-minute load limit. Shared locks keep the
scanner and other analysis jobs from starting during a comparison.

If visual content analysis is enabled, quality work waits until the matching
source/cache version has been categorized by the content index's current analyzer
version. If visual content analysis is disabled, quality work begins after the
encode is ready.

The queue follows persistent upload order. `items_per_run` limits how many
videos one timer activation measures. Keeping it at `1` gives the scanner,
encoding, and other work a scheduling opportunity between long measurements.
The next queue check normally occurs one second after a run. Systemd still
serializes the service, and the worker lock also protects manual invocations.
When the queue is complete, failed work is cooling down, or another media job
owns the resources, the worker adaptively polls every 30 seconds without
holding gallery locks. Active backlogs retain the one-second handoff.

## Cache behavior and deletion

The worker checks five values before reusing a report.

- gallery video ID.
- source-aware encode cache key.
- quality worker version.
- SHA-256 of the installed C++ analyzer binary.
- measurement-settings signature.

An unchanged source with unchanged settings reuses its report indefinitely.
Replacing the source, touching it, changing analysis frame rate or scene
settings, or installing a different analyzer binary queues a new report.
Scheduling, load, retry-cooldown, CPU-thread, and prerequisite policy changes do
not invalidate metric results. A failure cooldown is tied to the measurement
signature, so a fixed or upgraded analyzer can retry immediately. Each cached
record also stores the immutable `report.json` and `frames.csv` measurement
artifacts' size and nanosecond modification time. A missing or changed
measurement artifact is queued again. The standalone `report.html` is a
replaceable presentation cache and is regenerated without measuring video.
Deleting a source removes its record from the quality index, and its generated
report directory is pruned.

Pruning is deliberately narrow. It removes only report directories without a
current validated record and abandoned generated build directories older than 24
hours. Names must match the application's exact cache/build formats. Unknown
directories, files, symlinks, and recent in-progress builds are left alone.

## Standalone command-line use

Run the installed analyzer with a source file, its encode and an output
directory. Use paths the current user can read and a directory they can write.

```bash
hls-quality-analyzer \
  --reference /path/to/source.mov \
  --distorted /path/to/encoded/master.m3u8 \
  --output-dir /path/to/quality-report \
  --threads 2 \
  --frame-rate 30 \
  --scene-threshold 10 \
  --min-scene-seconds 2
```

`--distorted` may be a directly decodable encoded video or an HLS master
playlist. Use `--progress-json /path/to/progress.json` when another process needs
machine-readable live progress. Run `hls-quality-analyzer --help` for the exact
options in the installed version.

The command prints a summary and writes three files.

| File | Contents |
|---|---|
| `report.json` | Complete machine-readable summary, normalization details, metrics, every-frame values, and scenes |
| `frames.csv` | One row per aligned frame for spreadsheets and further analysis |
| `report.html` | Self-contained interactive multi-metric explorer, scene and HLS-segment drill-down, summary, and assessment |

The HTML report has no server-side or network dependency. It compares all seven
0–100 series, exposes raw SSIM and PSNR values, supports hover and keyboard
inspection, zooming, weakest-scene focus, and complete scene/segment tables. A
direct standalone comparison uses clearly labeled nominal six-second segments
when no exact playlist projection is available. Gallery-generated reports embed
the exact HLS segment boundaries, sizes, bitrates, and per-segment metric
summaries.

Keep reports private. They can identify source files and disclose timing
and scene data.

## Gallery status and reports

Scroll below the library to check the quality queue. Once a report is
ready, the video card shows the overall score, standard VMAF, SSIM, PSNR
and pHash. Open the video to inspect the full report.

- Compare the seven series on a 0–100 chart with scene and segment boundaries.
- Use the pointer or keyboard to inspect one aligned frame and play it.
- Zoom to a scene, a segment or the weakest scene.
- Sort the scene and segment tables by time or by score. Each includes
  averages and the weakest tenth of the scores for each metric.

The chart and thumbnails request the selected playback time, including samples
in the final 100 milliseconds. The browser and stream determine the picture
actually displayed. Compare source frames across an edit with [FrameAlign](https://github.com/groovybits/framealign).
Review the gaps before interpreting scores. The [interactive lab](https://ensomnia.net/lab/#framealign)
shows a dropped frame and an insertion in two videos of equal length.

The browser first requests `dashboard.json`. The worker builds this compact
view from `report.json` and the selected media playlist. It reads the
existing measurements without decoding or changing either video.
Existing reports are backfilled during normal worker runs, including idle runs.
Until that projection exists, the browser falls back to the complete report and
uses the configured nominal HLS duration for segment boundaries.

`report.html` is also a fingerprinted presentation cache. It can be refreshed
from the existing JSON and CSV files with this command.

```bash
hls-gallery-quality-status-my-video-gallery --render-reports-only
```

Substitute your instance name in the status commands below.

```bash
hls-gallery-quality-status-my-video-gallery --watch
hls-gallery-quality-status-my-video-gallery --watch --all --command
hls-gallery-quality-status-my-video-gallery --json
```

To check the service log, inspect the timer or start one run, use the matching command.

```bash
journalctl -fu hls-gallery-my-video-gallery-quality.service
systemctl status hls-gallery-my-video-gallery-quality.timer
systemctl start hls-gallery-my-video-gallery-quality.service
```

Reports live below `data/quality/CACHE-KEY/`. Apache restricts that tree to the
generated dashboard, JSON, CSV, and HTML filenames. The compact
`data/quality-cards.json` projection feeds listing cards with one request while
the full `data/quality-index.json` remains private worker state. The gallery's
normal authentication still applies to the card projection and reports.

## Troubleshooting

### The installer says `libvmaf` is missing

The installed FFmpeg build does not expose the `libvmaf` filter. Run the supported
dependency installer, then check `ffmpeg -filters`. A different FFmpeg earlier in
`PATH` can also hide the packaged build.

### Status says it is waiting

Read the status reason first,
then inspect encoder and content-analysis services. Quality work will resume
after those jobs release their locks. If `max_load` is nonzero, the one-minute
load must also fall below that ceiling.

### A video remains in the category wait

When `content_analysis.enabled` is true, the worker requires a content record for
the exact current cache key and the analyzer/taxonomy version rendered during
installation. Check the content-analysis status and its service log. A
new source version or a change to the tag definitions requires a matching
category record before quality measurement can start.

### A measurement failed

The worker records a short error and makes that cache version eligible again
after `failure_retry_seconds` (30 seconds by default). Other eligible videos
remain available to subsequent queue runs, and never-attempted videos take
priority over expired retries so a repeatedly failing file cannot block them.
Check the last run in the journal and the current status.

```bash
journalctl -u hls-gallery-my-video-gallery-quality.service
hls-gallery-quality-status-my-video-gallery --json
```

Confirm both inputs are decodable with `ffprobe`, that the HLS playlist and
segments are complete, and that free space is available for temporary reports.
Use `--force` on the gallery worker only for an intentional manual remeasurement.

### Scores look unexpectedly low for HDR

Confirm the report says `HDR normalized` and that both streams have usable color
metadata. Incorrect or missing transfer/primaries metadata can make any
display-referred full-reference metric misleading. Compare the standalone HTML
timeline with a visual inspection before changing encoding settings.

### Analysis is slow

Every aligned frame is decoded and evaluated with several full-reference metrics.
Long, high-frame-rate, or HDR videos can therefore take longer than their source
duration even with a two-core allowance. Increasing `items_per_run` processes more videos in sequence per activation.
