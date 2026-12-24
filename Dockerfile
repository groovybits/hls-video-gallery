FROM docker.io/library/rust:1-bookworm AS build
WORKDIR /src
COPY Cargo.lock Cargo.toml ./
COPY src/ src/
COPY scripts/build-wasm.sh scripts/
COPY web/ web/
RUN rustup target add wasm32-unknown-unknown && sh scripts/build-wasm.sh && cargo build --locked --release

FROM docker.io/library/debian:bookworm-slim
COPY --from=build /src/target/release/tapedeck /usr/local/bin/
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/tapedeck"]
CMD ["--help"]
