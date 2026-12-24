# Test TapeDeck

Use stable Rust, Node.js and a macOS or Linux system. The native build embeds the viewer and the checked-in WebAssembly search module.

```sh
rustup target add wasm32-unknown-unknown
make wasm
cargo fmt --check
make test
make
```

The Rust tests use temporary files and an in-memory object store. They cover corrupt data, undeclared members, interrupted writes, conflicting content, retries, byte ranges and loopback origin checks. The Node test verifies the import-free search module, Unicode and invalid inputs.

For playback checks, put FFmpeg with libx264 on PATH. Install Playwright with Chromium and WebKit in a separate development environment. Set NODE_PATH to its node_modules directory and CHROME_PATH to an H.264-capable Chromium executable if needed. Run `make browser`. The test generates silent clips, starts the server on a free local port, checks range responses, switches variants and inspects decoded pictures in desktop and mobile layouts.

Use generated fixtures for development. Keep private inputs, storage, credentials and test outputs outside Git.
