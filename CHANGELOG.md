# TapeDeck changes

## 0.3.0-dev · Native library

* Import a master and up to 16 variants, list tapes and verify every stored byte with the Rust CLI.
* Search by title with the same Rust function on the command line and in the browser via WebAssembly. Compare renditions at the same playback time.
* Save and restore one verified recording with the [MinIO and S3 client](docs/native-storage.md). Interrupted saves can resume without replacing objects.
* [Run the checks](CONTRIBUTING.md) for local storage, browser playback, isolation, ranges and failed writes.

## Earlier releases

[Full gallery changelog and original test instructions](https://github.com/groovybits/hls-video-gallery/blob/5d5502bcd3da72421af2b5e81b6f07f78334ed3d/CHANGELOG.md) · [All commits](https://github.com/groovybits/hls-video-gallery/commits/main/)

This development line starts with a new archive format. The hosted gallery and previous releases remain separate. No storage is migrated automatically.
