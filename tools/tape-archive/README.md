# TapeDeck · Streaming test tapes for GroovyVideoBench

This Rust builder supplies the [public HLS catalog](https://ensomnia.net/hls-video-gallery/) and the paired MP4 files used by the [GroovyVideoBench tape window](https://ensomnia.net/hls-video-gallery/bench.html#shelf). It runs offline after fixture preparation. The existing authenticated PHP library remains separate. This preview has no upload service.

For a finished local recording or Mac tape folder, use [private archive and restore](STORAGE.md). S3 access is optional and separate from this catalog.

## Reproduce the measurements

Use the coordinated Beta 8 binaries on PATH. Check `framealign --version` for 0.3.0-beta.8 and `ffmpeg-phalign -version` for FFmpeg 9.0.1 with the same core. From this directory, choose fresh input and output directories.

```sh
python3 fixtures.py public-input
cargo test --locked
cargo run --locked -- public-input tape-output
```

The optional download reads 33 public, hash-pinned playlists and segments. It never scans your library. The builder reads two variants of each eight-second, silent test animation at 24 fps. It stream-copies four consecutive transport segments into a seekable MP4 per deck. No encoding takes place. The catalog in `tape-output/assets/tapes.js` is written last. Discard incomplete output on failure.

## Read the two maps

The inputs are always 360p A and 180p B. The CLI uses `--sadd --phash mean64 --relock`. The FFmpeg graph uses `framealign=relock=1` then scales the accepted B pictures to 640 × 360 with bicubic interpolation for SSIM. The two tools share a core but their output can differ. Do not fill gaps from the other map. Empty output has no score.

| Public tape | Rust CLI pairs | FFmpeg pairs | Mean SSIM over filter pairs |
| --- | ---: | ---: | ---: |
| Alpine light | 0/192 | 141/192 | 0.9087 |
| Current | 192/192 | 192/192 | 0.8703 |
| Orbit | 2/192 | 192/192 | 0.9682 |

These counts measure coverage on the published encodes. They say nothing about ground-truth accuracy. Only Current produced identical maps in this run. Keep the observed differences visible until reviewed. Each map row gives zero-based A and B indices and a 64-bit hash distance. The SSIM vector follows the FFmpeg map. Each legacy rendition quality report uses its own reference. The browser performs its own preview sampling.

## Stage the static interface

Copy the generated assets and media into a disposable copy of the **public** static gallery with its existing posters, thumbnails, fallback files, HLS player and licenses. Then run `python3 web/render.py STAGE` and the [shared player builder](https://github.com/groovybits/videobench/tree/main/tools/tape-window). Build the [TapeDeck link preview](../../docs/public-demo/README.md) from the public posters. Keep the existing MIT and hls.js notices. Check both ordinary and generic MPEG-TS media types before deploying. Never use a private library as a public stage.
