#!/usr/bin/env bash
set -Eeuo pipefail

version="1.19.3"
destination="/usr/local/libexec/hls-video-gallery/mediamtx"

usage() {
    cat <<'USAGE'
Usage: sudo ./scripts/install-mediamtx.sh [--destination PATH]

Downloads the pinned official MediaMTX release, verifies its published and
repository-pinned SHA-256 checksum, and installs the binary.
USAGE
}

while (($#)); do
    case "$1" in
        --destination)
            [[ $# -ge 2 ]] || { echo "--destination requires a path" >&2; exit 2; }
            destination="$2"
            shift 2
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            usage >&2
            exit 2
            ;;
    esac
done

if [[ $EUID -ne 0 ]]; then
    echo "Run the MediaMTX installer as root." >&2
    exit 1
fi

for command in curl install mktemp sha256sum tar uname; do
    command -v "$command" >/dev/null 2>&1 || {
        echo "Required command is missing: $command" >&2
        exit 1
    }
done

case "$(uname -m)" in
    x86_64|amd64)
        architecture="amd64"
        pinned_sha256="a7ba21268fccda3ebc43fdad76b87fddb85ce77e725b5cb637bca724b5394fbe"
        ;;
    aarch64|arm64)
        architecture="arm64"
        pinned_sha256="9e5b38a5b5fcab1916341b024031b2fc5dc6a2059baed9ba3f3b0d3768d231a8"
        ;;
    *)
        echo "MediaMTX automatic installation supports Linux amd64 and arm64." >&2
        exit 1
        ;;
esac

archive="mediamtx_v${version}_linux_${architecture}.tar.gz"
release_base="https://github.com/bluenviron/mediamtx/releases/download/v${version}"
temporary="$(mktemp -d "${TMPDIR:-/tmp}/hls-gallery-mediamtx.XXXXXX")"
cleanup() {
    rm -rf -- "$temporary"
}
trap cleanup EXIT

curl --fail --location --proto '=https' --tlsv1.2 \
    --output "$temporary/$archive" "$release_base/$archive"
curl --fail --location --proto '=https' --tlsv1.2 \
    --output "$temporary/checksums.sha256" "$release_base/checksums.sha256"

published_sha256="$(
    awk -v filename="$archive" '{
        entry = $2
        sub(/^\*/, "", entry)
        if (entry == filename) {
            print $1
            exit
        }
    }' "$temporary/checksums.sha256"
)"
if [[ ! "$published_sha256" =~ ^[0-9a-f]{64}$ ]]; then
    echo "The official checksum file does not contain $archive." >&2
    exit 1
fi
if [[ "$published_sha256" != "$pinned_sha256" ]]; then
    echo "The official checksum does not match the checksum pinned by this release." >&2
    exit 1
fi
printf '%s  %s\n' "$pinned_sha256" "$temporary/$archive" | sha256sum --check -

tar -xzf "$temporary/$archive" -C "$temporary" mediamtx LICENSE
install -d -m 0755 -o root -g root "$(dirname -- "$destination")"
install -m 0755 -o root -g root "$temporary/mediamtx" "$destination"
install -d -m 0755 -o root -g root /usr/local/share/licenses/hls-video-gallery
install -m 0644 -o root -g root \
    "$temporary/LICENSE" /usr/local/share/licenses/hls-video-gallery/mediamtx-LICENSE

echo "Installed MediaMTX v${version}: $destination"
