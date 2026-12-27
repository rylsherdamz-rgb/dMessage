.PHONY: all build test test-legacy clean verify deploy

GASLESS = contracts/gasless
TARGET = wasm32v1-none

all: build

# The contracts the app uses.
build:
	cargo build --release --target $(TARGET) --manifest-path $(GASLESS)/Cargo.toml

test:
	cargo test --workspace --manifest-path $(GASLESS)/Cargo.toml

# Superseded contracts, kept for reference.
test-legacy:
	cargo test --workspace --manifest-path contracts/Cargo.toml

# Compares a local build with the hashes in deployment.json.
verify:
	./scripts/verify.sh

clean:
	cargo clean --manifest-path $(GASLESS)/Cargo.toml
	cargo clean --manifest-path contracts/Cargo.toml

deploy:
	./scripts/deploy.sh
