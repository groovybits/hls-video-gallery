# TapeDeck · Perception Studio

Keep a master recording and its encodes together. Reopen a tape, switch between versions at the same elapsed time and see which files went into the experiment. Use [VideoBench](https://ensomnia.net/lab/videobench/) for frame matching, transport analysis and quality measurements.

**0.3 development for macOS and Linux.** Rust owns the catalog, disk access, streaming, verification and optional S3 transfers. Rust compiled to WebAssembly handles title search in the viewer. The browser uses its own media decoder. The library works offline.

## Start a library

With a current Rust toolchain, run the following from this checkout. Substitute your own clip paths. The command copies the inputs, so allow space for the originals and the library.

```sh
cargo build --locked
target/debug/tapedeck add ./library "Sunset test" ./reference.mp4 ./small.mp4 ./large.mp4
target/debug/tapedeck serve ./library
```

Open **http://127.0.0.1:8787/** on this computer. Select a tape and play it. Choose a variant, then switch between A and B. Press Control-C in the terminal to stop the viewer. The player preserves elapsed time where possible. Different start times, missing frames and speed changes still require alignment in VideoBench.

| Command | What it does |
| --- | --- |
| `add LIBRARY TITLE MASTER [VARIANT ...]` | Make a new, private tape with up to 16 variants. Keep the printed tape ID. |
| `list LIBRARY [QUERY]` | Show titles, IDs, sizes and digests. Search ignores case. |
| `serve LIBRARY [PORT]` | Serve the read-only library on loopback. Port 0 chooses a free port. |
| `verify LIBRARY ID` | Read every declared file and compare its size and SHA-256. |
| `save LIBRARY ID PREFIX` | Store a verified tape in a configured private MinIO or S3 bucket. Retry with the same ID and prefix. |
| `restore LIBRARY ID PREFIX` | Restore and verify a fresh local copy without overwriting another tape. |

Choose regular MP4, MOV, WebM, MKV or TS files. An archived codec may need a different player. TapeDeck stores the supplied files unchanged and does not transcode them. The viewer checks sizes and manifest identity when opening. Run **verify** to check every byte.

## Use a container

```sh
docker build -t tapedeck:local .
docker run --rm --network none -v "$PWD/library:/library:ro" tapedeck:local list /library
```

Podman accepts the same build and run arguments. The container defaults to UID 65532. For private folders use the library owner's UID and GID, for example `--user "$(id -u):$(id -g)"`, with appropriate user namespace mapping. On Linux use host networking to serve through the host loopback interface. A forwarded port alone cannot reach a loopback listener inside an isolated container. On macOS run the viewer natively.

For a separate development MinIO service, provide fresh `TAPEDECK_MINIO_USER` and `TAPEDECK_MINIO_PASSWORD` through your environment, then run `docker compose -f compose.minio.yaml up -d --build`. The API binds to 127.0.0.1 on port 19070 by default. Use your preferred S3 administration tool to create a private bucket and a dedicated client account. Follow [private storage setup](docs/native-storage.md). This service has its own volume. Never point it at an existing data directory.

## What changed

This is a new storage format. It does not open or migrate gallery installations, browser saves or Mac tape folders automatically. Keep existing copies. The [previous gallery source and installation instructions](https://github.com/groovybits/hls-video-gallery/tree/5d5502bcd3da72421af2b5e81b6f07f78334ed3d) remain available. Public HLS delivery and the hosted gallery are separate from this local viewer.

[Changes](CHANGELOG.md) · [Tests and WebAssembly build](CONTRIBUTING.md) · [Privacy and security](SECURITY.md) · [MIT license](LICENSE)
