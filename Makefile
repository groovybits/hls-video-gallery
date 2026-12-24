.PHONY: all wasm test browser
all:
	cargo build --locked
wasm:
	sh scripts/build-wasm.sh
test:
	cargo test --locked
	node web/check-wasm.cjs
browser: all
	node web/test.cjs
